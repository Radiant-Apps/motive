// Run the same rollout in the IndexedDB test suite and the real browser harness.
import { Effect, Layer, Option, Schedule, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, Identity, type Registration } from "@radiantops/motive/driver"
import {
  BrowserMigration as SM,
  BrowserStatechartEngine,
  IndexedDbStorage,
} from "@radiantops/motive-browser"

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Use = Activity.make("Use", { input: Pool.Input, success: Schema.Void })
const Go = Schema.TaggedStruct("Go", {})
class Worker extends State.Compound<Worker>()("Worker") {
  static states = States.make(() => [Idle, Active])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = Rules.of<typeof Worker>()(this, ({ on }) => [on(Go, Active)])
}
class Active extends State.Atomic<Active>()("Active") {
  static rules = Rules.of<typeof Worker>()(this, ({ invoke, on }) => [
    invoke(Use, () => Pool.acquire("permit")).using(Pool.slot("Need")),
    on(Use.Done, Idle),
    on(Use.Error, Idle),
  ])
}
const worker = Statechart.make(Worker, { accepts: [Go] })
function owner(name: string) {
  const site = Pool.as(name)
  class Parent extends State.Atomic<Parent>()("Parent") {
    static rules = Rules.of<typeof Parent>()(this, ({ provide, spawn }) => [
      provide(site),
      spawn(worker).bind(worker.Need, site),
    ])
  }
  return { site, Parent, chart: Statechart.make(Parent) }
}

const host = (current: readonly Registration[], ...migrationSources: Registration[]) =>
  BrowserStatechartEngine.layer(
    Layer.effectDiscard(
      Effect.flatMap(Engine.StatechartEngine, (engine) =>
        Effect.forEach(current, engine.register, { discard: true }),
      ),
    ),
    { beforeReady: Effect.void, migrationSources },
  )

export const refuseProviderMove = (indexedDB: IDBFactory) =>
  Effect.gen(function* () {
    const id = Statechart.id("owner")
    const old = owner("Old")
    const next = owner("New")
    const pool = Pool.toLayer(
      Pool.of({
        acquire: ({ key }) => Effect.succeed(key),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
      }),
    )
    const handlers = { activities: { Use: () => Effect.void } }
    const first = Migration.Lineage.make({ release: "1", build: "1" })
    const second = Migration.Lineage.make({ release: "2", build: "2", readsMessagesFrom: [first] })
    const before = yield* old.chart.registration(undefined, { lineage: first }).pipe(Effect.provide(pool))
    const after = yield* next.chart.registration(undefined, { lineage: second }).pipe(Effect.provide(pool))
    const original = yield* worker.registration(handlers, { lineage: first })
    const upgraded = yield* worker.registration(handlers, { lineage: second })
    const childId = yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(old.chart.name, id)
      const parent = yield* engine.snapshot(old.chart.name, id)
      const name = Identity.child(parent.children[0]!)
      yield* engine.snapshot(worker.name, name).pipe(
        Effect.retry({
          while: (error) => error._tag === "InstanceNotStarted",
          schedule: Schedule.spaced(10),
          times: 500,
        }),
      )
      return name
    }).pipe(Effect.provide(host([before, original]), { local: true }))
    const declaration = Migration.make({
      from: old.chart,
      to: next.chart,
      migrationId: "move",
      rejection: Schema.Never,
      migrate: (s) =>
        next.chart.restore({
          _tag: "Running",
          configuration: [new next.Parent()],
          dispositions: [
            Migration.retain(Option.getOrThrow(s.child(worker)), worker),
            Migration.retain(Option.getOrThrow(s.resourceProvider(old.site)), next.site),
          ],
        }),
    })
    const leaf = Migration.make({
      from: worker,
      to: worker,
      migrationId: "leaf",
      rejection: Schema.Never,
      migrate: () => worker.restore({ _tag: "Running", configuration: [new Worker(), new Idle()] }),
    })
    yield* Effect.gen(function* () {
      const run = SM.migrateTree({ rootId: id, declaration, child: () => Option.some(SM.child(leaf)) })
      for (const upgrade of [
        Effect.asVoid(run),
        Effect.asVoid(SM.migrate({ instanceId: id, declaration })),
      ]) {
        const error = yield* Effect.flip(upgrade)
        if (
          error._tag !== "CheckpointIncompatible" ||
          error.phase !== "BeforeCommit" ||
          !error.artifact.includes("IndexedDB cannot move or rename") ||
          !error.artifact.includes("Keep its original state path and occurrence name")
        )
          throw new Error("Expected the IndexedDB provider move diagnostic, got " + JSON.stringify(error))
      }
    }).pipe(Effect.provide(host([after, upgraded], before, original), { local: true }))
    // No leaf receipt or cancellation can precede this refusal.
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const parent = yield* engine.snapshot(old.chart.name, id)
      const child = yield* engine.snapshot(worker.name, childId)
      if (Identity.child(parent.children[0]!) !== childId || child.seq !== 1 || parent.seq !== 1)
        throw new Error("The refused move changed a saved checkpoint")
    }).pipe(Effect.provide(host([before, original]), { local: true }))
  }).pipe(
    Effect.provide(
      IndexedDbStorage.layer({ database: "retained-provider", namespace: "migration", indexedDB }),
    ),
  )
