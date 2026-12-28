import { expect, it } from "@effect/vitest"
import { Effect, Exit, Layer, Scope } from "effect"
import { StatechartEngine as Engine } from "@radiantops/motive"
import { ActivityHost } from "@radiantops/motive/driver"
import { handover } from "./handover.js"

handover((_, charts) => Layer.provideMerge(charts, Engine.layerMemory))

it.live("a second run of a grant ends after the first, and stopping it stops both", () =>
  Effect.gen(function* () {
    const log: string[] = []
    const scope = yield* Scope.make()
    const first = yield* Effect.forkIn(
      Effect.never.pipe(
        Effect.onInterrupt(() =>
          Effect.andThen(
            Effect.sleep(20),
            Effect.sync(() => {
              log.push("first ended")
            }),
          ),
        ),
      ),
      scope,
    )
    const second = yield* Effect.forkIn(
      Effect.andThen(
        ActivityHost.after(first),
        Effect.sync(() => {
          log.push("second ran")
        }),
      ),
      scope,
      { uninterruptible: true },
    )
    second.addObserver(() => {
      log.push("second ended")
    })
    yield* Effect.sleep(5)
    // A scope stops its newest fiber first.
    yield* Scope.close(scope, Exit.void)
    expect(log).toEqual(["first ended", "second ended"])
  }),
)
