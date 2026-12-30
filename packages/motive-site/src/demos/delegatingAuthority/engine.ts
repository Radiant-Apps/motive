import {
  compile,
  Delivery,
  Identity,
  Kernel,
  ResourceProtocol,
  type Decision,
} from "@radiantops/motive/driver"
import { Effect, Exit, Option, Predicate, Schema } from "effect"
import {
  allows,
  DocumentStore,
  Limit,
  middle,
  narrows,
  owner,
  Reader,
  reader,
  Request,
} from "./documents.js"

export const publicScope: Limit = { prefix: "acme/public/", max: 1, tier: "normal" }
export const handbook: Request = { path: "acme/public/handbook.md", permits: 1, serviceClass: "normal" }
const root = compile(owner)
const relay = compile(middle)
const leaf = compile(reader)

function birth(parent: Decision) {
  const child = parent.snapshot.children[0]!
  return {
    instanceId: Identity.child(child),
    ancestors: parent.snapshot.ancestry,
    book: parent.book,
    delegations: child.bindings!,
    beginOnArm: true,
  }
}

export type Incoming = "Valid" | "Dropped" | "Malformed"
export function delegate(scope: Limit, incoming: Incoming) {
  const parent = Kernel.boot(root, { scope, request: handbook })
  const options = birth(parent)
  const [key, binding] = Object.entries(options.delegations)[0]!
  const grant =
    incoming === "Dropped"
      ? { provider: binding.provider }
      : incoming === "Malformed"
        ? { ...binding, scope: {} }
        : binding
  const pinned = Schema.is(Limit)(grant.scope) ? grant.scope : undefined
  const checks = pinned && narrows(pinned, scope)
  try {
    const step = Kernel.boot(relay, parent.snapshot.children[0]!.input, {
      ...options,
      delegations: { [key]: grant },
    })
    const child = Object.values(birth(step).delegations)[0]!
    return {
      incoming: grant.scope,
      checks,
      scope: Schema.decodeUnknownSync(Limit)(child.scope),
      law: undefined,
    }
  } catch (error) {
    if (
      !Predicate.hasProperty(error, "_tag") ||
      (error._tag !== "ChildInputMustBeAttenuated" && error._tag !== "ResourceScopeMustNarrow")
    )
      throw error
    return { incoming: grant.scope, checks, scope: undefined, law: error._tag }
  }
}

// Close just the mount in the kernel's provider book. Exiting Owner in a
// running application would also cancel its children, obscuring admission.
function close(parent: Decision) {
  const tx = new ResourceProtocol.Transaction(root, parent.snapshot, 0, { book: parent.book }, () => {})
  tx.close(root.mounts[root.providers[0]!]!)
  return tx.finish()
}

export function admit(request: Request, closed: boolean) {
  const parent = Kernel.boot(root, { scope: publicScope, request })
  const step = Kernel.boot(relay, parent.snapshot.children[0]!.input, birth(parent))
  const child = Kernel.boot(leaf, step.snapshot.children[0]!.input, {
    ...birth(step),
    book: closed ? close(parent) : step.book,
  })
  const activity = child.snapshot.activities[0]!
  const claim = activity.claims![0]!
  const provider = child.book[claim.provider]!
  const scope = Schema.decodeUnknownSync(Limit)(Object.values(activity.bindings!)[0]!.scope)
  const key = Schema.decodeUnknownSync(Schema.String)(claim.key)
  const serviceClass = Schema.decodeUnknownSync(Request.fields.serviceClass)(claim.serviceClass)
  const calls: string[] = []
  const hooks = DocumentStore.of({
    acquire: (args) =>
      Effect.sync(() => {
        calls.push(args.key)
        return args.key === handbook.path ? "Handbook" : "Document at " + args.key
      }),
  })
  const exit =
    activity.refusal !== undefined
      ? Exit.fail(activity.refusal)
      : Effect.runSyncExit(
          hooks.acquire({
            ...ResourceProtocol.acquisition(provider, claim),
            key,
            serviceClass,
            profile: undefined,
            provenance: { _tag: "ExternalAdmission", admissionId: claim.owner },
          }),
        )
  const next = Kernel.step(
    leaf,
    child.snapshot,
    {
      ...activity,
      _tag: "Outcome",
      exit,
      finish: Delivery.finish(activity.delivery!),
    },
    { book: child.book },
  )
  const result = Option.getOrThrow(next.snapshot.at(Reader))
  return {
    scope,
    checks: allows(scope, { key, permits: claim.permits, serviceClass }),
    entries: provider.ledger.entries.length,
    calls,
    open: provider.open,
    channel: result.error ? "Read.Error" : "Read.Done",
    payload: result.error ?? result.value,
    status: String(next.snapshot._tag),
  }
}
