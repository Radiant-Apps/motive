import { Cause, Exit } from "effect"
import type { Action, Edge, Node, Program, Scope } from "./Compile.js"
import { always, defectKey, entryPath, eventKey, inside, ruleName, stateKey } from "./Compile.js"
import type {
  Decision,
  Intent,
  Microstep,
  Options,
  Signal,
  StepMeta,
  Stimulus,
  ActionOrigin,
} from "./Decision.js"
import * as Ev from "./Event.js"
import { readable } from "./Evidence.js"
import * as Guard from "./Guard.js"
import { type Place, placeError } from "./Place.js"
import { isQuery } from "./Query.js"
import { reader } from "./Read.js"
import { to } from "./Send.js"
import { Frame, empty, terminal, payload, member } from "./Snapshot.js"
import type { Data, Facets, History, Identity, Status, Member } from "./Snapshot.js"
import { fail, isRecord, Violation } from "./Types.js"
import { eventValue, Workset } from "./Workset.js"
export type { Decision, Intent, Microstep, Options, Signal, StepMeta, Stimulus } from "./Decision.js"

export const microstepLimit = 256
const none: readonly never[] = Object.freeze([])
const spontaneous: Signal = { key: always }
// A solitary boot row contains just the compiled initial indices. It carries
// no instance, event, input or guard results, so all such traces can share it.
const bootRows = new WeakMap<Program, readonly Microstep[]>()
function sealedTrace(program: Program, rows: Microstep[]) {
  if (rows.length !== 1 || rows[0]!.trigger !== "boot") return Object.freeze(rows)
  let trace = bootRows.get(program)
  if (!trace) {
    trace = Object.freeze(rows)
    bootRows.set(program, trace)
  }
  return trace
}
type Writes = Record<number, object>
function departs(nodes: readonly Node[], domain: number, id: number) {
  return domain !== -2 && domain !== id && inside(nodes, id, domain)
}
function overlap(nodes: readonly Node[], a: Edge, b: Edge) {
  // On the active tree two nonempty exit sets intersect iff their domains
  // are nested. A retained leaf and a targetless arm have empty exit sets.
  return (
    a.domain !== -2 &&
    b.domain !== -2 &&
    (a.domain === -1 || nodes[a.domain]!.children.length !== 0) &&
    (b.domain === -1 || nodes[b.domain]!.children.length !== 0) &&
    (inside(nodes, a.domain, b.domain) || inside(nodes, b.domain, a.domain))
  )
}
const byIndex = (a: number, b: number) => a - b
function label(event: unknown, key: string) {
  const data = key.startsWith("e:") ? event : (payload(event, "value") ?? payload(event, "error"))
  return payload(data, "_tag")
}
function escalates(edge: Edge) {
  return edge.actions.some((a) => a.kind === "escalate")
}
function causeOf(signal: Signal) {
  const cause = signal.defect?.cause ?? payload(signal.event, "cause")
  return Cause.isCause(cause) ? cause : fail("EscalationRequiresCause")
}

/** All mutation below is local to a single unpublished macrostep. No engine,
 * clock, promise, handler, queue or tracing service is consulted by the fold. */
class Fold {
  readonly chartName: string
  readonly instanceId: string
  readonly meta: StepMeta
  readonly options: Options
  readonly ancestors: readonly Identity[]
  readonly depth: number
  readonly workset: Workset | undefined
  readonly data: Writes
  readonly trace: Microstep[] | undefined
  private active: readonly number[]
  private history: History
  private outcome: Decision["outcome"] = "Handled"
  private status: Status = "Running"
  private result: unknown
  private queue: Signal[] | undefined
  private retired: Set<Signal> | undefined
  private plan: Intent[] | undefined
  private current: Signal = spontaneous
  private phase: Exclude<ActionOrigin["phase"], "activity"> = "entry"
  private owner = 0
  private edge: Edge | undefined
  private counted = 0
  private free = false
  index = 0
  constructor(
    readonly program: Program,
    readonly before: Frame | undefined,
    options: Options,
    needsWork = true,
  ) {
    const prior = before?.facets ?? empty
    this.chartName = program.chart.name
    this.instanceId = before?.instanceId ?? options.instanceId ?? this.chartName
    const seq = (before?.seq ?? 0) + 1
    this.meta = Object.freeze({
      instanceId: this.instanceId,
      seq,
      receivedAt: options.now ?? 0,
      messageId: options.messageId ?? "step-" + seq,
    })
    this.options = program.mounts.length
      ? { book: prior.providers, delegations: prior.delegations, ...options }
      : options
    this.ancestors = options.ancestors ?? prior.ancestors
    this.depth = options.depth ?? prior.depth
    this.trace = options.trace ? [] : undefined
    this.active = before?.active ?? none
    this.history = prior.history
    this.data = { ...before?.data }
    this.workset = needsWork && program.mounts.length ? new Workset(this) : undefined
  }
  get work() {
    return this.workset?.visible ?? empty.work
  }
  enqueue = (s: Signal) => {
    if (s.member && this.free) this.charge(this.current.key)
    ;(this.queue ??= []).push(s)
  }
  record = (i: Intent) => {
    ;(this.plan ??= []).push(Object.freeze(i))
  }
  produce = (input: unknown, scope: Scope, extras?: object): unknown => {
    const { owner } = scope
    this.owner = owner
    const value: unknown =
      typeof input === "function"
        ? input({ state: this.data[owner], event: this.current.event, meta: this.meta, to, ...extras })
        : input
    return isQuery(value) ? value.run(reader(this, scope, this.current.event)) : value
  }
  private enabled(edge: Edge, signal: Signal) {
    this.owner = edge.source
    this.edge = edge
    if (edge.labels) {
      const tag = label(signal.event, signal.key)
      if (typeof tag !== "string" || !edge.labels.includes(tag)) return false
    }
    for (const i of edge.required) if (!this.data[i]) return false
    for (const guard of edge.guards) {
      const value = Guard.isGuard(guard)
        ? Guard.test(guard, reader(this, edge.scope, signal.event))
        : this.produce(guard, edge.scope)
      if (typeof value !== "boolean")
        return fail("GuardMustReturnBoolean", this.program.nodes[edge.source]!.path)
      if (!value) return false
    }
    return true
  }
  private select(signal: Signal): Edge[] {
    this.current = signal
    const nodes = this.program.nodes
    const selected: Edge[] = []
    let boundaries: Set<Edge> | undefined
    let visited: Set<number> | undefined
    for (const leaf of this.active) {
      if (nodes[leaf]!.children.length) continue
      let candidate: Edge | undefined
      for (const index of nodes[leaf]!.ancestors) {
        const node = nodes[index]!
        if (visited?.has(index)) break
        if (node.kind === "Parallel" || visited) (visited ??= new Set()).add(index)
        const edges = node.dispatch[signal.key]
        if (edges)
          for (const edge of edges)
            if (this.enabled(edge, signal)) {
              candidate = edge
              break
            }
        if (!candidate && signal.defect) {
          for (const scope of nodes[signal.defect.owner]!.ancestors) {
            const scopes = node.dispatch[defectKey(scope)]
            if (scopes)
              for (const edge of scopes)
                if (this.enabled(edge, signal)) {
                  candidate = edge
                  ;(boundaries ??= new Set()).add(edge)
                  break
                }
            if (candidate) break
          }
        }
        if (candidate) break
      }
      if (!candidate) continue
      const winner = candidate
      let loses = false
      for (const earlier of selected) {
        if (
          earlier === winner ||
          (overlap(nodes, earlier, winner) &&
            (winner.source === earlier.source || !inside(nodes, winner.source, earlier.source)))
        ) {
          loses = true
          break
        }
      }
      if (loses) continue
      for (let j = selected.length - 1; j >= 0; j--)
        if (overlap(nodes, selected[j]!, winner)) selected.splice(j, 1)
      selected.push(winner)
    }
    // Appendix D orders transition actions by selecting leaf. Only exits
    // and entries are sorted by topology. A boundary is a fallback even
    // when a parallel peer independently walked up to its listener.
    return boundaries
      ? selected.filter(
          (edge) =>
            !boundaries.has(edge) ||
            !selected.some(
              (other) => other.source !== edge.source && inside(nodes, other.source, edge.source),
            ),
        )
      : selected
  }
  private actions(actions: readonly Action[], owner: number, exits?: readonly number[]) {
    for (const a of actions) {
      if (a.kind === "update") {
        if (exits?.includes(a.index))
          fail("UpdateTargetMustRemainActive", this.program.nodes[a.index]!.path)
        const target =
          this.data[a.index] ?? fail("UpdateTargetMustBeActive", this.program.nodes[a.index]!.path)
        const patch = this.produce(a.input, a.scope, { target })
        this.data[a.index] = this.program.nodes[a.index]!.patch(target, patch)
      } else {
        const input = this.produce(a.input, a.scope)
        if (a.kind === "emit" || a.kind === "raise") {
          const event = eventValue(a.event!, input)
          const address = Ev.name(a.event!)
          if (a.kind === "emit")
            this.record({
              _tag: "Emit",
              address,
              event,
              origin: Object.freeze({
                microstep: this.index,
                statePath: this.program.nodes[owner]!.path,
                phase: this.phase,
                ancestry: Object.freeze([
                  ...this.ancestors,
                  Object.freeze({ chartName: this.chartName, instanceId: this.instanceId }),
                ]),
              }),
            })
          else this.enqueue({ key: eventKey(address), event })
        } else {
          const m = this.program.mounts[a.index]!
          if (a.kind === "cancel" || a.kind === "restart")
            this.workset!.control(m, input, a.kind === "restart")
          else if (a.kind === "acknowledge") this.workset!.acknowledge(m, input)
          else if (a.kind === "send") this.workset!.send(m, a.event!, input)
          else fail("UnknownTransitionAction", a.kind)
        }
      }
    }
  }
  private save(exits: readonly number[]) {
    const nodes = this.program.nodes
    for (const i of exits) {
      const owner = nodes[i]!
      for (const bookmark of owner.bookmarks) {
        const saved: Writes = { [i]: this.data[i]! }
        const deep = nodes[bookmark]!.fallback!.depth === "Deep"
        for (const j of this.active)
          if (j > i && j <= owner.last && (deep || nodes[j]!.parent === i)) saved[j] = this.data[j]!
        this.history = Object.freeze({ ...this.history, [bookmark]: Object.freeze(saved) })
      }
    }
  }
  private leave(exits: readonly number[], terminal = false) {
    this.edge = undefined
    if (this.queue)
      for (const s of this.queue)
        if (s.state !== undefined && exits.includes(s.state)) (this.retired ??= new Set()).add(s)
    this.save(exits)
    this.phase = "exit"
    for (const i of exits) this.actions(this.program.nodes[i]!.actions.exit, i)
    if (this.workset)
      for (const i of exits)
        this.workset.depart(i, terminal && this.status === "Interrupted" ? "Interrupted" : "Cancelled")
  }
  private finish(status: Status, result?: unknown) {
    this.status = status
    this.result = result
    const exits = [...this.active].reverse()
    this.leave(exits, true)
    this.row("terminal", exits, none, none)
  }
  private row(
    trigger: string,
    exits: readonly number[],
    winners: readonly Edge[],
    entries: readonly number[],
  ) {
    if (!this.trace) return
    this.trace.push(
      Object.freeze({
        index: this.index,
        trigger,
        exits: Object.freeze(exits),
        entries: Object.freeze(entries),
        winners: Object.freeze(
          winners.map(({ source, position, branch }) =>
            Object.freeze({ source, position, ...(branch !== undefined && { branch }) }),
          ),
        ),
      }),
    )
  }
  /** Handling an added or removed member is free, so that a family can hold more
   * members than the limit. If it adds or removes members itself it counts, so
   * every endless loop still reaches the limit. */
  private count(signal: Signal) {
    this.index++
    this.free = signal.member === true
    if (!this.free) this.charge(signal.key)
  }
  private charge(trigger: string) {
    this.free = false
    if (++this.counted > microstepLimit)
      fail("MicrostepLimitExceeded", this.chartName + " 256 " + trigger, {
        chart: this.chartName,
        limit: microstepLimit,
        trigger,
      })
  }
  private enter(entries: readonly number[], values: Data, fallbacks?: Map<number, readonly Action[]>) {
    const nodes = this.program.nodes
    this.edge = undefined
    let candidates: Map<number, number> | undefined
    for (const i of entries) {
      const node = nodes[i]!
      this.data[i] = values[i] ?? node.build()
      this.phase = "entry"
      if (node.mounts.length) this.workset!.beforeEntry(i)
      this.actions(node.actions.entry, i)
      const actions = fallbacks?.get(i)
      if (actions) {
        this.phase = "history"
        this.actions(actions, i)
      }
      if (node.mounts.length) this.workset!.afterEntry(i)
      if (node.kind !== "Done" && node.kind !== "Error") continue
      // Record the queue position now, before a later region can raise an
      // event. Read outcomes only after retiring the departing lifetimes.
      const position = this.queue?.length ?? 0
      let j = nodes[node.parent]?.index ?? i
      ;(candidates ??= new Map()).set(j, position)
      while (nodes[nodes[j]!.parent]?.kind === "Parallel") {
        j = nodes[j]!.parent
        // The last contributing region determines the Parallel's position.
        candidates.delete(j)
        candidates.set(j, position)
      }
    }
    return candidates
  }
  private completions(candidates: Map<number, number> | undefined) {
    if (!candidates) return
    let inserted = 0
    for (const [i, position] of candidates) {
      const e = terminal(this.program, this.data, i)
      if (!e) continue
      if (i === 0) {
        if (Exit.isSuccess(e)) this.finish("Done", e.value)
        else this.finish("Error", e.cause)
        return
      }
      const signal = Exit.isSuccess(e)
        ? { key: stateKey(i, "Done"), state: i, event: { value: e.value } }
        : {
            key: stateKey(i, "Error"),
            state: i,
            event: { cause: e.cause, error: Cause.squash(e.cause) },
          }
      if (this.queue && position + inserted < this.queue.length)
        this.queue.splice(position + inserted, 0, signal)
      else this.enqueue(signal)
      inserted++
    }
  }
  private decide(signal: Signal): boolean {
    const winners = this.select(signal)
    if (!winners.length) {
      if (signal.defect) this.finish("Escalated", signal.defect.cause)
      return false
    }
    this.count(signal)
    if (winners.some(escalates)) {
      // Escalation ends the step before any other winner runs.
      this.row(signal.key, none, winners.filter(escalates), none)
      this.finish("Escalated", causeOf(signal))
      return true
    }
    const nodes = this.program.nodes
    const moving = winners.some((e) => e.domain !== -2)
    const exits = moving
      ? this.active.filter((i) => winners.some((e) => departs(nodes, e.domain, i))).reverse()
      : none
    if (exits.length) this.leave(exits)
    this.phase = "transition"
    for (const edge of winners) {
      this.edge = edge
      this.actions(edge.actions, edge.source, exits)
    }
    if (!moving) {
      this.row(signal.key, none, winners, none)
      return true
    }
    const supplies: Writes = {}
    let fallbacks: Map<number, readonly Action[]> | undefined
    const entries: number[] = []
    for (const edge of winners) {
      if (edge.domain === -2) continue
      this.edge = edge
      for (const [i, p] of edge.supplies) {
        if (!edge.entries.includes(i)) fail("TransitionPropsTargetMustBeEntered", nodes[i]!.path)
        supplies[i] = nodes[i]!.build(this.produce(p, edge.scope))
      }
      if (edge.history === -1) {
        entries.push(...edge.entries)
        continue
      }
      const bookmark = nodes[edge.history]!,
        owner = bookmark.parent
      const saved = this.history[edge.history]
      if (saved) {
        const targets = Object.keys(saved)
          .map(Number)
          .filter(
            (i) =>
              i !== owner && (bookmark.fallback!.depth === "Shallow" || nodes[i]!.children.length === 0),
          )
        entries.push(...entryPath(nodes, edge.domain, targets))
        Object.assign(supplies, saved)
      } else {
        entries.push(...edge.entries)
        const h = bookmark.fallback!
        if (h.producer !== undefined)
          supplies[h.target] = nodes[h.target]!.build(this.produce(h.producer, h.scope))
        if (h.actions.length) {
          if (edge.entries.includes(owner)) (fallbacks ??= new Map()).set(owner, h.actions)
          else {
            this.phase = "history"
            this.actions(h.actions, owner)
          }
        }
      }
    }
    // Producers saw exit and transition patches. Entry reads see the new
    // lifetime once installed and may still see a later departing sibling.
    entries.sort(byIndex)
    const candidates = this.enter(entries, supplies, fallbacks)
    for (const i of exits) if (!entries.includes(i)) delete this.data[i]
    this.active = Object.freeze(Object.keys(this.data).map(Number))
    this.row(signal.key, exits, winners, entries)
    this.completions(candidates)
    return true
  }
  private drain() {
    let offset = 0
    while (this.status === "Running") {
      if (this.program.hasAlways && this.decide(spontaneous)) continue
      this.current = spontaneous
      this.free = false
      if (this.program.families.length && this.workset!.reconcile()) {
        this.count({ key: "reconcile" })
        this.row("reconcile", none, none, none)
        continue
      }
      // Entry and accepted work (even a silent timer firing) reconcile above.
      // At this fixed point an ignored notification changes nothing. Only a
      // selected transition can enable more eventless work or change a roster.
      for (;;) {
        if (!this.queue || offset >= this.queue.length) {
          this.current = spontaneous
          return
        }
        const s = this.queue[offset++]!
        if (s.batch && this.work[s.batch.mount]?.token !== s.batch.token) continue
        if (this.retired?.has(s)) continue
        if (this.decide(s) || this.status !== "Running") break
      }
    }
  }
  private answer(committed: boolean, outcome: Decision["outcome"]): Decision {
    let snapshot = this.before!
    const work = this.workset
    let book = this.options.book ?? empty.providers
    if (committed) {
      let facets: Facets = empty
      const delegations = this.options.delegations ?? empty.delegations
      if (
        work ||
        this.history !== empty.history ||
        this.ancestors.length ||
        this.depth ||
        delegations !== empty.delegations
      ) {
        const rows = work?.finish(this.status === "Running" ? this.active : none) ?? empty.work
        book = work?.transaction.finish() ?? book
        facets = Object.freeze({
          work: rows,
          history: this.history,
          providers: work?.transaction.local() ?? empty.providers,
          ancestors: this.ancestors,
          depth: this.depth,
          delegations,
        })
      }
      snapshot = new Frame(
        this.program,
        this.instanceId,
        this.meta.seq,
        this.active,
        Object.freeze(this.data),
        facets,
        this.status,
        this.result,
      )
    }
    return Object.freeze({
      outcome,
      snapshot,
      meta: this.meta,
      committed,
      book,
      plan: committed && this.plan ? Object.freeze(this.plan) : none,
      family: committed && work ? Object.freeze(work.changes) : none,
      ...(this.trace && { trace: sealedTrace(this.program, this.trace) }),
      microsteps: this.index,
    })
  }
  /** Rethrow what a guard, rule or initializer threw, unchanged if it can be read. */
  locate(thrown: unknown): never {
    const error = readable(thrown)
    const { program, owner, edge } = this
    const place: Place = {
      chartName: this.chartName,
      instanceId: this.instanceId,
      state: program.nodes[owner]!.path || this.chartName,
      rule: edge ? ruleName(program, this.current.key) : this.phase,
    }
    placeError(error, place)
    // A child whose input cannot be built is reported by its own error.
    if (error instanceof Violation && isRecord(error.context)) placeError(error.context.cause, place)
    throw error
  }
  boot(input: unknown): Decision {
    this.count({ key: "boot" })
    const values: Writes = {}
    this.active = this.program.initial
    if (this.program.init)
      for (const seed of this.program.init({ input, instanceId: this.instanceId })) {
        const id = this.program.initial.find((i) => Object.is(seed.constructor, this.program.nodes[i]!.ref))
        if (id === undefined) return fail("SeedMustBeInitiallyEntered")
        if (values[id]) fail("DuplicateSeed")
        values[id] = Object.freeze(seed)
      }
    const candidates = this.enter(this.active, values)
    this.row("boot", none, none, this.active)
    this.completions(candidates)
    this.drain()
    return this.answer(true, "Handled")
  }
  step(s: Stimulus): Decision {
    if (s._tag === "Expire") {
      if (!this.workset?.transaction.expire(s.provider, s.key, s.generation, this.meta.seq))
        return this.answer(false, "Stale")
      this.status = this.before!._tag
      this.result = this.before!.result
      return this.answer(true, "Handled")
    }
    if (this.before!._tag !== "Running") return this.answer(false, "AlreadyTerminal")
    if (s._tag === "Interrupt" || s._tag === "Cancel")
      this.finish(s._tag === "Interrupt" ? "Interrupted" : "Cancelled")
    else if (s._tag === "Escalate") this.finish("Escalated", s.cause)
    else if (s._tag === "Event") {
      const name = s.address ?? payload(s.event, "_tag")
      if (typeof name !== "string" || !this.program.events[name])
        return fail("EventTagMustBelongToChartAlphabet", String(name))
      if (!this.decide({ key: eventKey(name), event: s.event })) return this.answer(false, "Refused")
    } else if ("mount" in s) {
      const result = this.workset?.accept(s) ?? "Stale"
      if (result !== "Handled") return this.answer(false, result)
      if (s._tag === "Progress" && s.packet._tag === "Send") {
        const signal = this.queue!.shift()!
        if (!this.decide(signal)) this.outcome = "Refused"
      }
    }
    this.drain()
    return this.answer(true, this.outcome)
  }
}
export function boot(program: Program, input?: unknown, options: Options = {}): Decision {
  const fold = new Fold(program, undefined, options)
  try {
    return fold.boot(input)
  } catch (error) {
    return fold.locate(error)
  }
}
export function step(program: Program, before: Frame, stimulus: Stimulus, options: Options = {}): Decision {
  if (before.program !== program) fail("SnapshotMustBelongToChart")
  // Only an expiry changes a machine that has ended. Nothing else needs its work,
  // which would ask for Resources that the machine may never have been given.
  const needsWork = before._tag === "Running" || stimulus._tag === "Expire"
  const fold = new Fold(program, before, options, needsWork)
  try {
    return fold.step(stimulus)
  } catch (error) {
    return fold.locate(error)
  }
}

export interface MemberDelta {
  readonly mountId: string
  readonly key: string
  readonly before: Member | undefined
  readonly after: Member | undefined
}
/** Build an indexed store's write set after deadlines have been stamped.
 * No subscription, snapshot diff, roster scan or allocation on the fold path.
 * The stimulus also names writes without a lifecycle event, such as a new
 * progress cursor or a waiter becoming runnable. Merge repeated touches of one
 * coordinate and suppress additions removed again before commit. */
export function memberDeltas(
  d: Decision,
  ...args: [] | [previous: Frame, stimulus: Stimulus]
): readonly MemberDelta[] {
  if (!d.committed) return none
  const [previous, stimulus] = args
  const { snapshot } = d
  if (
    previous
      ? previous.program !== snapshot.program ||
        previous.instanceId !== snapshot.instanceId ||
        previous.seq + 1 !== snapshot.seq
      : snapshot.seq !== 1
  )
    return fail("MemberDeltaNeedsPredecessor")
  const touched = new Map<number, Set<string>>()
  function mark(mount: number, key: string) {
    const keys = touched.get(mount) ?? new Set<string>()
    keys.add(key)
    touched.set(mount, keys)
  }
  for (const item of d.family) mark(item.mount, item.key)
  if (stimulus && "mount" in stimulus && stimulus.key !== undefined) mark(stimulus.mount, stimulus.key)
  const deltas: MemberDelta[] = []
  for (const i of [...touched.keys()].sort(byIndex)) {
    const mountId = snapshot.program.mounts[i]!.id
    for (const key of [...touched.get(i)!].sort()) {
      const before = previous && member(previous, i, key)
      const after = member(snapshot, i, key)
      if (before !== after) deltas.push(Object.freeze({ mountId, key, before, after }))
    }
  }
  return Object.freeze(deltas)
}
