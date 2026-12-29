import { Cause, Equal, Exit, Schema } from "effect"
import { useKey, type Mount } from "./Compile.js"
import * as Protocol from "./ResourceProtocol.js"
import * as Publication from "./Publication.js"
import * as Journal from "./RetryJournal.js"
import type { Frame, Member } from "./Snapshot.js"
import { definition } from "./State.js"
import { valid } from "./Identity.js"
import { fail, isRecord } from "./Types.js"

const validators = new WeakMap<object, (value: unknown) => boolean>()
function matches(schema: Schema.Constraint | undefined, value: unknown) {
  if (!schema) return value === undefined
  let test = validators.get(schema.ast)
  if (!test) {
    test = Schema.is(Schema.make<Schema.Top>(schema.ast))
    validators.set(schema.ast, test)
  }
  return test(value)
}
// The public result codec covers all alternatives. A retained configuration
// selects just one terminal in each Compound, including Parallel regions.
function selected(frame: Frame, index: number, exit: Exit.Exit<unknown, unknown>): boolean {
  const node = frame.program.nodes[index]!
  if (node.kind === "Compound") {
    const child = node.children.find((i) => frame.data[i])
    return child !== undefined && selected(frame, child, exit)
  }
  if (node.kind === "Parallel") {
    if (Exit.isFailure(exit) || !isRecord(exit.value)) return false
    const regions = exit.value
    return node.children.every((i) => {
      const region = regions[frame.program.nodes[i]!.tag]
      return Exit.isExit(region) && selected(frame, i, region)
    })
  }
  const codec = definition(node.ref).result
  if (node.kind === "Done") return Exit.isSuccess(exit) && matches(codec, exit.value)
  return (
    node.kind === "Error" &&
    Exit.isFailure(exit) &&
    !Cause.hasDies(exit.cause) &&
    exit.cause.reasons.some(Cause.isFailReason) &&
    exit.cause.reasons.every((r) => !Cause.isFailReason(r) || matches(codec, r.error))
  )
}
export function result(frame: Frame) {
  if (
    !valid(frame.instanceId, 255) ||
    !Number.isSafeInteger(frame.facets.depth) ||
    frame.facets.depth < 0 ||
    frame.facets.depth > frame.facets.ancestors.length
  )
    fail("InvalidSnapshotIdentity")
  const lineage = new Set<string>()
  for (const identity of frame.ancestry) {
    const key = JSON.stringify([identity.chartName, identity.instanceId])
    if (!valid(identity.instanceId, 255) || !valid(identity.chartName, 139) || lineage.has(key))
      fail("InvalidSnapshotIdentity")
    lineage.add(key)
  }
  const { spec } = frame.program.chart
  if (
    frame._tag === "Done" &&
    (!matches(spec.output, frame.value) || !selected(frame, 0, Exit.succeed(frame.value)))
  )
    fail("InvalidTerminalResult")
  if (frame._tag === "Error" || frame._tag === "Escalated") {
    const cause = frame.cause
    if (!cause?.reasons.length || (frame._tag === "Error" && !selected(frame, 0, Exit.failCause(cause))))
      return fail("InvalidTerminalResult")
    for (const r of cause.reasons)
      if (Cause.isFailReason(r) && !matches(spec.error, r.error)) fail("InvalidTerminalResult")
  }
  // A machine that ended before it started was never given its Resources. It has
  // no states, so nothing in it can use one.
  if (frame.active.length) Protocol.validateDelegations(frame.program, frame.facets.delegations)
  if (frame._tag === "Running")
    for (const mount of frame.program.mounts) {
      if (!frame.data[mount.owner]) continue
      if (mount.site.kind === "Provider") {
        if (!frame.facets.providers[Protocol.providerId(frame, mount, frame.facets.providers)]?.open)
          fail("MissingResourceProvider", mount.name)
      } else if ((mount.mode !== "single" || mount.site.kind === "Child") && !frame.work[mount.index])
        fail("MissingCohort", mount.name)
    }
}
function authority(frame: Frame, m: Mount, r: Member, options: Protocol.Options) {
  if (Object.keys(r.bindings ?? {}).length !== m.uses.length) fail("InvalidResourceBindings", m.name)
  for (const use of m.uses) {
    const actual = r.bindings?.[useKey(use)] ?? fail("InvalidResourceBindings", m.name)
    const expected = Protocol.bindingFor(frame.program, frame, m, use, {
      delegations: frame.facets.delegations,
      book: frame.facets.providers,
    })
    if (expected.provider !== actual.provider || !Equal.equals(actual.foreign, expected.foreign))
      fail("InvalidResourceBindings", m.name)
    if (m.site.kind === "Child") {
      Protocol.validateDelegation(use, actual)
      if ("scope" in expected) {
        const policy = use.source.policy
        if (
          !isRecord(policy) ||
          typeof policy.narrows !== "function" ||
          policy.narrows({ parent: expected.scope, child: actual.scope }) !== true
        )
          fail("ResourceScopeMustNarrow", m.name)
      }
    } else if (!Equal.equals(actual.scope, expected.scope)) fail("InvalidResourceBindings", m.name)
  }
  const claims = r.claims ?? []
  const seen = new Set<string>()
  const paths = new Map<string, Protocol.Claim>()
  for (const c of claims) {
    if (
      seen.has(c.id) ||
      c.grant.id !== c.id ||
      c.grant.arming !== r.ref ||
      c.grant.attempt !== r.attempt ||
      c.owner !== r.ref ||
      c.id !== Protocol.grantId(r.ref, r.attempt, c.provider, c.path)
    )
      fail("InvalidResourceClaim", m.name)
    seen.add(c.id)
    for (const path of [c.path, ...(c.aliases ?? [])]) {
      const key = JSON.stringify(path)
      if (paths.has(key)) fail("InvalidResourceClaim", m.name)
      paths.set(key, c)
    }
    const p = frame.facets.providers[c.provider]
    if (p) {
      const entry = p.ledger.entries.find((e) => e.id === c.id)
      if (r.status === "Running" && r.refusal === undefined) {
        if (!entry || entry.status !== "Granted") fail("InvalidResourceAuthority", m.name)
      } else if (r.status === "Waiting") {
        // A promoted waiter can already hold its grant while Wake is pending.
        if ((c.contention === "Wait") !== !!entry) fail("InvalidResourceAuthority", m.name)
      } else if (entry) fail("InvalidResourceAuthority", m.name)
      if (
        entry &&
        (entry.keyId !== c.keyId ||
          entry.contention !== c.contention ||
          entry.permits !== c.permits ||
          entry.serviceClass !== c.serviceClass ||
          !Equal.equals(p.owners[entry.id], Protocol.ownerOf(frame, r)))
      )
        fail("InvalidResourceAuthority", m.name)
    }
  }
  if (r.status === "Waiting" && !claims.some((c) => c.contention === "Wait"))
    fail("InvalidResourceAuthority", m.name)
  if (m.inputPlan?.uses.length)
    m.inputPlan.map(r.input, "durable", "durable", (marker, path, value) => {
      const use = m.uses.find((u) => u.direction === "Input" && u.source === marker.resource)!
      const key = JSON.stringify(path),
        c = paths.get(key)
      if (
        !isRecord(value) ||
        !c ||
        r.bindings?.[useKey(use)]?.provider !== c.provider ||
        c.contention !== marker.contention ||
        c.permits !== value.permits ||
        c.serviceClass !== value.serviceClass ||
        Protocol.keyId(options, marker.resource, value.key, c.provider) !== c.keyId ||
        (!Object.is(c.key, value.key) &&
          Protocol.keyId(options, marker.resource, c.key, c.provider) !== c.keyId)
      )
        return fail("InvalidResourceClaim", m.name)
      paths.delete(key)
      return value
    })
  if (paths.size) fail("InvalidResourceClaim", m.name)
}
export function work(frame: Frame, m: Mount, r: Member, options: Protocol.Options) {
  const site = m.site
  if (site.kind === "Provider") return fail("InvalidArming", m.name)
  if (
    !matches(m.inputPlan?.durable ?? site.spec.input, r.input) ||
    !matches(m.declaration.retry?.spec.input, r.retryInput)
  )
    fail("InvalidMemberInput", m.name)
  const timer = site.kind === "Timer",
    settled = r.status === "Settled",
    waiting = r.status === "Retrying",
    publishing = r.status === "Publishing"
  if (
    (waiting || (timer && !settled)) !== (r.deadline !== undefined) ||
    (timer && r.attempt !== 1) ||
    (r.delivery && r.delivery.finished !== (waiting || publishing || settled)) ||
    (publishing && !r.delivery?.delivery) ||
    (site.kind === "Child" && (!Number.isSafeInteger(r.depth) || r.depth! < 0)) ||
    (site.kind === "Child"
      ? !Number.isSafeInteger(r.childThrough) ||
        r.childThrough! < 0 ||
        r.childThrough! > frame.seq - r.revision
      : r.childThrough !== undefined) ||
    (site.kind !== "Child" && r.depth !== undefined) ||
    (r.exit !== undefined) !== (settled || publishing) ||
    (settled && m.mode === "single" && site.kind !== "Child")
  )
    fail("InvalidMemberPhase", m.name)
  const cancelled = !!r.exit && Exit.isFailure(r.exit) && Cause.hasInterruptsOnly(r.exit.cause)
  const count =
    waiting || (cancelled && r.retryJournal?.evaluations.length === r.attempt) ? r.attempt : r.attempt - 1
  if (count || r.retryJournal) {
    if (!r.retryJournal) return fail("MissingRetryJournal", m.name)
    Journal.validate(m, r.retryJournal, count)
    if (waiting && r.deadline !== r.retryJournal.deadline) fail("InvalidRetryJournal", m.name)
  }
  if (
    r.refusal !== undefined &&
    site.kind === "Activity" &&
    (!matches(m.failure, r.refusal) || publishing || r.status === "Waiting")
  )
    fail("InvalidResourceRefusal", m.name)
  if (publishing) {
    if (!r.publications || !r.exit) return fail("MissingManifest", m.name)
    const manifest = Publication.verify(m, r, r.exit, r.publications, options)
    if (r.publications.some((o) => !o.keyId)) fail("InvalidManifest", m.name)
    const allowed = new Set(manifest.map(Publication.address))
    for (const confirmed of r.confirmed ?? [])
      if (!allowed.delete(confirmed)) fail("InvalidPublicationConfirmation", m.name)
    if (!allowed.size) fail("InvalidPublicationConfirmation", m.name)
    if (r.publicationRetry) Journal.validate(m, r.publicationRetry, r.attempt, r.retryJournal, r.exit)
  } else {
    if (r.publications || r.confirmed || r.publicationRetry) fail("UnexpectedManifest", m.name)
    if (r.exit) Publication.manifest(m, r, r.exit, options)
  }
  if (!(site.kind === "Child" && settled && r.refusal !== undefined)) authority(frame, m, r, options)
}
function externalOwner(owner: Protocol.Requester) {
  // A local grant cannot become foreign just by editing the owner record.
  try {
    const ref: unknown = JSON.parse(owner.ref)
    return (
      Array.isArray(ref) &&
      ref[0] === "Ref/v1" &&
      ref[1] === owner.chartName &&
      ref[2] === owner.instanceId &&
      ref[4] === (owner.key ?? null)
    )
  } catch {
    return false
  }
}
export function provider(p: Protocol.Provider, m: Mount, options: Protocol.Options) {
  if (!Protocol.matchesProvider(p, m) || !matches(p.resource.spec.profile, p.profile))
    fail("InvalidResourceProvider", m.name)
  const generations = new Set<string>()
  for (const [keyId, held] of Object.entries(p.retention)) {
    if (
      !p.resource.expiration ||
      !Number.isFinite(held.deadline) ||
      held.keyId !== keyId ||
      !held.generation ||
      generations.has(held.generation) ||
      typeof held.detached !== "boolean" ||
      (!p.open && !held.detached) ||
      Protocol.keyId(options, p.resource, held.key, p.id) !== keyId
    )
      fail("InvalidResourceRetention", p.id)
    generations.add(held.generation)
  }
  for (const entry of p.ledger.entries) {
    const owner = p.owners[entry.id]
    if (
      !owner ||
      owner.ref !== entry.owner ||
      !Number.isSafeInteger(owner.attempt) ||
      owner.attempt < 1 ||
      ((owner.chartName !== p.chartName || owner.instanceId !== p.instanceId) && !externalOwner(owner)) ||
      Protocol.keyId(options, p.resource, entry.key, p.id) !== entry.keyId
    )
      fail("InvalidResourceLedger", p.id)
  }
}
