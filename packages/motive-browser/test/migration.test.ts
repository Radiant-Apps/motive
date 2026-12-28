import { expect, it } from "@effect/vitest"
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
  Logger,
  Option,
  Schedule,
  Schema,
  SchemaTransformation,
  Stream,
} from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory, IDBKeyRange } from "fake-indexeddb"
import {
  Activity,
  Migration,
  Resource,
  Retry,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  BrowserStatechartEngine,
  BrowserStatechartClient,
  type SharedWorkerConnectEvent,
  type SharedWorkerHostLike,
} from "../src/index.js"
import {
  BrowserGeneration,
  runWithRuntime,
  BrowserMigration as SM,
  BrowserMigrationParticipant,
  IndexedDbStorageService,
  IndexedDbStorage,
  IndexedDbStore,
  IndexedDbDatabase,
} from "../src/internal.js"

const config = () => ({ database: "browser-migrations", namespace: "worker", indexedDB: new IDBFactory() })

const Ping = Schema.TaggedStruct("Ping", {})
const decisionRules = Rules.of<typeof Decision>()
class Decision extends State.Atomic<Decision>()("Decision") {
  static rules = decisionRules(this, ({ on }) => [on(Ping)])
}
const decision = Statechart.make(Decision, { accepts: [Ping] })
const DecisionSite = decision.as("Review")
const nodeRules = Rules.of<typeof Node>()
class Node extends State.Atomic<Node>()("Node") {
  static rules = nodeRules(this, ({ on, spawn }) => [on(Ping), spawn(DecisionSite)])
}
const node = Statechart.make(Node, { accepts: [Ping] })
const Nodes = node.each("Nodes")
const graphRules = Rules.of<typeof Graph>()
class Graph extends State.Atomic<Graph>()("Graph") {
  static rules = graphRules(this, ({ spawn }) => [spawn(Nodes, () => ["N-001"])])
}
const graph = Statechart.make(Graph)
const root = { chartName: graph.name, instanceId: "graph" }
function live() {
  return BrowserStatechartEngine.layer(
    Layer.mergeAll(graph.toLayer(), node.toLayer(), decision.toLayer()),
    { beforeReady: Effect.void },
  ).pipe(Layer.provideMerge(IndexedDbStorage.layer(config())))
}
const page = Effect.gen(function* () {
  const runtime = yield* BrowserGeneration
  const attached = yield* Deferred.make<void>()
  const listeners = new Set<(event: SharedWorkerConnectEvent) => void>()
  const worker: SharedWorkerHostLike = {
    addEventListener: (_, f) => {
      listeners.add(f)
      Deferred.doneUnsafe(attached, Effect.void)
    },
    removeEventListener: (_, f) => {
      listeners.delete(f)
    },
  }
  yield* Effect.forkScoped(runWithRuntime(runtime, { worker, lockName: "migration", retireTimeoutMs: 0 }))
  yield* Deferred.await(attached)
  return yield* Layer.build(
    BrowserStatechartClient.layerResident({
      workerUrl: "/worker.js",
      workerName: "migration",
      workerFactory: () => {
        const { port1, port2 } = new MessageChannel()
        for (const listen of listeners) listen({ ports: [port1] })
        return { port: port2 }
      },
    }),
  )
})
const path = Effect.gen(function* () {
  const g = (yield* graph.client.pipe(Effect.provideContext(yield* page)))(Statechart.id(root.instanceId))
  yield* g.start()
  const n = yield* g.child(Nodes, "N-001").pipe(TestClock.withLive)
  const d = yield* n.child(DecisionSite).pipe(TestClock.withLive)
  const store = yield* IndexedDbStorageService
  const branch = { chartName: node.name, instanceId: n.id }
  const leaf = { chartName: decision.name, instanceId: d.id }
  return { store, branch, leaf, g }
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
  "blocks child and grandchild commits under a root fence and retries a failed Graph using leaf receipts",
  () =>
    Effect.gen(function* () {
      const { store, branch, leaf } = yield* path
      const engine = yield* Engine.StatechartEngine
      const visits: string[] = []
      let refuse = true
      const check = Effect.gen(function* () {
        for (const target of [branch, leaf]) {
          const receipt = yield* SM.findMigrationReceipt({
            target,
            migrationId: target.chartName.toLowerCase() + "-v2",
          })
          expect(receipt).toMatchObject({ ...target, epoch: fence.epoch, sourceSeq: 1, seq: 2 })
          expect(
            yield* Effect.flip(engine.send(target.chartName, target.instanceId, Ping.make({}))),
          ).toMatchObject({
            _tag: "StorageError",
            operation: "MigrationFenceActive",
          })
        }
      }).pipe(Effect.provideService(IndexedDbStorageService, store), Effect.orDie)
      const run = SM.migrateTree(tree(check, "graph-v2", () => refuse, visits))
      expect(yield* Effect.flip(run)).toEqual({ _tag: "GraphRefused" })
      expect(visits).toEqual(["Decision", "Node", "Graph"])
      expect(yield* SM.abort({ epoch: fence.epoch })).toBe(0)
      expect(yield* Effect.flip(SM.migrateTree(tree(Effect.void, "different")))).toMatchObject({
        _tag: "ChildMigrationAcknowledgementMismatch",
        chartName: node.name,
      })
      refuse = false
      const retry = yield* run
      expect(retry.epoch).toBe(fence.epoch)
      expect(retry.committed.map((r) => r.chartName)).toEqual(["Graph"])
      expect(yield* run).toMatchObject({
        root: { _tag: "AlreadyMigrated", seq: 2 },
        committed: [],
        epoch: fence.epoch,
      })
      expect(visits).toEqual(["Decision", "Node", "Graph", "Graph"])
      yield* store.validate
      yield* engine.send(leaf.chartName, leaf.instanceId, Ping.make({}))
      expect((yield* store.head(leaf))?.seq).toBe(3)
    }).pipe(Effect.provide(live())),
)

it.effect("commits one epoch leaves first, refuses a mismatched declaration before opening fences", () =>
  Effect.gen(function* () {
    const { store } = yield* path
    const request = tree()
    expect(
      yield* Effect.flip(
        SM.migrateTree({ ...request, child: () => Option.some(SM.child(request.declaration)) }),
      ),
    ).toMatchObject({
      _tag: "ChildDeclarationMismatch",
      chartName: node.name,
    })
    expect(yield* SM.abort(fence)).toBe(0)
    const result = yield* SM.migrateTree(request)
    expect(result.committed.map((c) => c.chartName)).toEqual(["Decision", "Node", "Graph"])
    expect(result.committed.every((c) => c.epoch === fence.epoch && c.seq === 2)).toBe(true)
    yield* store.validate
  }).pipe(Effect.provide(live())),
)

it.effect("requires a matching ancestor epoch and recovers only wholly stale epochs", () =>
  Effect.gen(function* () {
    const { branch } = yield* path
    const childFence = { ...fence, target: branch, migrationId: "node-v2" }
    expect(yield* Effect.flip(SM.beginMigrationFence(childFence))).toMatchObject({
      _tag: "MissingAncestorFence",
    })
    yield* SM.beginMigrationFence(fence)
    expect(yield* Effect.flip(SM.beginMigrationFence({ ...childFence, epoch: "stale" }))).toMatchObject({
      _tag: "StaleMigrationEpoch",
    })
    const now = yield* Clock.currentTimeMillis
    yield* TestClock.adjust(10)
    yield* SM.beginMigrationFence(childFence)
    expect(yield* SM.recoverOrphaned({ beforeMs: now + 1 })).toEqual([])
    expect(yield* SM.recoverOrphaned({ beforeMs: now + 11 })).toEqual([fence.epoch])
    yield* SM.beginMigrationFence(fence)
    expect(yield* SM.abort({ epoch: "other" })).toBe(0)
    expect(yield* SM.abort(fence)).toBe(1)
    yield* SM.beginMigrationFence(fence)
    yield* SM.closeMigrationFence(fence)
  }).pipe(Effect.provide(live())),
)

it.effect(
  "acknowledges a cancelled subtree before replacing a keyed child",
  () =>
    Effect.gen(function* () {
      const { store, branch, leaf, g } = yield* path
      const declaration = Migration.make({
        from: graph,
        to: graph,
        migrationId: "replace-node",
        rejection: Schema.Never,
        migrate: (source) =>
          graph.restore({
            _tag: "Running",
            configuration: [new Graph()],
            dispositions: [Migration.replace(Option.getOrThrow(source.child(Nodes, "N-001")), Nodes)],
          }),
      })
      const result = yield* SM.migrate({
        declaration,
        instanceId: root.instanceId,
        cancelChild: SM.cancelChild,
      })
      expect(result._tag).toBe("Migrated")
      expect((yield* store.head(leaf))?.status).toBe("cancelled")
      expect((yield* store.head(branch))?.status).toBe("cancelled")
      const replacement = yield* g.child(Nodes, "N-001").pipe(TestClock.withLive)
      expect(replacement.id).not.toBe(branch.instanceId)
      expect((yield* replacement.child(DecisionSite).pipe(TestClock.withLive)).id).not.toBe(leaf.instanceId)
    }).pipe(Effect.provide(live())),
  20000,
)

const Bell = Timer.relative("Bell")
const NewBell = Bell.as("Later")
class Alarm extends State.Compound<Alarm>()("Alarm") {
  static states = States.make(() => [First, Later, Rang])
}
const firstRules = Rules.of<typeof Alarm>()
class First extends State.Atomic<First>()("First") {
  static rules = firstRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Rang)])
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
      ? "retains the original deadline through a rename and a subsequent ordinary step"
      : "wakes a quiet replacement only at its newly resolved instant",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(0)
        const { chartName, instanceId } = who
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(chartName, instanceId)
        const old = (yield* engine.snapshot(chartName, instanceId)).timers[0]!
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
        if (retain) yield* engine.send(chartName, instanceId, Ping.make({}))
        yield* TestClock.adjust(next.deadline! - 1)
        expect((yield* engine.snapshot(chartName, instanceId)).seq).toBe(retain ? 3 : 2)
        yield* TestClock.adjust(1)
        expect((yield* engine.awaitTerminal(chartName, instanceId))._tag).toBe("Done")
        yield* (yield* IndexedDbStorageService).validate
      }).pipe(
        Effect.provide(
          BrowserStatechartEngine.layer(alarm.toLayer({ timers: { Bell: () => 1000 } }), {
            beforeReady: Effect.void,
          }).pipe(Layer.provideMerge(IndexedDbStorage.layer(config()))),
        ),
      ),
  )
}

const Send = Schema.TaggedStruct("Send", {})
const Run = Activity.make("Run", { success: Schema.Void, sends: [Send] })
const Renamed = Run.as("Moved")
class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Before, After, Finished])
}
const jobRules = Rules.of<typeof Job>()
class Before extends State.Atomic<Before>()("Before") {
  static rules = jobRules(this, ({ invoke, on }) => [invoke(Run), on(Run.Done, Finished), on(Send)])
}
class After extends State.Atomic<After>()("After") {
  static rules = jobRules(this, ({ invoke, on }) => [invoke(Renamed), on(Renamed.Done, Finished), on(Send)])
}
class Finished extends State.Done<Finished>()("Finished") {}
const job = Statechart.make(Job)
const moveJob = Migration.make({
  from: job,
  to: job,
  migrationId: "move-live",
  rejection: Schema.Never,
  migrate: (s) =>
    job.restore({
      _tag: "Running",
      configuration: [new Job(), new After()],
      dispositions: [Migration.retain(Option.getOrThrow(s.activity(Run)), Renamed)],
    }),
})
const restart = Migration.make({
  from: job,
  to: job,
  migrationId: "restart-live",
  rejection: Schema.Never,
  migrate: (s) =>
    job.restore({
      _tag: "Running",
      configuration: [new Job(), new After()],
      dispositions: [Migration.cancel(Option.getOrThrow(s.activity(Run)))],
    }),
})
it.effect(
  "awaits a resident handler finalizer before commit and wakes its replacement with a connected tab",
  () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const stopping = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const next = yield* Deferred.make<void>()
      const order: string[] = []
      const db = config()
      const registrations = job.toLayer({
        activities: {
          Run: () =>
            Effect.gen(function* () {
              if (!order.length) {
                order.push("handler")
                yield* Deferred.succeed(started, undefined)
                return yield* Effect.never.pipe(
                  Effect.ensuring(
                    Effect.gen(function* () {
                      yield* Deferred.succeed(stopping, undefined)
                      yield* Deferred.await(release)
                      order.push("released")
                    }),
                  ),
                )
              }
              order.push("replacement")
              yield* Deferred.succeed(next, undefined)
              return yield* Effect.never
            }),
        },
      })
      const worker = BrowserStatechartEngine.layer(registrations, {
        beforeReady: Effect.gen(function* () {
          expect((yield* BrowserMigrationParticipant).store).toBe(yield* IndexedDbStorageService)
        }),
      }).pipe(Layer.provideMerge(IndexedDbStorage.layer(db)))
      yield* Effect.gen(function* () {
        const tab = yield* page
        expect(Option.isNone(Context.getOption(tab, BrowserMigrationParticipant))).toBe(true)
        const client = (yield* job.client.pipe(Effect.provideContext(tab)))(Statechart.id("resident"))
        yield* client.start()
        yield* Deferred.await(started)
        const old = yield* client.snapshot
        const moving = yield* Effect.forkChild(SM.migrate({ declaration: restart, instanceId: client.id }))
        yield* Deferred.await(stopping)
        const store = yield* IndexedDbStorageService
        const target = { chartName: job.name, instanceId: client.id }
        expect((yield* store.head(target))?.seq).toBe(old.seq)
        expect(order).toEqual(["handler"])
        yield* Deferred.succeed(release, undefined)
        const result = yield* Fiber.join(moving)
        expect(result).toMatchObject({ _tag: "Migrated", sourceSeq: old.seq, seq: old.seq + 1 })
        yield* Deferred.await(next)
        expect(order).toEqual(["handler", "released", "replacement"])
        expect((yield* client.snapshot).activities[0]?.ref).not.toBe(old.activities[0]?.ref)
        const raw = yield* store.stepsRange(target, old.seq + 1, old.seq + 1, 1)
        expect(raw[0]?.eventJson).toContain('"Migrate"')
        yield* IndexedDbStore.validateNamespace(db.database, db.namespace, db)
      }).pipe(Effect.scoped, Effect.provide(worker))
    }),
)

it.effect("routes progress and finish from the retained browser Activity after a rename", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>()
    const go = yield* Deferred.make<void>()
    const sent = yield* Deferred.make<void>()
    let runs = 0
    const registrations = job.toLayer({
      activities: {
        Run: ({ send }) =>
          Effect.gen(function* () {
            runs++
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(go)
            yield* send(Send.make({}))
            yield* Deferred.succeed(sent, undefined)
          }),
      },
    })
    const worker = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void }).pipe(
      Layer.provideMerge(IndexedDbStorage.layer(config())),
    )
    yield* Effect.gen(function* () {
      const client = (yield* job.client.pipe(Effect.provideContext(yield* page)))(Statechart.id("rename"))
      yield* client.start()
      yield* Deferred.await(started)
      const prior = (yield* client.snapshot).activities[0]!
      yield* SM.migrate({ declaration: moveJob, instanceId: client.id })
      const member = (yield* client.snapshot).activities[0]!
      expect(member.ref).toBe(prior.ref)
      expect(member.mount).not.toBe(prior.mount)
      yield* Deferred.succeed(go, undefined)
      yield* Deferred.await(sent)
      expect((yield* client.awaitTerminal)._tag).toBe("Done")
      expect(runs).toBe(1)
    }).pipe(Effect.scoped, Effect.provide(worker))
  }),
)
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

it.effect("decodes an earlier release and resumes its renamed timer in a later generation", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const db = config()
    const { chartName, instanceId } = who
    const original = yield* alarm.registration({ timers: { Bell: () => 1000 } })
    const old = yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(chartName, instanceId)
      return (yield* engine.snapshot(chartName, instanceId)).timers[0]!
    }).pipe(
      Effect.provide(
        BrowserStatechartEngine.layer(alarm.toLayer({ timers: { Bell: () => 1000 } }), {
          beforeReady: Effect.void,
        }).pipe(Layer.provide(IndexedDbStorage.layer(db))),
        { local: true },
      ),
    )
    const registration = second.toLayer({ timers: { Bell: () => 9999 } })
    const beforeReady = Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      expect(yield* Effect.flip(engine.snapshot(chartName, instanceId))).toMatchObject({
        _tag: "CheckpointIncompatible",
      })
      expect(yield* SM.migrate({ declaration: upgrade, instanceId })).toMatchObject({
        _tag: "Migrated",
        sourceSeq: 1,
        seq: 2,
      })
    })
    const ready = BrowserStatechartEngine.layer(registration, {
      beforeReady,
      migrationSources: [original],
    }).pipe(Layer.provide(IndexedDbStorage.layer(db)))
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const frame = yield* engine.snapshot(chartName, instanceId)
      expect(frame.states[0]).toBeInstanceOf(ClockV2)
      expect(frame.timers[0]).toMatchObject({ ref: old.ref, deadline: 1000 })
    }).pipe(Effect.provide(ready, { local: true }))
    const recovered = BrowserStatechartEngine.layer(registration, { beforeReady: Effect.void }).pipe(
      Layer.provide(IndexedDbStorage.layer(db)),
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* TestClock.adjust(1000)
      expect((yield* engine.awaitTerminal(chartName, instanceId))._tag).toBe("Done")
    }).pipe(Effect.provide(recovered, { local: true }))
  }),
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

it.effect("refuses a lossy decoded terminal result without stopping the live producer", () =>
  Effect.gen(function* () {
    let released = false
    const started = yield* Deferred.make<void>()
    const registrations = monitor.toLayer({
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
    const worker = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void }).pipe(
      Layer.provideMerge(IndexedDbStorage.layer(config())),
    )
    yield* Effect.gen(function* () {
      const client = (yield* monitor.client.pipe(Effect.provideContext(yield* page)))(
        Statechart.id("watch"),
      )
      yield* client.start()
      yield* Deferred.await(started)
      const old = yield* client.snapshot
      expect(yield* Effect.flip(SM.migrate({ declaration: invalid, instanceId: client.id }))).toMatchObject(
        {
          _tag: "CheckpointIncompatible",
          phase: "BeforeCommit",
          artifact: "Plan",
          seq: old.seq,
        },
      )
      expect(released).toBe(false)
      expect((yield* client.snapshot).seq).toBe(old.seq)
    }).pipe(Effect.scoped, Effect.provide(worker))
  }),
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

it.effect("retains a child under a renamed occurrence and accepts the original birth's outcome", () =>
  Effect.gen(function* () {
    const client = (yield* parent.client.pipe(Effect.provideContext(yield* page)))(Statechart.id("review"))
    yield* client.start()
    const old = yield* client.child(Original).pipe(TestClock.withLive)
    yield* SM.migrate({ declaration: moveChild, instanceId: client.id })
    expect((yield* client.child(Current)).id).toBe(old.id)
    yield* old.send.Answer()
    expect((yield* client.awaitTerminal)._tag).toBe("Done")
  }).pipe(
    Effect.provide(
      BrowserStatechartEngine.layer(Layer.merge(review.toLayer(), parent.toLayer()), {
        beforeReady: Effect.void,
      }).pipe(Layer.provide(IndexedDbStorage.layer(config()))),
    ),
  ),
)

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Use = Activity.make("Use", {
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
const Holders = Use.each("Holders")
const rules = Rules.of<typeof Queue>()
class Queue extends State.Atomic<Queue>()("Queue", { holder: Schema.String }) {
  static rules = rules(this, ({ invoke, provide, on }) => [
    provide(Pool, { capacity: 1 }),
    invoke(Holders, ({ state }) => ({ [state.holder]: { permit: Pool.acquire(state.holder) } })),
    on(Holders.MemberError),
    invoke(Use, () => ({ permit: Pool.acquire("waiting") })),
    on(Use.Done),
    on(Use.Error),
  ])
}
const queue = Statechart.make(Queue, {
  input: Schema.String,
  init: ({ input }) => [new Queue({ holder: input })],
})
const restoreQueue = Migration.make({
  from: queue,
  to: queue,
  migrationId: "restore-queue",
  rejection: Schema.Never,
  migrate: (s) =>
    queue.restore({
      _tag: "Running",
      configuration: [new Queue({ holder: "fresh" })],
      dispositions: [
        Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), Pool),
        ...s.resourceGrants.map(({ grant }) =>
          Migration.retain(Option.getOrThrow(s.resourceGrant(Pool, grant)), Pool),
        ),
        Migration.cancel(Option.getOrThrow(s.activity(Holders, "held"))),
        Migration.retain(Option.getOrThrow(s.activity(Use)), Use),
      ],
    }),
})
it.effect(
  "finishes scoped release and durable Cancelled settlement before the old waiter, then the fresh holder",
  () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>()
      const waiting = yield* Deferred.make<void>()
      const done = yield* Deferred.make<void>()
      const settled = yield* Deferred.make<void>()
      const fresh = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const order: string[] = []
      const binding = Pool.toLayer(
        Pool.of({
          acquire: ({ key }) =>
            Effect.sync(() => {
              order.push("acquire " + key)
              return key
            }),
          release: ({ key, exit }) =>
            Effect.sync(() => {
              if (key === "held")
                expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
              order.push("release " + key)
            }),
          releaseGrant: ({ key, disposition }) =>
            Effect.gen(function* () {
              if (key !== "held") return
              yield* Deferred.succeed(settled, undefined)
              yield* Deferred.await(release)
              order.push("grant " + disposition)
            }),
        }),
      )
      const registrations = queue
        .toLayer({
          activities: {
            Use: ({ input }) =>
              Effect.gen(function* () {
                order.push("handler " + input.permit)
                if (input.permit === "held") {
                  return yield* Effect.andThen(Deferred.succeed(held, undefined), Effect.never).pipe(
                    Effect.ensuring(
                      Effect.sync(() => {
                        order.push("interrupted")
                      }),
                    ),
                  )
                }
                if (input.permit === "waiting") {
                  yield* Deferred.succeed(waiting, undefined)
                  return yield* Deferred.await(done)
                }
                yield* Deferred.succeed(fresh, undefined)
                return yield* Effect.never
              }),
          },
        })
        .pipe(Layer.provide(binding))
      const worker = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void }).pipe(
        Layer.provide(IndexedDbStorage.layer(config())),
      )
      yield* Effect.gen(function* () {
        const owner = (yield* queue.client.pipe(Effect.provideContext(yield* page)))(Statechart.id("queue"))
        yield* owner.start("held")
        yield* Deferred.await(held)
        expect((yield* owner.snapshot).activities.map((m) => m.status)).toEqual(["Running", "Waiting"])
        const result = yield* SM.migrate({ declaration: restoreQueue, instanceId: owner.id })
        expect(result._tag).toBe("Migrated")
        yield* Deferred.await(settled)
        expect(order).toEqual(["acquire held", "handler held", "interrupted", "release held"])
        const after = yield* owner.snapshot
        expect(after.activities.find((m) => m.key === "fresh")?.status).toBe("Waiting")
        expect(after.activities.find((m) => m.key === undefined)?.status).toBe("Running")
        yield* Deferred.succeed(release, undefined)
        yield* Deferred.await(waiting)
        expect(order.slice(4)).toEqual(["grant Cancelled", "acquire waiting", "handler waiting"])
        yield* Deferred.succeed(done, undefined)
        yield* Deferred.await(fresh)
        expect(order.slice(-2)).toEqual(["acquire fresh", "handler fresh"])
      }).pipe(Effect.scoped, Effect.provide(worker))
    }),
  20000,
)

const ChildBackoff = Retry.make("ChildBackoff", { version: "v1" })
class Candidate extends State.Compound<Candidate>()("Candidate") {
  static states = States.make(() => [Checking, Rejected])
}
const rulesForCandidate = Rules.of<typeof Candidate>()
class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rulesForCandidate(this, ({ always }) => [always(Rejected, () => "busy")])
}
class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
const candidate = Statechart.make(Candidate)
const batchRules = Rules.of<typeof Batch>()
class Batch extends State.Atomic<Batch>()("Batch") {
  static rules = batchRules(this, ({ spawn, on }) => [
    spawn(candidate).retry(ChildBackoff),
    on(candidate.Error),
  ])
}
const batch = Statechart.make(Batch)
const batchUpgrade = Migration.make({
  from: batch,
  to: batch,
  migrationId: "batch-upgrade",
  rejection: Schema.Never,
  migrate: (source) =>
    batch.restore({
      _tag: "Running",
      configuration: [new Batch()],
      dispositions: [Migration.retain(Option.getOrThrow(source.child(candidate)), candidate)],
    }),
})
it.effect(
  "a tree upgrade leaves a child alone that waits for its next attempt",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)

      const client = (yield* batch.client.pipe(Effect.provideContext(yield* page)))(
        Statechart.id("retry-child"),
      )
      yield* client.start()
      const engine = yield* Engine.StatechartEngine
      yield* engine.changes(batch.name, client.id).pipe(
        Stream.filter((c) => c.snapshot.children[0]?.status === "Retrying"),
        Stream.runHead,
      )
      const prior = (yield* client.snapshot).children[0]!
      const again = Migration.make({
        from: candidate,
        to: candidate,
        migrationId: "check-again",
        rejection: Schema.Never,
        migrate: () =>
          candidate.restore({ _tag: "Running", configuration: [new Candidate(), new Checking()] }),
      })
      const { committed } = yield* SM.migrateTree({
        declaration: batchUpgrade,
        rootId: client.id,
        child: () => Option.some(SM.child(again)),
      })
      expect(committed.map((r) => r.chartName)).toEqual([batch.name])
      expect((yield* client.snapshot).children[0]?.retryJournal).toEqual(prior.retryJournal)
      yield* TestClock.adjust(1000)
      yield* engine.changes(batch.name, client.id).pipe(
        Stream.filter((c) => c.snapshot.children[0]?.attempt === 2),
        Stream.runHead,
      )
      // The batch started them with its first step, then it saw a failure and was migrated.
      const { births } = yield* (yield* IndexedDbStorageService).migration!.family({
        chartName: batch.name,
        instanceId: client.id,
      })
      expect(births.map((birth) => [birth.attempt, birth.parentSeq]).sort(([a], [b]) => a! - b!)).toEqual([
        [1, 1],
        [2, 4],
      ])
    }).pipe(
      Effect.provide(
        BrowserStatechartEngine.layer(
          Layer.merge(
            candidate.toLayer(),
            batch.toLayer({ retries: { ChildBackoff: () => Schedule.spaced(1000) } }),
          ),
          { beforeReady: Effect.void },
        ).pipe(Layer.provideMerge(IndexedDbStorage.layer(config()))),
      ),
    ),
  20000,
)

const Break = Schema.TaggedStruct("Break", {})
const probeRules = Rules.of<typeof Probe>()
class Probe extends State.Compound<Probe>()("Probe") {
  static states = States.make(() => [Measuring, Broken])
}
class Measuring extends State.Atomic<Measuring>()("Measuring") {
  static rules = probeRules(this, ({ on }) => [on(Break, Broken, () => "broken")])
}
class Broken extends State.Error<Broken>()("Broken", Schema.String) {}
const probe = Statechart.make(Probe, { accepts: [Break] })
const OldName = probe.as("OldName")
const NewName = probe.as("NewName")
const labRules = Rules.of<typeof Lab>()
class Lab extends State.Compound<Lab>()("Lab") {
  static states = States.make(() => [Early, Late, Closed])
}
class Early extends State.Atomic<Early>()("Early") {
  static rules = labRules(this, ({ spawn, on }) => [
    spawn(OldName).retry(ChildBackoff),
    on(OldName.Error, Closed),
  ])
}
class Late extends State.Atomic<Late>()("Late") {
  static rules = labRules(this, ({ spawn, on }) => [
    spawn(NewName).retry(ChildBackoff),
    on(NewName.Error, Closed),
  ])
}
class Closed extends State.Atomic<Closed>()("Closed") {}
const lab = Statechart.make(Lab)
const renameProbe = Migration.make({
  from: lab,
  to: lab,
  migrationId: "rename",
  rejection: Schema.Never,
  migrate: (s) =>
    lab.restore({
      _tag: "Running",
      configuration: [new Lab(), new Late()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(OldName)), NewName)],
    }),
})
const keepProbe = Migration.make({
  from: lab,
  to: lab,
  migrationId: "again",
  rejection: Schema.Never,
  migrate: (s) =>
    lab.restore({
      _tag: "Running",
      configuration: [new Lab(), new Late()],
      dispositions: [Migration.retain(Option.getOrThrow(s.child(NewName)), NewName)],
    }),
})
it.effect("keeps the address of a child that is renamed and then retries", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const client = (yield* lab.client.pipe(Effect.provideContext(yield* page)))(Statechart.id("rename"))
    yield* client.start()
    const first = yield* client.child(OldName).pipe(TestClock.withLive)
    yield* SM.migrate({ declaration: renameProbe, instanceId: client.id })
    yield* first.send.Break()
    const engine = yield* Engine.StatechartEngine
    const attempt = (status: string, n: number) =>
      engine.changes(lab.name, client.id).pipe(
        Stream.filter(
          ({ snapshot: { children } }) => children[0]?.status === status && children[0].attempt === n,
        ),
        Stream.runHead,
      )
    yield* attempt("Retrying", 1)
    yield* TestClock.adjust(1000)
    yield* attempt("Running", 2)
    const second = yield* client.child(NewName).pipe(TestClock.withLive)
    expect(second.id).not.toBe(first.id)
    // Another upgrade reads the birth of the second attempt.
    yield* SM.migrate({ declaration: keepProbe, instanceId: client.id })
    yield* second.send.Break()
    yield* attempt("Retrying", 2)
  }).pipe(
    Effect.provide(
      BrowserStatechartEngine.layer(
        Layer.merge(
          probe.toLayer(),
          lab.toLayer({ retries: { ChildBackoff: () => Schedule.spaced(1000) } }),
        ),
        { beforeReady: Effect.void },
      ).pipe(Layer.provide(IndexedDbStorage.layer(config()))),
    ),
  ),
)

it.effect("parks an overdue deadline behind a fence and wakes it when the operator aborts", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = yield* IndexedDbStorageService
    const engine = yield* Engine.StatechartEngine
    const { chartName, instanceId } = who
    yield* engine.start(chartName, instanceId)
    const request = { target: who, sourceSeq: 1, migrationId: "wait", epoch: "held" }
    yield* SM.beginMigrationFence(request)
    yield* TestClock.adjust(1000)
    expect(yield* store.nextDutyDeadline(chartName)).toBeUndefined()
    expect(yield* store.liveInstancesWithDuties(chartName, 1000)).toEqual([])
    expect((yield* store.head(who))?.seq).toBe(1)
    expect(yield* SM.abort(request)).toBe(1)
    expect((yield* engine.awaitTerminal(chartName, instanceId))._tag).toBe("Done")
  }).pipe(
    Effect.provide(
      BrowserStatechartEngine.layer(alarm.toLayer({ timers: { Bell: () => 1000 } }), {
        beforeReady: Effect.void,
      }).pipe(Layer.provideMerge(IndexedDbStorage.layer(config()))),
    ),
  ),
)

const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Save = Activity.make("Save", { success: Schema.Struct({ file: File.Output }), error: Schema.String })
const Backoff = Retry.make("Backoff")
const writeRules = Rules.of<typeof Writer>()
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = writeRules(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Save).retry(Backoff),
    on(Save.Error),
    on(Save.Done),
  ])
}
const writer = Statechart.make(Writer)
function change(action: "Retain" | "Cancel" | "Replace") {
  return Migration.make({
    from: writer,
    to: writer,
    migrationId: "save-" + action,
    rejection: Schema.Never,
    migrate: (s) => {
      const token = Option.getOrThrow(s.activity(Save))
      return writer.restore({
        _tag: "Running",
        configuration: [new Writer()],
        dispositions: [
          Migration.retain(Option.getOrThrow(s.resourceProvider(File)), File),
          action === "Retain"
            ? Migration.retain(token, Save)
            : action === "Cancel"
              ? Migration.cancel(token)
              : Migration.replace(token, Save),
          ...s.publications.map(Migration.publish),
        ],
      })
    },
  })
}
for (const action of ["Cancel", "Retain"] as const) {
  it.effect(
    "keeps the committed publication due through " + action + " without preparing it again",
    () =>
      Effect.gen(function* () {
        const publishing = yield* Deferred.make<void>()
        const finish = yield* Deferred.make<void>()
        const calls: string[] = []
        const registrations = writer
          .toLayer({
            activities: { Save: () => Effect.succeed({ file: "item" }) },
            retries: { Backoff: () => ({ times: 0 }) },
          })
          .pipe(
            Layer.provide(
              File.toLayer(
                File.of({
                  prepare: ({ material }) =>
                    Effect.sync(() => {
                      calls.push("prepare")
                      return material
                    }),
                  abandon: () =>
                    Effect.sync(() => {
                      calls.push("abandon")
                    }),
                  settle: ({ key }) =>
                    Effect.gen(function* () {
                      yield* Deferred.succeed(publishing, undefined)
                      yield* Deferred.await(finish)
                      calls.push("published " + key)
                    }),
                }),
              ),
            ),
          )
        const worker = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void }).pipe(
          Layer.provideMerge(IndexedDbStorage.layer(config())),
        )
        yield* Effect.gen(function* () {
          const client = (yield* writer.client.pipe(Effect.provideContext(yield* page)))(
            Statechart.id("save"),
          )
          yield* client.start()
          yield* Deferred.await(publishing)
          const db = yield* SM.storage(yield* IndexedDbStorageService)
          const pending = Effect.map(
            db.resume({ chartName: writer.name, instanceId: client.id }, []),
            (r) => r.publications,
          )
          const prior = yield* pending
          expect(prior).toHaveLength(1)
          expect((yield* client.snapshot).activities[0]?.status).toBe("Publishing")
          const result = yield* SM.migrate({ declaration: change(action), instanceId: client.id })
          expect(yield* pending).toEqual(prior)
          expect((yield* client.snapshot).activities[0]?.status).toBe(
            action === "Retain" ? "Publishing" : undefined,
          )
          yield* Deferred.succeed(finish, undefined)
          yield* pending.pipe(Effect.repeat({ until: (rows) => !rows.length }))
          expect(calls).toEqual(["prepare", "published item"])
          expect((yield* client.snapshot).seq).toBe(result.seq + (action === "Retain" ? 1 : 0))
        }).pipe(Effect.scoped, Effect.provide(worker))
      }),
    20000,
  )
}

// Compare physical records independently of indexes, including namespace.
function records(handle: IndexedDbDatabase.Service, namespace?: string) {
  const names = Array.from(handle.db.objectStoreNames)
  return IndexedDbDatabase.transaction(
    handle,
    names,
    "readonly",
    "strict",
    function* (tx) {
      const rows = new Map<string, readonly unknown[]>()
      for (const name of names) {
        const store = tx.objectStore(name)
        const request = namespace
          ? store.getAll(IDBKeyRange.bound([namespace], [namespace, []]))
          : store.getAll()
        rows.set(name, yield* IndexedDbDatabase.request(request))
      }
      return rows
    },
    (cause) =>
      IndexedDbDatabase.accessError(
        { database: handle.db.name, namespace: handle.namespace },
        "fixture",
        "ReadFailed",
        cause,
      ),
  )
}

const archive = "archive"
const trigger = { _tag: "Ping", [Engine.EventPrimaryKeyTypeId]: "command-1" }
const registrations = Layer.mergeAll(alarm.toLayer({ timers: { Bell: () => 1000 } }), decision.toLayer())
const resident = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void })

function committedRows(writer: IndexedDbDatabase.Options) {
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(who.chartName, who.instanceId)
      yield* engine.start(decision.name, "review")
      expect(yield* engine.send(decision.name, "review", trigger)).toMatchObject({
        outcome: "Handled",
        position: { seq: 2 },
      })
    }).pipe(Effect.provide(resident.pipe(Layer.provide(IndexedDbStorage.layer(writer)))))

    // Same chart and instance in a second namespace, parked with outstanding
    // work. Populate the sparse queue and publication tables as well.
    const other = yield* IndexedDbStorage.make({ ...writer, namespace: archive })
    const { epoch } = yield* other.reserve(who)
    const child = {
      chartName: "Worker",
      instanceId: "child-review",
      parentChartName: who.chartName,
      parentInstanceId: who.instanceId,
    }
    const provider = { ...who, providerId: "documents", payloadJson: "{}" }
    const duty = {
      ...who,
      seq: 1,
      actionIndex: 0,
      id: "notice",
      kind: "Emit",
      source: "Step" as const,
      destination: "inbox",
      lane: null,
      payloadJson: "{}",
      nextDeliverAt: 0,
    }
    yield* other.commitStep({
      target: who,
      epoch,
      previousSeq: 0,
      status: "running",
      headJson: JSON.stringify({ status: "Running", states: { Alarm: { note: "ring ".repeat(400) } } }),
      through: 1,
      step: {
        ...who,
        seq: 1,
        occurredAt: 1,
        eventJson: "{}",
        provenanceJson: "{}",
        traceJson: "[]",
        undoJson: "[]",
      },
      putMembers: [
        {
          mountId: "workers",
          memberKey: "review",
          memberJson: JSON.stringify({ input: "ring ".repeat(400) }),
        },
      ],
      removeMembers: [],
      duties: [duty],
      births: [
        {
          ...child,
          siteId: "workers",
          memberKey: "review",
          generation: "first",
          attempt: 1,
          parentSeq: 1,
          inputJson: "{}",
          ancestryJson: "[]",
          delegationsJson: "[]",
          createdAt: 1,
        },
      ],
      ownership: [{ ...child, open: true }],
      providerLedgers: [
        {
          ...who,
          providerId: provider.providerId,
          revision: 1,
          ledgerJson: '{"entries":[],"retention":[]}',
          updatedAt: 1,
        },
      ],
      putObligations: [{ ...provider, obligationId: "hold", kind: "Retention", nextDeliverAt: 500 }],
      putPublications: [{ ...provider, obligationId: "publish", path: "head", keyId: "draft" }],
    })
    const incident = { ...who, incidentId: "offline" }
    yield* other.commitPark({
      target: who,
      epoch,
      incident: { ...incident, seq: 1, occurredAt: 2, causeJson: "[]" },
      duties: [{ ...incident, dutyId: duty.id, seq: 1, actionIndex: 0, dutyJson: JSON.stringify(duty) }],
    })
    yield* other.setResolving(who, epoch, incident.incidentId, "retry", false, {
      disposition: { ...incident, requestId: "retry", commandJson: "{}", dispositionJson: '"Queued"' },
    })
    const handle = yield* IndexedDbDatabase.openExisting(writer)
    const committed = yield* records(handle)
    expect([...committed].filter(([, rows]) => !rows.length).map(([name]) => name)).toEqual([
      "migration_fences",
      "migration_receipts",
    ])
    return { committed, archived: yield* records(handle, archive) }
  }).pipe(Effect.scoped)
}

it.effect(
  "reopens a populated IndexedDB database and migrates a live alarm without resetting either namespace",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const options = config()
      const { committed, archived } = yield* committedRows(options)
      const store = yield* IndexedDbStorage.make(options)
      const current = yield* IndexedDbDatabase.openExisting(options)
      expect(current.db.version).toBe(IndexedDbStore.SCHEMA_VERSION)
      expect(Array.from(current.db.objectStoreNames)).toEqual(IndexedDbStore.storeNames.toSorted())
      const schema = current.db.transaction([
        "migration_fences",
        "migration_receipts",
        "publication_obligations",
      ])
      expect(schema.objectStore("publication_obligations").index("by_instance").keyPath).toEqual([
        "namespace",
        "chartName",
        "instanceId",
      ])
      const fences = schema.objectStore("migration_fences")
      const receipts = schema.objectStore("migration_receipts")
      const owner = ["chartName", "instanceId"]
      expect(fences.keyPath).toEqual(["namespace", ...owner])
      expect(fences.index("by_epoch").keyPath).toEqual(["namespace", "epoch", "status", ...owner])
      expect(fences.index("by_status").keyPath).toEqual(["namespace", "status", "updatedAt", ...owner])
      expect(receipts.keyPath).toEqual(["namespace", ...owner, "migrationId", "sourceSeq"])
      yield* store.validate
      yield* IndexedDbStore.validateNamespace(options.database, archive, options)
      expect(yield* records(current)).toEqual(committed)
      expect((yield* store.head(who))?.seq).toBe(1)
      expect((yield* store.stepsRange(who, 1, 10)).map((row) => row.seq)).toEqual([1])
      expect(yield* store.listDuties(who)).toMatchObject([{ kind: "Timer", nextDeliverAt: 1000 }])
      const other = yield* IndexedDbStorage.make({ ...options, namespace: archive })
      expect((yield* other.head(who))?.status).toBe("parked")
      expect((yield* (yield* SM.storage(other)).resume(who, [])).publications).toMatchObject([
        { obligationId: "publish", keyId: "draft" },
      ])

      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        expect(yield* engine.send(decision.name, "review", trigger)).toMatchObject({
          key: "command-1",
          position: { seq: 2 },
        })
        expect((yield* engine.snapshot(decision.name, "review")).seq).toBe(2)
        const request = { declaration: moveAlarm(true), instanceId: who.instanceId }
        expect(yield* SM.migrate(request)).toMatchObject({ _tag: "Migrated", sourceSeq: 1, seq: 2 })
        expect(yield* SM.migrate(request)).toMatchObject({ _tag: "AlreadyMigrated", seq: 2 })
        const migrated = yield* engine.snapshot(who.chartName, who.instanceId)
        expect(migrated.configuration).toContain("Later")
        expect(migrated.timers[0]?.deadline).toBe(1000)
        yield* TestClock.adjust(1000)
        expect((yield* engine.awaitTerminal(who.chartName, who.instanceId))._tag).toBe("Done")
      }).pipe(Effect.provide(resident), Effect.provideService(IndexedDbStorageService, store))
      yield* store.validate
      expect((yield* other.head(who))?.seq, "migration must preserve the other namespace head").toBe(1)
      expect(yield* records(current, archive)).toEqual(archived)
    }),
)

it.effect(
  "reclaims the original invocation when an operator aborts during teardown",
  () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const stopping = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const resumed = yield* Deferred.make<void>()
      const invocationKeys: string[] = []
      const handler = Run.of(({ idempotencyKey }) =>
        Effect.gen(function* () {
          invocationKeys.push(idempotencyKey)
          if (invocationKeys.length === 1) {
            yield* Deferred.succeed(started, undefined)
            return yield* Effect.never.pipe(
              Effect.ensuring(
                Effect.andThen(Deferred.succeed(stopping, undefined), Deferred.await(release)),
              ),
            )
          }
          yield* Deferred.succeed(resumed, undefined)
          return yield* Effect.never
        }),
      )
      const worker = BrowserStatechartEngine.layer(job.toLayer({ activities: { Run: handler } }), {
        beforeReady: Effect.void,
      }).pipe(Layer.provideMerge(IndexedDbStorage.layer(config())))
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const target = { chartName: job.name, instanceId: "abort-live" }
        yield* engine.start(job.name, target.instanceId)
        yield* Deferred.await(started)
        const prior = yield* engine.snapshot(job.name, target.instanceId)
        const migrationId = "stop-job"
        const declaration = Migration.make({
          from: job,
          to: job,
          migrationId,
          rejection: Schema.Never,
          migrate: (s) =>
            job.restore({
              _tag: "Running",
              configuration: [new Job(), new After()],
              dispositions: [Migration.cancel(Option.getOrThrow(s.activity(Run)))],
            }),
        })
        const epoch = SM.deriveEpoch({ root: target, sourceSeq: prior.seq, migrationId })
        const move = yield* Effect.forkChild(
          Effect.result(SM.migrate({ declaration, instanceId: target.instanceId })),
        )
        yield* Deferred.await(stopping)
        const aborted = yield* SM.abort({ epoch }).pipe(
          Effect.ensuring(Deferred.succeed(release, undefined)),
        )
        expect(aborted).toBe(1)
        const result = yield* Fiber.join(move)
        expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "StaleMigrationEpoch" } })
        const duties = yield* (yield* IndexedDbStorageService).listDuties(target)
        const work = duties.find((d) => d.kind === "Activity")
        expect(work?.status === "pending" || (work?.attempts ?? 0) > 1).toBe(true)

        yield* Deferred.await(resumed)
        const next = yield* engine.snapshot(job.name, target.instanceId)
        expect(next.activities[0]?.ref).toBe(prior.activities[0]?.ref)
        expect(invocationKeys).toEqual([invocationKeys[0], invocationKeys[0]])
        expect(
          yield* SM.findMigrationReceipt({ target, migrationId, sourceSeq: prior.seq }),
        ).toBeUndefined()
      }).pipe(Effect.provide(worker))
    }),
  20000,
)

it.effect(
  "refused timers keep their deadlines through migration and rollback while other alarms ring",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      const store = yield* IndexedDbStorageService
      const { chartName } = who
      const timers = { Bell: () => 1000 }
      const original = BrowserStatechartEngine.layer(alarm.toLayer({ timers }), {
        beforeReady: Effect.void,
      })
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(chartName, "migrate")
        yield* engine.start(chartName, "rollback")
      }).pipe(Effect.provide(original, { local: true }))
      yield* TestClock.adjust(1000)
      let scans = 0
      let refusedReads = 0
      const next = BrowserStatechartEngine.layer(second.toLayer({ timers: { Bell: () => 1000 } }), {
        beforeReady: Effect.void,
        migrationSources: [yield* alarm.registration({ timers })],
      })
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const initialReads = refusedReads
        yield* engine.start(chartName, "other")
        yield* TestClock.adjust(1000)
        expect((yield* engine.awaitTerminal(chartName, "other"))._tag).toBe("Done")
        // Let IndexedDB and the scheduler take turns, with no new work.
        const start = scans
        for (let i = 0; i < 100; i++) {
          yield* store.head({ chartName, instanceId: "other" })
          yield* TestClock.adjust(1)
        }
        expect(scans - start).toBeLessThan(4)
        expect(refusedReads).toBe(initialReads)
        for (const instanceId of ["migrate", "rollback"]) {
          const target = { chartName, instanceId }
          expect(yield* store.head(target)).toMatchObject({ seq: 1, incidentId: null })
          expect(yield* store.listDuties(target)).toMatchObject([
            { kind: "Timer", attempts: 0, status: "pending", nextDeliverAt: 1000 },
          ])
        }
        yield* SM.migrate({ declaration: upgrade, instanceId: "migrate" })
        expect((yield* engine.awaitTerminal(chartName, "migrate"))._tag).toBe("Done")
      }).pipe(
        Effect.provide(next, { local: true }),
        Effect.provideService(IndexedDbStorageService, {
          ...store,
          head: (target) =>
            Effect.suspend(() => {
              if (target.instanceId !== "other") refusedReads++
              return store.head(target)
            }),
          nextDutyDeadline: (...args) =>
            Effect.suspend(() => {
              scans++
              return store.nextDutyDeadline(...args)
            }),
        }),
      )
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        expect((yield* engine.awaitTerminal(chartName, "rollback"))._tag).toBe("Done")
      }).pipe(Effect.provide(original, { local: true }))
      yield* store.validate
    }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

it.effect("a refused activity waits for its original worker without being reclaimed or parked", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const target = { chartName: job.name, instanceId: "wait" }
    const started = yield* Deferred.make<void>()
    const worker = BrowserStatechartEngine.layer(
      job.toLayer({
        activities: { Run: () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never) },
      }),
      { beforeReady: Effect.void },
    )
    yield* Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).start(job.name, target.instanceId)
      yield* Deferred.await(started)
    }).pipe(Effect.provide(worker, { local: true }))
    const other = BrowserStatechartEngine.layer(
      Layer.merge(
        Statechart.named(decision, job.name).toLayer(),
        alarm.toLayer({ timers: { Bell: () => 1 } }),
      ),
      { beforeReady: Effect.void },
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(alarm.name, "sync")
      yield* TestClock.adjust(1)
      yield* engine.awaitTerminal(alarm.name, "sync")
      expect(yield* store.head(target)).toMatchObject({ incidentId: null })
      expect(yield* store.listDuties(target)).toMatchObject([
        { kind: "Activity", attempts: 1, status: "pending" },
      ])
    }).pipe(Effect.provide(other, { local: true }))
    const resume = BrowserStatechartEngine.layer(job.toLayer({ activities: { Run: () => Effect.void } }), {
      beforeReady: Effect.void,
    })
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      expect((yield* engine.awaitTerminal(job.name, target.instanceId))._tag).toBe("Done")
    }).pipe(Effect.provide(resume, { local: true }))
  }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

const two = { lineage: { release: "two", build: "2" } }

it.effect("a refused parent leaves the child's outcome pending for redelivery", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = yield* IndexedDbStorageService
    const original = BrowserStatechartEngine.layer(Layer.merge(review.toLayer(), parent.toLayer()), {
      beforeReady: Effect.void,
    })
    const target = yield* Effect.gen(function* () {
      const client = (yield* parent.client.pipe(Effect.provideContext(yield* page)))(Statechart.id("wait"))
      yield* client.start()
      const child = yield* client.child(Original).pipe(TestClock.withLive)
      return { chartName: review.name, instanceId: child.id }
    }).pipe(Effect.provide(original, { local: true }))
    const other = BrowserStatechartEngine.layer(
      Layer.merge(review.toLayer(), parent.toLayer(undefined, two)),
      { beforeReady: Effect.void },
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.send(review.name, target.instanceId, Answer.make({}))
      for (let i = 0; i < 100; ++i) {
        const [row] = yield* store.listDuties(target)
        if (row?.attempts && row.status !== "delivering") break
        yield* TestClock.adjust(1)
      }
      expect(yield* store.head(target)).toMatchObject({ incidentId: null })
      expect(yield* store.listDuties(target)).toMatchObject([
        { kind: "ChildOutcome", status: "pending", attempts: 1, nextDeliverAt: expect.any(Number) },
      ])
    }).pipe(Effect.provide(other, { local: true }))
    yield* TestClock.adjust(1000)
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      expect((yield* engine.awaitTerminal(parent.name, "wait"))._tag).toBe("Done")
    }).pipe(Effect.provide(original, { local: true }))
  }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

it.effect("a finished child reports its outcome, and needs no upgrade for the ensuing stop", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = yield* IndexedDbStorageService
    const target = { chartName: parent.name, instanceId: "report" }
    const original = BrowserStatechartEngine.layer(Layer.merge(review.toLayer(), parent.toLayer()), {
      beforeReady: Effect.void,
    })
    const child = yield* Effect.gen(function* () {
      const client = (yield* parent.client.pipe(Effect.provideContext(yield* page)))(
        Statechart.id(target.instanceId),
      )
      yield* client.start()
      const kid = yield* client.child(Original).pipe(TestClock.withLive)
      yield* kid.send.Answer()
      return { chartName: review.name, instanceId: kid.id }
    }).pipe(
      Effect.provide(original, { local: true }),
      Effect.provideService(IndexedDbStorageService, {
        ...store,
        claimDuties: (grant, ...args) =>
          grant.chartName === review.name ? Effect.succeed([]) : store.claimDuties(grant, ...args),
      }),
    )
    expect(yield* store.listDuties(child)).toMatchObject([{ kind: "ChildOutcome" }])
    const next = BrowserStatechartEngine.layer(
      Layer.merge(review.toLayer(undefined, two), parent.toLayer()),
      {
        beforeReady: Effect.void,
      },
    )
    yield* Effect.gen(function* () {
      yield* store.head(target).pipe(Effect.repeat({ until: (row) => row?.status === "done", times: 100 }))
      const owed = yield* store
        .listDuties(target)
        .pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 }))
      expect(yield* store.head(target)).toMatchObject({ status: "done", incidentId: null })
      expect(yield* store.listDuties(child)).toEqual([])
      expect(owed).toEqual([])
    }).pipe(Effect.provide(next, { local: true }))
  }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

it.effect("running and finished owners send committed notifications even beside a refused timer", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = yield* IndexedDbStorageService
    const Told = Schema.TaggedStruct("Told", {})
    const rules = Rules.of<typeof Courier>()
    class Courier extends State.Compound<Courier>()("Courier") {
      static states = States.make(() => [Idle, Sent, Ended])
    }
    class Idle extends State.Atomic<Idle>()("Idle") {
      static rules = rules(this, ({ on }) => [on(Ping, Sent).emit(Told), on(Answer, Ended).emit(Told)])
    }
    class Sent extends State.Atomic<Sent>()("Sent") {
      static rules = rules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Ended)])
    }
    class Ended extends State.Done<Ended>()("Ended") {}
    const chart = Statechart.make(Courier, { accepts: [Ping, Answer] })
    const sent: string[] = []
    const bindings = {
      timers: { Bell: () => 1000 },
      emits: {
        Told: () =>
          Effect.sync(() => {
            sent.push("told")
          }),
      },
    }
    const worker = (changed: boolean) =>
      BrowserStatechartEngine.layer(chart.toLayer(bindings, changed ? two : undefined), {
        beforeReady: Effect.void,
      })
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      for (const [id, event] of [
        ["running", Ping],
        ["done", Answer],
      ] as const) {
        yield* engine.start(chart.name, id)
        yield* engine.send(chart.name, id, event.make({}))
      }
    }).pipe(
      Effect.provide(worker(false), { local: true }),
      Effect.provideService(IndexedDbStorageService, {
        ...store,
        claimDuties: () => Effect.succeed([]),
      }),
    )
    expect(sent).toEqual([])
    yield* TestClock.adjust(1000)
    yield* Effect.gen(function* () {
      for (const instanceId of ["running", "done"]) {
        const duties = yield* store
          .listDuties({ chartName: chart.name, instanceId })
          .pipe(Effect.repeat({ until: (rows) => rows.every((d) => d.kind === "Timer"), times: 100 }))
        expect(duties).toMatchObject(
          instanceId === "running" ? [{ kind: "Timer", status: "pending", attempts: 0 }] : [],
        )
      }
      expect(sent).toHaveLength(2)
    }).pipe(Effect.provide(worker(true), { local: true }))
  }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

it.effect("a finished owner still pays its outstanding grant release after its chart changes", () =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const rules = Rules.of<typeof Borrower>()
    class Borrower extends State.Compound<Borrower>()("Borrower") {
      static states = States.make(() => [Borrowing, Returned])
      static rules = rules(this, ({ provide }) => [provide(Pool, { capacity: 1 })])
    }
    class Borrowing extends State.Atomic<Borrowing>()("Borrowing") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(Use, () => ({ permit: Pool.acquire("held") })),
        on(Use.Done, Returned),
        on(Use.Error),
      ])
    }
    class Returned extends State.Done<Returned>()("Returned") {}
    const chart = Statechart.make(Borrower)
    const target = { chartName: chart.name, instanceId: "return" }
    const started = yield* Deferred.make<void>()
    const released: string[] = []
    const worker = (changed: boolean) =>
      BrowserStatechartEngine.layer(
        chart.toLayer({ activities: { Use: () => Effect.void } }, changed ? two : undefined).pipe(
          Layer.provide(
            Pool.toLayer(
              Pool.of({
                acquire: ({ key }) => Effect.succeed(key),
                release: () => Effect.void,
                releaseGrant: ({ key }) =>
                  changed
                    ? Effect.sync(() => {
                        released.push(key)
                      })
                    : Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
              }),
            ),
          ),
        ),
        { beforeReady: Effect.void },
      )
    yield* Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).start(chart.name, target.instanceId)
      yield* Deferred.await(started)
    }).pipe(Effect.provide(worker(false), { local: true }))
    expect(yield* store.head(target)).toMatchObject({ status: "done", incidentId: null })
    const [ledger] = yield* store.providerLedgers(target)
    const owed = store.providerObligations(ledger!.providerId)
    expect(yield* owed).toMatchObject([{ kind: "Release" }])
    yield* Effect.gen(function* () {
      expect(yield* owed.pipe(Effect.repeat({ until: (rows) => !rows.length, times: 100 }))).toEqual([])
      expect(released).toEqual(["held"])
      expect(yield* store.listDuties(target)).toEqual([])
    }).pipe(Effect.provide(worker(true), { local: true }))
  }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

it.effect("a checkpoint that becomes unreadable after claim cannot move the saved timer deadline", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = yield* IndexedDbStorageService
    const worker = BrowserStatechartEngine.layer(alarm.toLayer({ timers: { Bell: () => 1000 } }), {
      beforeReady: Effect.void,
    })
    yield* Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).start(who.chartName, who.instanceId)
    }).pipe(Effect.provide(worker, { local: true }))
    yield* TestClock.adjust(1000)
    let claimed = false
    yield* Effect.gen(function* () {
      const jobs = yield* store.listDuties(who).pipe(
        Effect.repeat({
          until: ([d]) => d?.attempts === 1 && d.status !== "delivering",
          times: 100,
        }),
      )
      expect(jobs).toMatchObject([{ kind: "Timer", status: "pending", attempts: 1, nextDeliverAt: 1000 }])
      expect(yield* store.head(who)).toMatchObject({ incidentId: null })
    }).pipe(
      Effect.provide(worker, { local: true }),
      Effect.provideService(IndexedDbStorageService, {
        ...store,
        claimDuties: (...args) =>
          store.claimDuties(...args).pipe(
            Effect.tap((jobs) =>
              Effect.sync(() => {
                if (jobs.length) claimed = true
              }),
            ),
          ),
        head: (target) =>
          store.head(target).pipe(Effect.map((row) => (row && claimed ? { ...row, headJson: "{}" } : row))),
      }),
    )
    yield* Effect.gen(function* () {
      expect(
        (yield* (yield* Engine.StatechartEngine).awaitTerminal(who.chartName, who.instanceId))._tag,
      ).toBe("Done")
    }).pipe(Effect.provide(worker, { local: true }))
  }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

it.effect("one machine whose saved resources cannot be read does not stop the others", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const store = yield* IndexedDbStorageService
    const rules = Rules.of<typeof Holder>()
    class Holder extends State.Compound<Holder>()("Holder") {
      static states = States.make(() => [Holding, Rung])
      static rules = rules(this, ({ provide }) => [provide(Pool, { capacity: 1 })])
    }
    class Holding extends State.Atomic<Holding>()("Holding") {
      static rules = rules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Rung)])
    }
    class Rung extends State.Done<Rung>()("Rung") {}
    const chart = Statechart.make(Holder)
    const worker = BrowserStatechartEngine.layer(
      chart.toLayer({ timers: { Bell: () => 1000 } }).pipe(
        Layer.provide(
          Pool.toLayer(
            Pool.of({
              acquire: ({ key }) => Effect.succeed(key),
              release: () => Effect.void,
              releaseGrant: () => Effect.void,
            }),
          ),
        ),
      ),
      { beforeReady: Effect.void },
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(chart.name, "a-damaged")
      yield* engine.start(chart.name, "b-healthy")
    }).pipe(Effect.provide(worker, { local: true }))
    yield* TestClock.adjust(1000)
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      expect((yield* engine.awaitTerminal(chart.name, "b-healthy"))._tag).toBe("Done")
      const damaged = { chartName: chart.name, instanceId: "a-damaged" }
      expect(yield* store.head(damaged)).toMatchObject({ status: "running", incidentId: null })
      expect(yield* store.listDuties(damaged)).toMatchObject([{ kind: "Timer" }])
    }).pipe(
      Effect.provide(worker, { local: true }),
      Effect.provideService(IndexedDbStorageService, {
        ...store,
        providerLedgers: (target) =>
          target.instanceId === "a-damaged"
            ? Effect.fail(
                new Engine.StorageError({
                  ...target,
                  operation: "providerLedgers",
                  phase: "Read",
                  evidence: [],
                }),
              )
            : store.providerLedgers(target),
      }),
    )
  }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

for (const overdue of [true, false])
  it.effect(
    `a notification this release cannot send does not silence ${overdue ? "an overdue" : "a future"} timer`,
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(0)
        const store = yield* IndexedDbStorageService
        const Told = Schema.TaggedStruct("Told", {})
        const rules = Rules.of<typeof Courier>()
        class Courier extends State.Compound<Courier>()("Courier") {
          static states = States.make(() => [Idle, Sent, Ended])
        }
        class Idle extends State.Atomic<Idle>()("Idle") {
          static rules = rules(this, ({ on }) => [on(Ping, Sent).emit(Told)])
        }
        class Sent extends State.Atomic<Sent>()("Sent") {
          static rules = rules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Ended)])
        }
        class Ended extends State.Done<Ended>()("Ended") {}
        const chart = Statechart.make(Courier, { accepts: [Ping] })
        const target = { chartName: chart.name, instanceId: "owes" }
        const sent: string[] = []
        const claimed = yield* Deferred.make<void>()
        const worker = (tell: Effect.Effect<void>) =>
          BrowserStatechartEngine.layer(
            chart.toLayer({ timers: { Bell: () => 1000 }, emits: { Told: () => tell } }),
            { beforeReady: Effect.void },
          )
        // Close the page during the first attempt, before anything is reported.
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.start(chart.name, target.instanceId)
          yield* engine.send(chart.name, target.instanceId, Ping.make({}))
          yield* Deferred.await(claimed)
        }).pipe(
          Effect.provide(worker(Effect.andThen(Deferred.succeed(claimed, undefined), Effect.never)), {
            local: true,
          }),
        )
        if (overdue) yield* TestClock.adjust(1000)
        // The replacement chart has neither the notification nor its handler.
        const other = BrowserStatechartEngine.layer(Statechart.named(decision, chart.name).toLayer(), {
          beforeReady: Effect.void,
        })
        const warnings: unknown[] = []
        const log = Logger.make(({ logLevel, message }) => {
          if (logLevel !== "Warn") return
          warnings.push(message)
          throw new Error("A logger that throws must stop nothing")
        })
        yield* Effect.gen(function* () {
          // Wait for a second refusal, which must not warn again.
          yield* Effect.andThen(TestClock.adjust(100), store.listDuties(target)).pipe(
            Effect.repeat({
              until: (rows) =>
                rows.some((d) => d.kind === "Emit" && d.attempts > 2 && d.status !== "delivering"),
              times: 100,
            }),
          )
          expect(yield* store.head(target)).toMatchObject({ status: "running", incidentId: null })
          expect(yield* store.listDuties(target)).toMatchObject([
            { kind: "Emit", status: "pending", attempts: 3 },
            { kind: "Timer", status: "pending", attempts: 0, nextDeliverAt: 1000 },
          ])
          expect(
            warnings.filter((w) =>
              String(w).includes("Cannot deliver work owed by an incompatible machine"),
            ),
          ).toHaveLength(1)
        }).pipe(Effect.provide(other, { local: true }), Effect.provide(Logger.layer([log])))
        yield* TestClock.adjust(1000)
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          expect((yield* engine.awaitTerminal(chart.name, target.instanceId))._tag).toBe("Done")
          yield* store
            .listDuties(target)
            .pipe(Effect.repeat({ until: (rows) => rows.length === 0, times: 100 }))
          expect(sent).toEqual(["told"])
        }).pipe(
          Effect.provide(
            worker(
              Effect.sync(() => {
                sent.push("told")
              }),
            ),
            { local: true },
          ),
        )
      }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
  )

it.effect(
  "retrying a parked activity on an incompatible release reports back and can be retried again",
  () =>
    Effect.gen(function* () {
      let broken = true
      const rules = Rules.of<typeof Task>()
      class Task extends State.Compound<Task>()("Task") {
        static states = States.make(() => [Busy, Over])
      }
      class Busy extends State.Atomic<Busy>()("Busy") {
        static rules = rules(this, ({ invoke, on }) => [
          invoke(Run),
          on(Send),
          on(Run.Done, Over).when(() => {
            if (broken) throw new Error("Failed decision")
            return true
          }),
          on(Run.Done),
        ])
      }
      class Over extends State.Done<Over>()("Over") {}
      const chart = Statechart.make(Task)
      const target = { chartName: chart.name, instanceId: "parked" }
      const worker = (changed: boolean) =>
        BrowserStatechartEngine.layer(
          chart.toLayer({ activities: { Run: () => Effect.void } }, changed ? two : undefined),
          { beforeReady: Effect.void },
        )
      const parked = Effect.flatMap(Engine.StatechartOps, (ops) =>
        ops.listParked(chart.name).pipe(Effect.repeat({ until: (rows) => rows.length > 0, times: 100 })),
      )
      const retry = (requestId: string) =>
        Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          const [incident] = yield* parked
          yield* ops.redriveParked({ target, expectedIncidentId: incident!.incidentId, requestId })
          const result = yield* ops
            .disposition(target, requestId)
            .pipe(Effect.repeat({ until: (d) => !!d && d.outcome !== "Queued", times: 100 }))
          return result?.outcome
        })
      yield* Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(chart.name, target.instanceId)
        yield* parked
      }).pipe(Effect.provide(worker(false), { local: true }))
      broken = false
      expect(yield* retry("wrong").pipe(Effect.provide(worker(true), { local: true }))).toBe("StillParked")
      expect(yield* retry("right").pipe(Effect.provide(worker(false), { local: true }))).toBe(
        "ReplayCommitted",
      )
    }).pipe(Effect.provide(IndexedDbStorage.layer(config()))),
)

it.effect("refuses a reservation whose migration ID or epoch is too long to index", () =>
  Effect.gen(function* () {
    yield* path
    for (const [name, kind, bytes] of [
      [{ migrationId: "é".repeat(350) }, "MigrationId", 702],
      [{ epoch: "x".repeat(699) }, "MigrationEpoch", 701],
    ] as const)
      expect(yield* Effect.flip(SM.beginMigrationFence({ ...fence, ...name }))).toMatchObject({
        _tag: "KeyTooLong",
        instanceId: root.instanceId,
        kind,
        bytes,
        limit: 700,
      })
    // Nothing was reserved, so names of the longest length can be.
    const longest = { migrationId: "é".repeat(349), epoch: "x".repeat(698) }
    yield* SM.beginMigrationFence({ ...fence, ...longest })
  }).pipe(Effect.provide(live())),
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
    ).pipe(
      Effect.provide(
        BrowserStatechartEngine.layer(unopened.toLayer(), { beforeReady: Effect.void }).pipe(
          Layer.provideMerge(IndexedDbStorage.layer(config())),
        ),
      ),
    ),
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
      ).pipe(
        Effect.provide(
          BrowserStatechartEngine.layer(decision.toLayer(), { beforeReady: Effect.void }).pipe(
            Layer.provideMerge(IndexedDbStorage.layer(config())),
          ),
        ),
      ),
  )
}

/** Stop this migration while it wakes the worker, after it has closed the root. The next tree is reserved by then. */
const overtake = <A, E, R>(first: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const participant = yield* BrowserMigrationParticipant
    const closed = yield* Deferred.make<void>()
    const wake = Effect.flatMap(Deferred.succeed(closed, undefined), (waiting) =>
      waiting ? Effect.never : participant.wake,
    )
    const own: SM.Participant = {
      ...participant,
      wake,
      decode: (read) =>
        Effect.map(participant.decode(read), (decoded) => ({
          ...decoded,
          prepare: (plan) =>
            Effect.map(decoded.prepare(plan), (write) =>
              read.target.chartName === root.chartName
                ? { ...write, wake: Effect.interruptible(wake) }
                : write,
            ),
        })),
    }
    const previous = yield* Effect.forkChild(Effect.provideService(first, BrowserMigrationParticipant, own))
    yield* Deferred.await(closed)
    // Decoding starts with all three reservations held.
    const result = yield* SM.migrateTree(tree()).pipe(
      Effect.provideService(BrowserMigrationParticipant, {
        ...participant,
        decode: (read) => Effect.andThen(Fiber.interrupt(previous), participant.decode(read)),
      }),
    )
    return result.committed.map((row) => row.chartName)
  })

it.effect("a migration that is stopped after its commit leaves the next tree reserved", () =>
  Effect.gen(function* () {
    yield* path
    const { declaration } = tree()
    expect(yield* overtake(SM.migrate({ instanceId: root.instanceId, declaration }))).toEqual([
      decision.name,
      node.name,
    ])
  }).pipe(Effect.provide(live())),
)

it.effect("a tree that is stopped after its commit leaves the next tree reserved", () =>
  Effect.gen(function* () {
    yield* path
    expect(yield* overtake(SM.migrateTree({ ...tree(), child: SM.noChildren }))).toEqual([
      decision.name,
      node.name,
    ])
  }).pipe(Effect.provide(live())),
)

it.effect("a tree that is stopped after closing an upgraded root leaves the next tree reserved", () =>
  Effect.gen(function* () {
    yield* path
    const { declaration, child } = tree()
    yield* SM.migrate({ instanceId: root.instanceId, declaration })
    // Upgrade the node, and leave its child for the next call.
    const partial = SM.migrateTree({
      rootId: root.instanceId,
      declaration,
      child: (c) => (c.chartName === node.name ? child(c) : Option.none()),
    })
    expect(yield* overtake(partial)).toEqual([decision.name])
  }).pipe(Effect.provide(live())),
)
