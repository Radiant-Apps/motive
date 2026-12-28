import { describe, expect, it } from "@effect/vitest"
import { HistoryDefault, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { compile, ruleDigest } from "@radiantops/motive/driver"
import { DateTime, Effect, Result, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import {
  BatchChart,
  branchWitness,
  Decide,
  LoanChart,
  registerBatch,
  Reset,
  SessionChart,
  Settle,
} from "../../motive/fixtures/Branches.js"
import * as DiagramModel from "../src/DiagramModel.js"
import * as ReadModel from "../src/ReadModel.js"

const traced = StatechartEngine.layerMemoryWith({ trace: true })
const ok = Result.getOrThrow

/** Start one machine, send it each event and read back the steps it saved. */
const saved = <E, R>(
  chartName: string,
  register: Effect.Effect<unknown, E, R>,
  events: readonly { readonly _tag: string }[],
) =>
  Effect.gen(function* () {
    yield* register
    const engine = yield* StatechartEngine.StatechartEngine
    const instanceId = Statechart.id("one")
    yield* engine.start(chartName, instanceId)
    for (const event of events) yield* engine.send(chartName, instanceId, event)
    const { entries } = yield* engine.timeline(chartName, instanceId)
    return entries.map((row) => ReadModel.inspectStepRow({ chartName, instanceId }, row))
  }).pipe(Effect.scoped, Effect.provide(traced))
const lend = (events: readonly { readonly _tag: string }[]) =>
  saved(LoanChart.name, LoanChart.register(), events)

function inspect(model: ReadModel.StatechartReadModel, selected: ReadModel.InspectStepRow) {
  return ReadModel.projectInspection({
    model,
    selected,
    armingRows: [],
    referenceTime: DateTime.makeUnsafe(0),
  })
}
const position = (model: ReadModel.StatechartReadModel, row: ReadModel.InspectStepRow) =>
  ReadModel.projectMacrostepPosition({
    model,
    row,
    selectedSeq: row.seq,
    retainedStartSeq: 1,
    coherentHeadSeq: row.seq,
  })
const signals = (model: ReadModel.StatechartReadModel, row: ReadModel.InspectStepRow) =>
  ok(
    DiagramModel.projectSelectedSignals(
      ok(DiagramModel.buildSemanticIndex(model)),
      ok(ReadModel.projectSelectedMacrostep(row, model)),
    ),
  )

describe("The branch of a match that ran", () => {
  const model = ReadModel.projectStatechart(LoanChart.name, ReadModel.exportStatechart(LoanChart))

  it.effect("names the branch, its targets and its own actions on every step", () =>
    Effect.gen(function* () {
      const rows = yield* lend(branchWitness.map(({ event }) => event))
      for (const [i, { winners }] of branchWitness.entries()) {
        const { selected, views } = ok(inspect(model, rows[i + 1]!))
        expect(selected.matchesChart).toBe(true)
        const named = views.step.microsteps.map((step) =>
          step.transitions.map(({ transition, branch }) =>
            [transition.identity.traceId, ...(branch === undefined ? [] : [branch])].join("/"),
          ),
        )
        expect(named).toEqual(winners)
        expect(signals(model, rows[i + 1]!).executed).toHaveLength(new Set(named.flat()).size)
      }
      // Both branches of Settle enter the same states and take different input.
      const settled = [rows.at(-1)!, rows.at(-3)!].map(
        (row) => ok(inspect(model, row)).views.step.microsteps[0]!.transitions[0]!,
      )
      expect(settled.map(({ targets }) => targets.map(({ path }) => path))).toEqual([
        ["Request.Approved"],
        ["Request.Approved"],
      ])
      expect(settled.map(({ actions }) => actions.map(({ ref }) => ref))).toEqual([
        ["Request.Open#1/arm/0/action/0"],
        ["Request.Open#1/arm/1/action/0"],
      ])
      const stayed = ok(inspect(model, rows[1]!)).views.step
      expect(stayed.microsteps[0]!.transitions[0]).toMatchObject({ branch: 1, targets: [] })
      expect(ok(position(model, rows[1]!)).outcome._tag).toBe("Stayed")
    }),
  )

  it.effect("lists each branch as a candidate and marks only the one that ran", () =>
    Effect.gen(function* () {
      const rows = yield* lend([Decide.make({ amount: 5 }), Reset.make({})])
      const listed = (row: ReadModel.InspectStepRow) =>
        ok(ReadModel.projectStepCandidates(row, model)).map(({ sourcePath, branch, targets, selected }) => [
          sourcePath,
          branch,
          targets.map(({ path }) => path).join(),
          selected,
        ])
      expect(listed(rows[1]!)).toEqual([
        ["Request.Open", 0, "Request.Approved", true],
        ["Request.Open", 1, "Request.Rejected", false],
        ["Ledger", 0, "", true],
        ["Ledger", 1, "", false],
        ["Ledger", 2, "", false],
      ])
      expect(listed(rows[2]!)).toEqual([["Request.Approved", undefined, "Request.Open", true]])
    }),
  )

  it.effect("counts visits for each branch", () =>
    Effect.gen(function* () {
      const events = [
        Decide.make({ amount: 5 }),
        Reset.make({}),
        Decide.make({ amount: 6 }),
        Reset.make({}),
      ]
      const rows = yield* lend([...events, Decide.make({ amount: 500 })])
      const { transitions } = ok(
        ReadModel.projectTemporalIndex({ model, rows, retainedStartSeq: 1, coherentHeadSeq: 6 }),
      )
      expect(transitions["Request.Open#0"]).toEqual(
        new ReadModel.TemporalFact({ count: 3, latestSeq: 6, branches: { "0": 2, "1": 1 } }),
      )
      expect(transitions["Request.Approved#0"]).not.toHaveProperty("branches")
    }),
  )

  /** Start a chart whose own work moves it, and read back its steps. */
  const worked = <E, R>(chartName: string, register: Effect.Effect<unknown, E, R>, seq: number) =>
    Effect.gen(function* () {
      yield* register
      const engine = yield* StatechartEngine.StatechartEngine
      const instanceId = Statechart.id("one")
      yield* engine.start(chartName, instanceId)
      yield* TestClock.adjust(101)
      yield* engine.changes(chartName, instanceId).pipe(
        Stream.filter(({ snapshot }) => snapshot.seq >= seq),
        Stream.runHead,
      )
      const { entries } = yield* engine.timeline(chartName, instanceId)
      return entries.map((row) => ReadModel.inspectStepRow({ chartName, instanceId }, row))
    }).pipe(Effect.scoped, Effect.provide(traced))

  it.effect("reads the branches that a timer, an activity and a child chose", () =>
    Effect.gen(function* () {
      const batch = ReadModel.projectStatechart(BatchChart)
      const rows = yield* worked(BatchChart.name, registerBatch, 4)
      const steps = rows.map((row) => ok(inspect(batch, row)))
      expect(steps.every(({ selected }) => selected.matchesChart)).toBe(true)
      expect(
        steps.flatMap(({ views }) =>
          views.step.microsteps.flatMap(({ transitions }) =>
            transitions.map(({ branch, targets }) => [branch, targets[0]?.path]),
          ),
        ),
      ).toEqual([
        [1, "Writing"],
        [0, "Delegating"],
        [1, "Ready"],
      ])
    }),
  )

  it.effect("shows an escalation alone, and never the branch another region had ready", () =>
    Effect.gen(function* () {
      const session = ReadModel.projectStatechart(SessionChart)
      const register = SessionChart.register({
        activities: { Call: () => Effect.fail("stop") },
        emits: { Audited: () => Effect.void },
      })
      const row = (yield* worked(SessionChart.name, register, 2))[1]!
      const { selected, views } = ok(inspect(session, row))
      expect(selected.matchesChart).toBe(true)
      expect(views.step.microsteps[0]!.transitions).toMatchObject([
        { transition: { identity: { traceId: "Left#0" } }, branch: 0, movement: "Escalate", targets: [] },
      ])
      expect(views.step.candidates.map(({ movement }) => movement)).toEqual([
        "Escalate",
        "Stay",
        "Stay",
        "Move",
      ])
      // Neither a peer beside it nor a machine that kept running fits an escalation.
      const [failed, ...rest] = row.trace
      const peer = { source: 3, position: 0, branch: 1 }
      for (const other of [
        { ...row, trace: [{ ...failed!, winners: [...failed!.winners, peer] }, ...rest] },
        { ...row, snapshot: { ...row.snapshot, _tag: "Running" } },
      ])
        expect(ok(ReadModel.projectSelectedMacrostep(other, session)).matchesChart).toBe(false)
    }),
  )

  const Resume = Schema.TaggedStruct("Resume", { fresh: Schema.Boolean })
  const Pause = Schema.TaggedStruct("Pause", {})
  const Move = Schema.TaggedStruct("Move", {})
  it.effect("accepts the states that a bookmark restores", () =>
    Effect.gen(function* () {
      const rules = Rules.of<typeof Desk>()
      class Desk extends State.Compound<Desk>()("Desk") {
        static states = States.make(() => [Away, Working])
      }
      class Away extends State.Atomic<Away>()("Away") {
        static rules = rules(this, ({ on }) => [
          on(Resume, ({ match }) =>
            match
              .when(
                ({ event }) => event.fresh,
                (then) => then(Working),
              )
              .orElse((then) => then(Last)),
          ),
        ])
      }
      class Working extends State.Compound<Working>()("Working") {
        static states = States.make(() => [First, Second, Last])
        static rules = rules(this, ({ on }) => [on(Pause, Away)])
      }
      class First extends State.Atomic<First>()("First") {
        static rules = rules(this, ({ on }) => [on(Move, Second)])
      }
      class Second extends State.Atomic<Second>()("Second") {}
      class Last extends State.DeepHistory()("Last") {
        static default = HistoryDefault.make(this, () => First)
      }
      const chart = Statechart.make(Desk, { accepts: [Resume, Pause, Move] })
      const desk = ReadModel.projectStatechart(chart)
      const again = Resume.make({ fresh: false })
      const rows = yield* saved(chart.name, chart.register(), [again, Move.make({}), Pause.make({}), again])
      for (const [row, leaf] of [
        [rows[1]!, "Working.First"],
        [rows[4]!, "Working.Second"],
      ] as const) {
        const { selected } = ok(inspect(desk, row))
        expect(selected.microsteps[0]!.transitions).toEqual([{ traceId: "Away#0", branch: 1 }])
        expect(selected.configuration.at(-1)).toBe(leaf)
      }
    }),
  )
})

describe("A step from another version of the chart", () => {
  const Submit = Schema.TaggedStruct("Submit", { urgent: Schema.Boolean })
  const Close = Schema.TaggedStruct("Close", {})
  const Audited = Schema.TaggedStruct("Audited", {})
  // The first version saved the steps. Each of the others edits its only rule.
  function desk(version: "first" | "rule" | "branch" | "event" | "plain") {
    const rules = Rules.of<typeof Desk>()
    class Desk extends State.Compound<Desk>()("Desk") {
      static states = States.make(() => [Draft, Review, FastTrack])
    }
    class Draft extends State.Atomic<Draft>()("Draft") {
      static rules = rules(this, ({ on }) => {
        const first = on(Submit, ({ match }) =>
          match
            .when(
              ({ event }) => event.urgent,
              (then) => then(FastTrack),
            )
            .orElse((then) => then(Review)),
        )
        if (version === "rule") return [on(Submit, FastTrack).when(({ event }) => event.urgent), first]
        if (version === "branch")
          return [
            on(Submit, ({ match }) =>
              match
                .when(
                  ({ meta }) => meta.seq > 100,
                  (then) => then(Review),
                )
                .when(
                  ({ event }) => event.urgent,
                  (then) => then(FastTrack),
                )
                .orElse((then) => then(Review)),
            ),
          ]
        if (version === "event") return [on(Close, Review)]
        if (version === "plain") return [on(Submit, Review)]
        return [first]
      })
    }
    class Review extends State.Atomic<Review>()("Review") {
      static rules = rules(this, ({ entry }) => [entry().emit(Audited)])
    }
    class FastTrack extends State.Atomic<FastTrack>()("FastTrack") {
      static rules = rules(this, ({ on }) => [on(Submit), on(Close, Draft)])
    }
    return Statechart.make(Desk, { accepts: [Submit, Close] })
  }
  /** The same states with a new one before them, so every number moves. */
  function shifted() {
    const rules = Rules.of<typeof Desk>()
    class Desk extends State.Compound<Desk>()("Desk") {
      static states = States.make(() => [Queued, Draft, Review, FastTrack])
    }
    class Queued extends State.Atomic<Queued>()("Queued") {}
    class Draft extends State.Atomic<Draft>()("Draft") {
      static rules = rules(this, ({ on }) => [on(Submit, Review)])
    }
    class Review extends State.Atomic<Review>()("Review") {}
    class FastTrack extends State.Atomic<FastTrack>()("FastTrack") {
      static rules = rules(this, ({ on }) => [on(Submit), on(Close, Draft)])
    }
    return Statechart.make(Desk, { accepts: [Submit, Close] })
  }
  const steps = saved("Desk", desk("first").register({ emits: { Audited: () => Effect.void } }), [
    Submit.make({ urgent: false }),
  ])

  it.effect("says so, and names no rule or action, when the rule cannot have entered its states", () =>
    Effect.gen(function* () {
      const row = (yield* steps)[1]!
      expect(ok(inspect(ReadModel.projectStatechart(desk("first")), row)).selected.matchesChart).toBe(true)
      for (const version of ["rule", "branch", "event", "plain"] as const) {
        const model = ReadModel.projectStatechart(desk(version))
        const { selected, views } = ok(inspect(model, row))
        expect(selected.matchesChart).toBe(false)
        // The states are stored by name and still agree, so the move is known.
        expect(selected.configuration).toEqual(["", "Review"])
        expect(ok(position(model, row)).outcome).toEqual({
          _tag: "Moved",
          sourceLeaf: "Draft",
          targetLeaf: "Review",
        })
        expect(views.step.candidates).toEqual([])
        expect(views.step.microsteps).toMatchObject([
          { exited: [{ actions: [] }], transitions: [], entered: [{ actions: [] }] },
        ])
        const drawn = signals(model, row)
        expect(drawn.executed).toEqual([])
        expect(drawn.entered.map(({ value }) => value)).toEqual(["state:Review"])
        expect(ReadModel.projectStepCandidates(row, model)).toMatchObject({
          failure: { reason: "ChartMismatch", seq: 2 },
        })
        const { transitions, states } = ok(
          ReadModel.projectTemporalIndex({
            model,
            rows: yield* steps,
            retainedStartSeq: 1,
            coherentHeadSeq: 2,
          }),
        )
        expect(transitions).toEqual({})
        expect(states.Review?.count).toBe(1)
      }
    }),
  )

  it.effect("does not name a branch whose tag is another event", () =>
    Effect.gen(function* () {
      const Credit = Schema.TaggedStruct("Credit", {})
      const Debit = Schema.TaggedStruct("Debit", {})
      const book = (edited: boolean) => {
        const rules = Rules.of<typeof Book>()
        class Book extends State.Atomic<Book>()("Book") {
          // Every branch stays, so the entered states cannot tell them apart.
          static rules = rules(this, ({ on }) =>
            edited
              ? [
                  on([Credit, Debit], ({ match }) =>
                    match
                      .tag("Debit", (then) => then())
                      .tag("Credit", (then) => then())
                      .exhaustive(),
                  ),
                ]
              : [
                  on([Credit, Debit], ({ match }) =>
                    match
                      .tag("Credit", (then) => then())
                      .tag("Debit", (then) => then())
                      .exhaustive(),
                  ),
                ],
          )
        }
        return Statechart.make(Book, { accepts: [Credit, Debit] })
      }
      const [, row] = yield* saved("Book", book(false).register(), [Credit.make({})])
      const read = (edited: boolean) =>
        ok(ReadModel.projectSelectedMacrostep(row!, ReadModel.projectStatechart(book(edited))))
      expect(read(false).microsteps[0]!.transitions).toEqual([{ traceId: "#0", branch: 0 }])
      expect(read(true)).toMatchObject({ matchesChart: false, microsteps: [{ transitions: [] }] })
    }),
  )

  it.effect("does not show a supplier that a later chart adds", () =>
    Effect.gen(function* () {
      const Go = Schema.TaggedStruct("Go", {})
      const road = (supplied: boolean) => {
        const rules = Rules.of<typeof Road>()
        class Road extends State.Compound<Road>()("Road") {
          static states = States.make(() => [Start, End])
        }
        class Start extends State.Atomic<Start>()("Start") {
          static rules = rules(this, ({ on }) => [supplied ? on(Go, End, () => ({ n: 1 })) : on(Go, End)])
        }
        class End extends State.Atomic<End>()("End", {
          n: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
        }) {}
        return Statechart.make(Road, { accepts: [Go] })
      }
      const chart = road(false)
      const [, row] = yield* saved("Road", chart.register(), [Go.make({})])
      const read = (supplied: boolean) =>
        ok(
          inspect(ReadModel.projectStatechart(road(supplied)), {
            ...row!,
            // The databases save this beside the step.
            rules: ruleDigest(compile(chart)),
          }),
        )
      const own = read(false)
      expect(own.selected.matchesChart).toBe(true)
      expect(own.views.step.microsteps[0]!.transitions[0]!.targets[0]!.propsRef).toBeUndefined()
      const later = read(true)
      expect(later.selected.matchesChart).toBe(false)
      expect(later.views.step.microsteps[0]!.transitions).toEqual([])
    }),
  )

  it.effect("fails when the state numbers now name other states", () =>
    Effect.gen(function* () {
      const model = ReadModel.projectStatechart(shifted())
      for (const row of yield* steps)
        for (const result of [
          inspect(model, row),
          position(model, row),
          ReadModel.projectSelectedMacrostep(row, model),
          ReadModel.projectStepCandidates(row, model),
        ])
          expect(result).toMatchObject({ failure: { reason: "ChartMismatch", seq: row.seq } })
    }),
  )
})

it.effect("draws no branch for a match when only its rule is recorded", () =>
  Effect.gen(function* () {
    const model = ReadModel.projectStatechart(LoanChart)
    const [, row] = yield* lend([Settle.make({ rush: true })])
    const [first, ...rest] = row!.trace
    const trace = [{ ...first!, winners: [{ source: 2, position: 1 }] }, ...rest]
    const { selected } = ok(inspect(model, { ...row!, trace }))
    expect(selected.matchesChart).toBe(false)
    expect(selected.microsteps.flatMap(({ transitions }) => transitions)).toEqual([])
  }),
)
