import { type Snapshot } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import {
  BrowserInspect,
  BrowserMigration,
  BrowserStatechartEngine,
  IndexedDbStorage,
  type Target,
} from "@radiantops/motive-browser"
import { IndexedDbDatabase, IndexedDbStore, Protocol } from "@radiantops/motive-browser/internal"
import { Clock, Effect, Layer, Option, Result, Schedule } from "effect"
import * as V1 from "../scenarios/charts/migrationV1.js"
import * as V2 from "../scenarios/charts/migrationV2.js"

// A fresh database per run keeps independent tabs from adopting one another's
// outstanding work. Closing the run's scope deletes it.
function database(indexedDB: IDBFactory) {
  const options = {
    database: "motive-demo-migration-" + crypto.randomUUID(),
    namespace: "demo",
    indexedDB,
    retention: Infinity,
  }
  return Effect.acquireRelease(Effect.succeed(options), (db) =>
    Effect.sync(() => {
      indexedDB.deleteDatabase(db.database)
    }),
  )
}

// Read the committed checkpoint and its receipts in one read-only transaction.
// The public inspect API deliberately leaves the raw receipt rows out.
function witness(db: IndexedDbStorage.LayerOptions, target: Target) {
  return Effect.scoped(
    Effect.gen(function* () {
      const store = new IndexedDbStore.Store(yield* IndexedDbDatabase.openExisting(db), "strict")
      const key = IndexedDbStore.key(target)
      return yield* store.run(
        target,
        "demoWitness",
        "readonly",
        [
          ...IndexedDbStore.headStores,
          ...IndexedDbStore.ledgerStores,
          "receipts",
          "migration_receipts",
          "migration_fences",
          ...IndexedDbStore.memberStores,
        ],
        function* (tx) {
          const receipts = yield* tx.scan("receipts", key)
          const migrations = yield* tx.scan("migration_receipts", key)
          const fence = yield* tx.get("migration_fences", key)
          const head = yield* tx.head(target)
          const members = yield* tx.members(target)
          const providers = yield* tx.ledgers(target)
          if (!head) throw new Error("Missing IndexedDB checkpoint.")
          return {
            evidence: { chartName: target.chartName, seq: head.seq, receipts, migrations, fence },
            checkpoint: {
              seq: head.seq,
              headJson: head.headJson,
              members: members.map(({ memberKey, mountId, memberJson }) => ({
                memberKey,
                mountId,
                memberJson,
              })),
              providers: providers.map(({ providerId, revision, ledgerJson }) => ({
                providerId,
                revision,
                ledgerJson,
              })),
            },
          }
        },
      )
    }),
  )
}

export type TimerFacts = ReturnType<typeof timer>
function timer(frame: Snapshot.Frame) {
  const member = frame.timers[0]
  if (member?.deadline === undefined) throw new Error("ReviewSla is not armed.")
  return {
    deadline: member.deadline,
    iso: new Date(member.deadline).toISOString(),
    ref: member.ref,
    revision: member.revision,
  }
}

/** Start a V1 tree in IndexedDB, then upgrade it to V2 with or without a stop after the leaf. */
export function startMigration(indexedDB: IDBFactory, v1TimerMs = 5000) {
  return Effect.gen(function* () {
    const db = yield* database(indexedDB)
    const storage = IndexedDbStorage.layer(db)
    const rootId = crypto.randomUUID()
    const oldTimers = { timers: { ReviewSla: () => v1TimerMs } }
    const previous = BrowserStatechartEngine.layer(
      Layer.mergeAll(
        V1.GraphV1Chart.toLayer(),
        V1.NodeV1Chart.toLayer(),
        V1.DecisionV1Chart.toLayer(oldTimers),
      ),
      { beforeReady: Effect.void },
    ).pipe(Layer.provide(storage))
    const [graph, node, decision] = yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start("Graph", rootId, Engine.StartInput.make({ input: { cardId: "N-001", round: 2 } }))
      const graph = yield* engine.snapshot("Graph", rootId)
      const born = { while: (e: { _tag: string }) => e._tag === "InstanceNotStarted", times: 100 }
      const node = yield* engine
        .snapshot("Node", Identity.child(graph.children[0]!))
        .pipe(Effect.retry(born))
      const decision = yield* engine
        .snapshot("Decision", Identity.child(node.children[0]!))
        .pipe(Effect.retry(born))
      return [graph, node, decision] as const
    }).pipe(Effect.provide(previous, { local: true }))
    const before = timer(decision)
    const target = ({ chartName, instanceId }: Snapshot.Frame) => ({ chartName, instanceId })
    const root = target(graph)
    const epoch = BrowserMigration.deriveEpoch({
      root,
      sourceSeq: graph.seq,
      migrationId: V2.GraphMigration.migrationId,
    })
    const inspect = Effect.forEach([decision, node, graph], (frame) =>
      witness(db, target(frame)).pipe(Effect.map(({ evidence }) => evidence)),
    )
    const migrationSources = [
      yield* V1.GraphV1Chart.registration(),
      yield* V1.NodeV1Chart.registration(),
      yield* V1.DecisionV1Chart.registration(oldTimers),
    ]
    const parents = Layer.merge(V2.GraphV2Chart.toLayer(), V2.NodeV2Chart.toLayer())
    const registrations = Layer.merge(
      parents,
      V2.DecisionV2Chart.toLayer({ timers: { ReviewSla: () => 60000 } }),
    )
    const tree = BrowserMigration.migrateTree({
      declaration: V2.GraphMigration,
      rootId,
      child: (c) =>
        Option.some(
          c.chartName === "Node"
            ? BrowserMigration.child(V2.NodeMigration)
            : BrowserMigration.child(V2.DecisionMigration),
        ),
    })
    const interrupt = Effect.gen(function* () {
      // Reserve the ancestors just as the tree coordinator does. End this
      // generation before readiness so no timer can run on a mixed tree.
      const stop = Effect.gen(function* () {
        yield* BrowserMigration.beginMigrationFence({
          root,
          target: root,
          epoch,
          sourceSeq: graph.seq,
          migrationId: V2.GraphMigration.migrationId,
        })
        yield* BrowserMigration.beginMigrationFence({
          root,
          target: target(node),
          epoch,
          sourceSeq: node.seq,
          migrationId: V2.NodeMigration.migrationId,
        })
        yield* BrowserMigration.migrate({
          declaration: V2.DecisionMigration,
          instanceId: decision.instanceId,
          migrationEpoch: epoch,
        })
        return yield* Effect.fail("StoppedAfterDecision" as const)
      })
      const partial = BrowserStatechartEngine.layer(registrations, {
        beforeReady: stop,
        migrationSources,
      }).pipe(Layer.provide(storage))
      const exit = yield* Effect.result(Effect.void.pipe(Effect.provide(partial, { local: true })))
      if (Result.isFailure(exit) && exit.failure !== "StoppedAfterDecision")
        return yield* Effect.fail(exit.failure)
      return yield* inspect
    })
    const retainedTimer = Effect.gen(function* () {
      const { checkpoint } = yield* witness(db, target(decision))
      return timer(yield* Protocol.decodeWireSnapshot(V2.DecisionV2Chart, decision.instanceId, checkpoint))
    })
    const upgrade = Effect.gen(function* () {
      // On retry only the parents still need migration. Keep the already
      // migrated leaf offline until both ancestors have acknowledged it.
      // Otherwise an overdue ReviewSla could advance it past its receipt.
      const [leaf] = yield* inspect
      // Startup recovers abandoned reservations before beforeReady runs.
      const migrate = BrowserStatechartEngine.layer(leaf!.migrations.length ? parents : registrations, {
        beforeReady: Effect.void,
        migrationSources,
      }).pipe(Layer.provide(storage))
      const { commit, after, rows } = yield* Effect.gen(function* () {
        const commit = yield* tree
        const after = yield* retainedTimer
        return { commit, after, rows: yield* inspect }
      }).pipe(Effect.provide(migrate, { local: true }))
      const layer = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void }).pipe(
        Layer.provide(storage),
      )
      const context = yield* Layer.build(layer)
      const engine = yield* Engine.StatechartEngine.pipe(Effect.provideContext(context))
      const inspectApi = yield* BrowserInspect.pipe(Effect.provideContext(context))
      const read = engine.snapshot("Decision", decision.instanceId)
      const fired = Effect.gen(function* () {
        yield* Effect.sleep(Math.max(0, before.deadline - (yield* Clock.currentTimeMillis)))
        const paused = yield* read.pipe(
          Effect.repeat({
            while: (f) => f.timers.length > 0,
            schedule: Schedule.spaced(20),
            times: 200,
          }),
        )
        const steps = yield* inspectApi.steps({ ...target(decision), fromSeq: 3 })
        return {
          firingCount: steps.length,
          seq: paused.seq,
          state: paused.configuration.at(-1),
          reason: Option.getOrThrow(paused.at(V2.Paused)).reason,
          timers: paused.timers,
        }
      })
      return { commit, after, rows, fired, retry: tree.pipe(Effect.provideContext(context)) }
    })
    return { epoch, before, interrupt, upgrade, inspect, retainedTimer }
  })
}
