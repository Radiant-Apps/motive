// Charts of an application that ships new releases while its machines run.
import { Effect, Option, Schema } from "effect"
import { Activity, Migration, Resource, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { before, child, one, parent, two, version } from "./message-release.js"

export const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
export const text = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("text")))
class Titled extends State.Atomic<Titled>()("Box", { title: text }) {}
export class Counted extends State.Atomic<Counted>()("Box", { value: zero }) {}
class Worded extends State.Atomic<Worded>()("Box", { value: text }) {}
export const titled = Statechart.make(Titled)
export const counted = Statechart.make(Counted)
export const worded = Statechart.make(Worded)
export const loop = { activities: { Loop: () => Effect.never } }
export const Refused = Schema.TaggedStruct("Refused", {})
export const upgradeOrder = (refuse: () => boolean) =>
  Migration.make({
    from: parent,
    to: parent,
    migrationId: "order-two",
    rejection: Refused,
    migrate: (s) => {
      if (refuse()) return Effect.fail(Refused.make({}))
      const { states } = s.snapshot
      return parent.restore({
        _tag: "Running",
        configuration: [states[0]!, states[1]!] as never,
        dispositions: [Migration.retain(Option.getOrThrow(s.child(child)), child)],
      })
    },
  })
export const rollBack = Migration.make({
  from: child,
  to: before,
  migrationId: "review-one",
  rejection: Schema.Never,
  migrate: () => before.restore({ _tag: "Running", configuration: [new before.root({ pings: 0 })] }),
})
export const orders = Effect.gen(function* () {
  const old = [
    yield* before.registration(loop, version(one)),
    yield* parent.registration(undefined, version(one)),
  ]
  const first = Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    for (const registration of old) yield* engine.register(registration)
    return engine
  })
  const second = Effect.gen(function* () {
    yield* child.register({}, version(two, one))
    yield* parent.register(undefined, version(two, one))
    return yield* Engine.StatechartEngine
  })
  return { old, first, second }
})

export const Crash = Schema.TaggedStruct("Crash", {})
export const Again = Retry.make("Again", { version: "1" })
const tallyRules = Rules.of<typeof Tally>()
class Tally extends State.Compound<Tally>()("Tally") {
  static states = States.make(() => [Counting, Crashed])
}
export class Counting extends State.Atomic<Counting>()("Counting", { count: zero }) {
  static rules = tallyRules(this, ({ on }) => [on(Crash, Crashed, () => "crash")])
}
class Crashed extends State.Error<Crashed>()("Crashed", Schema.String) {}
export const tally = Statechart.make(Tally, { accepts: [Crash] })
const teamRules = Rules.of<typeof Team>()
class Team extends State.Compound<Team>()("Team") {
  static states = States.make(() => [Working, Failed])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = teamRules(this, ({ spawn, on }) => [
    spawn(tally).retry(Again),
    on(tally.Error, Failed, () => "crash"),
  ])
}
export class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
export const team = Statechart.make(Team)
const officeRules = Rules.of<typeof Office>()
class Office extends State.Compound<Office>()("Office") {
  static states = States.make(() => [Open, Shut])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = officeRules(this, ({ spawn, on }) => [spawn(team), on(team.Error, Shut)])
}
class Shut extends State.Atomic<Shut>()("Shut") {}
export const office = Statechart.make(Office)
export const upgradeTally = Migration.make({
  from: tally,
  to: tally,
  migrationId: "tally-two",
  rejection: Schema.Never,
  migrate: (s) => {
    const { count } = s.snapshot.states[1] as Counting
    return tally.restore({
      _tag: "Running",
      configuration: [new Tally(), new Counting({ count: count + 100 })],
    })
  },
})
export const upgradeTeam = Migration.make({
  from: team,
  to: team,
  migrationId: "team-two",
  rejection: Schema.Never,
  migrate: (s) =>
    team.restore({
      _tag: "Running",
      configuration: [new Team(), new Working()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(tally)), tally)],
    }),
})
export const upgradeOffice = (refuse: boolean) =>
  Migration.make({
    from: office,
    to: office,
    migrationId: "office-two",
    rejection: Refused,
    migrate: (s) =>
      refuse
        ? Effect.fail(Refused.make({}))
        : office.restore({
            _tag: "Running",
            configuration: [new Office(), new Open()],
            dispositions: [Migration.retain(Option.getOrThrow(s.child(team)), team)],
          }),
  })

export const Go = Schema.TaggedStruct("Go", {})
export const Finish = Schema.TaggedStruct("Finish", {})
const Alpha = Schema.TaggedStruct("Alpha", {})
const Beta = Schema.TaggedStruct("Beta", {})
const workerRules = Rules.of<typeof Worker>()
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Busy, Finished])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = workerRules(this, ({ on }) => [on(Go).emit(Beta).emit(Alpha), on(Finish, Finished)])
}
class Finished extends State.Done<Finished>()("Finished") {}
export const worker = Statechart.make(Worker, { accepts: [Go, Finish] })
const Seen = Schema.Struct({ alpha: Schema.Int, beta: Schema.Int })
const oneRules = Rules.of<typeof One>()
class One extends State.Compound<One>()("Boss") {
  static states = States.make(() => [WatchOne, EndOne])
}
class WatchOne extends State.Atomic<WatchOne>()("Watch", { alpha: zero }) {
  static rules = oneRules(this, ({ on, spawn }) => [
    spawn(worker),
    on(worker.emits.Alpha).update(WatchOne, ({ target }) => ({ alpha: target.alpha + 1 })),
    on(worker.Done, EndOne, ({ state }) => ({ alpha: state.alpha, beta: 0 })),
  ])
}
class EndOne extends State.Done<EndOne>()("End", Seen) {}
/** Wants Alpha. */
export const narrow = Statechart.make(One)
const bothRules = Rules.of<typeof Both>()
class Both extends State.Compound<Both>()("Boss") {
  static states = States.make(() => [WatchBoth, EndBoth])
}
class WatchBoth extends State.Atomic<WatchBoth>()("Watch", { alpha: zero, beta: zero }) {
  static rules = bothRules(this, ({ on, spawn }) => [
    spawn(worker),
    on(worker.emits.Alpha).update(WatchBoth, ({ target }) => ({ alpha: target.alpha + 1 })),
    on(worker.emits.Beta).update(WatchBoth, ({ target }) => ({ beta: target.beta + 1 })),
    on(worker.Done, EndBoth, ({ state }) => ({ alpha: state.alpha, beta: state.beta })),
  ])
}
class EndBoth extends State.Done<EndBoth>()("End", Seen) {}
/** Wants Alpha and Beta. */
export const wide = Statechart.make(Both)
export const boss = { chartName: narrow.name, instanceId: "boss" }

const quietRules = Rules.of<typeof Quiet>()
export class Quiet extends State.Compound<Quiet>()("Worker") {
  static states = States.make(() => [QuietBusy, QuietFinished])
}
export class QuietBusy extends State.Atomic<QuietBusy>()("Busy") {
  static rules = quietRules(this, ({ on }) => [on(Go).emit(Alpha), on(Finish, QuietFinished)])
}
class QuietFinished extends State.Done<QuietFinished>()("Finished") {}
/** The next release of the child, which no longer has Beta at all. */
export const quiet = Statechart.make(Quiet, { accepts: [Go, Finish] })
const calmRules = Rules.of<typeof Calm>()
export class Calm extends State.Compound<Calm>()("Boss") {
  static states = States.make(() => [WatchCalm, EndCalm])
}
export class WatchCalm extends State.Atomic<WatchCalm>()("Watch", { alpha: zero }) {
  static rules = calmRules(this, ({ on, spawn }) => [
    spawn(quiet),
    on(quiet.emits.Alpha).update(WatchCalm, ({ target }) => ({ alpha: target.alpha + 1 })),
    on(quiet.Done, EndCalm, ({ state }) => ({ alpha: state.alpha, beta: 0 })),
  ])
}
class EndCalm extends State.Done<EndCalm>()("End", Seen) {}
export const calm = Statechart.make(Calm)
export const quietDown = Migration.make({
  from: worker,
  to: quiet,
  migrationId: "worker-without-beta",
  rejection: Schema.Never,
  migrate: () => quiet.restore({ _tag: "Running", configuration: [new Quiet(), new QuietBusy()] }),
})
export const calmDown = Migration.make({
  from: wide,
  to: calm,
  migrationId: "boss-without-beta",
  rejection: Schema.Never,
  migrate: (s) =>
    calm.restore({
      _tag: "Running",
      configuration: [new Calm(), new WatchCalm({ alpha: 0 })],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(worker)), quiet)],
    }),
})

const First = worker.as("First")
const Second = worker.as("Second")
const firstRules = Rules.of<typeof FirstBoss>()
class FirstBoss extends State.Compound<FirstBoss>()("Boss") {
  static states = States.make(() => [FirstWatch, FirstEnd])
}
class FirstWatch extends State.Atomic<FirstWatch>()("Watch") {
  static rules = firstRules(this, ({ on, spawn }) => [spawn(First), on(First.Done, FirstEnd)])
}
class FirstEnd extends State.Done<FirstEnd>()("End") {}
export const firstPlace = Statechart.make(FirstBoss)
const secondRules = Rules.of<typeof SecondBoss>()
class SecondBoss extends State.Compound<SecondBoss>()("Boss") {
  static states = States.make(() => [SecondWatch, SecondEnd])
}
class SecondWatch extends State.Atomic<SecondWatch>()("Watch") {
  static rules = secondRules(this, ({ on, spawn }) => [spawn(Second), on(Second.Done, SecondEnd)])
}
class SecondEnd extends State.Done<SecondEnd>()("End") {}
export const secondPlace = Statechart.make(SecondBoss)
export const renamePlace = Migration.make({
  from: firstPlace,
  to: secondPlace,
  migrationId: "rename-place",
  rejection: Schema.Never,
  migrate: (s) =>
    secondPlace.restore({
      _tag: "Running",
      configuration: [new SecondBoss(), new SecondWatch()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(First)), Second)],
    }),
})

const Here = tally.as("Here")
const There = tally.as("There")
const Fetch = Activity.make("Fetch", { success: Schema.Void, error: Schema.String })
const FetchHere = Fetch.as("FetchHere")
const FetchThere = Fetch.as("FetchThere")
const hereRules = Rules.of<typeof HereRoom>()
class HereRoom extends State.Atomic<HereRoom>()("Room", { crashed: zero }) {
  static rules = hereRules(this, ({ spawn, invoke, on }) => [
    spawn(Here).retry(Again),
    on(Here.Error).update(HereRoom, () => ({ crashed: 1 })),
    invoke(FetchHere).retry(Again),
    on(FetchHere.Done),
    on(FetchHere.Error),
  ])
}
const thereRules = Rules.of<typeof ThereRoom>()
class ThereRoom extends State.Atomic<ThereRoom>()("Room", { crashed: zero }) {
  static rules = thereRules(this, ({ spawn, invoke, on }) => [
    spawn(There).retry(Again),
    on(There.Error).update(ThereRoom, () => ({ crashed: 1 })),
    invoke(FetchThere).retry(Again),
    on(FetchThere.Done),
    on(FetchThere.Error),
  ])
}
export const here = Statechart.make(HereRoom)
/** The same room, with another name for the places of its child and its Activity. */
export const there = Statechart.make(ThereRoom)
export const room = { chartName: here.name, instanceId: "room" }
export const moveRoom = Migration.make({
  from: here,
  to: there,
  migrationId: "room-two",
  rejection: Schema.Never,
  migrate: (s) =>
    there.restore({
      _tag: "Running",
      configuration: [new ThereRoom()],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.child(Here)), There),
        Migration.retain(Option.getOrThrow(s.activity(FetchHere)), FetchThere),
      ],
    }),
})
export const keepRoom = Migration.make({
  from: there,
  to: there,
  migrationId: "room-three",
  rejection: Schema.Never,
  migrate: (s) =>
    there.restore({
      _tag: "Running",
      configuration: [new ThereRoom()],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.child(There)), There),
        Migration.retain(Option.getOrThrow(s.activity(FetchThere)), FetchThere),
      ],
    }),
})

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
export const Borrow = Activity.make("Borrow", {
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
export const Ring = Schema.TaggedStruct("Ring", {})
const Rang = Schema.TaggedStruct("Rang", {})
const lodgerRules = Rules.of<typeof Lodger>()
class Lodger extends State.Atomic<Lodger>()("Lodger") {
  static rules = lodgerRules(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ permit: Pool.acquire("lodger") })),
    on(Borrow.Done),
    on(Borrow.Error),
    on(Ring).emit(Rang),
  ])
}
export const lodger = Statechart.make(Lodger, { accepts: [Ring] })
const nextRules = Rules.of<typeof NextLodger>()
class NextLodger extends State.Atomic<NextLodger>()("Lodger", { note: Schema.optionalKey(Schema.String) }) {
  static rules = nextRules(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ permit: Pool.acquire("lodger") })),
    on(Borrow.Done),
    on(Borrow.Error),
    on(Ring).emit(Rang),
  ])
}
export const nextLodger = Statechart.make(NextLodger, { accepts: [Ring] })
export const Leave = Schema.TaggedStruct("Leave", {})
const houseRules = Rules.of<typeof House>()
class House extends State.Compound<House>()("House") {
  static states = States.make(() => [Let, Vacant])
  static rules = houseRules(this, ({ provide }) => [provide(Pool, { capacity: 1 })])
}
class Let extends State.Atomic<Let>()("Let") {
  static rules = houseRules(this, ({ spawn, on }) => [
    spawn(lodger),
    on(lodger.Defect, Vacant),
    on(Leave, Vacant),
  ])
}
class Vacant extends State.Atomic<Vacant>()("Vacant") {
  static rules = houseRules(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ permit: Pool.acquire("house") })),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
export const house = Statechart.make(House, { accepts: [Leave] })
export const home = { chartName: house.name, instanceId: "home" }
export const evict = Migration.make({
  from: house,
  to: house,
  migrationId: "evict",
  rejection: Schema.Never,
  migrate: (s) =>
    house.restore({
      _tag: "Running",
      configuration: [new House(), new Vacant()],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), Pool),
        ...s.resourceGrants.map(({ grant }) =>
          Migration.release(Option.getOrThrow(s.resourceGrant(Pool, grant))),
        ),
        Migration.cancel(Option.getOrThrow(s.child(lodger))),
      ],
    }),
})
