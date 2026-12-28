import { expect, it } from "@effect/vitest"
import { Clock, Effect, Fiber, Layer, Option, Schedule, Schema } from "effect"
import { RunnerAddress } from "effect/cluster"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Coin = Schema.TaggedStruct("Coin", {})
class Jar extends State.Atomic<Jar>()("Jar", {
  coins: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = Rules.of<typeof Jar>()(this, ({ on }) => [
    on(Coin).update(Jar, ({ state }) => ({ coins: state.coins + 1 })),
  ])
}
const jar = Statechart.make(Jar, { accepts: [Coin] })

/** More than half a lease, and less than a whole one. */
const long = 20_000
/** The system clock jumps ahead when a frozen process goes on. `step` lets it
 * jump each time it is read, as if every answer had taken that long. */
const jumping = (time: { ahead: number; step: number }) =>
  Layer.effect(
    Clock.Clock,
    Effect.map(Clock.Clock, (clock): Clock.Clock => {
      const read = () => clock.currentTimeMillisUnsafe() + (time.ahead += time.step)
      return Object.assign(Object.create(clock), {
        currentTimeMillisUnsafe: read,
        currentTimeMillis: Effect.sync(read),
      })
    }),
  )

type Step<A = unknown> = Effect.Effect<A, { readonly _tag: string }>
const scenario = (
  name: string,
  body: (one: {
    readonly time: { ahead: number; step: number }
    /** Let another runner have every shard, as after the end of a lease. */
    readonly takeover: Step
    /** Refuse each check of the locks from now on, or allow it again. */
    readonly refuse: (on: boolean) => Step
    /** Hold back the answer to the next check while `wait` runs. The answer is
     * good, but right after it another runner has every shard. PostgreSQL only. */
    readonly late: (wait: Effect.Effect<void>) => Step
    /** How many messages this runner has reserved so far. */
    readonly reserved: Step<number>
    readonly send: Step
    readonly post: Step
    readonly coins: Step<number>
  }) => Step<void>,
) => {
  const time = { ahead: 0, step: 0 }
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { sql, pg } = (yield* driverStorage).db
    const table = (suffix: string) => sql.literal(`"${name}_c_${suffix}"`)
    yield* jar.register()
    yield* engine.start(jar.name, "one")
    yield* sql`CREATE TABLE ${table("reads")} (id TEXT)`
    if (pg) {
      yield* sql`CREATE FUNCTION ${table("note")}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        INSERT INTO ${table("reads")} VALUES (NEW.id); RETURN NULL; END $$`
      yield* sql`CREATE FUNCTION ${table("stop")}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        RAISE EXCEPTION 'no check now'; END $$`
      yield* sql`CREATE TRIGGER note AFTER UPDATE OF last_read ON ${table("messages")} FOR EACH ROW
        WHEN (NEW.last_read IS NOT NULL) EXECUTE FUNCTION ${table("note")}()`
    } else
      yield* sql`CREATE TRIGGER note AFTER UPDATE OF last_read ON ${table("messages")}
        WHEN NEW.last_read IS NOT NULL BEGIN INSERT INTO ${table("reads")} VALUES (NEW.id); END`
    const send = engine.send(jar.name, "one", Coin.make({}))
    yield* send
    yield* sql`DELETE FROM ${table("reads")}`
    yield* body({
      time,
      takeover: sql`UPDATE ${table("locks")} SET address='other:34431'`,
      refuse: (on) =>
        !on
          ? sql`DROP TRIGGER stop ${sql.literal(pg ? `ON "${name}_c_locks"` : "")}`
          : pg
            ? sql`CREATE TRIGGER stop BEFORE UPDATE ON ${table("locks")} FOR EACH ROW EXECUTE FUNCTION ${table("stop")}()`
            : sql`CREATE TRIGGER stop BEFORE UPDATE ON ${table("locks")} BEGIN SELECT RAISE(ABORT,'no check now'); END`,
      late: (wait) =>
        Effect.gen(function* () {
          const locks = table("locks")
          yield* sql`CREATE FUNCTION ${table("give")}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
            NEW.address='other:34431'; RETURN NEW; END $$`
          yield* sql`CREATE TRIGGER give BEFORE UPDATE ON ${locks} FOR EACH ROW EXECUTE FUNCTION ${table("give")}()`
          yield* sql.withTransaction(Effect.andThen(sql`LOCK TABLE ${locks} IN EXCLUSIVE MODE`, wait))
        }),
      reserved: Effect.map(sql<{ n: number }>`SELECT count(*) AS n FROM ${table("reads")}`, ([row]) =>
        Number(row!.n),
      ),
      send,
      post: engine.send(jar.name, "one", Coin.make({}), { discard: true }),
      coins: Effect.map(
        engine.snapshot(jar.name, "one"),
        (frame) => Option.getOrThrow(frame.at(Jar)).coins,
      ),
    })
  }).pipe(
    Effect.provide(
      layerSingle({
        clusterPrefix: name + "_c",
        runnerStorage: "sql",
        shardingConfig: { runnerAddress: Option.some(RunnerAddress.make("this", 34431)) },
      }).pipe(Layer.provideMerge(database({ prefix: name })), Layer.provideMerge(jumping(time))),
    ),
  )
}
/** The runner looks for messages at least once a second. */
const twoReads = Effect.sleep("2500 millis")
const until = (count: Step<number>, wanted: number) =>
  Effect.repeat(count, { until: (n) => n === wanted, times: 250, schedule: Schedule.spaced("20 millis") })

it.live("leaves the events of a shard that another runner has by now", () =>
  scenario("frozen_taken", (one) =>
    Effect.gen(function* () {
      yield* one.takeover
      one.time.ahead += long
      yield* one.post
      yield* twoReads
      expect(yield* one.reserved).toBe(0)
    }),
  ),
)

it.live("goes on after a freeze in which it has kept its shards", () =>
  scenario("frozen_kept", (one) =>
    Effect.gen(function* () {
      one.time.ahead += long
      yield* one.send
      expect(yield* until(one.coins, 2)).toBe(2)
      // A clock that is set back must not hide a freeze.
      one.time.ahead -= 3 * long
      yield* one.takeover
      yield* one.post
      yield* twoReads
      expect(yield* one.reserved).toBe(1)
    }),
  ),
)

it.live("reads nothing while it cannot check its shards, and then goes on", () =>
  scenario("frozen_refused", (one) =>
    Effect.gen(function* () {
      yield* one.refuse(true)
      one.time.ahead += long
      const answer = yield* Effect.forkChild(one.send)
      yield* one.post
      yield* twoReads
      expect(yield* one.reserved).toBe(0)
      yield* one.refuse(false)
      // The sender still gets its answer.
      yield* Fiber.join(answer)
      expect(yield* until(one.coins, 3)).toBe(3)
    }),
  ),
)

it.live("does not trust an answer that was on its way during a freeze", () =>
  scenario("frozen_late", (one) =>
    Effect.gen(function* () {
      one.time.step = long
      yield* one.post
      yield* Effect.sleep("200 millis")
      expect(yield* one.reserved).toBe(0)
      one.time.step = 0
      expect(yield* until(one.coins, 2)).toBe(2)
    }),
  ),
)

// The answer is about the time before the freeze, so it must not count as new.
if (postgres)
  it.live("counts the time from before a check, not from its answer", () =>
    scenario("frozen_once", (one) =>
      Effect.gen(function* () {
        const jump = Effect.sync(() => void (one.time.ahead += long))
        yield* one.late(Effect.andThen(jump, Effect.andThen(twoReads, jump)))
        yield* one.post
        yield* twoReads
        expect(yield* one.reserved).toBe(0)
      }),
    ),
  )
