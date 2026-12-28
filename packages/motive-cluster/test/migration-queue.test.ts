import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { database, plansAmongMany, readsAll } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

function until<A, E, R>(read: Effect.Effect<A, E, R>, test: (value: A) => boolean) {
  return read.pipe(
    Effect.tap(Effect.sleep(5)),
    Effect.repeat({ until: test }),
    Effect.timeout("10 seconds"),
  )
}

const File = Resource.make("File", { key: Schema.String, resource: Schema.String })
const Save = Activity.make("Save", { success: Schema.Struct({ front: File.Output, back: File.Output }) })
const Uploaded = Schema.TaggedStruct("Uploaded", {})
const Upload = Activity.make("Upload", { success: Schema.Void, sends: [Uploaded] })
const Report = Schema.TaggedStruct("Report", { n: Schema.Int })
class Reporter extends State.Atomic<Reporter>()("Reporter") {
  static rules = Rules.of<typeof Reporter>()(this, ({ entry }) => [
    entry()
      .emit(Report, () => ({ n: 1 }))
      .emit(Report, () => ({ n: 2 })),
  ])
}
const reporter = Statechart.make(Reporter)
const rules = Rules.of<typeof Writer>()
class Writer extends State.Compound<Writer>()("Writer", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Uploading, Saving])
  static rules = rules(this, ({ provide, invoke, spawn, on }) => [
    provide(File),
    invoke(Upload),
    on(Upload.Done),
    spawn(reporter),
    on(reporter.emits.Report).update(Writer, ({ state, event }) => ({ log: state.log + event.n })),
  ])
}
class Uploading extends State.Atomic<Uploading>()("Uploading") {
  static rules = rules(this, ({ on }) => [on(Uploaded, Saving)])
}
class Saving extends State.Atomic<Saving>()("Saving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Save),
    on(Save.Done).update(Writer, ({ target }) => ({ log: target.log + "saved" })),
    on(Save.Error),
  ])
}
const writer = Statechart.make(Writer)
const owner = { chartName: writer.name, instanceId: "one" }
const change = (migrationId: string, cancel: boolean, visits: string[]) =>
  Migration.make({
    from: writer,
    to: writer,
    migrationId,
    rejection: Schema.Never,
    migrate: (source) => {
      visits.push(migrationId)
      const save = Option.toArray(source.activity(Save))
      return writer.restore({
        _tag: "Running",
        configuration: [new Writer(), save.length && !cancel ? new Saving() : new Uploading()],
        dispositions: [
          Migration.retain(Option.getOrThrow(source.resourceProvider(File)), File),
          Migration.retain(Option.getOrThrow(source.child(reporter)), reporter),
          ...Option.toArray(source.activity(Upload)).map(Migration.cancel),
          ...save.map((work) => (cancel ? Migration.cancel(work) : Migration.retain(work, Save))),
          ...source.publications.map(Migration.publish),
        ],
      })
    },
  })

/** A machine whose queue holds two events of its child, and behind them the
 * confirmation of each named output. */
const queued = (confirmed: readonly ("front" | "back")[]) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const { db, duties } = yield* driverStorage
    const { sql } = db
    const jobs = db.table("duties")
    const later = 9007199254740991
    const calls: string[] = []
    const offline = yield* Deferred.make<void>()
    const finished = yield* Deferred.make<void>()
    const finish = { front: yield* Deferred.make<void>(), back: yield* Deferred.make<void>() }
    let uploads = 0
    yield* reporter.register()
    yield* writer
      .register({
        activities: {
          Save: () => Effect.succeed({ front: "front", back: "back" }),
          Upload: ({ send }) =>
            Effect.suspend(() => {
              if (++uploads === 1) return Effect.andThen(Deferred.await(offline), Effect.die("offline"))
              // A migration starts another upload, which these tests do not need.
              if (uploads > 2) return Effect.never
              return Effect.andThen(send(Uploaded.make({})), Deferred.await(finished))
            }),
        },
      })
      .pipe(
        Effect.provide(
          File.toLayer(
            File.of({
              prepare: ({ material }) => Effect.succeed(material),
              abandon: ({ path }) => Effect.sync(() => void calls.push("abandon " + path.join())),
              settle: ({ key }) =>
                Effect.gen(function* () {
                  calls.push("settle " + key)
                  yield* Deferred.await(key === "front" ? finish.front : finish.back)
                }),
            }),
          ),
        ),
      )
    // The child reports only once its parent is parked.
    const enqueue = duties.enqueue.bind(duties)
    duties.enqueue = (rows) =>
      enqueue(rows.map((row) => (row.kind === "ChildEmit" ? { ...row, next_deliver_at: later } : row)))
    yield* engine.start(writer.name, owner.instanceId)
    const sent = sql<{ instance_id: string }>`SELECT instance_id FROM ${jobs} WHERE kind='ChildEmit'`
    const [child] = yield* until(sent, (rows) => rows.length === 2)
    yield* Deferred.succeed(offline, undefined)
    const [incident] = yield* until(ops.listParked(writer.name), (rows) => rows.length > 0)
    yield* sql`UPDATE ${jobs} SET next_deliver_at=NULL WHERE kind='ChildEmit'`
    const { wake } = yield* Mailbox
    yield* wake({ chartName: reporter.name, instanceId: child!.instance_id })
    const held = Effect.map(duties.list(owner), (rows) => rows.filter((row) => row.source === "Held"))
    yield* until(held, (rows) => rows.length === 2)
    // Keep these events in the queue when the retry of the upload commits.
    yield* sql`UPDATE ${jobs} SET next_deliver_at=${later} WHERE source='Held'`
    yield* ops.redriveParked({
      target: owner,
      expectedIncidentId: incident!.incidentId,
      requestId: "retry",
    })
    yield* until(
      Effect.sync(() => calls.length),
      (n) => n === 2,
    )
    yield* Deferred.succeed(finished, undefined)
    yield* until(ops.disposition(owner, "retry"), (d) => d?.outcome === "ReplayCommitted")
    for (const key of confirmed) yield* Deferred.succeed(finish[key], undefined)
    yield* until(held, (rows) => rows.length === 2 + confirmed.length)
    expect((yield* held).map((row) => row.kind)).toEqual([
      "ChildEmit",
      "ChildEmit",
      ...confirmed.map(() => "Publish"),
    ])
    const visits: string[] = []
    const migrate = (id: string, cancel = false) =>
      StatechartMigration.migrate({
        declaration: change(id, cancel, visits),
        instanceId: owner.instanceId,
      })
    const drain = Effect.gen(function* () {
      yield* Deferred.succeed(finish.front, undefined)
      yield* Deferred.succeed(finish.back, undefined)
      yield* sql`UPDATE ${jobs} SET next_deliver_at=NULL WHERE source='Held'`
      yield* wake(owner)
      yield* until(
        Effect.map(duties.list(owner), (rows) => rows.filter((row) => row.kind !== "Activity")),
        (rows) => !rows.length,
      )
      expect(calls.toSorted()).toEqual(["settle back", "settle front"])
      expect(yield* ops.listParked(writer.name)).toEqual([])
      const frame = yield* engine.snapshot(writer.name, owner.instanceId)
      return Option.getOrThrow(frame.at(Writer)).log
    })
    return { db, migrate, drain, visits }
  })
const live = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 250 }).pipe(
    Layer.provideMerge(database({ prefix })),
  )

for (const [prefix, what, confirmed] of [
  ["mq_one", "one output", ["front"]],
  ["mq_all", "every output", ["back", "front"]],
] as const) {
  it.live(
    "migrates while the confirmation of " + what + " waits in the queue",
    () =>
      Effect.gen(function* () {
        const { migrate, drain } = yield* queued(confirmed)
        expect((yield* migrate("retained"))._tag).toBe("Migrated")
        expect(yield* drain).toBe("12saved")
      }).pipe(Effect.provide(live(prefix))),
    30_000,
  )
}
it.live(
  "finds the publications of one machine among those of many others",
  () =>
    Effect.gen(function* () {
      const { db, migrate, drain } = yield* queued(["front"])
      const { result, plans } = yield* plansAmongMany(db, migrate("retained"))
      expect(result._tag).toBe("Migrated")
      expect(plans.some((plan) => plan.includes("_duties") || plan.includes(" d "))).toBe(true)
      for (const plan of plans) expect(plan).not.toMatch(readsAll)
      expect(yield* drain).toBe("12saved")
    }).pipe(Effect.provide(live("mq_plan"))),
  30_000,
)
it.live(
  "migrates again after the Activity behind a waiting confirmation was cancelled",
  () =>
    Effect.gen(function* () {
      const { migrate, drain } = yield* queued(["front"])
      expect((yield* migrate("cancelled", true))._tag).toBe("Migrated")
      expect((yield* migrate("again"))._tag).toBe("Migrated")
      expect(yield* drain).toBe("12")
    }).pipe(Effect.provide(live("mq_stale"))),
  30_000,
)
it.live(
  "refuses a waiting confirmation that does not match what was published",
  () =>
    Effect.gen(function* () {
      const { db, migrate, drain, visits } = yield* queued(["front"])
      const { sql } = db
      const jobs = db.table("duties")
      const markers = db.table("preparations")
      const [job] = yield* sql<{ id: string; payload_json: string }>`SELECT id,payload_json FROM ${jobs}
        WHERE source='Held' AND kind='Publish'`
      const { id, payload_json } = job!
      const save = (payload: string) => sql`UPDATE ${jobs} SET payload_json=${payload} WHERE id=${id}`
      const refused = Effect.gen(function* () {
        expect(yield* Effect.flip(migrate("damaged"))).toMatchObject({
          _tag: "CheckpointIncompatible",
          phase: "BeforeCommit",
        })
      })
      for (const [from, to] of [
        ['"keyId":"', '"keyId":"other'],
        ['"path":["front"]', '"path":["back"]'],
        ['"path":["front"]', '"path":["other"]'],
        ['"provider":"', '"provider":"other'],
        ['"attempt":1', '"attempt":2'],
        ['"_tag":"Published"', '"_tag":"Retry"'],
        ['"instanceId":"one"', '"instanceId":"two"'],
      ] as const) {
        expect(payload_json).toContain(from)
        yield* save(payload_json.replace(from, to))
        yield* refused
      }
      yield* save(payload_json)
      // An output that is still owed cannot also be confirmed.
      const owed = db.table("publication_obligations")
      yield* sql`INSERT INTO ${owed}(provider_id,obligation_id,payload_json) SELECT destination,id,payload_json
        FROM ${jobs} WHERE id=${id}`
      yield* refused
      yield* sql`DELETE FROM ${owed} WHERE obligation_id=${id}`
      yield* sql`UPDATE ${markers} SET disposition='Abandoning' WHERE obligation_id=${id}`
      yield* refused
      yield* sql`UPDATE ${markers} SET disposition='Committed' WHERE obligation_id=${id}`
      expect(visits).toEqual([])
      expect((yield* migrate("repaired"))._tag).toBe("Migrated")
      expect(yield* drain).toBe("12saved")
    }).pipe(Effect.provide(live("mq_bad"))),
  30_000,
)
