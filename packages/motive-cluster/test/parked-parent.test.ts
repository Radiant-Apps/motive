import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import {
  charts,
  office,
  parkedParent,
  parkedRoot,
  Say,
  stuckRedrive,
} from "../../motive/test/parked-parent.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const host = (prefix: string) =>
  charts.pipe(
    Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c" })),
    Layer.provide(database({ prefix })),
  )

it.live(
  "nothing below a parked root moves until an operator resolves it",
  () => parkedRoot(host("still")),
  22000,
)
it.live("an interrupt replaces a redrive that never ends", () => stuckRedrive(host("stuck")), 12000)
it.live(
  "a call below a parked machine names the machine that an operator has to resolve",
  () => parkedParent(host("below")),
  12000,
)
it.live(
  "an event that nobody waits for names that machine too",
  () =>
    Effect.gen(function* () {
      const { engine, root, child, park, refused, redrive, ended } = yield* office
      const post = engine.send(child.chartName, child.instanceId, Say.make({}), { discard: true })
      const top = yield* park(root)
      yield* refused(post, top)
      yield* ended(yield* redrive(top))
      yield* post
    }).pipe(Effect.provide(host("posted"))),
  12000,
)
