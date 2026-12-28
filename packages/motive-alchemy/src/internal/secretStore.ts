import { scryptSync } from "node:crypto"
import type * as Modal from "@alchemy.run/modal"
import { Unowned, Unresolved } from "alchemy/AdoptPolicy"
import { toFqn } from "alchemy/FQN"
import { CurrentNamespace } from "alchemy/Namespace"
import * as Output from "alchemy/Output"
import * as Provider from "alchemy/Provider"
import { Resource } from "alchemy/Resource"
import type { State } from "alchemy/State/State"
import { Context, Data, Effect, Layer, Option, Redacted } from "effect"
import { currentDeployment, registration, Registrations, type Managed } from "./managed.js"
import { providerFailure } from "./providerFailure.js"
import { databaseTypes, scrubDatabase } from "./sanitizeProvider.js"
import { secretAddress, type SandboxSecret } from "./vault.js"

export const awsSecret = "AWS.SecretsManager.Secret"
export const edgeSecret = "Cloudflare.SecretsStore.Secret"
export const flySecret = "Fly.Secret"
export const dockerFile = "Motive.Docker.SecretFile"
const apiKey = "E2B.ApiKey"
const envTypes = ["Command.Dev", "E2B.Sandbox", "Daytona.Sandbox", "Modal.Sandbox"] as const
const secretTypes = [awsSecret, edgeSecret, flySecret] as const
const types = [...secretTypes, ...envTypes, ...databaseTypes, apiKey] as const
type Type = (typeof types)[number]
type SecretType = (typeof secretTypes)[number]
type Secret = Redacted.Redacted<string>
type Fields = {
  readonly secretString?: Secret
  readonly value?: Secret
  readonly env?: Record<string, unknown>
}
type Vendor = Resource<Type, Fields, object>
type Registration = Provider.ProviderService<Vendor>
type Marker = Secret | Output.Output<Secret, State>
export type Revision = string | Output.Output<string, State>
const prefix = "motive:secret:v1:"

interface Store {
  readonly put: (type: string, fqn: string, key: string, value: string) => string
  readonly get: (type: string, fqn: string, key: string, marker: string) => Secret
}
type ScopedStore = (deployment: { name: string; stage: string }) => Store
class SecretStore extends Context.Service<SecretStore, ScopedStore>()(
  "@radiantops/motive-alchemy/SecretStore",
) {}

// Apply checkpoints inputs before it calls reconcile. Redacted alone cannot
// protect a value. Exchange opaque revisions only in the scoped provider.
const store = Layer.effect(
  SecretStore,
  Effect.gen(function* () {
    const values = new Map<string, Secret>()
    yield* Effect.addFinalizer(() => Effect.sync(() => values.clear()))
    return SecretStore.of(({ name, stage }) => {
      const address = (type: string, fqn: string, key: string) =>
        JSON.stringify([name, stage, type, fqn, key])
      return {
        put(type, fqn, key, value) {
          if (typeof value !== "string" || value.includes("\0"))
            throw new Error("Motive secrets must be environment strings")
          const slot = address(type, fqn, key)
          const revision = prefix + scryptSync(value, slot, 32).toString("hex")
          values.set(slot + revision, Redacted.make(value))
          return revision
        },
        get(type, fqn, key, marker) {
          const value = values.get(address(type, fqn, key) + marker)
          if (!value) throw new Error("Unresolved Motive secret reference for " + fqn)
          return value
        },
      }
    })
  }),
)

const privateStore = Effect.gen(function* () {
  const store = Option.getOrUndefined(yield* Effect.serviceOption(SecretStore))
  const deployment = yield* currentDeployment
  if (!store || !deployment)
    return yield* Effect.die(new Error("Use Motive.providers for protected secrets"))
  return store(deployment)
})

// A normal map retains the whole expression, including any literal secrets,
// in public props. Keep the expression private and publish just its edges.
export function mapPrivate<R, A>(source: Output.Output<unknown, R | State>, encode: (value: unknown) => A) {
  return Effect.gen(function* () {
    const services = yield* Effect.context<R>()
    const sources = Object.entries(Output.upstreamAny(source))
    return Output.all(...sources.map(([, resource]) => Output.of(resource))).pipe(
      Output.mapEffect((values) => {
        const upstream = Object.fromEntries(sources.map(([key], i) => [key, values[i]]))
        return Output.evaluate(source, upstream).pipe(
          Effect.provideContext(services),
          Effect.orDie,
          Effect.map(encode),
        )
      }),
    )
  })
}

export function databaseValue(value: unknown) {
  if (!Redacted.isRedacted(value) || typeof Redacted.value(value) !== "string")
    throw new Error("Expected a redacted PostgreSQL connection URL")
  const url = Redacted.value(value)
  if (typeof url !== "string" || !url) throw new Error("Missing PostgreSQL connection URL")
  return url
}

export function protect(
  type: SecretType,
  id: string,
  source: Output.Output<unknown, State>,
  encode: (value: unknown) => string,
): Effect.Effect<Marker> {
  return Effect.gen(function* () {
    const secrets = yield* privateStore
    const fqn = toFqn(yield* CurrentNamespace, id)
    const seal = (value: unknown) => Redacted.make(secrets.put(type, fqn, "", encode(value)))
    if (Output.isLiteralExpr<unknown>(source)) return seal(source.value)
    return yield* mapPrivate<never, Secret>(source, seal)
  })
}

export function sealSlot(
  type: (typeof envTypes)[number] | typeof dockerFile,
  id: string,
  key: string,
  source: Output.Output<string, State>,
) {
  return Effect.gen(function* () {
    const secrets = yield* privateStore
    const fqn = toFqn(yield* CurrentNamespace, id)
    const seal = (value: unknown) => {
      if (typeof value !== "string") throw new Error("Expected a resolved environment variable")
      return secrets.put(type, fqn, key, value)
    }
    const revision: Revision = Output.isLiteralExpr<string>(source)
      ? seal(source.value)
      : yield* mapPrivate<never, string>(source, seal)
    return { revision, resolve: (marker: string) => secrets.get(type, fqn, key, marker) }
  })
}

export function sealEnv(
  type: (typeof envTypes)[number],
  id: string,
  values: ReadonlyMap<string, Output.Output<string, State>>,
) {
  return Effect.gen(function* () {
    const env: Record<string, Revision> = {}
    for (const [key, source] of values) env[key] = (yield* sealSlot(type, id, key, source)).revision
    return env
  })
}

function marker(value: unknown) {
  const raw = Redacted.isRedacted(value) ? Redacted.value(value) : value
  return typeof raw === "string" && raw.startsWith(prefix) ? raw : undefined
}

function credential(type: Type, props: Fields | undefined) {
  return marker(type === awsSecret ? props?.secretString : props?.value)
}

const attributes = {
  [awsSecret]: [
    "secretArn",
    "secretName",
    "versionId",
    "description",
    "kmsKeyId",
    "tags",
    "resourcePolicy",
  ],
  [edgeSecret]: ["secretId", "secretName", "storeId", "accountId", "status", "scopes", "comment"],
  [flySecret]: ["appName", "name", "digest", "createdAt", "updatedAt", "version"],
  [apiKey]: ["apiKeyId", "name"],
  "Command.Dev": ["url"],
  "E2B.Sandbox": [
    "sandboxId",
    "templateId",
    "templateBuild",
    "mounts",
    "domain",
    "metadata",
    "cpuCount",
    "memoryMB",
  ],
  "Daytona.Sandbox": [
    "sandboxId",
    "name",
    "organizationId",
    "snapshot",
    "state",
    "target",
    "cpu",
    "memory",
    "disk",
    "gpu",
    "sandboxClass",
    "autoDestroyAt",
    "linkedSandboxId",
    "labels",
    "public",
    "toolboxProxyUrl",
    "program",
    "derivedSnapshot",
  ],
  "Modal.Sandbox": [
    "imageId",
    "appId",
    "appName",
    "environment",
    "secretId",
    "secretName",
    "port",
    "command",
    "mounts",
    "hash",
    "motiveManaged",
    "motiveSandboxId",
    "motiveTimeoutSeconds",
    "motiveEnvRevision",
    "motiveRevision",
    "motiveStack",
    "motiveStage",
    "motiveFqn",
  ],
}

function pick(attrs: object, keys: readonly string[]) {
  const clean = Object.fromEntries(Object.entries(attrs).filter(([key]) => keys.includes(key)))
  return Unowned.is(attrs) ? Unowned(clean) : clean
}

class SandboxCredentialError extends Data.TaggedError("SandboxCredentialError")<{
  readonly provider: SandboxSecret["provider"]
  readonly kind: SandboxSecret["kind"]
  readonly reason: "MissingVault" | "MissingIdentity" | "InvalidCredential" | "WriteFailed"
}> {
  override get message() {
    return this.reason === "WriteFailed"
      ? "Sandbox external vault write failed"
      : "Invalid sandbox credential binding (" + this.reason + ")"
  }
}

export function vaultCredentials(type: "E2B.Sandbox" | "Daytona.Sandbox", attrs: object, owner: Managed) {
  return Effect.gen(function* () {
    if (Unowned.is(attrs)) return
    const vendor = type === "E2B.Sandbox" ? "e2b" : "daytona"
    const id = "sandboxId" in attrs ? attrs.sandboxId : undefined
    const write = (kind: SandboxSecret["kind"], value: unknown) =>
      Effect.gen(function* () {
        const raw = Redacted.isRedacted(value) ? Redacted.value(value) : value
        if (raw == null || raw === "") return
        const invalid = (reason: SandboxCredentialError["reason"]) =>
          new SandboxCredentialError({ provider: vendor, kind, reason })
        if (!owner.vault) return yield* invalid("MissingVault")
        if (typeof id !== "string" || !id) return yield* invalid("MissingIdentity")
        if (typeof raw !== "string") return yield* invalid("InvalidCredential")
        const vault = owner.vault
        yield* Effect.suspend(() =>
          vault.write(secretAddress(owner, vendor, id, kind), Redacted.make(raw)),
        ).pipe(Effect.catchCause((cause) => providerFailure(invalid("WriteFailed"), cause)))
      })
    if (vendor === "e2b") {
      if ("trafficAccessToken" in attrs) yield* write("trafficAccessToken", attrs.trafficAccessToken)
    } else {
      if ("url" in attrs) yield* write("previewUrl", attrs.url)
      if ("previewToken" in attrs) yield* write("previewToken", attrs.previewToken)
      if ("token" in attrs) yield* write("previewToken", attrs.token)
      if ("preview" in attrs && typeof attrs.preview === "object" && attrs.preview !== null) {
        if ("token" in attrs.preview) yield* write("previewToken", attrs.preview.token)
        if ("url" in attrs.preview) yield* write("previewUrl", attrs.preview.url)
      }
    }
  })
}

function override(
  type: Type,
  vendor: Registration,
  store: ScopedStore,
  registry: Registrations["Service"],
): Registration {
  const { modes } = vendor
  function resolve(news: Fields, fqn: string) {
    return Effect.gen(function* () {
      const deployment = yield* currentDeployment
      if (type === apiKey) throw new Error("E2B.ApiKey persists irrecoverable keys. Use an external vault")
      if (!deployment) return news
      const secrets = store(deployment)
      const revision = credential(type, news)
      if (revision && (type === awsSecret || type === edgeSecret || type === flySecret)) {
        const value = secrets.get(type, fqn, "", revision)
        return type === awsSecret ? { ...news, secretString: value } : { ...news, value }
      }
      if (!news.env || !Object.values(news.env).some(marker)) return news
      const env = { ...news.env }
      for (const [key, value] of Object.entries(env)) {
        const revision = marker(value)
        if (revision) {
          const secret = secrets.get(type, fqn, key, revision)
          // E2B passes envVars straight to its JSON codec. Other vendors
          // explicitly unwrap Redacted and use it for log redaction.
          env[key] = type === "E2B.Sandbox" ? Redacted.value(secret) : secret
        }
      }
      return { ...news, env }
    })
  }
  function scrub(fqn: string, props: Fields | undefined, attrs: object, write = false) {
    return Effect.gen(function* () {
      if (type === apiKey) return pick(attrs, attributes[type])
      if (type === awsSecret || type === edgeSecret || type === flySecret)
        return credential(type, props) ? pick(attrs, attributes[type]) : attrs
      const owner = yield* registration(registry, type, fqn)
      if (type === "Neon.Project" || type === "Neon.Branch" || type === "Fly.Postgres")
        return owner ? scrubDatabase(type, attrs, owner) : attrs
      if (!owner && !Object.values(props?.env ?? {}).some(marker)) return attrs
      if (write && owner && (type === "E2B.Sandbox" || type === "Daytona.Sandbox"))
        yield* vaultCredentials(type, attrs, owner)
      const result = pick(attrs, attributes[type])
      if (type === "Daytona.Sandbox" && result.program && typeof result.program === "object")
        result.program = pick(result.program, ["port", "sessionId", "commandId", "codeHash", "envHash"])
      return result
    })
  }
  return {
    ...vendor,
    ...(modes && {
      modes: {
        live: Effect.map(modes.live, (service) => override(type, service, store, registry)),
        local: Effect.map(modes.local, (service) => override(type, service, store, registry)),
      },
    }),
    ...(vendor.read && {
      read: (input) =>
        Effect.gen(function* () {
          const attrs = yield* vendor.read!(input)
          return attrs ? yield* scrub(input.fqn, input.olds, attrs) : undefined
        }),
    }),
    ...(vendor.observe && {
      observe: (input) =>
        Effect.gen(function* () {
          const attrs = yield* vendor.observe!(input)
          return attrs === undefined || attrs === Unresolved
            ? attrs
            : yield* scrub(input.fqn, input.news, attrs)
        }),
    }),
    ...(vendor.precreate && {
      precreate: (input) =>
        Effect.gen(function* () {
          const news = yield* resolve(input.news, input.fqn)
          return yield* vendor.precreate!(news === input.news ? input : { ...input, news }).pipe(
            Effect.flatMap((attrs) => scrub(input.fqn, input.news, attrs, true)),
          )
        }),
    }),
    reconcile: (input) =>
      Effect.gen(function* () {
        const news = yield* resolve(input.news, input.fqn)
        return yield* vendor
          .reconcile(news === input.news ? input : { ...input, news })
          .pipe(Effect.flatMap((attrs) => scrub(input.fqn, input.news, attrs, true)))
      }),
  }
}

// Direct registrations take precedence over collections. No vendor object or
// shared mode is mutated. The outer Modal wrapper also runs on a cold destroy.
const registrations = Layer.unwrap(
  Effect.gen(function* () {
    const secrets = yield* SecretStore
    const registry = yield* Registrations
    const layers = yield* Effect.forEach(types, (type) =>
      Effect.gen(function* () {
        const found = yield* Provider.tryFindProviderRegistrationByType<Vendor>(type)
        return Option.isNone(found)
          ? Layer.empty
          : Provider.effect(
              Resource<Vendor>(type),
              Effect.succeed(override(type, found.value, secrets, registry)),
            )
      }),
    )
    return Layer.mergeAll(Layer.empty, ...layers)
  }),
)

const modal = Layer.unwrap(
  Effect.gen(function* () {
    const found = yield* Provider.tryFindProviderRegistrationByType<Modal.Sandbox>("Modal.Sandbox")
    if (Option.isNone(found)) return Layer.empty
    const { modalLifecycle } = yield* Effect.promise(() => import("./modalSandboxLifecycle.js"))
    return Provider.effect(
      Resource<Modal.Sandbox>("Modal.Sandbox"),
      Effect.succeed(modalLifecycle(found.value, yield* Registrations)),
    )
  }),
)

export const protectedProviders = Layer.fresh(
  modal.pipe(
    Layer.provideMerge(registrations),
    Layer.provideMerge(
      Layer.merge(
        store,
        Layer.sync(Registrations, () => new WeakMap()),
      ),
    ),
  ),
)
