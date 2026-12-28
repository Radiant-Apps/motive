import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { StatechartEngine } from "@radiantops/motive"
import { visit } from "./component-ownership.js"

for (const either of [false, true])
  it.live(
    "the dialog keeps its own history, retries, permits and child messages in memory (" +
      (either ? "compound" : "parallel") +
      ")",
    () =>
      Effect.gen(function* () {
        const test = yield* visit(either)
        yield* Effect.andThen(test.start, test.finish(false)).pipe(
          Effect.provide(test.install.pipe(Layer.provideMerge(StatechartEngine.layerMemory))),
        )
      }),
  )
