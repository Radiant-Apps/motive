// A separate runner dies in the parent's declaration. The child's migration
// receipt exists, but the parent's fence has no opportunity to close.
import assert from "node:assert/strict"
import { isAbsolute, join } from "node:path"
import { Effect, Layer, Option } from "effect"
import { Migration } from "@radiantops/motive"
import { layerSingle, RecoveryReadiness } from "@radiantops/motive-cluster"
import { StatechartMigration as SM, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.ts"
import { File, archive, first, moveFile, moveWriter, second, writer } from "./provider-archive.ts"

const [, , prefix, directory] = process.argv
assert(process.argv.length === 4 && prefix === "move_crash" && directory && isAbsolute(directory))
const old = archive("Old")
const next = archive("New")
const file = File.toLayer(
  File.of({
    prepare: () => Effect.die("Reprepared a committed key"),
    abandon: () => Effect.die("Abandoned a committed key"),
    settle: () => Effect.die("Unexpected settlement before the cut"),
  }),
)
const timers = { timers: { Ttl: () => 600000 } }
const handlers = { activities: { Save: () => Effect.die("Replayed a publishing Activity") } }
const move = moveFile(old, next)
const declaration = Migration.make({
  ...move,
  migrate: () =>
    Effect.sync(() => {
      process.kill(process.pid, "SIGKILL")
      throw new Error("SIGKILL returned")
    }),
})
await Effect.runPromise(
  Effect.gen(function* () {
    const store = yield* driverStorage
    store.duties.claim = () => Effect.succeed([])
    const migrationSources = [
      yield* old.chart.registration(timers, { lineage: first }),
      yield* writer.registration(handlers, { lineage: first }),
    ]
    yield* Effect.gen(function* () {
      yield* writer.register(handlers, { lineage: second })
      yield* next.chart.register(timers, { lineage: second })
      yield* (yield* RecoveryReadiness).awaitReady
      yield* SM.migrateTree({
        rootId: "test",
        declaration,
        child: () => Option.some(SM.child(moveWriter)),
      })
    }).pipe(Effect.provide(layerSingle({ clusterPrefix: prefix + "_c", migrationSources })))
  }).pipe(Effect.provide(Layer.merge(file, database({ prefix }, join(directory, "archive.sqlite"))))),
)
