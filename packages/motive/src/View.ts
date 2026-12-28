import { Cause, Schema, Effect, type Option, Stream } from "effect"
import { admitted, type AccessCheck } from "./Access.js"
import * as Engine from "./Engine.js"
import { evidenceOf } from "./Evidence.js"
import { catchInPull, report, settled, withOriginal } from "./Original.js"
import { commands } from "./StatechartClient.js"
import { isChart } from "./Declaration.js"
import { valid } from "./Identity.js"
import { isSelection } from "./Selection.js"
import { name as address, vocabulary } from "./Event.js"
import type { Frame, Identity as Target } from "./Snapshot.js"
import type { FailureValue } from "./Runtime.js"
import type * as Statechart from "./Statechart.js"
import type * as State from "./State.js"
import type * as Ev from "./Event.js"
import type { IfBad, Problem, Same } from "./Types.js"
import { fail } from "./Types.js"

export interface Source {
  readonly name: string
  readonly root: State.Ref
  readonly accepts: readonly Ev.Event[]
}
export interface Spec<
  S extends Schema.Constraint = Schema.Constraint,
  Failure extends Schema.Constraint = Schema.Constraint,
> {
  readonly schema: S
  readonly error: Failure
  /** A host can revoke permission between any two deliveries. Fail with the
   * View's `error` to refuse one. `false` refuses it too, but the caller then
   * gets `InvalidView`, because only your code can make an `error`. */
  readonly authorize?: (request: Access) => AccessCheck<NoInfer<Failure["Type"]>>
}
export interface Access {
  readonly id: Engine.ViewId
  readonly position: Engine.Position
}
export interface Identity<Name extends string = string> {
  readonly name: Name
}
export interface Handled<C extends Identity, Id extends string> {
  readonly _tag: "Handled"
  readonly position: Coordinate<C["name"], Id>
}
/** Keep a present null distinguishable from a missing perspective on the wire. */
export type Wire<A> = { readonly _tag: "None" } | { readonly _tag: "Some"; readonly value: A }
/** No rule handled the event in the machine's current state. The send can still have
 * started a machine that needs no input. The event's fields can be private, so this
 * names only its address. */
export class EventRefused extends Schema.TaggedError<EventRefused, { readonly brand: unique symbol }>()(
  "EventRefused",
  { chartName: Schema.String, instanceId: Schema.String, address: Schema.String },
) {
  override get message(): string {
    return `${this.chartName} ${JSON.stringify(this.instanceId)} refused ${this.address}: no rule handles it in the current state.`
  }
}
/** Why a machine did not handle a command. */
export type Refusal = EventRefused | Engine.InstanceNotStarted
type ProjectedSends<A extends Ev.Event, C extends Identity, Id extends string, Fault> = Ev.Tree<{
  readonly [E in A as Ev.Name<E>]: (
    ...args: {} extends Ev.Input<E> ? [fields?: Ev.Input<E>] : [fields: Ev.Input<E>]
  ) => Effect.Effect<Handled<C, Id>, Refusal | Fault, Ev.SchemaOf<E>["EncodingServices"]>
}>
type Views = Readonly<Record<string, Spec>>
export type Position<C extends Source, Id extends string> = Coordinate<C["name"], Id>
export interface Coordinate<Tag extends string, Id extends string> {
  readonly chart: Tag
  readonly instance: Id
  readonly seq: number
}
export interface Positioned<A, Name extends string, Id extends string> {
  readonly value: Option.Option<A>
  readonly position: Coordinate<Name, Id>
}
type At<Name extends string, Id extends string> = {
  readonly after?: Coordinate<Name, Id>
  readonly positioned: true
}
type Delivery = "local" | "remote"
// Local delivery runs the projection and encodes any refusal in the caller's
// Effect. A remote handle only decodes the reply.
type Services<D extends Spec, Mode extends Delivery> =
  | D["schema" | "error"]["DecodingServices"]
  | (Mode extends "local" ? D["schema" | "error"]["EncodingServices"] : never)
export type ViewClient<
  C extends Identity,
  D extends Views,
  Id extends string,
  Fault = never,
  Mode extends Delivery = "remote",
> = {
  readonly id: Id
  read<N extends keyof D & string>(
    name: N,
    options: At<C["name"], Id>,
  ): Effect.Effect<
    Positioned<D[N]["schema"]["Type"], C["name"], Id>,
    D[N]["error"]["Type"] | Fault,
    Services<D[N], Mode>
  >
  read<N extends keyof D & string>(
    name: N,
    options?: { readonly after: Coordinate<C["name"], Id> },
  ): Effect.Effect<
    Option.Option<D[N]["schema"]["Type"]>,
    D[N]["error"]["Type"] | Fault,
    Services<D[N], Mode>
  >
  observe<N extends keyof D & string>(
    name: N,
    options: At<C["name"], Id>,
  ): Stream.Stream<
    Positioned<D[N]["schema"]["Type"], C["name"], Id>,
    D[N]["error"]["Type"] | Fault,
    Services<D[N], Mode>
  >
  observe<N extends keyof D & string>(
    name: N,
    options?: { readonly after: Coordinate<C["name"], Id> },
  ): Stream.Stream<
    Option.Option<D[N]["schema"]["Type"]>,
    D[N]["error"]["Type"] | Fault,
    Services<D[N], Mode>
  >
}
const checked: unique symbol = Symbol("View")
export interface Descriptor {
  readonly [checked]: true
  readonly chart: Source
  readonly viewIds: Readonly<Record<string, Engine.ViewId>>
}
export interface Surface<C extends Source, D extends Views, A extends Ev.Event> extends Descriptor {
  readonly chart: C
  readonly views: D
  readonly send: readonly A[]
  withView<const N extends string, Result, S extends Schema.Constraint, Error extends Schema.Constraint>(
    name: N & (N extends keyof D ? Problem<"DuplicateView", N> : unknown),
    selection: Statechart.Selection<C["root"], Result>,
    spec: Spec<S, Error> &
      NoInfer<
        Same<Result, S["Type"]> extends true ? unknown : Problem<"ViewCodecMustMatchSelection", Result>
      >,
  ): Surface<C, D & { readonly [K in N]: Spec<S, Error> }, A>
  withSend<const E extends Ev.Vocabulary>(
    event: E &
      NoInfer<
        [Ev.Leaves<E>] extends [never]
          ? Problem<"ViewNeedsPublicEvents">
          : IfBad<Ev.Name<Exclude<Ev.Leaves<E>, C["accepts"][number]>>, "ViewSendMustBePublic">
      >,
  ): Surface<C, D, A | Ev.Leaves<E>>
  project<N extends keyof D & string>(
    name: N,
    values: import("./Snapshot.js").Frame,
  ): Effect.Effect<Wire<D[N]["schema"]["Encoded"]>, Schema.SchemaError, D[N]["schema"]["EncodingServices"]>
}
export type Bound<
  Name extends string,
  D extends Views,
  A extends Ev.Event,
  Id extends string,
  Fault,
  SendFault = Fault,
  Mode extends Delivery = "remote",
> = ViewClient<Identity<Name>, D, Id, Fault, Mode> &
  ([A] extends [never] ? {} : { readonly send: ProjectedSends<A, Identity<Name>, Id, SendFault> })
export type Handle<P, Id extends string = string, Fault = never> =
  P extends Surface<infer C, infer D, infer A> ? Bound<C["name"], D, A, Id, Fault> : never
type Entry = {
  readonly spec: Spec<
    Schema.Codec<unknown, unknown, object, object>,
    Schema.Codec<FailureValue, unknown, object, object>
  >
  readonly encodeRefusal: (failure: FailureValue) => Effect.Effect<Schema.Json, Schema.SchemaError, object>
  readonly selection: Statechart.Selection<State.Ref, unknown>
  readonly encode: (
    value: Option.Option<unknown>,
  ) => Effect.Effect<Wire<unknown>, Schema.SchemaError, object>
}
const surfaces = new WeakMap<object, ReadonlyMap<string, Entry>>()
export function isSurface(surface: unknown): surface is Descriptor {
  return typeof surface === "object" && surface !== null && surfaces.has(surface)
}
function invalidView(target: Target & { readonly view: string }, error: unknown) {
  return withOriginal(
    new Engine.InvalidView({ ...target, evidence: evidenceOf(error) }),
    Cause.isCause(error) ? error : Cause.fail(error),
  )
}
const undelivered = (error: unknown) =>
  error instanceof Engine.InvalidView
    ? report(error, "The View was not delivered.", {
        chartName: error.chartName,
        instanceId: error.instanceId,
        view: error.view,
      })
    : Effect.void
/** A View's hooks and codecs can throw as well as fail. A caller gets the given
 * error for either, never the exception. Interruption still interrupts. */
function contained(target: Target & { readonly view: string }) {
  return <A, X, R>(effect: Effect.Effect<A, X, R>): Effect.Effect<A, Engine.InvalidView, R> =>
    settled(effect, target, (cause) => Effect.fail(invalidView(target, cause)))
}
/** Resolve the checked local ID, authorize against this exact position, then
 * encode. The host owns the policy and the decoded snapshot. */
export function deliver(
  surface: Descriptor,
  view: string,
  frame: Frame,
): Effect.Effect<Wire<unknown>, Engine.ViewError, object> {
  const entry = surfaces.get(surface)?.get(view)
  const chartName = frame.chartName,
    instanceId = frame.instanceId
  if (!entry || frame.program.chart !== surface.chart)
    return Effect.fail(new Engine.UnknownView({ chartName, instanceId, view }))
  const protect = contained({ chartName, instanceId, view })
  const position = Object.freeze({ chart: chartName, instance: instanceId, seq: frame.seq })
  const authorize = entry.spec.authorize
  const grant = authorize
    ? admitted(() => authorize({ id: surface.viewIds[view]!, position })).pipe(
        Effect.flatMap((ok) =>
          ok
            ? Effect.void
            : Effect.die(
                new Error(
                  "`authorize` answered false or returned an invalid value. Fail with the View's error instead.",
                ),
              ),
        ),
        Effect.result,
        protect,
        Effect.flatMap((granted) =>
          granted._tag === "Success"
            ? Effect.void
            : entry.encodeRefusal(granted.failure).pipe(
                protect,
                Effect.flatMap((reason) =>
                  Effect.fail(new Engine.ViewRefused({ chartName, instanceId, view, reason })),
                ),
              ),
        ),
      )
    : Effect.void
  return Effect.andThen(
    grant,
    Effect.suspend(() => entry.encode(entry.selection.evaluate(frame))).pipe(protect),
  ).pipe(Effect.tapError(undelivered))
}
export function make<C extends Source>(chart: C): Surface<C, {}, never>
export function make(chart: Source): unknown {
  if (!isChart(chart)) fail("InvalidView")
  function surface(entries: ReadonlyMap<string, Entry>, send: readonly Ev.Event[]) {
    const value = {
      [checked]: true as const,
      chart,
      viewIds: Object.freeze(
        Object.fromEntries(
          [...entries.keys()].map((view) => [view, Object.freeze({ chart: chart.name, view })]),
        ),
      ),
      send: Object.freeze(send),
      views: Object.fromEntries(Array.from(entries, ([name, { spec }]) => [name, spec])),
      withView(name: string, selection: Entry["selection"], spec: Entry["spec"]) {
        if (!isSelection(selection) || selection.root !== chart.root)
          fail("SelectionMustBelongToViewChart", name)
        if (!name || entries.has(name)) fail("DuplicateView", name)
        if (
          !Schema.isSchema(spec.schema) ||
          !Schema.isSchema(spec.error) ||
          (spec.authorize !== undefined && typeof spec.authorize !== "function")
        )
          fail("InvalidView", name)
        const encodeRefusal = Schema.encodeEffect(Schema.toCodecJson(spec.error))
        const encode = Schema.encodeEffect(
          Schema.Union([
            Schema.TaggedStruct("None", {}),
            Schema.TaggedStruct("Some", { value: spec.schema }),
          ]),
        )
        return surface(
          new Map(entries).set(name, {
            selection,
            spec: Object.freeze({ ...spec }),
            encode,
            encodeRefusal,
          }),
          send,
        )
      },
      withSend(event: Ev.Vocabulary) {
        const events = vocabulary(event)
        if (!events.length) fail("ViewNeedsPublicEvents")
        const additions = new Set<string>()
        const all = new Map(send.map((e) => [address(e), e]))
        for (const e of events) {
          const key = address(e)
          if (!chart.accepts.includes(e)) fail("ViewSendMustBePublic", key)
          if (additions.has(key)) fail("DuplicateEvent", key)
          additions.add(key)
          all.set(key, e)
        }
        return all.size === send.length ? value : surface(entries, [...all.values()])
      },
      project(name: string, values: import("./Snapshot.js").Frame) {
        if (values.program.chart !== chart) fail("SnapshotMustBelongToChart")
        const view = entries.get(name) ?? fail("UnknownView", name)
        return view.encode(view.selection.evaluate(values))
      },
    }
    surfaces.set(value, entries)
    Object.freeze(value.views)
    return Object.freeze(value)
  }
  return surface(new Map(), [])
}
interface Installed extends Engine.Projector {
  readonly views: Views
  readonly send: readonly Ev.Event[]
}
function install(engine: Engine.Driver, surface: Installed, id: string) {
  if (!isSurface(surface) || !isChart(surface.chart)) fail("InvalidView")
  if (!valid(id, 255)) fail("InvalidStatechartIdentity")
  const name = surface.chart.name
  const codecs = new Map(
    Object.entries(surface.views).map(([key, spec]) => [
      key,
      Schema.decodeUnknownEffect(
        Schema.make<Schema.Codec<unknown, unknown, object, never>>(spec.schema.ast),
      ),
    ]),
  )
  const refusals = new Map(
    Object.entries(surface.views).map(([key, spec]) => [
      key,
      Schema.decodeUnknownEffect(
        Schema.toCodecJson(Schema.make<Schema.Codec<FailureValue, unknown, object, never>>(spec.error.ast)),
      ),
    ]),
  )
  const refuse = (view: string) => (fault: Engine.ViewRefused) => {
    const decode = refusals.get(view)
    const target = { chartName: name, instanceId: id, view }
    if (!decode || fault.view !== view || fault.chartName !== name || fault.instanceId !== id)
      return Effect.fail(invalidView(target, fault))
    return decode(fault.reason).pipe(
      contained(target),
      Effect.tapError(undelivered),
      Effect.flatMap((error) => Effect.fail(error)),
    )
  }
  function decode(view: string, positioned = false) {
    return ({ value, position }: Engine.ViewResult) => {
      const decoded =
        value._tag === "None"
          ? Effect.succeedNone
          : (codecs.get(view) ?? fail("UnknownView"))(value.value).pipe(
              Effect.asSome,
              contained({ chartName: name, instanceId: id, view }),
              Effect.tapError(undelivered),
            )
      return Effect.map(decoded, (value) => (positioned ? Object.freeze({ position, value }) : value))
    }
  }
  // A concurrent reply, including a keyed replay, can describe an older commit.
  // Remember the greatest acknowledged position on this handle.
  let observed: Engine.Position | undefined
  function options(opts?: { after?: Engine.Position }) {
    const after = opts?.after
    if (
      !observed ||
      (after &&
        (after.chart !== name ||
          after.instance !== id ||
          !Number.isSafeInteger(after.seq) ||
          after.seq < 1 ||
          after.seq >= observed.seq))
    )
      return opts
    return { after: observed }
  }
  function answer(ack: Engine.SendAck, event: string): Effect.Effect<unknown, Refusal | Engine.SendError> {
    const target = { chartName: name, instanceId: id }
    if (ack.outcome !== "Handled")
      return Effect.fail(
        ack.outcome === "Refused"
          ? new EventRefused({ ...target, address: event })
          : new Engine.InstanceNotStarted(target),
      )
    if (!observed || observed.seq < ack.position.seq) observed = ack.position
    return Effect.succeed(Object.freeze({ _tag: "Handled", position: ack.position }))
  }
  return Object.freeze({
    id,
    ...(surface.send.length && {
      send: commands(engine, name, id, surface.send, answer),
    }),
    read: (view: string, opts?: { after?: Engine.Position; positioned?: true }) =>
      Effect.suspend(() =>
        engine
          .readView(surface, id, view, options(opts))
          .pipe(
            Effect.catchTag("ViewRefused", refuse(view)),
            Effect.flatMap(decode(view, opts?.positioned)),
          ),
      ),
    observe: (view: string, opts?: { after?: Engine.Position; positioned?: true }) =>
      Stream.suspend(() =>
        engine.observeView(surface, id, view, options(opts)).pipe(
          catchInPull((pull) => Effect.catchTag(pull, "ViewRefused", refuse(view))),
          Stream.mapEffect(decode(view, opts?.positioned)),
        ),
      ),
  })
}
export function bind<C extends Source, D extends Views, A extends Ev.Event, const Id extends string>(
  surface: Surface<C, D, A>,
  engine: Engine.Driver,
  id: Id,
): Bound<C["name"], D, A, Id, Engine.ViewClientError, Engine.SendError, "local">
export function bind(surface: Installed, engine: Engine.Driver, id: string): unknown {
  return install(engine, surface, id)
}
export function client<C extends Source, D extends Views, A extends Ev.Event, const Id extends string>(
  surface: Surface<C, D, A>,
  id: Id,
): Effect.Effect<
  Bound<C["name"], D, A, Id, Engine.ViewClientError, Engine.SendError, "local">,
  never,
  Engine.StatechartEngine
>
export function client(surface: Installed, id: string): unknown {
  return Effect.map(Engine.StatechartEngine, (engine) => install(engine, surface, id))
}
