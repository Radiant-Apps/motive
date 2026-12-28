import { expect, it } from "@effect/vitest"
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  References,
  Schedule,
  Schema,
  SchemaGetter,
  Scope,
} from "effect"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

let read: (n: number) => Effect.Effect<number> = Effect.succeed
/** Its schema runs an Effect each time the event is read. */
const Slow = Schema.TaggedStruct("Slow", {
  n: Schema.Int.pipe(
    Schema.decodeTo(Schema.Int, {
      decode: SchemaGetter.transformEffect((n: number) => read(n)),
      encode: SchemaGetter.transform((n: number) => n),
    }),
  ),
})
class Hall extends State.Atomic<Hall>()("Hall", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Hall>()(this, ({ on }) => [
    on(Slow).update(Hall, ({ state, event }) => ({ log: state.log + event.n })),
  ])
}
const hall = Statechart.make(Hall, { accepts: [Slow] })

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("15 seconds"),
  )

/** The first read is the one of the sender. The second one belongs to the runner,
 * and its registration closes meanwhile. */
for (const [title, then] of [
  ["the read fails", "fails"],
  ["the read interrupts itself", "interrupt"],
  ["the read interrupts itself and its cleanup fails", "cleanup"],
  ["the logger throws", "logger"],
  ["the event had waited in line", "held"],
  ["the next registration closes too", "twice"],
  ["the next release cannot read the event", "unreadable"],
] as const)
  it.live("an event stays when its registration closes during a read, and " + title, () => {
    const logs: unknown[] = []
    const about = { chartName: "Hall", instanceId: "one", event: "Slow" }
    const closing = {
      level: "Warn",
      text: "A registration closed while reading an accepted event. It stays saved.",
      about,
    }
    return Effect.gen(function* () {
      const { db } = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const [entered, closed, again] = [
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
      ]
      const [before, first, second] = [yield* Scope.make(), yield* Scope.make(), yield* Scope.make()]
      const failure = (n: number) => Effect.die(new Error("closed service " + n))
      let reads = 0
      let unreadable = false
      read = (n) =>
        Effect.suspend(() => {
          reads++
          if (reads === 1 && then === "held") return Effect.as(Scope.close(before, Exit.void), n)
          if (reads === 2)
            return Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Deferred.await(closed)),
              Effect.andThen(
                then === "interrupt"
                  ? Effect.interrupt
                  : then === "cleanup"
                    ? Effect.ensuring(Effect.interrupt, failure(n))
                    : failure(n),
              ),
            )
          if (reads === 3 && then === "twice")
            return Scope.close(second, Exit.void).pipe(
              Effect.andThen(Deferred.succeed(again, undefined)),
              Effect.andThen(failure(n)),
            )
          return unreadable ? failure(n) : Effect.succeed(n)
        })
      const register = hall.register()
      const line = db.sql<{ kind: string }>`SELECT kind FROM ${db.table("duties")}
        WHERE source='Held' AND payload_json LIKE '{"kind":"Discard",%'`
      yield* Scope.provide(register, then === "held" ? before : first)
      yield* engine.start(hall.name, "one")
      yield* engine.send(hall.name, "one", Slow.make({ n: 731629 }), {
        discard: true,
        messageId: "private",
      })
      if (then === "held") {
        yield* until(line, (rows) => rows.length === 1)
        yield* Scope.provide(register, first)
      }
      yield* Deferred.await(entered).pipe(Effect.timeout("15 seconds"))
      yield* Scope.close(first, Exit.void)
      yield* Deferred.succeed(closed, undefined)
      yield* until(line, (rows) => rows.length === 1)
      if (then === "twice") {
        yield* Scope.provide(register, second)
        yield* Deferred.await(again).pipe(Effect.timeout("15 seconds"))
      }
      unreadable = then === "unreadable"
      yield* register
      if (unreadable) {
        yield* until(
          Effect.sync(() => logs.length),
          (count) => count > 1,
        )
        unreadable = false
        // Only a newer registration, or the next scan after a pause, reads it again.
        yield* register
      }
      yield* until(
        Effect.map(engine.snapshot(hall.name, "one"), (frame) => Option.getOrThrow(frame.at(Hall)).log),
        (log) => log === "731629",
      )
      yield* until(line, (rows) => rows.length === 0)
      // The entry about the closed read has neither the data of the event, nor its
      // ID, nor the error of its schema. In a later read with an open registration,
      // that error is the app's own, and this one contains the data.
      expect(logs).toEqual([
        closing,
        ...(then === "unreadable"
          ? [
              {
                level: "Warn",
                text: expect.stringMatching(
                  /^Cannot read .* release that can\.Error: closed service 731629\n\s+at /,
                ),
                about,
              },
            ]
          : []),
      ])
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: `closing_${then}_c`, recoveryIntervalMillis: 200 }).pipe(
          Layer.provideMerge(database({ prefix: "closing_" + then })),
          Layer.provideMerge(
            Logger.layer([
              Logger.make(({ cause, fiber, logLevel, message }) => {
                if (logLevel !== "Warn" && logLevel !== "Error") return
                logs.push({
                  level: logLevel,
                  text: message + Cause.pretty(cause),
                  about: fiber.getRef(References.CurrentLogAnnotations),
                })
                if (then === "logger") throw new Error("the logger failed")
              }),
            ]),
          ),
        ),
      ),
    )
  })
