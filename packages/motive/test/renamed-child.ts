import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import { Activity, Migration, Retry, Rules, Runtime, State, Statechart, States } from "@radiantops/motive"
import { Engine, Identity, type Snapshot } from "@radiantops/motive/driver"

const Crash = Schema.TaggedStruct("Crash", {})
const Finish = Schema.TaggedStruct("Finish", {})
const clerkRules = Rules.of<typeof Clerk>()
class Clerk extends State.Compound<Clerk>()("Clerk") {
  static states = States.make(() => [Busy, Finished, Crashed])
}
class Busy extends State.Atomic<Busy>()("Busy") {
  static rules = clerkRules(this, ({ on }) => [on(Finish, Finished), on(Crash, Crashed, () => "crash")])
}
class Finished extends State.Done<Finished>()("Finished") {}
class Crashed extends State.Error<Crashed>()("Crashed", Schema.String) {}
const clerk = Statechart.make(Clerk, { accepts: [Crash, Finish] })

const Call = Activity.make("Call", { success: Schema.Void, error: Schema.String })
const Again = Retry.make("Again", { version: "1" })
const results = Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([])))
const OldClerk = clerk.as("OldClerk")
const NewClerk = clerk.as("NewClerk")
const LastClerk = clerk.as("LastClerk")
const OldTeam = clerk.each("OldTeam")
const NewTeam = clerk.each("NewTeam")
const LastTeam = clerk.each("LastTeam")
const OldCall = Call.as("OldCall")
const NewCall = Call.as("NewCall")
const LastCall = Call.as("LastCall")
const rules = Rules.of<typeof Desk>()
/** Runs a child, a family of one and an Activity. Each state names them differently. */
class Desk extends State.Compound<Desk>()("Desk", { results }) {
  static states = States.make(() => [Old, New, Last])
}
class Old extends State.Atomic<Old>()("Old") {
  static rules = rules(this, ({ spawn, invoke, on }) => [
    spawn(OldClerk).retry(Again),
    spawn(OldTeam, () => ["blue"]).retry(Again),
    invoke(OldCall).retry(Again),
    on(OldClerk.Done),
    on(OldClerk.Error),
    on(OldTeam.MemberDone),
    on(OldTeam.MemberError),
    on(OldCall.Done),
    on(OldCall.Error),
  ])
}
class New extends State.Atomic<New>()("New") {
  static rules = rules(this, ({ spawn, invoke, on }) => [
    spawn(NewClerk).retry(Again),
    spawn(NewTeam, () => ["blue"]).retry(Again),
    invoke(NewCall).retry(Again),
    on(NewClerk.Done),
    on(NewClerk.Error),
    on(NewTeam.MemberDone),
    on(NewTeam.MemberError),
    on(NewCall.Done),
    on(NewCall.Error),
  ])
}
class Last extends State.Atomic<Last>()("Last") {
  static rules = rules(this, ({ spawn, invoke, on }) => [
    spawn(LastClerk).retry(Again),
    spawn(LastTeam, () => ["blue"]).retry(Again),
    invoke(LastCall).retry(Again),
    on(LastClerk.Done).update(Desk, ({ target }) => ({ results: [...target.results, "clerk"] })),
    on(LastClerk.Error),
    on(LastTeam.MemberDone).update(Desk, ({ target, event }) => ({
      results: [...target.results, event.key],
    })),
    on(LastTeam.MemberError),
    on(LastCall.Done).update(Desk, ({ target }) => ({ results: [...target.results, "call"] })),
    on(LastCall.Error),
  ])
}
const desk = Statechart.make(Desk)
const instanceId = "one"

export const toNew = {
  instanceId,
  declaration: Migration.make({
    from: desk,
    to: desk,
    migrationId: "to-new",
    rejection: Schema.Never,
    migrate: (source) =>
      desk.restore({
        _tag: "Running",
        configuration: [new Desk({}), new New()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.child(OldClerk)), NewClerk),
          Migration.retain(Option.getOrThrow(source.child(OldTeam, "blue")), NewTeam),
          Migration.retain(Option.getOrThrow(source.activity(OldCall)), NewCall),
        ],
      }),
  }),
}
export const toLast = {
  instanceId,
  declaration: Migration.make({
    from: desk,
    to: desk,
    migrationId: "to-last",
    rejection: Schema.Never,
    migrate: (source) =>
      desk.restore({
        _tag: "Running",
        configuration: [new Desk({}), new Last()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.child(NewClerk)), LastClerk),
          Migration.retain(Option.getOrThrow(source.child(NewTeam, "blue")), LastTeam),
          Migration.retain(Option.getOrThrow(source.activity(NewCall)), LastCall),
        ],
      }),
  }),
}

/** The first call fails when the line drops. The second lasts until it is answered. */
interface Line {
  readonly dropped: Deferred.Deferred<void>
  readonly answered: Deferred.Deferred<void>
}
const register = ({ dropped, answered }: Line, delay: number) =>
  Effect.andThen(
    clerk.register(),
    desk.register({
      activities: {
        Call: () =>
          Effect.flatMap(Runtime.CurrentAttempt, (attempt) =>
            attempt === 1
              ? Effect.andThen(Deferred.await(dropped), Effect.fail("busy"))
              : Deferred.await(answered),
          ),
      },
      retries: { Again: () => ({ times: 1, schedule: Schedule.spaced(delay) }) },
    }),
  )
const poll = { schedule: Schedule.spaced("20 millis"), times: 250 }
const until = (done: (frame: Snapshot.Frame) => boolean) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    engine
      .snapshot(desk.name, instanceId)
      .pipe(Effect.repeat({ schedule: poll.schedule, until: done }), Effect.timeout("5 seconds")),
  )
const all = (status: string, attempt: number) => (frame: Snapshot.Frame) =>
  frame.children.length === 2 &&
  frame.activities.length === 1 &&
  [...frame.children, ...frame.activities].every((m) => m.status === status && m.attempt === attempt)
/** Wait until this attempt of everything runs, and tell the children. */
const running = (attempt: number, event?: typeof Crash.Type | typeof Finish.Type) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { children } = yield* until(all("Running", attempt))
    expect(children).toHaveLength(2)
    for (const id of children.map(Identity.child)) {
      yield* engine
        .snapshot(clerk.name, id)
        .pipe(Effect.retry({ ...poll, while: (e) => e._tag === "InstanceNotStarted" }))
      if (event) yield* engine.send(clerk.name, id, event)
    }
  })
const finished = Effect.map(
  until(({ states: [state] }) => (state as Desk).results.length === 3),
  ({ states: [state] }) => [...(state as Desk).results].sort(),
)

/** Supply both migrations, and an engine that has these charts. */
export function renamedChildSuite<R, E>(
  moves: Record<"toNew" | "toLast", Effect.Effect<unknown, { readonly _tag: string }, R>>,
  engine: (
    name: string,
    charts: ReturnType<typeof register>,
  ) => Layer.Layer<R | Engine.StatechartEngine, E>,
) {
  // Work that has just started can move the machine on during a migration.
  const migrate = (move: keyof typeof moves) =>
    Effect.retry(moves[move], { ...poll, while: (e) => e._tag === "MigrationSourceChanged" })
  const scenario = <A, F>(
    name: string,
    delay: number,
    steps: (line: Line) => Effect.Effect<A, F, R | Engine.StatechartEngine>,
  ) =>
    Effect.gen(function* () {
      const line = { dropped: yield* Deferred.make<void>(), answered: yield* Deferred.make<void>() }
      const start = Effect.flatMap(Engine.StatechartEngine, (e) => e.start(desk.name, instanceId))
      yield* Effect.andThen(start, steps(line)).pipe(Effect.provide(engine(name, register(line, delay))))
    })

  it.live("kept work retries under its new name and can be renamed again", () =>
    scenario("renamed", 20, ({ dropped, answered }) =>
      Effect.gen(function* () {
        yield* running(1)
        yield* migrate("toNew")
        yield* running(1, Crash.make({}))
        yield* Deferred.succeed(dropped, undefined)
        yield* running(2)
        yield* migrate("toLast")
        yield* running(2, Finish.make({}))
        yield* Deferred.succeed(answered, undefined)
        expect(yield* finished).toEqual(["blue", "call", "clerk"])
      }),
    ),
  )

  it.live("kept work that is renamed again before its retry still starts", () =>
    scenario("waiting", 3000, ({ dropped, answered }) =>
      Effect.gen(function* () {
        yield* running(1)
        yield* migrate("toNew")
        yield* running(1, Crash.make({}))
        yield* Deferred.succeed(dropped, undefined)
        yield* until(all("Retrying", 1))
        yield* migrate("toLast")
        yield* running(2, Finish.make({}))
        yield* Deferred.succeed(answered, undefined)
        expect(yield* finished).toEqual(["blue", "call", "clerk"])
      }),
    ),
  )
}
