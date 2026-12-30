import { Activity } from "@radiantops/motive"
import { Cause, Effect, Queue, Schema } from "effect"

export const FontServiceTimeout = Schema.TaggedStruct("FontServiceTimeout", {
  message: Schema.String,
})
export const Render = Activity.make("Render", {
  input: Schema.Struct({ scale: Schema.Finite }),
  success: Schema.Never,
  error: FontServiceTimeout,
})

export type Supervision = "local" | "ancestor" | "unhandled"

export type Fault = "die" | "mixed" | "interrupt"

export const renderHandler = (faults: Queue.Queue<Fault>) =>
  Render.of(() =>
    Effect.gen(function* () {
      const fault = yield* Queue.take(faults)
      switch (fault) {
        case "die":
          return yield* Effect.die(new Error("Missing PDF font"))
        case "mixed":
          return yield* Effect.failCause(
            Cause.fromReasons([
              Cause.makeFailReason(FontServiceTimeout.make({ message: "Font server timed out" })),
              Cause.makeDieReason(new TypeError("Socket already closed")),
            ]),
          )
        case "interrupt":
          return yield* Effect.interrupt
      }
    }),
  )
