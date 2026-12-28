import { Effect, Layer } from "effect"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration } from "@radiantops/motive-storage"
import { renamedChildSuite, toLast, toNew } from "../../motive/test/renamed-child.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const runner = <E>(prefix: string, charts: Effect.Effect<void, E, Engine.StatechartEngine>) =>
  Layer.effectDiscard(charts).pipe(
    Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 })),
  )

renamedChildSuite(
  { toNew: StatechartMigration.migrate(toNew), toLast: StatechartMigration.migrate(toLast) },
  (prefix, charts) => runner(prefix, charts).pipe(Layer.provideMerge(database({ prefix }))),
)
