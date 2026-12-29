import { Cause, DateTime, Duration, Effect, Exit, Result, Schema } from "effect"
import * as Snapshot from "./Snapshot.js"
import type { Chart } from "./Declaration.js"
import type * as Statechart from "./Statechart.js"
import type * as Activity from "./Activity.js"
import type * as Timer from "./Timer.js"
import type * as Child from "./Child.js"
import { canonical, keyId, nativeKey } from "./ResourceProtocol.js"
import * as Publication from "./Publication.js"
import * as Delivery from "./Delivery.js"
import type { TimersOf } from "./Work.js"
import type { Event } from "./Event.js"
import * as Namespace from "./Namespace.js"
import { compile, useKey } from "./Compile.js"
import * as Kernel from "./Kernel.js"
import * as Deadline from "./Deadline.js"
import * as Migration from "./Migration.js"
import { read } from "./Original.js"
import { fail, Violation } from "./Types.js"
import { eventValue } from "./Workset.js"

type TimerBinding = Deadline.When | ((args: Deadline.TimerArgs) => Deadline.When)
type Timers<C extends Chart> = TimersOf<C["root"]>
export interface Options extends Kernel.Options {
  /** Leave committed Resource outputs pending until confirmPublication is called. */
  readonly publication?: "automatic" | "manual"
  readonly startAt?: DateTime.Utc
  readonly name?: string
  readonly timers?: Readonly<Record<string, TimerBinding>>
}
type TimerBindings<All extends Timer.Timer> = {
  [T in All as T["tag"]]:
    | Deadline.When
    | ((
        args: Omit<Deadline.TimerArgs, "input"> & {
          readonly input: T["spec"] extends { input: infer I extends Schema.Constraint }
            ? I["Type"]
            : undefined
        },
      ) => Deadline.When)
}
export type FromSnapshotOptions<C extends Chart> = Omit<Options, "timers"> &
  ([Timers<C>] extends [never]
    ? { readonly timers?: Options["timers"] }
    : { readonly timers: TimerBindings<Extract<Timers<C>, Timer.Timer>> })
export type MakeOptions<C extends Chart> = FromSnapshotOptions<C> &
  (C["input"] extends Schema.Constraint
    ? { readonly input: Statechart.InputMakeInOf<C> }
    : { readonly input?: never })
/** Identifies one committed path even when several outputs share the same key. */
export interface PendingPublication extends Delivery.Confirmation {
  readonly ref: string
  readonly attempt: number
  readonly key: unknown
}
export type TraceEntry = {
  readonly op: string
  readonly outcome: "Step" | "Unhandled" | "Stale" | "Noop" | "AlreadyTerminal"
  readonly from: number
  readonly to: number
  readonly reason?: "NotArmed" | "Superseded"
  readonly step?: Kernel.Decision
  readonly publication?: PendingPublication
  readonly event?: unknown
  readonly cause?: Cause.Cause<unknown>
}
type Error = Violation | Schema.SchemaError
type Next<B> = Result.Result<B, Error>
type Selector = { readonly key?: string; readonly ref?: string }
type Select<A> = A extends { readonly mode: "batch" | "each" }
  ? [options?: Selector]
  : [options?: { readonly ref?: string; readonly key?: never }]
type ChildArgs<A, V> = A extends { readonly mode: "batch" | "each" } ? [key: string, value: V] : [value: V]
type Commands<C extends Chart> =
  | Statechart.EventOf<C>
  | (C["accepts"][number] extends infer E ? (E extends Event ? Namespace.Prepared<E> : never) : never)
interface Actions<C extends Chart, NextBranch> {
  readonly snapshot: Snapshot.Of<C>
  readonly now: DateTime.Utc
  readonly trace: readonly TraceEntry[]
  readonly pendingPublications: readonly PendingPublication[]
  /** Confirm the committed path by identity. The decoded key is for inspection only. */
  readonly confirmPublication: (reply: Omit<PendingPublication, "key">) => Next<NextBranch>
  /** Simulate owner loss and recovery at the current commit, preserving deadlines. */
  readonly crash: () => Next<NextBranch>
  readonly send: (event: Commands<C>) => Next<NextBranch>
  readonly advance: (duration: Duration.Input) => Next<NextBranch>
  readonly advanceTo: (target: DateTime.Utc) => Next<NextBranch>
  readonly fireTimer: <T extends Timer.Timer>(timer: T, ...options: Select<T>) => Next<NextBranch>
  readonly resolve: <A extends Activity.Any>(
    site: A,
    value: NoInfer<Activity.Success<A["spec"]>>,
    ...options: Select<A>
  ) => Next<NextBranch>
  readonly reject: <A extends Activity.Any>(
    site: A,
    cause: Cause.Cause<NoInfer<Activity.Failure<A["spec"]>>>,
    ...options: Select<A>
  ) => Next<NextBranch>
  readonly resolveChild: <A extends Child.Any>(
    site: A,
    ...args: ChildArgs<A, NoInfer<A["spec"]["output"]["Type"]>>
  ) => Next<NextBranch>
  readonly rejectChild: <A extends Child.Any>(
    site: A,
    ...args: ChildArgs<A, Cause.Cause<NoInfer<A["spec"]["error"]["Type"]>>>
  ) => Next<NextBranch>
  readonly interrupt: () => Next<NextBranch>
}
export interface Simulator<C extends Chart = Chart> extends Actions<C, Simulator<C>> {}

/** @internal The explorer already knows the exact compiled occurrence,
 * even for a definition shared by several component placements. */
export const injectMember = Symbol("injectMember")
/** @internal A Resource key that waits to expire is not a member. */
export const injectExpiry = Symbol("injectExpiry")
export interface Branch<C extends Chart> extends Actions<C, Branch<C>> {
  readonly [injectMember]: (
    mount: number,
    key: string | undefined,
    exit?: Exit.Exit<unknown, unknown>,
  ) => Next<Branch<C>>
  readonly [injectExpiry]: (mount: number, key: unknown) => Next<Branch<C>>
}

const encodeKey: NonNullable<Options["keyIdentity"]> = (resource, value) => {
  if (nativeKey(resource)) return canonical(value)
  const codec = Schema.make<Schema.Codec<unknown, unknown>>(resource.spec.key.ast)
  return canonical(Schema.encodeUnknownSync(codec)(value))
}
function fault(error: unknown): Error {
  return error instanceof Violation || Schema.isSchemaError(error)
    ? error
    : new Violation(
        "SimulatorDefect",
        read(() => String(error)),
        error,
      )
}
function clock(
  snapshot: Snapshot.Frame,
  options: Options,
  meta: Kernel.StepMeta,
  members: readonly Snapshot.Member[],
  restart = false,
) {
  const deadlines = new Map<string, number>()
  for (const member of members) {
    const m = snapshot.program.mounts[member.mount]!
    if (m.site.kind !== "Timer" || member.status !== "Running") continue
    const timer = options.timers?.[m.tag] ?? fail("SimulatorDefect", "missing timer " + m.tag)
    const when = typeof timer === "function" ? timer(Deadline.args(snapshot.program, member, meta)) : timer
    deadlines.set(member.ref, Deadline.resolve(meta.receivedAt, when, m.site.clock))
  }
  for (const p of Object.values(snapshot.facets.providers)) {
    const site = p.resource.expiration
    if (!site) continue
    for (const item of Object.values(p.retention)) {
      if (!restart && item.deadline !== undefined) continue
      const timer = options.timers?.[site.tag] ?? fail("SimulatorDefect", "missing timer " + site.tag)
      const when =
        typeof timer === "function" ? timer(Deadline.expiration(snapshot.program, p, item, meta)) : timer
      deadlines.set(item.generation, Deadline.resolve(meta.receivedAt, when, site.clock))
    }
  }
  return deadlines
}
function stamp(d: Kernel.Decision, opts: Options) {
  if (!d.plan.length) return d
  const members = d.plan.flatMap((i) => (i._tag === "Start" ? [i.member] : []))
  return Deadline.stamp(d, clock(d.snapshot, opts, d.meta, members))
}
function step(frame: Snapshot.Frame, stimulus: Kernel.Stimulus, options: Options, now: number) {
  const d = stamp(Kernel.step(frame.program, frame, stimulus, { ...options, now, trace: true }), options)
  Migration.inheritAliases(frame, d.snapshot)
  return d
}

/** The virtual host has no I/O. Publication confirmation, local capacity wakes
 * and admission refusals still enter through the same numbered driver steps. */
function settle(initial: Kernel.Decision, options: Options, rows: TraceEntry[], at: number) {
  const queue: Kernel.Stimulus[] = []
  let current = initial
  for (let i = 0; ; i++) {
    if (i > 256) return fail("CascadeLimitExceeded", initial.snapshot.chartName)
    const frame = current.snapshot
    for (const item of current.plan) {
      if (
        item._tag === "Wake" &&
        item.target.chartName === frame.chartName &&
        item.target.instanceId === frame.instanceId
      ) {
        queue.push({ ...item.target, _tag: "Ready", ...(item.refusal && { refusal: item.refusal }) })
      } else if (
        item._tag === "Start" &&
        item.member.refusal !== undefined &&
        item.member.status === "Running"
      ) {
        queue.push({
          ...item.member,
          _tag: "Outcome",
          exit: Exit.fail(item.member.refusal),
          finish: Delivery.finish(item.member.delivery!),
        })
      }
    }
    if (options.publication !== "manual")
      for (const member of frame.activities)
        if (
          member.status === "Publishing" &&
          !queue.some((s) => s._tag === "Published" && s.ref === member.ref)
        )
          for (const o of member.publications ?? [])
            if (!member.confirmed?.includes(Publication.address(o)))
              queue.push({
                ...member,
                _tag: "Published",
                confirmation: { provider: o.provider, path: o.path, keyId: o.keyId! },
              })
    const next = queue.shift()
    if (!next) return frame
    current = step(frame, next, options, at)
    rows.push(
      Object.freeze({
        op: next._tag,
        outcome: current.committed ? "Step" : "Stale",
        from: at,
        to: at,
        step: current,
      }),
    )
  }
}
function pending(
  { ref, attempt }: Pick<Snapshot.Member, "ref" | "attempt">,
  outputs: NonNullable<Snapshot.Member["publications"]>,
) {
  return outputs.map(({ provider, path, keyId, key }) =>
    Object.freeze({ ref, attempt, provider, path, keyId: keyId!, key }),
  )
}
const none: readonly PendingPublication[] = Object.freeze([])
function construct<C extends Chart>(
  chart: C,
  snapshot: Snapshot.Frame,
  time: number,
  trace: readonly TraceEntry[],
  options: Options,
  // A committed publication outlives its Activity, including after interruption.
  pendingPublications: readonly PendingPublication[] = none,
): Branch<C> {
  const program = snapshot.program
  const again = (row: TraceEntry, remaining = pendingPublications, opts = options) =>
    construct(chart, snapshot, time, Object.freeze([...trace, Object.freeze(row)]), opts, remaining)
  function attempt(f: () => Branch<C>): Next<Branch<C>> {
    return Result.try({ try: f, catch: fault })
  }
  function decide(
    op: string,
    stimulus: Kernel.Stimulus,
    {
      from = snapshot,
      prior = trace,
      publication,
    }: {
      from?: Snapshot.Frame
      prior?: readonly TraceEntry[]
      publication?: PendingPublication
    } = {},
  ) {
    const decision = step(from, stimulus, options, time)
    const outcome = decision.committed
      ? "Step"
      : decision.outcome === "AlreadyTerminal"
        ? "AlreadyTerminal"
        : decision.outcome === "Refused"
          ? "Unhandled"
          : "Stale"
    const entry: TraceEntry = {
      op,
      outcome,
      from: time,
      to: time,
      step: decision,
      ...(publication && { publication }),
      ...("event" in stimulus && { event: stimulus.event }),
    }
    const rows = [Object.freeze(entry)]
    const next = decision.committed ? settle(decision, options, rows, time) : decision.snapshot
    let remaining = pendingPublications
    if (options.publication === "manual" && decision.committed && stimulus._tag === "Publish")
      remaining = Object.freeze([...remaining, ...pending(stimulus, stimulus.outputs)])
    if (publication && decision.committed)
      remaining = Object.freeze(remaining.filter((p) => p !== publication))
    return construct(chart, next, time, Object.freeze([...prior, ...rows]), options, remaining)
  }
  function inject(
    op: string,
    i: number,
    selector: Selector,
    kind: "Activity" | "Child" | "Timer",
    exit?: Exit.Exit<unknown, unknown>,
  ) {
    const m = program.mounts[i]!
    if (m.site.kind !== kind) return fail("UnresolvedReference", m.name)
    const group = snapshot.work[i]
    if (m.mode === "single" && selector.key !== undefined) return fail("SingleCannotHaveKey", m.name)
    const matches = Object.values(group?.rows ?? {}).filter(
      (row) => row.status === "Running" && (selector.key === undefined || row.key === selector.key),
    )
    if (matches.length > 1)
      return fail(
        "AmbiguousInjection",
        m.name,
        matches.map((m) => m.key),
      )
    const member = matches[0]
    if (!member || (selector.ref !== undefined && selector.ref !== member.ref))
      return again({
        op,
        outcome: "Stale",
        from: time,
        to: time,
        reason: member ? "Superseded" : "NotArmed",
      })
    if (!exit) return decide(op, { ...member, _tag: "Timer" })
    if (kind === "Child")
      return decide(op, { ...member, _tag: "ChildOutcome", through: member.childThrough!, exit })
    // Simulation owns its synthetic delivery. Restored unbegun cursors
    // advance through Begin, with exactly the same production checks.
    const cursor = member.delivery!
    if (!cursor.delivery || cursor.epoch !== (options.ownerEpoch ?? cursor.epoch)) {
      const next = decide("Begin", {
        ...member,
        _tag: "Progress",
        packet: {
          ...cursor,
          _tag: "Begin",
          epoch: options.ownerEpoch ?? cursor.epoch,
          delivery: cursor.delivery + 1,
        },
      })
      const current = Snapshot.member(next.snapshot, i, member.key) ?? fail("StaleDelivery")
      return injectActivity(next.snapshot, current, exit, op, next.trace)
    }
    return injectActivity(snapshot, member, exit, op, trace)
  }
  function injectActivity(
    frame: Snapshot.Frame,
    member: Snapshot.Member,
    exit: Exit.Exit<unknown, unknown>,
    op: string,
    prior: readonly TraceEntry[],
  ) {
    const finish = Delivery.finish(member.delivery!)
    const outputs = Publication.manifest(program.mounts[member.mount]!, member, exit, options)
    const stimulus: Kernel.Stimulus = outputs.length
      ? { ...member, finish, _tag: "Publish", outputs, exit }
      : { ...member, finish, _tag: "Outcome", exit }
    return decide(op, stimulus, { from: frame, prior })
  }
  function child(op: string, site: Child.Any, args: readonly unknown[]) {
    const selector = args.length === 2 ? { key: String(args[0]) } : {}
    const last = args.at(-1)
    if (op === "rejectChild" && !Cause.isCause(last)) return fail("ExpectedCause")
    return inject(
      op,
      program.locate(site),
      selector,
      "Child",
      op === "rejectChild" && Cause.isCause(last) ? Exit.failCause(last) : Exit.succeed(last),
    )
  }
  function advance(to: number): Branch<C> {
    if (to < time || !Number.isFinite(to)) return fail("CannotReverseClock")
    let s = snapshot,
      elapsed = time,
      firings = 0
    const rows: TraceEntry[] = []
    while (true) {
      const timers: Array<{ deadline: number; mount: number; ordinal: number; stimulus: Kernel.Stimulus }> =
        []
      for (const t of s.timers)
        if (t.status === "Running" && t.deadline !== undefined && t.deadline <= to)
          timers.push({
            deadline: t.deadline,
            mount: t.mount,
            ordinal: t.ordinal,
            stimulus: { ...t, _tag: "Timer" },
          })
      for (const p of Object.values(s.facets.providers))
        for (const t of Object.values(p.retention)) {
          if (t.deadline !== undefined && t.deadline <= to)
            timers.push({
              deadline: t.deadline,
              mount: p.mount,
              ordinal: timers.length,
              stimulus: { _tag: "Expire", provider: p.id, key: t.key, generation: t.generation },
            })
        }
      timers.sort((a, b) => a.deadline - b.deadline || a.mount - b.mount || a.ordinal - b.ordinal)
      const first = timers[0]
      if (!first) break
      if (++firings > 256) return fail("CascadeLimitExceeded", chart.name)
      const now = Math.max(first.deadline, elapsed)
      const d = step(s, first.stimulus, options, now)
      rows.push(Object.freeze({ op: "advance", outcome: "Step", from: elapsed, to: now, step: d }))
      elapsed = now
      s = settle(d, options, rows, now)
    }
    if (!rows.length) rows.push(Object.freeze({ op: "advance", outcome: "Noop", from: time, to }))
    return construct(chart, s, to, Object.freeze([...trace, ...rows]), options, pendingPublications)
  }
  const sim: Branch<C> = {
    [injectMember]: (index, key, exit) =>
      attempt(() => {
        const kind = program.mounts[index]?.site.kind
        if (!kind || kind === "Provider" || (kind === "Timer") !== (exit === undefined))
          return fail("InvalidSimulatorInjection")
        const op = !exit
          ? "fireTimer"
          : (Exit.isSuccess(exit) ? "resolve" : "reject") + (kind === "Child" ? "Child" : "")
        return inject(op, index, key === undefined ? {} : { key }, kind, exit)
      }),
    [injectExpiry]: (mount, key) =>
      attempt(() => {
        const op = "expire"
        const p = Object.values(snapshot.facets.providers).find((p) => p.mount === mount)
        const held = p?.retention[keyId(options, p.resource, key, p.id)]
        if (!p || held?.deadline === undefined)
          return again({ op, outcome: "Stale", from: time, to: time, reason: "NotArmed" })
        // Like fireTimer, this does not wait or move the clock. The key is due now.
        const { generation } = held
        const due = Deadline.replace(snapshot, new Map([[generation, time]]))
        Migration.inheritAliases(snapshot, due)
        return decide(op, { _tag: "Expire", provider: p.id, key, generation }, { from: due })
      }),
    snapshot: snapshot as Snapshot.Of<C>,
    // Making a DateTime from a number drops a fraction of a millisecond.
    now: DateTime.mapEpochMillis(DateTime.makeUnsafe(time), () => time),
    trace,
    pendingPublications,
    confirmPublication: (reply) =>
      attempt(() => {
        const op = "Published"
        const owed = pendingPublications.find(
          (p) =>
            p.ref === reply.ref &&
            p.attempt === reply.attempt &&
            p.keyId === reply.keyId &&
            Publication.address(p) === Publication.address(reply),
        )
        if (!owed) return again({ op, outcome: "Stale", from: time, to: time, reason: "NotArmed" })
        const member = snapshot.activities.find(
          (a) => a.status === "Publishing" && a.ref === owed.ref && a.attempt === owed.attempt,
        )
        if (!member) {
          // The provider finished its duty. A departed owner cannot receive the outcome.
          const row: TraceEntry = {
            op,
            outcome: "Stale",
            from: time,
            to: time,
            reason: "Superseded",
            publication: owed,
          }
          return again(row, Object.freeze(pendingPublications.filter((p) => p !== owed)))
        }
        const { provider, path, keyId } = owed
        return decide(
          op,
          { ...member, _tag: "Published", confirmation: { provider, path, keyId } },
          { publication: owed },
        )
      }),
    crash: () =>
      attempt(() => {
        let epoch = options.ownerEpoch ?? 1
        for (const member of snapshot.activities) epoch = Math.max(epoch, member.delivery?.epoch ?? 0)
        const row: TraceEntry = { op: "crash", outcome: "Noop", from: time, to: time }
        return again(row, pendingPublications, { ...options, ownerEpoch: epoch + 1 })
      }),
    send: (event) =>
      attempt(() => {
        const resolved = Namespace.resolve(chart.accepts, event)
        return decide("send", {
          _tag: "Event",
          address: resolved.address,
          event: eventValue(resolved.reference, resolved.event),
        })
      }),
    advance: (d) => attempt(() => advance(time + Duration.toMillis(d))),
    advanceTo: (at) => attempt(() => advance(DateTime.toEpochMillis(at))),
    fireTimer: (site, ...[selector]) =>
      attempt(() => inject("fireTimer", program.locate(site), selector ?? {}, "Timer")),
    resolve: (site, value, ...[selector]) =>
      attempt(() =>
        inject("resolve", program.locate(site), selector ?? {}, "Activity", Exit.succeed(value)),
      ),
    reject: (site, cause, ...[selector]) =>
      attempt(() =>
        inject("reject", program.locate(site), selector ?? {}, "Activity", Exit.failCause(cause)),
      ),
    resolveChild: (site, ...args) => attempt(() => child("resolveChild", site, args)),
    rejectChild: (site, ...args) => attempt(() => child("rejectChild", site, args)),
    interrupt: () => attempt(() => decide("interrupt", { _tag: "Interrupt" })),
  }
  return Object.freeze(sim)
}
export function make<C extends Chart>(
  chart: C,
  ...args: {} extends MakeOptions<C> ? [options?: MakeOptions<C>] : [options: MakeOptions<C>]
): Effect.Effect<Simulator<C>, Error> {
  return start(chart, args[0])
}
/** @internal Public callers enforce required startup options at their boundary. */
export function start<C extends Chart>(
  chart: C,
  inputOptions?: MakeOptions<C>,
): Effect.Effect<Branch<C>, Error>
export function start(chart: Chart, inputOptions: unknown = {}): unknown {
  const opts = {
    keyIdentity: encodeKey,
    ...(inputOptions as Options & { readonly input?: unknown }),
    beginOnArm: true,
  }
  return Effect.try({
    try: () => {
      const program = compile(chart)
      if (program.requirements.some((r) => r.reason === "Ambiguous" || !opts.delegations?.[useKey(r)]))
        return fail("ResourceRequirementsNotClosed", chart.name, program.requirements)
      const now = opts.startAt ? DateTime.toEpochMillis(opts.startAt) : 0
      const input = chart.input ? Schema.make<Schema.Top>(chart.input.ast).make(opts.input) : undefined
      const d = stamp(
        Kernel.boot(program, input, { ...opts, instanceId: opts.name ?? chart.name, now, trace: true }),
        opts,
      )
      const rows: TraceEntry[] = [
        Object.freeze({ op: "make", outcome: "Step", step: d, from: now, to: now }),
      ]
      return construct(chart, settle(d, opts, rows, now), now, Object.freeze(rows), opts)
    },
    catch: fault,
  })
}
export function fromSnapshot<C extends Chart>(
  chart: C,
  snapshot: Snapshot.Frame,
  ...args: {} extends FromSnapshotOptions<C>
    ? [options?: FromSnapshotOptions<C>]
    : [options: FromSnapshotOptions<C>]
): Effect.Effect<Simulator<C>, Error>
export function fromSnapshot(chart: Chart, snapshot: Snapshot.Frame, inputOptions: unknown = {}): unknown {
  const options = { keyIdentity: encodeKey, ...(inputOptions as Options), beginOnArm: true }
  return Effect.try({
    try: () => {
      Migration.validateFork(compile(chart), snapshot, options)
      const now = options.startAt ? DateTime.toEpochMillis(options.startAt) : 0
      const meta = {
        instanceId: snapshot.instanceId,
        seq: snapshot.seq,
        receivedAt: now,
        messageId: "fromSnapshot",
      }
      const frame = Deadline.replace(snapshot, clock(snapshot, options, meta, snapshot.timers, true))
      Migration.inheritAliases(snapshot, frame)
      const requests =
        options.publication === "manual"
          ? Object.freeze(
              frame.activities.flatMap((m) =>
                pending(
                  m,
                  (m.publications ?? []).filter((o) => !m.confirmed?.includes(Publication.address(o))),
                ),
              ),
            )
          : none
      return construct(chart, frame, now, Object.freeze([]), options, requests)
    },
    catch: fault,
  })
}
