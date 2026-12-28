import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schedule, Schema } from "effect"
import {
  Activity,
  Component,
  Migration,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { journal, only } from "./author-errors.js"

const Bent = Schema.Literal("bent")
const Plate = Resource.make("Plate", {
  key: Schema.String,
  resource: Schema.String,
  acquisitionError: Bent,
})
const Again = Retry.make("Again")
const Inked = Schema.TaggedStruct("Inked", {})
const Restart = Schema.TaggedStruct("Restart", {})
function side({ namespace }: Component.Context) {
  const local = namespace([Inked])
  const Print = Activity.make("Print", {
    input: Schema.Struct({ plate: Plate.Input.pipe(Resource.wait) }),
    success: Schema.Void,
    sends: [local.Inked],
  })
  class Side extends State.Atomic<Side>()("Side") {
    static rules = Rules.of<typeof Side>()(this, ({ invoke, on }) => [
      invoke(Print, () => ({ plate: Plate.acquire("plate") })).retry(Again),
      on(local.Inked),
      on(Print.Error),
    ])
  }
  return { Side, Print, inked: local.Inked }
}
let made: ReturnType<typeof side>
const Side = Component.make((context) => (made = side(context)).Side)
const { Print, inked } = made!
const rules = Rules.of<typeof Press>()
/** Both sides print with the same plate, and only the left one starts by itself. */
class Press extends State.Parallel<Press>()("Press") {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ provide }) => [provide(Plate, { exclusive: true })])
}
class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [LeftPrinting, LeftDone])
  static rules = rules(this, ({ on }) => [
    on(LeftPrinting.activities.Print.Done, LeftDone),
    on(Restart, LeftPrinting).reenter(),
  ])
}
export class LeftPrinting extends Side.as<LeftPrinting>()("LeftPrinting") {}
class LeftDone extends State.Atomic<LeftDone>()("LeftDone") {}
class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Idle, RightPrinting, RightDone])
  static rules = rules(this, ({ on }) => [on(RightPrinting.activities.Print.Done, RightDone)])
}
class Idle extends State.Atomic<Idle>()("Idle") {}
class RightPrinting extends Side.as<RightPrinting>()("RightPrinting") {}
class RightDone extends State.Atomic<RightDone>()("RightDone") {}
export const press = Statechart.make(Press, { accepts: [Restart] })
export const instanceId = "one"

const move = (left: () => LeftPrinting | LeftDone) => ({
  instanceId,
  declaration: Migration.make({
    from: press,
    to: press,
    migrationId: "move",
    rejection: Schema.Never,
    migrate: (source) =>
      press.restore({
        _tag: "Running",
        configuration: [new Press(), new Left(), left(), new Right(), new RightPrinting()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.resourceProvider(Plate)), Plate),
          ...source.resourceGrants.map(({ grant }) =>
            Migration.retain(Option.getOrThrow(source.resourceGrant(Plate, grant)), Plate),
          ),
          Migration.retain(
            Option.getOrThrow(source.activity(LeftPrinting.activities.Print)),
            RightPrinting.activities.Print,
          ),
        ],
      }),
  }),
})
/** Move the print to the right side. The left one stays empty or prints again. */
export const moves = { empty: move(() => new LeftDone()), again: move(() => new LeftPrinting()) }

interface Shop {
  /** The prints that have started, and where they were told that they are. */
  readonly started: { readonly key: string; readonly at: string }[]
  /** Ends every print. */
  readonly printed: Deferred.Deferred<void>
  /** Ends the cleanup that follows a print. Nobody gets the plate before. */
  readonly freed: Deferred.Deferred<void>
  /** Runs while a print takes the plate. */
  readonly take?: Effect.Effect<void, typeof Bent.Type>
  /** Runs when a print gives the plate back. */
  readonly give?: Effect.Effect<void>
  /** Where each print was that could not take the plate. */
  readonly bent?: string[]
}
export const register = ({
  started,
  printed,
  freed,
  take = Effect.void,
  give = Effect.void,
  bent = [],
}: Shop) =>
  press
    .register({
      activities: {
        Print: Print.of(({ idempotencyKey, address, send }) =>
          Effect.gen(function* () {
            started.push({ key: idempotencyKey, at: address.statePath })
            yield* Deferred.await(printed)
            yield* send(inked)
          }),
        ),
      },
      retries: {
        Again: ({ address }) => {
          bent.push(address.statePath)
          return { times: 1 }
        },
      },
    })
    .pipe(
      Effect.provide(
        Plate.toLayer(
          Plate.of({
            acquire: () => Effect.as(take, "plate"),
            release: () => give,
            releaseGrant: () => Deferred.await(freed),
          }),
        ),
      ),
    )
export const until = <E, R>(ready: Effect.Effect<boolean, E, R>) =>
  ready.pipe(
    Effect.repeat({ until: (yes) => yes, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("5 seconds"),
  )

/** Supply a database, a runner with this chart, and both migrations. The
 * database must run `look` each time a start has looked for owed cleanup. By
 * then the runner has read where the print is. */
export function startingWork<S, R, E, E2>(
  storage: (name: string, look: Effect.Effect<void>) => Layer.Layer<S, E>,
  runner: (
    name: string,
    charts: ReturnType<typeof register>,
  ) => Layer.Layer<R | Engine.StatechartEngine, E2, S>,
  migrate: Record<keyof typeof moves, Effect.Effect<unknown, { readonly _tag: string }, R | S>>,
) {
  const scenario = (
    when: "waits" | "waits on a second runner" | "is taken over",
    left: keyof typeof moves,
  ) =>
    Effect.gen(function* () {
      const printed = yield* Deferred.make<void>()
      const freed = yield* Deferred.make<void>()
      const moved = yield* Deferred.make<void>()
      const started: Shop["started"] = []
      let looks = 0
      let stopped = false
      const name = [when.replaceAll(" ", "_"), left].join("_")
      const look = Effect.suspend(() => {
        looks++
        return stopped ? Deferred.await(moved) : Effect.void
      })
      const run = <A, F, T>(steps: Effect.Effect<A, F, T>) =>
        Effect.provide(steps, runner(name, register({ started, printed, freed })), { local: true })
      const count = (size: number) => until(Effect.sync(() => started.length === size))
      /** Wait until the runner has looked once more than it had before. */
      const looked = (before: number) => until(Effect.sync(() => looks > before))
      const begin = Effect.gen(function* () {
        const { start, send } = yield* Engine.StatechartEngine
        yield* start(press.name, instanceId)
        yield* count(1)
        if (when === "is taken over") return
        const before = looks
        yield* send(press.name, instanceId, Restart.make({}))
        yield* looked(before)
      })
      const moveAndFinish = Effect.gen(function* () {
        const { snapshot } = yield* Engine.StatechartEngine
        expect(started).toHaveLength(1)
        yield* migrate[left]
        yield* Deferred.succeed(moved, undefined)
        yield* Deferred.succeed(freed, undefined)
        yield* count(2)
        yield* Deferred.succeed(printed, undefined)
        yield* until(
          Effect.map(
            snapshot(press.name, instanceId),
            (frame) => Option.isSome(frame.at(LeftDone)) && Option.isSome(frame.at(RightDone)),
          ),
        )
        const places = ["Left.LeftPrinting", "Right.RightPrinting"]
        if (left === "again") places.push("Left.LeftPrinting")
        expect(started.map(({ at }) => at)).toEqual(places)
        // Only a print that already ran is run again.
        const prints = new Set(started.map(({ key }) => key))
        expect(prints.size).toBe(when === "is taken over" ? places.length - 1 : places.length)
      })
      const steps =
        when === "waits"
          ? run(Effect.andThen(begin, moveAndFinish))
          : Effect.gen(function* () {
              yield* run(begin)
              const before = looks
              stopped = when === "is taken over"
              yield* run(Effect.andThen(looked(before), moveAndFinish))
            })
      yield* Effect.provide(steps, storage(name, look))
    })
  for (const when of ["waits", "waits on a second runner", "is taken over"] as const) {
    it.live(`an Activity that moves while it ${when} starts at its new site`, () => scenario(when, "empty"))
    it.live(`an Activity that moves while it ${when} leaves its old site to a new one`, () =>
      scenario(when, "again"),
    )
  }

  it.live("a retry policy is told the new site of an Activity that could not take its Resource there", () =>
    Effect.gen(function* () {
      const [printed, freed] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const started: Shop["started"] = []
      const bent: string[] = []
      let looks = 0
      let taken = 0
      const take = Effect.suspend(() => (++taken === 2 ? Effect.fail("bent" as const) : Effect.void))
      const look = Effect.sync(() => {
        looks++
      })
      yield* Effect.gen(function* () {
        const { start, send } = yield* Engine.StatechartEngine
        yield* start(press.name, instanceId)
        yield* until(Effect.sync(() => started.length === 1))
        const before = looks
        yield* send(press.name, instanceId, Restart.make({}))
        yield* until(Effect.sync(() => looks > before))
        yield* migrate.empty
        yield* Deferred.succeed(freed, undefined)
        yield* until(Effect.sync(() => started.length === 2))
        expect(bent).toEqual(["Right.RightPrinting"])
        expect(started[1]!.at).toBe("Right.RightPrinting")
      }).pipe(
        Effect.provide(
          runner("bent", register({ started, printed, freed, take, bent })).pipe(
            Layer.provideMerge(storage("bent", look)),
          ),
        ),
      )
    }),
  )

  it.live("the log names the new site when a running Activity moves and then throws", () =>
    Effect.gen(function* () {
      const log = journal()
      const [printed, freed] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const started: Shop["started"] = []
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(press.name, instanceId)
        yield* until(Effect.sync(() => started.length === 1))
        expect(started[0]!.at).toBe("Left.LeftPrinting")
        yield* migrate.empty
        yield* Deferred.die(printed, new Error("postmove-secret"))
        const { annotations } = yield* only(log, "postmove-secret")
        expect(annotations).toMatchObject({ state: "Right.RightPrinting" })
      }).pipe(
        Effect.provide(
          runner("postmove", register({ started, printed, freed })).pipe(
            Layer.provideMerge(storage("postmove", Effect.void)),
            Layer.provideMerge(log.logger),
          ),
        ),
      )
    }),
  )

  it.live("the log names the new site of an Activity that moves and then throws", () =>
    Effect.gen(function* () {
      const log = journal()
      const began = yield* Deferred.make<void>()
      const moved = yield* Deferred.make<void>()
      const [printed, freed] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const started: Shop["started"] = []
      const take = Effect.andThen(Deferred.succeed(began, undefined), Deferred.await(moved))
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(press.name, instanceId)
        yield* Deferred.await(began)
        yield* migrate.empty
        yield* Deferred.succeed(moved, undefined)
        yield* until(Effect.sync(() => started.length === 1))
        yield* Deferred.die(printed, new Error("moved-secret"))
        const { annotations } = yield* only(log, "moved-secret")
        expect(annotations).toMatchObject({ state: started[0]!.at })
      }).pipe(
        Effect.provide(
          runner("throws", register({ started, printed, freed, take })).pipe(
            Layer.provideMerge(storage("throws", Effect.void)),
            Layer.provideMerge(log.logger),
          ),
        ),
      )
    }),
  )

  for (const step of ["looks for owed cleanup", "takes its Resource"] as const)
    it.live(`an Activity that moves while it ${step} starts at its new site`, () =>
      Effect.gen(function* () {
        const began = yield* Deferred.make<void>()
        const moved = yield* Deferred.make<void>()
        const [printed, freed] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
        const started: Shop["started"] = []
        const hold = Effect.andThen(Deferred.succeed(began, undefined), Deferred.await(moved))
        const looks = step === "looks for owed cleanup"
        const name = looks ? "looks" : "takes"
        yield* Effect.gen(function* () {
          yield* (yield* Engine.StatechartEngine).start(press.name, instanceId)
          yield* Deferred.await(began)
          yield* migrate.empty
          yield* Deferred.succeed(moved, undefined)
          yield* until(Effect.sync(() => started.length === 1))
          expect(started[0]!.at).toBe("Right.RightPrinting")
        }).pipe(
          Effect.provide(
            runner(name, register({ started, printed, freed, take: looks ? Effect.void : hold })).pipe(
              Layer.provideMerge(storage(name, looks ? hold : Effect.void)),
            ),
          ),
        )
      }),
    )
}
