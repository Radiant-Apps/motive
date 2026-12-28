import { expect, it } from "@effect/vitest"
import { DateTime, Effect, Layer, Option, Result, Schedule, Schema } from "effect"
import {
  Activity,
  Component,
  Migration,
  Namespace,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  type StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import { compile, Engine, Identity } from "@radiantops/motive/driver"
import * as ReadModel from "../src/ReadModel.js"

type Charts = Layer.Layer<never, Engine.RegisterError, StatechartEngine.StatechartEngine>
interface Run {
  /** Short, because it begins the names of tables. */
  readonly name: string
  readonly trace: boolean
}
/** An engine that runs these charts. */
export type Host<E, R = never> = (
  charts: Charts,
  run: Run,
) => Layer.Layer<StatechartEngine.StatechartEngine | R, E>
/** Whether an engine saves which work the result of an Activity came from. */
export interface Saves {
  readonly work: boolean
}

export const until = (chartName: string, instanceId: string, reached: number) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    engine
      .snapshot(chartName, instanceId)
      .pipe(
        Effect.repeat({ until: ({ seq }) => seq >= reached, schedule: Schedule.spaced("5 millis") }),
        Effect.timeout("10 seconds"),
      ),
  )
export const saved = (chartName: string, instanceId: string) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { entries } = yield* engine.timeline(chartName, instanceId)
    return entries.map((row) => ReadModel.inspectStepRow({ chartName, instanceId }, row))
  })
export const inspect = (model: ReadModel.StatechartReadModel, selected: ReadModel.InspectStepRow) =>
  Result.getOrThrow(
    ReadModel.projectInspection({
      model,
      selected,
      armingRows: [],
      referenceTime: DateTime.makeUnsafe(0),
    }),
  )
/** The cause that the list of steps shows, and the inspector with it. */
export function causeOf(model: ReadModel.StatechartReadModel, row: ReadModel.InspectStepRow) {
  const { cause } = Result.getOrThrow(
    ReadModel.projectMacrostepPosition({
      row,
      model,
      selectedSeq: row.seq,
      retainedStartSeq: 1,
      coherentHeadSeq: row.seq,
    }),
  )
  expect(inspect(model, row).views.step.causeKind).toEqual(cause)
  return cause
}
/** The same step with one more piece of work beside the first. */
function crowded(row: ReadModel.InspectStepRow, kind: "activities" | "children", fields: object) {
  const members = row.snapshot[kind] as readonly object[]
  return { ...row, snapshot: { ...row.snapshot, [kind]: [{ ...members[0], ...fields }, ...members] } }
}
export const untraced = (row: ReadModel.InspectStepRow) => ({ ...row, trace: [] })
/** The same chart, exported before the digest was. */
export function undated(chart: Parameters<typeof ReadModel.exportStatechart>[0]) {
  const { rules: _digest, ...document } = ReadModel.exportStatechart(chart)
  return Result.getOrThrow(ReadModel.decodeStatechart(chart.name, document))
}

// These commands have the name of an event of the engine, or start like one.
const Rings = Schema.TaggedStruct("Timer", {})
const ReleaseHold = Schema.TaggedStruct("ReleaseHold", {})
const Cancel = Schema.TaggedStruct("Cancel", {})
const Ready = Schema.TaggedStruct("Ready", {})
const Smell = Schema.TaggedStruct("Smell", {})
const Again = Retry.make("Again")
const Egg = Timer.relative("Egg")

function stove({ namespace }: Component.Context) {
  const local = namespace([Ready, Smell])
  const Cook = Activity.make("Cook", {
    success: Schema.Void,
    error: Schema.String,
    sends: [local.Ready],
    emits: [local.Smell],
  })
  class Stove extends State.Atomic<Stove>()("Stove") {
    static rules = Rules.of<typeof Stove>()(this, ({ invoke, on }) => [
      invoke(Cook).retry(Again),
      on(Cook.Done),
      on(Cook.Error),
      on(local.Ready),
    ])
  }
  const cook = Cook.of(({ send, emit }) =>
    Effect.gen(function* () {
      if ((yield* Engine.CurrentAttempt) > 1) return
      yield* send(local.Ready)
      yield* emit(local.Smell)
      return yield* Effect.fail("cold")
    }),
  )
  return { Stove, cook }
}
let made: ReturnType<typeof stove>
const Stove = Component.make((context) => (made = stove(context)).Stove)
const { cook } = made!

class Kitchen extends State.Compound<Kitchen>()("Kitchen") {
  static states = States.make(() => [Waiting, Cooking])
  static rules = Rules.of<typeof Kitchen>()(this, ({ on }) => [on(Rings), on(ReleaseHold), on(Cancel)])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = Rules.of<typeof Kitchen>()(this, ({ arm, on }) => [arm(Egg), on(Egg.Done, Cooking)])
}
class Cooking extends Stove.as<Cooking>()("Cooking") {}
const kitchen = Statechart.make(Kitchen, { accepts: [Rings, ReleaseHold, Cancel] })
const retries = { Again: () => ({ times: 1, schedule: Schedule.spaced("1 milli") }) }

// A child that fails once, alone and as the member of a family.
const Trip = Timer.relative("Trip")
class Runner extends State.Compound<Runner>()("Runner") {
  static states = States.make(() => [Running, Fallen])
}
class Running extends State.Atomic<Running>()("Running") {
  static rules = Rules.of<typeof Runner>()(this, ({ arm, on }) => [
    arm(Trip),
    on(Trip.Done, Fallen, () => "fell"),
  ])
}
class Fallen extends State.Error<Fallen>()("Fallen", Schema.String) {}
const runner = Statechart.make(Runner)
const Runners = runner.each("Runners")
class Solo extends State.Atomic<Solo>()("Solo") {
  static rules = Rules.of<typeof Solo>()(this, ({ spawn, on }) => [
    spawn(runner).retry(Again),
    on(runner.Error),
  ])
}
class Team extends State.Atomic<Team>()("Team") {
  static rules = Rules.of<typeof Team>()(this, ({ spawn, on }) => [
    spawn(Runners, () => ["ada"]).retry(Again),
    on(Runners.MemberError),
  ])
}
const solo = Statechart.make(Solo)
const team = Statechart.make(Team)

// All of them can be the name or the shape of what an engine saves itself.
const Migrate = Schema.TaggedStruct("Migrate", {
  migrationId: Schema.String,
  sourceSeq: Schema.Int,
  epoch: Schema.String,
})
const upgrade = (sourceSeq: number) => Migrate.make({ migrationId: "ledger", sourceSeq, epoch: "week1" })
const Outcome = Schema.TaggedStruct("Outcome", { mountId: Schema.String })
const Minutes = Schema.TaggedStruct("Timer", { minutes: Schema.Int })
const Plain = [
  Schema.TaggedStruct("Retry", {}),
  Schema.TaggedStruct("WaitRetry", {}),
  Schema.TaggedStruct("ChildEmit", {}),
  Schema.TaggedStruct("Ready", {}),
  Schema.TaggedStruct("Publish", {}),
  Schema.TaggedStruct("Expire", {}),
] as const
const Alarm = Timer.relative("Alarm")
class Project extends State.Compound<Project>()("Project") {
  static states = States.make(() => [Planned, Closed])
}
class Planned extends State.Atomic<Planned>()("Planned") {
  static rules = Rules.of<typeof Project>()(this, ({ arm, on }) => [
    arm(Alarm),
    on(Alarm.Done),
    on(Migrate),
    on(Outcome),
    on(Minutes),
    ...Plain.map((command) => on(command)),
    on(Cancel, Closed),
  ])
}
class Closed extends State.Done<Closed>()("Closed") {}
const project = Statechart.make(Project, { accepts: [Migrate, Outcome, Minutes, ...Plain, Cancel] })

// The end of a family as a whole. The only job of the first one fails.
const Charge = Activity.make("Charge", { success: Schema.Void, error: Schema.String })
const Jobs = Charge.batch("Jobs")
const Round = Activity.make("Round", { success: Schema.Void })
const Rounds = Round.each("Rounds")
class Shift extends State.Compound<Shift>()("Shift") {
  static states = States.make(() => [Charging, Walking])
}
class Charging extends State.Atomic<Charging>()("Charging") {
  static rules = Rules.of<typeof Shift>()(this, ({ invoke, on }) => [
    invoke(Jobs, () => ["one"]),
    on(Jobs.Done, Walking),
  ])
}
class Walking extends State.Atomic<Walking>()("Walking") {
  static rules = Rules.of<typeof Shift>()(this, ({ invoke, on }) => [
    invoke(Rounds, () => ["one"]),
    on(Rounds.Settled),
  ])
}
const shift = Statechart.make(Shift)

// A stable ID is not a rule. So these two charts have the same digest, although
// each gives the ID of one state to the other.
const lost = { success: Schema.Void, error: Schema.String }
const Lookup = Activity.make("Lookup", lost).as("Fetch")
const Browse = Activity.make("Browse", lost).as("Fetch")
function search(east: string, west: string) {
  const rules = Rules.of<typeof Search>()
  class Search extends State.Compound<Search>()("Search") {
    static states = States.make(() => [East, West, Found])
  }
  class East extends State.Atomic<East>()("East") {
    static stableId = east
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Lookup).retry(Again),
      on(Lookup.Done, Found),
      on(Lookup.Error),
    ])
  }
  class West extends State.Atomic<West>()("West") {
    static stableId = west
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Browse).retry(Again),
      on(Browse.Done, Found),
      on(Browse.Error),
    ])
  }
  class Found extends State.Done<Found>()("Found") {}
  return Statechart.make(Search)
}
const searched = search("one", "two")
const lookup = Effect.flatMap(Engine.CurrentAttempt, (attempt) =>
  attempt > 1 ? Effect.void : Effect.fail("lost"),
)

// A schema is not a rule either, so the digest does not say what an Activity publishes.
const Sheet = Resource.make("Sheet", { key: Schema.String, resource: Schema.String })
const Publish = Schema.TaggedStruct("Publish", {})
const Published = Schema.TaggedStruct("Published", {})
const print = (publishes: boolean) =>
  Activity.make("Print", { success: Schema.Struct({ sheet: publishes ? Sheet.Output : Schema.String }) })
function press(publishes: boolean) {
  const Print = print(publishes)
  class Press extends State.Atomic<Press>()("Press") {
    static rules = Rules.of<typeof Press>()(this, ({ provide, invoke, on }) => [
      provide(Sheet),
      invoke(Print),
      on(Print.Done),
      on(Print.Error),
      on(Publish),
      on(Published),
    ])
  }
  return Statechart.make(Press, { accepts: [Publish, Published] })
}
/** The same without the two commands. */
function quiet(publishes: boolean) {
  const Print = print(publishes)
  class Quiet extends State.Atomic<Quiet>()("Quiet") {
    static rules = Rules.of<typeof Quiet>()(this, ({ provide, invoke, on }) => [
      provide(Sheet),
      invoke(Print),
      on(Print.Done),
      on(Print.Error),
    ])
  }
  return Statechart.make(Quiet)
}
const [loud, still] = [press(true), quiet(true)]
const printing = { activities: { Print: () => Effect.succeed({ sheet: "one" }) } }
const store = Sheet.toLayer(
  Sheet.of({
    prepare: () => Effect.succeed("sheet"),
    abandon: () => Effect.void,
    settle: () => Effect.void,
  }),
)

// A machine that ends with an error that is not JSON.
const Burn = Schema.TaggedStruct("Burn", {})
class Oven extends State.Compound<Oven>()("Oven") {
  static states = States.make(() => [Lit, Broken])
}
class Lit extends State.Atomic<Lit>()("Lit") {
  static rules = Rules.of<typeof Oven>()(this, ({ on }) => [on(Burn, Broken, () => 7n)])
}
class Broken extends State.Error<Broken>()("Broken", Schema.BigInt) {}
const oven = Statechart.make(Oven, { accepts: [Burn] })

// A child that ends with whatever its Activity dies with.
const Labour = Activity.make("Labour", { success: Schema.Void })
class Worker extends State.Atomic<Worker>()("Worker") {
  static rules = Rules.of<typeof Worker>()(this, ({ invoke, on }) => [invoke(Labour), on(Labour.Done)])
}
const worker = Statechart.make(Worker)
class Site extends State.Atomic<Site>()("Site") {
  static rules = Rules.of<typeof Site>()(this, ({ spawn, on }) => [spawn(worker), on(worker.Defect)])
}
const site = Statechart.make(Site)
export const failing = (defect: unknown) =>
  Layer.mergeAll(worker.toLayer({ activities: { Labour: () => Effect.die(defect) } }), site.toLayer())
/** Read the last step of the child. It is started only the first time. */
export const failure = Effect.fnUntraced(function* (id: string) {
  const engine = yield* Engine.StatechartEngine
  yield* engine.start(site.name, id)
  const { children } = yield* until(site.name, id, 2)
  const rows = yield* saved(worker.name, Identity.child(children[0]!))
  return rows.at(-1)!.snapshot
})

// Three versions of one chart: the second has another timer, the third none.
const Rang = Timer.relative("Old")
const Rung = Timer.relative("New")
const Phone = Namespace.make("Phone", [Rings])
class First extends State.Atomic<First>()("Clock") {
  static rules = Rules.of<typeof First>()(this, ({ arm, on }) => [
    arm(Rang),
    on(Rang.Done),
    on(Phone.Timer),
  ])
}
class Second extends State.Atomic<Second>()("Clock") {
  static rules = Rules.of<typeof Second>()(this, ({ arm, on }) => [arm(Rung), on(Rung.Done)])
}
class Third extends State.Atomic<Third>()("Clock") {}
const first = Statechart.make(First, { accepts: [Phone.Timer] })

export function stepCauses<E>(host: Host<E>, { work }: Saves) {
  const site = work ? { site: "Cooking.Cook" } : {}
  const start = { _tag: "External", tag: "Start" }
  // In this chart no rule runs in these three steps, so they have no trace.
  const silent = [
    { _tag: "Engine", event: "ActivityEmit", ...site },
    { _tag: "Engine", event: "WaitRetry", ...site },
    { _tag: "Engine", event: "Retry" },
  ]
  const uncertain = { _tag: "Uncertain", tag: "Timer" }
  const last = [
    { _tag: "External", tag: "ReleaseHold" },
    { _tag: "External", tag: "Cancel" },
    { _tag: "Interrupt", cancelled: false },
  ]
  const causes = {
    traced: [
      start,
      { _tag: "Timer", timerId: "Waiting.Egg" },
      { _tag: "External", tag: "Cooking/Ready" },
      ...silent,
      { _tag: "InvokeDone", invokeId: "Cooking.Cook" },
      { _tag: "External", tag: "Timer" },
      ...last,
    ],
    untraced: [
      start,
      uncertain,
      // An engine also has an event `Ready`, for an Activity that waits for a Resource.
      { _tag: "Uncertain", tag: "Ready" },
      ...silent,
      // The state has ended, and the Activity with it. So nothing confirms its place.
      { _tag: "Engine", event: "Outcome" },
      uncertain,
      ...last,
    ],
  }
  for (const trace of [true, false]) {
    const given = trace ? "with" : "without"
    it.live(`the cause of a step says no more than is saved ${given} a trace`, () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(kitchen.name, "one")
        yield* until(kitchen.name, "one", causes.traced.length - last.length - 1)
        for (const event of [Rings, ReleaseHold, Cancel])
          yield* engine.send(kitchen.name, "one", event.make({}))
        yield* engine.interrupt(kitchen.name, "one")
        const model = ReadModel.projectStatechart(kitchen)
        const rows = yield* saved(kitchen.name, "one")
        expect(rows.map((row) => row.rules)).toEqual(rows.map(() => model.rules))
        expect(rows.map((row) => causeOf(model, row))).toEqual(trace ? causes.traced : causes.untraced)
        // Another version of the chart could have had commands with these names.
        const [waiting, retry] = [rows[4]!, rows[5]!]
        expect(causeOf(model, { ...retry, rules: null })).toEqual({ _tag: "Uncertain", tag: "Retry" })
        const retryOf = (row: ReadModel.InspectStepRow) =>
          Option.map(inspect(model, row).selected.retry, ({ identity }) => identity)
        const identity = { _tag: "Activity", statePath: "Cooking", invokeId: "Cook" }
        expect(retryOf(waiting)).toEqual(Option.some(identity))
        // Of two that wait at once, only the delivery that Cluster saves tells which.
        const two = crowded(waiting, "activities", { ref: "another" })
        expect(retryOf(two)).toEqual(work ? Option.some(identity) : Option.none())
        expect(retryOf({ ...waiting, rules: null })).toEqual(Option.none())
      }).pipe(
        Effect.provide(
          host(
            kitchen.toLayer({
              activities: { Cook: cook },
              timers: { Egg: () => 1 },
              retries,
              emits: { Cooking: { Smell: () => Effect.void } },
            }),
            { name: "kitchen", trace },
          ),
          { local: true },
        ),
      ),
    )

    it.live(`a command that looks like an event of the engine stays a command ${given} a trace`, () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(project.name, "one")
        const commands = [
          upgrade(1),
          upgrade(1),
          Outcome.make({ mountId: compile(project).mounts[0]!.id }),
          Minutes.make({ minutes: 10 }),
          ...Plain.map((command) => command.make({})),
          Cancel.make({}),
        ]
        for (const command of commands) yield* engine.send(project.name, "one", command)
        const model = ReadModel.projectStatechart(project)
        const [begun, exact, ...rest] = (yield* saved(project.name, "one")).map((row) =>
          causeOf(model, row),
        )
        expect(begun).toEqual(start)
        // Only this one has every field of a migration at its place in the diary.
        expect(exact).toEqual({ _tag: trace ? "External" : "Uncertain", tag: "Migrate" })
        expect(rest).toEqual(commands.slice(1).map(({ _tag: tag }) => ({ _tag: "External", tag })))
      }).pipe(
        Effect.provide(
          host(project.toLayer({ timers: { Alarm: () => 3_600_000 } }), { name: "project", trace }),
          { local: true },
        ),
      ),
    )
  }

  it.live("the end of a whole family says nothing about how a member ended", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(shift.name, "one")
      yield* until(shift.name, "one", 3)
      const model = ReadModel.projectStatechart(shift)
      const rows = yield* saved(shift.name, "one")
      const outcome = { _tag: "Engine", event: "Outcome" }
      const ended = { ...outcome, site: "Walking.Rounds" }
      expect(rows.map((row) => causeOf(model, row))).toEqual([
        start,
        { ...outcome, site: "Charging.Jobs" },
        ended,
      ])
      // Only the second family is still there to confirm its place.
      expect(rows.map((row) => causeOf(model, untraced(row)))).toEqual([
        start,
        outcome,
        work ? ended : outcome,
      ])
    }).pipe(
      Effect.provide(
        host(
          shift.toLayer({
            activities: { Charge: () => Effect.fail("declined"), Round: () => Effect.void },
          }),
          { name: "shift", trace: true },
        ),
        { local: true },
      ),
    ),
  )

  it.live("the ID of some work names only what the step confirms", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(searched.name, "one")
      yield* until(searched.name, "one", 4)
      const rows = yield* saved(searched.name, "one")
      const swapped = ReadModel.projectStatechart(search("two", "one"))
      for (const model of [ReadModel.projectStatechart(searched), swapped]) {
        expect(rows.map((row) => row.rules)).toEqual(rows.map(() => model.rules))
        // Nothing ran in West.
        expect(rows.map((row) => causeOf(model, row))).toEqual([
          start,
          { _tag: "Engine", event: "WaitRetry", ...(work && { site: "East.Fetch" }) },
          { _tag: "Engine", event: "Retry" },
          { _tag: "Engine", event: "Outcome" },
        ])
      }
    }).pipe(
      Effect.provide(
        host(searched.toLayer({ activities: { Lookup: () => lookup, Browse: () => lookup }, retries }), {
          name: "search",
          trace: false,
        }),
        { local: true },
      ),
    ),
  )

  // The second model of each has a plain value where the Activity published one.
  for (const [name, charts, models, doubt] of [
    [
      loud.name,
      loud.toLayer(printing).pipe(Layer.provide(store)),
      [ReadModel.projectStatechart(loud), ReadModel.projectStatechart(press(false))],
      "is uncertain if a command has its name",
    ],
    [
      still.name,
      still.toLayer(printing).pipe(Layer.provide(store)),
      [ReadModel.projectStatechart(still), ReadModel.projectStatechart(quiet(false))],
      undefined,
    ],
  ] as const)
    it.live(`a publication ${doubt ?? "is the engine's if no command has its name"}`, () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(name, "one")
        yield* until(name, "one", 3)
        const [begun, publish, published] = yield* saved(name, "one")
        const resource = (event: string) => ({ _tag: "Resource", event })
        const uncertain = (tag: string) => ({ _tag: "Uncertain", tag })
        const named = { ...resource("Publish"), ...(work && { site: "Print" }) }
        for (const model of models) {
          expect(begun!.rules).toBe(model.rules)
          expect(causeOf(model, publish!)).toEqual(doubt ? uncertain("Publish") : named)
          expect(causeOf(model, published!)).toEqual({ ...resource("Published"), site: "Print" })
          expect(causeOf(model, untraced(published!))).toEqual(
            doubt ? uncertain("Published") : resource("Published"),
          )
        }
      }).pipe(Effect.provide(host(charts, { name: name.toLowerCase(), trace: true }), { local: true })),
    )

  it.live("the error of a machine that failed is saved as JSON", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(oven.name, "one")
      yield* engine.send(oven.name, "one", Burn.make({}))
      const model = ReadModel.projectStatechart(oven)
      const [, last] = yield* saved(oven.name, "one")
      expect(last!.snapshot).toMatchObject({ _tag: "Error", cause: [{ _tag: "Fail", error: "7" }] })
      expect(causeOf(model, last!)).toEqual({ _tag: "External", tag: "Burn" })
    }).pipe(Effect.provide(host(oven.toLayer(), { name: "oven", trace: true }), { local: true })),
  )

  for (const [name, defect, shown] of [
    [
      "error",
      new Error("paper jam", { cause: "tray 2" }),
      { name: "Error", message: "paper jam", cause: "tray 2" },
    ],
    ["text", "paper jam", "paper jam"],
    ["object", { code: 7 }, { code: 7 }],
  ] as const)
    it.live(`the defect that a machine ended with is saved as JSON (${name})`, () =>
      Effect.gen(function* () {
        const { _tag, cause } = yield* failure("one")
        expect({ _tag, cause }).toEqual({ _tag: "Escalated", cause: [{ _tag: "Die", defect: shown }] })
      }).pipe(
        Effect.provide(host(failing(defect), { name: "defect_" + name, trace: true }), { local: true }),
      ),
    )

  it.live(
    "a step of another version of the chart keeps the name of its event and loses that of its work",
    () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(first.name, "one")
        yield* until(first.name, "one", 2)
        yield* engine.send(first.name, "one", { _tag: "Phone/Timer" })
        const rows = yield* saved(first.name, "one")
        const command = { _tag: "External", tag: "Phone/Timer" }
        const own = ReadModel.projectStatechart(first)
        expect(rows.map((row) => causeOf(own, row))).toEqual([
          start,
          { _tag: "Timer", timerId: "Old" },
          command,
        ])
        // Nothing in this chart can send a bare `Timer`.
        const engines = { _tag: "Engine", event: "Timer" }
        expect(rows.map((row) => causeOf(own, untraced(row)))).toEqual([start, engines, command])
        const [second, third] = [Second, Third].map((root) =>
          ReadModel.projectStatechart(Statechart.make(root)),
        )
        const undigested = rows.map(({ rules: _digest, ...row }) => row)
        const others = [
          [second!, rows],
          [third!, rows],
          [undated(first), rows],
          [own, rows.map((row) => ({ ...row, rules: null }))],
          [own, undigested],
          [undated(first), undigested],
        ] as const
        for (const [model, steps] of others) {
          expect(steps.map((row) => causeOf(model, row))).toEqual([start, engines, command])
          expect(steps.map((row) => causeOf(model, untraced(row)))).toEqual([start, uncertain, command])
          const inspected = steps.map((row) => inspect(model, row))
          expect(inspected.map(({ selected }) => selected.matchesChart)).toEqual([false, false, false])
          expect(inspected.map(({ selected }) => selected.microsteps[0]!.event)).toEqual([
            undefined,
            undefined,
            "Phone/Timer",
          ])
          // The timer that ran is saved by name.
          const { selected, views } = inspected[0]!
          expect(selected.schedule.armed).toMatchObject([{ statePath: "", timer: "Old" }])
          expect(views.now.timers).toMatchObject([{ timer: { statePath: "", timer: "Old" } }])
        }
      }).pipe(
        Effect.provide(host(first.toLayer({ timers: { Old: () => 1 } }), { name: "clock", trace: true }), {
          local: true,
        }),
      ),
  )

  for (const [chart, parent, identity] of [
    [solo, solo.toLayer({ retries }), { _tag: "Child", statePath: "", invokeId: "Runner" }],
    [
      team,
      team.toLayer({ retries }),
      { _tag: "ChildMember", statePath: "", invokeId: "Runners", key: "ada" },
    ],
  ] as const)
    it.live(`the retry of a child names the child in ${chart.name}`, () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(chart.name, "one")
        // It starts, fails, waits, starts again and fails for good.
        yield* until(chart.name, "one", 4)
        const model = ReadModel.projectStatechart(chart)
        const rows = yield* saved(chart.name, "one")
        const waiting = rows.find((row) => (row.event as { readonly _tag: string })._tag === "ChildRetry")!
        const retryOf = (row: ReadModel.InspectStepRow) =>
          Option.map(inspect(model, row).selected.retry, (retry) => retry.identity)
        expect(retryOf(waiting)).toEqual(Option.some(identity))
        // No engine saves which of two children started again.
        const another = { ref: "another", ...("key" in identity && { key: "bob" }) }
        expect(retryOf(crowded(waiting, "children", another))).toEqual(Option.none())
      }).pipe(
        Effect.provide(
          host(Layer.mergeAll(runner.toLayer({ timers: { Trip: () => 1 } }), parent), {
            name: chart.name.toLowerCase(),
            trace: false,
          }),
          { local: true },
        ),
      ),
    )
}

// The result leaves the state, so each version can read the last configuration,
// also the one that has given the first state another name.
const Taped = Schema.TaggedStruct("Taped", {})
const Pack = Activity.make("Pack", { success: Schema.Void, emits: [Taped] })
const Moved = Pack.as("Moved")
let packed = false
class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Before, After, Finished])
}
class Before extends State.Atomic<Before>()("Before") {
  static stableId = "place"
  static rules = Rules.of<typeof Job>()(this, ({ invoke, on }) => [invoke(Pack), on(Pack.Done, Finished)])
}
class After extends State.Atomic<After>()("After") {
  static rules = Rules.of<typeof Job>()(this, ({ invoke, on }) => [invoke(Moved), on(Moved.Done, Finished)])
}
class Finished extends State.Done<Finished>()("Finished") {}
const job = Statechart.make(Job)
class Later extends State.Compound<Later>()("Job") {
  static states = States.make(() => [Renamed, Afterwards, Finished])
}
class Renamed extends State.Atomic<Renamed>()("Renamed") {
  static stableId = "place"
  static rules = Rules.of<typeof Later>()(this, ({ invoke, on }) => [invoke(Pack), on(Pack.Done, Finished)])
}
class Afterwards extends State.Atomic<Afterwards>()("After") {}
const later = Statechart.make(Later)
const move = Migration.make({
  from: job,
  to: job,
  migrationId: "move",
  rejection: Schema.Never,
  migrate: (source) =>
    job.restore({
      _tag: "Running",
      configuration: [new Job(), new After()],
      dispositions: [Migration.retain(Option.getOrThrow(source.activity(Pack)), Moved)],
    }),
})

export interface Move {
  readonly declaration: typeof move
  readonly instanceId: string
}
/** Memory has no migration, so only the engines that save run this. */
export function migrationCauses<E, F, R>(
  host: Host<E, R>,
  migrate: (request: Move) => Effect.Effect<unknown, F, R>,
  { work }: Saves,
) {
  it.live("a migration is known only without a command of its name, and moved work by its new place", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      packed = false
      yield* engine.start(job.name, "one")
      yield* migrate({ declaration: move, instanceId: "one" })
      packed = true
      yield* until(job.name, "one", 4)
      const [, migrated, taped, done] = yield* saved(job.name, "one")
      const admissionId = JSON.stringify(["Migrate", "move", 1])
      expect(migrated).toMatchObject({ provenance: { _tag: "ExternalAdmission", admissionId } })
      const own = ReadModel.projectStatechart(job)
      const other = ReadModel.projectStatechart(later)
      expect(causeOf(own, migrated!)).toEqual({ _tag: "Migration", migrationId: "move" })
      // A caller of another engine could have sent a command under the same ID.
      expect(causeOf(other, migrated!)).toEqual({ _tag: "Uncertain", tag: "Migrate" })
      // The delivery still has the ID of the first place. The step has the new one.
      const emitted = { _tag: "Engine", event: "ActivityEmit", ...(work && { site: "After.Moved" }) }
      expect(causeOf(own, taped!)).toEqual(emitted)
      const outcome = { _tag: "Engine", event: "Outcome" }
      expect(causeOf(own, done!)).toEqual({ _tag: "InvokeDone", invokeId: "After.Moved" })
      expect(causeOf(own, untraced(done!))).toEqual(outcome)
      // The other version calls the first place "Renamed", which never ran.
      expect(causeOf(other, done!)).toEqual(outcome)
      expect(causeOf(other, untraced(done!))).toEqual({ _tag: "Uncertain", tag: "Outcome" })
    }).pipe(
      Effect.provide(
        host(
          job.toLayer({
            activities: {
              Pack: ({ emit }) =>
                Effect.sync(() => packed).pipe(
                  Effect.repeat({ until: (go) => go, schedule: Schedule.spaced("5 millis") }),
                  Effect.andThen(emit(Taped)),
                ),
            },
            emits: { Taped: () => Effect.void },
          }),
          { name: "job", trace: true },
        ),
        { local: true },
      ),
    ),
  )
}
