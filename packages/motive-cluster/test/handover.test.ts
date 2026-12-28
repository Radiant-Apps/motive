import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Logger, Option, References } from "effect"
import { Engine } from "@radiantops/motive/driver"
import {
  StatechartMigration,
  StatechartStorage,
  type Storage,
  driverStorage,
  service as storageService,
} from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import {
  closes,
  Declined,
  handover,
  herald,
  hung,
  install,
  job,
  open,
  picky,
  Record,
  retire,
  type Charts,
} from "../../motive/test/handover.js"
import { layerSingle } from "../src/index.js"

const host = (charts: Charts, prefix: string, recoveryIntervalMillis?: number) =>
  charts.pipe(
    Layer.provideMerge(
      layerSingle({
        clusterPrefix: prefix + "_c",
        ...(recoveryIntervalMillis !== undefined && { recoveryIntervalMillis }),
      }),
    ),
  )
let count = 0
handover(
  (_, charts) => {
    const prefix = "handover_" + ++count
    return host(charts, prefix).pipe(Layer.provideMerge(database({ prefix })))
  },
  { retries: true, migrate: StatechartMigration.migrate(retire) },
)

const leave = { _tag: "Leave" }
const taken = ["acquire 1", "enter 1"]
/** The first machine is cancelled while the second waits for its key. */
const cancel = (record: Record) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* open
    yield* engine.start(job.name, "first")
    yield* record.until("enter 1")
    yield* engine.start(job.name, "second")
    yield* engine.send(job.name, "first", leave)
  })

it.live(
  "hands over the key after the runner stops during cleanup",
  () => {
    const record = new Record()
    return Effect.gen(function* () {
      yield* Effect.gen(function* () {
        yield* cancel(record)
        yield* record.settle
        expect(record.log).toEqual(taken)
        // The runner stops first. Its handler ends without a releaseGrant.
        record.stopping = true
        yield* Effect.forkDetach(Effect.delay(record.clean("1"), 100))
      }).pipe(
        Effect.onError(() => record.close),
        Effect.provide(host(install(record), "handover_stop"), { local: true }),
      )
      record.stopping = false
      expect(record.log).toEqual([...taken, "leave 1"])
      yield* record
        .until("enter 2")
        .pipe(
          Effect.ensuring(record.close),
          Effect.provide(host(install(record), "handover_stop"), { local: true }),
        )
      expect(record.log.slice(0, 6)).toEqual([...taken, "leave 1", "free 1", "acquire 2", "enter 2"])
    }).pipe(Effect.provide(database({ prefix: "handover_stop" })))
  },
  20000,
)

type Claim = ReturnType<Storage["duties"]["claim"]>
type Owner = Parameters<Storage["duties"]["claim"]>[0]
/** The same storage, with a say in how a runner claims its work. */
function claiming(store: Storage, change: (claim: Claim, owner: Owner) => Claim) {
  const duties: Storage["duties"] = Object.create(store.duties)
  duties.claim = (...args) => Effect.suspend(() => change(store.duties.claim(...args), args[0]))
  const view: Storage = Object.create(store, { duties: { value: duties } })
  return view
}
it.live(
  "hands over the key after another runner takes over from a handler that never stops",
  () => {
    const record = new Record()
    return Effect.gen(function* () {
      const store = yield* driverStorage
      // The first runner gets no more work, as if it had lost its shard.
      let cut = false
      const old = claiming(store, (claim) => (cut ? Effect.succeed([]) : claim))
      // The second runner is another process, with a storage object of its own.
      const db = Object.create(store.db, { cluster: { value: undefined, writable: true } })
      const own: Storage = Object.create(store, { db: { value: db } })
      yield* Effect.gen(function* () {
        yield* cancel(record)
        yield* record.settle
        expect(record.log).toEqual(taken)
        cut = true
        // Its Cluster has another prefix, so that it takes over at once.
        yield* store.db.sql`DELETE FROM ${store.db.table("cluster")}`
        yield* Effect.gen(function* () {
          yield* record.until("enter 2")
          // The first runner still waits to start the second machine's handler.
          // It looks again within a second, and must leave that to the new owner.
          yield* Effect.sleep(1500)
          // Only the resource itself can refuse the first handler now.
          expect(record.log).toEqual([...taken, "free 1", "acquire 2", "enter 2"])
        }).pipe(
          Effect.ensuring(record.close),
          Effect.provide(host(install(record), "handover_new"), { local: true }),
          Effect.provideService(StatechartStorage, storageService(own)),
        )
      }).pipe(
        Effect.ensuring(record.close),
        Effect.provide(host(install(record), "handover_old"), { local: true }),
        Effect.provideService(StatechartStorage, storageService(old)),
      )
    }).pipe(Effect.provide(database({ prefix: "handover_cut" })))
  },
  20000,
)

it.live(
  "stops a cancelled handler when the reply to its commit is lost",
  () => {
    const record = new Record()
    return Effect.gen(function* () {
      const { sql } = (yield* driverStorage).db
      const { afterCommit } = sql
      yield* Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* open
        yield* engine.start(job.name, "first")
        yield* record.until("enter 1")
        yield* engine.start(job.name, "second")
        yield* record.clean("1")
        // The commit is saved. Whatever should follow it is lost with the reply.
        Object.assign(sql, { afterCommit: () => Effect.void })
        yield* Effect.exit(engine.send(job.name, "first", leave))
        Object.assign(sql, { afterCommit })
        yield* record.until("enter 2")
        expect(record.log).toEqual([...taken, "leave 1", "free 1", "acquire 2", "enter 2"])
      }).pipe(
        Effect.ensuring(record.close),
        Effect.provide(host(install(record), "handover_lost", 50), { local: true }),
      )
    }).pipe(Effect.provide(database({ prefix: "handover_lost" })))
  },
  20000,
)

/** A runner that picks up a releaseGrant only together with the machine's next
 * handler, and starts that handler first. Storage promises no order. */
const reversed = (store: Storage) => {
  const target = { chartName: picky.name, instanceId: "picky" }
  const kinds = Effect.map(store.duties.list(target), (duties) => duties.map((duty) => duty.kind))
  return claiming(store, (claim, owner) =>
    Effect.gen(function* () {
      if (owner.chartName === picky.name) {
        const due = yield* kinds
        if (due.includes("Release") && !due.includes("Activity")) return []
      }
      return Array.from(yield* claim).sort((a, b) => a.kind.localeCompare(b.kind))
    }),
  )
}
for (const { title, seats, body } of [
  {
    title: "a refused handler reports its refusal before its releaseGrant",
    seats: 3,
    body: (record: Record, engine: Engine.Driver) =>
      Effect.gen(function* () {
        yield* record.finish("1")
        while (Option.isNone((yield* engine.snapshot(picky.name, "picky")).at(Declined)))
          yield* Effect.sleep(5)
        yield* engine.start(job.name, "next")
        yield* record.until("enter 2")
      }),
  },
  {
    title: "a late releaseGrant does not wait for the next attempt",
    seats: 1,
    body: (record: Record) =>
      Effect.gen(function* () {
        record.delays = 1
        yield* record.finish("1")
        yield* record.when("a second attempt", () => record.count("enter") === 2)
      }),
  },
])
  it.live(
    title,
    () => {
      const record = new Record()
      return Effect.gen(function* () {
        const store = yield* driverStorage
        yield* Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* open
          yield* engine.start(job.name, "first")
          yield* record.until("enter 1")
          yield* engine.start(picky.name, "picky", { _tag: "Input", input: seats })
          yield* body(record, engine).pipe(Effect.timeout("5 seconds"))
        }).pipe(
          Effect.ensuring(record.close),
          Effect.provide(host(install(record), "handover_late_" + seats, 50), { local: true }),
          Effect.provideService(StatechartStorage, storageService(reversed(store))),
        )
      }).pipe(Effect.provide(database({ prefix: "handover_late_" + seats })))
    },
    20000,
  )

it.live(
  "hands over the key after the runner stops with a retry pending during cleanup",
  () => {
    const record = new Record()
    return Effect.gen(function* () {
      const { db, duties } = yield* driverStorage
      const { sql } = db
      const first = duties.list({ chartName: job.name, instanceId: "first" })
      const wakes = sql`SELECT COUNT(*) AS stored FROM ${sql("handover_parked_c_messages")}
        WHERE entity_id='first' AND tag='Perform'`
      yield* Effect.gen(function* () {
        yield* cancel(record)
        while (!(yield* first).some((duty) => duty.kind === "Release" && duty.status === "delivering"))
          yield* Effect.sleep(5)
        // A notification fails while its handler cleans up.
        record.failures = 1
        yield* (yield* Engine.StatechartEngine).send(job.name, "first", { _tag: "Tell" })
        yield* record.when("delivery failure", () => record.failures < 1)
        record.stopping = true
        yield* Effect.forkDetach(Effect.delay(record.clean("1"), 100))
      }).pipe(
        Effect.onError(() => record.close),
        Effect.provide(host(install(record), "handover_parked"), { local: true }),
      )
      record.stopping = false
      expect(record.log).toEqual([...taken, "leave 1"])
      yield* Effect.gen(function* () {
        yield* record.until("enter 2")
        expect(record.log).toEqual([...taken, "leave 1", "free 1", "acquire 2", "enter 2"])
        yield* record.when("notification recovered", () => record.told === 1)
        expect(yield* (yield* Engine.StatechartOps).listParked(job.name)).toEqual([])
        yield* record.settle
        const stored = yield* wakes
        yield* record.settle
        expect(yield* wakes).toEqual(stored)
      }).pipe(
        Effect.ensuring(record.close),
        Effect.provide(host(install(record), "handover_parked", 50), { local: true }),
      )
    }).pipe(Effect.provide(database({ prefix: "handover_parked" })))
  },
  20000,
)

it.live(
  "a failed notification cannot prevent an Activity redrive or the subsequent releaseGrant",
  () => {
    const record = new Record()
    return Effect.gen(function* () {
      const store = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const failed = Effect.map(store.duties.list({ chartName: job.name, instanceId: "first" }), (duties) =>
        duties.filter((duty) => duty.status === "failed"),
      )
      const late = yield* Deferred.make<void>()
      Object.assign(record, { tell: Effect.andThen(Deferred.await(late), record.tell) })
      yield* open
      yield* engine.start(job.name, "first")
      yield* record.until("enter 1")
      // The next handler parks the machine. Then its notification fails too.
      record.failures = 2
      yield* engine.send(job.name, "first", { _tag: "Tell" })
      yield* engine.send(job.name, "first", { _tag: "Again" })
      yield* record.clean("1")
      while (!(yield* failed).length) yield* Effect.sleep(5)
      yield* Deferred.succeed(late, undefined)
      yield* record.when("notification failure", () => record.failures <= 0)
      expect(yield* failed).toHaveLength(1)
      const [incident] = yield* ops.listParked(job.name)
      const retry = {
        target: { chartName: job.name, instanceId: "first" },
        expectedIncidentId: incident!.incidentId,
      }
      yield* record.finish("2")
      const dutyId = (yield* failed).find((duty) => duty.kind === "Activity")!.id
      yield* ops.redriveParked({ ...retry, dutyId, requestId: "handler" })
      while ((yield* ops.disposition(retry.target, "handler"))?.outcome !== "ReplayCommitted")
        yield* Effect.sleep(5)
      yield* engine.start(job.name, "second")
      yield* record.when("notification recovered", () => record.told === 1)
      yield* record.until("free 2", "enter 3")
    }).pipe(
      Effect.ensuring(record.close),
      Effect.provide(
        host(install(record), "handover_held").pipe(
          Layer.provideMerge(database({ prefix: "handover_held" })),
        ),
      ),
    )
  },
  20000,
)

it.live(
  "names the machine that still holds a key",
  () => {
    const record = new Record()
    const warnings: unknown[] = []
    const logger = Logger.make(({ fiber, message }) => {
      if (String(message).startsWith("Still waiting"))
        warnings.push(fiber.getRef(References.CurrentLogAnnotations))
    })
    return Effect.gen(function* () {
      const store = yield* driverStorage
      yield* cancel(record)
      // The warning comes after five seconds. A test clock would also run out
      // the engine's own time limits before a slow database could answer.
      while (!warnings.length) yield* Effect.sleep(50)
      expect(warnings[0]).toMatchObject({
        chartName: job.name,
        instanceId: "second",
        holders: [{ chartName: job.name, instanceId: "first" }],
      })
      const owed = yield* store.inspect.outboxPending({ chartName: job.name, instanceId: "first" })
      expect(owed.map((duty) => duty.kind)).toEqual(["Release"])
      expect(record.log).toEqual(taken)
    }).pipe(
      Effect.ensuring(record.close),
      Effect.provide(
        host(install(record), "handover_log").pipe(
          Layer.provideMerge(database({ prefix: "handover_log" })),
          Layer.provideMerge(Logger.layer([logger])),
        ),
      ),
    )
  },
  30000,
)

it.live(
  "restarts a machine while a notification that hangs is due again",
  () => {
    const record = new Record()
    return Effect.gen(function* () {
      const store = yield* driverStorage
      let broken = false
      const view = claiming(store, (claim) => {
        if (!broken) return claim
        broken = false
        return Effect.die(new Error("Lost the database"))
      })
      yield* closes(
        host(install(record), "handover_restart").pipe(
          Layer.provide(Layer.succeed(StatechartStorage, storageService(view))),
        ),
        Effect.gen(function* () {
          yield* hung(record)
          // A failed claim closes this machine alone, as moving its shard would.
          broken = true
          const engine = yield* Engine.StatechartEngine
          yield* engine.send(herald.name, "herald", { _tag: "Again" })
          yield* record.when("hang after a restart", () => record.count("hang") > 1)
        }),
      )
    }).pipe(Effect.provide(database({ prefix: "handover_restart" })))
  },
  20000,
)
