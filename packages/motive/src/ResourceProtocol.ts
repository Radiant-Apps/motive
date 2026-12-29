import { Schema } from "effect"
import type * as Resource from "./Resource.js"
import type { Path } from "./Projection.js"
import type { Program, Mount, Use } from "./Compile.js"
import { useKey } from "./Compile.js"
import type { Identity, Member } from "./Snapshot.js"
import * as Queue from "./Scheduling.js"
import { digest } from "./Identity.js"
import { resourceKeyId } from "./KeyLimit.js"
import { fail, isRecord } from "./Types.js"

export { acquire, reconcile, release as withdraw } from "./Scheduling.js"
export type { Ledger, Request, Coordinate } from "./Scheduling.js"
export interface Requester extends Identity {
  readonly ref: string
  readonly attempt: number
  readonly mount: number
  readonly key?: string
}
export interface Provider extends Identity {
  /** A move changes the mount, never the address used by grants and durable operations. */
  readonly alias?: { readonly origin: string; readonly destination: string }
  readonly id: string
  readonly mount: number
  readonly resource: Resource.Base
  readonly profile: unknown
  readonly open: boolean
  readonly ledger: Queue.Ledger
  readonly retention: Readonly<Record<string, Retention>>
  readonly owners: Readonly<Record<string, Requester>>
}
export interface Retention {
  readonly keyId: string
  readonly key: unknown
  readonly generation: string
  readonly deadline?: number
  readonly detached: boolean
}
export type LedgerTable = Readonly<Record<string, Provider>>
export interface Binding {
  readonly provider: string
  readonly scope?: unknown
  readonly foreign?: import("./ResourceLedger.js").Foreign
}
export interface Claim extends Queue.Request {
  readonly provider: string
  readonly path: Path
  readonly aliases?: readonly Path[]
  readonly grant: Resource.Grant
}
export interface Output {
  readonly provider: string
  readonly path: Path
  readonly key: unknown
  readonly keyId?: string
}
export type { Confirmation } from "./Delivery.js"
export type Duty =
  | {
      readonly _tag: "Release"
      readonly provider: Provider
      readonly acquisition: Omit<Resource.Acquisition<Resource.Base>, "provenance">
      readonly disposition: Resource.Disposition
    }
  | {
      readonly _tag: "Settle"
      readonly provider: Provider
      readonly operation: Omit<Resource.Settlement<Resource.Base>, "commit" | "provenance">
    }
  | { readonly _tag: "Expiry"; readonly provider: Provider; readonly retention: Retention }
  | { readonly _tag: "Wake"; readonly target: Requester; readonly refusal?: "Closed" | "ExceedsCapacity" }
export interface Options {
  readonly book?: LedgerTable
  readonly delegations?: Readonly<Record<string, Binding>>
  readonly keyIdentity?: (resource: Resource.Base, key: unknown, provider?: string) => string
  readonly authorize?: (
    provider: Provider | undefined,
    requester: Requester,
    use: Use,
    binding: Binding,
    claim?: Claim,
  ) => boolean
}
/** Scope deduplication to the committing instance even when the provider
 * is shared by unrelated roots at the same local revision. */
export function commit(
  owner: Identity,
  seq: number,
  actionIndex: number,
  startId?: string,
): Resource.Commit {
  const { chartName, instanceId } = owner
  const parts = ["Settlement/v1", chartName, instanceId, seq, actionIndex]
  return Object.freeze({
    chartName,
    instanceId,
    seq,
    actionIndex,
    id: JSON.stringify(startId === undefined ? parts : [...parts, startId]),
  })
}
export function providerId(owner: Identity, mount: Pick<Mount, "id">, book?: LedgerTable): string {
  const id = JSON.stringify(["Provider/v1", owner.chartName, owner.instanceId, mount.id])
  if (!book || book[id]) return id
  for (const p of Object.values(book))
    if (
      p.alias?.destination === mount.id &&
      p.chartName === owner.chartName &&
      p.instanceId === owner.instanceId
    )
      return p.id
  return id
}
export function matchesProvider(p: Provider, m: Mount) {
  const alias = p.alias
  return alias
    ? !!alias.origin && alias.destination === m.id && p.id === providerId(p, { id: alias.origin })
    : p.id === providerId(p, m)
}
/** Inspect a provider from the current snapshot. An occupied ledger keeps
 * its old scheduling rules until it reopens empty, even after a migration.
 * Capacity changes apply immediately and do not count as policy drift. */
export function retainedPolicy(program: Program, provider: Provider) {
  if (!provider.open) return
  const mount = program.mounts[provider.mount]
  if (!mount || mount.site.kind !== "Provider" || !matchesProvider(provider, mount))
    return fail("ProviderRequired")
  const { policy, classes, exclusive } = provider.ledger
  const active = { policy, classes, exclusive }
  const declared = {
    policy: mount.options.discipline ?? Queue.Discipline.fifo,
    classes: mount.site.source.classification?.names ?? [],
    exclusive: mount.options.exclusive ?? false,
  }
  if (!same(active, declared)) return { active, declared }
}
/** Names one attempt's use of a provider. All of its parts are saved beside it, so this only has to be unique. */
export function grantId(ref: string, attempt: number, provider: string, path?: Path): string {
  return digest(JSON.stringify(["Grant/v1", ref, attempt, provider, path ?? null]))
}
/** Canonical native keys. Hosts may supply a pre-encoded identity for an opaque codec. */
export function canonical(value: unknown): string {
  if (value === undefined) return "undefined"
  return JSON.stringify(value, (_k, x: unknown) => {
    if (typeof x === "bigint") return { $bigint: x.toString() }
    if (typeof x === "number" && !Number.isFinite(x)) return fail("NonFiniteResourceKey")
    if (x instanceof Set) return { $set: Array.from(x, canonical).sort() }
    if (x instanceof Map)
      return {
        $map: Array.from(x, ([k, v]) => [canonical(k), canonical(v)] as const).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        ),
      }
    return x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, Reflect.get(x, k)]),
        )
      : x
  })
}
/** Whether a granted request can start, from a saved ledger and the saved
 * releases of its provider that are unfinished. Saved keys are compared with
 * saved keys, because both went through the provider's codec. */
export function vacant(
  ledger: {
    readonly capacity: number | null
    readonly exclusive: boolean
    readonly entries: readonly Omit<Queue.Coordinate, "finish">[]
  },
  id: string,
  releases: readonly string[],
) {
  const owed = releases.map((payload) => {
    const { operation }: { operation: { key: unknown; permits: number } } = JSON.parse(payload)
    return { permits: operation.permits, keyId: canonical(operation.key) }
  })
  const entries = ledger.entries.map((e) => ({ ...e, keyId: canonical(e.key) }))
  return Queue.vacant({ ...ledger, entries, capacity: ledger.capacity ?? Infinity }, id, owed)
}
/** Whether two encoded View values are equal. A value can carry its own code,
 * such as toJSON, that throws when it is read. It then counts as changed. */
export function same(left: unknown, right: unknown): boolean {
  try {
    return canonical(left) === canonical(right)
  } catch {
    return false
  }
}
/** A primitive with no transform has identical native and wire identity. */
export function nativeKey(resource: Resource.Base) {
  const ast = resource.spec.key.ast
  return (
    ast.encoding === undefined &&
    (ast._tag === "String" || ast._tag === "Number" || ast._tag === "Boolean" || ast._tag === "Literal")
  )
}
export function keyId(options: Options, source: Resource.Base, value: unknown, provider?: string): string {
  if (!Schema.is(Schema.make<Schema.Top>(source.spec.key.ast))(value))
    fail("InvalidResourceKey", source.tag)
  return resourceKeyId(source.tag, options.keyIdentity?.(source, value, provider) ?? canonical(value))
}
export function ownerOf(id: Identity, m: Member): Requester {
  return Object.freeze({
    chartName: id.chartName,
    instanceId: id.instanceId,
    ref: m.ref,
    attempt: m.attempt,
    mount: m.mount,
    ...(m.key !== undefined && { key: m.key }),
  })
}
function checkedPolicy(policy: unknown, name: "allows" | "narrows", args: unknown) {
  const decision: unknown =
    isRecord(policy) && typeof policy[name] === "function" ? policy[name](args) : undefined
  if (typeof decision !== "boolean") return fail("ResourcePolicyMustReturnBoolean", name)
  return decision
}
/** Every imported attenuable Input requires an explicit checked scope,
 * including rebinding a stored delegation before a site first becomes active. */
export function validateDelegation(use: Use, binding: Binding): void {
  if (!binding || typeof binding.provider !== "string" || !binding.provider.length)
    fail("InvalidResourceDelegation", use.source.tag)
  if (use.direction === "Input" && use.source.scope) {
    if (
      !("scope" in binding) ||
      binding.foreign ||
      !Schema.is(Schema.make<Schema.Top>(use.source.scope.ast))(binding.scope)
    )
      fail("ChildInputMustBeAttenuated", use.source.tag)
  } else if ("scope" in binding) fail("ResourceCannotBeAttenuated", use.source.tag)
}
export function validateDelegations(program: Program, bindings: Readonly<Record<string, Binding>>): void {
  for (const use of program.requirements) {
    const binding = bindings[useKey(use)] ?? fail("ResourceRequirementsNotClosed", useKey(use))
    validateDelegation(use, binding)
  }
  for (const id of Object.keys(bindings))
    if (!program.requirements.some((u) => useKey(u) === id)) fail("UnexpectedResourceBinding", id)
}
export function bindingFor(
  program: Program,
  owner: Identity,
  mount: Mount,
  use: Use,
  options: Options,
): Binding {
  const key = useKey(use)
  const index = program.bindings[mount.index]![key]
  if (index !== undefined)
    return Object.freeze({ provider: providerId(owner, program.mounts[index]!, options.book) })
  const forwarded = mount.declaration.bindings.find(([s]) => s.name === use.slot)?.[1]
  const address = forwarded?.kind === "Slot" ? useKey({ ...use, slot: forwarded.name }) : key
  const binding = options.delegations?.[address] ?? fail("ResourceRequirementsNotClosed", address)
  validateDelegation(use, binding)
  return binding
}
export function delegate(
  program: Program,
  owner: Identity,
  mount: Mount,
  options: Options,
  evaluate: (value: unknown) => unknown,
) {
  const result: Record<string, Binding> = Object.create(null)
  for (const use of mount.uses) {
    const binding = bindingFor(program, owner, mount, use, options)
    const restrictions = mount.declaration.attenuation.filter(
      (a) => a.ref.source === use.source && (a.ref.kind !== "Slot" || a.ref.name === use.slot),
    )
    if (
      mount.site.kind === "Child" &&
      use.direction === "Input" &&
      use.source.scope &&
      restrictions.length !== 1
    )
      fail("ChildInputMustBeAttenuated", use.source.tag)
    const restriction = restrictions[0]
    if (!restriction) {
      result[useKey(use)] = binding
      continue
    }
    if (!use.source.scope || use.direction !== "Input" || binding.foreign)
      return fail("ResourceCannotBeAttenuated", use.source.tag)
    const scope = Schema.make<Schema.Top>(use.source.scope.ast).make(evaluate(restriction.value))
    if (
      "scope" in binding &&
      !checkedPolicy(use.source.policy, "narrows", { parent: binding.scope, child: scope })
    )
      return fail("ResourceScopeMustNarrow", use.source.tag)
    result[useKey(use)] = Object.freeze({ ...binding, scope })
  }
  return Object.freeze(result)
}
function unavailable(resource: Resource.Base, c: Claim, reason: typeof Resource.UnavailableReason.Type) {
  return Object.freeze({
    _tag: "ResourceUnavailable",
    resource: resource.tag,
    key: c.key,
    permits: c.permits,
    path: c.path,
    reason,
  })
}
export function acquisition(
  p: Provider,
  c: Claim,
): Omit<Resource.Acquisition<Resource.Base>, "provenance"> {
  return Object.freeze({
    provider: p.id,
    owner: c.owner,
    profile: p.profile,
    path: c.path,
    grant: c.grant,
    key: c.key,
    permits: c.permits,
    ...(c.serviceClass !== undefined && { serviceClass: c.serviceClass }),
  })
}
export function operation(
  p: Provider,
  member: Member,
  path: Path,
): Omit<Resource.Operation<Resource.Base>, "provenance"> {
  return Object.freeze({
    provider: p.id,
    owner: member.ref,
    profile: p.profile,
    path,
    grant: Object.freeze({
      id: grantId(member.ref, member.attempt, p.id),
      arming: member.ref,
      attempt: member.attempt,
    }),
  })
}
export function durable(
  program: Program,
  owner: Identity,
  mount: Mount,
  m: Member,
  options: Options,
): Member {
  if (!mount.uses.length) return m
  const bindings = delegate(program, owner, mount, options, (v) => v)
  const claims: Claim[] = []
  const seen = new Map<string, Claim>()
  let aliases: Map<string, Path[]> | undefined
  let waiting = false
  const input = mount.inputPlan?.map(m.input, "producer", "durable", (marker, path, claim) => {
    const use = mount.uses.find((u) => u.source === marker.resource && u.direction === "Input")!
    const provider = bindings[useKey(use)]!.provider
    if (
      !isRecord(claim) ||
      claim._tag !== "ResourceClaim" ||
      claim.resource !== marker.resource.tag ||
      typeof claim.permits !== "number"
    )
      return fail("ResourceClaimRequired", marker.resource.tag)
    const id = keyId(options, marker.resource, claim.key, provider)
    const attrs = {
      key: claim.key,
      permits: claim.permits,
      contention: marker.contention,
      ...(typeof claim.serviceClass === "string" && { serviceClass: claim.serviceClass }),
    }
    const address = JSON.stringify([provider, id])
    const previous = seen.get(address)
    if (previous) {
      if (
        previous.permits !== attrs.permits ||
        previous.contention !== attrs.contention ||
        previous.serviceClass !== attrs.serviceClass
      )
        fail("ResourceClaimConflict", marker.resource.tag)
      aliases ??= new Map()
      const paths = aliases.get(previous.id) ?? []
      paths.push(Object.freeze(path))
      aliases.set(previous.id, paths)
    } else {
      if (marker.contention === "Wait") {
        if (waiting) fail("MultipleWaitingResourceClaims")
        waiting = true
      }
      const grant = Object.freeze({
        id: grantId(m.ref, m.attempt, provider, path),
        arming: m.ref,
        attempt: m.attempt,
      })
      const c = Object.freeze({
        ...attrs,
        id: grant.id,
        grant,
        keyId: id,
        owner: m.ref,
        path: Object.freeze(path),
        provider,
      })
      seen.set(address, c)
      claims.push(c)
    }
    return attrs
  })
  if (aliases)
    for (const [i, claim] of claims.entries()) {
      const paths = aliases.get(claim.id)
      if (paths) claims[i] = Object.freeze({ ...claim, aliases: Object.freeze(paths) })
    }
  claims.sort((a, b) =>
    a.provider < b.provider
      ? -1
      : a.provider > b.provider
        ? 1
        : a.keyId < b.keyId
          ? -1
          : a.keyId > b.keyId
            ? 1
            : 0,
  )
  return Object.freeze({ ...m, input, claims: Object.freeze(claims), bindings })
}
export function reissue(m: Member): Member {
  const attempt = m.attempt + 1
  const claims = m.claims?.map((c) => {
    const grant = Object.freeze({
      id: grantId(m.ref, attempt, c.provider, c.path),
      arming: m.ref,
      attempt,
    })
    return Object.freeze({ ...c, owner: m.ref, grant, id: grant.id })
  })
  const { refusal: _refusal, delivery: _delivery, deadline: _deadline, ...row } = m
  return Object.freeze({
    ...row,
    ...(m.childThrough !== undefined && { childThrough: 0 }),
    attempt,
    status: "Running",
    ...(claims && { claims: Object.freeze(claims) }),
  })
}

/** A transaction owns a private overlay. Only the successful fold publishes it.
 * Local, descendant and foreign requests all use provider.id as their queue key. */
export class Transaction {
  private changes: Record<string, Provider> | undefined
  private withdrawn?: Set<string>
  /** Reconcile only after withdrawals and the new capacity are known. A
   * transient vacancy cannot grant a key being removed in the same decision. */
  flush() {
    if (!this.withdrawn) return
    for (const id of this.withdrawn) {
      const provider = this.book[id]!
      if (provider.open) this.change(provider, Queue.reconcile(provider.ledger))
    }
    this.withdrawn.clear()
  }
  constructor(
    readonly program: Program,
    readonly owner: Identity,
    readonly now: number,
    readonly options: Options,
    readonly record: (d: Duty) => void,
  ) {
    if (program.requirements.length || options.delegations)
      validateDelegations(program, options.delegations ?? {})
  }
  get book(): LedgerTable {
    return this.changes ?? this.options.book ?? noBook
  }
  private set(p: Provider): void {
    this.changes ??= { ...this.options.book }
    this.changes[p.id] = Object.freeze(p)
  }
  finish(): LedgerTable {
    return Object.freeze(this.book)
  }
  local(): LedgerTable {
    const table: Record<string, Provider> = {}
    for (const i of this.program.providers) {
      const id = providerId(this.owner, this.program.mounts[i]!, this.book)
      if (this.book[id]) table[id] = this.book[id]
    }
    return Object.freeze(table)
  }
  private change(p: Provider, ledger: Queue.Ledger, owners = p.owners, skip?: string) {
    if (p.ledger === ledger && p.owners === owners) return
    for (const before of p.ledger.entries)
      if (
        before.status === "Waiting" &&
        before.id !== skip &&
        ledger.entries.some((e) => e.id === before.id && e.status === "Granted")
      ) {
        this.record({ _tag: "Wake", target: p.owners[before.id]! })
      }
    this.set({ ...p, ledger, owners })
  }
  open(mount: Mount, capacity: number, profile: unknown): void {
    const site = mount.site
    if (site.kind !== "Provider") return fail("ProviderRequired")
    const id = providerId(this.owner, mount, this.book)
    const old = this.book[id]
    // An empty ledger takes this mount's policy, which a migration may have
    // changed. Its count goes on, because a store may remember the last one.
    const ledger = old?.ledger.entries.length
      ? Queue.reconcile(old.ledger, capacity)
      : Object.freeze({
          ...Queue.empty(
            capacity,
            mount.options.exclusive,
            mount.options.discipline,
            site.source.classification?.names,
          ),
          ...(old && { next: old.ledger.next }),
        })
    this.set({
      chartName: this.owner.chartName,
      instanceId: this.owner.instanceId,
      id,
      ...(old?.alias && { alias: old.alias }),
      mount: mount.index,
      resource: site.source,
      profile,
      ledger,
      owners: old?.owners ?? Object.freeze({}),
      retention: old?.retention ?? Object.freeze({}),
      open: true,
    })
  }
  resize(mount: Mount, capacity: number) {
    const p = this.book[providerId(this.owner, mount, this.book)]
    if (!p?.open || p.ledger.capacity === capacity) return
    if (capacity !== Infinity && (!Number.isSafeInteger(capacity) || capacity < 0)) fail("InvalidCapacity")
    let ledger = p.ledger
    const owners = { ...p.owners }
    for (const e of ledger.entries)
      if (e.status === "Waiting" && capacity > 0 && e.permits > capacity) {
        this.record({ _tag: "Wake", target: owners[e.id]!, refusal: "ExceedsCapacity" })
        delete owners[e.id]
        ledger = { ...ledger, entries: ledger.entries.filter((r) => r.id !== e.id) }
      }
    this.change(p, Queue.reconcile(ledger, capacity), Object.freeze(owners))
  }
  close(mount: Mount): void {
    const p = this.book[providerId(this.owner, mount, this.book)]
    if (!p?.open) return
    const owners = { ...p.owners }
    for (const e of p.ledger.entries)
      if (e.status === "Waiting") {
        this.record({ _tag: "Wake", target: owners[e.id]!, refusal: "Closed" })
        delete owners[e.id]
      }
    const ledger = Object.freeze({
      ...p.ledger,
      entries: Object.freeze(p.ledger.entries.filter((e) => e.status === "Granted")),
    })
    const retention = Object.fromEntries(
      Object.entries(p.retention).map(([id, item]) => [id, Object.freeze({ ...item, detached: true })]),
    )
    this.set({
      ...p,
      open: false,
      ledger,
      owners: Object.freeze(owners),
      retention: Object.freeze(retention),
    })
  }
  admit(mount: Mount, m: Member, forced?: "Closed" | "ExceedsCapacity"): Member {
    const bindings = m.bindings
    if (!bindings || mount.site.kind !== "Activity") return m
    const target = ownerOf(this.owner, m)
    const refused = (refusal: unknown): Member => {
      this.release(m, "Failed")
      return Object.freeze({ ...m, refusal, status: "Running" })
    }
    const authorize = (use: Use, p: Provider | undefined, binding: Binding, c?: Claim) => {
      if (binding.foreign && !this.options.authorize?.(p, target, use, binding, c)) return false
      if (c && "scope" in binding)
        return checkedPolicy(use.source.policy, "allows", {
          scope: binding.scope,
          claim: {
            _tag: "ResourceClaim",
            resource: use.source.tag,
            key: c.key,
            permits: c.permits,
            ...(c.serviceClass !== undefined && { serviceClass: c.serviceClass }),
          },
        })
      return true
    }
    // Waiting can only commit after all Output permissions for this exact
    // attempt were granted. Ready reuses them, even after policy revocation.
    // A retry gets a fresh attempt in Running and must ask again.
    for (const use of mount.uses)
      if (use.direction === "Output" && m.status !== "Waiting") {
        const binding = bindings[useKey(use)]!
        const p = this.book[binding.provider]
        const allowed = authorize(use, p, binding)
        if (!allowed || !p?.open)
          return refused({
            _tag: "ResourcePublicationRefused",
            resource: use.source.tag,
            reason: allowed ? "Closed" : "Unauthorized",
          })
      }
    // Queue at the one waiting provider first. No other permit is held during
    // the wait. Commit the remaining immediate claims together or none of them.
    const proposals: Provider[] = []
    const claims = m.claims ?? []
    for (const c of [
      ...claims.filter((c) => c.contention === "Wait"),
      ...claims.filter((c) => c.contention !== "Wait"),
    ]) {
      const use = mount.uses.find(
        (u) => u.direction === "Input" && bindings[useKey(u)]?.provider === c.provider,
      )!
      const p = proposals.findLast((x) => x.id === c.provider) ?? this.book[c.provider]
      const replay = p?.ledger.entries.some((e) => e.id === c.id)
      if (!replay && !authorize(use, p, bindings[useKey(use)]!, c))
        return refused(unavailable(use.source, c, "Unauthorized"))
      if (!p?.open || forced) return refused(unavailable(use.source, c, forced ?? "Closed"))
      const retained = p.retention[c.keyId]
      if (
        use.source.expiration &&
        (!retained || (retained.deadline !== undefined && retained.deadline <= this.now))
      )
        return refused(unavailable(use.source, c, "Expired"))
      const request = Queue.acquire(p.ledger, c)
      if (request.status === "Busy" || request.status === "ExceedsCapacity")
        return refused(unavailable(use.source, c, request.status))
      const next = { ...p, ledger: request.ledger, owners: Object.freeze({ ...p.owners, [c.id]: target }) }
      if (request.status === "Waiting") {
        this.set(next)
        return Object.freeze({ ...m, status: "Waiting" })
      }
      proposals.push(next)
    }
    for (const p of proposals) this.set(p)
    return Object.freeze({ ...m, status: "Running" })
  }
  release(member: Member, disposition: Resource.Disposition) {
    for (const c of member.claims ?? []) {
      const p = this.book[c.provider]
      const entry = p?.ledger.entries.find((e) => e.id === c.id)
      if (!p || !entry) continue
      const owners = { ...p.owners }
      delete owners[c.id]
      const remaining = Object.freeze(p.ledger.entries.filter((e) => e.id !== c.id))
      this.change(p, Object.freeze({ ...p.ledger, entries: remaining }), Object.freeze(owners))
      this.withdrawn ??= new Set()
      this.withdrawn.add(p.id)
      if (entry.status === "Granted") {
        this.record({ _tag: "Release", provider: p, acquisition: acquisition(p, c), disposition })
        if (disposition === "Succeeded" && p.resource.success === "Consume")
          this.settle(p.id, "Consume", c.key, acquisition(p, c), undefined, c.keyId)
      }
    }
  }
  settle(
    id: string,
    tag: Resource.Settlement<Resource.Base>["_tag"],
    key: unknown,
    op: Omit<Resource.Operation<Resource.Base>, "provenance">,
    evidence?: unknown,
    knownId?: string,
  ) {
    const p = this.book[id] ?? fail("ProviderRequired", id)
    let { retention } = p
    if (tag === "Acknowledge") {
      if (!p.resource.evidence) fail("AcknowledgementPolicyRequired")
      else evidence = Schema.make<Schema.Top>(p.resource.evidence.ast).make(evidence)
      knownId = keyId(this.options, p.resource, key, p.id)
    }
    if (p.resource.expiration) {
      const k = knownId ?? keyId(this.options, p.resource, key, p.id)
      if (tag === "Publish") {
        if (!retention[k]) {
          const item = Object.freeze({
            key,
            keyId: k,
            detached: !p.open,
            generation: JSON.stringify([op.grant.id, op.path]),
          })
          retention = Object.freeze({ ...retention, [k]: item })
          this.record({ _tag: "Expiry", provider: p, retention: item })
        }
      } else {
        if (!retention[k]) return
        const { [k]: _settled, ...rest } = retention
        retention = Object.freeze(rest)
      }
    }
    // Requests and settlements share one count, so it is saved with the ledger
    // under the provider's lock.
    const order = p.ledger.next
    this.set({ ...p, retention, ledger: Object.freeze({ ...p.ledger, next: order + 1 }) })
    this.record({
      _tag: "Settle",
      provider: p,
      operation: Object.freeze({
        ...op,
        _tag: tag,
        key,
        order,
        ...(knownId && { keyId: knownId }),
        ...(evidence !== undefined && { evidence }),
      }),
    })
  }
  expire(id: string, key: unknown, generation: string, seq: number) {
    const p = this.book[id]
    if (!p) return false
    const k = keyId(this.options, p.resource, key, p.id)
    const current = p.retention[k]
    if (
      !current ||
      current.generation !== generation ||
      current.deadline === undefined ||
      current.deadline > this.now
    )
      return false
    this.settle(
      id,
      "Expire",
      key,
      {
        provider: id,
        owner: id,
        path: [],
        profile: p.profile,
        grant: { id: generation, arming: generation, attempt: seq },
      },
      undefined,
      k,
    )
    return true
  }
}
const noBook = Object.freeze({})
