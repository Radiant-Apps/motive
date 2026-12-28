import { expect, it } from "@effect/vitest"
import { Effect, Option, Result, Schema } from "effect"
import { expectTypeOf } from "expect-type"
import {
  Activity,
  Query,
  Resource,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
  Violation,
  issues,
} from "@radiantops/motive"
import { desk, Editorial, Legal, Reviewing } from "../fixtures/Desk.js"
import { Assigned, Pause, TicketChart, Working } from "../fixtures/Ticket.js"
import { model } from "../src/Declaration.js"
import type { FamilyFact, ReadOf } from "../src/Occurrence.js"
import { assemble } from "../src/Statechart.js"

it("preserves optional hierarchy types and reads only the active placement and regions", () => {
  const child = Query.option(Query.substate(Legal))
  const pair = Query.option(Query.compound(Legal))
  const regions = Query.option(Query.substates(Reviewing))
  const parallel = Query.option(Query.parallel(Reviewing))
  type LegalFact = State.Meta<typeof Legal>
  type Child = State.ChildData<typeof Legal>
  type ReviewFact = State.Meta<typeof Reviewing>
  type Regions = State.Regions<typeof Reviewing>
  expectTypeOf(child).toEqualTypeOf<Query.Of<Option.Option<Child>, never, LegalFact>>()
  expectTypeOf(pair).toEqualTypeOf<
    Query.Of<Option.Option<{ state: LegalFact["data"]; substate: Child }>, never, LegalFact>
  >()
  expectTypeOf(regions).toEqualTypeOf<Query.Of<Option.Option<Regions>, never, ReviewFact>>()
  expectTypeOf(parallel).toEqualTypeOf<
    Query.Of<Option.Option<{ state: ReviewFact["data"]; substates: Regions }>, never, ReviewFact>
  >()
  const selection = desk.select(Query.all({ child, pair, regions, parallel, state: Query.option(Legal) }))
  const start = Effect.runSync(Simulator.make(desk))
  const state = Option.getOrThrow(start.snapshot.at(Legal))
  const substate = Option.getOrThrow(start.snapshot.at(Legal.Waiting))
  const substates = { Legal: state, Editorial: Option.getOrThrow(start.snapshot.at(Editorial)) }
  expect(Selection.option(selection, start.snapshot)).toEqual(
    Option.some({
      child: Option.some(substate),
      pair: Option.some({ state, substate }),
      regions: Option.some(substates),
      parallel: Option.some({ state: Option.getOrThrow(start.snapshot.at(Reviewing)), substates }),
      state: Option.some(state),
    }),
  )
  const paused = Result.getOrThrow(start.send(Pause.make({ reason: "review" })))
  expect(Selection.option(selection, paused.snapshot)).toEqual(
    Option.some({
      child: Option.none(),
      pair: Option.none(),
      regions: Option.none(),
      parallel: Option.none(),
      state: Option.none(),
    }),
  )
})

it("keeps foreign states, wrong state kinds and invalid references distinct from absence", () => {
  const snapshot = Effect.runSync(Simulator.make(desk)).snapshot
  const read = Query.snapshotArgs(desk, snapshot)
  expect(() => Query.evaluateSnapshot(Query.option(Query.substate(Working)), read)).toThrow(
    "ReferenceMustBelongToChart",
  )
  expect(() => Query.evaluateSnapshot(Query.option(Query.compound(Working)), read)).toThrow(
    "ReferenceMustBelongToChart",
  )
  // @ts-expect-error An Atomic state has no immediate child, even when inactive.
  const wrong = Query.option(Query.substate(Assigned))
  const ticket = Effect.runSync(Simulator.make(TicketChart, { input: { ticketId: "a" } }))
  expect(() => Query.evaluateSnapshot(wrong, Query.snapshotArgs(TicketChart, ticket.snapshot))).toThrow(
    "HierarchyReadRequiresExpectedStateKind",
  )
  // @ts-expect-error A Compound state cannot be inspected as a Parallel.
  const wrongPair = Query.option(Query.parallel(Legal))
  expect(() => Query.evaluateSnapshot(wrongPair, read)).toThrow("HierarchyReadRequiresExpectedStateKind")
  // @ts-expect-error A plain object is not a Motive read.
  expect(() => Query.option({ mode: "each" })).toThrow("InvalidQuerySubject")
  expect(() => Query.option(Query.of(1))).toThrow("InvalidQuerySubject")
  expect(() => Query.option(Object.assign({}, Query.substate(Working)))).toThrow("InvalidQuerySubject")
})

it("only converts a missing recursive group to None, preserving depth zero and unrelated reader errors", () => {
  const Self = Statechart.contract({
    name: "Recursive",
    recursive: { maximumDepth: 2 },
    output: Schema.Never,
    error: Schema.Never,
  })
  class Recursive extends State.Atomic<Recursive>()("Recursive") {}
  const chart = Self.make(Recursive)
  const depth = Query.option(Self.depth)
  expectTypeOf(depth).toEqualTypeOf<Query.Of<Option.Option<number>>>()
  const inside = Query.snapshotArgs(chart, Effect.runSync(Simulator.make(chart)).snapshot)
  const outside = Query.snapshotArgs(desk, Effect.runSync(Simulator.make(desk)).snapshot)
  expect(Query.evaluateSnapshot(depth, inside)).toEqual(Option.some(0))
  expect(Query.evaluateSnapshot(depth, outside)).toEqual(Option.none())
  expect(() => Query.evaluateSnapshot(Self.depth, outside)).toThrow("ContractDepthRequiresRecursiveGroup")
  for (const error of [new Violation("AnotherViolation"), new Error("ContractDepthRequiresRecursiveGroup")])
    expect(() =>
      Query.evaluateSnapshot(depth, () => {
        throw error
      }),
    ).toThrow(error)
})

class Direct extends State.Atomic<Direct>()("Direct") {}
const direct = Statechart.make(Direct)
const sameName = Statechart.make(Direct)
const named = direct.as("Named")
const live = direct.each("Live")
const fixed = direct.batch("Fixed")
const contract = Statechart.contract({ name: "Forward", output: Schema.Never, error: Schema.Never })
const promised = contract.as("Promised")
const roster = contract.each("Roster")
const cohort = contract.batch("Cohort")
const empty = contract.each("Empty")
const rules = Rules.of<typeof Parent>()
class Parent extends State.Atomic<Parent>()("Parent") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(direct),
    spawn(named),
    spawn(live, () => ["a", "b"]),
    spawn(fixed, () => ["c", "d"]),
    on(fixed.Done),
    spawn(contract),
    spawn(promised),
    spawn(roster, () => ["e", "f"]),
    spawn(cohort, () => ["g", "h"]),
    on(cohort.Done),
    spawn(empty, () => []),
  ])
}
const parent = Statechart.make(Parent)
class Forward extends State.Atomic<Forward>()("Forward") {}
const forward = contract.make(Forward)

it("preserves each family record, including mounted emptiness, and reports absence after teardown", () => {
  const each = Query.option(Query.each(live))
  expectTypeOf(each).toEqualTypeOf<
    Query.Of<Option.Option<ReadOf<typeof live>>, never, FamilyFact<typeof live>>
  >()
  const selection = parent.select(
    Query.all({ each, original: Query.option(live), empty: Query.option(Query.each(empty)) }),
  )
  const sim = Effect.runSync(Simulator.make(parent))
  const before = Option.getOrThrow(Selection.option(selection, sim.snapshot))
  expect(before.each).toEqual(before.original)
  expect(Object.keys(Option.getOrThrow(before.each))).toEqual(["a", "b"])
  expect(before.empty).toEqual(Option.some({}))
  const stopped = Result.getOrThrow(sim.interrupt())
  expect(Selection.option(selection, stopped.snapshot)).toEqual(
    Option.some({
      each: Option.none(),
      original: Option.none(),
      empty: Option.none(),
    }),
  )
  expect(() => Query.each(live).run(Query.snapshotArgs(parent, stopped.snapshot))).toThrow(
    "StrictEachReadRequiresMountedSite",
  )
})

it.effect("clientForChart associates exact root and child objects and refuses same-name alternatives", () =>
  Effect.gen(function* () {
    yield* direct.register()
    yield* forward.register()
    yield* parent.register()
    const driver = yield* Engine.StatechartEngine
    let reads = 0
    const counted: Engine.StatechartEngine["Service"] = {
      ...driver,
      snapshot: (name, id) =>
        Effect.suspend(() => {
          reads++
          return driver.snapshot(name, id)
        }),
    }
    const factory = yield* Effect.provideService(parent.client, Engine.StatechartEngine, counted)
    const client = factory(Statechart.id("family"))
    yield* client.start()
    const frame = yield* client.snapshot
    expect(Option.getOrThrow(Statechart.clientForChart(parent, client))).toBe(client)
    expect(Statechart.clientForChart(direct, client)).toEqual(Option.none())
    const single = yield* client.child(direct, frame)
    expect(
      Statechart.clientForChart(sameName, single),
      "clientForChart must reject a same-name child chart",
    ).toEqual(Option.none())
    expect(Option.getOrThrow(Statechart.clientForChart(direct, single))).toBe(single)
    for (const handle of [
      Option.getOrThrow(yield* client.childOption(named, frame)),
      yield* client.child(live, "a", frame),
      Option.getOrThrow(yield* client.childOption(fixed, "c", frame)),
    ]) {
      expect(Option.getOrThrow(Statechart.clientForChart(direct, handle))).toBe(handle)
      expect(Statechart.clientForChart(sameName, handle)).toEqual(Option.none())
      expect(handle).not.toHaveProperty("start")
    }
    for (const handle of [
      yield* client.child(contract, frame),
      Option.getOrThrow(yield* client.childOption(promised, frame)),
      yield* client.child(roster, "e", frame),
      Option.getOrThrow(yield* client.childOption(cohort, "g", frame)),
    ]) {
      expect(Option.getOrThrow(Statechart.clientForChart(forward, handle))).toBe(handle)
      expect(Statechart.clientForChart(direct, handle)).toEqual(Option.none())
    }
    reads = 0
    expect(yield* client.childOption(live, "missing", frame)).toEqual(Option.none())
    expect((yield* client.children(empty, frame)).size).toBe(0)
    for (const site of [live, fixed]) {
      const handles = yield* client.children(site, frame)
      expect(handles.size).toBe(2)
      for (const handle of handles.values()) {
        expect(Option.getOrThrow(Statechart.clientForChart(direct, handle))).toBe(handle)
        expect(Statechart.clientForChart(sameName, handle)).toEqual(Option.none())
      }
    }
    expect(reads).toBe(0)
    for (const site of [roster, cohort]) {
      const before = reads
      const handles = yield* client.children(site, frame)
      expect(reads - before).toBe(1)
      expect(handles.size).toBe(2)
      for (const handle of handles.values()) {
        expect(Option.getOrThrow(Statechart.clientForChart(forward, handle))).toBe(handle)
        expect(Statechart.clientForChart(direct, handle)).toEqual(Option.none())
      }
    }
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const plain = Resource.make("Plain", { key: Schema.String, resource: Schema.String })
const priority = Resource.make("Priority", { key: Schema.String, resource: Schema.String }).classify(
  Resource.ServiceClass.make(["urgent", "routine"]),
)

it("reports every missing and unexpected discipline before compilation can stop at the first", () => {
  const options = { discipline: Resource.Discipline.fifo }
  const extras = { capacity: 1 }
  const rules = Rules.of<typeof Supply>()
  class Supply extends State.Atomic<Supply>()("Supply") {
    static rules = rules(this, ({ provide }) => [provide(priority, options), provide(plain, extras)])
  }
  Reflect.deleteProperty(options, "discipline")
  Object.assign(extras, { discipline: Resource.Discipline.strictPriority })
  expect(() => {
    Statechart.make(Supply)
  }).toThrow(
    expect.objectContaining({
      context: [
        { _tag: "ResourceProviderDisciplineRequired", path: "", detail: "Priority" },
        { _tag: "UnclassifiedProviderCannotTakeDiscipline", path: "", detail: "Plain" },
      ],
    }),
  )
})

it("allows zero overtakes and rejects non-natural or unsafe limits even from dynamic declarations", () => {
  for (const maximumOvertakes of [0, 3, -1, 1.1, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const rules = Rules.of<typeof Supply>()
    class Supply extends State.Atomic<Supply>()("Supply") {
      static rules = rules(this, ({ provide }) => [
        provide(priority, { discipline: { _tag: "boundedPriority", maximumOvertakes } }),
      ])
    }
    const valid = maximumOvertakes === 0 || maximumOvertakes === 3
    const closes = () => {
      try {
        Statechart.make(Supply)
        return true
      } catch (error) {
        if (!/InvalidResourceDiscipline.*Priority/.test(String(error))) throw error
        return false
      }
    }
    expect(closes()).toBe(valid)
  }
})

it("rechecks listener coverage in the compiled graph without evaluating user code", () => {
  const Sent = Schema.TaggedStruct("Sent", {})
  const Raised = Schema.TaggedStruct("Raised", {})
  const Unknown = Schema.TaggedStruct("Unknown", {})
  const sends = [Sent]
  const Watch = Activity.make("Watch", { success: Schema.Never, sends })
  const rules = Rules.of<typeof Consumer>()
  class Consumer extends State.Atomic<Consumer>()("Consumer") {
    static rules = rules(this, ({ invoke, on, entry }) => [
      invoke(Watch),
      entry().raise(Raised),
      on(Sent).when((): boolean => {
        throw Error("must not run")
      }),
      on(Raised),
    ])
  }
  const chart = Statechart.make(Consumer)
  // Closure has already compiled the original declarations. Later edits cannot change that program.
  const action = model(chart)
    .rules.get(Consumer)
    ?.find((row) => row.phase === "entry")?.actions[0]
  if (!action) throw Error("Expected entry action")
  action.ref = Unknown
  Object.assign(sends, { 0: Unknown })
  expect(issues(chart)).toEqual([])
  expect(() => assemble(Consumer, [])).toThrow(/ActivitySendNeedsListener.*Unknown/)
  class Broken extends State.Atomic<Broken>()("Broken") {
    static rules = Rules.of<typeof Broken>()(this, ({ entry }) => [entry().raise(Unknown)])
  }
  expect(() => assemble(Broken, [])).toThrow(/RaisedEventNeedsListener.*Unknown/)
})
