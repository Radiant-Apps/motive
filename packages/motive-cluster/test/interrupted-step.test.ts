import { expect, it } from "@effect/vitest"
import { Effect, Layer, Logger, References, Schedule, Schema } from "effect"
import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Ring = Schema.TaggedStruct("Ring", {})
const Bell = Timer.relative("Bell")
const rules = Rules.of<typeof Door>()
class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Quiet, Ringing])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = rules(this, ({ on }) => [on(Ring, Ringing)])
}
class Ringing extends State.Atomic<Ringing>()("Ringing") {
  static rules = rules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
const door = Statechart.make(Door, { accepts: [Ring] })

for (const logger of ["works", "throws"])
  it.live("logs an accepted send whose step interrupts itself and its logger " + logger, () => {
    const logs: unknown[] = []
    let rings = 0
    const loggers = Logger.layer([
      Logger.make(({ fiber, logLevel, message }) => {
        if (logLevel !== "Error") return
        logs.push([message, fiber.getRef(References.CurrentLogAnnotations)])
        if (logger === "throws") throw Error("the logger failed")
      }),
    ])
    const prefix = "interrupted_" + logger
    return Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* door.register({
        timers: { Bell: () => (rings++ ? Effect.succeed(3600000) : Effect.interrupt) },
      })
      yield* engine.start(door.name, "one")
      yield* engine.send(door.name, "one", Ring.make({}), { discard: true })
      yield* Effect.sync(() => logs.length).pipe(
        Effect.repeat({ until: (n) => n > 0, schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("5 seconds"),
      )
      // The machine takes the next send, and does not repeat the lost one.
      yield* engine.send(door.name, "one", Ring.make({})).pipe(Effect.timeout("5 seconds"))
      expect(rings).toBe(2)
      expect(logs).toEqual([
        [
          ["Dropped an accepted command", "Interrupted"],
          { chartName: "Door", instanceId: "one", event: "Ring" },
        ],
      ])
      expect((yield* engine.snapshot(door.name, "one")).seq).toBe(2)
    }).pipe(
      Effect.provide(
        layerSingle({ clusterPrefix: prefix + "_c" }).pipe(
          Layer.provideMerge(database({ prefix })),
          Layer.provideMerge(loggers),
        ),
      ),
    )
  })
