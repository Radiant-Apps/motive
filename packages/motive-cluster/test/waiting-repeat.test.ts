import { expect, it } from "@effect/vitest"
import { Clock, Deferred, Effect, Exit, Fiber, Layer, Option, Schedule, Schema, Scope } from "effect"
import { ClusterSchema, Entity, Sharding } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { Purge, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Put = Schema.TaggedStruct("Put", { text: Schema.String })
class Book extends State.Atomic<Book>()("Book", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Book>()(this, ({ on }) => [
    on(Put).update(Book, ({ state, event }) => ({ log: state.log + event.text })),
  ])
}
const book = Statechart.make(Book, { accepts: [Put] })
/** What another server stores when it sends an event. This server refuses a send
 * of its own once the registration has closed. */
const Apply = Rpc.make("Apply", {
  payload: { id: Schema.String, body: Schema.String },
  success: Schema.String,
  error: Engine.Fault,
})
  .annotate(ClusterSchema.Persisted, true)
  .annotate(ClusterSchema.WithTransaction, true)
const peer = Entity.make("Statechart/" + book.name, [Apply])
const owner = { chartName: book.name, instanceId: "one" }

for (const [title, sent, held, log] of [
  [
    "an exact repeat is answered by its receipt, which can go before the chart is registered again",
    {},
    0,
    "a!",
  ],
  ["another event with the same key is refused immediately", { text: "b" }, 0, "a!"],
  ["a repeat whose receipt has expired is refused immediately", { late: true }, 0, "a!"],
  ["an event with a new key waits for the chart, and is applied then", { key: "new" }, 1, "aa!"],
] as const) {
  const {
    text = "a",
    key = "first",
    late = false,
  } = sent as {
    readonly text?: string
    readonly key?: string
    readonly late?: boolean
  }
  const prefix = "waiting_repeat_" + [text, key, late].join("_")
  it.live(
    `while no registration is open, ${title}`,
    () =>
      Effect.gen(function* () {
        const store = yield* driverStorage
        const { db } = store
        const engine = yield* Engine.StatechartEngine
        const scope = yield* Scope.make()
        yield* Scope.provide(book.register(), scope)
        yield* engine.start(book.name, "one")
        yield* engine.send(book.name, "one", Put.make({ text: "a" }), { messageId: "first" })
        const expire = db.sql`UPDATE ${db.table("receipts")} SET expires_at=1`
        if (late) yield* expire
        yield* Scope.close(scope, Exit.void)
        const client = yield* (yield* Sharding.Sharding).makeClient(peer)
        const body = JSON.stringify({ kind: "Send", raw: Put.make({ text }), key, discard: true })
        yield* client("one").Apply({ id: "repeat", body }, { discard: true })
        yield* db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")}
          WHERE tag='Apply' AND last_reply_id IS NULL`.pipe(
          Effect.repeat({ until: (rows) => !rows.length, schedule: Schedule.spaced("20 millis") }),
          Effect.timeout("8 seconds"),
        )
        expect((yield* store.duties.list(owner)).filter(({ kind }) => kind === "Send")).toHaveLength(held)
        // The lookup leaves the row as it was, also if it has expired.
        const kept = yield* db.sql`SELECT content_digest FROM ${db.table("receipts")}
          WHERE content_digest IS NOT NULL AND position_seq IS NOT NULL`
        expect(kept).toHaveLength(1)
        if (!held) {
          yield* expire
          const beforeMs = yield* Clock.currentTimeMillis
          expect(yield* Purge.purgeExpiredReceiptTombstones(db, { beforeMs })).toBe(1)
        }
        yield* book.register()
        yield* engine.send(book.name, "one", Put.make({ text: "!" }))
        const frame = yield* engine.snapshot(book.name, "one")
        expect(Option.getOrThrow(frame.at(Book)).log).toBe(log)
      }).pipe(
        Effect.provide(
          layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 200 }).pipe(
            Layer.provideMerge(database({ prefix, receiptTtlMs: 3_600_000 })),
          ),
        ),
      ),
    20000,
  )
}

for (const discard of [false, true])
  it.live(
    `a repeat ${discard ? "that nobody waits for " : ""}finds its receipt although another send has begun a setup that hangs`,
    () => {
      const prefix = "waiting_begun_" + discard
      return Effect.gen(function* () {
        const { db, duties } = yield* driverStorage
        const engine = yield* Engine.StatechartEngine
        const send = (text: string) =>
          engine
            .send(book.name, "one", Put.make({ text }), { messageId: text })
            .pipe(Effect.timeout("10 seconds"))
        yield* book.register()
        yield* send("a")
        const begun = yield* Deferred.make<void>()
        const gate = yield* Deferred.make<void>()
        const setup = Deferred.succeed(begun, undefined).pipe(
          Effect.andThen(Deferred.await(gate)),
          Effect.as({}),
        )
        // The types take no setup for a chart that has no handlers.
        yield* book.register(setup as unknown as undefined)
        const other = yield* Effect.forkScoped(send("b"))
        yield* Deferred.await(begun).pipe(Effect.timeout("10 seconds"))
        if (discard)
          yield* engine.send(book.name, "one", Put.make({ text: "a" }), { messageId: "a", discard })
        else expect(yield* send("a")).toMatchObject({ key: "a", position: { seq: 2 } })
        yield* db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")}
          WHERE tag='Apply' AND last_reply_id IS NULL`.pipe(
          Effect.repeat({ until: (rows) => !rows.length, schedule: Schedule.spaced("10 millis") }),
          Effect.timeout("10 seconds"),
        )
        expect(yield* duties.list(owner)).toEqual([])
        expect(other.pollUnsafe()).toBeUndefined()
        // The hour is over, and an operator removes the receipt.
        yield* db.sql`UPDATE ${db.table("receipts")} SET expires_at=1`
        const beforeMs = yield* Clock.currentTimeMillis
        expect(yield* Purge.purgeExpiredReceiptTombstones(db, { beforeMs })).toBe(1)
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(other)
        const frame = yield* engine.snapshot(book.name, "one")
        expect(Option.getOrThrow(frame.at(Book)).log).toBe("ab")
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 200 }).pipe(
            Layer.provideMerge(database({ prefix, receiptTtlMs: 3_600_000 })),
          ),
        ),
      )
    },
    20000,
  )
