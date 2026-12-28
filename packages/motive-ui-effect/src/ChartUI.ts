import {
  type RootInstanceId,
  Statechart,
  type StatechartClient,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Effect, Layer, Schema } from "effect"
import { Atom, AtomRegistry } from "effect/reactivity"
import { observe, type Observation } from "./Client.js"
import { Command, Component, type Query, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import {
  type Bindings,
  type Constructors,
  type Vocabulary,
  type ResultHandler,
  type Services,
  Forward,
  Message,
  constructors,
  forwarding,
  messages,
  single,
} from "./Dispatch.js"
import type { ViewService } from "./Remote.js"

export { fromClient } from "./Client.js"
export { fromView } from "./Remote.js"
export { render, type Cases, type Lost } from "./Render.js"

type Queries = Readonly<
  Record<
    string,
    {
      readonly query: Query.Query.Any
      readonly args: () => {}
      readonly dropPrevious: true
      readonly restore: false
      readonly layer: Layer.Layer<ViewService>
    }
  >
>
type Entries<Q extends Queries> = { readonly [K in keyof Q]: Component.QueryOne<Q[K]["query"]> }
type Reads<P> = Readonly<
  Record<
    string,
    | (Component.SharedKey.Any & { readonly family?: never })
    | {
        readonly provider: Component.SharedKey.Any & Component.SharedKey.Selecting<string>
        readonly select: (model: null, props: P) => string
      }
  >
>
type Helper<P, L extends Reads<P>, Q extends Queries> = Component.ViewHelper<
  P,
  Message,
  Html.Elements,
  Entries<Q>,
  never,
  L
>

export interface Options<
  Name extends string,
  B extends Bindings,
  P,
  L extends Reads<P>,
  Q extends Queries,
  RV,
  RR,
> {
  readonly name: Name
  readonly chart: B
  readonly props?: Schema.Codec<P, unknown>
  readonly reads?: L & Reads<NoInfer<P>>
  readonly queries?: Q
  readonly onResult?: ResultHandler<Vocabulary<B>, RR>
  readonly view: (h: Helper<P, L, Q>, send: Constructors<Vocabulary<B>>) => View.Content<Message, RV>
}

/** A plain Html component. Each read and query remains a native provider.
 * There is no second state machine in the component. */
export function view<
  const Name extends string,
  const B extends Bindings,
  P = {},
  const L extends Reads<P> = {},
  const Q extends Queries = {},
  RV = never,
  RR = never,
>(
  options: Options<Name, B, P, L, Q, RV, RR>,
): Component.Component<
  Name,
  P,
  null,
  Message,
  never,
  Component.SharedRequirements<L> | Services<Vocabulary<B>> | RV | RR,
  Html.Elements,
  Entries<Q>
> {
  const { chart } = options
  const send = messages(chart)
  const layer = forwarding<Vocabulary<B>, RR>((target) => {
    if (single(chart) && target === null) return chart.send
    if (!single(chart) && target !== null && Object.hasOwn(chart, target)) return chart[target]!.send
    throw new TypeError("Unknown Motive target")
  }, options.onResult)
  return make(options, send, layer)
}

function make<Name extends string, P, S, L extends Reads<P>, Q extends Queries, RV, R>(
  options: {
    readonly name: Name
    readonly props?: Schema.Codec<P, unknown>
    readonly reads?: L
    readonly queries?: Q
    readonly view: (h: Helper<P, L, Q>, send: Constructors<S>) => View.Content<Message, RV>
  },
  send: Constructors<S>,
  layer: Layer.Layer<Forward, never, R>,
  local = false,
) {
  const component = Html.component<Name, null, Message, P, never, {}, {}, Entries<Q>>({
    name: options.name,
    props: options.props,
    model: Schema.Null,
    message: Message,
    restore: false,
    reads: options.reads,
    queries: options.queries,
  }).make<
    null,
    Component.Step<null, Message, never, Forward, Entries<Q>>,
    never,
    View.Content<Message, RV>
  >({
    init: () => null,
    update: ($, message) => $.run(Command.skipOnRestore(Forward.make(message))),
    view: (h) => options.view(h as Helper<P, L, Q>, send),
  })
  const queries = Object.values(options.queries ?? {}).map((binding) => binding.layer)
  // The definition's overload infers these rows from object literals. Here
  // the inputs are generic records. Only our own query and forwarding
  // services are supplied below, so the reads and child views still need R.
  return Component.provide(component, Layer.mergeAll(layer, ...queries), {
    local,
    server: local ? false : undefined,
  }) as Component.Component<
    Name,
    P,
    null,
    Message,
    never,
    Component.SharedRequirements<L> | R | RV,
    Html.Elements,
    Entries<Q>
  >
}

type Chart = Statechart.AnyStatechart
type Selectors<C extends Chart> = Readonly<Record<string, Statechart.Selection<C["root"], unknown>>>
type Observations<C extends Chart, T extends Selectors<C>> = {
  readonly [K in keyof T]: Observation<C["root"], Statechart.Selected<T[K]>>
}
type Local<C extends Chart> = Chart & {
  readonly client: Effect.Effect<
    StatechartClient.For<C["root"], C["accepts"][number], C["input"]>,
    Engine.DeclareError,
    Engine.StatechartEngine
  >
}
type Start<C extends Chart> = Parameters<Statechart.Client<C>["start"]>
type Input<C extends Chart> =
  [] extends Start<C> ? { readonly input?: Start<C>[0] } : { readonly input: Start<C>[0] }
type Commands<C extends Chart> = Statechart.Client<C>["send"]
type BirthServices<C extends Chart> = Effect.Services<ReturnType<Statechart.Client<C>["start"]>>

/** Each mount gets a new engine, client and registry. The outer registry
 * supplies Initial while the component's scope is opening. */
export function mounted<
  const Name extends string,
  C extends Local<C>,
  const T extends Selectors<C>,
  R,
  P = {},
  RV = never,
  RR = never,
>(
  options: {
    readonly name: Name
    readonly chart: C
    readonly layer: Layer.Layer<Statechart.Binding<C["root"], C>, never, R> &
      ([Engine.StatechartEngine] extends [NoInfer<R>]
        ? unknown
        : {
            readonly MountedLayerMustRequireStatechartEngine: "Pass an open registration layer such as chart.toLayer(); ChartUI.mounted supplies its own private engine."
          })
    readonly id?: RootInstanceId
    readonly props?: Schema.Codec<P, unknown>
    readonly reads: T
    readonly onResult?: ResultHandler<Commands<C>, RR>
    readonly view: (
      h: Helper<P, Observations<C, T>, {}>,
      send: Constructors<Commands<C>>,
    ) => View.Content<Message, RV>
  } & Input<NoInfer<C>>,
): Component.Component<
  Name,
  P,
  null,
  Message,
  never,
  | AtomRegistry.AtomRegistry
  | Exclude<R, Engine.StatechartEngine | Engine.StatechartOps>
  | BirthServices<C>
  | Services<Commands<C>>
  | RV
  | RR,
  Html.Elements
> {
  const { chart } = options
  const slot = Atom.make<Statechart.Client<C> | undefined>(undefined).pipe(Atom.keepAlive)
  const reads = Object.fromEntries(
    Object.entries(options.reads).map(([key, selection]) => [
      key,
      observe(options.name + "/" + key, (get) => get(slot), selection),
    ]),
  ) as Observations<C, T>
  const send = constructors(Object.keys(compile(chart).events), null) as Constructors<Commands<C>>
  const layer = Layer.unwrap(
    Effect.gen(function* () {
      // Register against the private engine with an independent memo map so an
      // identical registration layer already built in an outer scope still runs here.
      const memoMap = yield* Layer.makeMemoMap
      const scope = yield* Effect.scope
      yield* Layer.buildWithMemoMap(options.layer, memoMap, scope)
      const client = (yield* chart.client)(options.id ?? Statechart.id("ui"))
      const args = ("input" in options ? [options.input] : []) as Start<C>
      yield* Effect.acquireRelease(client.start(...args), (birth) =>
        birth.outcome === "Started" ? Effect.orDie(client.interrupt) : Effect.void,
      )
      return Layer.merge(
        AtomRegistry.layerOptions({ initialValues: [Atom.initialValue(slot, client)] }),
        forwarding<Commands<C>, RR>(() => client.send, options.onResult),
      )
    }).pipe(Effect.orDie),
  ).pipe(Layer.provide(Engine.layerMemory), Layer.fresh)
  return make<Name, P, Commands<C>, Observations<C, T>, {}, RV, Layer.Services<typeof layer>>(
    { ...options, reads },
    send,
    layer,
    true,
  )
}
