import { Effect, Option, Schedule, Schema } from "effect"
import {
  Activity,
  Migration,
  Query,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { StatechartMigration } from "@radiantops/motive-storage"

// Machines whose work is on its way to another machine or to an outside store.
class Tool extends State.Atomic<Tool>()("Tool") {}
export const tool = Statechart.make(Tool)

export const Tell = Schema.TaggedStruct("Tell", { word: Schema.String })
const Said = Schema.TaggedStruct("Said", { word: Schema.String })
const Labour = Activity.make("Labour", {
  input: Schema.Struct({ name: Schema.String }),
  success: Schema.FiniteFromString,
})
const workerRules = Rules.of<typeof Worker>()
export class Worker extends State.Compound<Worker>()("Worker", {
  name: Schema.String,
  plan: Schema.String,
  heard: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Working, Rested])
  static rules = workerRules(this, ({ spawn, on }) => [
    spawn(tool),
    on(Tell)
      .update(Worker, ({ event }) => ({ heard: event.word }))
      .emit(Said, ({ event }) => ({ word: event.word })),
  ])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(
      Labour,
      Query.gen(function* () {
        return { name: (yield* Worker).name }
      }),
    ),
    on(Labour.Done, Rested, ({ event }) => event.value).emit(Said, () => ({ word: "done" })),
  ])
}
class Rested extends State.Done<Rested>()("Rested", Schema.FiniteFromString) {}
export const worker = Statechart.make(Worker, {
  accepts: [Tell],
  input: Schema.Struct({ name: Schema.String, plan: Schema.String }),
  init: ({ input }) => [new Worker(input), new Working()],
})

/** Large enough to be saved apart from the member and the child that hold it. */
export const plan = "plan".repeat(512)
export const Leave = Schema.TaggedStruct("Leave", {})
const Workers = worker.each("Workers")
const crewRules = Rules.of<typeof Crew>()
export class Crew extends State.Compound<Crew>()("Crew", {
  names: Schema.Array(Schema.String),
  said: Schema.Array(Schema.String),
  hours: Schema.Array(Schema.FiniteFromString),
}) {
  static states = States.make(() => [Gathered, Dismissed])
}
class Gathered extends State.Atomic<Gathered>()("Gathered") {
  static rules = crewRules(this, ({ spawn, on }) => [
    spawn(
      Workers,
      Query.gen(function* () {
        return Object.fromEntries((yield* Crew).names.map((name) => [name, { name, plan }]))
      }),
    ),
    on(Tell).send(Workers.events.Tell, ({ to, event }) => to("a", { word: event.word })),
    on(Workers.emits.Said).update(Crew, ({ target, event }) => ({
      said: [...target.said, event.payload.event.word],
    })),
    on(Workers.MemberDone).update(Crew, ({ target, event }) => ({ hours: [...target.hours, event.value] })),
    on(Leave, Dismissed),
  ])
}
export class Dismissed extends State.Atomic<Dismissed>()("Dismissed") {}
export const crew = Statechart.make(Crew, {
  accepts: [Tell, Leave],
  input: Schema.Array(Schema.String),
  init: ({ input }) => [new Crew({ names: input, said: [], hours: [] })],
})
export const moveWorker = Migration.make({
  from: worker,
  to: worker,
  migrationId: "worker-2",
  rejection: Schema.Never,
  migrate: (s) =>
    worker.restore({
      _tag: "Running",
      configuration: [Option.getOrThrow(s.snapshot.at(Worker)), new Working()],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.child(tool)), tool),
        Migration.retain(Option.getOrThrow(s.activity(Labour)), Labour),
      ],
    }),
})
export const moveCrew = Migration.make({
  from: crew,
  to: crew,
  migrationId: "crew-2",
  rejection: Schema.Never,
  migrate: (s) =>
    crew.restore({
      _tag: "Running",
      configuration: [Option.getOrThrow(s.snapshot.at(Crew)), new Gathered()],
      dispositions: s.snapshot.children.map(({ key }) =>
        Migration.retain(Option.getOrThrow(s.child(Workers, key!)), Workers),
      ),
    }),
})
export const upgradeCrew = (rootId: string) =>
  StatechartMigration.migrateTree({
    declaration: moveCrew,
    rootId,
    child: (candidate) =>
      candidate.chartName === worker.name
        ? Option.some(StatechartMigration.child(moveWorker))
        : Option.none(),
  })
export const upgrade = upgradeCrew("whole")
/** An upgrade of the crew alone, which cancels its workers. */
export const dismissCrew = (instanceId: string) =>
  StatechartMigration.migrate({
    declaration: Migration.make({
      from: crew,
      to: crew,
      migrationId: "crew-3",
      rejection: Schema.Never,
      migrate: (s) =>
        crew.restore({
          _tag: "Running",
          configuration: [Option.getOrThrow(s.snapshot.at(Crew)), new Dismissed()],
          dispositions: s.snapshot.children.map(({ key }) =>
            Migration.cancel(Option.getOrThrow(s.child(Workers, key!))),
          ),
        }),
    }),
    instanceId,
  })

export const Van = Resource.make("Van", { key: Schema.String, resource: Schema.String }).classify(
  Resource.ServiceClass.make(["urgent", "normal"]),
)
const Borrowed = Van.slot("Borrowed")
class Depot extends State.Atomic<Depot>()("Depot") {
  static rules = Rules.of<typeof Depot>()(this, ({ provide }) => [
    provide(Van, {
      capacity: 1,
      discipline: Resource.Discipline.boundedPriority({ maximumOvertakes: 2 }),
    }),
  ])
}
export const depot = Statechart.make(Depot)
export const vans = depot.resource(Van)
const Trip = Activity.make("Trip", {
  input: Schema.Struct({ van: Van.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const driverRules = Rules.of<typeof Driver>()
class Driver extends State.Compound<Driver>()("Driver", { urgent: Schema.Boolean }) {
  static states = States.make(() => [Driving, Home])
}
class Driving extends State.Atomic<Driving>()("Driving") {
  static rules = driverRules(this, ({ invoke, on }) => [
    invoke(
      Trip,
      Query.gen(function* () {
        const serviceClass = (yield* Driver).urgent ? "urgent" : "normal"
        return { van: Van.acquire("van", { serviceClass }) }
      }),
    ).using(Borrowed),
    on(Trip.Done, Home),
    on(Trip.Error),
  ])
}
class Home extends State.Done<Home>()("Home") {}
export const driver = Statechart.make(Driver, {
  input: Schema.Boolean,
  init: ({ input }) => [new Driver({ urgent: input })],
})

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
export const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
  Resource.consumeOnSuccess,
)
export const Drop = Schema.TaggedStruct("Drop", {})
const Make = Activity.make("Make", { success: Schema.Struct({ page: Page.Output }) })
const Look = Activity.make("Look", { input: Schema.Struct({ page: Page.Input }), success: Schema.Void })
const shelfRules = Rules.of<typeof Shelf>()
class Shelf extends State.Compound<Shelf>()("Shelf") {
  static states = States.make(() => [Making, Looking, Kept])
  static rules = shelfRules(this, ({ provide }) => [provide(Page)])
}
class Making extends State.Atomic<Making>()("Making", { look: Schema.Boolean }) {
  static rules = shelfRules(this, ({ invoke, on }) => [
    invoke(Make),
    on(Make.Done, Looking).when(({ state }) => state.look),
    on(Make.Done, Kept),
    on(Make.Error, Kept),
    on(Drop, Kept),
  ])
}
class Looking extends State.Atomic<Looking>()("Looking") {
  static rules = shelfRules(this, ({ invoke, on }) => [
    invoke(Look, () => ({ page: Page.acquire("page") })),
    on(Look.Done, Kept),
    on(Look.Error, Kept),
  ])
}
class Kept extends State.Atomic<Kept>()("Kept") {}
export const shelf = Statechart.make(Shelf, {
  accepts: [Drop],
  input: Schema.Boolean,
  init: ({ input }) => [new Shelf(), new Making({ look: input })],
})

/** Words that an inbox cannot hear for now. */
export const refused = new Set<string>()
class Caller extends State.Atomic<Caller>()("Caller") {
  static rules = Rules.of<typeof Caller>()(this, ({ entry }) => [
    entry()
      .emit(Said, () => ({ word: "one" }))
      .emit(Said, () => ({ word: "two" }))
      .emit(Said, () => ({ word: "three" })),
  ])
}
export const caller = Statechart.make(Caller)
export class Inbox extends State.Atomic<Inbox>()("Inbox", {
  heard: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = Rules.of<typeof Inbox>()(this, ({ spawn, on }) => [
    spawn(caller),
    on(caller.emits.Said).update(Inbox, ({ state, event }) => {
      if (refused.has(event.word)) throw new Error("Cannot hear " + event.word)
      return { heard: [...state.heard, event.word] }
    }),
    on(Tell).update(Inbox, ({ state, event }) => ({ heard: [...state.heard, event.word] })),
  ])
}
export const inbox = Statechart.make(Inbox, { accepts: [Tell] })

export const Break = Schema.TaggedStruct("Break", {})
const vaseRules = Rules.of<typeof Vase>()
class Vase extends State.Compound<Vase>()("Vase") {
  static states = States.make(() => [Whole, Broken])
}
class Whole extends State.Atomic<Whole>()("Whole") {
  static rules = vaseRules(this, ({ on }) => [on(Break, Broken, () => 4.5)])
}
class Broken extends State.Error<Broken>()("Broken", Schema.FiniteFromString) {}
export const vase = Statechart.make(Vase, { accepts: [Break] })
const Burn = Activity.make("Burn", { success: Schema.Void, error: Schema.FiniteFromString })
class Fuse extends State.Atomic<Fuse>()("Fuse") {
  static rules = Rules.of<typeof Fuse>()(this, ({ invoke, on }) => [
    invoke(Burn),
    on(Burn.Done),
    on(Burn.Error).escalate(),
  ])
}
export const fuse = Statechart.make(Fuse)

const Refused = Schema.TaggedStruct("Refused", {})
export const Gun = Schema.TaggedStruct("Gun", {})
export const Fall = Schema.TaggedStruct("Fall", {})
const Restart = Retry.make("Restart", { version: "1" })
const runnerRules = Rules.of<typeof Runner>()
class Runner extends State.Compound<Runner>()("Runner") {
  static states = States.make(() => [Running, Fallen])
}
export class Running extends State.Atomic<Running>()("Running", {
  laps: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = runnerRules(this, ({ on }) => [on(Fall, Fallen, () => "fallen")])
}
class Fallen extends State.Error<Fallen>()("Fallen", Schema.String) {}
export const athlete = Statechart.make(Runner, { accepts: [Fall] })
const raceRules = Rules.of<typeof Race>()
class Race extends State.Compound<Race>()("Race") {
  static states = States.make(() => [Lined, Started, Lost])
}
class Lined extends State.Atomic<Lined>()("Lined") {
  static rules = raceRules(this, ({ on }) => [on(Gun, Started)])
}
class Started extends State.Atomic<Started>()("Started") {
  static rules = raceRules(this, ({ spawn, on }) => [
    spawn(athlete).retry(Restart),
    on(athlete.Error, Lost, () => "lost"),
  ])
}
class Lost extends State.Error<Lost>()("Lost", Schema.String) {}
export const race = Statechart.make(Race, { accepts: [Gun] })
export const raceRetries = {
  retries: { Restart: () => ({ times: 3, schedule: Schedule.spaced("20 millis") }) },
}
class Season extends State.Atomic<Season>()("Season") {
  static rules = Rules.of<typeof Season>()(this, ({ spawn, on }) => [spawn(race), on(race.Error)])
}
export const season = Statechart.make(Season)
export const moveSeason = (refuse: boolean) =>
  Migration.make({
    from: season,
    to: season,
    migrationId: "season-2",
    rejection: Refused,
    migrate: (s) =>
      refuse
        ? Effect.fail(Refused.make({}))
        : season.restore({
            _tag: "Running",
            configuration: [new Season()],
            dispositions: [Migration.retain(Option.getOrThrow(s.child(race)), race)],
          }),
  })
export const moveRace = Migration.make({
  from: race,
  to: race,
  migrationId: "race-2",
  rejection: Schema.Never,
  migrate: (s) =>
    race.restore({
      _tag: "Running",
      configuration: [new Race(), new Started()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(athlete)), athlete)],
    }),
})
export const moveRunner = Migration.make({
  from: athlete,
  to: athlete,
  migrationId: "runner-2",
  rejection: Schema.Never,
  migrate: () =>
    athlete.restore({ _tag: "Running", configuration: [new Runner(), new Running({ laps: 100 })] }),
})
/** An upgrade from the runner up, which can stop short of the season. */
export const upgradeSeason = (rootId: string, refuse: boolean) =>
  StatechartMigration.migrateTree({
    declaration: moveSeason(refuse),
    rootId,
    child: (candidate) =>
      Option.some(
        candidate.chartName === race.name
          ? StatechartMigration.child(moveRace)
          : StatechartMigration.child(moveRunner),
      ),
  })
