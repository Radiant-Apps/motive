import { Layer } from "effect"
import { StatechartMigration } from "@radiantops/motive-storage"
import { movedActivity, moves } from "../../motive/test/moved-activity.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const { migrate } = StatechartMigration
movedActivity(
  { south: migrate(moves.south), east: migrate(moves.east), north: migrate(moves.north) },
  (prefix, charts) =>
    Layer.effectDiscard(charts).pipe(
      Layer.provideMerge(layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 })),
      Layer.provideMerge(database({ prefix })),
    ),
)
