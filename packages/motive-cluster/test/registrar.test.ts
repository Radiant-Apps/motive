// @effect-diagnostics unstableApiUsage:off
import {
  Console,
  type Context,
  Deferred,
  Effect,
  ErrorReporter,
  Fiber,
  Layer,
  Logger,
  Metric,
  References,
  Schema,
  Scope,
  Tracer,
} from "effect"
import { ClusterSchema, Entity, Sharding } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { Statement } from "effect/sql"
import { expect, it } from "@effect/vitest"
import { Activity, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { inRequest } from "./host.js"

// Cluster passes what a caller has on to the entity that it registers or calls.
// A machine must not take over any of it, and must not pass on what it has.
const Tap = Schema.TaggedStruct("Tap", {})
const Break = Schema.TaggedStruct("Break", {})
const Broken = Schema.TaggedStruct("Broken", {})
const Work = Activity.make("Work", { success: Schema.Void })
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Work),
    on(Work.Done),
    on(Tap).update(Desk, ({ state }) => ({ count: state.count + 1 })),
    on(Break).emit(Broken),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Tap, Break] })

/** PostgreSQL with another default level than the one a machine needs. */
const storage = (prefix: string) =>
  postgres
    ? StatechartStorage.layerPostgres(
        { ...pgConfig(), startupParameters: { default_transaction_isolation: "serializable" } },
        { prefix },
      )
    : database({ prefix })
const engine = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
    Layer.provideMerge(storage(prefix)),
  )
const level = Effect.flatMap(driverStorage, ({ db }) =>
  Effect.map(
    db.sql<{ level: string }>`SELECT current_setting('transaction_isolation') AS level`,
    ([row]) => row!.level,
  ),
).pipe(Effect.orDie)

for (const [prefix, place, during] of [
  ["in_request", "a request", (body: Effect.Effect<void>) => inRequest(body)],
  ["in_both", "a request with a transaction", (body: Effect.Effect<void>) => inRequest(body, true)],
  [
    "in_transaction",
    "a transaction",
    (body: Effect.Effect<void>) => Effect.flatMap(driverStorage, ({ db }) => db.sql.withTransaction(body)),
  ],
] as const)
  it.live("runs the machines of a chart that was registered during " + place, () =>
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const { sql } = db
      const driver = yield* Engine.StatechartEngine
      const worked = yield* Deferred.make<void>()
      yield* during(
        Effect.orDie(
          Effect.provideService(
            desk.register({
              activities: { Work: () => Deferred.succeed(worked, undefined) },
              emits: { Broken: () => Effect.void },
            }),
            Engine.StatechartEngine,
            driver,
          ),
        ),
      )
      // Each step then saves its own level.
      if (postgres)
        yield* sql`ALTER TABLE ${db.table("steps")}
          ADD COLUMN level TEXT DEFAULT current_setting('transaction_isolation')`
      yield* driver.start(desk.name, "one")
      yield* driver.send(desk.name, "one", Tap.make({}))
      yield* Deferred.await(worked)
      if (postgres)
        expect(yield* sql`SELECT DISTINCT level FROM ${db.table("steps")}`).toEqual([
          { level: "read committed" },
        ])
    }).pipe(Effect.timeout("8 seconds"), Effect.provide(engine(prefix))),
  )

it.live("traces, logs and reports a machine as the app does that registered its chart", () => {
  const tracer = Tracer.make({ span: (options) => new Tracer.NativeSpan(options) })
  const logged: unknown[] = []
  const logger = Logger.make(({ message }) => void logged.push(message))
  const reported: Error[] = []
  const reporter = ErrorReporter.make(({ error }) => void reported.push(error))
  // The engine is built without them.
  const app = Layer.mergeAll(
    engine("observed"),
    Layer.succeed(Tracer.Tracer, tracer),
    Logger.layer([logger]),
    ErrorReporter.layer([reporter]),
  )
  return Effect.gen(function* () {
    const driver = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const used = yield* Deferred.make<Tracer.Tracer>()
    yield* desk.register(
      {
        activities: { Work: () => Effect.flatMap(Effect.tracer, (seen) => Deferred.succeed(used, seen)) },
        emits: { Broken: () => Effect.die("broken") },
      },
      { redelivery: { maxAttempts: 1 } },
    )
    yield* driver.start(desk.name, "one")
    expect(yield* Deferred.await(used)).toBe(tracer)
    // The chart has no such event. The sender does not look at one that has a
    // key, so the request reaches the machine and fails there.
    yield* Effect.exit(driver.send(desk.name, "one", { _tag: "Jam" }, { messageId: "jam" }))
    expect(reported).not.toEqual([])
    yield* driver.send(desk.name, "one", Break.make({}))
    yield* Effect.repeat(Effect.yieldNow, {
      until: () => String(logged).includes("Outbound delivery exhausted"),
    })
    expect(yield* ops.listParked(desk.name)).toEqual([])
  }).pipe(Effect.timeout("8 seconds"), Effect.provide(app))
})

/** Something that an app sets beside the engine, and whether this fiber has it. */
const setting = <A>(ref: Context.Reference<A>, value: A) => ({
  layer: Layer.succeed(ref, value),
  kept: () => Fiber.getCurrent()?.getRef(ref) === value,
})
it.live("takes each step with the settings for traces, logs, errors and metrics of the app", () => {
  const settings = {
    traceLevel: setting(Tracer.MinimumTraceLevel, "Error"),
    traces: setting(References.TracerEnabled, false),
    timing: setting(References.TracerTimingEnabled, false),
    queryNames: setting(Statement.SpanNameGenerator, () => "query"),
    queryParents: setting(Statement.SpanPropagationEnabled, true),
    loggers: setting(References.CurrentLoggers, new Set()),
    logLevel: setting(References.MinimumLogLevel, "Error"),
    unhandled: setting(References.UnhandledLogLevel, "Warn"),
    stderr: setting(References.LogToStderr, true),
    console: setting(Console.Console, { ...console }),
    reporters: setting(ErrorReporter.CurrentErrorReporters, new Set()),
    metrics: setting(Metric.MetricRegistry, new Map()),
    fibers: setting(Metric.FiberRuntimeMetrics, Metric.FiberRuntimeMetricsImpl),
    // A request can have its own. The chart must not keep those.
    spanNotes: setting(References.TracerSpanAnnotations, { region: "eu" }),
    metricNotes: setting(Metric.CurrentMetricAttributes, { region: "eu" }),
  }
  let kept: string[] = []
  const app = Layer.mergeAll(
    layerSingle({
      clusterPrefix: "settings_c",
      // The engine calls this at the end of a step.
      onCommit: () => {
        kept = Object.entries(settings).flatMap(([name, { kept }]) => (kept() ? [name] : []))
      },
    }).pipe(Layer.provideMerge(database({ prefix: "settings" }))),
    ...Object.values(settings).map(({ layer }) => layer),
  )
  return Effect.gen(function* () {
    yield* desk.register({
      activities: { Work: () => Effect.void },
      emits: { Broken: () => Effect.void },
    })
    yield* (yield* Engine.StatechartEngine).start(desk.name, "one")
    expect(kept).toEqual(Object.keys(settings).filter((name) => !name.endsWith("Notes")))
  }).pipe(Effect.timeout("8 seconds"), Effect.provide(app))
})

// PostgreSQL alone has isolation levels.
it.runIf(postgres).each(["Shop", "Statechart/Shop"])(
  "keeps the level of the host's own entity %s, whoever calls or registers it",
  (type) => {
    const prefix = "own_" + type.length
    const Level = (persisted: boolean) =>
      Rpc.make("Level", { success: Schema.String })
        .annotate(ClusterSchema.Persisted, persisted)
        .annotate(ClusterSchema.WithTransaction, true)
    const saved = Entity.make(type, [Level(true)])
    const direct = Entity.make(type + "/Direct", [Level(false)])
    const late = Entity.make(type + "/Late", [Level(true)])
    return Effect.runPromise(
      Effect.gen(function* () {
        const { registerEntity } = yield* Sharding.Sharding
        const driver = yield* Engine.StatechartEngine
        const scope = yield* Scope.make()
        const context = yield* Effect.context<StatechartStorage | Sharding.Sharding>()
        const answer = Effect.succeed({ Level: () => Effect.provideContext(level, context) })
        yield* registerEntity(saved, answer)
        yield* registerEntity(direct, answer)
        // Cluster runs a request that it does not save with what its caller has.
        const call = Effect.flatMap(direct.client, (to) => to("one").Level()).pipe(
          Effect.provideContext(context),
          Effect.orDie,
        )
        const [built, worked] = [yield* Deferred.make<string>(), yield* Deferred.make<string>()]
        yield* desk.register(
          Effect.gen(function* () {
            yield* Deferred.succeed(built, yield* call)
            return {
              activities: {
                Work: () =>
                  Effect.gen(function* () {
                    yield* registerEntity(late, answer).pipe(Effect.provideService(Scope.Scope, scope))
                    yield* Deferred.succeed(worked, yield* call)
                  }),
              },
              emits: { Broken: () => Effect.void },
            }
          }),
        )
        yield* driver.start(desk.name, "one")
        expect(yield* Deferred.await(built)).toBe("serializable")
        expect(yield* Deferred.await(worked)).toBe("serializable")
        expect(yield* (yield* saved.client)("one").Level()).toBe("serializable")
        expect(yield* (yield* late.client)("one").Level()).toBe("serializable")
      }).pipe(Effect.scoped, Effect.timeout("8 seconds"), Effect.provide(engine(prefix))),
    )
  },
)

const Bell = Timer.relative("Bell")
class Watch extends State.Atomic<Watch>()("Watch") {
  static rules = Rules.of<typeof Watch>()(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
const watch = Statechart.make(Watch)
// Effect takes the transaction of a step away from such work, and nothing else.
it.runIf(postgres)("keeps the level of a host's entity that a step calls after its commit", () => {
  const prefix = "own_after"
  return Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* driverStorage
      const context = yield* Effect.context<StatechartStorage | Sharding.Sharding>()
      const Level = Rpc.make("Level", { success: Schema.String }).annotate(
        ClusterSchema.WithTransaction,
        true,
      )
      const shop = Entity.make("Shop", [Level])
      yield* (yield* Sharding.Sharding).registerEntity(
        shop,
        Effect.succeed({ Level: () => Effect.provideContext(level, context) }),
      )
      const seen = yield* Deferred.make<string>()
      const call = Effect.flatMap(shop.client, (to) => to("one").Level()).pipe(
        Effect.flatMap((found) => Deferred.succeed(seen, found)),
        Effect.provideContext(context),
        Effect.orDie,
        Effect.asVoid,
      )
      yield* watch.register({ timers: { Bell: () => Effect.as(db.sql.afterCommit(call), 60_000) } })
      yield* (yield* Engine.StatechartEngine).start(watch.name, "one")
      expect(yield* Deferred.await(seen)).toBe("serializable")
    }).pipe(Effect.scoped, Effect.timeout("8 seconds"), Effect.provide(engine(prefix))),
  )
})
