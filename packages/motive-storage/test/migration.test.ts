import { Clock, Deferred, Effect, Fiber, Option, Schema } from "effect"
import { Statement, type SqlClient } from "effect/sql"
import { expect, it } from "vitest"
import { expectTypeOf } from "expect-type"
import { Migration, Rules, State, Statechart } from "@radiantops/motive"
import { compile, Identity, Kernel, Snapshot } from "@radiantops/motive/driver"
import {
  Births,
  Purge,
  StatechartMigration as SM,
  StatechartStorage,
  failure,
  make,
  openFences,
  type Commit,
  type MigrationCommit,
  type Storage,
  type Target,
  driverStorage,
  service as storageService,
} from "@radiantops/motive-storage/internal"
import { digest } from "../src/Manifests.js"
import { database, postgres } from "./backend.js"

class Decision extends State.Atomic<Decision>()("Decision") {}
const decision = Statechart.make(Decision)
const nodeRules = Rules.of<typeof Node>()
class Node extends State.Atomic<Node>()("Node") {
  static rules = nodeRules(this, ({ spawn }) => [spawn(decision)])
}
const node = Statechart.make(Node)
const Nodes = node.each("Nodes")
const graphRules = Rules.of<typeof Graph>()
class Graph extends State.Atomic<Graph>()("Graph") {
  static rules = graphRules(this, ({ spawn }) => [spawn(Nodes, () => ["N"])])
}
const graph = Statechart.make(Graph)
const root = { chartName: graph.name, instanceId: "graph" }
const first = Kernel.boot(compile(graph), undefined, { instanceId: root.instanceId }).snapshot
function birth(parent: Snapshot.Frame, chartName: string, seq?: number) {
  const [member] = parent.children
  if (!member) throw Error("Expected a live child")
  const target = { chartName, instanceId: Identity.child(member) }
  const row: Births.Birth = {
    child_chart: chartName,
    child_instance: target.instanceId,
    parent_chart: parent.chartName,
    parent_instance: parent.instanceId,
    mount_id: parent.program.mounts[member.mount]!.id,
    member_key: JSON.stringify(member.key ?? null),
    generation: member.ref,
    attempt: member.attempt,
    depth: 0,
    input_json: "null",
    delegations_json: "{}",
    parent_seq: seq ?? member.revision,
    ancestors_json: JSON.stringify(parent.ancestry),
  }
  return { row, target }
}
const branch = birth(first, node.name)
const middle = Kernel.boot(compile(node), undefined, {
  instanceId: branch.target.instanceId,
  ancestors: first.ancestry,
}).snapshot
const leaf = birth(middle, decision.name)
const last = Kernel.boot(compile(decision), undefined, {
  instanceId: leaf.target.instanceId,
  ancestors: middle.ancestry,
}).snapshot
const path = [root, branch.target, leaf.target]

function encode(frame: Snapshot.Frame) {
  const work = Object.fromEntries(
    frame.children.map((m) => [
      frame.program.mounts[m.mount]!.id,
      m.key === undefined ? { single: m } : {},
    ]),
  )
  return {
    encoded: JSON.stringify({ states: frame.states, status: frame._tag, work }),
    put: frame.children
      .filter((m) => m.key !== undefined)
      .map((m) => ({
        mount_id: frame.program.mounts[m.mount]!.id,
        member_key: JSON.stringify(m.key),
        member_json: JSON.stringify(m),
      })),
    remove: [],
  }
}
type Change = Omit<Commit, "startId">
function change(frame: Snapshot.Frame, seq = 1): Change {
  return {
    ...encode(frame),
    epoch: 1,
    previous: seq - 1,
    status: "running",
    through: 0,
    step: {
      seq,
      occurred_at: seq,
      event_json: "{}",
      provenance_json: '{"_tag":"ExternalAdmission","admissionId":"test"}',
      trace_json: "[]",
      undo_json: "[]",
    },
  }
}
/** Commit a change of the machine that is at this address now. */
const advance = (store: Storage, target: Target, step: Change) =>
  Effect.flatMap(store.head(target), (head) =>
    store.commit(target, { ...step, epoch: head!.epoch, startId: head!.start_id }),
  )
const seed = Effect.gen(function* () {
  const store = yield* driverStorage
  yield* store.reserve(root)
  yield* advance(store, root, change(first))
  yield* store.db.transaction(Births.create(store.db, [branch.row, leaf.row], []))
  yield* store.reserve(branch.target)
  yield* advance(store, branch.target, change(middle))
  yield* store.reserve(leaf.target)
  yield* advance(store, leaf.target, change(last))
  return store
})

const decisionChange = Migration.make({
  migrationId: "decision-2",
  from: decision,
  to: decision,
  rejection: Schema.TaggedStruct("DecisionFailed", {}),
  migrate: () => decision.restore({ _tag: "Running", configuration: [new Decision()] }),
})
const nodeChange = Migration.make({
  migrationId: "node-2",
  from: node,
  to: node,
  rejection: Schema.TaggedStruct("NodeFailed", {}),
  migrate: (source) =>
    node.restore({
      _tag: "Running",
      configuration: [new Node()],
      dispositions: [Migration.retain(Option.getOrThrow(source.child(decision)), decision)],
    }),
})
const Refused = Schema.TaggedStruct("GraphFailed", {})
function graphChange(refuse: () => boolean = () => false, migrationId = "graph-2") {
  return Migration.make({
    migrationId,
    from: graph,
    to: graph,
    rejection: Refused,
    migrate: (source) =>
      refuse()
        ? Effect.fail(Refused.make({}))
        : graph.restore({
            _tag: "Running",
            configuration: [new Graph()],
            dispositions: [Migration.retain(Option.getOrThrow(source.child(Nodes, "N")), Nodes)],
          }),
  })
}
const declaration = graphChange()
const fence = {
  target: root,
  sourceSeq: 1,
  migrationId: declaration.migrationId,
  epoch: SM.deriveEpoch({ root, sourceSeq: 1, migrationId: declaration.migrationId }),
}
const select = (candidate: SM.Candidate) =>
  candidate.chartName === node.name
    ? Option.some(SM.child(nodeChange))
    : Option.some(SM.child(decisionChange))
const tree = { declaration, rootId: root.instanceId, child: select }
const single = { declaration, instanceId: root.instanceId }
const participant: SM.Participant = {
  decode: ({ target, head, from }) =>
    Effect.gen(function* () {
      const frame = [first, middle, last].find((f) => f.chartName === target.chartName)
      if (!frame || frame.program.chart !== from) return yield* new SM.MigrationSourceChanged(target)
      const snapshot = new Snapshot.Frame(
        frame.program,
        target.instanceId,
        head.seq,
        frame.active,
        frame.data,
        frame.facets,
      )
      return {
        snapshot,
        prepare: (plan) =>
          Effect.succeed({
            ...encode(plan.snapshot),
            stop: Effect.void,
            wake: Effect.void,
          }),
      }
    }),
}
function run<E>(
  prefix: string,
  program: Effect.Effect<void, E, StatechartStorage | SM.MigrationParticipant | SqlClient.SqlClient>,
  owner = participant,
) {
  return Effect.runPromise(
    program.pipe(
      Effect.provideService(SM.MigrationParticipant, owner),
      Effect.provide(database({ prefix })),
    ),
  )
}

it("reopens the installed schema without changing heads, memberships, births or deliveries", async () =>
  run(
    "mig_reopen",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      const before = yield* store.head(root)
      const members = yield* store.members(root)
      yield* store.duties.enqueue([duty(1)])
      const deliveries = yield* store.duties.list(root)
      expect(deliveries).toHaveLength(1)
      const reopened = yield* make({ prefix: "mig_reopen" })
      expect(yield* sql`SELECT version FROM mig_reopen_version`).toEqual([{ version: 0x4d4f5401 }])
      expect(yield* reopened.head(root)).toEqual(before)
      expect(yield* reopened.members(root)).toEqual(members)
      expect(yield* reopened.duties.list(root)).toEqual(deliveries)
      const born = yield* Births.lookup(reopened.db, leaf.target)
      expect({ ...born, input_json: yield* Births.input(reopened.db, leaf.target) }).toEqual(leaf.row)
      expect(yield* openFences(reopened.db, path)).toEqual([])
      expect(yield* sql`SELECT * FROM mig_reopen_migration_receipts`).toEqual([])
    }),
  ))

function duty(seq: number) {
  return {
    id: "wake",
    chart_name: root.chartName,
    instance_id: root.instanceId,
    seq,
    action_index: 0,
    kind: "Timer",
    source: "Step" as const,
    destination: "worker",
    lane: null,
    payload_json: "{}",
    next_deliver_at: 500,
  }
}

// Keep the outcome visible in a failing assertion if a fence check is lost.
function writeOutcome<E>(attempt: Effect.Effect<void, E>) {
  return Effect.match(attempt, {
    onFailure: (error) => error,
    onSuccess: () => ({ operation: "Committed" }),
  })
}

it("blocks ordinary writes to a fenced root and its descendants with one batched fence query per commit", async () =>
  run(
    "mig_ancestry",
    Effect.gen(function* () {
      const store = yield* seed
      yield* SM.beginMigrationFence(fence)
      const queries: string[] = []
      const capture: Statement.Transformer = (stmt) =>
        Effect.sync(() => {
          queries.push(stmt.compile()[0])
          return stmt
        })
      const write = (target: Target, frame: Snapshot.Frame) =>
        advance(store, target, change(frame, 2)).pipe(
          writeOutcome,
          Effect.provideService(Statement.CurrentTransformer, capture),
        )
      expect(yield* write(root, first)).toMatchObject({ operation: "MigrationFenceActive" })
      expect(yield* write(branch.target, middle)).toMatchObject({ operation: "MigrationFenceActive" })
      expect(yield* write(leaf.target, last)).toMatchObject({ operation: "MigrationFenceActive" })
      const lookups = queries.filter((q) => q.includes("migration_fences"))
      expect(lookups).toHaveLength(3)
      expect(new Set(lookups).size).toBe(1)
      expect(lookups[0]).toContain(" IN (")
      expect(lookups[0]?.includes("FOR SHARE")).toBe(postgres)
      expect(
        yield* Effect.flip(
          store.compareAndSet(leaf.target, {
            ...change(last, 2),
            startId: (yield* store.head(leaf.target))!.start_id,
          }),
        ),
      ).toMatchObject({
        operation: "MigrationFenceActive",
      })
      expect(
        yield* Effect.flip(advance(store, leaf.target, { ...change(last, 2), status: "cancelled" })),
      ).toMatchObject({
        operation: "MigrationFenceActive",
      })
      expect(yield* Effect.flip(SM.closeMigrationFence({ target: root, epoch: "old" }))).toMatchObject({
        _tag: "StaleMigrationEpoch",
      })
      expect(yield* SM.abort({ epoch: "old" })).toBe(0)
      yield* SM.closeMigrationFence(fence)
      yield* advance(store, leaf.target, change(last, 2))
      expect((yield* store.head(leaf.target))?.seq).toBe(2)
    }),
  ))

it("checks stale self and missing ancestor epochs and rolls every part of a failed migration back", async () =>
  run(
    "mig_atomic",
    Effect.gen(function* () {
      const store = yield* seed
      const { db } = store
      const commit: MigrationCommit = {
        startId: (yield* store.head(root))!.start_id,
        ...change(first, 2),
        migrationEpoch: fence.epoch,
        migrationId: fence.migrationId,
        lineage: '{"new":true}',
        duties: [duty(2)],
        put: [{ mount_id: "replacement", member_key: "x", member_json: "{}" }],
        remove: [{ mount_id: branch.row.mount_id, member_key: branch.row.member_key }],
      }
      expect(yield* Effect.flip(store.commitMigration(root, commit))).toMatchObject({
        operation: "StaleMigrationEpoch",
      })
      yield* SM.beginMigrationFence(fence)
      expect(
        yield* writeOutcome(store.commitMigration(root, { ...commit, migrationEpoch: "obsolete" })),
      ).toMatchObject({
        operation: "StaleMigrationEpoch",
      })
      expect(yield* Effect.flip(store.commitMigration(root, { ...commit, previous: 2 }))).toMatchObject({
        operation: "StaleEpochOrSequence",
      })
      expect(
        yield* Effect.flip(
          store.commitMigration(leaf.target, {
            ...commit,
            startId: (yield* store.head(leaf.target))!.start_id,
          }),
        ),
      ).toMatchObject({
        operation: "MissingAncestorFence",
      })
      expect(
        yield* Effect.flip(
          store.commitMigration(branch.target, {
            ...commit,
            startId: (yield* store.head(branch.target))!.start_id,
            migrationEpoch: "old",
          }),
        ),
      ).toMatchObject({
        operation: "StaleMigrationEpoch",
      })
      expect(
        yield* Effect.flip(
          store.commitMigration(root, {
            ...commit,
            writeSidecars: Effect.fail(failure(root, "Injected", 0)),
          }),
        ),
      ).toMatchObject({ operation: "Injected" })
      expect(yield* store.members(root)).toEqual(change(first).put)
      expect(yield* store.duties.list(root)).toEqual([])
      expect(yield* store.head(root)).toMatchObject({ seq: 1, lineage_json: "{}" })
      expect(yield* SM.listReceiptsByEpoch(fence)).toEqual([])
      expect(yield* openFences(db, path)).toHaveLength(1)
      yield* store.commitMigration(root, commit)
      expect(yield* store.head(root)).toMatchObject({ seq: 2, lineage_json: commit.lineage })
      expect(yield* store.members(root)).toEqual(commit.put)
      expect(yield* store.duties.list(root)).toMatchObject([duty(2)])
      expect(JSON.stringify((yield* store.inspect.steps(root)).at(-1)?.event)).toBe(
        JSON.stringify({
          _tag: "Migrate",
          migrationId: fence.migrationId,
          sourceSeq: 1,
          epoch: fence.epoch,
        }),
      )
      expect(yield* SM.findMigrationReceipt(fence)).toMatchObject({
        seq: 2,
        sourceSeq: 1,
        epoch: fence.epoch,
      })
      expect(yield* openFences(db, path)).toEqual([])
    }),
  ))

it("replays only a current migration receipt, even while parked, and permits the same change after a later step", async () => {
  const order: string[] = []
  const owner: SM.Participant = {
    decode: (request) =>
      Effect.gen(function* () {
        const decoded = yield* participant.decode(request)
        order.push("decode")
        return {
          ...decoded,
          prepare: (plan) =>
            Effect.gen(function* () {
              order.push("prepare")
              const write = yield* decoded.prepare(plan)
              return {
                ...write,
                stop: Effect.gen(function* () {
                  const row = yield* request.store.head(root)
                  expect(row?.seq).toBe(request.head.seq)
                  order.push("stop")
                }),
                wake: Effect.gen(function* () {
                  const row = yield* request.store.head(root)
                  expect(row?.seq).toBe(plan.snapshot.seq)
                  expect(yield* openFences(request.store.db, path)).toEqual([])
                  order.push("wake")
                }),
              }
            }),
        }
      }),
  }
  await run(
    "mig_replay",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      expect(yield* Effect.flip(SM.migrate({ ...single, instanceId: "unknown" }))).toMatchObject({
        _tag: "MigrationSourceNotFound",
      })
      expect(yield* Effect.flip(SM.migrate({ ...single, declaration: { ...declaration } }))).toMatchObject({
        _tag: "MigrationDeclarationMismatch",
      })
      expect(yield* Effect.flip(SM.migrate({ ...single, migrationEpoch: "stale" }))).toMatchObject({
        _tag: "StaleMigrationEpoch",
      })
      expect(order).toEqual([])
      const result = yield* SM.migrate(single)
      expect(result).toEqual({
        _tag: "Migrated",
        migrationId: fence.migrationId,
        sourceSeq: 1,
        seq: 2,
        epoch: fence.epoch,
      })
      expect(order).toEqual(["decode", "prepare", "stop", "wake"])
      const replay = { ...result, _tag: "AlreadyMigrated" }
      expect(yield* SM.migrate(single)).toEqual(replay)
      yield* sql`UPDATE mig_replay_heads SET incident_id='incident',status='parked' WHERE chart_name='Graph'`
      expect(yield* SM.migrate(single)).toEqual(replay)
      expect(
        yield* Effect.flip(SM.migrate({ ...single, declaration: graphChange(undefined, "another") })),
      ).toMatchObject({ _tag: "MigrationParkedInstance" })
      expect(order).toHaveLength(4)
      yield* sql`UPDATE mig_replay_heads SET incident_id=NULL,status='running' WHERE chart_name='Graph'`
      yield* advance(store, root, change(first, 3))
      expect(
        yield* SM.findMigrationReceipt({ target: root, migrationId: fence.migrationId }),
      ).toBeUndefined()
      expect(yield* SM.findMigrationReceipt(fence)).toMatchObject({ seq: 2 })
      const next = yield* SM.migrate(single)
      expect(next).toMatchObject({ _tag: "Migrated", sourceSeq: 3, seq: 4 })
      expect(next.epoch).not.toBe(fence.epoch)
      expect(order).toHaveLength(8)
    }),
    owner,
  )
})

it("fences every level for the explicit grandchild path and rejects stale, absent and expired reservations", async () =>
  run(
    "mig_explicit",
    Effect.gen(function* () {
      const store = yield* seed
      const request = {
        declaration: decisionChange,
        instanceId: leaf.target.instanceId,
        migrationEpoch: fence.epoch,
      }
      expect(yield* Effect.flip(SM.migrate(request))).toMatchObject({ _tag: "MissingAncestorFence" })
      yield* SM.beginMigrationFence(fence)
      expect(yield* Effect.flip(SM.migrate(request))).toMatchObject({ _tag: "MissingAncestorFence" })
      expect(yield* Effect.flip(SM.beginMigrationFence(fence))).toMatchObject({
        _tag: "MigrationFenceActive",
      })
      yield* SM.beginMigrationFence({
        ...fence,
        target: branch.target,
        migrationId: nodeChange.migrationId,
      })
      expect(yield* Effect.flip(SM.migrate({ ...request, migrationEpoch: "stale" }))).toMatchObject({
        _tag: "StaleMigrationEpoch",
      })
      expect(yield* SM.migrate(request)).toMatchObject({ _tag: "Migrated", epoch: fence.epoch })
      expect(yield* SM.migrate(request)).toMatchObject({ _tag: "AlreadyMigrated", epoch: fence.epoch })
      expect(yield* Effect.flip(SM.migrate({ ...request, migrationEpoch: "different" }))).toMatchObject({
        _tag: "ChildMigrationAcknowledgementMismatch",
      })
      expect(yield* openFences(store.db, path)).toHaveLength(2)
      expect(yield* SM.recoverOrphaned({ beforeMs: 0 })).toEqual([])
      expect(yield* SM.recoverOrphaned({ beforeMs: (yield* Clock.currentTimeMillis) + 1 })).toEqual([
        fence.epoch,
      ])
      expect(yield* openFences(store.db, path)).toEqual([])
      expect(yield* SM.listReceiptsByEpoch(fence)).toHaveLength(1)
    }),
  ))

it("commits a child tree leaves first, keeps partial successes and acknowledges them only under their original epoch", async () =>
  run(
    "mig_partial",
    Effect.gen(function* () {
      const store = yield* seed
      let refuses = true
      const job = SM.migrateTree({ ...tree, declaration: graphChange(() => refuses) })
      type Tags = Extract<
        Effect.Error<typeof job>,
        { _tag: "GraphFailed" | "DecisionFailed" | "NodeFailed" }
      >["_tag"]
      expectTypeOf<Tags>().toEqualTypeOf<"GraphFailed" | "DecisionFailed" | "NodeFailed">()
      expect(yield* Effect.flip(job)).toEqual({ _tag: "GraphFailed" })
      expect(yield* openFences(store.db, path)).toEqual([])
      expect((yield* SM.listReceiptsByEpoch(fence)).map((r) => r.chartName).sort()).toEqual([
        "Decision",
        "Node",
      ])
      expect((yield* store.head(root))?.seq).toBe(1)
      expect(
        yield* Effect.flip(SM.migrateTree({ ...tree, declaration: graphChange(undefined, "different") })),
      ).toMatchObject({
        _tag: "ChildMigrationAcknowledgementMismatch",
        chartName: "Node",
      })
      refuses = false
      const result = yield* job
      expect(result.committed.map((r) => r.chartName)).toEqual(["Graph"])
      expect(result.epoch).toEqual(fence.epoch)
      expect(yield* SM.listReceiptsByEpoch(fence)).toHaveLength(3)
      expect(yield* job).toMatchObject({
        root: { _tag: "AlreadyMigrated", seq: 2 },
        epoch: fence.epoch,
        committed: [],
      })
      expect(yield* openFences(store.db, path)).toEqual([])
    }),
  ))

it("publishes in descendant order under one epoch and blocks an ordinary parent commit during preparation", async () => {
  const started = Deferred.makeUnsafe<void>()
  const resume = Deferred.makeUnsafe<void>()
  const owner: SM.Participant = {
    decode: (request) =>
      Effect.gen(function* () {
        if (request.target.chartName === "Decision") {
          yield* Deferred.succeed(started, undefined)
          yield* Deferred.await(resume)
        }
        return yield* participant.decode(request)
      }),
  }
  await run(
    "mig_barrier",
    Effect.gen(function* () {
      const store = yield* seed
      const fiber = yield* SM.migrateTree(tree).pipe(Effect.forkChild)
      yield* Deferred.await(started)
      const active = yield* openFences(store.db, path)
      expect(active.map((f) => f.migration_epoch)).toEqual([fence.epoch, fence.epoch, fence.epoch])
      expect(yield* Effect.flip(advance(store, branch.target, change(middle, 2)))).toMatchObject({
        operation: "MigrationFenceActive",
      })
      yield* Deferred.succeed(resume, undefined)
      const result = yield* Fiber.join(fiber)
      expect(result.committed.map((r) => r.chartName)).toEqual(["Decision", "Node", "Graph"])
      expect(result.committed.every((r) => r.epoch === result.epoch)).toBe(true)
      expect(yield* openFences(store.db, path)).toEqual([])
    }),
    owner,
  )
})

const retryingParent = JSON.stringify({
  work: { [leaf.row.mount_id]: { single: { ...middle.children[0]!, status: "Retrying" } } },
})

it("shows the checks of a tree upgrade what each machine was saved with", async () => {
  const seen: [chart: string, lineage: string, head: string][] = []
  const owner: SM.Participant = {
    ...participant,
    check: ({ target, head }) =>
      Effect.sync(() => void seen.push([target.chartName, head.lineage_json, head.head_json])),
  }
  // A checkpoint of this size is saved in more than one row.
  const { encoded } = change(first)
  const large = JSON.stringify({ ...JSON.parse(encoded), states: { Graph: { text: "n".repeat(3000) } } })
  await run(
    "mig_described",
    Effect.gen(function* () {
      const store = yield* seed
      yield* advance(store, leaf.target, { ...change(last, 2), lineage: '{"release":"1"}' })
      yield* advance(store, root, { ...change(first, 2), encoded: large })
      yield* SM.migrateTree(tree)
      expect(seen).toEqual([
        [decision.name, '{"release":"1"}', change(last).encoded],
        [node.name, "{}", change(middle).encoded],
        [graph.name, "{}", large],
      ])
    }),
    owner,
  )
})

it("preflights a declined parent's Retrying descendant, then executes through selected parents only", async () =>
  run(
    "mig_decline",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      yield* sql`UPDATE mig_decline_heads SET head_json=${retryingParent} WHERE chart_name='Node'`
      yield* Births.create(store.db, [], [leaf.target])
      const seen: string[] = []
      const decline = {
        ...tree,
        child: (candidate: SM.Candidate) => {
          seen.push(candidate.chartName)
          return candidate.chartName === "Node" ? Option.none() : Option.some(SM.child(decisionChange))
        },
      }
      yield* sql`UPDATE mig_decline_heads SET incident_id='held' WHERE chart_name='Decision'`
      expect(yield* Effect.flip(SM.migrateTree(decline))).toMatchObject({
        _tag: "MigrationParkedInstance",
        chartName: "Decision",
      })
      expect(seen).toEqual(["Node", "Decision"])
      expect(yield* sql`SELECT * FROM mig_decline_migration_fences`).toEqual([])
      yield* sql`UPDATE mig_decline_heads SET incident_id=NULL WHERE chart_name='Decision'`
      expect(
        yield* Effect.flip(
          SM.migrateTree({
            ...tree,
            child: (candidate) =>
              candidate.chartName === "Node" ? Option.none() : Option.some(SM.child(nodeChange)),
          }),
        ),
      ).toMatchObject({ _tag: "ChildDeclarationMismatch", chartName: "Decision" })
      expect(yield* sql`SELECT * FROM mig_decline_migration_fences`).toEqual([])
      expect((yield* SM.migrateTree(decline)).committed.map((r) => r.chartName)).toEqual(["Graph"])
      expect((yield* store.head(branch.target))?.seq).toBe(1)
      expect((yield* store.head(leaf.target))?.seq).toBe(1)
    }),
  ))

it("allows only a terminal migration of the exact closed attempt held for retry", async () => {
  const ended = new Snapshot.Frame(
    last.program,
    last.instanceId,
    2,
    last.active,
    last.data,
    last.facets,
    "Interrupted",
  )
  const finish = Migration.make({
    migrationId: "retire-decision",
    from: decision,
    to: decision,
    rejection: Schema.Never,
    migrate: () => decision.restore({ _tag: "Cancelled", configuration: [new Decision()] }),
  })
  const owner: SM.Participant = {
    decode: (request) =>
      Effect.map(participant.decode(request), (decoded) =>
        request.target.instanceId === ended.instanceId ? { ...decoded, snapshot: ended } : decoded,
      ),
  }
  await run(
    "mig_terminal",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      yield* advance(store, leaf.target, { ...change(ended, 2), status: "interrupted" })
      yield* Births.create(store.db, [], [leaf.target])
      yield* SM.beginMigrationFence(fence)
      yield* SM.beginMigrationFence({
        ...fence,
        target: branch.target,
        migrationId: nodeChange.migrationId,
      })
      const request = { declaration: finish, instanceId: ended.instanceId, migrationEpoch: fence.epoch }
      // A closed edge by itself gives no permission to migrate.
      expect(yield* Effect.flip(SM.migrate(request))).toMatchObject({ operation: "OwnershipFenceClosed" })
      yield* sql`UPDATE mig_terminal_heads SET head_json=${retryingParent} WHERE chart_name='Node'`
      expect(yield* Effect.flip(SM.migrate({ ...request, declaration: decisionChange }))).toMatchObject({
        _tag: "MigrationChildNotActive",
      })
      expect(yield* store.head(leaf.target)).toMatchObject({ seq: 2 })
      expect(yield* Effect.flip(advance(store, leaf.target, change(last, 3)))).toMatchObject({
        operation: "OwnershipFenceClosed",
      })
      expect(yield* SM.migrate(request)).toMatchObject({ _tag: "Migrated", seq: 3 })
      expect(yield* store.head(leaf.target)).toMatchObject({ status: "cancelled", seq: 3 })
      expect(yield* SM.abort(fence)).toBe(2)
      expect(yield* sql`SELECT open FROM mig_terminal_ownership WHERE chart_name='Decision'`).toEqual([
        { open: 0 },
      ])
    }),
    owner,
  )
})

it("keeps ancestor closure and Park authoritative when a child is held for retry", async () =>
  run(
    "mig_retry_guard",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      yield* SM.beginMigrationFence(fence)
      yield* SM.beginMigrationFence({
        ...fence,
        target: branch.target,
        migrationId: nodeChange.migrationId,
      })
      yield* sql`UPDATE mig_retry_guard_heads SET head_json=${retryingParent} WHERE chart_name='Node'`
      yield* Births.create(store.db, [], [leaf.target])
      const open = SM.beginMigrationFence({
        ...fence,
        target: leaf.target,
        migrationId: decisionChange.migrationId,
      })
      yield* sql`UPDATE mig_retry_guard_heads SET incident_id='parked' WHERE chart_name='Graph'`
      expect(yield* Effect.flip(open)).toMatchObject({ _tag: "MigrationParkedInstance" })
      yield* sql`UPDATE mig_retry_guard_heads SET incident_id=NULL WHERE chart_name='Graph'`
      yield* Births.create(store.db, [], [branch.target])
      expect(yield* Effect.flip(open)).toMatchObject({ operation: "OwnershipFenceClosed" })
      expect(yield* SM.abort(fence)).toBe(2)
    }),
  ))

it("cleans up after interruption without holding a database transaction across participant work", async () => {
  const started = Deferred.makeUnsafe<void>()
  const paused: SM.Participant = {
    decode: () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
  }
  await run(
    "mig_interrupt",
    Effect.gen(function* () {
      const store = yield* seed
      const fiber = yield* SM.migrateTree({ ...tree, child: SM.noChildren }).pipe(Effect.forkChild)
      yield* Deferred.await(started)
      expect(yield* openFences(store.db, path)).toHaveLength(1)
      expect(yield* Effect.flip(advance(store, leaf.target, change(last, 2)))).toMatchObject({
        operation: "MigrationFenceActive",
      })
      yield* Fiber.interrupt(fiber)
      expect(yield* openFences(store.db, path)).toEqual([])
      yield* advance(store, leaf.target, change(last, 2))
      expect(yield* SM.abort(fence)).toBe(0)
    }),
    paused,
  )
})

it("uses the migration fence key index for an entire ancestry in one round trip", async () =>
  run(
    "mig_plan",
    Effect.gen(function* () {
      const store = yield* seed
      const { db } = store
      const { sql } = db
      yield* SM.beginMigrationFence(fence)
      const neighbors = postgres
        ? sql`SELECT generate_series(1,20000) AS i`
        : sql`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
            SELECT i FROM n`
      yield* sql`INSERT INTO mig_plan_migration_fences
      (chart_name,instance_id,migration_epoch,root_chart,root_instance,migration_id,status,created_at,updated_at)
      SELECT 'Graph','neighbor-'||i,'old-'||i,'Graph','neighbor-'||i,'migration','open',1,1
      FROM (${neighbors}) AS neighbors`
      yield* sql`ANALYZE mig_plan_migration_fences`
      const lookup = openFences(db, path)
      const rows = postgres
        ? (yield* sql<{ "QUERY PLAN": string }>`EXPLAIN (ANALYZE, BUFFERS) ${lookup}`).map(
            (r) => r["QUERY PLAN"],
          )
        : (yield* sql<{ detail: string }>`EXPLAIN QUERY PLAN ${lookup}`).map((r) => r.detail)
      const plan = rows.join("\n")
      console.log(plan)
      expect(plan).toMatch(
        postgres
          ? /Index (?:Only )?Scan using mig_plan_migration_fences_pkey/
          : /SEARCH mig_plan_migration_fences USING INDEX .*\(chart_name=\? AND instance_id=\?\)/,
      )
      expect(plan).not.toContain(
        postgres ? "Seq Scan on mig_plan_migration_fences" : "SCAN mig_plan_migration_fences",
      )
    }),
  ))

it("refuses cyclic ancestry before creating any fence, and never keeps a child without a birth", async () =>
  run(
    "mig_invalid",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      yield* store.db.transaction(
        Births.create(
          store.db,
          [
            {
              ...leaf.row,
              child_chart: root.chartName,
              child_instance: root.instanceId,
              parent_chart: leaf.target.chartName,
              parent_instance: leaf.target.instanceId,
            },
          ],
          [],
        ),
      )
      expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject({ _tag: "MigrationCycleDetected" })
      expect(yield* sql`SELECT * FROM mig_invalid_migration_fences`).toEqual([])
      yield* sql`DELETE FROM mig_invalid_births WHERE child_chart='Graph'`
      yield* sql`DELETE FROM mig_invalid_ownership WHERE chart_name='Graph'`
      yield* sql`DELETE FROM mig_invalid_births WHERE child_chart='Decision'`
      yield* SM.beginMigrationFence(fence)
      expect(
        yield* Effect.flip(
          SM.migrate({
            declaration: nodeChange,
            instanceId: branch.target.instanceId,
            migrationEpoch: fence.epoch,
          }),
        ),
      ).toMatchObject({ _tag: "ChildMigrationAcknowledgementMismatch", ...branch.target })
      expect(yield* store.head(branch.target)).toMatchObject({ seq: 1 })
      expect(yield* SM.listReceiptsByEpoch(fence)).toEqual([])
      expect(yield* SM.abort(fence)).toBe(1)
    }),
  ))

it("refuses to migrate a child back to Running after its parent dropped this exact keyed attempt", async () =>
  run(
    "mig_orphan",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      yield* sql`DELETE FROM mig_orphan_members WHERE chart_name='Graph'`
      expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject({
        _tag: "ChildMigrationAcknowledgementMismatch",
        ...branch.target,
      })
      expect(yield* sql`SELECT * FROM mig_orphan_migration_fences`).toEqual([])
      yield* SM.beginMigrationFence(fence)
      expect(
        yield* Effect.flip(
          SM.migrate({
            declaration: nodeChange,
            instanceId: branch.target.instanceId,
            migrationEpoch: fence.epoch,
          }),
        ),
      ).toMatchObject({ _tag: "MigrationChildNotActive", ...branch.target })
      expect(yield* store.head(branch.target)).toMatchObject({ seq: 1 })
      expect(yield* SM.listReceiptsByEpoch(fence)).toEqual([])
      expect(yield* SM.abort(fence)).toBe(1)
    }),
  ))

it("returns the current receipt after a lost wake without running the transformation twice", async () => {
  let decodes = 0
  const owner: SM.Participant = {
    decode: (request) =>
      Effect.gen(function* () {
        decodes++
        const decoded = yield* participant.decode(request)
        return {
          ...decoded,
          prepare: (plan) =>
            Effect.map(decoded.prepare(plan), (write) => ({
              ...write,
              wake: Effect.fail(failure(root, "WakeFailed", plan.snapshot.seq, "AfterCommit")),
            })),
        }
      }),
  }
  await run(
    "mig_wake",
    Effect.gen(function* () {
      const store = yield* seed
      expect(yield* Effect.flip(SM.migrate(single))).toMatchObject({
        operation: "WakeFailed",
        phase: "AfterCommit",
      })
      expect(yield* openFences(store.db, path)).toEqual([])
      expect(yield* store.head(root)).toMatchObject({ seq: 2 })
      expect(yield* SM.migrate(single)).toMatchObject({
        _tag: "AlreadyMigrated",
        seq: 2,
        epoch: fence.epoch,
      })
      expect(decodes).toBe(1)
    }),
    owner,
  )
})

it("leaves no single-instance reservation after a typed rejection or interrupted decode", async () => {
  const entered = Deferred.makeUnsafe<void>()
  const blocked: SM.Participant = {
    decode: () => Effect.andThen(Deferred.succeed(entered, undefined), Effect.never),
  }
  await run(
    "mig_single_abort",
    Effect.gen(function* () {
      const store = yield* seed
      expect(yield* Effect.flip(SM.migrate({ ...single, declaration: graphChange(() => true) }))).toEqual({
        _tag: "GraphFailed",
      })
      expect(yield* openFences(store.db, path)).toEqual([])
      const fiber = yield* SM.migrate(single).pipe(
        Effect.provideService(SM.MigrationParticipant, blocked),
        Effect.forkChild,
      )
      yield* Deferred.await(entered)
      expect(yield* openFences(store.db, path)).toHaveLength(1)
      yield* Fiber.interrupt(fiber)
      expect(yield* openFences(store.db, path)).toEqual([])
      expect(yield* SM.migrate({ ...single, declaration: graphChange(undefined, "fixed") })).toMatchObject({
        _tag: "Migrated",
        sourceSeq: 1,
        seq: 2,
      })
    }),
  )
})

class Alone extends State.Atomic<Alone>()("Node") {}
const lone = Statechart.make(Alone)
it("drops a child that has ended without a cancellation service, and names one that still runs", async () =>
  run(
    "mig_no_service",
    Effect.gen(function* () {
      const store = yield* seed
      const drop = Migration.make({
        from: node,
        to: lone,
        migrationId: "node-alone",
        rejection: Schema.Never,
        migrate: (s) =>
          lone.restore({
            _tag: "Running",
            configuration: [new Alone()],
            dispositions: [Migration.cancel(Option.getOrThrow(s.child(decision)))],
          }),
      })
      const upgrade = SM.migrateTree({
        ...tree,
        child: (c) => (c.chartName === node.name ? Option.some(SM.child(drop)) : Option.none()),
      })
      expect(yield* Effect.flip(upgrade)).toMatchObject({
        _tag: "ChildMigrationAcknowledgementMismatch",
        ...leaf.target,
      })
      yield* advance(store, leaf.target, { ...change(last, 2), status: "interrupted" })
      expect((yield* upgrade).committed.map((c) => c.chartName)).toEqual(["Node", "Graph"])
      expect(
        yield* store.db.sql`SELECT open FROM mig_no_service_ownership WHERE chart_name='Decision'`,
      ).toEqual([{ open: 0 }])
    }),
  ))

it("requires the committed Cancel under the matching cleanup epoch before retiring an active child", async () =>
  run(
    "mig_cancel",
    Effect.gen(function* () {
      const store = yield* seed
      const cancel = Migration.make({
        ...declaration,
        migrate: (source) =>
          graph.restore({
            _tag: "Cancelled",
            configuration: [new Graph()],
            dispositions: [Migration.cancel(Option.getOrThrow(source.child(Nodes, "N")))],
          }),
      })
      const requested = { ...single, declaration: cancel }
      expect(
        yield* Effect.flip(
          SM.migrate({
            ...requested,
            cancelChild: ({ birth }) => Effect.succeed({ status: "cancelled", birth }),
          }),
        ),
      ).toMatchObject({ _tag: "ChildMigrationAcknowledgementMismatch", ...root })
      expect(yield* store.head(root)).toMatchObject({ seq: 1 })
      const cancelled = (frame: Snapshot.Frame, epoch: string): Change => {
        const before = change(frame, 2)
        return {
          ...before,
          status: "cancelled",
          encoded: JSON.stringify({ work: {}, status: "Cancelled" }),
          cleanupEpoch: epoch,
          step: { ...before.step, event_json: JSON.stringify({ _tag: "Cancel" }) },
        }
      }
      const result = yield* SM.migrate({
        ...requested,
        cancelChild: ({ birth, epoch }) =>
          Effect.gen(function* () {
            expect(epoch).toBe(fence.epoch)
            expect(birth.child).toEqual(branch.target)
            expect(yield* Effect.flip(advance(store, leaf.target, cancelled(last, "old")))).toMatchObject({
              operation: "MigrationFenceActive",
            })
            yield* advance(store, leaf.target, cancelled(last, epoch))
            yield* advance(store, branch.target, cancelled(middle, epoch))
            return { status: "cancelled" as const, birth }
          }),
      })
      expect(result).toMatchObject({ _tag: "Migrated", seq: 2 })
      expect(yield* store.head(root)).toMatchObject({ seq: 2, status: "cancelled" })
      expect(yield* openFences(store.db, path)).toEqual([])
    }),
  ))

it("rechecks the source owner before handing a migration to the participant", async () =>
  run(
    "mig_source_owner",
    Effect.gen(function* () {
      const store = yield* seed
      const read = store.head.bind(store)
      store.head = (target, lock) => Effect.andThen(Effect.orDie(store.reserve(target)), read(target, lock))
      expect(yield* Effect.flip(SM.migrate(single))).toMatchObject({ _tag: "MigrationSourceChanged" })
      expect(yield* openFences(store.db, path)).toEqual([])
    }),
    { decode: () => Effect.die("must not decode a successor's checkpoint") },
  ))

it("keeps the successor's ownership and drops the reservation if a runner changes before the migration CAS", async () => {
  const entered = Deferred.makeUnsafe<void>()
  const resume = Deferred.makeUnsafe<void>()
  const owner: SM.Participant = {
    decode: (request) =>
      Effect.gen(function* () {
        const decoded = yield* participant.decode(request)
        return {
          ...decoded,
          prepare: (plan) =>
            Effect.map(decoded.prepare(plan), (write) => ({
              ...write,
              stop: Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(resume)),
              wake: Effect.die("an obsolete writer must never wake work"),
            })),
        }
      }),
  }
  await run(
    "mig_handoff",
    Effect.gen(function* () {
      const store = yield* seed
      const fiber = yield* SM.migrate(single).pipe(Effect.flip, Effect.forkChild)
      yield* Deferred.await(entered)
      const grant = yield* store.reserve(root)
      yield* Deferred.succeed(resume, undefined)
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "MigrationSourceChanged" })
      expect(yield* store.head(root)).toMatchObject({ seq: 1, epoch: grant.epoch })
      expect(yield* SM.listReceiptsByEpoch(fence)).toEqual([])
      expect(yield* openFences(store.db, path)).toEqual([])
      yield* advance(store, root, { ...change(first, 2), epoch: grant.epoch })
    }),
    owner,
  )
})

it("finishes an interrupted tree upgrade after a machine it already upgraded has run again", async () =>
  run(
    "mig_advanced",
    Effect.gen(function* () {
      const store = yield* seed
      expect(yield* Effect.flip(SM.migrateTree({ ...tree, declaration: graphChange(() => true) }))).toEqual(
        { _tag: "GraphFailed" },
      )
      yield* advance(store, leaf.target, change(last, 3))
      yield* advance(store, branch.target, change(middle, 3))
      const result = yield* SM.migrateTree(tree)
      expect(result.committed.map((r) => r.chartName)).toEqual(["Graph"])
      expect(result.epoch).toBe(fence.epoch)
      expect(yield* store.head(leaf.target)).toMatchObject({ seq: 3 })
      expect(yield* openFences(store.db, path)).toEqual([])
    }),
  ))

for (const steps of [0, 1])
  it("refuses a receipt that a later migration replaced, " + steps + " steps after it", async () =>
    run(
      "mig_replaced_" + steps,
      Effect.gen(function* () {
        const store = yield* seed
        expect(
          yield* Effect.flip(SM.migrateTree({ ...tree, declaration: graphChange(() => true) })),
        ).toEqual({ _tag: "GraphFailed" })
        const epoch = "node-back"
        yield* SM.beginMigrationFence({ ...fence, migrationId: epoch, epoch })
        yield* SM.migrate({
          declaration: Migration.make({ ...nodeChange, migrationId: epoch }),
          instanceId: branch.target.instanceId,
          migrationEpoch: epoch,
        })
        yield* SM.closeMigrationFence({ target: root, epoch })
        if (steps) yield* advance(store, branch.target, change(middle, 4))
        expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject({
          _tag: "ChildMigrationAcknowledgementMismatch",
          ...branch.target,
        })
        expect(yield* store.head(root)).toMatchObject({ seq: 1 })
        expect(yield* openFences(store.db, path)).toEqual([])
      }),
    ),
  )

// The parent is saved alike in both releases. The machines below it may not be.
const known: NonNullable<SM.Participant["upgraded"]> = ({ head }) =>
  head.chart_name !== "Graph" && head.seq === 1 ? false : undefined
for (const upgraded of [known, undefined])
  it(
    "upgrades an old machine below a parent that was upgraded alone, " +
      (upgraded ? "known" : "not known") +
      " to be old",
    async () => {
      const prefix = "mig_alone_" + (upgraded ? "known" : "unknown")
      await run(
        prefix,
        Effect.gen(function* () {
          const store = yield* seed
          const { sql } = store.db
          const alone = yield* SM.migrate(single)
          const park = (incident: string | null) =>
            sql`UPDATE ${sql(prefix + "_heads")} SET status=${incident ? "parked" : "running"},incident_id=${incident}
              WHERE chart_name='Graph'`
          yield* park("incident")
          expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject({
            _tag: "MigrationParkedInstance",
            ...root,
          })
          yield* park(null)
          for (const committed of [["Decision", "Node"], []]) {
            const result = yield* SM.migrateTree(tree)
            expect(result.root).toEqual({ ...alone, _tag: "AlreadyMigrated" })
            expect(result.committed.map((r) => r.chartName)).toEqual(committed)
            expect(yield* openFences(store.db, path)).toEqual([])
          }
          expect(yield* store.head(leaf.target)).toMatchObject({ seq: 2 })
        }),
        { ...participant, ...(upgraded && { upgraded }) },
      )
    },
  )

/** The same parent, after it replaced its child at the given step. */
function replaced(parent: Snapshot.Frame, revision: number, chartName: string) {
  const member = parent.children[0]!
  const ref = JSON.stringify(JSON.parse(member.ref).with(5, revision))
  const after: Snapshot.Frame = Object.create(parent, {
    children: { value: [{ ...member, ref, revision }] },
  })
  return { after, ...birth(after, chartName) }
}

it("does not upgrade a machine that its parent's own migration created", async () =>
  run(
    "mig_own",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      yield* SM.migrate(single)
      const { after, row, target } = replaced(first, 2, node.name)
      yield* sql`UPDATE mig_own_members SET member_json=${encode(after).put[0]!.member_json} WHERE chart_name='Graph'`
      yield* store.db.transaction(Births.create(store.db, [row], [branch.target]))
      yield* store.reserve(target)
      yield* advance(store, target, change(Object.create(middle, { children: { value: [] } })))
      expect(yield* SM.migrateTree(tree)).toMatchObject({
        root: { _tag: "AlreadyMigrated" },
        committed: [],
      })
      expect(yield* store.head(target)).toMatchObject({ seq: 1 })
    }),
  ))

it("does not upgrade a machine that an upgraded one created, or accept it once it was rolled back", async () =>
  run(
    "mig_newer",
    Effect.gen(function* () {
      const store = yield* seed
      yield* Effect.flip(SM.migrateTree({ ...tree, declaration: graphChange(() => true) }))
      const newer = replaced(middle, 3, decision.name)
      yield* advance(store, branch.target, change(newer.after, 3))
      yield* store.db.transaction(Births.create(store.db, [newer.row], [leaf.target]))
      yield* store.reserve(newer.target)
      yield* advance(store, newer.target, change(last))
      for (const committed of [["Graph"], []]) {
        const result = yield* SM.migrateTree(tree)
        expect(result.committed.map((r) => r.chartName)).toEqual(committed)
      }
      const all = [root, branch.target, newer.target]
      expect(yield* store.head(newer.target)).toMatchObject({ seq: 1 })
      expect(yield* openFences(store.db, all)).toEqual([])
      const back = { migrationId: "back", epoch: "back" }
      for (const [i, target] of all.entries())
        yield* SM.beginMigrationFence({ ...back, target, sourceSeq: [2, 3, 1][i]! })
      yield* store.commitMigration(newer.target, {
        startId: (yield* store.head(newer.target))!.start_id,
        ...change(last, 2),
        migrationId: back.migrationId,
        migrationEpoch: back.epoch,
        lineage: "{}",
      })
      yield* SM.abort(back)
      const refused = { _tag: "ChildMigrationAcknowledgementMismatch", ...newer.target }
      expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject(refused)
      yield* advance(store, newer.target, change(last, 3))
      expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject(refused)
      expect(yield* openFences(store.db, all)).toEqual([])
    }),
  ))

const leaveOut = (refuse: boolean) => ({
  ...tree,
  declaration: graphChange(() => refuse),
  child: (candidate: SM.Candidate) =>
    candidate.chartName === decision.name ? Option.none() : select(candidate),
})
for (const refuse of [true, false])
  it(
    "upgrades a machine that an earlier try left out, after that try " + (refuse ? "failed" : "finished"),
    async () =>
      run(
        "mig_left_out_" + refuse,
        Effect.gen(function* () {
          const store = yield* seed
          yield* Effect.exit(SM.migrateTree(leaveOut(refuse)))
          expect(yield* store.head(branch.target)).toMatchObject({ seq: 2 })
          yield* advance(store, branch.target, change(middle, 3))
          for (const committed of [refuse ? ["Decision", "Graph"] : ["Decision"], []]) {
            const result = yield* SM.migrateTree(tree)
            expect(result.committed.map((r) => r.chartName)).toEqual(committed)
          }
          expect(yield* store.head(leaf.target)).toMatchObject({ seq: 2 })
          expect(yield* openFences(store.db, path)).toEqual([])
        }),
      ),
  )

// Every attempt keeps the address of the first one, which is older than any upgrade.
for (const before of [true, false])
  it(
    (before ? "upgrades" : "keeps") +
      " a retried machine whose last attempt started " +
      (before ? "before" : "after") +
      " the one above it was upgraded",
    async () =>
      run(
        "mig_retried_" + before,
        Effect.gen(function* () {
          const store = yield* seed
          const after: Snapshot.Frame = Object.create(middle, {
            children: { value: [{ ...middle.children[0]!, attempt: 2 }] },
          })
          const seq = before ? 2 : 3
          const retried = birth(after, decision.name, seq)
          const retry = Effect.gen(function* () {
            yield* advance(store, branch.target, change(after, seq))
            yield* store.db.transaction(Births.create(store.db, [retried.row], [leaf.target]))
            yield* store.reserve(retried.target)
            yield* advance(store, retried.target, change(last))
          })
          if (before) yield* retry
          yield* Effect.flip(SM.migrateTree(leaveOut(true)))
          yield* before ? advance(store, branch.target, change(after, 4)) : retry
          for (const committed of [before ? ["Decision", "Graph"] : ["Graph"], []]) {
            const result = yield* SM.migrateTree(tree)
            expect(result.committed.map((r) => r.chartName)).toEqual(committed)
          }
          expect(yield* store.head(retried.target)).toMatchObject({ seq: before ? 2 : 1 })
        }),
      ),
  )

const alone = { migrationEpoch: "alone" }
for (const [above, { target }, frame, id, upgrade] of [
  [
    "root",
    branch,
    middle,
    nodeChange.migrationId,
    SM.migrate({ declaration: nodeChange, instanceId: branch.target.instanceId, ...alone }),
  ],
  [
    "middle",
    leaf,
    last,
    decisionChange.migrationId,
    SM.migrate({ declaration: decisionChange, instanceId: leaf.target.instanceId, ...alone }),
  ],
] as const)
  it("refuses to repeat a migration that another attempt ran below the " + above, async () =>
    run(
      "mig_repeat_" + above,
      Effect.gen(function* () {
        const store = yield* seed
        const reservation = { epoch: alone.migrationEpoch, migrationId: id, sourceSeq: 1 }
        for (const fenced of path.slice(0, path.indexOf(target)))
          yield* SM.beginMigrationFence({ ...reservation, target: fenced })
        yield* upgrade
        yield* SM.abort(reservation)
        yield* advance(store, target, change(frame, 3))
        yield* above === "root"
          ? Effect.exit(SM.migrate(single))
          : Effect.exit(SM.migrateTree(leaveOut(true)))
        expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject({
          _tag: "ChildMigrationAcknowledgementMismatch",
          ...target,
        })
        expect(yield* store.head(target)).toMatchObject({ seq: 3 })
        expect(yield* openFences(store.db, path)).toEqual([])
      }),
    ),
  )

it("reports a finished upgrade while its machines run or park, but not past a reservation", async () =>
  run(
    "mig_finished",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      const first = yield* SM.migrateTree(tree)
      yield* advance(store, leaf.target, change(last, 3))
      yield* sql`UPDATE mig_finished_heads SET status='parked',incident_id='incident' WHERE chart_name='Node'`
      const { sourceSeq, seq, epoch } = first.root
      const again = { root: { _tag: "AlreadyMigrated", sourceSeq, seq, epoch }, epoch, committed: [] }
      expect(yield* SM.migrateTree(tree)).toMatchObject(again)
      const reservation = { target: root, sourceSeq: 2, migrationId: "other", epoch: "other" }
      yield* SM.beginMigrationFence(reservation)
      for (const incident of [null, "incident"]) {
        yield* sql`UPDATE mig_finished_heads SET incident_id=${incident} WHERE chart_name='Graph'`
        expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject({
          _tag: "MigrationFenceActive",
          ...root,
        })
      }
      expect(yield* openFences(store.db, path)).toMatchObject([{ migration_epoch: "other" }])
      yield* SM.closeMigrationFence(reservation)
      expect(yield* SM.migrateTree(tree)).toMatchObject(again)
    }),
  ))

it("upgrades an old machine below one that is already on the new release", async () => {
  const fences: string[][] = []
  await run(
    "mig_between",
    Effect.gen(function* () {
      const store = yield* seed
      const result = yield* SM.migrateTree(tree)
      expect(result.committed.map((r) => r.chartName)).toEqual(["Decision", "Graph"])
      // The machine between them is fenced until everything below it commits.
      // Both old machines are read once more before the first one commits.
      const all = ["Decision", "Graph", "Node"]
      expect(fences).toEqual([all, all, all, ["Graph"]])
      expect(yield* store.head(branch.target)).toMatchObject({ seq: 1 })
      expect(yield* openFences(store.db, path)).toEqual([])
    }),
    {
      upgraded: ({ head }) => head.chart_name === node.name,
      decode: (request) =>
        Effect.gen(function* () {
          fences.push((yield* openFences(request.store.db, path)).map((f) => f.chart_name))
          return yield* participant.decode(request)
        }),
    },
  )
})

it("locates a child by its immutable arming after both a keyed and a single site moved", async () =>
  run(
    "mig_move",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      const moved = JSON.stringify({ work: { relocated: { single: middle.children[0] } } })
      yield* sql`UPDATE mig_move_members SET mount_id='renamed' WHERE chart_name='Graph'`
      yield* sql`UPDATE mig_move_heads SET head_json=${moved} WHERE chart_name='Node'`
      const seen: string[] = []
      const result = yield* SM.migrateTree({
        ...tree,
        child: (candidate) => {
          seen.push(candidate.ref)
          return select(candidate)
        },
      })
      expect(seen).toEqual([branch.row.generation, leaf.row.generation])
      expect(result.committed.map((r) => r.chartName)).toEqual(["Decision", "Node", "Graph"])
    }),
  ))

it("migrates a live head without losing retained provider obligations on reopen", async () =>
  run(
    "mig_retained",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      yield* sql`INSERT INTO mig_retained_provider_obligations(provider_id,obligation_id,kind,payload_json,next_deliver_at)
      VALUES('archive','page','Retention','{}',42)`
      const current = yield* make({ prefix: "mig_retained" })
      expect(yield* sql`SELECT * FROM mig_retained_preparations`).toEqual([])
      expect(
        yield* SM.migrate(single).pipe(Effect.provideService(StatechartStorage, storageService(current))),
      ).toMatchObject({
        _tag: "Migrated",
        seq: 2,
      })
      expect(yield* sql`SELECT next_deliver_at FROM mig_retained_provider_obligations`).toEqual([
        { next_deliver_at: 42 },
      ])
      expect(yield* SM.findMigrationReceipt(fence)).toMatchObject({ seq: 2, epoch: fence.epoch })
      yield* sql`INSERT INTO mig_retained_version VALUES(999)`
      expect(yield* Effect.flip(make({ prefix: "mig_retained" }))).toMatchObject({
        operation: "UnknownFormat",
      })
    }),
  ))

it("returns AlreadyMigrated when retrying migrateTree after the migrated root has parked", async () =>
  run(
    "mig_parked_tree",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      const first = yield* SM.migrateTree(tree)
      expect(first.root).toMatchObject({ _tag: "Migrated", sourceSeq: 1, seq: 2 })
      yield* sql`UPDATE mig_parked_tree_heads SET status='parked', incident_id='inc-park'
        WHERE chart_name=${root.chartName} AND instance_id=${root.instanceId}`
      const retry = yield* SM.migrateTree(tree)
      expect(retry).toEqual({
        root: {
          _tag: "AlreadyMigrated",
          migrationId: tree.declaration.migrationId,
          sourceSeq: 1,
          seq: 2,
          epoch: first.epoch,
        },
        epoch: first.epoch,
        committed: [],
      })
    }),
  ))

for (const mode of ["single", "tree"])
  it("rejects a replacement with the same sequence before a " + mode + " migration", async () =>
    run(
      "mig_reused_" + mode,
      Effect.gen(function* () {
        const store = yield* driverStorage
        const target = { chartName: decision.name, instanceId: "reused" }
        const original = yield* store.reserve(target)
        yield* advance(store, target, { ...change(last), status: "done" })
        // The planner has read the old machine. Replace it just before it takes the lock.
        const transaction = store.db.transaction.bind(store.db)
        const replace = Effect.gen(function* () {
          yield* Purge.purgeEndedTree(store.db, target)
          const next = yield* store.reserve(target)
          expect(next.epoch).toBeGreaterThan(original.epoch)
          expect(next.startId).not.toBe(original.startId)
          yield* advance(store, target, change(last))
        })
        store.db.transaction = (body) => {
          store.db.transaction = transaction
          return Effect.andThen(Effect.orDie(replace), transaction(body))
        }
        const { instanceId } = target
        const upgrade =
          mode === "tree"
            ? Effect.result(
                SM.migrateTree({ declaration: decisionChange, rootId: instanceId, child: SM.noChildren }),
              )
            : Effect.result(SM.migrate({ declaration: decisionChange, instanceId }))
        expect(yield* upgrade).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "MigrationSourceChanged" },
        })
        expect(yield* store.head(target)).toMatchObject({ seq: 1, status: "running" })
        expect(yield* openFences(store.db, [target])).toEqual([])
      }),
    ),
  )

it("migrateTree that was given up leaves the fence of a new machine open if its own root was already upgraded", async () => {
  const entered = Deferred.makeUnsafe<void>()
  const resume = Deferred.makeUnsafe<void>()
  const slow: SM.Participant = {
    decode: (read) =>
      Effect.map(participant.decode(read), (decoded) => ({
        ...decoded,
        prepare: (plan) =>
          Effect.map(decoded.prepare(plan), (write) => ({
            ...write,
            wake:
              read.target.chartName === node.name
                ? Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(resume))
                : write.wake,
          })),
      })),
  }
  await run(
    "mig_replaced_upgraded",
    Effect.gen(function* () {
      const store = yield* seed
      yield* SM.migrate(single)
      const fiber = yield* Effect.forkChild(Effect.flip(SM.migrateTree(tree)))
      // The last child is upgraded. Only the root's fence is left to close.
      yield* Deferred.await(entered)
      yield* SM.recoverOrphaned({ beforeMs: (yield* Clock.currentTimeMillis) + 1 })
      yield* store.db.sql`UPDATE ${store.db.table("heads")} SET status='done'`
      yield* Purge.purgeEndedTree(store.db, root)
      yield* seed
      yield* SM.beginMigrationFence(fence)
      yield* Deferred.succeed(resume, undefined)
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "StaleMigrationEpoch" })
      expect(yield* openFences(store.db, [root])).toHaveLength(1)
    }),
    slow,
  )
})

it("refuses a reservation whose migration ID or epoch is too long to index", async () =>
  run(
    "mig_long_names",
    Effect.gen(function* () {
      const store = yield* seed
      const epoch = "x".repeat(699)
      for (const [name, kind, bytes] of [
        [{ migrationId: "é".repeat(350) }, "MigrationId", 702],
        [{ epoch }, "MigrationEpoch", 701],
      ] as const)
        expect(yield* Effect.flip(SM.beginMigrationFence({ ...fence, ...name }))).toMatchObject({
          _tag: "KeyTooLong",
          instanceId: root.instanceId,
          kind,
          bytes,
          limit: 700,
        })
      // It takes the epoch of a reservation, so it cannot save a longer one.
      expect(yield* Effect.flip(SM.migrate({ ...single, migrationEpoch: epoch }))).toMatchObject({
        _tag: "StaleMigrationEpoch",
      })
      expect(yield* openFences(store.db, [root])).toEqual([])
      const longest = { migrationId: "é".repeat(349), epoch: "x".repeat(698) }
      yield* SM.beginMigrationFence({ ...fence, ...longest })
      expect(yield* openFences(store.db, [root])).toHaveLength(1)
    }),
  ))

const reserveLeaf = SM.migrate({
  declaration: decisionChange,
  instanceId: leaf.target.instanceId,
  reserveAncestors: true,
})
it("refuses swapped ancestor descriptions and broken fields before committing a path reservation", async () =>
  run(
    "mig_path_check",
    Effect.gen(function* () {
      const store = yield* seed
      const { sql } = store.db
      const graphText = '{"chart":"Graph"}'
      const nodeText = '{"chart":"Node"}'
      yield* sql`INSERT INTO mig_path_check_manifests VALUES
      (${digest(graphText)},${nodeText}),(${digest(nodeText)},${graphText})`
      yield* sql`UPDATE mig_path_check_heads SET manifest_digest=CASE WHEN chart_name='Graph'
      THEN ${digest(graphText)} ELSE ${digest(nodeText)} END WHERE chart_name<>'Decision'`
      expect(yield* Effect.flip(reserveLeaf)).toMatchObject({
        _tag: "CheckpointIncompatible",
        ...branch.target,
      })
      expect(yield* openFences(store.db, path)).toEqual([])
      yield* sql`UPDATE mig_path_check_manifests SET manifest_json=CASE WHEN digest=${digest(graphText)}
      THEN ${graphText} ELSE ${nodeText} END`
      yield* sql`UPDATE mig_path_check_heads SET fields_json='invalid' WHERE chart_name='Graph'`
      expect(yield* Effect.flip(reserveLeaf)).toMatchObject({ _tag: "CheckpointIncompatible", ...root })
      expect(yield* openFences(store.db, path)).toEqual([])
      yield* sql`UPDATE mig_path_check_heads SET fields_json=NULL WHERE chart_name='Graph'`
      yield* SM.beginMigrationFence(fence)
      expect(yield* Effect.flip(reserveLeaf)).toMatchObject({ _tag: "MigrationFenceActive", ...root })
      expect(yield* openFences(store.db, path)).toMatchObject([{ migration_epoch: fence.epoch }])
      yield* SM.closeMigrationFence(fence)
      expect(yield* reserveLeaf).toMatchObject({ _tag: "Migrated" })
    }),
  ))

it("locks a grandchild path leaf first in one statement and reserves it against a concurrent tree", async () =>
  run(
    "mig_path",
    Effect.gen(function* () {
      const store = yield* seed
      const locked = yield* Deferred.make<void>()
      const proceed = yield* Deferred.make<void>()
      const locks: unknown[] = []
      const inserts: string[] = []
      const capture: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          const [text, params] = statement.compile()
          if (text.includes("ORDER BY input.position") && text.includes("mig_path_heads"))
            locks.push(JSON.parse(String(params[0])))
          if (text.includes("INSERT INTO") && text.includes("mig_path_migration_fences")) inserts.push(text)
          return statement
        })
      const active = yield* reserveLeaf.pipe(
        Effect.provideService(SM.MigrationParticipant, {
          decode: (read) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(locked, undefined)
              yield* Deferred.await(proceed)
              return yield* participant.decode(read)
            }),
        }),
        Effect.provideService(Statement.CurrentTransformer, capture),
        Effect.forkChild,
      )
      yield* Deferred.await(locked)
      expect(locks).toEqual([
        [...path].reverse().map(({ chartName, instanceId }, position) => ({
          chart_name: chartName,
          instance_id: instanceId,
          position,
        })),
      ])
      expect(inserts).toHaveLength(1)
      const held = yield* openFences(store.db, path)
      expect(held).toHaveLength(3)
      expect(yield* Effect.flip(SM.migrateTree(tree))).toMatchObject({ _tag: "MigrationFenceActive" })
      expect(yield* openFences(store.db, path)).toEqual(held)
      yield* Deferred.succeed(proceed, undefined)
      expect(yield* Fiber.join(active)).toMatchObject({ _tag: "Migrated" })
      expect(yield* openFences(store.db, path)).toEqual([])
    }).pipe(Effect.timeout("5 seconds")),
  ))

it.skipIf(!postgres)(
  "holds the leaf but leaves the root free while waiting for the middle head",
  async () =>
    run(
      "mig_path_wait",
      Effect.gen(function* () {
        const store = yield* seed
        const { sql } = store.db
        const start = yield* Deferred.make<void>()
        // Fork outside the holder's transaction so the migration uses a different connection.
        const migration = yield* Effect.forkChild(Effect.andThen(Deferred.await(start), reserveLeaf))
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`SELECT seq FROM mig_path_wait_heads WHERE chart_name='Node' FOR UPDATE`
            yield* Deferred.succeed(start, undefined)
            while (true) {
              const waiting = yield* sql`SELECT pid FROM pg_locks
          WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`
              if (waiting.length) break
              yield* Effect.yieldNow
            }
            const available =
              yield* sql`SELECT chart_name FROM mig_path_wait_heads WHERE chart_name<>'Node' FOR UPDATE SKIP LOCKED`
            expect(available).toEqual([{ chart_name: "Graph" }])
          }).pipe(Effect.timeout("3 seconds")),
        )
        expect(yield* Fiber.join(migration)).toMatchObject({ _tag: "Migrated" })
        expect(yield* openFences(store.db, path)).toEqual([])
      }),
    ),
)
