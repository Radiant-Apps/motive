import { describe, expect, it } from "@effect/vitest"
import { Effect, Option, Queue, Result, Schema } from "effect"
import { expectTypeOf } from "vitest"
import {
  Activity,
  Child,
  Component,
  Guard,
  Query,
  Resource,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
  type Snapshot,
  check,
  issues,
} from "@radiantops/motive"

const Tick = Schema.TaggedStruct("Tick", {})
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const tick = Rules.of<typeof Clock>()
class Clock extends State.Atomic<Clock>()("Clock", { ticks: zero }) {
  static rules = tick(this, ({ on }) => [
    on(Tick).update(Clock, ({ state }) => ({ ticks: state.ticks + 1 })),
  ])
}
const clock = Statechart.make(Clock, { accepts: [Tick] })
const Alarm = Timer.relative("Alarm")
const Fetch = Activity.make("Fetch", { success: Schema.Int })
const Quota = Resource.make("Quota", { key: Schema.String, resource: Schema.Int })
const Review = Component.make(() => {
  const decide = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Waiting])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting", { result: zero }) {
    static rules = decide(this, ({ provide, arm, spawn, invoke, on }) => [
      provide(Quota, { capacity: 1 }),
      arm(Alarm),
      spawn(clock),
      invoke(Fetch),
      on(Alarm.Done).update(Waiting, () => ({ result: -1 })),
      on(Fetch.Done).update(Waiting, ({ event }) => ({ result: event.value })),
    ])
  }
  return Review
})
class Legal extends Review.as<Legal>()("Legal") {}
class Editorial extends Review.as<Editorial>()("Editorial") {}
class Reviews extends State.Parallel<Reviews>()("Reviews") {
  static states = States.make(() => [Legal, Editorial])
}
const reviews = Statechart.make(Reviews)
const ok = Result.getOrThrow

it("resolves the selected placement and leaves the other timer and Activity armed", () => {
  const program = check(reviews)
  const open = Effect.runSync(Simulator.make(reviews, { timers: { Alarm: 100 } }))
  expect(Result.isFailure(open.fireTimer(Alarm))).toBe(true)
  expect(Result.isFailure(open.resolve(Fetch, 9))).toBe(true)
  expect(Object.isFrozen(Legal.Waiting.timers)).toBe(true)
  expect(results(open.snapshot)).toEqual([0, 0])
  const first = ok(open.fireTimer(Legal.Waiting.timers.Alarm))
  expect(results(first.snapshot)).toEqual([-1, 0])
  const next = ok(first.resolve(Editorial.Waiting.activities.Fetch, 9))
  expect(results(next.snapshot)).toEqual([-1, 9])
  expect(program.locate(Legal.Waiting.activities.Fetch)).not.toBe(
    program.locate(Editorial.Waiting.activities.Fetch),
  )
  expect(next.snapshot.timers).toMatchObject([{ mount: program.locate(Editorial.Waiting.timers.Alarm) }])
  expect(next.snapshot.activities).toMatchObject([
    { mount: program.locate(Legal.Waiting.activities.Fetch) },
  ])
})
it("keeps each family read attached to its placed owner", () => {
  const jobs = Fetch.each("Jobs")
  const roster = Query.each(jobs)
  const Panel = Component.make(() => {
    class Panel extends State.Compound<Panel>()("Panel") {
      static states = States.make(() => [Open, Closed])
    }
    class Open extends State.Atomic<Open>()("Open") {
      static rules = Rules.of<typeof Panel>()(this, ({ invoke, on }) => [
        invoke(jobs, () => ["active"]),
        on(Tick).when(Query.map(roster, (rows) => "active" in rows)),
      ])
    }
    class Closed extends State.Atomic<Closed>()("Closed") {}
    return Panel
  })
  class Left extends Panel.as<Left>()("Left") {}
  class Right extends Panel.as<Right>()("Right") {}
  class Panels extends State.Parallel<Panels>()("Panels") {
    static states = States.make(() => [Left, Right])
  }
  const chart = Statechart.make(Panels, { accepts: [Tick] })
  const open = Effect.runSync(Simulator.make(chart))
  const frame = open.snapshot
  const exact = chart.at(Left.Open).select(Query.each(Left.Open.activities.Jobs))
  const local = chart.at(Left.Open).select(roster)
  const sibling = chart.at(Right.Open).select(
    Query.gen(function* () {
      return yield* Right.Open.activities.Jobs
    }),
  )
  const ref = (s: typeof exact | typeof sibling) => Option.getOrThrow(s.evaluate(frame)).active!.ref
  expect(ref(exact)).toBe(ref(local))
  expect(ref(sibling)).not.toBe(ref(exact))
  expect(ok(open.send(Tick.make({}))).snapshot.seq).toBe(2)
  expect(chart.select(Query.optionEach(Left.Open.activities.Jobs))).toBeDefined()

  const Pair = Component.make(() => Panels)
  class Nested extends Pair.as<Nested>()("Nested") {}
  const nested = Statechart.make(Nested)
  expect(Nested.Left.Open[Component.PlacementTypeId].prefix).toBe("Nested/Left")
  const read = nested.at(Nested.Left.Open).select(Query.each(Nested.Left.Open.activities.Jobs))
  const nestedFrame = Effect.runSync(Simulator.make(nested)).snapshot
  expect(Option.getOrThrow(read.evaluate(nestedFrame))).toHaveProperty("active")
  function invalid() {
    // @ts-expect-error The owner can be Closed in this perspective.
    chart.at(Left).select(Query.each(Left.Open.activities.Jobs))
    // @ts-expect-error The two panels can open independently.
    chart.at(Left.Open).select(Query.each(Right.Open.activities.Jobs))
    // @ts-expect-error The nested placement retains the same distinction.
    nested.at(Nested.Right.Open).select(Query.each(Nested.Left.Open.activities.Jobs))
    // @ts-expect-error At the root the unqualified family is ambiguous even when optional.
    chart.select(Query.optionEach(jobs))
  }
  expect(invalid).toBeDefined()
})
it("a placement name cannot prove an identically named child active", () => {
  const jobs = Fetch.each("Jobs")
  const running = Query.map(Query.each(jobs), (rows) => "active" in rows)
  const Worker = Component.make(() => {
    class Worker extends State.Compound<Worker>()("Worker") {
      static states = States.make(() => [Idle, Active])
      static rules = Rules.of<typeof Worker>()(this, ({ on }) => [on(Tick).when(running)])
    }
    class Idle extends State.Atomic<Idle>()("Idle") {}
    class Active extends State.Atomic<Active>()("Active") {
      static rules = Rules.of<typeof Worker>()(this, ({ invoke }) => [invoke(jobs, () => ["active"])])
    }
    return Worker
  })
  class Active extends Worker.as<Active>()("Active") {}
  expect(() => {
    // @ts-expect-error The placement root can still be in Idle.
    Statechart.make(Active)
  }).toThrow(/StrictReadMustBeProvablyActive.*Jobs/)
  class Host extends State.Compound<Host>()("Host") {
    static states = States.make(() => [Active])
  }
  expect(() => {
    // @ts-expect-error An enclosing host does not change the relative proof.
    Statechart.make(Host)
  }).toThrow(/StrictReadMustBeProvablyActive.*Jobs/)
})

it("uses only preceding structural proofs for a conditional family read", () => {
  const jobs = Fetch.each("Jobs")
  const running = Query.map(Query.each(jobs), (rows) => "active" in rows)
  const Worker = Component.make(() => {
    class Worker extends State.Compound<Worker>()("Worker") {
      static states = States.make(() => [Idle, Active])
      static rules = Rules.of<typeof Worker>()(this, ({ on }) => [
        on(Tick).when(Guard.and(Guard.active(Active), running)),
      ])
    }
    class Idle extends State.Atomic<Idle>()("Idle") {}
    class Active extends State.Atomic<Active>()("Active") {
      static rules = Rules.of<typeof Worker>()(this, ({ invoke }) => [invoke(jobs, () => ["active"])])
    }
    return Worker
  })
  class Active extends Worker.as<Active>()("Active") {}
  const chart = Statechart.make(Active, { accepts: [Tick] })
  const start = Effect.runSync(Simulator.make(chart))
  expect(ok(start.send(Tick.make({}))).snapshot.seq).toBe(1)
})

it("resolves a short family name from the root of a nested placement", () => {
  const jobs = Fetch.each("Jobs")
  const Worker = Component.make(({ namespace }) => {
    const events = namespace([Tick])
    class Worker extends State.Atomic<Worker>()("Worker") {
      static rules = Rules.of<typeof Worker>()(this, ({ invoke, on }) => [
        invoke(jobs, () => ["active"]),
        on(events.Tick),
      ])
    }
    return Worker
  })
  const Pair = Component.make(() => {
    class Pair extends State.Parallel<Pair>()("Pair") {
      static states = States.make(() => [Left, Right])
    }
    class Left extends Worker.as<Left>()("Left") {}
    class Right extends Worker.as<Right>()("Right") {}
    return Pair
  })
  class Nested extends Pair.as<Nested>()("Nested") {}
  const nested = Statechart.make(Nested, { accepts: [Nested.Left.events.Tick, Nested.Right.events.Tick] })
  const prefix = Nested.Left[Component.PlacementTypeId].prefix
  expectTypeOf(prefix).toEqualTypeOf<"Nested/Left">()
  expect(prefix).toBe("Nested/Left")
  expect(Object.keys(check(nested).events)).toEqual(["Nested/Left/Tick", "Nested/Right/Tick"])
  const frame = Effect.runSync(Simulator.make(nested)).snapshot
  const left = nested.at(Nested.Left).select(Query.each(jobs))
  const optional = nested.at(Nested.Left).select(Query.optionEach(jobs))
  const exact = nested.select(Query.each(Nested.Left.activities.Jobs))
  const right = nested.at(Nested.Right).select(Query.each(jobs))
  const rows = Option.getOrThrow(left.evaluate(frame))
  expect(rows).toEqual(Option.getOrThrow(exact.evaluate(frame)))
  expect(Option.getOrThrow(optional.evaluate(frame))).toEqual(Option.some(rows))
  expect(Option.getOrThrow(right.evaluate(frame)).active!.ref).not.toBe(rows.active!.ref)
})

it("never guesses between the host and a placement when both mount the same family", () => {
  const jobs = Fetch.each("Jobs")
  const active = Query.gen(function* () {
    return "inside" in (yield* jobs)
  })
  const Part = Component.make(() => {
    class Part extends State.Compound<Part>()("Part") {
      static states = States.make(() => [Wait])
    }
    class Wait extends State.Atomic<Wait>()("Wait") {
      static rules = Rules.of<typeof Part>()(this, ({ invoke, on }) => [
        invoke(jobs, () => ["inside"]),
        on(Tick).when(active),
      ])
    }
    return Part
  })
  class Used extends Part.as<Used>()("Used") {
    static rules = Rules.of<typeof Used>()(this, ({ invoke }) => [invoke(jobs, () => ["outside"])])
  }
  // @ts-expect-error The generator's short name could mean either mount.
  const chart = Statechart.make(Used, { accepts: [Tick] })
  const start = Effect.runSync(Simulator.make(chart))
  // @ts-expect-error The host competes even from inside Wait.
  const strict = chart.at(Used.Wait).select(Query.each(jobs))
  // @ts-expect-error Optionality cannot disambiguate an address.
  const optional = chart.select(Query.optionEach(jobs))
  expect(() => ok(start.send(Tick.make({})))).toThrow("AmbiguousInjection")
  expect(() => strict.evaluate(start.snapshot)).toThrow("AmbiguousInjection")
  expect(() => optional.evaluate(start.snapshot)).toThrow("AmbiguousInjection")
  const exact = chart.select(Query.each(Used.Wait.activities.Jobs))
  expect(Object.keys(Option.getOrThrow(exact.evaluate(start.snapshot)))).toEqual(["inside"])
})

it("finds the only inner family from a placed wrapper's rule", () => {
  const jobs = Fetch.each("Jobs")
  const Worker = Component.make(() => {
    class Worker extends State.Atomic<Worker>()("Worker") {
      static rules = Rules.of<typeof Worker>()(this, ({ invoke }) => [invoke(jobs, () => ["inner"])])
    }
    return Worker
  })
  const Wrapper = Component.make(() => {
    class Wrapper extends State.Compound<Wrapper>()("Wrapper") {
      static states = States.make(() => [Inner])
      static rules = Rules.of<typeof Wrapper>()(this, ({ on }) => [
        on(Tick).when(Query.map(Query.each(jobs), (rows) => "inner" in rows)),
      ])
    }
    class Inner extends Worker.as<Inner>()("Inner") {}
    return Wrapper
  })
  class Outer extends Wrapper.as<Outer>()("Outer") {}
  const chart = Statechart.make(Outer, { accepts: [Tick] })
  const start = Effect.runSync(Simulator.make(chart))
  expect(ok(start.send(Tick.make({}))).snapshot.seq).toBe(2)
})

it("selects the only local inner family of each outer placement", () => {
  const jobs = Fetch.each("Jobs")
  const Worker = Component.make(() => {
    class Worker extends State.Atomic<Worker>()("Worker") {
      static rules = Rules.of<typeof Worker>()(this, ({ invoke }) => [invoke(jobs, () => ["local"])])
    }
    return Worker
  })
  const Pair = Component.make(() => {
    class Pair extends State.Compound<Pair>()("Pair") {
      static states = States.make(() => [Left])
    }
    class Left extends Worker.as<Left>()("Left") {}
    return Pair
  })
  class First extends Pair.as<First>()("First") {}
  class Second extends Pair.as<Second>()("Second") {}
  class Host extends State.Parallel<Host>()("Host") {
    static states = States.make(() => [First, Second])
  }
  const chart = Statechart.make(Host)
  const frame = Effect.runSync(Simulator.make(chart)).snapshot
  const first = chart.at(First).select(Query.each(jobs))
  const optional = chart.at(First).select(Query.optionEach(jobs))
  const second = chart.at(Second).select(Query.each(jobs))
  const exact = chart.select(Query.each(First.Left.activities.Jobs))
  const rows = Option.getOrThrow(first.evaluate(frame))
  expect(rows).toEqual(Option.getOrThrow(exact.evaluate(frame)))
  expect(Option.getOrThrow(optional.evaluate(frame))).toEqual(Option.some(rows))
  expect(Option.getOrThrow(second.evaluate(frame)).local!.ref).not.toBe(rows.local!.ref)
})

it("walks out of an empty inner scope to the declaring placement or the chart", () => {
  const local = Fetch.each("Local")
  const shared = Fetch.each("Shared")
  const Reader = Component.make(() => {
    class Reader extends State.Atomic<Reader>()("Reader") {
      static rules = Rules.of<typeof Reader>()(this, ({ on }) => [
        on(Tick).when(
          Query.zipWith(Query.each(local), Query.each(shared), (a, b) => "outer" in a && "host" in b),
        ),
      ])
    }
    return Reader
  })
  const Other = Component.make(() => {
    class Other extends State.Atomic<Other>()("Other") {
      static rules = Rules.of<typeof Other>()(this, ({ invoke }) => [invoke(local, () => ["inner"])])
    }
    return Other
  })
  const Group = Component.make(() => {
    class Group extends State.Parallel<Group>()("Group") {
      static states = States.make(() => [First, Second])
      static rules = Rules.of<typeof Group>()(this, ({ invoke }) => [invoke(local, () => ["outer"])])
    }
    class First extends Reader.as<First>()("First") {}
    class Second extends Other.as<Second>()("Second") {}
    return Group
  })
  const Side = Component.make(() => {
    class Side extends State.Atomic<Side>()("Side") {
      static rules = Rules.of<typeof Side>()(this, ({ invoke }) => [invoke(shared, () => ["elsewhere"])])
    }
    return Side
  })
  class Used extends Group.as<Used>()("Used") {}
  class Elsewhere extends Side.as<Elsewhere>()("Elsewhere") {}
  class Host extends State.Parallel<Host>()("Host") {
    static states = States.make(() => [Used, Elsewhere])
    static rules = Rules.of<typeof Host>()(this, ({ invoke }) => [invoke(shared, () => ["host"])])
  }
  const chart = Statechart.make(Host, { accepts: [Tick] })
  const start = Effect.runSync(Simulator.make(chart))
  expect(ok(start.send(Tick.make({}))).snapshot.seq).toBe(2)
  const fromFirst = chart.at(Used.First).select(Query.zip(Query.each(local), Query.each(shared)))
  const [a, b] = Option.getOrThrow(fromFirst.evaluate(start.snapshot))
  expect(Object.keys(a)).toEqual(["outer"])
  expect(Object.keys(b)).toEqual(["host"])
})

it("a placed rule can read families on its host and a mandatory parallel peer", () => {
  const hostJobs = Fetch.each("HostJobs")
  const peerJobs = Fetch.each("PeerJobs")
  const Review = Component.make(() => {
    class Review extends State.Atomic<Review>()("Review") {
      static rules = Rules.of<typeof Review>()(this, ({ on }) => [
        on(Tick).when(
          Query.map(
            Query.all([Query.each(hostJobs), Query.optionEach(hostJobs), Query.each(peerJobs)]),
            ([host, optional, peer]) => "host" in host && Option.isSome(optional) && "peer" in peer,
          ),
        ),
      ])
    }
    return Review
  })
  class Legal extends Review.as<Legal>()("Legal") {}
  class Peer extends State.Atomic<Peer>()("Peer") {
    static rules = Rules.of<typeof Host>()(this, ({ invoke }) => [invoke(peerJobs, () => ["peer"])])
  }
  class Host extends State.Parallel<Host>()("Host") {
    static states = States.make(() => [Legal, Peer])
    static rules = Rules.of<typeof Host>()(this, ({ invoke }) => [invoke(hostJobs, () => ["host"])])
  }
  const chart = Statechart.make(Host, { accepts: [Tick] })
  const start = Effect.runSync(Simulator.make(chart))
  expect(ok(start.send(Tick.make({}))).snapshot.seq).toBe(2)
})

function results(snapshot: Snapshot.Frame) {
  return [
    Option.getOrThrow(snapshot.at(Legal.Waiting)).result,
    Option.getOrThrow(snapshot.at(Editorial.Waiting)).result,
  ]
}

it.effect(
  "separate placements resolve child event references, clients and provider ledgers independently",
  () =>
    Effect.gen(function* () {
      expect(Child.isEventRef(Legal.Waiting.children.Clock.events.Tick)).toBe(true)
      expect(Child.isEventRef({ ...Legal.Waiting.children.Clock.events.Tick })).toBe(false)
      yield* clock.register()
      yield* reviews.register({ activities: { Fetch: () => Effect.never }, timers: { Alarm: () => 100 } })
      const client = (yield* reviews.client)(Statechart.id("dashboard"))
      yield* client.start()
      const left = yield* client.child(Legal.Waiting.children.Clock)
      const right = yield* client.child(Editorial.Waiting.children.Clock)
      expect(left.id).not.toBe(right.id)
      yield* left.send.Tick()
      expect((yield* left.snapshot).states[0]).toMatchObject({ ticks: 1 })
      expect((yield* right.snapshot).states[0]).toMatchObject({ ticks: 0 })
      const a = Option.getOrThrow(
        yield* client.read(reviews.resource(Legal.Waiting.resources.Quota).ledger),
      )
      const b = Option.getOrThrow(
        yield* client.read(reviews.resource(Editorial.Waiting.resources.Quota).ledger),
      )
      const program = check(reviews)
      for (const { provider } of [a, b]) {
        expect(provider).not.toHaveProperty("mount")
        expect(provider.occurrence).toBe("Quota")
        expect(provider.statePath).toBe(provider === a.provider ? "Legal.Waiting" : "Editorial.Waiting")
        const mount = program.mounts.find(
          (m) => program.nodes[m.owner]?.path === provider.statePath && m.name === provider.occurrence,
        )!
        expect(provider.id).toBe(JSON.stringify(["Provider/v1", reviews.name, "dashboard", mount.id]))
      }
      expect(a.provider.id).not.toBe(b.provider.id)
      expect([a.group.capacity, b.group.capacity]).toEqual([1, 1])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("a component with work in its root state can be used twice", () =>
  Effect.gen(function* () {
    const Loader = Component.make(() => {
      class Loader extends State.Atomic<Loader>()("Loader", { result: zero }) {
        static rules = Rules.of<typeof Loader>()(this, ({ invoke, on }) => [
          invoke(Fetch),
          on(Fetch.Done).update(Loader, ({ event }) => ({ result: event.value })),
        ])
      }
      return Loader
    })
    class News extends Loader.as<News>()("News") {}
    class Mail extends Loader.as<Mail>()("Mail") {}
    class Page extends State.Parallel<Page>()("Page") {
      static states = States.make(() => [News, Mail])
    }
    const page = Statechart.make(Page)
    check(page)
    let fetched = 0
    yield* page.register({ activities: { Fetch: () => Effect.sync(() => ++fetched) } })
    const client = (yield* page.client)(Statechart.id("home"))
    yield* client.start()
    const frame = yield* Effect.repeat(client.snapshot, { until: ({ activities }) => !activities.length })
    const results = [News, Mail].map((side) => Option.getOrThrow(frame.at(side)).result)
    expect(new Set(results)).toEqual(new Set([1, 2]))
  }).pipe(Effect.provide(Engine.layerMemory)),
)

describe("a component that uses another one twice", () => {
  const Loader = Component.make(() => {
    class Loader extends State.Atomic<Loader>()("Loader", { result: zero }) {
      static rules = Rules.of<typeof Loader>()(this, ({ arm, invoke, on, provide, spawn }) => [
        invoke(Fetch),
        arm(Alarm),
        spawn(clock),
        provide(Quota, { capacity: 1 }),
        on(Fetch.Done).update(Loader, ({ event }) => ({ result: event.value })),
        on(Alarm.Done).update(Loader, () => ({ result: -1 })),
      ])
    }
    return Loader
  })
  const Pair = Component.make(() => {
    class First extends Loader.as<First>()("First") {}
    class Second extends Loader.as<Second>()("Second") {}
    class Pair extends State.Parallel<Pair>()("Pair", { second: zero }) {
      static states = States.make(() => [First, Second])
      static rules = Rules.of<typeof Pair>()(this, ({ on }) => [
        on(Second.activities.Fetch.Done).update(Pair, ({ event }) => ({ second: event.value })),
      ])
    }
    return Pair
  })
  class Left extends Pair.as<Left>()("Left") {}
  class Right extends Pair.as<Right>()("Right") {}
  class Page extends State.Parallel<Page>()("Page") {
    static states = States.make(() => [Left, Right])
  }
  const page = Statechart.make(Page)
  const loaders = [Left.First, Left.Second, Right.First, Right.Second] as const

  it("each rule reaches the work of its own use", () => {
    const program = check(page)
    const names = program.manifest.mounts.filter((m) => m.name === "Fetch").map((m) => m.id)
    expect(names).toEqual([
      "mount:state:Page%2fLeft.First/Activity/Fetch",
      "mount:state:Page%2fLeft.Second/Activity/Fetch",
      "mount:state:Page%2fRight.First/Activity/Fetch",
      "mount:state:Page%2fRight.Second/Activity/Fetch",
    ])
    const results = ({ snapshot }: { readonly snapshot: Snapshot.Frame }) => [
      ...loaders.map((state) => Option.getOrThrow(snapshot.at(state)).result),
      ...[Left, Right].map((side) => Option.getOrThrow(snapshot.at(side)).second),
    ]
    const open = Effect.runSync(Simulator.make(page, { timers: { Alarm: 100 } }))
    expect(Result.isFailure(open.resolve(Fetch, 9))).toBe(true)
    const first = ok(open.resolve(Left.First.activities.Fetch, 1))
    expect(results(first)).toEqual([1, 0, 0, 0, 0, 0])
    const second = ok(first.resolve(Right.Second.activities.Fetch, 2))
    expect(results(second)).toEqual([1, 0, 0, 2, 0, 2])
    const third = ok(second.fireTimer(Left.Second.timers.Alarm))
    expect(results(third)).toEqual([1, -1, 0, 2, 0, 2])
  })

  it.effect("clients and ledgers reach the work of each use", () =>
    Effect.gen(function* () {
      yield* clock.register()
      yield* page.register({ activities: { Fetch: () => Effect.never }, timers: { Alarm: () => 100 } })
      const client = (yield* page.client)(Statechart.id("home"))
      yield* client.start()
      const clocks = yield* Effect.forEach(loaders, (state) => client.child(state.children.Clock))
      expect(new Set(clocks.map((c) => c.id)).size).toBe(4)
      yield* clocks[2]!.send.Tick()
      const ticks = yield* Effect.forEach(clocks, (c) => Effect.map(c.snapshot, (s) => s.states[0]))
      expect(ticks).toMatchObject([{ ticks: 0 }, { ticks: 0 }, { ticks: 1 }, { ticks: 0 }])
      const pools = yield* Effect.forEach(loaders, (state) =>
        client.read(page.resource(state.resources.Quota).ledger),
      )
      expect(new Set(pools.map((pool) => Option.getOrThrow(pool).provider.id)).size).toBe(4)
    }).pipe(Effect.provide(Engine.layerMemory)),
  )
})

describe("the same work in a chart, in its component and in a component inside that", () => {
  const Inner = Component.make(() => {
    class Inner extends State.Atomic<Inner>()("Inner", { result: zero }) {
      static rules = Rules.of<typeof Inner>()(this, ({ invoke, on, spawn }) => [
        invoke(Fetch),
        spawn(clock),
        on(Fetch.Done).update(Inner, ({ event }) => ({ result: event.value })),
      ])
    }
    return Inner
  })
  const Outer = Component.make(() => {
    class Inside extends Inner.as<Inside>()("Inside") {}
    class Outer extends State.Compound<Outer>()("Outer", { result: zero }) {
      static states = States.make(() => [Inside])
      static rules = Rules.of<typeof Outer>()(this, ({ invoke, on, spawn }) => [
        invoke(Fetch),
        spawn(clock),
        on(Fetch.Done).update(Outer, ({ event }) => ({ result: event.value })),
      ])
    }
    return Outer
  })
  class Used extends Outer.as<Used>()("Used") {}
  class Own extends State.Atomic<Own>()("Own", { result: zero }) {
    static rules = Rules.of<typeof Own>()(this, ({ invoke, on, spawn }) => [
      invoke(Fetch),
      spawn(clock),
      on(Fetch.Done).update(Own, ({ event }) => ({ result: event.value })),
    ])
  }
  class Page extends State.Parallel<Page>()("Page") {
    static states = States.make(() => [Own, Used])
  }
  const page = Statechart.make(Page)

  it("each rule reaches the work beside it", () => {
    const program = check(page)
    const owner = (site: object) => program.nodes[program.mounts[program.locate(site)]!.owner]!.path
    expect([clock, Used.children.Clock, Used.Inside.children.Clock].map(owner)).toEqual([
      "Own",
      "Used",
      "Used.Inside",
    ])
    const results = ({ snapshot }: { readonly snapshot: Snapshot.Frame }) =>
      [Own, Used, Used.Inside].map((state) => Option.getOrThrow(snapshot.at(state)).result)
    const open = Effect.runSync(Simulator.make(page))
    const first = ok(open.resolve(Used.Inside.activities.Fetch, 3))
    expect(results(first)).toEqual([0, 0, 3])
    const second = ok(first.resolve(Used.activities.Fetch, 2))
    expect(results(second)).toEqual([0, 2, 3])
    const third = ok(second.resolve(Fetch, 1))
    expect(results(third)).toEqual([1, 2, 3])
  })

  it.effect("clients reach each child", () =>
    Effect.gen(function* () {
      yield* clock.register()
      yield* page.register({ activities: { Fetch: () => Effect.never } })
      const client = (yield* page.client)(Statechart.id("home"))
      yield* client.start()
      const own = yield* client.child(clock)
      const used = yield* client.child(Used.children.Clock)
      const inside = yield* client.child(Used.Inside.children.Clock)
      expect(new Set([own.id, used.id, inside.id]).size).toBe(3)
    }).pipe(Effect.provide(Engine.layerMemory)),
  )
})

it.effect("a component binds a child to the Resource of a component inside it", () =>
  Effect.gen(function* () {
    const Token = Quota.slot("Token")
    const Use = Activity.make("Use", {
      input: Schema.Struct({ value: Quota.Input }),
      success: Schema.Never,
    })
    class Worker extends State.Atomic<Worker>()("Worker") {
      static rules = Rules.of<typeof Worker>()(this, ({ invoke, on }) => [
        invoke(Use, () => ({ value: Quota.acquire("one") })).using(Token),
        on(Use.Error),
      ])
    }
    const worker = Statechart.make(Worker)
    const Pool = Component.make(() => {
      class Pool extends State.Atomic<Pool>()("Pool") {
        static rules = Rules.of<typeof Pool>()(this, ({ provide }) => [provide(Quota)])
      }
      return Pool
    })
    const Pools = Component.make(() => {
      class First extends Pool.as<First>()("First") {}
      class Second extends Pool.as<Second>()("Second") {}
      class Pools extends State.Parallel<Pools>()("Pools") {
        static states = States.make(() => [First, Second])
        static rules = Rules.of<typeof Pools>()(this, ({ spawn }) => [
          spawn(worker).bind(worker.Token, Second.resources.Quota),
        ])
      }
      return Pools
    })
    class Left extends Pools.as<Left>()("Left") {}
    class Right extends Pools.as<Right>()("Right") {}
    class Page extends State.Parallel<Page>()("Page") {
      static states = States.make(() => [Left, Right])
    }
    const page = Statechart.make(Page)
    const program = check(page)
    expect([program.requirements, program.manifest.slots]).toEqual([[], []])

    const received = yield* Queue.unbounded<number>()
    yield* worker.register({
      activities: {
        Use: ({ input }) => Effect.andThen(Queue.offer(received, input.value), Effect.never),
      },
    })
    const quota = Quota.toLayer(
      Quota.of({
        acquire: () => Effect.succeed(42),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
      }),
    )
    yield* page.register().pipe(Effect.provide(quota))
    const client = (yield* page.client)(Statechart.id("home"))
    yield* client.start()
    expect(yield* Queue.takeN(received, 2)).toEqual([42, 42])
    const { providers } = yield* (yield* Engine.StatechartEngine).resourceLedger(page.name, client.id)
    const grants = providers.map(({ mount, ledger }) => [
      program.nodes[program.mounts[mount]!.owner]!.path,
      ledger.entries.length,
    ])
    expect(Object.fromEntries(grants)).toEqual({
      "Left.First": 0,
      "Left.Second": 1,
      "Right.First": 0,
      "Right.Second": 1,
    })
  }).pipe(Effect.provide(Engine.layerMemory)),
)

describe("a chart that uses a placed state itself and also inside a component", () => {
  const Loader = Component.make(() => {
    class Loader extends State.Atomic<Loader>()("Loader", { result: zero }) {
      static rules = Rules.of<typeof Loader>()(this, ({ invoke, on, spawn }) => [
        invoke(Fetch),
        on(Fetch.Done).update(Loader, ({ event }) => ({ result: event.value })),
        spawn(clock),
      ])
    }
    return Loader
  })
  class Main extends Loader.as<Main>()("Main") {}

  it("keeps the address of its own work", () => {
    const Panel = Component.make(() => {
      class Panel extends State.Compound<Panel>()("Panel", { seen: zero }) {
        static states = States.make(() => [Main])
      }
      return Panel
    })
    class Sidebar extends Panel.as<Sidebar>()("Sidebar") {
      static rules = Rules.of<typeof Page>()(this, ({ on }) => [
        on(Main.activities.Fetch.Done).update(Sidebar, ({ event }) => ({ seen: event.value })),
      ])
    }
    class Page extends State.Parallel<Page>()("Page") {
      static states = States.make(() => [Main, Sidebar])
    }
    const page = Statechart.make(Page)
    const program = check(page)
    const owner = (site: object) => program.nodes[program.mounts[program.locate(site)]!.owner]!.path
    expect([Main.children.Clock, Sidebar.Main.children.Clock].map(owner)).toEqual(["Main", "Sidebar.Main"])
    const open = Effect.runSync(Simulator.make(page))
    const seen = [Sidebar.Main.activities.Fetch, Main.activities.Fetch].map(
      (site) => Option.getOrThrow(ok(open.resolve(site, 11)).snapshot.at(Sidebar)).seen,
    )
    expect(seen).toEqual([0, 11])
  })

  it("keeps it if another state starts work by that address", () => {
    class Backup extends State.Atomic<Backup>()("Backup") {
      static rules = Rules.of<typeof Backup>()(this, ({ spawn }) => [spawn(Main.children.Clock)])
    }
    class Page extends State.Parallel<Page>()("Page") {
      static states = States.make(() => [Backup, Main])
    }
    const program = check(Statechart.make(Page))
    expect(program.nodes[program.mounts[program.locate(Main.children.Clock)]!.owner]!.path).toBe("Main")
  })

  it.effect("a later mount of Main's clock leaves its client address with Main", () =>
    Effect.gen(function* () {
      class Backup extends State.Atomic<Backup>()("Backup") {
        static rules = Rules.of<typeof Backup>()(this, ({ spawn }) => [spawn(Main.children.Clock)])
      }
      class Page extends State.Parallel<Page>()("Page") {
        static states = States.make(() => [Main, Backup])
      }
      const page = Statechart.make(Page)
      const p = check(page)
      const owner = (site: object) => p.nodes[p.mounts[p.locate(site)]!.owner]!.path
      expect([Main.children.Clock, clock].map(owner)).toEqual(["Main", "Backup"])
      yield* clock.register()
      yield* page.register({ activities: { Fetch: () => Effect.never } })
      const client = (yield* page.client)(Statechart.id("page"))
      yield* client.start()
      const main = yield* client.child(Main.children.Clock)
      const backup = yield* client.child(clock)
      expect(main.id).not.toBe(backup.id)
    }).pipe(Effect.provide(Engine.layerMemory)),
  )

  it("two mounts in another component leave the host's listener on Main", () => {
    const Copy = Component.make(() => {
      class Copy extends State.Atomic<Copy>()("Copy") {
        static rules = Rules.of<typeof Copy>()(this, ({ spawn }) => [spawn(Main.children.Clock)])
      }
      return Copy
    })
    const Pair = Component.make(() => {
      class Extra extends Copy.as<Extra>()("Extra") {}
      class Pair extends State.Compound<Pair>()("Pair") {
        static states = States.make(() => [Extra])
        static rules = Rules.of<typeof Pair>()(this, ({ spawn }) => [spawn(Main.children.Clock)])
      }
      return Pair
    })
    class Backup extends Pair.as<Backup>()("Backup") {
      static rules = Rules.of<typeof Page>()(this, ({ on }) => [on(Main.children.Clock.Defect)])
    }
    class Page extends State.Parallel<Page>()("Page") {
      static states = States.make(() => [Main, Backup])
    }
    const program = check(Statechart.make(Page))
    const main = program.locate(Main.children.Clock)
    const backup = program.resolve(Backup)
    expect(program.locate(Main.children.Clock, backup)).toBe(main)
    expect(Object.keys(program.nodes[backup]!.dispatch)).toEqual([`w:${main}:Defect:`])
  })
})

it("a chart and a component reach work that they add beside a component with the same work", () => {
  const Plain = Component.make(() => {
    class Plain extends State.Atomic<Plain>()("Plain") {}
    return Plain
  })
  const Timed = Component.make(() => {
    class Timed extends State.Atomic<Timed>()("Timed") {
      static rules = Rules.of<typeof Timed>()(this, ({ invoke }) => [invoke(Fetch)])
    }
    return Timed
  })
  class Added extends Plain.as<Added>()("Added") {
    static rules = Rules.of<typeof Added>()(this, ({ invoke }) => [invoke(Fetch)])
  }
  class Other extends Timed.as<Other>()("Other") {}
  const sides = () => {
    class Sides extends State.Parallel<Sides>()("Sides", { result: zero }) {
      static states = States.make(() => [Added, Other])
      static rules = Rules.of<typeof Sides>()(this, ({ on }) => [
        on(Fetch.Done).update(Sides, ({ event }) => ({ result: event.value })),
        on(Other.activities.Fetch.Done),
      ])
    }
    return Sides
  }
  const chart = Statechart.make(sides())
  const program = check(chart)
  expect(program.nodes[program.mounts[program.locate(Fetch)]!.owner]!.path).toBe("Added")
  expect(program.locate(Other.activities.Fetch)).not.toBe(program.locate(Fetch))

  const Pair = Component.make(sides)
  class Left extends Pair.as<Left>()("Left") {}
  class Right extends Pair.as<Right>()("Right") {}
  class Page extends State.Parallel<Page>()("Page") {
    static states = States.make(() => [Left, Right])
  }
  const pairs = check(Statechart.make(Page))
  for (const side of [Left, Right])
    expect(pairs.locate(Fetch, pairs.resolve(side))).toBe(pairs.locate(side.Added.activities.Fetch))
})

it("a rule that could mean several copies names them", () => {
  const Loader = Component.make(() => {
    class Loader extends State.Atomic<Loader>()("Loader") {
      static rules = Rules.of<typeof Loader>()(this, ({ invoke }) => [invoke(Fetch)])
    }
    return Loader
  })
  class A extends Loader.as<A>()("A") {}
  class B extends Loader.as<B>()("B") {}
  class C extends Loader.as<C>()("C") {}
  class D extends Loader.as<D>()("D") {}
  class E extends Loader.as<E>()("E") {}
  class F extends Loader.as<F>()("F") {}
  class G extends Loader.as<G>()("G") {}
  class Page extends State.Parallel<Page>()("Page") {
    static states = States.make(() => [A, B, C, D, E, F, G])
    static rules = Rules.of<typeof Page>()(this, ({ on }) => [on(Fetch.Done)])
  }
  expect(() => check(Statechart.make(Page))).toThrow(
    "AmbiguousInjection (Fetch can be A.Fetch, B.Fetch, C.Fetch, D.Fetch, E.Fetch and 2 more)",
  )

  const Pair = Component.make(() => {
    class Pair extends State.Parallel<Pair>()("Pair") {
      static states = States.make(() => [F, G])
      static rules = Rules.of<typeof Pair>()(this, ({ on }) => [on(Fetch.Done)])
    }
    return Pair
  })
  class Last extends Pair.as<Last>()("Last") {}
  class Outer extends State.Parallel<Outer>()("Outer") {
    static states = States.make(() => [A, B, C, D, E, Last])
  }
  expect(() => check(Statechart.make(Outer))).toThrow(
    "AmbiguousInjection (Fetch in Last can be Last.F.Fetch, Last.G.Fetch)",
  )
})

it("two uses of a component can each have a state with the same name", () => {
  const Loader = Component.make(() => {
    class Waiting extends State.Atomic<Waiting>()("Waiting", { result: zero }) {
      static rules = Rules.of<typeof Loader>()(this, ({ invoke, on }) => [
        invoke(Fetch),
        on(Fetch.Done).update(Waiting, ({ event }) => ({ result: event.value })),
      ])
    }
    class Loader extends State.Compound<Loader>()("Loader") {
      static states = States.make(() => [Waiting])
    }
    return Loader
  })
  const Pair = Component.make(() => {
    class First extends Loader.as<First>()("First") {}
    class Second extends Loader.as<Second>()("Second") {}
    class Pair extends State.Parallel<Pair>()("Pair") {
      static states = States.make(() => [First, Second])
    }
    return Pair
  })
  class Left extends Pair.as<Left>()("Left") {}
  class Right extends Pair.as<Right>()("Right") {}
  class Page extends State.Parallel<Page>()("Page") {
    static states = States.make(() => [Left, Right])
  }
  const page = Statechart.make(Page)
  check(page)
  const open = Effect.runSync(Simulator.make(page))
  const { snapshot } = ok(open.resolve(Right.Second.Waiting.activities.Fetch, 42))
  const result = (state: Option.Option<{ readonly result: number }>) => Option.getOrThrow(state).result
  expect([
    result(snapshot.at(Left.First.Waiting)),
    result(snapshot.at(Left.Second.Waiting)),
    result(snapshot.at(Right.First.Waiting)),
    result(snapshot.at(Right.Second.Waiting)),
  ]).toEqual([0, 0, 0, 42])
  const other = new Right.Second.Waiting()
  // @ts-expect-error The data of one use is not the data of another.
  expect((): State.DataOf<typeof Right.First.Waiting> => other).toBeTypeOf("function")
})

it("a rule never picks between a component's work and the same work that the chart adds", () => {
  const Part = Component.make(() => {
    class Wait extends State.Atomic<Wait>()("Wait") {
      static rules = Rules.of<typeof Wait>()(this, ({ invoke }) => [invoke(Fetch)])
    }
    class Part extends State.Compound<Part>()("Part") {
      static states = States.make(() => [Wait])
    }
    return Part
  })
  class Used extends Part.as<Used>()("Used") {
    static rules = Rules.of<typeof Used>()(this, ({ invoke, on }) => [invoke(Fetch), on(Fetch.Done)])
  }
  expect(() => check(Statechart.make(Used))).toThrow("AmbiguousInjection")
})

it("the same work cannot be in two states of a chart, or of one use of a component", () => {
  const sides = () => {
    class Left extends State.Atomic<Left>()("Left") {
      static rules = Rules.of<typeof Left>()(this, ({ spawn }) => [spawn(clock)])
    }
    class Right extends State.Atomic<Right>()("Right") {
      static rules = Rules.of<typeof Right>()(this, ({ spawn }) => [spawn(clock)])
    }
    class Both extends State.Parallel<Both>()("Both") {
      static states = States.make(() => [Left, Right])
    }
    return Both
  }
  class Used extends Component.make(sides).as<Used>()("Used") {}
  const refused = [{ _tag: "OccurrenceMountsAtMostOnce", path: "Right", detail: "Clock" }]
  expect(() => {
    Statechart.make(sides())
  }).toThrow(expect.objectContaining({ context: refused }))
  expect(() => {
    Statechart.make(Used)
  }).toThrow(expect.objectContaining({ context: refused }))

  class Nested extends Component.make(() => {
    class Inside extends State.Atomic<Inside>()("Inside") {
      static rules = Rules.of<typeof Inside>()(this, ({ spawn }) => [spawn(clock)])
    }
    class Whole extends State.Compound<Whole>()("Whole") {
      static states = States.make(() => [Inside])
      static rules = Rules.of<typeof Whole>()(this, ({ spawn }) => [spawn(clock)])
    }
    return Whole
  }).as<Nested>()("Nested") {}
  expect(() => {
    Statechart.make(Nested)
  }).toThrow(
    expect.objectContaining({
      context: [{ _tag: "OccurrenceMountsAtMostOnce", path: "Inside", detail: "Clock" }],
    }),
  )
})

it("a component inside another one has its own copy of the work", () => {
  const Inner = Component.make(() => {
    class Inner extends State.Atomic<Inner>()("Inner") {
      static rules = Rules.of<typeof Inner>()(this, ({ spawn }) => [spawn(clock)])
    }
    return Inner
  })
  const Twice = Component.make(() => {
    class First extends Inner.as<First>()("First") {}
    class Second extends Inner.as<Second>()("Second") {}
    class Twice extends State.Parallel<Twice>()("Twice") {
      static states = States.make(() => [First, Second])
      static rules = Rules.of<typeof Twice>()(this, ({ spawn }) => [spawn(clock)])
    }
    return Twice
  })
  class Used extends Twice.as<Used>()("Used") {}
  expect(issues(Statechart.make(Used))).toEqual([])
})

it("work that the chart adds to a component belongs to the chart", () => {
  const Plain = Component.make(() => {
    class Plain extends State.Atomic<Plain>()("Plain") {}
    return Plain
  })
  class Left extends Plain.as<Left>()("Left") {
    static rules = Rules.of<typeof Left>()(this, ({ spawn }) => [spawn(clock)])
  }
  class Right extends Plain.as<Right>()("Right") {
    static rules = Rules.of<typeof Right>()(this, ({ spawn }) => [spawn(clock)])
  }
  class Both extends State.Parallel<Both>()("Both") {
    static states = States.make(() => [Left, Right])
  }
  expect(() => {
    Statechart.make(Both)
  }).toThrow(
    expect.objectContaining({
      context: [{ _tag: "OccurrenceMountsAtMostOnce", path: "Right", detail: "Clock" }],
    }),
  )
})

it("an unfinishable child omits impossible channels and permits a slot called Done", () => {
  const jobs = clock.each("Jobs")
  expectTypeOf<"Done" extends keyof typeof clock ? true : false>().toEqualTypeOf<false>()
  expectTypeOf<"MemberDone" extends keyof typeof jobs ? true : false>().toEqualTypeOf<false>()
  expect("Done" in clock).toBe(false)
  expect("Error" in clock).toBe(false)
  expect("MemberDone" in jobs).toBe(false)
  expect("MemberError" in jobs).toBe(false)
  const token = Quota.slot("Done")
  const child = Statechart.contract({
    name: "Unfinishable",
    output: Schema.Never,
    error: Schema.Never,
    slots: [{ slot: token, resources: [Quota.Input] }],
  })
  expect(child.Done).toBe(token)
})
