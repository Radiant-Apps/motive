import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { it } from "@effect/vitest"
import { Context, Effect, Layer } from "effect"
import { Engine } from "@radiantops/motive/driver"
import { Purge, StatechartStorage, driver as storageDriver } from "@radiantops/motive-storage/internal"
import { machine, type Open, stories, tell } from "../../motive/test/last-event.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const saved = (prefix: string, stepRetention: number): Open => {
  const file = join(mkdtempSync(join(tmpdir(), "motive-last-event-")), "db.sqlite")
  return (idle) =>
    Effect.gen(function* () {
      const context = yield* Layer.build(
        layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 100 }).pipe(
          Layer.provideMerge(database({ prefix, stepRetention, redeliveryWindowMs: 0 }, file)),
        ),
      )
      const { db, duties } = storageDriver(Context.get(context, StatechartStorage).db)
      if (idle) duties.claim = () => Effect.succeed([])
      return {
        engine: Context.get(context, Engine.StatechartEngine),
        ops: Context.get(context, Engine.StatechartOps),
        exhausted: Effect.map(duties.list(machine), (rows) =>
          rows.filter((r) => r.status === "exhausted"),
        ).pipe(Effect.orDie),
        owed: Effect.map(duties.list(machine), (rows) =>
          rows.map(({ kind, seq, attempts }) => [kind, seq, attempts] as const),
        ).pipe(Effect.orDie),
        purge: Purge.purgeEndedTree(db, machine).pipe(
          Effect.as("purged"),
          Effect.catchTag("StorageError", ({ operation }) => Effect.succeed(operation)),
          Effect.orDie,
        ),
      }
    }).pipe(Effect.orDie)
}
for (const [i, story] of stories.entries())
  it.live(story.title, () => tell(story, saved("last_event_" + i, story.kept)), 40000)
