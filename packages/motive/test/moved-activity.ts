import { expect, it } from "@effect/vitest"
import { Effect, type Layer, Option, Queue, Schedule, Schema } from "effect"
import {
  Activity,
  check,
  Component,
  Migration,
  Namespace,
  Retry,
  Rules,
  State,
  Statechart,
  States,
} from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Ring = Schema.TaggedStruct("Ring", {})
/** An ordinary event, which belongs to no component and no namespace. Its
 * number is a string while it is stored or sent. */
const Knock = Schema.TaggedStruct("Knock", { times: Schema.FiniteFromString })
const Hall = Namespace.make("Hall", [Ring])
/** Its bell has the address that the component's own bell has in its first use. */
const Lobby = Namespace.make("North", [Ring])
const Again = Retry.make("Again", { version: "1" })
const rings = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
function booth({ namespace }: Component.Context) {
  const local = namespace([Ring])
  const Call = Activity.make("Call", {
    success: Schema.Void,
    error: Schema.String,
    sends: [Knock, Hall.Ring, Lobby.Ring, local.Ring],
    emits: [Knock, Hall.Ring, Lobby.Ring, local.Ring],
  })
  const rules = Rules.of<typeof Booth>()
  class Booth extends State.Compound<Booth>()("Booth", { own: rings, hall: rings, knocks: rings }) {
    static states = States.make(() => [Open, Closed])
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Call).retry(Again),
      on(local.Ring).update(Booth, ({ target }) => ({ own: target.own + 1 })),
      on(Hall.Ring).update(Booth, ({ target }) => ({ hall: target.hall + 1 })),
      on(Knock).update(Booth, ({ event, target }) => ({ knocks: target.knocks + event.times })),
      on(Call.Done, Closed),
      on(Call.Error),
    ])
  }
  class Closed extends State.Atomic<Closed>()("Closed") {}
  return { Booth, Call, bells: { own: local.Ring, hall: Hall.Ring, lobby: Lobby.Ring } }
}
let made: ReturnType<typeof booth>
const Booth = Component.make((context) => (made = booth(context)).Booth)
const { Call, bells } = made!
/** Three uses of one component. Two of the names have the same length. */
class North extends Booth.as<North>()("North") {}
class South extends Booth.as<South>()("South") {}
class East extends Booth.as<East>()("East") {}
class Station extends State.Compound<Station>()("Station") {
  static states = States.make(() => [North, South, East])
}
const station = Statechart.make(Station)
check(station)
const instanceId = "one"

const shared = { from: station, to: station, rejection: Schema.Never } as const
export const moves = {
  south: {
    instanceId,
    declaration: Migration.make({
      ...shared,
      migrationId: "to-south",
      migrate: (source) =>
        station.restore({
          _tag: "Running",
          configuration: [new Station(), new South({}), new South.Open()],
          dispositions: [
            Migration.retain(
              Option.getOrThrow(source.activity(North.Open.activities.Call)),
              South.Open.activities.Call,
            ),
          ],
        }),
    }),
  },
  east: {
    instanceId,
    declaration: Migration.make({
      ...shared,
      migrationId: "to-east",
      migrate: (source) =>
        station.restore({
          _tag: "Running",
          configuration: [new Station(), new East({}), new East.Open()],
          dispositions: [
            Migration.retain(
              Option.getOrThrow(source.activity(South.Open.activities.Call)),
              East.Open.activities.Call,
            ),
          ],
        }),
    }),
  },
  north: {
    instanceId,
    declaration: Migration.make({
      ...shared,
      migrationId: "to-north",
      migrate: (source) =>
        station.restore({
          _tag: "Running",
          configuration: [new Station(), new North({}), new North.Open()],
          dispositions: [
            Migration.retain(
              Option.getOrThrow(source.activity(East.Open.activities.Call)),
              North.Open.activities.Call,
            ),
          ],
        }),
    }),
  },
}

/** What the caller does next. After the name of a bell it has rung that bell
 * twice: once inside the machine, and once outside. After "knock" it has
 * knocked in both places. */
type Order = keyof typeof bells | "knock" | "drop" | "hang up"
interface Line {
  readonly orders: Queue.Queue<Order>
  readonly answers: Queue.Queue<Order | "calling">
  /** The addresses of the bells that rang outside. */
  readonly heard: string[]
}
const register = ({ orders, answers, heard }: Line) => {
  const hear = (address: string) => ({ Ring: () => Effect.sync(() => void heard.push(address)) })
  return station.register({
    activities: {
      Call: Call.of(({ send, emit }) =>
        Effect.gen(function* () {
          yield* Queue.offer(answers, "calling")
          while (true) {
            const order = yield* Queue.take(orders)
            if (order === "hang up") return
            if (order === "drop") return yield* Effect.fail("dropped")
            if (order === "knock") {
              yield* send(Knock, { times: 2 })
              yield* emit(Knock, { times: 2 })
            } else {
              yield* send(bells[order])
              yield* emit(bells[order])
            }
            yield* Queue.offer(answers, order)
          }
        }),
      ),
    },
    emits: {
      Knock: ({ event }) => Effect.sync(() => void heard.push(`Knock ${event.times + 1}`)),
      Hall: hear("Hall"),
      North: hear("North"),
      South: hear("South"),
      East: hear("East"),
    },
    retries: { Again: () => ({ times: 1, schedule: Schedule.spaced(20) }) },
  })
}

/** Supply an engine that has this chart, and the migrations if it can migrate. */
export function movedActivity<R, E>(
  migrate: Record<keyof typeof moves, Effect.Effect<unknown, { readonly _tag: string }, R>> | undefined,
  engine: (
    name: string,
    charts: ReturnType<typeof register>,
  ) => Layer.Layer<R | Engine.StatechartEngine, E>,
) {
  const scenario = <A, F>(
    title: string,
    name: string,
    steps: (
      line: Line & {
        /** Give an order, and wait until the caller has done it. */
        readonly tell: (order: Order) => Effect.Effect<void, { readonly _tag: string }>
        /** Wait until this many bells rang outside. */
        readonly rang: (count: number) => Effect.Effect<unknown, { readonly _tag: string }>
      },
    ) => Effect.Effect<A, F, R | Engine.StatechartEngine>,
  ) =>
    it.live(title, () =>
      Effect.gen(function* () {
        const line: Line = {
          orders: yield* Queue.unbounded<Order>(),
          answers: yield* Queue.unbounded<Order | "calling">(),
          heard: [],
        }
        const { orders, answers, heard } = line
        const answer = (expected: Order | "calling") =>
          Effect.map(Effect.timeout(Queue.take(answers), "5 seconds"), (given) =>
            expect(given).toBe(expected),
          )
        const tell = (order: Order) =>
          Effect.gen(function* () {
            yield* Queue.offer(orders, order)
            if (order !== "hang up") yield* answer(order === "drop" ? "calling" : order)
          })
        const rang = (count: number) =>
          Effect.sync(() => heard.length).pipe(
            Effect.repeat({ until: (n) => n === count, schedule: Schedule.spaced("10 millis") }),
            Effect.timeout("5 seconds"),
          )
        yield* Effect.gen(function* () {
          const { start } = yield* Engine.StatechartEngine
          yield* start(station.name, instanceId)
          yield* answer("calling")
          yield* steps({ ...line, tell, rang })
        }).pipe(Effect.provide(engine(name, register(line))))
      }),
    )
  const at = <S extends State.Ref>(state: S) =>
    Effect.flatMap(Engine.StatechartEngine, ({ snapshot }) =>
      Effect.flatMap(snapshot(station.name, instanceId), (frame) => Effect.fromOption(frame.at(state))),
    )

  scenario("an Activity in a component can use events that were declared outside it", "outside", (line) =>
    Effect.gen(function* () {
      yield* line.tell("knock")
      yield* line.tell("hall")
      yield* line.tell("own")
      yield* line.rang(3)
      expect(line.heard).toEqual(["Knock 3", "Hall", "North"])
      expect(yield* at(North)).toMatchObject({ own: 1, hall: 1, knocks: 2 })
    }),
  )

  if (!migrate) return
  scenario("a running Activity can send and emit wherever a migration moves it", "moved", (line) =>
    Effect.gen(function* () {
      const { tell, rang, heard } = line
      yield* tell("own")
      yield* migrate.south
      yield* tell("own")
      yield* tell("hall")
      yield* tell("lobby")
      yield* tell("knock")
      expect(yield* at(South)).toMatchObject({ own: 1, hall: 1, knocks: 2 })
      yield* migrate.east
      yield* tell("own")
      // The next attempt starts here, but the reference still names the first place.
      yield* tell("drop")
      yield* tell("own")
      expect(yield* at(East)).toMatchObject({ own: 2, hall: 0 })
      yield* migrate.north
      yield* tell("own")
      expect(yield* at(North)).toMatchObject({ own: 1, hall: 0 })
      yield* rang(8)
      expect(heard).toEqual(["North", "South", "Hall", "North", "Knock 3", "East", "East", "North"])
      yield* tell("hang up")
      yield* Effect.retry(at(North.Closed), { times: 250, schedule: Schedule.spaced("20 millis") })
    }),
  )
}
