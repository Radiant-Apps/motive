import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import {
  Cause,
  Clock,
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schema,
  SchemaTransformation,
  Stream,
} from "effect"
import { SqlError } from "effect/sql"
import { TestClock } from "effect/testing"
import { Activity, Migration, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Delivery, Engine } from "@radiantops/motive/driver"
import {
  Births,
  openFences,
  StatechartMigration as SM,
  StatechartStorage,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { ClusterMigration, layerSingle } from "@radiantops/motive-cluster"
import { Mailbox } from "@radiantops/motive-cluster/internal"
import {
  Ping,
  Decision,
  decision,
  DecisionSite,
  Node,
  node,
  Nodes,
  Graph,
  graph,
  root,
  replaceNode,
} from "./replacement.js"
import { losing } from "./losing.js"

class Born extends Context.Service<Born, { first: Effect.Effect<void>; next: Effect.Effect<void> }>()(
  "test/Born",
) {}
function live(prefix: string, storage = database({ prefix })) {
  const first = Deferred.makeUnsafe<void>()
  const next = Deferred.makeUnsafe<void>()
  let initial = true
  const host = layerSingle({
    clusterPrefix: prefix + "_c",
    onCommit: (owner, d) => {
      if (owner.chartName === "Decision" && d.snapshot.seq === 1) {
        Deferred.doneUnsafe(initial ? first : next, Effect.void)
        initial = false
      }
    },
  }).pipe(Layer.provideMerge(storage))
  return Layer.merge(
    host,
    Layer.succeed(Born, { first: Deferred.await(first), next: Deferred.await(next) }),
  )
}
const path = Effect.gen(function* () {
  yield* decision.register()
  yield* node.register()
  yield* graph.register()
  const g = (yield* graph.client)(Statechart.id(root.instanceId))
  yield* g.start()
  yield* (yield* Born).first
  const n = yield* g.child(Nodes, "N-001")
  const d = yield* n.child(DecisionSite)
  const store = yield* driverStorage
  const branch = { chartName: node.name, instanceId: n.id }
  const leaf = { chartName: decision.name, instanceId: d.id }
  return { store, branch, leaf, all: [root, branch, leaf] }
})
const GraphRefused = Schema.TaggedStruct("GraphRefused", {})
function tree(
  beforeRoot = Effect.void,
  migrationId = "graph-v2",
  refuse = () => false,
  visits: string[] = [],
) {
  const moveDecision = Migration.make({
    from: decision,
    to: decision,
    migrationId: "decision-v2",
    rejection: Schema.Never,
    migrate: () =>
      Effect.gen(function* () {
        visits.push("Decision")
        return yield* decision.restore({ _tag: "Running", configuration: [new Decision()] })
      }),
  })
  const moveNode = Migration.make({
    from: node,
    to: node,
    migrationId: "node-v2",
    rejection: Schema.Never,
    migrate: (source) =>
      Effect.gen(function* () {
        visits.push("Node")
        return yield* node.restore({
          _tag: "Running",
          configuration: [new Node()],
          dispositions: [Migration.retain(Option.getOrThrow(source.child(DecisionSite)), DecisionSite)],
        })
      }),
  })
  const declaration = Migration.make({
    from: graph,
    to: graph,
    migrationId,
    rejection: GraphRefused,
    migrate: (source) =>
      Effect.gen(function* () {
        visits.push("Graph")
        yield* beforeRoot
        if (refuse()) return yield* Effect.fail(GraphRefused.make({}))
        return yield* graph.restore({
          _tag: "Running",
          configuration: [new Graph()],
          dispositions: [Migration.retain(Option.getOrThrow(source.child(Nodes, "N-001")), Nodes)],
        })
      }),
  })
  return {
    declaration,
    rootId: root.instanceId,
    child: (c: SM.Candidate) =>
      Option.some(c.chartName === node.name ? SM.child(moveNode) : SM.child(moveDecision)),
  }
}
const fence = {
  target: root,
  sourceSeq: 1,
  migrationId: "graph-v2",
  epoch: SM.deriveEpoch({ root, sourceSeq: 1, migrationId: "graph-v2" }),
}
it.effect(
  "migrates just the grandchild and releases both unchanged ancestors",
  () =>
    Effect.gen(function* () {
      const { store, branch, leaf, all } = yield* path
      let refuse = true
      const declaration = Migration.make({
        from: decision,
        to: decision,
        migrationId: "leaf-only",
        rejection: GraphRefused,
        migrate: () =>
          Effect.gen(function* () {
            expect(yield* Effect.orDie(openFences(store.db, all))).toHaveLength(3)
            if (refuse) return yield* Effect.fail(GraphRefused.make({}))
            return yield* decision.restore({ _tag: "Running", configuration: [new Decision()] })
          }),
      })
      const migrate = SM.migrate({ declaration, instanceId: leaf.instanceId, reserveAncestors: true })
      expect(yield* Effect.flip(migrate)).toMatchObject({ _tag: "GraphRefused" })
      expect(yield* openFences(store.db, all)).toEqual([])
      refuse = false
      const result = yield* migrate
      expect(result).toMatchObject({ _tag: "Migrated", seq: 2 })
      expect(yield* migrate).toMatchObject({ _tag: "AlreadyMigrated", seq: 2 })
      expect(yield* openFences(store.db, all)).toEqual([])
      for (const who of [root, branch]) {
        expect((yield* store.head(who))?.seq).toBe(1)
        expect(yield* store.inspect.steps(who)).toHaveLength(1)
      }
      expect(yield* SM.listReceiptsByEpoch(result)).toHaveLength(1)
    }).pipe(Effect.provide(live("mc_leaf_only"))),
  20000,
)

it.effect(
  "commits Decision, Node and Graph leaves first under one derived epoch",
  () =>
    Effect.gen(function* () {
      const { store, all } = yield* path
      const result = yield* SM.migrateTree(tree())
      expect(result.committed.map((r) => r.chartName)).toEqual(["Decision", "Node", "Graph"])
      expect(result.committed.every((r) => r.epoch === fence.epoch && r.seq === 2)).toBe(true)
      expect(yield* openFences(store.db, all)).toEqual([])
    }).pipe(Effect.provide(live("mc_order"))),
  20000,
)

it.effect(
  "blocks ordinary descendant commits under the root fence and resumes only the refused parent",
  () =>
    Effect.gen(function* () {
      const { store, all, branch, leaf } = yield* path
      const engine = yield* Engine.StatechartEngine
      const visits: string[] = []
      let refuse = true
      const check = Effect.gen(function* () {
        expect((yield* openFences(store.db, all)).map((f) => f.chart_name)).toEqual(["Graph"])
        for (const t of [branch, leaf]) {
          const answer = yield* Effect.result(engine.send(t.chartName, t.instanceId, Ping.make({})))
          if (answer._tag === "Success") throw Error("ancestor fence admitted an ordinary child command")
          expect(answer._tag === "Failure" && answer.failure).toMatchObject({
            _tag: "StorageError",
            operation: "MigrationFenceActive",
          })
        }
      }).pipe(Effect.orDie)
      const run = SM.migrateTree(tree(check, "graph-v2", () => refuse, visits))
      expect(yield* Effect.flip(run)).toEqual({ _tag: "GraphRefused" })
      expect(visits).toEqual(["Decision", "Node", "Graph"])
      expect(yield* openFences(store.db, all)).toEqual([])
      expect((yield* SM.listReceiptsByEpoch(fence)).map((r) => r.chartName).sort()).toEqual([
        "Decision",
        "Node",
      ])
      expect(yield* Effect.flip(SM.migrateTree(tree(Effect.void, "different")))).toMatchObject({
        _tag: "ChildMigrationAcknowledgementMismatch",
        chartName: "Node",
      })
      refuse = false
      const result = yield* run
      expect(result.epoch).toBe(fence.epoch)
      expect(result.committed.map((r) => r.chartName)).toEqual(["Graph"])
      expect(yield* run).toMatchObject({
        root: { _tag: "AlreadyMigrated", seq: 2 },
        committed: [],
        epoch: fence.epoch,
      })
      expect(visits).toEqual(["Decision", "Node", "Graph", "Graph"])
      expect(yield* openFences(store.db, all)).toEqual([])
    }).pipe(Effect.provide(live("mc_retry"))),
  20000,
)

it.effect(
  "preflights parked, mismatched and cyclic descendants without creating fences",
  () =>
    Effect.gen(function* () {
      const { store, leaf } = yield* path
      const { db } = store
      const { sql } = db
      const request = tree()
      const fences = sql`SELECT * FROM ${db.table("migration_fences")}`
      yield* sql`UPDATE ${db.table("heads")} SET incident_id='bad' WHERE chart_name='Decision'`
      expect(yield* Effect.flip(SM.migrateTree({ ...request, child: SM.noChildren }))).toMatchObject({
        _tag: "MigrationParkedInstance",
        chartName: "Decision",
      })
      expect(yield* fences).toEqual([])
      yield* sql`UPDATE ${db.table("heads")} SET incident_id=NULL WHERE chart_name='Decision'`
      expect(
        yield* Effect.flip(
          SM.migrateTree({ ...request, child: () => Option.some(SM.child(request.declaration)) }),
        ),
      ).toMatchObject({ _tag: "ChildDeclarationMismatch", chartName: "Node" })
      expect(yield* fences).toEqual([])
      const b = yield* Births.lookup(db, leaf)
      yield* db.transaction(
        Births.create(
          db,
          [
            {
              ...b!,
              input_json: "null",
              child_chart: graph.name,
              child_instance: root.instanceId,
              parent_chart: leaf.chartName,
              parent_instance: leaf.instanceId,
            },
          ],
          [],
        ),
      )
      expect(yield* Effect.flip(SM.migrateTree(request))).toMatchObject({ _tag: "MigrationCycleDetected" })
      expect(yield* fences).toEqual([])
    }).pipe(Effect.provide(live("mc_check"))),
  20000,
)

it.effect(
  "aborts only matching epochs and reclaims orphaned fences before the cutoff",
  () =>
    Effect.gen(function* () {
      const { store, all } = yield* path
      yield* SM.beginMigrationFence(fence)
      expect(yield* SM.abort({ epoch: "other" })).toBe(0)
      const stale = yield* Effect.result(
        SM.beginMigrationFence({ ...fence, target: all[1]!, epoch: "obsolete", migrationId: "node-v2" }),
      )
      if (stale._tag === "Success") throw Error("stale epoch reserved a child under another migration")
      expect(stale.failure._tag).toBe("StaleMigrationEpoch")
      expect(yield* SM.abort({ epoch: fence.epoch })).toBe(1)
      yield* SM.beginMigrationFence(fence)
      const now = yield* Clock.currentTimeMillis
      expect(yield* SM.recoverOrphaned({ beforeMs: now })).toEqual([])
      expect(yield* SM.recoverOrphaned({ beforeMs: now + 1 })).toEqual([fence.epoch])
      expect(yield* openFences(store.db, all)).toEqual([])
    }).pipe(Effect.provide(live("mc_abort"))),
  20000,
)

it.effect(
  "replays a current migration receipt without invoking the application twice",
  () =>
    Effect.gen(function* () {
      yield* decision.register()
      const client = (yield* decision.client)(Statechart.id("receipt"))
      yield* client.start()
      let calls = 0
      const declaration = Migration.make({
        from: decision,
        to: decision,
        migrationId: "decision-v2",
        rejection: Schema.Never,
        migrate: () => {
          if (++calls > 1) throw Error("current migration receipt allowed a second callback")
          return decision.restore({ _tag: "Running", configuration: [new Decision()] })
        },
      })
      const run = SM.migrate({ declaration, instanceId: client.id })
      const first = yield* run
      expect(first._tag).toBe("Migrated")
      expect(yield* run).toEqual({ ...first, _tag: "AlreadyMigrated" })
      expect(calls).toBe(1)
    }).pipe(Effect.provide(live("mc_receipt"))),
  20000,
)

it.effect(
  "acknowledges a cancelled subtree before replacing a keyed child",
  () =>
    Effect.gen(function* () {
      const { store, branch, leaf } = yield* path
      const result = yield* replaceNode()
      expect(result._tag).toBe("Migrated")
      expect((yield* store.head(leaf))?.status).toBe("cancelled")
      expect((yield* store.head(branch))?.status).toBe("cancelled")
      const g = (yield* graph.client)(Statechart.id(root.instanceId))
      yield* (yield* Born).next
      const replacement = yield* g.child(Nodes, "N-001")
      expect(replacement.id).not.toBe(branch.instanceId)
      expect((yield* replacement.child(DecisionSite)).id).not.toBe(leaf.instanceId)
    }).pipe(Effect.provide(live("mc_cancel"))),
  20000,
)

it.live(
  "recovers a replacement after the owner dies with the old subtree cancelled",
  () =>
    Effect.gen(function* () {
      const directory = yield* Effect.acquireRelease(
        Effect.sync(() => mkdtempSync(join(tmpdir(), "motive-replace-"))),
        (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
      )
      const prefix = "mc_loss"
      const open = () => live(prefix, database({ prefix }, join(directory, "graph.sqlite")))
      const { branch, leaf, all, old } = yield* path.pipe(
        Effect.flatMap(({ store, branch, leaf, all }) =>
          Effect.map(Births.lookup(store.db, branch), (old) => ({ branch, leaf, all, old })),
        ),
        Effect.provide(open()),
      )
      if (!old) throw new Error("Missing original child birth")
      const [, , , , , revision, microstep, ordinal] = yield* Schema.decodeEffect(Delivery.Ref)(
        old.generation,
      )
      const crash = spawnSync(
        process.execPath,
        [join(import.meta.dirname, "crash-replacement.ts"), prefix, directory],
        {
          encoding: "utf8",
          timeout: 20000,
        },
      )
      expect(crash.error).toBeUndefined()
      if (crash.signal !== "SIGKILL") throw new Error(crash.stdout + crash.stderr)
      const cancelled: unknown = JSON.parse(readFileSync(join(directory, "cancelled.json"), "utf8"))
      yield* Effect.gen(function* () {
        yield* decision.register()
        yield* node.register()
        yield* graph.register()
        const store = yield* driverStorage
        const { db } = store
        const births = db.sql<{
          child_instance: string
        }>`SELECT child_instance FROM ${db.table("births")} WHERE parent_chart='Graph'`
        expect(yield* births).toEqual([{ child_instance: branch.instanceId }])
        expect(cancelled).toEqual({
          status: "cancelled",
          birth: {
            child: branch,
            parent: root,
            ref: old.generation,
            attempt: old.attempt,
            generation: { revision, microstep, ordinal },
            origin: { mountId: old.mount_id, key: "N-001" },
            ancestry: [root, branch],
          },
        })
        expect((yield* store.head(root))?.seq).toBe(1)
        for (const child of [branch, leaf]) expect((yield* store.head(child))?.status).toBe("cancelled")
        const fences = yield* openFences(db, all)
        expect(fences).toMatchObject([{ chart_name: root.chartName, instance_id: root.instanceId }])
        const epoch = fences[0]!.migration_epoch
        expect(yield* SM.listReceiptsByEpoch({ epoch })).toEqual([])
        expect(yield* SM.recoverOrphaned({ beforeMs: (yield* Clock.currentTimeMillis) + 1 })).toEqual([
          epoch,
        ])
        const answers: Migration.ChildAcknowledgement[] = []
        const retry = replaceNode(Effect.void, (request) =>
          ClusterMigration.cancelChild(request).pipe(
            Effect.tap((answer) =>
              Effect.sync(() => {
                answers.push(answer)
              }),
            ),
          ),
        )
        const result = yield* retry
        expect(result).toMatchObject({ _tag: "Migrated", seq: 2, sourceSeq: 1, epoch })
        expect(yield* retry).toEqual({ ...result, _tag: "AlreadyMigrated" })
        expect(answers).toEqual([cancelled])
        yield* (yield* Born).first
        const g = (yield* graph.client)(Statechart.id(root.instanceId))
        const replacement = yield* g.child(Nodes, "N-001")
        const fresh = yield* replacement.child(DecisionSite)
        expect(replacement.id).not.toBe(branch.instanceId)
        expect(fresh.id).not.toBe(leaf.instanceId)
        const born = yield* Births.lookup(db, { chartName: node.name, instanceId: replacement.id })
        expect(born?.parent_seq).toBe(2)
        expect(born?.generation).not.toBe(old.generation)
        expect((yield* births).map((b) => b.child_instance).sort()).toEqual(
          [branch.instanceId, replacement.id].sort(),
        )
        expect(yield* SM.listReceiptsByEpoch({ epoch })).toHaveLength(1)
        expect(yield* db.sql`SELECT * FROM ${db.table("migration_fences")} WHERE status='open'`).toEqual([])
      }).pipe(Effect.provide(open()))
    }),
  40000,
)

it.effect(
  "reports children that it cannot read, and leaves the caller's transaction usable",
  () =>
    Effect.gen(function* () {
      const { store, branch } = yield* path
      const { db } = store
      const rename = (from: string, to: string) =>
        db.sql`ALTER TABLE ${db.table(from)} RENAME TO ${db.table(to)}`.pipe(Effect.orDie, Effect.asVoid)
      // Nobody outside of this transaction sees that the table is gone.
      yield* db.sql.withTransaction(
        Effect.gen(function* () {
          expect(yield* Effect.flip(replaceNode(rename("heads", "away")))).toMatchObject({
            _tag: "StorageError",
            phase: "Read",
          })
          yield* rename("away", "heads")
        }),
      )
      expect((yield* store.head(branch))?.status).toBe("running")
      // The cleanup needs the same table.
      const [fence] = yield* openFences(db, [root])
      yield* SM.abort({ epoch: fence!.migration_epoch })
      expect((yield* replaceNode())._tag).toBe("Migrated")
    }).pipe(Effect.provide(live("mc_unread"))),
  20000,
)

const Bell = Timer.relative("Bell")
const NewBell = Bell.as("Later")
class Alarm extends State.Compound<Alarm>()("Alarm") {
  static states = States.make(() => [First, Later, Rang])
}
const firstRules = Rules.of<typeof Alarm>()
class First extends State.Atomic<First>()("First") {
  static rules = firstRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Rang), on(Ping)])
}
const laterRules = Rules.of<typeof Alarm>()
class Later extends State.Atomic<Later>()("Later") {
  static rules = laterRules(this, ({ arm, on }) => [arm(NewBell), on(NewBell.Done, Rang), on(Ping)])
}
class Rang extends State.Done<Rang>()("Rang") {}
const alarm = Statechart.make(Alarm, { accepts: [Ping] })
const who = { chartName: alarm.name, instanceId: "alarm" }
function moveAlarm(retain: boolean) {
  return Migration.make({
    from: alarm,
    to: alarm,
    migrationId: "move-bell",
    rejection: Schema.Never,
    migrate: (source) => {
      const token = Option.getOrThrow(source.timer(Bell))
      return alarm.restore({
        _tag: "Running",
        configuration: [new Alarm(), new Later()],
        dispositions: [retain ? Migration.retain(token, NewBell) : Migration.replace(token, NewBell)],
      })
    },
  })
}
for (const retain of [true, false]) {
  it.effect(
    retain
      ? "retains a renamed timer and accepts its original firing after another step"
      : "wakes an otherwise quiet replacement at its resolved instant and ignores the obsolete firing",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(0)
        yield* alarm.register({ timers: { Bell: () => 1000 } })
        const engine = yield* Engine.StatechartEngine
        const mailbox = yield* Mailbox
        const { chartName, instanceId } = who
        yield* engine.start(chartName, instanceId)
        const before = yield* engine.snapshot(chartName, instanceId)
        const old = before.timers[0]!
        const original = {
          kind: "Packet" as const,
          message: {
            header: {
              mountId: Delivery.site(old.ref),
              packet: { _tag: "Timer" as const, ref: old.ref, attempt: old.attempt },
            },
          },
        }
        let resolutions = 0
        const request = {
          declaration: moveAlarm(retain),
          instanceId,
          resolveTimer: () =>
            Effect.sync(() => {
              resolutions++
              return DateTime.makeUnsafe(500)
            }),
        }
        expect((yield* SM.migrate(request))._tag).toBe("Migrated")
        expect((yield* SM.migrate(request))._tag).toBe("AlreadyMigrated")
        expect(resolutions).toBe(retain ? 0 : 1)
        const next = (yield* engine.snapshot(chartName, instanceId)).timers[0]!
        expect(next.deadline).toBe(retain ? old.deadline : 500)
        expect(next.ref === old.ref).toBe(retain)
        if (retain) {
          yield* engine.send(chartName, instanceId, Ping.make({}))
          expect((yield* mailbox.request(who, original)).answer.type).toBe("Step")
        } else {
          const obsolete = yield* mailbox.request(who, original)
          expect(obsolete.decision?.committed ?? false).toBe(false)
          yield* TestClock.adjust(499)
          expect((yield* engine.snapshot(chartName, instanceId)).seq).toBe(2)
          yield* TestClock.adjust(1)
        }
        expect((yield* engine.awaitTerminal(chartName, instanceId))._tag).toBe("Done")
      }).pipe(Effect.provide(live(retain ? "mc_keep" : "mc_timer"))),
    20000,
  )
}
const Notice = Bell.as("Notice")
const releaseRules = Rules.of<typeof ClockV2>()
class ClockV2 extends State.Compound<ClockV2>()("ClockV2") {
  static states = States.make(() => [Armed, Rang])
}
class Armed extends State.Atomic<Armed>()("Armed") {
  static rules = releaseRules(this, ({ arm, on }) => [arm(Notice), on(Notice.Done, Rang)])
}
const second = Statechart.named(Statechart.make(ClockV2), alarm.name)
const upgrade = Migration.make({
  from: alarm,
  to: second,
  migrationId: "alarm-v2",
  rejection: Schema.Never,
  migrate: (source) =>
    second.restore({
      _tag: "Running",
      configuration: [new ClockV2(), new Armed()],
      dispositions: [Migration.retain(Option.getOrThrow(source.timer(Bell)), Notice)],
    }),
})

it.effect(
  "migrates a cold checkpoint using a previous registration and recovers an old-address deadline",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const { chartName, instanceId } = who
      const original = yield* alarm.registration({ timers: { Bell: () => 1000 } })
      const clusterPrefix = "mc_cold_c"
      const old = yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.register(original)
        yield* engine.start(chartName, instanceId)
        yield* engine.send(chartName, instanceId, Ping.make({}))
        return (yield* engine.snapshot(chartName, instanceId)).timers[0]!
      }).pipe(Effect.provide(layerSingle({ clusterPrefix }), { local: true }))
      // A second runner can reuse the first runner's Snowflake machine id.
      // Cross a clock tick between installations and retain the elapsed time.
      yield* TestClock.adjust(250)
      yield* Effect.gen(function* () {
        yield* second.register({ timers: { Bell: () => 9999 } })
        const engine = yield* Engine.StatechartEngine
        expect(yield* Effect.flip(engine.snapshot(chartName, instanceId))).toMatchObject({
          _tag: "CheckpointIncompatible",
          artifact: "ManifestMismatch",
          evidence: [],
        })
        const result = yield* SM.migrate({ declaration: upgrade, instanceId })
        expect(result).toMatchObject({ _tag: "Migrated", sourceSeq: 2, seq: 3 })
        const frame = yield* engine.snapshot(chartName, instanceId)
        expect(frame.states[0]).toBeInstanceOf(ClockV2)
        expect(frame.timers[0]).toMatchObject({ ref: old.ref, deadline: 1000 })
        const resume = (seq: number) =>
          engine.changes(chartName, instanceId, { after: { seq } }).pipe(Stream.runHead)
        expect(yield* Effect.flip(resume(1))).toMatchObject({
          _tag: "ChangesHistoryGap",
          expected: 2,
          observed: 3,
        })
        expect(Option.getOrThrow(yield* resume(2)).snapshot.states[0]).toBeInstanceOf(ClockV2)
        expect(yield* Effect.flip(engine.timeline(chartName, instanceId))).toMatchObject({
          _tag: "CheckpointIncompatible",
          seq: 2,
          artifact: "HistoryBeforeMigration",
        })
        expect((yield* engine.timeline(chartName, instanceId, { fromSeq: 3 })).entries).toMatchObject([
          { seq: 3, snapshot: { configuration: ["", "Armed"] } },
        ])
        yield* TestClock.adjust(749)
        expect((yield* engine.snapshot(chartName, instanceId)).seq).toBe(3)
        yield* TestClock.adjust(1)
        expect((yield* engine.awaitTerminal(chartName, instanceId))._tag).toBe("Done")
      }).pipe(Effect.provide(layerSingle({ clusterPrefix, migrationSources: [original] }), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "mc_cold" }))),
  20000,
)

it.effect(
  "a missing timer schedule is incompatible before even a cancelling callback",
  () =>
    Effect.gen(function* () {
      yield* alarm.register({ timers: { Bell: () => 1000 } })
      const store = yield* driverStorage
      const { db } = store
      const { sql } = db
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(who.chartName, who.instanceId)
      const head = yield* store.head(who)
      yield* sql`DELETE FROM ${db.table("duties")} WHERE kind='Timer'`
      let ran = false
      const declaration = Migration.make({
        from: alarm,
        to: alarm,
        migrationId: "missing",
        rejection: Schema.Never,
        migrate: (s) => {
          ran = true
          return alarm.restore({
            _tag: "Running",
            configuration: [new Alarm(), new First()],
            dispositions: [Migration.cancel(Option.getOrThrow(s.timer(Bell)))],
          })
        },
      })
      expect(yield* Effect.flip(SM.migrate({ declaration, instanceId: who.instanceId }))).toMatchObject({
        _tag: "CheckpointIncompatible",
        artifact: "Plan",
        phase: "BeforeCommit",
        seq: 1,
      })
      expect(ran).toBe(false)
      expect(yield* store.head(who)).toEqual(head)
      expect(yield* openFences(db, [who])).toEqual([])
    }).pipe(Effect.provide(live("mc_missing"))),
  20000,
)
const Watch = Activity.make("Watch", { success: Schema.Never })
const shifted = Schema.Int.pipe(
  Schema.decodeTo(
    Schema.Int,
    SchemaTransformation.transform({
      decode: (n) => n,
      encode: (n) => n + 1,
    }),
  ),
)
class Lossy extends State.Compound<Lossy>()("Lossy") {
  static states = States.make(() => [Watching, Shifted])
}
const controls = Rules.of<typeof Lossy>()
class Watching extends State.Atomic<Watching>()("Watching") {
  static rules = controls(this, ({ invoke }) => [invoke(Watch)])
}
class Shifted extends State.Done<Shifted>()("Shifted", shifted) {}
const monitor = Statechart.make(Lossy)
const invalid = Migration.make({
  from: monitor,
  to: monitor,
  migrationId: "lossy",
  rejection: Schema.Never,
  migrate: (s) =>
    monitor.restore({
      _tag: "Done",
      configuration: [new Lossy(), new Shifted({ value: 7 })],
      value: 7,
      dispositions: [Migration.cancel(Option.getOrThrow(s.activity(Watch)))],
    }),
})

it.effect(
  "checks the decoded terminal result before interrupting a live handler",
  () =>
    Effect.gen(function* () {
      let released = false
      const started = yield* Deferred.make<void>()
      yield* monitor.register({
        activities: {
          Watch: () =>
            Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  released = true
                }),
              ),
            ),
        },
      })
      const client = (yield* monitor.client)(Statechart.id("watch"))
      yield* client.start()
      yield* Deferred.await(started)
      const old = yield* client.snapshot
      const result = yield* Effect.flip(SM.migrate({ declaration: invalid, instanceId: client.id }))
      expect(result).toMatchObject({
        _tag: "CheckpointIncompatible",
        phase: "BeforeCommit",
        artifact: "Plan",
        seq: old.seq,
      })
      expect(released).toBe(false)
      expect((yield* client.snapshot).seq).toBe(old.seq)
      const store = yield* driverStorage
      expect(yield* openFences(store.db, [{ chartName: monitor.name, instanceId: client.id }])).toEqual([])
    }).pipe(Effect.provide(live("mc_lossy"))),
  20000,
)
const Answer = Schema.TaggedStruct("Answer", {})
const reviewRules = Rules.of<typeof Review>()
class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Reading, Accepted])
}
class Reading extends State.Atomic<Reading>()("Reading") {
  static rules = reviewRules(this, ({ on }) => [on(Answer, Accepted)])
}
class Accepted extends State.Done<Accepted>()("Accepted") {}
const review = Statechart.make(Review, { accepts: [Answer] })
const Original = review.as("Original")
const Current = review.as("Current")
class Parent extends State.Compound<Parent>()("Parent") {
  static states = States.make(() => [OriginalParent, CurrentParent, Confirmed])
}
const childRules = Rules.of<typeof Parent>()
class OriginalParent extends State.Atomic<OriginalParent>()("OriginalParent") {
  static rules = childRules(this, ({ spawn, on }) => [spawn(Original), on(Original.Done, Confirmed)])
}
class CurrentParent extends State.Atomic<CurrentParent>()("CurrentParent") {
  static rules = childRules(this, ({ spawn, on }) => [spawn(Current), on(Current.Done, Confirmed)])
}
class Confirmed extends State.Done<Confirmed>()("Confirmed") {}
const parent = Statechart.make(Parent)
const moveChild = Migration.make({
  from: parent,
  to: parent,
  migrationId: "rename-child",
  rejection: Schema.Never,
  migrate: (s) =>
    parent.restore({
      _tag: "Running",
      configuration: [new Parent(), new CurrentParent()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(Original)), Current)],
    }),
})

it.effect(
  "retains a child under a renamed occurrence and accepts the original birth's outcome",
  () =>
    Effect.gen(function* () {
      yield* review.register()
      yield* parent.register()
      const client = (yield* parent.client)(Statechart.id("review"))
      yield* client.start()
      const old = yield* TestClock.withLive(client.child(Original))
      yield* SM.migrate({ declaration: moveChild, instanceId: client.id })
      expect((yield* client.child(Current)).id).toBe(old.id)
      yield* old.send.Answer()
      expect((yield* client.awaitTerminal)._tag).toBe("Done")
    }).pipe(Effect.provide(live("mc_renamed_child"))),
  20000,
)

const SlowWork = Activity.make("SlowWork", { success: Schema.String })
class ColdJob extends State.Compound<ColdJob>()("ColdJob") {
  static states = States.make(() => [ColdWorking, ColdDone])
}
const coldV1Rules = Rules.of<typeof ColdJob>()
class ColdWorking extends State.Atomic<ColdWorking>()("ColdWorking") {
  static rules = coldV1Rules(this, ({ invoke, on }) => [invoke(SlowWork), on(SlowWork.Done, ColdDone)])
}
class ColdDone extends State.Done<ColdDone>()("ColdDone") {}
const coldV1 = Statechart.make(ColdJob)

class ColdJobV2 extends State.Compound<ColdJobV2>()("ColdJobV2") {
  static states = States.make(() => [ColdIdle, ColdDoneV2])
}
class ColdIdle extends State.Atomic<ColdIdle>()("ColdIdle") {}
class ColdDoneV2 extends State.Done<ColdDoneV2>()("ColdDoneV2") {}
const coldV2 = Statechart.named(Statechart.make(ColdJobV2), coldV1.name)

const cancelColdWork = Migration.make({
  from: coldV1,
  to: coldV2,
  migrationId: "cancel-cold-activity",
  rejection: Schema.Never,
  migrate: (source) =>
    coldV2.restore({
      _tag: "Running",
      configuration: [new ColdJobV2(), new ColdIdle()],
      dispositions: [Migration.cancel(Option.getOrThrow(source.activity(SlowWork)))],
    }),
})

it.effect(
  "migrates a cold checkpoint that cancels a running activity across runner restart",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const started = Deferred.makeUnsafe<void>()
      const original = yield* coldV1.registration({
        activities: {
          SlowWork: () => (Deferred.doneUnsafe(started, Effect.void) ? Effect.never : Effect.never),
        },
      })
      const clusterPrefix = "mc_cold_act_c"
      const instanceId = "cold-act"
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.register(original)
        yield* engine.start(coldV1.name, instanceId)
        yield* Deferred.await(started)
      }).pipe(Effect.provide(layerSingle({ clusterPrefix }), { local: true }))

      yield* TestClock.adjust(100)
      yield* Effect.gen(function* () {
        yield* coldV2.register()
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const before = yield* store.head({ chartName: coldV1.name, instanceId })
        expect(before).toMatchObject({ seq: 1, epoch: 1 })
        // The new runner can take the machine over in the middle of the migration.
        const result = yield* SM.migrate({ declaration: cancelColdWork, instanceId }).pipe(
          Effect.retry({ while: (error) => error._tag === "MigrationSourceChanged" }),
        )
        expect(result).toMatchObject({ _tag: "Migrated", sourceSeq: 1, seq: 2 })
        const after = yield* store.head({ chartName: coldV1.name, instanceId })
        expect(after?.seq).toBe(2)
        expect(after!.epoch).toBeGreaterThanOrEqual(2)
        const frame = yield* engine.snapshot(coldV1.name, instanceId)
        expect(frame.states[0]).toBeInstanceOf(ColdJobV2)
        expect(frame.activities).toEqual([])
        expect(yield* openFences(store.db, [{ chartName: coldV1.name, instanceId }])).toEqual([])
      }).pipe(Effect.provide(layerSingle({ clusterPrefix, migrationSources: [original] }), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "mc_cold_act" }))),
  20000,
)

it.effect(
  "hydrates detached data for a migration and retires the superseded value",
  () =>
    Effect.gen(function* () {
      const original = "doc".repeat(4096)
      class Draft extends State.Atomic<Draft>()("Draft", {
        text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(original))),
      }) {}
      const draft = Statechart.make(Draft)
      yield* draft.register()
      const engine = yield* Engine.StatechartEngine
      const store = yield* driverStorage
      yield* engine.start(draft.name, "doc")
      const fields = store.db.sql`SELECT value_json FROM mc_fields_head_fields`
      expect(yield* fields).toEqual([{ value_json: JSON.stringify(original) }])
      const declaration = Migration.make({
        from: draft,
        to: draft,
        migrationId: "draft-v2",
        rejection: Schema.Never,
        migrate: (source) => {
          expect(source.snapshot.data[0]).toMatchObject({ text: original })
          return draft.restore({ _tag: "Running", configuration: [new Draft({ text: original + "!" })] })
        },
      })
      expect((yield* SM.migrate({ declaration, instanceId: "doc" }))._tag).toBe("Migrated")
      expect(yield* fields).toEqual([{ value_json: JSON.stringify(original + "!") }])
      expect((yield* engine.snapshot(draft.name, "doc")).data[0]).toMatchObject({ text: original + "!" })
    }).pipe(Effect.provide(live("mc_fields"))),
  20000,
)

const unopened = Statechart.make(Decision, { accepts: [Ping], input: Schema.String })
for (const next of ["Interrupted", "Running"] as const) {
  const state = { _tag: next, configuration: next === "Running" ? [new Decision({})] : [] }
  const options = { migrationId: "moved-on", rejection: Schema.Never } as const
  const instanceId = "closed"
  // Nobody has started the machine, so there is no input that a start could contradict.
  const startsAgain = <E, R>(
    name: string,
    input: Engine.StartInput | undefined,
    migrate: Effect.Effect<{ readonly _tag: string }, E, R>,
  ) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.interrupt(name, instanceId)
      expect((yield* engine.start(name, instanceId, input)).outcome).toBe("AlreadyStarted")
      expect((yield* migrate)._tag).toBe("Migrated")
      expect((yield* engine.start(name, instanceId, input)).outcome).toBe("AlreadyStarted")
      const missing = engine.start(name, instanceId, Engine.StartInput.make({ input: undefined }))
      expect((yield* Effect.flip(missing))._tag).toBe("MalformedInput")
      expect(yield* engine.snapshot(name, instanceId)).toMatchObject({ _tag: next, seq: 2 })
    })
  it.live("a chart with input, interrupted before its first start, is " + next + " after a migration", () =>
    startsAgain(
      unopened.name,
      Engine.StartInput.make({ input: "valid" }),
      SM.migrate({
        instanceId,
        declaration: Migration.make({
          ...options,
          from: unopened,
          to: unopened,
          migrate: () => unopened.restore(state),
        }),
      }),
    ).pipe(Effect.provide(Layer.provideMerge(unopened.toLayer(), live("input_" + next.toLowerCase())))),
  )
  it.live(
    "a chart without input, interrupted before its first start, is " + next + " after a migration",
    () =>
      startsAgain(
        decision.name,
        undefined,
        SM.migrate({
          instanceId,
          declaration: Migration.make({
            ...options,
            from: decision,
            to: decision,
            migrate: () => decision.restore(state),
          }),
        }),
      ).pipe(Effect.provide(Layer.provideMerge(decision.toLayer(), live("bare_" + next.toLowerCase())))),
  )
}

const theirs = new SqlError.SqlError({
  // @effect-diagnostics-next-line unstableApiUsage:off
  reason: new SqlError.SqlSyntaxError({ cause: "theirs" }),
})
for (const [what, look] of [
  ["the child selector", 0],
  ["`upgraded`, before the fences", 1],
  ["`upgraded`, with the fences", 4],
] as const)
  it.live(`leaves a database error that the author's code throws a defect: ${what}`, () =>
    Effect.gen(function* () {
      const { store, all } = yield* path
      const participant = yield* SM.MigrationParticipant
      const request = tree()
      let looks = 0
      const exit = yield* Effect.exit(
        SM.migrateTree({
          ...request,
          child: (candidate) => {
            if (!look) throw theirs
            return request.child(candidate)
          },
        }),
      ).pipe(
        Effect.provideService(SM.MigrationParticipant, {
          ...participant,
          upgraded: (read) => {
            if (++looks === look) throw theirs
            return participant.upgraded?.(read)
          },
        }),
      )
      expect(Exit.isFailure(exit) && exit.cause.reasons).toMatchObject([{ _tag: "Die" }])
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(theirs)
      expect(yield* openFences(store.db, all)).toEqual([])
    }).pipe(Effect.provide(live(`mc_throws_${look}`))),
  )

/** Start upgrading the tree, and wait until its fences are up. */
const reserved = Effect.gen(function* () {
  const participant = yield* SM.MigrationParticipant
  const entered = yield* Deferred.make<void>()
  const go = yield* Deferred.make<void>()
  const migration = yield* Effect.forkChild(
    Effect.provideService(SM.migrateTree(tree()), SM.MigrationParticipant, {
      ...participant,
      decode: (read) =>
        Effect.andThen(
          Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(go)),
          participant.decode(read),
        ),
    }),
  )
  yield* Effect.timeout(Deferred.await(entered), "5 seconds")
  return { finish: Effect.andThen(Deferred.succeed(go, undefined), Fiber.join(migration)) }
})
/** Run this in place of the wake after a machine has committed. */
const waking = (chartName: string, wake: Effect.Effect<void>) =>
  Effect.map(SM.MigrationParticipant, (participant): SM.Participant => ({
    ...participant,
    decode: (read) =>
      Effect.map(participant.decode(read), (decoded) => ({
        ...decoded,
        prepare: (plan) =>
          Effect.map(decoded.prepare(plan), (write) =>
            read.target.chartName === chartName ? { ...write, wake } : write,
          ),
      })),
  }))

it.live("a migration that is stopped after its commit leaves the fences of the next tree", () =>
  Effect.gen(function* () {
    const { store, all } = yield* path
    const committed = yield* Deferred.make<void>()
    const wake = Effect.andThen(Deferred.succeed(committed, undefined), Effect.never)
    const first = yield* SM.migrate({
      instanceId: root.instanceId,
      declaration: tree().declaration,
    }).pipe(
      Effect.provideServiceEffect(SM.MigrationParticipant, waking(graph.name, wake)),
      Effect.forkChild,
    )
    yield* Effect.timeout(Deferred.await(committed), "5 seconds")
    const { finish } = yield* reserved
    yield* Fiber.interrupt(first)
    expect(yield* Effect.orDie(openFences(store.db, all))).toHaveLength(3)
    expect((yield* finish).committed.map((r) => r.chartName)).toEqual(["Decision", "Node"])
  }).pipe(Effect.provide(live("mc_wake"))),
)

/** Let the scheduler and timeouts run normally. Both callers see the same wall time. */
const frozenMillis = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Clock.clockWith((clock) =>
    Effect.provideService(body, Clock.Clock, {
      currentTimeMillisUnsafe: () => 1_800_000_000_000,
      currentTimeMillis: Effect.succeed(1_800_000_000_000),
      currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
      currentTimeNanos: clock.currentTimeNanos,
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: clock.monotonicTimeNanos,
      sleep: (d) => clock.sleep(d),
    }),
  )

// The first tree closes the root last. The root was upgraded before, so its sequence stays the same.
describe.runIf(postgres)("on PostgreSQL", () => {
  it.live("a tree that lost the answer to its last close leaves the fences of the next one", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const wire = yield* losing
        const lost = yield* Deferred.make<() => void>()
        wire.lose = (drop) => Deferred.doneUnsafe(lost, Effect.succeed(drop))
        const prefix = "mc_lost_close"
        const storage = StatechartStorage.layerPostgres(
          { ...pgConfig(), port: wire.port, prepare: false },
          { prefix },
        )
        yield* Effect.gen(function* () {
          const { store, all } = yield* path
          const request = tree()
          yield* SM.migrate({ instanceId: root.instanceId, declaration: request.declaration })
          const wake = Effect.sync(() => {
            wire.text = `UPDATE "${prefix}_migration_fences"`
          })
          const first = yield* SM.migrateTree({
            ...request,
            child: (candidate) =>
              candidate.chartName === node.name ? request.child(candidate) : Option.none(),
          }).pipe(
            Effect.provideServiceEffect(SM.MigrationParticipant, waking(node.name, wake)),
            Effect.forkChild,
          )
          const drop = yield* Effect.timeout(Deferred.await(lost), "5 seconds")
          const { finish } = yield* reserved
          const held = (yield* openFences(store.db, all)).length
          drop()
          expect(Exit.isFailure(yield* Fiber.await(first))).toBe(true)
          expect(yield* openFences(store.db, all)).toHaveLength(held)
          expect((yield* finish).committed.map((r) => r.chartName)).toEqual(["Decision"])
        }).pipe(frozenMillis, Effect.provide(live(prefix, storage)))
      }),
    ),
  )
})

it.runIf(postgres)("a turn that takes the head just after migration does not block its wake", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { db } = store
      yield* alarm.register({ timers: { Bell: () => 3_600_000 } })
      yield* (yield* Engine.StatechartEngine).start(who.chartName, who.instanceId)
      const held = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const committed = yield* Deferred.make<void>()
      // Another turn can hold the row longer than all the lock retries.
      yield* Effect.forkChild(
        Effect.andThen(
          Deferred.await(committed),
          db.sql.withTransaction(
            Effect.gen(function* () {
              yield* store.head(who, "write")
              yield* Deferred.succeed(held, undefined)
              yield* Deferred.await(release)
            }),
          ),
        ),
      )
      const commit = store.commitMigration.bind(store)
      store.commitMigration = (...args) =>
        Effect.tap(commit(...args), () =>
          Effect.andThen(Deferred.succeed(committed, undefined), Deferred.await(held)),
        )
      const at = (yield* Clock.currentTimeMillis) + 300_000
      const result = yield* SM.migrate({
        declaration: moveAlarm(false),
        instanceId: who.instanceId,
        resolveTimer: () => Effect.succeed(DateTime.makeUnsafe(at)),
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
      expect(result._tag).toBe("Migrated")
      expect(yield* db.sql`SELECT tag FROM turn_lock_c_messages WHERE deliver_at=${at}`).toEqual([
        { tag: "Due" },
      ])
    }).pipe(Effect.provide(live("turn_lock")), Effect.timeout("15 seconds")),
  )
})
