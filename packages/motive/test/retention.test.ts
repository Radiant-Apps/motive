import { expect, it } from "@effect/vitest"
import { Clock, DateTime, Duration, Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  ModelCheck,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Simulator,
  Timer,
} from "@radiantops/motive"
import { ok, waitFor } from "./contract.js"

const TimerExpiry = Timer.relative("Ttl", { input: Schema.String }).each("Expiries")
const Key = Resource.make("Cache", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(TimerExpiry),
  Resource.eraseOnAcknowledged(Schema.String),
)
const Load = Activity.make("Load", { success: Schema.Struct({ key: Key.Output }) })
const Read = Activity.make("Read", { input: Schema.Struct({ value: Key.Input }), success: Schema.String })
const Open = Schema.TaggedStruct("Open", {})
const Close = Schema.TaggedStruct("Close", {})
const Erase = Schema.TaggedStruct("Erase", {})
const Get = Schema.TaggedStruct("Get", {})
const Again = Schema.TaggedStruct("PublishAgain", {})
const rules = Rules.of<typeof Cache>()
class Cache extends State.Compound<Cache>()("Document") {
  static states = States.make(() => [Present, Hidden])
}
class Present extends State.Compound<Present>()("Present", { reason: Schema.optionalKey(Schema.String) }) {
  static states = States.make(() => [Loading, Ready, Reading])
  static rules = rules(this, ({ provide, on }) => [
    provide(Key),
    on(Close, Hidden),
    on(Erase).acknowledge(Key, () => ({ key: "page", evidence: "proof" })),
  ])
}
class Loading extends State.Atomic<Loading>()("Loading") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Load),
    on(Load.Done, Ready),
    on(Load.Error, Ready),
  ])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Get, Reading), on(Again, Loading)])
}
class Reading extends State.Atomic<Reading>()("Reading") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Read, () => ({ value: Key.acquire("page") })),
    on(Read.Done, Ready),
    on(Read.Error, Ready).update(Present, ({ event }) => ({ reason: event.error.reason })),
  ])
}
class Hidden extends State.Atomic<Hidden>()("Hidden") {
  static rules = rules(this, ({ on }) => [on(Open, Present)])
}
const cache = Statechart.make(Cache, { accepts: [Open, Close, Erase, Get, Again] })
const options = { timers: { Ttl: 100 } }
const page = { key: "page" }
it("a virtual publication retains its first deadline through re-publication, exit and re-entry", () => {
  const start = Effect.runSync(Simulator.make(cache, options))
  const cached = ok(start.resolve(Load, page))
  const later = ok(cached.advance(40))
  const again = ok(ok(later.send(Again.make({}))).resolve(Load, page))
  const left = ok(again.send(Close.make({})))
  const back = ok(ok(left.send(Open.make({}))).resolve(Load, page))
  const provider = Object.values(back.snapshot.facets.providers)[0]!
  expect(Object.values(provider.retention)).toMatchObject([{ deadline: 100, detached: true }])
  const due = ok(back.advance(60))
  expect(due.trace.at(-1)!.step?.plan).toContainEqual(
    expect.objectContaining({
      _tag: "Settle",
      operation: expect.objectContaining({ _tag: "Expire", key: "page" }),
    }),
  )
  const expired = ok(due.send(Get.make({})))
  expect(expired.snapshot.states[1]).toMatchObject({ reason: "Expired" })
  const live = ok(back.send(Get.make({})))
  expect(live.snapshot.activities).toHaveLength(1)
  const end = ok(ok(live.advance(100)).resolve(Read, "held"))
  expect(end.snapshot.configuration).toContain("Present.Ready")
  const branch = Effect.runSync(
    Simulator.fromSnapshot(cache, back.snapshot, { ...options, startAt: DateTime.makeUnsafe(40) }),
  )
  expect(ok(branch.advance(60)).trace.at(-1)?.outcome).toBe("Noop")
  expect(ok(branch.advance(100)).trace.at(-1)?.outcome).toBe("Step")
})
it("an acknowledged generation has no remaining expiry and a detached timer survives interruption", () => {
  const cached = ok(Effect.runSync(Simulator.make(cache, options)).resolve(Load, page))
  const demand = ok(cached.send(Erase.make({})))
  expect(demand.trace.at(-1)!.step?.plan).toMatchObject([
    { operation: { _tag: "Acknowledge", key: "page", evidence: "proof" } },
  ])
  expect(ok(demand.advance(200)).trace.at(-1)?.outcome).toBe("Noop")
  const expired = ok(ok(cached.interrupt()).advance(110))
  expect(expired.snapshot._tag).toBe("Interrupted")
  expect(expired.trace.at(-1)?.step?.plan).toMatchObject([{ operation: { _tag: "Expire", key: "page" } }])
  expect(ok(expired.advance(200)).trace.at(-1)?.outcome).toBe("Noop")
})
it("numbers every settlement of a provider in the order it was decided", () => {
  let run = ok(Effect.runSync(Simulator.make(cache, options)).resolve(Load, page))
  const visits: string[] = []
  for (const _ of [1, 2]) {
    run = ok(run.send(Erase.make({})))
    // An idle, closed ledger keeps its count until the provider opens again.
    run = ok(run.send(Close.make({})))
    const reopened = ok(run.send(Open.make({})))
    const again = ok(reopened.resolve(Load, page))
    run = again
    visits.push(ModelCheck.canonicalStateKey(run.snapshot, DateTime.toEpochMillis(run.now)))
  }
  run = ok(run.advance(100))
  const settled = run.trace.flatMap((t) => t.step?.plan ?? []).filter((i) => i._tag === "Settle")
  expect(settled.map(({ operation }) => [operation._tag, operation.order])).toEqual([
    ["Publish", 1],
    ["Acknowledge", 2],
    ["Publish", 3],
    ["Acknowledge", 4],
    ["Publish", 5],
    ["Expire", 6],
  ])
  // Only the count differs, so a model check does not explore the loop again.
  expect(visits[1]).toBe(visits[0])
})
it.effect("the memory engine honors TestClock expiry after owner exit, and the first settlement wins", () =>
  Effect.gen(function* () {
    const e = yield* Engine.StatechartEngine
    const settlements: string[] = []
    const r = Key.toLayer(
      Key.of({
        prepare: () => Effect.succeed("page"),
        abandon: () => Effect.void,
        acquire: () => Effect.die("expired key"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        settle: ({ _tag }) =>
          Effect.sync(() => {
            settlements.push(_tag)
          }),
      }),
    )
    yield* cache
      .register({
        activities: {
          Load: () => Effect.succeed({ key: "text" }),
          Read: ({ input }) => Effect.succeed(input.value),
        },
        timers: { Ttl: ({ input }) => (input === "page" ? 100 : 1) },
      })
      .pipe(Effect.provide(r))
    const c = (yield* cache.client)(Statechart.id("cache"))
    yield* c.start()
    yield* waitFor(e, c.chartName, c.id, (s) => s.configuration.includes("Present.Ready"))
    yield* TestClock.adjust(50)
    yield* c.send.Close()
    yield* TestClock.adjust(49)
    expect(settlements).toEqual(["Publish"])
    yield* TestClock.adjust(1)
    expect(settlements).toEqual(["Publish", "Expire"])
    yield* c.send.Open()
    yield* waitFor(e, c.chartName, c.id, (s) => s.configuration.includes("Present.Ready"))
    yield* c.send.Erase()
    yield* c.send.Get()
    yield* TestClock.adjust(200)
    expect((yield* c.snapshot).states[1]).toMatchObject({ reason: "Expired" })
    expect(settlements).toEqual(["Publish", "Expire", "Publish", "Acknowledge"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

/** A host timer can fire a little early, so every sleep here ends a millisecond too soon. */
const early = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock
    const hasty: Clock.Clock = Object.create(clock, {
      sleep: {
        value: (duration: Duration.Duration) => {
          const millis = Duration.toMillis(duration)
          return clock.sleep(Duration.millis(millis > 1 ? millis - 1 : millis))
        },
      },
    })
    return yield* Effect.provideService(body, Clock.Clock, hasty)
  })
it.effect("an expiry is not lost when its sleep ends early", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const settlements: string[] = []
    yield* cache
      .register({
        activities: {
          Load: () => Effect.succeed({ key: "text" }),
          Read: ({ input }) => Effect.succeed(input.value),
        },
        timers: { Ttl: () => 100 },
      })
      .pipe(
        Effect.provide(
          Key.toLayer(
            Key.of({
              prepare: () => Effect.succeed("page"),
              abandon: () => Effect.void,
              acquire: () => Effect.die("unused"),
              release: () => Effect.void,
              releaseGrant: () => Effect.void,
              settle: ({ _tag }) => Effect.sync(() => void settlements.push(_tag)),
            }),
          ),
        ),
      )
    const c = (yield* cache.client)(Statechart.id("early"))
    yield* c.start()
    yield* waitFor(engine, c.chartName, c.id, (s) => s.configuration.includes("Present.Ready"))
    yield* TestClock.adjust(99)
    expect(settlements).toEqual(["Publish"])
    yield* TestClock.adjust(1)
    expect(settlements).toEqual(["Publish", "Expire"])
  }).pipe(Effect.provide(Engine.layerMemory), early),
)
it.effect("a timer does not fire before its deadline when its sleep ends early", () =>
  Effect.gen(function* () {
    const Remind = Timer.relative("Remind")
    const rules = Rules.of<typeof Waiting>()
    class Waiting extends State.Atomic<Waiting>()("Waiting", { fired: Schema.optionalKey(Schema.Int) }) {
      static rules = rules(this, ({ arm, on }) => [
        arm(Remind),
        on(Remind.Done).update(Waiting, ({ meta }) => ({ fired: meta.receivedAt })),
      ])
    }
    const chart = Statechart.make(Waiting)
    yield* chart.register({ timers: { Remind: () => 100 } })
    const c = (yield* chart.client)(Statechart.id("timer"))
    yield* c.start()
    yield* TestClock.adjust(500)
    expect((yield* c.snapshot).states).toMatchObject([{ fired: 100 }])
  }).pipe(Effect.provide(Engine.layerMemory), early),
)

const sleeps = TestClock.testClockWith((clock) =>
  Effect.sync(() => clock.stateUnsafe().sleeps.map(([at]) => at)),
)
it.effect("terminal expiry retains a scoped provider and early acknowledgement cancels its sleeper", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const seen: string[] = []
    const hooks = Key.toLayer(
      Effect.gen(function* () {
        const { instanceId } = yield* Statechart.CurrentInstance
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            seen.push(instanceId + "/closed")
          }),
        )
        return Key.of({
          prepare: () => Effect.succeed("page"),
          abandon: () => Effect.void,
          acquire: () => Effect.die("unused"),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
          settle: ({ _tag }) =>
            Effect.sync(() => {
              seen.push(instanceId + "/" + _tag)
            }),
        })
      }),
    )
    yield* cache
      .register({
        activities: {
          Load: () => Effect.succeed({ key: "text" }),
          Read: ({ input }) => Effect.succeed(input.value),
        },
        timers: { Ttl: () => 500 },
      })
      .pipe(Effect.provide(hooks))
    for (const id of ["early", "late"]) {
      const c = (yield* cache.client)(Statechart.id(id))
      yield* c.start()
      yield* waitFor(engine, c.chartName, c.id, (s) => s.configuration.includes("Present.Ready"))
      yield* TestClock.adjust(0)
      expect(yield* sleeps).toEqual([500])
      if (id === "early") yield* c.send.Erase()
      yield* c.interrupt
      yield* TestClock.adjust(0)
      if (id === "early") expect(yield* sleeps).toEqual([])
    }
    expect(seen).toEqual(["early/Publish", "early/Acknowledge", "early/closed", "late/Publish"])
    yield* TestClock.adjust(500)
    expect(seen.slice(-2)).toEqual(["late/Expire", "late/closed"])
    expect(yield* sleeps).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("consuming a retained key also releases its scheduled sleeper immediately", () =>
  Effect.gen(function* () {
    const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
      Resource.expires(TimerExpiry),
      Resource.consumeOnSuccess,
    )
    const Write = Activity.make("Write", { success: Schema.Struct({ key: File.Output }) })
    const Download = Activity.make("Download", {
      input: Schema.Struct({ file: File.Input }),
      success: Schema.Void,
    })
    const tree = Rules.of<typeof Files>()
    class Files extends State.Compound<Files>()("Files") {
      static states = States.make(() => [Writing, Available, Downloading, Done])
      static rules = tree(this, ({ provide }) => [provide(File)])
    }
    class Writing extends State.Atomic<Writing>()("Writing") {
      static rules = tree(this, ({ invoke, on }) => [
        invoke(Write),
        on(Write.Done, Available),
        on(Write.Error),
      ])
    }
    class Available extends State.Atomic<Available>()("Available") {
      static rules = tree(this, ({ on }) => [on(Get, Downloading)])
    }
    class Downloading extends State.Atomic<Downloading>()("Downloading") {
      static rules = tree(this, ({ invoke, on }) => [
        invoke(Download, () => ({ file: File.acquire("file") })),
        on(Download.Done, Done),
        on(Download.Error),
      ])
    }
    class Done extends State.Done<Done>()("Done") {}
    const chart = Statechart.make(Files, { accepts: [Get] })
    const settlements: string[] = []
    const hooks = File.toLayer(
      File.of({
        acquire: () => Effect.succeed("value"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        prepare: () => Effect.succeed("file"),
        abandon: () => Effect.void,
        settle: ({ _tag }) =>
          Effect.sync(() => {
            settlements.push(_tag)
          }),
      }),
    )
    yield* chart
      .register({
        activities: { Write: () => Effect.succeed({ key: "value" }), Download: () => Effect.void },
        timers: { Ttl: () => 999 },
      })
      .pipe(Effect.provide(hooks))
    const c = (yield* chart.client)(Statechart.id("consume"))
    yield* c.start()
    yield* waitFor(yield* Engine.StatechartEngine, c.chartName, c.id, (s) =>
      s.configuration.includes("Available"),
    )
    yield* TestClock.adjust(0)
    expect(yield* sleeps).toEqual([999])
    yield* c.send.Get()
    yield* c.awaitTerminal
    yield* TestClock.adjust(0)
    expect(settlements).toEqual(["Publish", "Consume"])
    expect(yield* sleeps).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemory)),
)
