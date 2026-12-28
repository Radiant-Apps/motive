import { Effect, Option, Schedule, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Borrow = Activity.make("Borrow", {
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
class Lodger extends State.Atomic<Lodger>()("Lodger") {
  static rules = Rules.of<typeof Lodger>()(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ permit: Pool.acquire("lodger") })),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const lodger = Statechart.make(Lodger)
export const Leave = Schema.TaggedStruct("Leave", {})
export const Break = Schema.TaggedStruct("Break", {})
const Told = Schema.TaggedStruct("Told", {})
class Room extends State.Compound<Room>()("Room") {
  static states = States.make(() => [Taken, Empty])
  static rules = Rules.of<typeof Room>()(this, ({ on }) => [on(Break).emit(Told)])
}
class Taken extends State.Atomic<Taken>()("Taken") {
  static rules = Rules.of<typeof Room>()(this, ({ on, spawn }) => [spawn(lodger), on(Leave, Empty)])
}
class Empty extends State.Atomic<Empty>()("Empty") {}
const room = Statechart.make(Room, { accepts: [Leave, Break] })
class Flat extends State.Atomic<Flat>()("Flat") {
  static rules = Rules.of<typeof Flat>()(this, ({ spawn }) => [spawn(room)])
}
const flat = Statechart.make(Flat)
class House extends State.Compound<House>()("House") {
  static states = States.make(() => [Let, Vacant])
  static rules = Rules.of<typeof House>()(this, ({ provide }) => [provide(Pool, { capacity: 1 })])
}
class Let extends State.Atomic<Let>()("Let") {
  static rules = Rules.of<typeof House>()(this, ({ spawn }) => [spawn(flat)])
}
class Vacant extends State.Atomic<Vacant>()("Vacant") {
  static rules = Rules.of<typeof House>()(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ permit: Pool.acquire("house") })),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const house = Statechart.make(House)
export const home = { chartName: house.name, instanceId: "home" }
export const lodgers = lodger.name
export const rooms = room.name
/** Give back the permit of the lodger, whose flat the migration cancels or keeps. */
export const evict = (
  flats: "cancel" | "keep",
  /** Runs after the migration has read the house and before it stops anything. */
  before: Effect.Effect<void> = Effect.void,
) =>
  Migration.make({
    from: house,
    to: house,
    migrationId: "evict",
    rejection: Schema.Never,
    migrate: (source) =>
      Effect.andThen(
        before,
        Effect.suspend(() => {
          const child = Option.getOrThrow(source.child(flat))
          return house.restore({
            _tag: "Running",
            configuration: [new House(), flats === "cancel" ? new Vacant() : new Let()],
            dispositions: [
              flats === "cancel" ? Migration.cancel(child) : Migration.retain(child, flat),
              Migration.retain(Option.getOrThrow(source.resourceProvider(Pool)), Pool),
              ...source.resourceGrants.map(({ grant }) =>
                Migration.release(Option.getOrThrow(source.resourceGrant(Pool, grant))),
              ),
            ],
          })
        }),
      ),
  })
/** The cancelled lodger uses the pool while the migration has it open. */
export const again = <A, E extends { readonly _tag: string }, R>(migrate: Effect.Effect<A, E, R>) =>
  Effect.retry(migrate, {
    while: (error) =>
      error._tag === "MigrationSourceChanged" ||
      ("operation" in error && error.operation === "MigrationProviderChanged"),
    schedule: Schedule.spaced("50 millis"),
    times: 40,
  })
export const waitFor = <E, R>(ready: Effect.Effect<boolean, E, R>) =>
  Effect.delay(ready, "5 millis").pipe(
    Effect.repeat({ until: (done) => done }),
    Effect.timeout("8 seconds"),
    Effect.orDie,
  )
/** The house moves in only after the lodger has cleaned up. */
export const inOrder = [
  "use lodger",
  "interrupt lodger",
  "release lodger",
  "releaseGrant lodger Cancelled",
  "use house",
]
/** The lodger needs `cleanup` until it has stopped. */
export const setup = (cleanup: Effect.Effect<void> = Effect.void) =>
  Effect.gen(function* () {
    const calls: string[] = []
    const call = (name: string) => Effect.sync(() => void calls.push(name))
    const pool = Pool.toLayer(
      Pool.of({
        acquire: ({ key }) => Effect.succeed(key),
        release: ({ key }) => call("release " + key),
        releaseGrant: ({ disposition, key }) => call(`releaseGrant ${key} ${disposition}`),
      }),
    )
    const bindings = {
      activities: {
        Borrow: Borrow.of(({ input }) =>
          Effect.andThen(call("use " + input.permit), Effect.never).pipe(
            Effect.onInterrupt(() =>
              Effect.andThen(
                input.permit === "lodger" ? cleanup : Effect.void,
                call("interrupt " + input.permit),
              ),
            ),
          ),
        ),
      },
    }
    return {
      calls,
      used: (permit: "lodger" | "house") => waitFor(Effect.sync(() => calls.includes("use " + permit))),
      registrations: [
        yield* house.registration(bindings).pipe(Effect.provide(pool)),
        yield* flat.registration(),
        yield* room.registration({ emits: { Told: () => Effect.die("nobody listens") } }),
        yield* lodger.registration(bindings),
      ],
    }
  })
