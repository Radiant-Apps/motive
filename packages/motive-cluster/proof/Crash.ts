import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { groups, runObligation } from "./Obligations.js"
import { identifier, driverStorage } from "@radiantops/motive-storage/internal"
import { layerSingle } from "@radiantops/motive-cluster"
import { database, directory, makeSink, record } from "./Lab.js"
import { runRecovery, recoveryCut, cuts as recoveryCuts } from "./Recovery.js"
import { runSend, verifySend, sendCut } from "./Send.js"

const namespace = identifier(process.env.MOTIVE_PROOF_PREFIX ?? "loss")
const cuts = ["admission", "prepared", "published", "acknowledged", "drained"] as const
/** The longest that one process may run. */
const limit = 45_000
const stage = process.argv[2]
function mark(name: string, data: object) {
  writeFileSync(join(directory, name + ".json"), JSON.stringify({ name, ...data }))
}
function stop(data: object): never {
  assert(stage)
  mark(stage, data)
  process.kill(process.pid, "SIGKILL")
  throw new Error("SIGKILL returned")
}
const child = (name: string) =>
  Effect.gen(function* () {
    const group = Object.entries(groups).find(([, names]) => names.includes(name))?.[0]
    if (group) {
      const prefix = namespace + "_" + group
      const context = yield* Layer.build(
        database({ prefix, stepRetention: 0 }, join(directory, group + ".sqlite")),
      )
      const store = yield* driverStorage.pipe(Effect.provideContext(context))
      const sink = yield* makeSink(prefix + "_s")
      const engine = layerSingle({ clusterPrefix: prefix + "_c", fence: sink.fence })
      const run = runObligation(name, store, sink, stop).pipe(
        Effect.provide(engine),
        Effect.provideContext(context),
      )
      return mark(name, yield* run)
    }
    if (recoveryCuts.includes(name)) {
      const context = yield* Layer.build(
        database({ prefix: namespace + "_work" }, join(directory, "worker.sqlite")),
      )
      const store = yield* driverStorage.pipe(Effect.provideContext(context))
      const service = layerSingle({
        clusterPrefix: namespace + "_tasks",
        onCommit: recoveryCut(name, stop),
      })
      const result = yield* runRecovery(name, store, stop).pipe(
        Effect.provide(service),
        Effect.provideContext(context),
      )
      return mark(name, result)
    }
    const sink = yield* makeSink(namespace + "_sink")
    const db = database(
      { prefix: namespace, stepRetention: 3, redeliveryWindowMs: 0, receiptTtlMs: 600_000 },
      join(directory, "runner.sqlite"),
    )
    const clusterPrefix = namespace + "_rpc"
    const context = yield* Layer.build(db)
    const store = yield* driverStorage.pipe(Effect.provideContext(context))
    if (name !== "admission") yield* verifySend(name, store, sink, clusterPrefix)
    const engine = layerSingle({ clusterPrefix, fence: sink.fence, onCommit: sendCut(name, stop) })
    const result = yield* runSend(name, store, sink, stop).pipe(
      Effect.provide(engine),
      Effect.provideContext(context),
    )
    mark(name, result)
  })
if (stage) {
  // Build the database under the frozen clock too. Its PostgreSQL layer
  // provides that clock again when the runner starts. Restart on live time.
  const run = stage === "expiry" ? child(stage).pipe(Effect.provide(TestClock.layer())) : child(stage)
  await Effect.runPromise(Effect.scoped(run).pipe(Effect.timeout("30 seconds")))
} else {
  const records: object[] = []
  const selection = process.env.MOTIVE_CUTS
  const scenarios = { send: cuts, work: recoveryCuts, ...groups }
  const selected = Object.entries(scenarios).flatMap(([key, names]) =>
    !selection || selection === key || (selection === "obligations" && Object.hasOwn(groups, key))
      ? names
      : [],
  )
  assert(selected.length, "Unknown crash group")
  for (const name of selected) {
    const kill = name !== "drained" && !name.endsWith("-resume")
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name], {
      env: { ...process.env, MOTIVE_PROOF_DIR: directory },
      encoding: "utf8",
      timeout: limit,
    })
    if (result.error) throw result.error
    if (result.signal !== (kill ? "SIGKILL" : null) || result.status !== (kill ? null : 0)) {
      console.error(result.stdout, result.stderr)
      throw new Error("Unexpected exit at " + name)
    }
    const data: object = JSON.parse(readFileSync(join(directory, name + ".json"), "utf8"))
    records.push({ ...data, signal: result.signal })
    console.log(name, JSON.stringify(data))
  }
  record("crash", { cuts: records })
}
