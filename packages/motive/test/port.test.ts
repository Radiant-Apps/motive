import { owner as portOwner } from "../src/Port.js"
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Schema } from "effect"
import { expectTypeOf } from "vitest"
import { Activity, Port, Rules, State, Statechart, StatechartEngine as Engine } from "@radiantops/motive"

const Gateway = Port.make("Gateway", {
  authorize: Port.activity({ success: Schema.Never }),
  audit: Port.emit({ receipt: Schema.String }),
})
const Only = Gateway.authorize.as("Only")
const Pack = Gateway.authorize.batch("Pack")
const Open = Gateway.authorize.each("Open")
const rules = Rules.of<typeof Requests>()
class Requests extends State.Atomic<Requests>()("Requests") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Only),
    invoke(Pack, () => ["a", "b"]),
    invoke(Open, () => ["c"]),
    on(Pack.Done),
  ])
}
const requests = Statechart.make(Requests)
class App extends Context.Service<App, string>()("Test/App") {}

it.effect("one Port binding per activation shares its facts with aliases and family members", () =>
  Effect.gen(function* () {
    const open = new Set<string>(),
      receipts: string[] = [],
      released: string[] = []
    const all = yield* Deferred.make<void>()
    const first = yield* Deferred.make<void>()
    const both = yield* Deferred.make<void>()
    const build = Effect.gen(function* () {
      const who = yield* Statechart.CurrentInstance
      const prefix = yield* App
      const id = who.instanceId
      if (open.has(id)) throw Error("duplicate activation")
      open.add(id)
      let calls = 0
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          open.delete(id)
          released.push(id)
          yield* Deferred.succeed(released.length === 1 ? first : both, undefined)
        }),
      )
      return Gateway.of({
        authorize: ({ address, emit }) =>
          Effect.gen(function* () {
            expect(++calls).toBeLessThanOrEqual(4)
            yield* emit(Gateway.audit, {
              receipt: [prefix, id, address.occurrence, address.key ?? ""].join("/"),
            })
            return yield* Effect.never
          }),
        audit: ({ event }) =>
          Effect.gen(function* () {
            receipts.push(event.receipt)
            if (receipts.length === 8) yield* Deferred.succeed(all, undefined)
          }),
      })
    })
    const configured = Gateway.toLayer(build)
    expectTypeOf<import("effect/Layer").Services<typeof configured>>().toEqualTypeOf<App>()
    yield* requests.register().pipe(Effect.provide(configured), Effect.provideService(App, "run"))
    const bind = yield* requests.client
    const one = bind(Statechart.id("1")),
      two = bind(Statechart.id("2"))
    yield* one.start()
    yield* two.start()
    yield* Deferred.await(all)
    expect([...open]).toEqual(["1", "2"])
    expect(receipts.sort()).toEqual(
      ["1", "2"].flatMap((id) => ["Only/", "Open/c", "Pack/a", "Pack/b"].map((k) => "run/" + id + "/" + k)),
    )
    yield* one.interrupt
    yield* Deferred.await(first)
    expect([...open]).toEqual(["2"])
    yield* two.interrupt
    yield* Deferred.await(both)
    expect(released).toEqual(["1", "2"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it("spreading an Activity cannot forge an occurrence or a Port member", () => {
  expect(Activity.isActivity(Gateway.authorize)).toBe(true)
  expect(Activity.isActivity(Open)).toBe(true)
  const copy = { ...Only }
  expect(Activity.isActivity(copy)).toBe(false)
  expect(portOwner(copy)).toBeUndefined()
  const make = Rules.of<typeof Copied>()
  class Copied extends State.Atomic<Copied>()("Copied") {
    static rules = make(this, ({ invoke }) => [invoke(copy)])
  }
  expect(() => Statechart.make(Copied).resourceRequirements).toThrow(/InvalidOccurrence/)
})

const Report = Port.make("Report", { counted: Port.emit({ n: Schema.Int }) })
const emit = Rules.of<typeof Counter>()
class Counter extends State.Atomic<Counter>()("Counter") {
  static rules = emit(this, ({ entry }) => [entry().emit(Report.counted, () => ({ n: 1 }))])
}
const counter = Statechart.make(Counter)
it.effect("a Port with only an emitted fact still owns its own handler", () =>
  Effect.gen(function* () {
    const ack = yield* Deferred.make<number>()
    const handlers = Report.toLayer(
      Report.of({ counted: ({ event }) => Effect.asVoid(Deferred.succeed(ack, event.n)) }),
    )
    yield* counter.register().pipe(Effect.provide(handlers))
    yield* (yield* counter.client)(Statechart.id("counter")).start()
    expect(yield* Deferred.await(ack)).toBe(1)
  }).pipe(Effect.provide(Engine.layerMemory)),
)
