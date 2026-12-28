import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Option, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Rules, State, Statechart, StatechartEngine as Engine } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { observationCapacity } from "../src/Diary.js"

const id = Statechart.id("one")
const Tick = Schema.TaggedStruct("Tick", {})
class Counter extends State.Atomic<Counter>()("Counter") {
  static rules = Rules.of<typeof Counter>()(this, ({ on }) => [on(Tick)])
}
const counter = Statechart.make(Counter, { accepts: [Tick] })

it.effect("awaitPresent only requires the presence selection", () =>
  Effect.gen(function* () {
    yield* counter.register()
    const client = (yield* counter.client)(id)
    yield* client.start()
    const p = counter.at(Counter)
    expect(yield* client.awaitPresent({ presence: p.presence })).toBe(yield* client.snapshot)
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("start distinguishes explicit undefined, void and omitted constructor fields", () =>
  Effect.gen(function* () {
    const empty = Statechart.make(Counter, { input: Schema.Undefined })
    const nothing = Statechart.named(Statechart.make(Counter, { input: Schema.Void }), "Nothing")
    const fields = Statechart.named(
      Statechart.make(Counter, {
        input: Schema.Struct({ n: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(5))) }),
      }),
      "Fields",
    )
    yield* empty.register()
    yield* nothing.register()
    yield* fields.register()
    expect((yield* (yield* empty.client)(id).start(undefined)).outcome).toBe("Started")
    expect((yield* (yield* nothing.client)(id).start(undefined)).outcome).toBe("Started")
    const defaults = (yield* fields.client)(id)
    expect((yield* defaults.start()).outcome).toBe("Started")
    expect((yield* defaults.start(undefined)).outcome).toBe("AlreadyStarted")
    expect((yield* defaults.start({ n: 5 })).outcome).toBe("AlreadyStarted")
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect(
  "a stalled memory reader reports a history gap without blocking ordered delivery to its peer",
  () =>
    Effect.gen(function* () {
      yield* counter.register()
      const client = (yield* counter.client)(id)
      yield* client.start()
      const pending = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const slow = yield* client.changes.pipe(
        Stream.tap((frame) =>
          frame.seq === 1
            ? Effect.andThen(Deferred.succeed(pending, undefined), Deferred.await(resume))
            : Effect.void,
        ),
        Stream.runDrain,
        Effect.result,
        Effect.forkScoped,
      )
      yield* Deferred.await(pending)
      const pull = yield* Stream.toPull(client.changes)
      expect((yield* pull).map((s) => s.seq)).toEqual([1])
      for (let i = 0; i <= observationCapacity; i++) {
        yield* client.send.Tick()
        expect((yield* pull).map((s) => s.seq)).toEqual([i + 2])
      }
      yield* client.interrupt
      yield* Deferred.succeed(resume, undefined)
      expect(yield* Fiber.join(slow)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "ChangesHistoryGap", expected: 2, observed: observationCapacity + 2 },
      })
      const engine = yield* Engine.StatechartEngine
      const replay = yield* Stream.runCollect(engine.changes(counter.name, id, { after: { seq: 1 } }))
      expect(replay.map((item) => item.cursor.seq)).toEqual(
        Array.from({ length: observationCapacity + 2 }, (_, index) => index + 2),
      )
    }).pipe(Effect.provide(Engine.layerMemoryWith({ timelineRetention: observationCapacity + 4 }))),
)

const Kids = counter.each("Kids")
class Family extends State.Atomic<Family>()("Family") {
  static rules = Rules.of<typeof Family>()(this, ({ on, spawn }) => [
    spawn(Kids, () => ["a"]),
    on(Tick, Family).reenter(),
  ])
}
const family = Statechart.make(Family, { accepts: [Tick] })

it.effect(
  "child lookup waits for the captured birth, can be interrupted and never follows a replacement",
  () =>
    Effect.gen(function* () {
      yield* counter.register()
      yield* family.register()
      const driver = yield* Engine.StatechartEngine
      let ready = false
      const attempts: string[] = []
      const parent = (yield* family.client.pipe(
        Effect.provideService(Engine.StatechartEngine, {
          ...driver,
          snapshot: (name, target) =>
            name === counter.name
              ? Effect.suspend(() => {
                  attempts.push(target)
                  return ready
                    ? driver.snapshot(name, target)
                    : Effect.fail(new Engine.InstanceNotStarted({ chartName: name, instanceId: target }))
                })
              : driver.snapshot(name, target),
        }),
      ))(id)
      yield* parent.start()
      const initial = yield* parent.snapshot
      const child = Identity.child(initial.children[0]!)
      const lookup = parent.child(Kids, "a", initial)
      const waiting = yield* Effect.forkScoped(lookup, { startImmediately: true })
      expect(attempts).toEqual([child])
      ready = true
      yield* TestClock.adjust(10)
      expect((yield* Fiber.join(waiting)).id).toBe(child)
      ready = false
      const stopped = yield* Effect.forkScoped(lookup, { startImmediately: true })
      yield* Fiber.interrupt(stopped)
      const timed = yield* Effect.forkScoped(Effect.flip(lookup), { startImmediately: true })
      yield* TestClock.adjust("10 seconds")
      expect(yield* Fiber.join(timed)).toMatchObject({ _tag: "InstanceNotStarted", instanceId: child })
      const pending = yield* Effect.forkScoped(parent.childOption(Kids, "a"), { startImmediately: true })
      yield* parent.send.Tick()
      ready = true
      yield* TestClock.adjust(10)
      expect(yield* Fiber.join(pending)).toEqual(Option.none())
      ready = false
      expect(yield* Effect.flip(lookup)).toBeInstanceOf(Engine.ChildClientTargetMustExist)
      expect(new Set(attempts)).toEqual(new Set([child]))
    }).pipe(Effect.provide(Engine.layerMemory)),
)
