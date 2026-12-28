import { Effect, Filter, Option, PrimaryKey, Schema, Stream } from "effect"
import * as Engine from "./Engine.js"
import * as Ledger from "./ResourceLedger.js"
import * as Identity from "./Identity.js"
import * as Ev from "./Event.js"
import { malformedEvent, malformedInput } from "./Malformed.js"
import * as Snapshot from "./Snapshot.js"
import * as Selection from "./Selection.js"
import * as Occurrence from "./Occurrence.js"
import type * as Child from "./Child.js"
import type * as State from "./State.js"
import type * as Statechart from "./Statechart.js"
import { isChart, type Chart } from "./Declaration.js"
import { fail, isRecord } from "./Types.js"

type Call<A, E extends Engine.Fault = Engine.SnapshotError, R = never> = Effect.Effect<A, E, R>
type ChildArgs<C extends Child.Any> = C extends { mode: "each" | "batch" }
  ? [key: string, snapshot?: Snapshot.Frame]
  : [snapshot?: Snapshot.Frame]
type RootOf<C> = C extends { root: infer R extends State.Ref } ? R : State.Ref
export type ChildClient<C extends Child.Any> = Component<RootOf<C>, Child.Accepted<C["spec"]>>
export type SendResult =
  | { readonly outcome: "Handled"; readonly _tag: "Handled"; readonly position: Engine.Position }
  | { readonly outcome: "Refused"; readonly _tag: "Refused" }
  | { readonly outcome: "NotStarted"; readonly _tag: "NotStarted" }
export interface Component<R extends State.Ref, A extends Ev.Event> {
  readonly id: Identity.InstanceId
  readonly chartName: string
  readonly send: Statechart.Send<A>
  readonly snapshot: Call<Snapshot.Of<{ root: R }>>
  readonly awaitTerminal: Call<Exclude<Snapshot.Of<{ root: R }>, { _tag: "Running" }>, Engine.ChangesError>
  readonly changes: Stream.Stream<Snapshot.Of<{ root: R }>, Engine.ChangesError>
  read<T>(selection: Statechart.Selection<R, T>): Call<Option.Option<T>>
  observe<T>(
    selection: Statechart.Selection<R, T>,
  ): Stream.Stream<Option.Option<T>, Engine.ChangesError | Engine.SnapshotError>
  awaitPresent<P extends { readonly presence: Statechart.Selection<R, Snapshot.Frame> }>(
    p: P,
  ): Call<Selection.SnapshotAt<P>, Engine.ChangesError | Engine.EndedBeforePresence>
  timeline(options?: Engine.PageOptions): Call<Engine.Timeline, Engine.TimelineError>
  child<C extends Child.Any>(
    site: C,
    ...args: ChildArgs<C>
  ): Call<ChildClient<C>, Engine.SnapshotError | Engine.ChildClientTargetMustExist>
  childOption<C extends Child.Any>(site: C, ...args: ChildArgs<C>): Call<Option.Option<ChildClient<C>>>
  children<C extends Child.Any & { mode: "each" | "batch" }>(
    family: C,
    snapshot?: Snapshot.Frame,
  ): Call<ReadonlyMap<string, ChildClient<C>>>
}
type Start<I> = I extends Schema.Constraint
  ? {} extends I["~type.make.in"]
    ? [input?: I["~type.make.in"]]
    : [input: I["~type.make.in"]]
  : []
export interface Root<R extends State.Ref, A extends Ev.Event, I> extends Component<R, A> {
  readonly id: Identity.RootInstanceId
  readonly interrupt: Call<Snapshot.Frame, Engine.InterruptError>
  start(
    ...args: Start<I>
  ): Call<Engine.StartAck, Engine.StartError, I extends Schema.Constraint ? I["EncodingServices"] : never>
}
export interface For<R extends State.Ref, A extends Ev.Event, I> {
  (id: Identity.RootInstanceId): Root<R, A, I>
  (id: Identity.InstanceId): Component<R, A>
}
const chartOf = new WeakMap<object, Chart>()
const ledgerOf = new WeakMap<object, () => Stream.Stream<Engine.Ledger, Engine.SnapshotError>>()

/** Let adapters share one subscription across provider selections. Bind it
 * to the client's own observer, without giving the adapter the driver. */
export function observeLedger<R extends State.Ref>(client: Pick<Component<R, never>, "observe">) {
  const open = ledgerOf.get(client.observe)
  if (!open) return Stream.die(new TypeError("Ledger observation requires a native StatechartClient"))
  return Stream.map(
    open(),
    (row) =>
      <A>(selection: Statechart.Selection<R, A>) =>
        Ledger.read(selection, row),
  )
}

export function clientForChart<C extends Chart>(
  chart: C,
  client: object,
): Option.Option<Component<C["root"], C["accepts"][number]>> {
  return chartOf.get(client) === chart
    ? Option.some(client as Component<C["root"], C["accepts"][number]>)
    : Option.none()
}
function encoder(schema: Schema.Constraint) {
  const codec = Schema.make<Schema.Codec<unknown, unknown, never, object>>(schema.ast)
  const from = Schema.encodeUnknownEffect(codec)
  return (input: unknown) =>
    Effect.suspend(() => codec.makeEffect(input)).pipe(
      Effect.mapError((issue) => new Schema.SchemaError(issue)),
      Effect.flatMap((value) => Effect.map(from(value), (raw) => ({ raw, value }))),
    )
}
function startInput(schema: Schema.Constraint, args: [] | [unknown]) {
  if (args.length === 0) return schema.ast._tag === "Void" ? undefined : {}
  // An optional constructor argument may be passed explicitly. Keep a real
  // undefined input when the chart accepts it, otherwise apply field defaults.
  return args[0] === undefined && !Schema.is(schema)(undefined) ? {} : args[0]
}
function result(ack: Engine.SendAck): SendResult {
  if (ack.outcome === "Handled") return { _tag: "Handled", outcome: "Handled", position: ack.position }
  return ack.outcome === "Refused"
    ? { _tag: "Refused", outcome: "Refused" }
    : { _tag: "NotStarted", outcome: "NotStarted" }
}
/** Resolve the exact address before encoding. A schema shared between two
 * placements must never collapse the two sets of primary keys. */
export function commands<T, E>(
  engine: Engine.Driver,
  name: string,
  id: string,
  events: readonly Ev.Event[],
  answer: (ack: Engine.SendAck, address: string) => Effect.Effect<T, E>,
) {
  const out: Record<string, unknown> = Object.create(null)
  for (const event of events) {
    const address = Ev.name(event)
    const encodeEvent = encoder(Ev.address(event).schema)
    const encode = (props: unknown) =>
      Effect.mapError(encodeEvent(props), (error) =>
        malformedEvent({ chartName: name, instanceId: id }, address, error),
      )
    const parts = address.split("/")
    let node = out
    for (const part of parts.slice(0, -1))
      node = (node[part] ??= Object.create(null)) as Record<string, unknown>
    const label = parts.at(-1)!
    if (Object.hasOwn(node, label)) fail("DuplicateEvent", address)
    node[label] = (props: unknown = {}, options?: { discard?: true }) =>
      Effect.flatMap(encode(props), ({ raw, value }): Effect.Effect<T | void, E | Engine.SendError> => {
        if (!isRecord(raw)) return Effect.die(new TypeError("MalformedEvent"))
        const payload = parts.length === 1 ? raw : { ...raw, _tag: address }
        const key = PrimaryKey.isPrimaryKey(value) ? PrimaryKey.value(value) : undefined
        const identity = key === undefined ? {} : { messageId: key }
        const map = Effect.catch((fault: Engine.SendError) =>
          key !== undefined && fault._tag === "GenerationOutcomeUnknown"
            ? Effect.die(fault)
            : Effect.fail(fault),
        )
        if (options?.discard)
          return engine.send(name, id, payload, { ...identity, discard: true }).pipe(map)
        return engine.send(name, id, payload, identity).pipe(
          map,
          Effect.flatMap((ack) => answer(ack, address)),
        )
      })
  }
  return Object.freeze(out)
}
function create(engine: Engine.Driver, spec: Child.Spec, id: Identity.InstanceId, chart: Chart): object {
  const { name, input: schema } = spec
  const snapshot = engine.snapshot(name, id)
  const changes = Stream.map(engine.changes(name, id), (r) => r.snapshot)
  const ledger = () => engine.observeLedger(name, id)
  const locate = (site: Child.Any, supplied?: Snapshot.Frame) =>
    Effect.map(supplied ? Effect.succeed(supplied) : snapshot, (s) => {
      if (s.instanceId !== id || s.chartName !== name) fail("SnapshotMustBelongToChart")
      return s.work[s.program.locate(site)]
    })
  const childOption = (
    site: Child.Any,
    keyOrFrame?: string | Snapshot.Frame,
    supplied?: Snapshot.Frame,
  ) => {
    const key = typeof keyOrFrame === "string" ? keyOrFrame : undefined
    const frame = typeof keyOrFrame === "string" ? supplied : keyOrFrame
    if ((site.mode === "single") !== (key === undefined))
      return Effect.fail(new Engine.InvalidStatechartIdentity({ chartName: name, instanceId: id }))
    return Effect.flatMap(locate(site, frame), (cohort) => {
      const m = cohort?.rows[Snapshot.slot(key)]
      if (!m || (m.depth !== undefined && m.refusal !== undefined)) return Effect.succeedNone
      const child = Identity.child(m)
      const read = engine.snapshot(site.spec.name, child)
      // Parent commit can precede durable birth. Only wait while the exact
      // incarnation we captured is still mounted, even with a supplied frame.
      const ready = Effect.catchTag(read, "InstanceNotStarted", (missing) =>
        Effect.gen(function* () {
          let delay = 10
          let found: Snapshot.Frame | undefined
          while (true) {
            const current = (yield* locate(site))?.rows[Snapshot.slot(key)]
            if (!current || current.ref !== m.ref || current.attempt !== m.attempt) return
            if (found) return found
            yield* Effect.sleep(delay)
            delay = Math.min(250, 2 * delay)
            found = yield* Effect.catchTag(read, "InstanceNotStarted", () => Effect.undefined)
          }
        }).pipe(Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => Effect.fail(missing) })),
      )
      return Effect.map(ready, (childFrame) => {
        if (!childFrame) return Option.none()
        const origin = Occurrence.origin(site)
        if (isChart(origin) && origin !== childFrame.program.chart) fail("SnapshotMustBelongToChart")
        return Option.some(create(engine, site.spec, child, childFrame.program.chart))
      })
    })
  }
  const select = (s: Statechart.Selection<State.Ref, unknown>) => (frame: Snapshot.Frame) =>
    Selection.option(s, frame)
  const common = {
    id,
    chartName: name,
    snapshot,
    changes,
    awaitTerminal: engine.awaitTerminal(name, id),
    send: commands(engine, name, id, spec.accepts ?? [], (ack) => Effect.succeed(result(ack))),
    read: (s: Statechart.Selection<State.Ref, unknown>) =>
      Ledger.isLedger(s)
        ? Effect.map(engine.resourceLedger(name, id), (l) => Ledger.read(s, l))
        : Effect.map(snapshot, select(s)),
    observe: (s: Statechart.Selection<State.Ref, unknown>) =>
      Ledger.isLedger(s) ? Stream.map(ledger(), (l) => Ledger.read(s, l)) : Stream.map(changes, select(s)),
    timeline: (options?: Engine.PageOptions) => engine.timeline(name, id, options),
    awaitPresent: (p: { readonly presence: Statechart.Selection<State.Ref, Snapshot.Frame> }) =>
      Effect.flatMap(
        Stream.runHead(Stream.filterMap(changes, Filter.fromPredicateOption(select(p.presence)))),
        (value) =>
          Effect.mapError(
            Effect.fromOption(value),
            () => new Engine.EndedBeforePresence({ chartName: name, instanceId: id }),
          ),
      ),
    childOption,
    child: (site: Child.Any, keyOrFrame?: string | Snapshot.Frame, supplied?: Snapshot.Frame) =>
      Effect.flatMap(childOption(site, keyOrFrame, supplied), (value) =>
        Effect.mapError(
          Effect.fromOption(value),
          () => new Engine.ChildClientTargetMustExist({ chartName: name, instanceId: id, site: site.name }),
        ),
      ),
    children: (site: Child.Any, supplied?: Snapshot.Frame) =>
      Effect.gen(function* () {
        const cohort = yield* locate(site, supplied)
        const handles = new Map<string, object>()
        const children = Object.values(cohort?.rows ?? {}).flatMap((m) =>
          m.key === undefined || (m.depth !== undefined && m.refusal !== undefined)
            ? []
            : [{ key: m.key, id: Identity.child(m) }],
        )
        const first = children[0]
        if (!first) return handles
        // A forward contract has no chart of its own. All members close
        // over the same implementation, so look it up just once.
        const origin = Occurrence.origin(site)
        const chart = isChart(origin)
          ? origin
          : (yield* engine.snapshot(site.spec.name, first.id)).program.chart
        for (const child of children) handles.set(child.key, create(engine, site.spec, child.id, chart))
        return handles
      }),
  }
  const handle = id.startsWith("child-")
    ? common
    : Object.assign(common, {
        interrupt: engine.interrupt(name, id),
        start: (...args: [] | [unknown]) =>
          schema
            ? encoder(schema)(startInput(schema, args)).pipe(
                Effect.mapError((error) =>
                  malformedInput({ chartName: name, instanceId: id }, schema, error),
                ),
                Effect.flatMap(({ raw }) => engine.start(name, id, Engine.StartInput.make({ input: raw }))),
              )
            : engine.start(name, id),
      })
  ledgerOf.set(handle.observe, ledger)
  chartOf.set(handle, chart)
  return Object.freeze(handle)
}
export function forChart(chart: Chart) {
  return Effect.flatMap(Engine.StatechartEngine, (engine) =>
    Effect.as(engine.declare(chart), (id: Identity.InstanceId) => create(engine, chart.spec, id, chart)),
  )
}
