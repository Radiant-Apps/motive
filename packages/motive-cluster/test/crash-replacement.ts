// Run against the built packages so killing this owner skips every finalizer.
import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { ClusterMigration, layerSingle } from "@radiantops/motive-cluster"
import { Effect, Layer } from "effect"
import { database } from "../../motive-storage/test/backend.ts"
import { decision, graph, node, replaceNode } from "./replacement.ts"

const [, , prefix, directory] = process.argv
assert(process.argv.length === 4 && prefix === "mc_loss" && directory && isAbsolute(directory))
const host = layerSingle({ clusterPrefix: prefix + "_c" }).pipe(
  Layer.provideMerge(database({ prefix }, join(directory, "graph.sqlite"))),
)
await Effect.runPromise(
  Effect.gen(function* () {
    yield* decision.register()
    yield* node.register()
    yield* graph.register()
    yield* replaceNode(Effect.void, (request) =>
      Effect.map(ClusterMigration.cancelChild(request), (answer) => {
        writeFileSync(join(directory, "cancelled.json"), JSON.stringify(answer))
        process.kill(process.pid, "SIGKILL")
        throw new Error("SIGKILL returned")
      }),
    )
  }).pipe(Effect.provide(host)),
)
