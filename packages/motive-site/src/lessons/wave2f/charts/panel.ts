import { Query, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import type * as ChartAdapter from "@radiantops/motive-ui-effect"
import type * as Testing from "@radiantops/motive-ui-effect/testing"
import { Cause, Effect, Layer, Option, Schema } from "effect"
import type * as Reactivity from "effect/reactivity"

const Assign = Schema.TaggedStruct("Assign", {})
const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Vacant, Assigned])
}
class Vacant extends State.Atomic<Vacant>()("Vacant") {
  static rules = rules(this, ({ on }) => [on(Assign, Assigned)])
}
class Assigned extends State.Atomic<Assigned>()("Assigned") {}
export const chart = Statechart.make(Desk, { accepts: [Assign] })
const owner = chart.at(Assigned).select(Query.of<string>("Sam"))
const cases = {
  initial: () => "Loading",
  failure: () => "Unavailable",
  absent: () => "Assign",
  present: (name: string) => name,
}
// Both components read the same selection but own different lifetimes.
export function connect(
  { ChartUI, fromClient }: typeof ChartAdapter,
  { AsyncResult, AtomRegistry }: typeof Reactivity,
  { expectSend, layer, play, scene }: typeof Testing,
) {
  function render(status: "initial" | "failure" | "absent" | "present") {
    const success = AsyncResult.success(Option.some("Sam"))
    const result =
      status === "failure"
        ? AsyncResult.failure(Cause.fail("Denied"), {
            previousSuccess: Option.some(success),
          })
        : status === "initial"
          ? AsyncResult.initial()
          : status === "absent"
            ? AsyncResult.success(Option.none<string>())
            : success
    return ChartUI.render(result, cases)
  }

  const panels = Effect.gen(function* () {
    const id = Statechart.id("ui")
    const client = (yield* chart.client)(id)
    yield* client.start()
    const desk = fromClient(client)
    const Borrowed = ChartUI.view({
      name: "Borrowed",
      chart: desk,
      reads: { owner: desk.observe(owner) },
      view: (h, send) => {
        const label = ChartUI.render(h.reads.owner, cases)
        return h.button.on("click", send.Assign()).children(label)
      },
    })
    const stopped: string[] = []
    const watch = Layer.effectDiscard(
      Effect.gen(function* () {
        const engine = yield* StatechartEngine.StatechartEngine
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            const last = yield* engine.snapshot(chart.name, id).pipe(Effect.orDie)
            stopped.push(last._tag)
          }),
        )
      }),
    )
    const registration = chart.toLayer()
    const Private = ChartUI.mounted({
      name: "Private",
      chart,
      layer: Layer.merge(registration, watch),
      reads: { owner },
      view: (h, send) => {
        const label = ChartUI.render(h.reads.owner, cases)
        return h.button.on("click", send.Assign()).children(label)
      },
    })
    return { client, Private, Borrowed, stopped, desk }
  })
  const live = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

  type PanelLayer = Layer.Layer<never, Error, Reactivity.AtomRegistry.AtomRegistry>
  const unmount = Effect.gen(function* () {
    const { client, Private, Borrowed, stopped, desk } = yield* panels
    const initial = yield* client.snapshot
    const local: PanelLayer = Private.layer!({}, [])
    const shared: PanelLayer = Borrowed.layer!({}, [])
    yield* Effect.scoped(Layer.build(local))
    yield* Effect.scoped(Effect.provide(desk.send.Assign(), shared))
    return {
      initial,
      stopped,
      frame: yield* client.snapshot,
      deferred: !Private.layerOnServer,
      restore: Borrowed.definition.restore,
    }
  }).pipe(Effect.provide(Layer.merge(live, AtomRegistry.layer)))

  const compare = Effect.gen(function* () {
    const { client, Private, Borrowed, stopped } = yield* panels
    const initial = yield* client.snapshot
    const preview = yield* scene(Private, {}, initial)
    expectSend(preview.click("Assign"), Assign.make({})).expectNone()
    const mounted = yield* Effect.scoped(
      Effect.gen(function* () {
        const local = yield* play(Private, {})
        yield* local.click("Assign")
        return local.root.text()
      }),
    )
    const untouched = yield* client.snapshot
    const model = yield* Effect.scoped(
      Effect.gen(function* () {
        const shared = yield* play(Borrowed, {})
        yield* shared.click("Assign")
        return shared.root.model()
      }),
    )
    return {
      initial,
      mounted,
      stopped,
      untouched,
      model,
      restore: Borrowed.definition.restore,
      frame: yield* client.snapshot,
    }
  }).pipe(Effect.provide(live.pipe(Layer.provideMerge(layer))), Effect.scoped)

  return { chart, render, unmount, compare }
}
