import { expect, it } from "@effect/vitest"
import { Cause, Effect, Option, Schema } from "effect"
import {
  Activity,
  check,
  Namespace,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  View,
} from "@radiantops/motive"
import { compile, Kernel } from "@radiantops/motive/driver"
import { group } from "../fixtures/PlannerExecutor.js"
import { TicketChart } from "../fixtures/Ticket.js"

const Flip = Schema.TaggedStruct("Flip", {})
const rules = Rules.of<typeof Lamp>()
class Lamp extends State.Atomic<Lamp>()("Lamp", {
  on: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [on(Flip).update(Lamp, ({ target }) => ({ on: !target.on }))])
}
const plain = Statechart.make(Lamp, { accepts: [Flip] })
const first = Statechart.named(plain, "FirstLamp")
const second = plain.pipe(Statechart.named("SecondLamp"))
it.effect(
  "rebinding keeps the exact client language, shares the declared root and isolates instances",
  () =>
    Effect.gen(function* () {
      expect(Object.is(Statechart.named(plain, plain.name), plain)).toBe(true)
      expect(first.root).toBe(second.root)
      expect(compile(first).manifest.states[0]!.id).not.toEqual(compile(second).manifest.states[0]!.id)
      yield* first.register()
      yield* second.register()
      const id = Statechart.id("same")
      const one = (yield* first.client)(id),
        two = (yield* second.client)(id)
      yield* one.start()
      yield* two.start()
      const flipped = yield* one.send.Flip()
      expect(flipped).toMatchObject({ position: { chart: "FirstLamp", instance: "same", seq: 2 } })
      expect(Option.getOrThrow(yield* one.read(first.select())).on).toBe(true)
      expect(Option.getOrThrow(yield* two.read(second.select())).on).toBe(false)
      expect(Option.isNone(Statechart.clientForChart(second, one))).toBe(true)
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it("refuses malformed identities and partial group renames", () => {
  for (const name of ["", "\0bad", "\ufeffbad", "é".repeat(70), "\ud800"]) {
    expect(() => {
      Statechart.named(plain, name)
    }).toThrow("InvalidStatechartIdentity")
  }
  expect(() => {
    Statechart.named(group.Planner, "NewPlanner")
  }).toThrow("NamedRecursiveChartRequiresGroupRebinding")
  expect(() => {
    Statechart.named({ ...plain }, "Copied")
  }).toThrow("InvalidRegistrable")
  expect(Object.is(Statechart.named(group.Planner, "Planner"), group.Planner)).toBe(true)
})

it("admits the full result codec including a directly escalated modeled error", () => {
  const Task = Activity.make("Work", { error: Schema.String, success: Schema.Never })
  const promised = Statechart.contract({ name: "Root", output: Schema.Never, error: Schema.String })
  const rules = Rules.of<typeof Root>()
  class Root extends State.Atomic<Root>()("Root") {
    static rules = rules(this, ({ invoke, on }) => [invoke(Task), on(Task.Error).escalate()])
  }
  const chart = promised.make(Root)
  expect(chart.error.ast._tag).toBe("Never")
  expect(chart.boundaryError.ast._tag).toBe("String")
  const encoded = Schema.encodeSync(chart.result)({ _tag: "Escalated", cause: Cause.fail("blocked") })
  expect(Schema.decodeSync(chart.result)(encoded)).toEqual({
    _tag: "Escalated",
    cause: Cause.fail("blocked"),
  })
  expect(Schema.decodeSync(TicketChart.output)({ assignee: "Sam", summary: "done" })).toEqual({
    assignee: "Sam",
    summary: "done",
  })
  const p = check(chart)
  expect(Kernel.boot(p).snapshot._tag).toBe("Running")
})
it("checks actual result refinements and allows the contract to close after a failed closure", () => {
  const expected = Statechart.contract({
    name: "Final",
    input: Schema.Void,
    output: Schema.Int,
    error: Schema.Never,
  })
  class Floating extends State.Done<Floating>()("Final", Schema.Finite) {}
  class Integral extends State.Done<Integral>()("Final", Schema.Int) {}
  expect(() => {
    expected.make(Floating, { init: () => [new Floating({ value: 2 })] })
  }).toThrow("ContractOutputMustMatchClosure")
  expect(expected.make(Integral, { init: () => [new Integral({ value: 2 })] }).name).toBe("Final")
  expect(() => {
    expected.make(Integral, { init: () => [new Integral({ value: 2 })] })
  }).toThrow("ContractMayCloseOnce")
  const errors = Statechart.contract({
    name: "Broken",
    input: Schema.Void,
    output: Schema.Never,
    error: Schema.NonEmptyString,
  })
  class Broken extends State.Error<Broken>()("Broken", Schema.String) {}
  expect(() => {
    errors.make(Broken, { init: () => [new Broken({ error: "oops" })] })
  }).toThrow("ContractErrorMustMatchClosure")
})
it("compares exact Resource identities even when tags and types match", () => {
  const before = Resource.make("Docs", { key: Schema.String, resource: Schema.String })
  const after = Resource.make("Docs", { key: Schema.String, resource: Schema.String })
  const expected = Statechart.contract({
    name: "Worker",
    resources: [before.Input],
    output: Schema.Never,
    error: Schema.Never,
  })
  const use = Activity.make("Use", { input: Schema.Struct({ doc: after.Input }), success: Schema.Void })
  const rules = Rules.of<typeof Worker>()
  class Worker extends State.Atomic<Worker>()("Worker") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(use, () => ({ doc: after.acquire("x") })),
      on(use.Done),
      on(use.Error),
    ])
  }
  expect(() => {
    expected.make(Worker)
  }).toThrow("ContractResourcesMustMatchClosure")
})
it.effect(
  "flattens nested public contract terms at closure and limits a view to its addressed language",
  () =>
    Effect.gen(function* () {
      const App = Namespace.make(["App", "Panel"], [Flip])
      const expected = Statechart.contract({
        name: "Panel",
        accepts: [App, [Schema.Never]],
        emits: Schema.Never,
        output: Schema.Never,
        error: Schema.Never,
      })
      const rules = Rules.of<typeof Panel>()
      class Panel extends State.Atomic<Panel>()("Panel") {
        static rules = rules(this, ({ on }) => [on(App)])
      }
      const chart = expected.make(Panel)
      yield* chart.register()
      const surface = View.make(chart).withSend(App)
      const handle = yield* View.client(surface, "v")
      const reply = yield* handle.send.App.Panel.Flip()
      expect(reply).toEqual({ _tag: "Handled", position: { chart: "Panel", instance: "v", seq: 2 } })
      expect(() => {
        surface.withSend([App, App.Flip])
      }).toThrow("DuplicateEvent")
    }).pipe(Effect.provide(Engine.layerMemory)),
)

import {
  worker as escaping,
  parent as supervising,
  nested as replacing,
  batch as reporting,
} from "../fixtures/Failures.js"
import { DecodeRevision, EncodeRevision } from "../fixtures/Send.js"
it.effect(
  "escalating across tag, fallback, member and nested state branches preserves both service directions",
  () =>
    Effect.gen(function* () {
      const failure = { _tag: "Changed" as const, revision: 7 }
      const result = { _tag: "Escalated" as const, cause: Cause.fail(failure) }
      for (const chart of [escaping, supervising, replacing, reporting] as const) {
        expect(yield* Schema.encodeEffect(chart.boundaryError)(failure)).toEqual({
          _tag: "Changed",
          revision: "v7",
        })
        const encoded = yield* Schema.encodeEffect(chart.result)(result)
        expect(yield* Schema.decodeEffect(chart.result)(encoded)).toEqual(result)
      }
    }).pipe(
      Effect.provideService(DecodeRevision, (s) => Number(s.slice(1))),
      Effect.provideService(EncodeRevision, (n) => "v" + n),
    ),
)
