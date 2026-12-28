import { expect, it } from "@effect/vitest"
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  References,
  Schedule,
  Schema,
  Stream,
} from "effect"
import { TestClock } from "effect/testing"
import { Activity, Migration, Resource, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import {
  StatechartMigration as SM,
  StatechartStorage,
  driverStorage,
  service as storageService,
} from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const live = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix })))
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
const restart = Migration.make({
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
      const store = yield* driverStorage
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
              expect(Option.isNone(yield* Effect.serviceOption(store.db.sql.transactionService))).toBe(true)
              if (key !== "held") return
              yield* Deferred.succeed(settled, undefined)
              yield* Deferred.await(release)
              order.push("grant " + disposition)
            }),
        }),
      )
      yield* queue
        .register({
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
        .pipe(Effect.provide(binding))
      const owner = (yield* queue.client)(Statechart.id("queue"))
      yield* owner.start("held")
      yield* Deferred.await(held)
      expect((yield* owner.snapshot).activities.map((m) => m.status)).toEqual(["Running", "Waiting"])
      const result = yield* SM.migrate({ declaration: restart, instanceId: owner.id })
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
    }).pipe(Effect.provide(live("mc_pool"))),
  20000,
)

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
it.effect(
  "routes progress and finish from a retained live invocation through the renamed occurrence",
  () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const go = yield* Deferred.make<void>()
      const sent = yield* Deferred.make<void>()
      let runs = 0
      yield* job.register({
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
      const client = (yield* job.client)(Statechart.id("rename"))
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
    }).pipe(Effect.provide(live("mc_running"))),
  20000,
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
for (const action of ["Retain", "Cancel", "Replace"] as const) {
  it.effect(
    "preserves exactly the selected retry budget and deadline on " + action,
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(0)
        let attempts = 0
        const again = yield* Deferred.make<void>()
        yield* writer
          .register({
            activities: {
              Save: () =>
                Effect.gen(function* () {
                  if (!attempts++) return yield* Effect.fail("busy")
                  yield* Deferred.succeed(again, undefined)
                  return yield* Effect.never
                }),
            },
            retries: { Backoff: () => Schedule.spaced(1000) },
          })
          .pipe(
            Effect.provide(
              File.toLayer(
                File.of({
                  prepare: ({ material }) => Effect.succeed(material),
                  abandon: () => Effect.void,
                  settle: () => Effect.void,
                }),
              ),
            ),
          )
        const client = (yield* writer.client)(Statechart.id("write"))
        yield* client.start()
        const engine = yield* Engine.StatechartEngine
        yield* engine.changes(writer.name, client.id).pipe(
          Stream.filter((c) => c.snapshot.activities[0]?.status === "Retrying"),
          Stream.runHead,
        )
        const before = (yield* client.snapshot).activities[0]!
        expect(before.retryJournal?.deadline).toBe(1000)
        yield* SM.migrate({ declaration: change(action), instanceId: client.id })
        const after = (yield* client.snapshot).activities[0]
        if (action === "Cancel") {
          expect(after).toBeUndefined()
          yield* TestClock.adjust(1000)
          expect(attempts).toBe(1)
          return
        }
        if (action === "Retain") {
          expect(after?.retryJournal).toEqual(before.retryJournal)
          yield* TestClock.adjust(999)
          expect(attempts).toBe(1)
          yield* TestClock.adjust(1)
        } else {
          expect(after?.attempt).toBe(1)
          expect(after?.retryJournal).toBeUndefined()
          expect(after?.ref).not.toBe(before.ref)
        }
        yield* Deferred.await(again)
        expect(attempts).toBe(2)
      }).pipe(Effect.provide(live("mc_retry_" + action.toLowerCase()))),
    20000,
  )
}
for (const action of ["Cancel", "Retain"] as const) {
  it.effect(
    "keeps the committed publication due through " + action + " without preparing it again",
    () =>
      Effect.gen(function* () {
        const publishing = yield* Deferred.make<void>()
        const finish = yield* Deferred.make<void>()
        const calls: string[] = []
        yield* writer
          .register({
            activities: { Save: () => Effect.succeed({ file: "item" }) },
            retries: { Backoff: () => ({ times: 0 }) },
          })
          .pipe(
            Effect.provide(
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
        const client = (yield* writer.client)(Statechart.id("save"))
        yield* client.start()
        yield* Deferred.await(publishing)
        const store = yield* driverStorage
        const pending = store.db.sql`SELECT * FROM ${store.db.table("publication_obligations")}`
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
      }).pipe(Effect.provide(live("mc_pub_" + action.toLowerCase()))),
    20000,
  )
}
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
for (const cancelled of [false, true])
  it.effect(
    "a tree upgrade leaves a child alone that waits for its next attempt" +
      (cancelled ? ", even if the last one was cancelled" : ""),
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(0)
        yield* candidate.register()
        yield* batch.register({ retries: { ChildBackoff: () => Schedule.spaced(1000) } })
        const client = (yield* batch.client)(Statechart.id("retry-child"))
        yield* client.start()
        const engine = yield* Engine.StatechartEngine
        yield* engine.changes(batch.name, client.id).pipe(
          Stream.filter((c) => c.snapshot.children[0]?.status === "Retrying"),
          Stream.runHead,
        )
        const prior = (yield* client.snapshot).children[0]!
        const target = { chartName: batch.name, instanceId: client.id }
        if (cancelled) {
          // Somebody migrates only the attempt that has ended. The parent still owns the next one.
          const store = yield* driverStorage
          const [row] = yield* store.db.sql<{
            child_instance: string
          }>`SELECT child_instance FROM ${store.db.table("births")}`
          const epoch = "deliberate"
          const sourceSeq = (yield* store.head(target))!.seq
          yield* SM.beginMigrationFence({ target, epoch, migrationId: epoch, sourceSeq })
          const end = Migration.make({
            from: candidate,
            to: candidate,
            migrationId: "retire",
            rejection: Schema.Never,
            migrate: () =>
              candidate.restore({ _tag: "Cancelled", configuration: [new Candidate(), new Checking()] }),
          })
          yield* SM.migrate({ declaration: end, instanceId: row!.child_instance, migrationEpoch: epoch })
          yield* SM.abort({ epoch })
          expect(
            yield* store.head({ chartName: candidate.name, instanceId: row!.child_instance }),
          ).toMatchObject({
            status: "cancelled",
          })
        }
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
        expect((yield* client.snapshot).children[0]).toMatchObject({
          status: "Retrying",
          retryJournal: prior.retryJournal,
        })
        yield* TestClock.adjust(1000)
        yield* engine.changes(batch.name, client.id).pipe(
          Stream.filter((c) => c.snapshot.children[0]?.attempt === 2),
          Stream.runHead,
        )
      }).pipe(Effect.provide(live("mc_retry_child_" + cancelled))),
    20000,
  )
it.effect(
  "a tree upgrade does not wait for the next attempt of a child to start",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0)
      yield* candidate.register()
      yield* batch.register({ retries: { ChildBackoff: () => Schedule.spaced(1000) } })
      const { db, duties } = yield* driverStorage
      const client = (yield* batch.client)(Statechart.id("retry-unstarted"))
      yield* client.start()
      const engine = yield* Engine.StatechartEngine
      const until = (status: string, attempt: number) =>
        engine.changes(batch.name, client.id).pipe(
          Stream.filter(({ snapshot: { children } }) =>
            children.some((child) => child.status === status && child.attempt === attempt),
          ),
          Stream.runHead,
        )
      yield* until("Retrying", 1)
      // The parent saves the second attempt, but no server starts the child yet.
      const claim = duties.claim.bind(duties)
      let hold = true
      duties.claim = (grant, now, limit) =>
        Effect.gen(function* () {
          const births = (yield* duties.list(grant)).filter((job) => hold && job.kind === "Birth")
          return yield* claim(grant, now, limit, births)
        })
      yield* TestClock.adjust(1000)
      yield* until("Running", 2)
      const { committed } = yield* SM.migrateTree({
        declaration: batchUpgrade,
        rootId: client.id,
        child: SM.noChildren,
      })
      expect(committed.map((r) => r.chartName)).toEqual([batch.name])
      hold = false
      const heads = db.table("heads")
      yield* Effect.andThen(
        TestClock.adjust(1000),
        db.sql`SELECT 1 FROM ${heads} WHERE chart_name=${candidate.name} AND seq>0`,
      ).pipe(Effect.repeat({ until: (rows) => rows.length > 1, times: 100 }))
    }).pipe(Effect.provide(live("mc_retry_unstarted"))),
  20000,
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
      const worker = job
        .toLayer({ activities: { Run: handler } })
        .pipe(Layer.provideMerge(live("mc_abort_live")))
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
        const duties = yield* (yield* driverStorage).duties.list(target)
        const work = duties.find((d) => d.kind === "Activity")
        expect(work?.status === "pending" || (work?.attempts ?? 0) > 1).toBe(true)
        yield* (yield* RecoveryReadiness).awaitReady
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

// The stop asks the machine first to give its claims back, and then ends the handlers.
const replaceRun = (gate: Effect.Effect<void> = Effect.void) =>
  Migration.make({
    from: job,
    to: job,
    migrationId: "replace",
    rejection: Schema.Never,
    migrate: (s) =>
      Effect.andThen(
        gate,
        job.restore({
          _tag: "Running",
          configuration: [new Job(), new After()],
          dispositions: [Migration.cancel(Option.getOrThrow(s.activity(Run)))],
        }),
      ),
  })
/** One machine whose Activity runs until something stops it. */
const running = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const store = yield* driverStorage
  const target = { chartName: job.name, instanceId: "one" }
  const keys: string[] = []
  const seen = { keys, stopped: 0, cleanUp: Effect.void as Effect.Effect<void> }
  /** The first run sends an event once this is done. */
  const tell = yield* Deferred.make<void>()
  const told = yield* Deferred.make<void>()
  yield* job.register({
    activities: {
      Run: ({ idempotencyKey, send }) =>
        Effect.gen(function* () {
          keys.push(idempotencyKey)
          yield* Deferred.await(tell)
          yield* send(Send.make({}))
          yield* Deferred.succeed(told, undefined)
          return yield* Effect.never
        }).pipe(
          Effect.ensuring(
            Effect.suspend(() => {
              seen.stopped++
              return seen.cleanUp
            }),
          ),
        ),
    },
  })
  // Real time, also where the test holds the clock.
  const until = (ready: () => boolean) =>
    Effect.repeat(
      Effect.promise(() => new Promise<void>((resume) => setTimeout(resume, 20))),
      { until: ready },
    )
  const runs = (times: number) => until(() => keys.length >= times)
  yield* engine.start(job.name, target.instanceId)
  yield* runs(1)
  const { seq } = yield* engine.snapshot(job.name, target.instanceId)
  const events = Effect.andThen(Deferred.succeed(tell, undefined), Deferred.await(told))
  return { store, target, seen, until, runs, seq, events, duties: store.duties.list(target) }
})
it.live(
  "when the database refuses to give back an Activity, the migration fails and the Activity goes on",
  () =>
    Effect.gen(function* () {
      const { store, target, seen, runs, events, duties } = yield* running
      const { db } = store
      const { sql } = db
      const before = yield* duties
      expect(before).toMatchObject([{ status: "delivering" }])
      const [refuse, on] = [sql("mc_give_back"), db.table("duties")]
      const only = sql.literal("WHEN (OLD.status='delivering' AND NEW.status='pending')")
      if (db.pg) {
        yield* sql`CREATE FUNCTION ${refuse}() RETURNS trigger AS ${sql.literal(
          "$$ BEGIN RAISE EXCEPTION 'refused'; END $$",
        )} LANGUAGE plpgsql`
        yield* sql`CREATE TRIGGER ${refuse} AFTER UPDATE ON ${on} FOR EACH ROW ${only} EXECUTE FUNCTION ${refuse}()`
      } else
        yield* sql`CREATE TRIGGER ${refuse} AFTER UPDATE ON ${on} ${only} BEGIN SELECT RAISE(ABORT,'refused'); END`
      const move = SM.migrate({ declaration: replaceRun(), instanceId: target.instanceId })
      for (let i = 0; i < 2; i++)
        expect(yield* Effect.flip(move)).toMatchObject({ _tag: "StorageError", phase: "BeforeCommit" })
      // Nothing has stopped. The machine takes the Activity's events while the database still refuses.
      expect(seen).toMatchObject({ keys: [seen.keys[0]], stopped: 0 })
      expect(yield* duties).toEqual(before)
      yield* events
      yield* db.pg ? sql`DROP TRIGGER ${refuse} ON ${on}` : sql`DROP TRIGGER ${refuse}`
      expect(yield* move).toMatchObject({ _tag: "Migrated" })
      yield* runs(2)
      expect(seen.stopped).toBe(1)
      expect(seen.keys[1]).not.toBe(seen.keys[0])
      // The machine has not restarted, because it would have a new epoch.
      expect(yield* duties).toMatchObject([
        { kind: "Activity", status: "delivering", claim_epoch: before[0]!.claim_epoch },
      ])
    }).pipe(Effect.provide(live("mc_give_back"))),
  20000,
)
it.live(
  "an abort before the stop fails the migration and leaves the Activity running",
  () =>
    Effect.gen(function* () {
      const { store, target, seen, seq, duties } = yield* running
      const before = yield* duties
      const epoch = SM.deriveEpoch({ root: target, sourceSeq: seq, migrationId: "replace" })
      const abort = SM.abort({ epoch }).pipe(
        Effect.map((closed) => expect(closed).toBe(1)),
        Effect.provideService(StatechartStorage, storageService(store)),
        Effect.orDie,
      )
      const declaration = replaceRun(abort)
      const move = SM.migrate({ declaration, instanceId: target.instanceId })
      expect(yield* Effect.flip(move)).toMatchObject({ _tag: "StaleMigrationEpoch", ...target })
      expect(seen).toMatchObject({ keys: [seen.keys[0]], stopped: 0 })
      expect(yield* duties).toEqual(before)
    }).pipe(Effect.provide(live("mc_abort_early"))),
  20000,
)
it.live(
  "a stop also gives back an Activity that has lost its handler",
  () =>
    Effect.gen(function* () {
      const { store, target, seen, runs, seq, duties } = yield* running
      const { db } = store
      const [work] = yield* duties
      const epoch = "stop"
      yield* SM.beginMigrationFence({ target, epoch, migrationId: epoch, sourceSeq: seq })
      const stop = (yield* Mailbox).quiesce(target, epoch, seq, [work!.destination])
      yield* stop
      expect(seen.stopped).toBe(1)
      expect(yield* duties).toMatchObject([{ status: "pending", claim_epoch: null }])
      // Claimed as before, but now nothing runs it.
      yield* db.sql`UPDATE ${db.table("duties")} SET status='delivering',claim_epoch=${work!.claim_epoch}`
      expect(yield* stop).toBe(work!.claim_epoch)
      expect(yield* duties).toMatchObject([{ status: "pending", claim_epoch: null }])
      expect(yield* SM.abort({ epoch })).toBe(1)
      yield* runs(2)
      expect(seen.keys[1]).toBe(seen.keys[0])
    }).pipe(Effect.provide(live("mc_no_handler"))),
  20000,
)
// Another warning can come when the test moves its clock.
const isSlowStop = (message: unknown) => String(message).startsWith("A migration still waits")
for (const [name, throws] of [
  ["logs one warning with the machine", false],
  ["goes on after its warning made the app's logger throw", true],
] as const)
  it.effect(
    "a migration that waits for cleanup " + name,
    () => {
      const prefix = "mc_long_stop_" + throws
      const clean = Deferred.makeUnsafe<void>()
      const warnings: unknown[] = []
      const logger = Logger.make(({ message, logLevel, fiber }) => {
        if (logLevel !== "Warn" || !isSlowStop(message)) return
        warnings.push([message, fiber.getRef(References.CurrentLogAnnotations)])
        if (throws) throw new Error("the log is full")
      })
      return Effect.gen(function* () {
        const { target, seen, until, runs, seq } = yield* running
        seen.cleanUp = Deferred.await(clean)
        const move = yield* Effect.forkChild(
          SM.migrate({ declaration: replaceRun(), instanceId: target.instanceId }),
        )
        yield* until(() => seen.stopped === 1)
        yield* TestClock.adjust("4 seconds")
        expect(warnings).toEqual([])
        yield* TestClock.adjust("1 second")
        yield* TestClock.adjust("1 minute")
        const migrationEpoch = SM.deriveEpoch({ root: target, sourceSeq: seq, migrationId: "replace" })
        expect(warnings).toEqual([
          [["A migration still waits for a machine to stop its work"], { ...target, migrationEpoch }],
        ])
        expect(move.pollUnsafe()).toBeUndefined()
        yield* Deferred.succeed(clean, undefined)
        expect(yield* Fiber.join(move)).toMatchObject({ _tag: "Migrated" })
        yield* runs(2)
      }).pipe(
        // A test that fails must not wait for the cleanup too.
        Effect.ensuring(Deferred.succeed(clean, undefined)),
        Effect.provide(live(prefix).pipe(Layer.provideMerge(Logger.layer([logger])))),
      )
    },
    20000,
  )
it.effect(
  "a migration logs nothing once its wait is over",
  () => {
    const clean = Deferred.makeUnsafe<void>()
    const warnings: unknown[] = []
    const logger = Logger.make(({ message, logLevel }) => {
      if (logLevel === "Warn" && isSlowStop(message)) warnings.push(message)
    })
    return Effect.gen(function* () {
      const { target, seen, until, runs } = yield* running
      seen.cleanUp = Deferred.await(clean)
      const move = yield* Effect.forkChild(
        SM.migrate({ declaration: replaceRun(), instanceId: target.instanceId }),
      )
      yield* until(() => seen.stopped === 1)
      yield* TestClock.adjust("4 seconds")
      yield* Fiber.interrupt(move)
      yield* TestClock.adjust("1 minute")
      expect(warnings).toEqual([])
      yield* Deferred.succeed(clean, undefined)
      yield* runs(2)
      expect(seen.keys[1]).toBe(seen.keys[0])
      yield* SM.migrate({ declaration: replaceRun(), instanceId: target.instanceId })
      yield* TestClock.adjust("1 minute")
      expect(warnings).toEqual([])
    }).pipe(
      Effect.ensuring(Deferred.succeed(clean, undefined)),
      Effect.provide(live("mc_stop_left").pipe(Layer.provideMerge(Logger.layer([logger])))),
    )
  },
  20000,
)

it.live(
  "commits and decodes a migration that cancels and unmaps a previously renamed family member",
  () => {
    const Work = Activity.make("RenamedDropWork", { success: Schema.Void })
    const Jobs = Work.each("Jobs")
    const LaterJobs = Work.each("LaterJobs")
    class First extends State.Atomic<First>()("RenamedDrop") {
      static rules = Rules.of<typeof First>()(this, ({ invoke }) => [invoke(Jobs, () => ["a"])])
    }
    class Second extends State.Atomic<Second>()("RenamedDrop") {
      static rules = Rules.of<typeof Second>()(this, ({ invoke }) => [invoke(LaterJobs, () => ["a"])])
    }
    class Third extends State.Atomic<Third>()("RenamedDrop") {
      static rules = Rules.of<typeof Third>()(this, ({ invoke }) => [invoke(LaterJobs, () => [])])
    }
    const v1 = Statechart.make(First)
    const v2 = Statechart.make(Second)
    const v3 = Statechart.make(Third)
    const rename = Migration.make({
      migrationId: "rename-jobs-durable",
      from: v1,
      to: v2,
      rejection: Schema.Never,
      migrate: (s) =>
        v2.restore({
          _tag: "Running",
          configuration: [new Second()],
          dispositions: [Migration.retain(Option.getOrThrow(s.activity(Jobs, "a")), LaterJobs)],
        }),
    })
    const cancelAndUnmap = Migration.make({
      migrationId: "cancel-unmap-jobs-durable",
      from: v2,
      to: v3,
      rejection: Schema.Never,
      migrate: (s) =>
        v3.restore({
          _tag: "Running",
          configuration: [new Third()],
          dispositions: [Migration.cancel(Option.getOrThrow(s.activity(LaterJobs, "a")))],
        }),
    })
    const started = Deferred.makeUnsafe<void>()
    const handlers = {
      activities: {
        RenamedDropWork: Work.of(() => Effect.andThen(Deferred.succeed(started, undefined), Effect.never)),
      },
    }
    const id = Statechart.id("drop-renamed-1")
    // Each new host can take ownership of the live Activity between the migration's
    // read and commit. Re-read once if that takeover invalidates the source.
    const takeover = {
      while: (error: { _tag: string }) => error._tag === "MigrationSourceChanged",
      times: 1,
    }
    const host = (reg: Engine.Registration, sources: readonly Engine.Registration[]) =>
      Layer.effectDiscard(Effect.flatMap(Engine.StatechartEngine, (engine) => engine.register(reg))).pipe(
        Layer.provideMerge(
          layerSingle({ clusterPrefix: "mc_drop_alias_c", migrationSources: [...sources] }),
        ),
      )
    return Effect.gen(function* () {
      const r1 = yield* v1.registration(handlers)
      const r2 = yield* v2.registration(handlers)
      const r3 = yield* v3.registration(handlers)
      yield* Effect.gen(function* () {
        const first = (yield* v1.client)(id)
        yield* first.start()
        yield* Deferred.await(started)
      }).pipe(Effect.provide(host(r1, []), { local: true }))
      yield* Effect.gen(function* () {
        const moved = yield* SM.migrate({ declaration: rename, instanceId: id }).pipe(
          Effect.retry(takeover),
        )
        expect(moved._tag).toBe("Migrated")
      }).pipe(Effect.provide(host(r2, [r1]), { local: true }))
      yield* Effect.gen(function* () {
        const dropped = yield* SM.migrate({ declaration: cancelAndUnmap, instanceId: id }).pipe(
          Effect.retry(takeover),
        )
        expect(dropped._tag).toBe("Migrated")
        const third = (yield* v3.client)(id)
        const snapshot = yield* third.snapshot
        expect(snapshot.activities).toEqual([])
      }).pipe(Effect.provide(host(r3, [r2]), { local: true }))
    }).pipe(Effect.provide(database({ prefix: "mc_drop_alias" })))
  },
  20000,
)
