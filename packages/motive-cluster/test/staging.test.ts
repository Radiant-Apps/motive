import { expect, it, vi } from "vitest"
import { Deferred, Effect, Fiber, Option, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  CurrentGrant,
  StatechartMigration,
  type Storage,
  type Target,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness } from "../src/index.js"
import * as Worker from "../src/Worker.js"
import * as Staging from "../src/Staging.js"

const File = Resource.make("File", {
  key: Schema.String,
  resource: Schema.String,
  preparationError: Schema.String,
})
const Save = Activity.make("Save", { success: Schema.Struct({ keys: Schema.Array(File.Output) }) })
const rules = Rules.of<typeof Writer>()
class Writer extends State.Atomic<Writer>()("Writer") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Save),
    on(Save.Done),
    on(Save.Error),
  ])
}
const writer = Statechart.make(Writer)
const owner = { chartName: writer.name, instanceId: "x" }
const Reject = Activity.make("Reject", {
  success: Schema.Never,
  error: Schema.Struct({ keys: Schema.Array(File.Output) }),
})
const errorRules = Rules.of<typeof Rejected>()
class Rejected extends State.Atomic<Rejected>()("Rejected") {
  static rules = errorRules(this, ({ provide, invoke, on }) => [
    provide(File),
    invoke(Reject),
    on(Reject.Error),
  ])
}
const rejected = Statechart.make(Rejected)
function records(store: Storage) {
  const { db } = store
  const { sql } = db
  return {
    markers: sql<{
      disposition: string
      obligation_id: string | null
    }>`SELECT * FROM ${db.table("preparations")} ORDER BY path_id`.pipe(Effect.orDie),
    publications: sql`SELECT * FROM ${db.table("publication_obligations")}`,
    pending: sql`SELECT * FROM ${db.table("provider_obligations")}`,
    outside: Effect.map(Effect.serviceOption(sql.transactionService), Option.isNone),
  }
}

const drain = (store: Storage, target: Target = owner) =>
  store.duties.list(target).pipe(Effect.repeat({ until: (rows) => !rows.length }))

// Hold the real worker's Apply at the request or reply boundary. The original
// RPC executes through Cluster and SQL. Only its reply is replaced.
for (const moment of ["pending", "settled", "cancel_after", "cancel_before"]) {
  it(
    "decides publication from durable evidence when Apply loses its reply at " + moment,
    async () => {
      const prefix = "lost_" + moment
      const host = () => layerSingle({ clusterPrefix: prefix + "_c" })
      const original = Worker.runDue
      const run = vi.spyOn(Worker, "runDue")
      const evidence: boolean[] = []
      const confirm = Staging.committed
      const disposition = vi.spyOn(Staging, "committed").mockImplementation((...args) =>
        Effect.tap(confirm(...args), (result) =>
          Effect.sync(() => {
            evidence.push(result)
          }),
        ),
      )
      try {
        await Effect.runPromise(
          Effect.gen(function* () {
            const store = yield* driverStorage
            const { markers, publications, outside, pending } = records(store)
            const held = yield* Deferred.make<Fiber.Fiber<void>>()
            const drop = yield* Deferred.make<void>()
            const settle = yield* Deferred.make<void>()
            const effects: string[] = []
            const calls: string[] = []
            let intercepted = 0
            run.mockImplementation((env) =>
              original({
                ...env,
                request: (target, command) =>
                  Effect.gen(function* () {
                    if (command.kind !== "Packet" || !command.message.outputs?.length || intercepted++)
                      return yield* env.request(target, command)
                    const producer = Array.from(env.active.values()).find((entry) => entry.activity)
                    if (!producer) return yield* Effect.die("Missing worker")
                    if (moment !== "cancel_before") yield* env.request(target, command)
                    yield* Deferred.succeed(held, producer.fiber)
                    yield* Deferred.await(drop)
                    if (moment === "cancel_before") yield* env.request(target, command)
                    return yield* new Engine.RequestRoutingUnavailable({
                      ...target,
                      operation: "LostApplyReply",
                    })
                  }),
              }),
            )
            const binding = File.toLayer(
              File.of({
                prepare: ({ material }) =>
                  Effect.gen(function* () {
                    calls.push("prepare")
                    expect(yield* outside).toBe(true)
                    const rows = yield* markers
                    expect(rows).toMatchObject([{ disposition: "Preparing", obligation_id: null }])
                    expect(JSON.stringify(rows)).not.toContain(material)
                    return "public"
                  }),
                abandon: () =>
                  Effect.sync(() => {
                    effects.push("Abandon")
                  }),
                settle: ({ _tag }) =>
                  Effect.gen(function* () {
                    yield* Deferred.await(settle)
                    expect(yield* outside).toBe(true)
                    effects.push(_tag)
                  }),
              }),
            )
            const install = writer
              .register({
                activities: {
                  Save: () =>
                    Effect.sync(() => {
                      calls.push("handler")
                      return { keys: ["private-material"] }
                    }),
                },
              })
              .pipe(Effect.provide(binding))
            const cancelled = moment.startsWith("cancel")
            const won = moment !== "cancel_before"
            yield* Effect.gen(function* () {
              const engine = yield* Engine.StatechartEngine
              yield* install
              yield* engine.start(owner.chartName, owner.instanceId)
              const worker = yield* Deferred.await(held)
              expect(yield* publications).toHaveLength(won ? 1 : 0)
              expect(yield* markers).toMatchObject([{ disposition: won ? "Committed" : "Preparing" }])
              if (cancelled) yield* engine.interrupt(owner.chartName, owner.instanceId)
              if (moment === "settled") {
                yield* Deferred.succeed(settle, undefined)
                yield* drain(store)
              }
              expect(yield* publications).toHaveLength(won && moment !== "settled" ? 1 : 0)
              expect(yield* markers).toMatchObject([{ disposition: won ? "Committed" : "Abandoning" }])
              expect(effects).toEqual(moment === "settled" ? ["Publish"] : [])
              yield* Deferred.succeed(drop, undefined)
              yield* Fiber.await(worker)
              if (moment !== "settled") yield* Deferred.succeed(settle, undefined)
              yield* drain(store)
              expect(evidence).toEqual([won])
              expect(yield* markers).toHaveLength(won ? 1 : 0)
              expect(yield* publications).toEqual([])
              expect(yield* pending).toEqual([])
              expect((yield* engine.snapshot(owner.chartName, owner.instanceId))._tag).toBe(
                cancelled ? "Interrupted" : "Running",
              )
            }).pipe(Effect.provide(host()))
            yield* Effect.gen(function* () {
              yield* install
              yield* (yield* RecoveryReadiness).awaitReady
              yield* drain(store)
              expect(yield* (yield* Engine.StatechartOps).listParked(writer.name)).toEqual([])
              expect(intercepted).toBe(1)
              expect(calls).toEqual(["handler", "prepare"])
              expect(effects).toEqual([won ? "Publish" : "Abandon"])
            }).pipe(Effect.provide(host()))
          }).pipe(
            Effect.provide(database({ prefix, redeliveryWindowMs: 0, stepRetention: 0 })),
            Effect.timeout("8 seconds"),
          ),
        )
      } finally {
        run.mockRestore()
        disposition.mockRestore()
      }
    },
    12000,
  )
}

for (const errorOnly of [false, true]) {
  it(
    "deduplicates keyless cleanup across partial " +
      (errorOnly ? "error" : "success") +
      " paths and redrives the owed scope",
    async () => {
      const prefix = errorOnly ? "partial_err" : "partial_ok"
      const host = () => layerSingle({ clusterPrefix: prefix + "_c" })
      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* driverStorage
          const target = { ...owner, chartName: errorOnly ? rejected.name : writer.name }
          const { markers, publications, outside, pending } = records(store)
          const prepared: string[] = [],
            abandoned: string[] = [],
            epochs: number[] = []
          const values = { keys: ["secret-A", "secret-B", "secret-C"] }
          const binding = File.toLayer(
            File.of({
              prepare: ({ grant, path }) =>
                Effect.gen(function* () {
                  expect(yield* outside).toBe(true)
                  prepared.push(grant.id)
                  expect(path).toEqual([...(errorOnly ? ["cause", 0] : []), "keys", prepared.length - 1])
                  const rows = yield* markers
                  expect(rows).toHaveLength(prepared.length)
                  expect(rows.every((r) => r.disposition === "Preparing")).toBe(true)
                  expect(JSON.stringify(rows)).not.toContain("secret")
                  if (prepared.length === 2) return yield* Effect.fail("conflict")
                  return "key"
                }),
              abandon: (scope) =>
                Effect.gen(function* () {
                  expect(yield* outside).toBe(true)
                  expect(scope.path).toEqual([])
                  expect(scope).not.toHaveProperty("key")
                  expect(scope).not.toHaveProperty("material")
                  const grant = Option.getOrThrow(yield* Effect.serviceOption(CurrentGrant))
                  epochs.push(grant.epoch)
                  abandoned.push(scope.grant.id)
                  if (abandoned.length === 1) return yield* Effect.die("cleanup offline")
                }),
              settle: () => Effect.die("partial publication"),
            }),
          )
          const install = errorOnly
            ? rejected
                .register(
                  { activities: { Reject: () => Effect.fail(values) } },
                  { redelivery: { maxAttempts: 1 } },
                )
                .pipe(Effect.provide(binding))
            : writer
                .register(
                  { activities: { Save: () => Effect.succeed(values) } },
                  { redelivery: { maxAttempts: 1 } },
                )
                .pipe(Effect.provide(binding))
          const rowId = yield* Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            const ops = yield* Engine.StatechartOps
            yield* install
            yield* engine.start(target.chartName, target.instanceId)
            const [incident] = yield* store.duties
              .list(target)
              .pipe(Effect.repeat({ until: ([j]) => j?.status === "exhausted" }))
            expect(incident).toMatchObject({ kind: "Abandon", status: "exhausted" })
            expect(yield* ops.listParked(target.chartName)).toEqual([])
            const evidence = yield* markers
            expect(evidence).toHaveLength(2)
            expect(
              evidence.every((r) => r.disposition === "Abandoning" && r.obligation_id === incident?.id),
            ).toBe(true)
            expect(yield* pending).toHaveLength(1)
            expect(yield* publications).toHaveLength(0)
            expect(
              JSON.stringify([incident, evidence, yield* pending, yield* store.head(target)]),
            ).not.toContain("secret")
            return incident!.id
          }).pipe(Effect.provide(host()))
          yield* Effect.gen(function* () {
            const ops = yield* Engine.StatechartOps
            yield* install
            yield* ops.redriveOutbox(target.chartName, target.instanceId, [rowId])
            yield* drain(store, target)
            expect(yield* ops.listParked(target.chartName)).toEqual([])
            expect(yield* markers).toEqual([])
            expect(yield* pending).toEqual([])
            expect(prepared).toHaveLength(2)
            expect(abandoned).toEqual([prepared[0], prepared[0]])
            expect(epochs[1]).toBeGreaterThan(epochs[0]!)
          }).pipe(Effect.provide(host()))
        }).pipe(
          Effect.provide(database({ prefix, redeliveryWindowMs: 0, stepRetention: 0 })),
          Effect.timeout("8 seconds"),
        ),
      )
    },
    12000,
  )
}

it("waits for an in-flight prepare to finish before a cancelled scope abandons", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const started = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const { markers, outside } = records(store)
      const order: string[] = []
      const binding = File.toLayer(
        File.of({
          prepare: () =>
            Effect.uninterruptible(
              Effect.gen(function* () {
                order.push("entered")
                yield* Deferred.succeed(started, undefined)
                yield* Deferred.await(finish)
                order.push("staged")
                return "late"
              }),
            ),
          abandon: () =>
            Effect.gen(function* () {
              expect(yield* outside).toBe(true)
              order.push("abandoned")
            }),
          settle: () => Effect.die("cannot publish after cancellation"),
        }),
      )
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* writer
          .register(
            { activities: { Save: () => Effect.succeed({ keys: ["private"] }) } },
            { redelivery: { maxAttempts: 1 } },
          )
          .pipe(Effect.provide(binding))
        yield* engine.start(owner.chartName, owner.instanceId)
        yield* Deferred.await(started)
        expect(yield* markers).toMatchObject([{ disposition: "Preparing" }])
        yield* engine.interrupt(owner.chartName, owner.instanceId)
        yield* store.duties.list(owner).pipe(
          Effect.repeat({
            until: (list) => list.some((d) => d.kind === "Abandon" && d.status === "delivering"),
          }),
        )
        expect(yield* markers).toMatchObject([{ disposition: "Abandoning" }])
        expect(order).toEqual(["entered"])
        yield* Deferred.succeed(finish, undefined)
        yield* drain(store)
        expect(order).toEqual(["entered", "staged", "abandoned"])
        expect(yield* markers).toHaveLength(0)
      }).pipe(Effect.provide(layerSingle({ clusterPrefix: "inflight_c" })))
    }).pipe(Effect.provide(database({ prefix: "inflight" })), Effect.timeout("8 seconds")),
  )
}, 12000)

// The migration keeps its plan between attempts. A sequence survives the
// rollback, so only the first attempt is rejected.
for (const code of ["40001", "55P03"]) {
  it.runIf(postgres)(
    "cleans up a stopped prepare once when PostgreSQL retries its migration after " + code,
    async () => {
      const prefix = "stop_" + code.toLowerCase()
      await Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* driverStorage
          const { db } = store
          const { sql } = db
          const { markers, pending } = records(store)
          const started = yield* Deferred.make<void>()
          const order: string[] = []
          const binding = File.toLayer(
            File.of({
              prepare: () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
              abandon: () =>
                Effect.sync(() => {
                  order.push("abandoned")
                }),
              settle: () => Effect.die("cannot publish after cancellation"),
            }),
          )
          yield* Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* writer
              .register(
                { activities: { Save: () => Effect.succeed({ keys: ["private"] }) } },
                { redelivery: { maxAttempts: 1 } },
              )
              .pipe(Effect.provide(binding))
            yield* engine.start(owner.chartName, owner.instanceId)
            yield* Deferred.await(started)
            const seq = prefix + "_calls"
            yield* sql`CREATE SEQUENCE ${sql(seq)}`
            yield* sql`CREATE FUNCTION ${sql(prefix + "_abort")}() RETURNS trigger AS ${sql.literal(`$$
        BEGIN
          IF nextval('${seq}') = 1 THEN
            RAISE EXCEPTION 'first attempt' USING ERRCODE='${code}';
          END IF;
          RETURN NEW;
        END $$`)} LANGUAGE plpgsql`
            yield* sql`CREATE TRIGGER reject_first AFTER INSERT ON ${db.table("migration_receipts")}
              FOR EACH ROW EXECUTE FUNCTION ${sql(prefix + "_abort")}()`
            const declaration = Migration.make({
              from: writer,
              to: writer,
              migrationId: "stop",
              rejection: Schema.Never,
              migrate: (source) =>
                writer.restore({
                  _tag: "Running",
                  configuration: [new Writer()],
                  dispositions: [
                    Migration.retain(Option.getOrThrow(source.resourceProvider(File)), File),
                    Migration.cancel(Option.getOrThrow(source.activity(Save))),
                  ],
                }),
            })
            const { instanceId } = owner
            expect(yield* StatechartMigration.migrate({ declaration, instanceId })).toMatchObject({
              _tag: "Migrated",
            })
            expect((yield* sql<{ n: number }>`SELECT last_value::int AS n FROM ${sql(seq)}`)[0]?.n).toBe(2)
            yield* drain(store)
            expect(order).toEqual(["abandoned"])
            expect(yield* markers).toHaveLength(0)
            expect(yield* pending).toHaveLength(0)
          }).pipe(Effect.provide(layerSingle({ clusterPrefix: prefix + "_c" })))
        }).pipe(Effect.provide(database({ prefix })), Effect.timeout("8 seconds")),
      )
    },
    12000,
  )
}

it("refuses a changed recovery manifest without publishing or abandoning any of its paths", async () => {
  const host = () => layerSingle({ clusterPrefix: "manifest_c" })
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { markers, publications } = records(store)
      const staged = yield* Deferred.make<void>()
      const scopes: string[] = [],
        actions: string[] = []
      const binding = File.toLayer(
        File.of({
          prepare: ({ grant }) =>
            Effect.gen(function* () {
              scopes.push(grant.id)
              if (scopes.length === 2) {
                yield* Deferred.succeed(staged, undefined)
                return yield* Effect.never
              }
              return "key"
            }),
          abandon: ({ grant }) =>
            Effect.sync(() => {
              actions.push("abandon/" + grant.id)
            }),
          settle: () =>
            Effect.sync(() => {
              actions.push("publish")
            }),
        }),
      )
      const install = (keys: string[]) =>
        writer
          .register({ activities: { Save: () => Effect.succeed({ keys }) } })
          .pipe(Effect.provide(binding))
      yield* Effect.gen(function* () {
        yield* install(["A", "B"])
        yield* (yield* Engine.StatechartEngine).start(owner.chartName, owner.instanceId)
        yield* Deferred.await(staged)
        expect(yield* markers).toHaveLength(2)
      }).pipe(Effect.provide(host()))
      yield* Effect.gen(function* () {
        yield* install(["A"])
        const ops = yield* Engine.StatechartOps
        yield* (yield* RecoveryReadiness).awaitReady
        const [park] = yield* ops.listParked(writer.name).pipe(Effect.repeat({ until: (r) => !!r.length }))
        expect(scopes).toEqual([scopes[0], scopes[0], scopes[0]])
        expect(actions).toEqual([])
        expect(yield* publications).toEqual([])
        expect(yield* markers).toMatchObject([{ disposition: "Preparing" }, { disposition: "Preparing" }])
        yield* ops.interruptParked({
          target: owner,
          expectedIncidentId: park!.incidentId,
          requestId: "stop",
        })
        yield* drain(store)
        expect(actions).toEqual(["abandon/" + scopes[0]])
        expect(yield* markers).toEqual([])
      }).pipe(Effect.provide(host()))
    }).pipe(Effect.provide(database({ prefix: "manifest" })), Effect.timeout("8 seconds")),
  )
}, 12000)

it("retains and redrives an exhausted duty when an abandon or publish hook interrupts itself while the runner stays live", async () => {
  for (const mode of ["abandon", "publish"] as const) {
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* driverStorage
        const { markers, publications } = records(store)
        let hookCalls = 0
        let staged = 0
        const binding = File.toLayer(
          File.of({
            prepare: () =>
              Effect.gen(function* () {
                staged = 1
                if (mode === "abandon") return yield* Effect.fail("declined")
                return "k1"
              }),
            abandon: () =>
              Effect.gen(function* () {
                hookCalls++
                if (mode === "abandon" && hookCalls === 1) return yield* Effect.interrupt
                staged = 0
              }),
            settle: () =>
              Effect.gen(function* () {
                hookCalls++
                if (mode === "publish" && hookCalls === 1) return yield* Effect.interrupt
                staged = 0
              }),
          }),
        )
        yield* Effect.gen(function* () {
          yield* writer
            .register(
              { activities: { Save: () => Effect.succeed({ keys: ["private"] }) } },
              { redelivery: { maxAttempts: 1 } },
            )
            .pipe(Effect.provide(binding))
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          yield* engine.start(owner.chartName, owner.instanceId)
          const jobs = yield* store.duties
            .list(owner)
            .pipe(Effect.repeat({ until: ([j]) => j?.status === "exhausted" }))
          expect(hookCalls).toBe(1)
          expect(staged).toBe(1)
          expect(jobs.map((j) => [j.kind, j.status])).toEqual([
            [mode === "abandon" ? "Abandon" : "Publish", "exhausted"],
          ])
          expect(yield* ops.listParked(writer.name)).toEqual([])
          yield* ops.redriveOutbox(owner.chartName, owner.instanceId, [jobs[0]!.id])
          yield* drain(store)
          expect(hookCalls).toBe(2)
          expect(staged).toBe(0)
          expect(yield* ops.listParked(writer.name)).toEqual([])
          expect(yield* publications).toEqual([])
          expect(yield* markers).toHaveLength(mode === "abandon" ? 0 : 1)
        }).pipe(Effect.provide(layerSingle({ clusterPrefix: "selfint_" + mode })))
      }).pipe(Effect.provide(database({ prefix: "selfint_" + mode })), Effect.timeout("10 seconds")),
    )
  }
}, 20000)

it("redrives the appropriate duty or decision when a worker hook interrupts its own fiber via Fiber.interrupt", async () => {
  const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
  const Read = Activity.make("Read", {
    input: Schema.Struct({ key: Pool.Input }),
    success: Schema.Void,
  })
  const Tick = Schema.TaggedStruct("Tick", {})
  const rRead = Rules.of<typeof Reader>()
  class Reader extends State.Atomic<Reader>()("Reader") {
    static rules = rRead(this, ({ provide, invoke, on }) => [
      provide(Pool),
      invoke(Read, () => ({ key: Pool.acquire("k") })),
      on(Read.Done),
      on(Read.Error),
    ])
  }
  const rSend = Rules.of<typeof Sender>()
  class Sender extends State.Atomic<Sender>()("Sender") {
    static rules = rSend(this, ({ entry }) => [entry().emit(Tick)])
  }
  const reader = Statechart.make(Reader)
  const sender = Statechart.make(Sender)
  const interruptSelf = Effect.withFiber((fiber) => Fiber.interrupt(fiber))
  const modes = [
    ["activity", reader, "Activity"],
    ["prepare", writer, "Activity"],
    ["abandon", writer, "Abandon"],
    ["publish", writer, "Publish"],
    ["releaseGrant", reader, "Release"],
    ["emit", sender, "Emit"],
  ] as const
  for (const [mode, chart, expectedKind] of modes) {
    const target = { chartName: chart.name, instanceId: "x" }
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* driverStorage
        const { markers, publications, pending } = records(store)
        let fired = false
        let calls = 0
        const voidHook = (name: string) => () =>
          Effect.gen(function* () {
            if (name === mode) {
              calls++
              if (!fired) {
                fired = true
                return yield* interruptSelf
              }
            }
          })
        const install = Effect.gen(function* () {
          if (chart === writer) {
            yield* writer
              .register(
                { activities: { Save: () => Effect.succeed({ keys: ["private"] }) } },
                { redelivery: { maxAttempts: 1 } },
              )
              .pipe(
                Effect.provide(
                  File.toLayer(
                    File.of({
                      prepare: () =>
                        Effect.gen(function* () {
                          if (mode === "abandon") return yield* Effect.fail("declined")
                          if (mode === "prepare") {
                            calls++
                            if (!fired) {
                              fired = true
                              yield* interruptSelf
                            }
                          }
                          return "k1"
                        }),
                      abandon: voidHook("abandon"),
                      settle: voidHook("publish"),
                    }),
                  ),
                ),
              )
          } else if (chart === sender) {
            yield* sender.register(
              { emits: { Tick: voidHook("emit") } },
              { redelivery: { maxAttempts: 1 } },
            )
          } else {
            yield* reader
              .register({ activities: { Read: voidHook("activity") } }, { redelivery: { maxAttempts: 1 } })
              .pipe(
                Effect.provide(
                  Pool.toLayer(
                    Pool.of({
                      acquire: () => Effect.succeed("v"),
                      release: () => Effect.void,
                      releaseGrant: voidHook("releaseGrant"),
                    }),
                  ),
                ),
              )
          }
        })
        yield* Effect.gen(function* () {
          yield* install
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          yield* engine.start(target.chartName, target.instanceId)
          const activity = expectedKind === "Activity"
          const status = activity ? "failed" : "exhausted"
          const jobs = yield* store.duties
            .list(target)
            .pipe(Effect.repeat({ until: ([j]) => j?.status === status }))
          expect(calls).toBe(1)
          expect(jobs.map((j) => [j.kind, j.status])).toEqual([[expectedKind, status]])
          const incidents = yield* ops.listParked(chart.name)
          expect(incidents).toHaveLength(activity ? 1 : 0)
          if (activity)
            yield* ops.redriveParked({
              target,
              expectedIncidentId: incidents[0]!.incidentId,
              requestId: "redrive-fiber-" + mode,
            })
          else yield* ops.redriveOutbox(target.chartName, target.instanceId, [jobs[0]!.id])
          yield* drain(store, target)
          expect(calls).toBe(2)
          expect(yield* ops.listParked(target.chartName)).toEqual([])
          expect(yield* publications).toEqual([])
          expect(yield* pending).toEqual([])
          expect(yield* markers).toHaveLength(chart === writer && mode !== "abandon" ? 1 : 0)
        }).pipe(Effect.provide(layerSingle({ clusterPrefix: "fibint_" + mode })))
      }).pipe(Effect.provide(database({ prefix: "fibint_" + mode })), Effect.timeout("10 seconds")),
    )
  }
}, 40000)
