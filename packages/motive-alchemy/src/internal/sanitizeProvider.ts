import { Unowned } from "alchemy/AdoptPolicy"
import * as Output from "alchemy/Output"
import { tryFindProviderByType } from "alchemy/Provider"
import type { ResourceLike } from "alchemy/Resource"
import { Data, Effect, Option, Redacted } from "effect"
import { providerFailure } from "./providerFailure.js"
import { manage, type Managed } from "./managed.js"

export const databaseTypes = ["Neon.Project", "Neon.Branch", "Fly.Postgres"] as const
type DatabaseType = (typeof databaseTypes)[number]

// Provider upgrades must opt new public fields in. Dropping only the known
// URI fields lets a new connection shape or debug payload enter checkpoints.
const migrationFields = ["migrationsDir", "migrationsTable", "migrationsHashes", "importHashes"]
const publicFields: Record<DatabaseType, readonly string[]> = {
  "Neon.Project": [
    "projectId",
    "projectName",
    "region",
    "pgVersion",
    "defaultBranchId",
    "defaultBranchName",
    "databaseName",
    "roleName",
    "historyRetentionSeconds",
    "enableLogicalReplication",
    ...migrationFields,
  ],
  "Neon.Branch": [
    "branchId",
    "branchName",
    "projectId",
    "parentBranchId",
    "parentLsn",
    "parentTimestamp",
    "initSource",
    "protected",
    "default",
    "expiresAt",
    "databaseName",
    "roleName",
    ...migrationFields,
  ],
  "Fly.Postgres": [
    "clusterId",
    "name",
    "status",
    "region",
    "plan",
    "orgSlug",
    "disk",
    "postgisEnabled",
    "engine",
    "replicas",
    "mpgdClusterId",
    ...migrationFields,
  ],
}

function physicalId(type: string, attrs: object): string | undefined {
  if (type === "Fly.Postgres") {
    const id =
      ("clusterId" in attrs && attrs.clusterId) || ("mpgdClusterId" in attrs && attrs.mpgdClusterId)
    if (typeof id !== "string" || !id || !("name" in attrs)) return
    return JSON.stringify([id, "orgSlug" in attrs ? attrs.orgSlug : undefined, attrs.name])
  }
  if (!("projectId" in attrs) || typeof attrs.projectId !== "string" || !attrs.projectId) return
  if (type === "Neon.Project") return attrs.projectId
  if ("branchId" in attrs && typeof attrs.branchId === "string" && attrs.branchId)
    return JSON.stringify([attrs.projectId, attrs.branchId])
}

function direct(attrs: object) {
  if (!("connectionUri" in attrs)) return
  const value = Redacted.isRedacted(attrs.connectionUri)
    ? Redacted.value(attrs.connectionUri)
    : attrs.connectionUri
  if (typeof value === "string" && /^postgres(ql)?:\/\//i.test(value) && URL.canParse(value))
    return Redacted.make(value)
}

export function scrubDatabase(type: DatabaseType, attrs: object, owner: Managed) {
  const id = physicalId(type, attrs)
  if (id && !Unowned.is(attrs)) {
    const uri = direct(attrs)
    if (uri) owner.credentials.set(id, uri)
    else owner.credentials.delete(id)
  }
  const clean = Object.fromEntries(
    Object.entries(attrs).filter(([key]) => publicFields[type].includes(key)),
  )
  return Unowned.is(attrs) ? Unowned(clean) : clean
}

class DirectConnectionError extends Data.TaggedError("DirectConnectionError")<{
  readonly resource: string
  readonly reason:
    | "MissingIdentity"
    | "Unowned"
    | "LookupUnavailable"
    | "LookupFailed"
    | "NotFound"
    | "Replaced"
    | "InvalidUri"
}> {
  override get message() {
    return (
      "Unable to resolve direct PostgreSQL connection URI for " + this.resource + " (" + this.reason + ")"
    )
  }
}

/** A cold noop has only public attributes. A same-name replacement must
 * never supply its credentials to a previous generation. */
export function directConnection<R extends ResourceLike>(
  resource: R,
  output: Output.Output<R["Attributes"], never>,
  lookupInput: (attrs: R["Attributes"]) => R["Lookup"],
) {
  return Effect.gen(function* () {
    const owner = yield* manage(resource)
    const provider = Option.getOrUndefined(yield* tryFindProviderByType<R>(resource.Type))
    const context = yield* Effect.context<never>()
    return output.pipe(
      // Output.mapEffect requires an infallible Effect. Keep the tagged error as its defect.
      Output.mapEffect((attrs) =>
        Effect.gen(function* () {
          const invalid = (reason: DirectConnectionError["reason"]) =>
            new DirectConnectionError({ resource: resource.FQN, reason })
          const id = physicalId(resource.Type, attrs)
          if (!id) return yield* invalid("MissingIdentity")
          if (Unowned.is(attrs)) return yield* invalid("Unowned")
          const cached = owner.credentials.get(id)
          if (cached) return cached
          if (!provider?.lookup) return yield* invalid("LookupUnavailable")
          const live = yield* Effect.suspend(() => provider.lookup!(lookupInput(attrs))).pipe(
            Effect.provideContext(context),
            Effect.catchCause((cause) => providerFailure(invalid("LookupFailed"), cause)),
          )
          if (!live) return yield* invalid("NotFound")
          if (Unowned.is(live)) return yield* invalid("Unowned")
          if (physicalId(resource.Type, live) !== id) return yield* invalid("Replaced")
          const value = direct(live)
          if (!value) return yield* invalid("InvalidUri")
          owner.credentials.set(id, value)
          return value
        }).pipe(Effect.orDie),
      ),
    )
  })
}
