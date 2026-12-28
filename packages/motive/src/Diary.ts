import { Cause, Clock, Effect, Exit, Option, Queue, Schema, Stream } from "effect"
import * as Engine from "./Engine.js"
import type { Fault } from "./Engine.js"
import { evidenceOf } from "./Evidence.js"
import { report, settled, withOriginal } from "./Original.js"
import { ruleDigest } from "./RuleDigest.js"
import type {
  Change,
  Ledger,
  PageOptions,
  Timeline,
  Row,
  Provenance,
  Incident,
  Position,
  CommandReceipt,
} from "./Engine.js"
import type { Frame, Member, Identity } from "./Snapshot.js"
import type { Activation, Registration, Services } from "./Runtime.js"
import { capture } from "./Runtime.js"
import type { Decision, Microstep } from "./Decision.js"
import type { Deferred, Fiber, Semaphore, Scope } from "effect"

export const observationCapacity = 128
export type Observer = Queue.Queue<Change, Engine.ChangesError | Cause.Done>
export interface RecordEntry {
  readonly snapshot: Frame
  readonly time: number
  readonly event?: unknown
  readonly trace?: readonly Microstep[] | undefined
  readonly provenance?: Provenance | undefined
}
export interface Parent {
  sent?: number
  readonly owner: Cell
  readonly member: Member
}
export interface Keyed {
  readonly key: string
  readonly address: string
  readonly digest: string
  readonly index: string
}
export interface Receipts {
  // Once expired, only the fixed-size hash of (address,key) survives.
  readonly entries: Map<string, CommandReceipt | null>
  readonly pending: Map<string, number>
  sweeping: boolean
}
/** A plain instance needs no fibers, mailbox, scope or observer collections. */
export interface Cell extends Identity {
  readonly reg: Registration
  readonly parent?: Parent
  delegations?: Readonly<Record<string, import("./ResourceProtocol.js").Binding>>
  birth?: Deferred.Deferred<Frame, Fault>
  gate?: Semaphore.Semaphore | undefined
  borrowers?: number
  starters?: number
  act?: Activation
  digest?: string
  head?: Frame
  time?: number
  event?: unknown
  provenance?: Provenance
  trace?: readonly Microstep[] | undefined
  previous?: RecordEntry[]
  listeners?: Set<Observer>
  ledgerListeners?: Set<Queue.Queue<Ledger, Engine.SnapshotError | Cause.Done>>
  receipts?: Receipts
  park?: {
    incident: Incident
    /** The Activities that parking stopped, by their workers. One that starts
     * after that waits instead. */
    readonly stopped: ReadonlyMap<Fiber.Fiber<unknown, unknown>, Member>
    resolving: boolean
    /** Stop the open redrive and wait until it has let go. */
    supersede?: Effect.Effect<void>
    /** What the step that parked this machine failed with. */
    refusal?: Engine.InstanceParked
    readonly open: Deferred.Deferred<void>
  }
  /** Completed when this root parks. Whoever waits for that puts it here. */
  parking?: Deferred.Deferred<void>
  /** The events this machine has accepted and not taken yet, in order. */
  line?: Accepted[]
  cancelled?: boolean
  pins?: number
}
export interface Accepted {
  /** Take the event. Says whether it is still in line, because the
   * machine is parked or was interrupted. */
  readonly run: Effect.Effect<boolean>
  readonly taken: Deferred.Deferred<void>
  /** The name of the event, for a log. */
  readonly event: string
}
export function frame(s: Frame): Change {
  return Object.freeze({ cursor: Object.freeze({ seq: s.seq }), snapshot: s })
}
export function position(s: Frame): Position {
  return Object.freeze({ chart: s.chartName, instance: s.instanceId, seq: s.seq })
}
export function provenance(s: Frame): Provenance {
  return Object.freeze({
    _tag: "ExternalAdmission",
    admissionId: JSON.stringify([s.chartName, s.instanceId, s.seq]),
  })
}
export function notifyParked(c: Cell) {
  const cause = Cause.fail(
    new Engine.InstanceParked({
      chartName: c.chartName,
      instanceId: c.instanceId,
      incidentId: c.park!.incident.incidentId,
    }),
  )
  for (const q of c.listeners ?? []) Queue.failCauseUnsafe(q, cause)
  for (const q of c.ledgerListeners ?? []) Queue.failCauseUnsafe(q, cause)
}
function current(c: Cell): RecordEntry {
  return { snapshot: c.head!, time: c.time!, event: c.event, trace: c.trace, provenance: c.provenance }
}
export function commit(c: Cell, d: Decision, event: unknown, retention: number, origin?: Provenance) {
  if (c.head && retention > 1) {
    const rows = (c.previous ??= [])
    if (rows.length === retention - 1) rows.shift()
    rows.push(current(c))
  }
  c.head = d.snapshot
  if (retention) {
    c.time = d.meta.receivedAt
    c.event = event
    if (origin) c.provenance = origin
    else if (c.provenance) delete c.provenance
    if (d.trace) c.trace = d.trace
  }
  if (c.listeners?.size) {
    const change = frame(d.snapshot)
    for (const q of c.listeners) {
      if (!Queue.offerUnsafe(q, change)) {
        // Retire just this reader. Drop its backlog as well, so it learns
        // immediately which commit it missed and where it can resubscribe.
        const gap = new Engine.ChangesHistoryGap({
          chartName: c.chartName,
          instanceId: c.instanceId,
          expected: c.head.seq - Queue.sizeUnsafe(q),
          observed: c.head.seq,
        })
        Queue.failCauseUnsafe(q, Cause.fail(gap))
        Queue.shutdownUnsafe(q)
        c.listeners.delete(q)
      } else if (c.head._tag !== "Running") Queue.endUnsafe(q)
    }
  }
}
export function live(c: Cell | undefined, chart: string, id: string) {
  if (!c?.head) throw new Engine.InstanceNotStarted({ chartName: chart, instanceId: id })
  if (c.park)
    throw new Engine.InstanceParked({
      chartName: chart,
      instanceId: id,
      incidentId: c.park!.incident.incidentId,
    })
  return c.head
}
export function changes(
  get: () => Cell | undefined,
  chart: string,
  id: string,
  after?: number,
): Stream.Stream<Change, Engine.ChangesError> {
  return Stream.unwrap(
    Effect.gen(function* () {
      const q = yield* Queue.bounded<Change, Engine.ChangesError | Cause.Done>(observationCapacity)
      let cell: Cell | undefined
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          cell?.listeners?.delete(q)
          Queue.shutdownUnsafe(q)
        }),
      )
      // Capture the replay and attach the live reader without yielding.
      // Retained history can be longer than the live backlog limit.
      const c = get()
      if (!c?.head) return yield* new Engine.InstanceNotStarted({ chartName: chart, instanceId: id })
      if (c.park)
        return yield* new Engine.InstanceParked({
          chartName: chart,
          instanceId: id,
          incidentId: c.park.incident.incidentId,
        })
      const first = c.previous?.[0]?.snapshot.seq ?? c.head.seq
      const replay: Change[] = []
      if (after !== undefined) {
        if (!Number.isSafeInteger(after) || after < 1 || after > c.head.seq || after + 1 < first)
          return yield* new Engine.ChangesHistoryGap({
            chartName: chart,
            instanceId: id,
            expected: Number.isSafeInteger(after) ? after + 1 : 0,
            observed: first,
          })
        for (const item of c.previous ?? [])
          if (item.snapshot.seq > after) replay.push(frame(item.snapshot))
      }
      if (after === undefined || after < c.head.seq) replay.push(frame(c.head))
      const initial = Stream.fromArray(replay)
      if (c.head._tag !== "Running") return initial
      cell = c
      ;(c.listeners ??= new Set()).add(q)
      return Stream.concat(initial, Stream.fromQueue(q))
    }),
  )
}
export function terminal(changes: Stream.Stream<Change, Engine.ChangesError>, chart: string, id: string) {
  return changes.pipe(
    Stream.filter((c) => c.snapshot._tag !== "Running"),
    Stream.runHead,
    Effect.flatMap((opt) =>
      Option.isSome(opt)
        ? Effect.succeed(opt.value.snapshot)
        : Effect.fail(new Engine.InstanceNotStarted({ chartName: chart, instanceId: id })),
    ),
  )
}
function encode(c: Cell, entry: RecordEntry): Effect.Effect<Row, Engine.TimelineError> {
  const s = entry.snapshot
  const codec = (schema: Schema.Constraint, input: unknown) =>
    capture(
      Schema.encodeUnknownEffect(
        Schema.toCodecJson(Schema.make<Schema.Codec<unknown, unknown, Services, Services>>(schema.ast)),
      )(input),
      c.reg.context,
    )
  return Effect.gen(function* () {
    const facets: Record<string, unknown> = Object.create(null)
    for (const i of s.active) {
      const node = s.program.nodes[i]!
      if (Schema.isSchema(node.ref)) facets[node.path] = yield* codec(node.ref, s.data[i])
    }
    const records = (members: readonly Member[]) =>
      members.map((m) => {
        const mount = s.program.mounts[m.mount]!
        return {
          occurrence: mount.name,
          statePath: s.program.nodes[mount.owner]!.path,
          ref: m.ref,
          key: m.key,
          attempt: m.attempt,
          status: m.status,
          deadline: m.deadline,
          position: { revision: m.revision, microstep: m.microstep, ordinal: m.ordinal },
        }
      })
    const reason = (r: Cause.Reason<unknown>) => {
      const encoded = Effect.suspend(() => {
        // ErrorInstance tracks cycles for one encoding. Defect can remember
        // an Error across reads when its message or cause throws.
        const defect =
          Cause.isDieReason(r) && r.defect instanceof Error ? Schema.ErrorInstance() : Schema.Defect()
        return codec(Schema.CauseReason(c.reg.program.chart.spec.error, defect), r)
      })
      // A defect can throw while it is read. Its step stays readable.
      return Cause.isDieReason(r)
        ? Effect.catchCause(encoded, () => Effect.succeed({ _tag: r._tag }))
        : encoded
    }
    const snapshot = {
      _tag: s._tag,
      seq: s.seq,
      configuration: s.configuration,
      facets,
      activities: records(s.activities),
      timers: records(s.timers),
      children: records(s.children),
      history: Object.keys(s.history),
      ...(s._tag === "Done" && { value: yield* codec(c.reg.program.chart.spec.output, s.value) }),
      ...(s.cause && { cause: yield* Effect.forEach(s.cause.reasons, reason) }),
    }
    const row = {
      seq: s.seq,
      occurredAt: entry.time,
      event: entry.event,
      provenance: entry.provenance ?? provenance(s),
      snapshot: Object.freeze(snapshot),
      trace: entry.trace ?? Object.freeze([]),
      rules: ruleDigest(s.program),
    }
    return Object.freeze(Object.defineProperty(row, "seq", { enumerable: false }))
  }).pipe(
    (row) =>
      settled(row, { chartName: c.chartName, instanceId: c.instanceId, seq: s.seq }, (cause) =>
        Effect.fail(
          withOriginal(
            new Engine.StepDefect({
              chartName: c.chartName,
              instanceId: c.instanceId,
              phase: "Export",
              evidence: evidenceOf(cause),
            }),
            cause,
          ),
        ),
      ),
    Effect.tapError((error) =>
      report(error, "The timeline could not be read.", {
        chartName: c.chartName,
        instanceId: c.instanceId,
        seq: s.seq,
      }),
    ),
  )
}
function page(entries: readonly Row[], next?: number): Timeline {
  return Object.freeze({ entries: Object.freeze(entries), ...(next !== undefined && { next }) })
}
export function timeline(
  c: Cell | undefined,
  retention: number,
  opts: PageOptions = {},
): Effect.Effect<Timeline, Engine.TimelineError> {
  if (!c?.head || !retention) return Effect.succeed(page([]))
  const limit = Math.min(1000, Math.max(1, Math.trunc(opts.limit ?? 100)))
  const rows = [...(c.previous ?? []), current(c)]
    .filter((r) => r.snapshot.seq >= (opts.fromSeq ?? 1))
    .slice(0, limit)
  return Effect.map(
    Effect.forEach(rows, (row) => encode(c, row)),
    (steps) => page(steps, steps.length === limit ? steps.at(-1)!.seq + 1 : undefined),
  )
}
export function lookupReceipt(c: Cell, { index, key, digest, address }: Keyed, now: number) {
  const receipts = c.receipts
  const r = receipts?.entries.get(index)
  if (!receipts || r === undefined) return
  if (r === null || (r.expiresAt !== undefined && now >= r.expiresAt)) {
    retire(receipts, index)
    throw new Engine.ReceiptExpired({ chartName: c.chartName, instanceId: c.instanceId, address, key })
  }
  if (r.contentDigest !== digest)
    throw new Engine.Conflict({ chartName: c.chartName, instanceId: c.instanceId, address, key })
  return r
}
export function remember(c: Pick<Cell, "receipts">, a: Keyed, snapshot: Frame, now: number, ttl?: number) {
  const receipts: Receipts = (c.receipts ??= { entries: new Map(), pending: new Map(), sweeping: false })
  if (ttl === 0) {
    receipts.entries.set(a.index, null)
    return
  }
  const receipt: CommandReceipt = Object.freeze({
    outcome: "Handled",
    address: a.address,
    key: a.key,
    contentDigest: a.digest,
    position: position(snapshot),
    ...(ttl !== undefined && { expiresAt: now + ttl }),
  })
  receipts.entries.set(a.index, receipt)
  if (receipt.expiresAt !== undefined) receipts.pending.set(a.index, receipt.expiresAt)
}
function retire(receipts: Receipts, index: string) {
  receipts.pending.delete(index)
  receipts.entries.set(index, null)
}
/** Fixed lifetime and serialized admission give deadline order per instance.
 * One sleeper serves every outstanding key, even on an idle terminal instance. */
export function sweep(receipts: Receipts, scope: Scope.Scope) {
  return Effect.suspend(() => {
    if (receipts.sweeping || !receipts.pending.size) return Effect.void
    receipts.sweeping = true
    const drain = Effect.gen(function* () {
      while (receipts.pending.size) {
        const [index, due] = receipts.pending.entries().next().value!
        const remaining = due - (yield* Clock.currentTimeMillis)
        if (remaining > 0) yield* Effect.sleep(remaining)
        else retire(receipts, index)
      }
      receipts.sweeping = false
    })
    return Effect.asVoid(Effect.forkIn(drain, scope))
  })
}
export const success = Exit.succeed(undefined)
