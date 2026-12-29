import * as Checkpoint from "./Checkpoint.js"
import type { Options } from "./ResourceProtocol.js"
import { Cause, Exit, Inspectable, Option, Schema } from "effect"
import type { Program, Mount } from "./Compile.js"
import { ref as occurrenceRef, sameOccurrence, type Cursor } from "./Delivery.js"
import { validate as validateLedger } from "./Scheduling.js"
import { definition } from "./State.js"
import type { Binding, Claim, LedgerTable, Output } from "./ResourceProtocol.js"
import type { Members } from "./Occurrence.js"
import type { Ref } from "./State.js"
import { fail, isRecord } from "./Types.js"

export type Data = Readonly<Record<number, object>>
export type History = Readonly<Record<number, Data>>
export type Status = "Running" | "Done" | "Error" | "Escalated" | "Interrupted" | "Cancelled"
export interface Identity {
  readonly chartName: string
  readonly instanceId: string
}
export interface Generation {
  readonly revision: number
  readonly microstep: number
  readonly ordinal: number
}
export interface RetryJournal {
  readonly policy: string
  readonly version: string
  readonly firstFailure: unknown
  readonly evaluations: readonly { readonly at: number; readonly error: unknown }[]
  readonly deadline: number
}
export interface Member extends Generation {
  readonly retryJournal?: RetryJournal
  readonly publicationRetry?: RetryJournal
  readonly confirmed?: readonly string[]
  readonly mount: number
  readonly key?: string
  readonly ref: string
  readonly attempt: number
  readonly input: unknown
  readonly retryInput?: unknown
  readonly deadline?: number
  readonly delivery?: Cursor
  readonly childThrough?: number
  readonly status: "Running" | "Waiting" | "Retrying" | "Publishing" | "Settled"
  readonly exit?: Exit.Exit<unknown, unknown>
  readonly claims?: readonly Claim[]
  readonly bindings?: Readonly<Record<string, Binding>>
  readonly refusal?: unknown
  readonly depth?: number
  readonly publications?: readonly Output[]
}
export interface Cohort {
  readonly token: string
  readonly rows: Readonly<Record<string, Member>>
}
export type Work = Readonly<Record<number, Cohort>>
export interface Facets {
  readonly history: History
  readonly work: Work
  readonly providers: LedgerTable
  readonly delegations: Readonly<Record<string, Binding>>
  readonly ancestors: readonly Identity[]
  readonly depth: number
}
export const empty: Facets = Object.freeze({
  history: Object.freeze({}),
  work: Object.freeze({}),
  providers: Object.freeze({}),
  delegations: Object.freeze({}),
  ancestors: Object.freeze([]),
  depth: 0,
})
export function slot(key?: string): string {
  return key === undefined ? "!" : "$" + key
}
export function member(s: Frame, mount: number, key?: string): Member | undefined {
  return s.work[mount]?.rows[slot(key)]
}
export function readMembers(cohort: Cohort): Members<unknown, unknown> {
  const record: Record<string, Members<unknown, unknown>[string]> = Object.create(null)
  for (const m of Object.values(cohort.rows))
    if (m.key !== undefined) {
      record[m.key] = Object.freeze({ ref: m.ref, exit: Option.fromUndefinedOr(m.exit) })
    }
  return Object.freeze(record)
}
export function terminal(
  program: Program,
  data: Data,
  index: number,
): Exit.Exit<unknown, unknown> | undefined {
  const node = program.nodes[index]!
  const value = data[index]
  if (!value) return
  if (node.kind === "Parallel") {
    const exits: Record<string, Exit.Exit<unknown, unknown>> = Object.create(null)
    for (const i of node.children) {
      const e = terminal(program, data, i)
      if (!e) return
      exits[program.nodes[i]!.tag] = e
    }
    return Exit.succeed(Object.freeze(exits))
  }
  if (node.kind === "Compound") {
    // Only an immediate terminal settles a Compound. A settled grandchild may
    // have been handled in place by its still-live parent.
    for (const i of node.children)
      if (data[i]) {
        const kind = program.nodes[i]!.kind
        return kind === "Done" || kind === "Error" ? terminal(program, data, i) : undefined
      }
  }
  if (node.kind === "Done" && "value" in value) return Exit.succeed(value.value)
  if (node.kind === "Error" && "error" in value) return Exit.fail(value.error)
  return
}

/** Active indices are kept in document order. Sparse data and optional facets
 * allow plain instances to share topology, defaults and empty work. */
export class Frame {
  constructor(
    readonly program: Program,
    readonly instanceId: string,
    readonly seq: number,
    readonly active: readonly number[],
    readonly data: Data,
    readonly facets: Facets = empty,
    readonly _tag: Status = "Running",
    readonly result?: unknown,
  ) {
    Object.freeze(this)
  }
  toString(): string {
    const paths = this.active.slice(0, 6).map((i) => this.program.nodes[i]!.path || this.chartName)
    if (this.active.length > paths.length) paths.push(`+${this.active.length - paths.length} more`)
    return `Snapshot #${this.seq} ${this._tag} [${paths.join(", ")}]`
  }
  [Inspectable.NodeInspectSymbol](): string {
    return this.toString()
  }
  get chartName() {
    return this.program.chart.name
  }
  get value() {
    return this._tag === "Done" ? this.result : undefined
  }
  get cause(): Cause.Cause<unknown> | undefined {
    return Cause.isCause(this.result) ? this.result : undefined
  }
  get work() {
    return this.facets.work
  }
  get history() {
    return this.facets.history
  }
  get configuration() {
    return Object.freeze(this.active.map((i) => this.program.nodes[i]!.path))
  }
  get states() {
    return Object.freeze(this.active.map((i) => this.data[i]!))
  }
  get ancestry(): readonly Identity[] {
    return Object.freeze([
      ...this.facets.ancestors,
      Object.freeze({ chartName: this.chartName, instanceId: this.instanceId }),
    ])
  }
  get activities() {
    return this.occurrences("Activity")
  }
  get timers() {
    return this.occurrences("Timer")
  }
  get children() {
    return this.occurrences("Child")
  }
  private occurrences(kind: Mount["site"]["kind"]) {
    return Object.freeze(
      Object.entries(this.work).flatMap(([id, c]) =>
        this.program.mounts[Number(id)]!.site.kind === kind ? Object.values(c.rows) : [],
      ),
    )
  }
  at<S extends Ref>(ref: S): Option.Option<import("./State.js").DataOf<S>> {
    const data = this.data[this.program.resolve(ref)]
    return Option.fromUndefinedOr(data as import("./State.js").DataOf<S> | undefined)
  }
}
export type Snapshot<A = unknown, E = unknown, B = E> = Frame &
  (
    | { readonly _tag: "Running" }
    | { readonly _tag: "Interrupted" }
    | { readonly _tag: "Cancelled" }
    | { readonly _tag: "Done"; readonly value: A }
    | { readonly _tag: "Error"; readonly cause: Cause.Cause<E> }
    | { readonly _tag: "Escalated"; readonly cause: Cause.Cause<B> }
  )
export type Of<C extends { readonly root: Ref }> = Snapshot<
  import("./State.js").Success<C["root"]>,
  import("./State.js").Failure<C["root"]>,
  unknown
>
export function isStateActive(snapshot: Frame, path: string | Ref): boolean {
  return typeof path === "string"
    ? snapshot.active.some((i) => snapshot.program.nodes[i]!.path === path)
    : snapshot.data[snapshot.program.resolve(path)] !== undefined
}
const checks = new WeakMap<object, (input: unknown) => boolean>()
function stateValue(node: Program["nodes"][number], input: object | undefined) {
  if (!input || !Object.is(input.constructor, node.ref) || !("_tag" in input) || input._tag !== node.tag)
    return false
  let check = checks.get(node.ref)
  if (!check) {
    check = Schema.is(Schema.make<Schema.Top>(definition(node.ref).struct.ast))
    checks.set(node.ref, check)
  }
  return check(input)
}
function natural(n: number) {
  return Number.isSafeInteger(n) && n >= 0
}
function positive(n: number) {
  return natural(n) && n > 0
}
function childrenPresent(n: Program["nodes"][number], values: Data) {
  return n.kind === "Compound"
    ? n.children.filter((i) => values[i]).length === 1
    : n.kind !== "Parallel" || n.children.every((i) => values[i])
}
export function validate(program: Program, s: Frame, options: Options = {}): void {
  if (s.program !== program) fail("SnapshotMustBelongToChart")
  if (!positive(s.seq)) fail("InvalidSequence")
  if (
    !["Running", "Done", "Error", "Escalated", "Interrupted", "Cancelled"].includes(s._tag) ||
    ((s._tag === "Error" || s._tag === "Escalated") && !Cause.isCause(s.result)) ||
    ((s._tag === "Running" || s._tag === "Interrupted" || s._tag === "Cancelled") && s.result !== undefined)
  )
    fail("SnapshotMustMatchStatus")
  if (s.active.length === 0 && (s._tag === "Done" || s._tag === "Error" || s._tag === "Running"))
    fail("SnapshotMustHaveRoot")
  if (Object.keys(s.data).length !== s.active.length) fail("InvalidConfiguration")
  let previous = -1
  for (const i of s.active) {
    const n = program.nodes[i]
    if (!n || n.kind === "History" || !natural(i) || i <= previous || !stateValue(n, s.data[i]))
      return fail("InvalidConfiguration")
    if (n.parent >= 0 && !s.data[n.parent]) fail("SnapshotParentMustBeActive", n.path)
    if (n.kind === "Parallel" && n.children.some((c) => !s.data[c]))
      fail("SnapshotParallelMustSelectEveryRegion", n.path)
    if (n.kind === "Compound" && n.children.filter((c) => s.data[c]).length !== 1)
      fail("SnapshotCompoundMustSelectOne", n.path)
    previous = i
  }
  const settled = terminal(program, s.data, 0)
  if (s._tag === "Running" && settled) fail("RunningSnapshotMustBeUnsettled")
  if (
    (s._tag === "Done" && (!settled || Exit.isFailure(settled))) ||
    (s._tag === "Error" && (!settled || Exit.isSuccess(settled)))
  )
    fail("SnapshotMustMatchStatus")
  Checkpoint.result(s)
  for (const [k, c] of Object.entries(s.work)) {
    const m = program.mounts[Number(k)]
    if (
      !m ||
      String(m.index) !== k ||
      m.site.kind === "Provider" ||
      !s.data[m.owner] ||
      s._tag !== "Running"
    )
      return fail("WorkMustHaveActiveOwner")
    if (m.mode === "single" && (!c.rows[slot()] || c.token !== c.rows[slot()]!.ref))
      fail("InvalidArming", m.name)
    for (const [key, r] of Object.entries(c.rows)) {
      if (
        r.mount !== m.index ||
        slot(r.key) !== key ||
        (m.mode === "single") !== (r.key === undefined) ||
        r.revision > s.seq ||
        !positive(r.revision) ||
        !positive(r.attempt) ||
        !natural(r.microstep) ||
        !natural(r.ordinal) ||
        !["Running", "Retrying", "Settled", "Waiting", "Publishing"].includes(r.status) ||
        (r.status === "Settled" || r.status === "Publishing") !== Exit.isExit(r.exit) ||
        (r.status === "Retrying" && (!m.declaration.retry || !Number.isFinite(r.deadline))) ||
        ((r.status === "Publishing" || r.status === "Waiting") && m.site.kind !== "Activity") ||
        (r.deadline !== undefined && !Number.isFinite(r.deadline))
      )
        fail("InvalidArming", m.name)
      if (
        !sameOccurrence(
          r.ref,
          occurrenceRef(s.chartName, s.instanceId, m.id, r.key, r.revision, r.microstep, r.ordinal),
        )
      )
        fail("InvalidOccurrenceRef", m.name)
      const cursor = r.delivery
      if (
        (m.site.kind === "Activity") !== (cursor !== undefined) ||
        (cursor &&
          (cursor.ref !== r.ref ||
            cursor.attempt !== r.attempt ||
            !positive(cursor.epoch) ||
            !natural(cursor.delivery) ||
            !natural(cursor.through) ||
            cursor.through > s.seq - r.revision ||
            (!cursor.delivery && cursor.through !== 0)))
      )
        fail("InvalidDeliveryCursor", m.name)
      Checkpoint.work(s, m, r, options)
    }
  }
  const seenProviders = new Set<number>()
  for (const [id, p] of Object.entries(s.facets.providers)) {
    const mount = program.mounts[p.mount]
    if (
      !mount ||
      mount.site.kind !== "Provider" ||
      mount.site.source !== p.resource ||
      seenProviders.has(p.mount) ||
      (p.alias && program.mounts.some((m) => m.id === p.alias!.origin)) ||
      p.id !== id ||
      p.chartName !== s.chartName ||
      p.instanceId !== s.instanceId ||
      p.open !== (s._tag === "Running" && !!s.data[mount.owner])
    )
      fail("InvalidResourceProvider", id)
    seenProviders.add(p.mount)
    validateLedger(p.ledger)
    Checkpoint.provider(p, mount, options)
    if (Object.keys(p.owners).length !== p.ledger.entries.length) fail("InvalidResourceLedger", id)
    for (const entry of p.ledger.entries) {
      const owner = p.owners[entry.id]!
      // Delegated and foreign requesters have their own work tables. Local
      // grants and waiters must point back to a claim checked above.
      if (owner.chartName !== s.chartName || owner.instanceId !== s.instanceId) continue
      const claimant = member(s, owner.mount, owner.key)
      if (
        !claimant ||
        program.mounts[owner.mount]?.site.kind !== "Activity" ||
        claimant.ref !== owner.ref ||
        claimant.attempt !== owner.attempt ||
        (claimant.status !== "Running" && claimant.status !== "Waiting") ||
        claimant.refusal !== undefined ||
        !claimant.claims?.some((claim) => claim.provider === id && claim.id === entry.id)
      )
        fail("InvalidResourceAuthority", id)
    }
  }
  for (const [k, record] of Object.entries(s.history)) {
    const n = program.nodes[Number(k)]
    if (!n?.fallback || String(n.index) !== k || !record[n.parent]) return fail("InvalidHistory")
    for (const [index, value] of Object.entries(record)) {
      const child = program.nodes[Number(index)]
      if (
        !child ||
        child.kind === "History" ||
        String(child.index) !== index ||
        !child.ancestors.includes(n.parent) ||
        !stateValue(child, value) ||
        ((child.index === n.parent || n.fallback.depth === "Deep") && !childrenPresent(child, record)) ||
        (child.index !== n.parent && !record[child.parent]) ||
        (n.fallback.depth === "Shallow" && child.index !== n.parent && child.parent !== n.parent)
      )
        fail("InvalidHistory", n.path)
    }
  }
}
export function make<
  A extends Schema.Constraint,
  E extends Schema.Constraint,
  B extends Schema.Constraint = E,
  D extends Schema.Constraint = ReturnType<typeof Schema.Defect>,
>(value: A, failure: E, boundaryError?: B, defectFailure?: D) {
  const cause = Schema.Cause(failure, defectFailure ?? Schema.Defect())
  const boundary = Schema.Cause(boundaryError ?? failure, defectFailure ?? Schema.Defect())
  return Schema.Union([
    Schema.TaggedStruct("Running", {}),
    Schema.TaggedStruct("Done", { value }),
    Schema.TaggedStruct("Error", { cause }),
    Schema.TaggedStruct("Escalated", { cause: boundary }),
    Schema.TaggedStruct("Interrupted", {}),
    Schema.TaggedStruct("Cancelled", {}),
  ])
}
export const Encoded = make(Schema.Json, Schema.Json, Schema.Json, Schema.Json)
export function payload(value: unknown, field: string) {
  return isRecord(value) ? value[field] : undefined
}
