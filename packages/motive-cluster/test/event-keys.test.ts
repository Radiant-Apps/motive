import { inspect } from "node:util"
import { expect, it } from "@effect/vitest"
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  PrimaryKey,
  References,
  Schedule,
  Schema,
  SchemaGetter,
  Scope,
} from "effect"
import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { Purge, StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { eventKeys, invoice, Mark, pay, type Invoice } from "../../motive/test/event-keys.js"
import { one, two, version } from "../../motive/test/message-release.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { deliver } from "./other-release.js"

const services = (name: string, receiptTtlMs?: number) => {
  const prefix = "event_" + name
  return layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
    Layer.provideMerge(database({ prefix, ...(receiptTtlMs !== undefined && { receiptTtlMs }) })),
  )
}
eventKeys((name, charts, receiptTtlMs) => Layer.provideMerge(charts, services(name, receiptTtlMs)))

const who = { chartName: invoice.name, instanceId: "one" }
const waiting = Effect.gen(function* () {
  const rows = yield* (yield* driverStorage).duties.list(who)
  return rows.map((row) => JSON.parse(row.payload_json))
})
const lineOf = (length: number) =>
  waiting.pipe(
    Effect.repeat({ until: (rows) => rows.length === length, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("10 seconds"),
  )
const paid = Effect.gen(function* () {
  const { states } = yield* (yield* Engine.StatechartEngine).snapshot(invoice.name, "one")
  return (states[0] as Invoice).paid
})

it.live("a request to the mailbox counts by the key that it gives", () =>
  Effect.gen(function* () {
    const mailbox = yield* Mailbox
    yield* invoice.register()
    const request = (raw: object, options: { readonly key?: string; readonly discard?: true } = {}) =>
      Effect.map(mailbox.request(who, { kind: "Send", raw, ...options }), (result) => result.answer)
    // An older server sends such an event without its key.
    for (const seq of [2, 3]) expect(yield* request(pay)).toMatchObject({ type: "Step", meta: { seq } })
    expect(yield* request(pay, { key: "a" })).toMatchObject({ type: "Step", meta: { seq: 4 } })
    expect(yield* request(pay, { key: "a" })).toMatchObject({ type: "Receipt", receipt: { key: "a" } })
    expect(yield* request({ ...pay, cents: 6 }, { key: "a" })).toEqual({ type: "Conflict" })
    expect(yield* Effect.flip(request({ ...pay, id: "b" }, { key: "other" }))).toMatchObject({
      _tag: "MalformedEvent",
      field: PrimaryKey.symbol,
    })
    // Nobody waits for this one. Another release made its key and has compared
    // it, so the event still counts.
    yield* deliver(who, { ...pay, id: "b" }, { key: "other" })
    // This key is too long to save, so the sender hears of it.
    const long = request({ _tag: "Mark" }, { key: "x".repeat(1500), discard: true })
    expect(yield* Effect.flip(long)).toMatchObject({ _tag: "KeyTooLong" })
    const engine = yield* Engine.StatechartEngine
    yield* engine.send(invoice.name, "one", { _tag: "Mark" })
    expect(yield* engine.send(invoice.name, "one", { ...pay, id: "b" })).toMatchObject({
      key: "b",
      position: { seq: 5 },
    })
    const { states } = yield* engine.snapshot(invoice.name, "one")
    expect(states[0]).toMatchObject({ paid: 20, marks: 1 })
  }).pipe(Effect.provide(services("mailbox"))),
)

it.live("events that wait keep the key that they were accepted with", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* invoice.register()
    yield* engine.start(invoice.name, "one")
    yield* StatechartMigration.beginMigrationFence({
      target: who,
      epoch: "fence",
      migrationId: "upgrade",
      sourceSeq: 1,
    })
    // An older server sends such an event without its key, so each of these counts.
    for (const cents of [5, 5, 6]) yield* deliver(who, { ...pay, cents })
    const later = { ...pay, id: "b", cents: 7 }
    yield* engine.send(invoice.name, "one", later, { discard: true })
    yield* engine.send(invoice.name, "one", later, { discard: true })
    expect((yield* lineOf(5)).map(({ key }) => key)).toEqual([undefined, undefined, undefined, "b", "b"])
    yield* StatechartMigration.abort({ epoch: "fence" })
    yield* lineOf(0)
    expect(yield* paid).toBe(23)
  }).pipe(Effect.provide(services("waiting"))),
)

it.live("an awaited send puts the key into its request, so that an older server uses it too", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const engine = yield* Engine.StatechartEngine
    yield* invoice.register()
    yield* engine.send(invoice.name, "one", pay)
    const rows = yield* db.sql<{ payload: unknown }>`SELECT payload FROM ${db.sql(
      "event_request_c_messages",
    )} WHERE tag='Apply'`
    expect(rows.map(({ payload }) => JSON.stringify(payload))).toEqual([
      expect.stringMatching(/key[\\"]+:[\\"]+a[\\"]/),
    ])
  }).pipe(Effect.provide(services("request"))),
)

it.live("a field that is undefined changes neither the key nor the content", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* invoice.register()
    const send = (event: object, options?: Engine.SendOptions) =>
      engine.send(invoice.name, "one", { ...event, note: undefined }, options)
    expect(yield* send(pay)).toMatchObject({ position: { seq: 2 } })
    yield* engine.send(invoice.name, "one", { ...pay, note: undefined }, { discard: true })
    expect(yield* engine.send(invoice.name, "one", pay)).toMatchObject({ key: "a", position: { seq: 2 } })
    for (const options of [{ messageId: "a" }, {}])
      expect(yield* Effect.flip(send({ ...pay, cents: 6 }, options))).toMatchObject({
        _tag: "Conflict",
        address: "Pay",
        key: "a",
      })
  }).pipe(Effect.provide(services("undefined"))),
)

// Another release of the same chart that takes "A" and "a" for one payment.
class LowerPay extends Schema.TaggedClass<LowerPay, { readonly brand: unique symbol }>()("Pay", {
  id: Schema.String,
  cents: Schema.Int,
  note: Schema.optionalKey(Schema.String),
}) {
  [PrimaryKey.symbol]() {
    return this.id.toLowerCase()
  }
}
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
class LowerInvoice extends State.Atomic<LowerInvoice>()("Invoice", { paid: zero, marks: zero }) {
  static rules = Rules.of<typeof LowerInvoice>()(this, ({ on }) => [
    on(LowerPay).update(LowerInvoice, ({ state, event }) => ({ paid: state.paid + event.cents })),
    on(Mark).update(LowerInvoice, ({ state }) => ({ marks: state.marks + 1 })),
  ])
}
const lower = Statechart.make(LowerInvoice, { accepts: [LowerPay, Mark] })
/** Each release runs alone, after the one before it has stopped. */
const releases = (name: string, receiptTtlMs?: number) => {
  const prefix = "event_" + name
  const runner = layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 })
  const run = <E, E2, R, R2>(
    register: Effect.Effect<unknown, E, R>,
    body: Effect.Effect<unknown, E2, R2>,
  ) => Effect.andThen(register, body).pipe(Effect.provide(runner, { local: true }))
  return { run, database: database({ prefix, ...(receiptTtlMs !== undefined && { receiptTtlMs }) }) }
}

it.live("a conflict on the submitted key cannot turn into a payment on a different release", () => {
  const { run, database } = releases("release")
  const upper = { ...pay, id: "A", cents: 6 }
  const send = (event: object, options?: Engine.SendOptions) =>
    Effect.flatMap(Engine.StatechartEngine, (engine) => engine.send(invoice.name, "one", event, options))
  return Effect.gen(function* () {
    yield* run(invoice.register(undefined, version(two)), send(pay))
    yield* run(
      lower.register(undefined, version(one)),
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        // The same content is a repeat in every release.
        expect(yield* send(pay)).toMatchObject({ position: { seq: 2 } })
        // A client gives the key as `messageId`.
        for (const options of [{}, { messageId: "a" }]) {
          expect(yield* Effect.flip(send(upper, options))).toMatchObject({ _tag: "Conflict", key: "a" })
          yield* engine.send(invoice.name, "one", upper, { ...options, discard: true })
        }
        // The same content is a repeat here too, so it does not wait.
        yield* engine.send(invoice.name, "one", pay, { discard: true })
        yield* engine.send(invoice.name, "one", { _tag: "Mark" }, { discard: true })
        expect((yield* lineOf(1)).map(({ raw }) => raw._tag)).toEqual(["Mark"])
      }),
    )
    yield* run(
      invoice.register(undefined, version(two)),
      Effect.gen(function* () {
        yield* lineOf(0)
        expect(yield* paid).toBe(5)
        // A new submission with a distinct key can still run.
        expect(yield* send(upper)).toMatchObject({ position: { seq: 4 } })
        expect(yield* send(upper)).toMatchObject({ key: "A", position: { seq: 4 } })
      }),
    )
  }).pipe(Effect.provide(database))
})

it.live("a release that cannot read the machine does not clear its expired receipts", () => {
  const { run, database } = releases("expiry", 100)
  return Effect.gen(function* () {
    const { db } = yield* driverStorage
    const engine = Engine.StatechartEngine
    yield* run(
      invoice.register(undefined, version(two)),
      Effect.flatMap(engine, (e) => e.send(invoice.name, "one", pay)),
    )
    const [receipt] = yield* db.sql<{
      expires_at: number | string
    }>`SELECT expires_at FROM ${db.table("receipts")}`
    const expiresAt = Number(receipt!.expires_at)
    yield* Effect.sleep(Math.max(0, expiresAt - Date.now()) + 5)
    // For this release, the new payment "A" has the key of the first one.
    yield* run(
      lower.register(undefined, version(one)),
      Effect.gen(function* () {
        const upper = { ...pay, id: "A", cents: 6 }
        const runner = yield* engine
        yield* runner.send(invoice.name, "one", upper, { discard: true })
        yield* runner.send(invoice.name, "one", { _tag: "Mark" }, { discard: true })
        expect((yield* lineOf(1))[0].raw._tag).toBe("Mark")
      }),
    )
    // An operator removes what expired earlier. The receipt of "a" has to stay.
    expect(yield* Purge.purgeExpiredReceiptTombstones(db, { beforeMs: expiresAt - 1 })).toBe(0)
    yield* run(
      invoice.register(undefined, version(two)),
      Effect.gen(function* () {
        yield* lineOf(0)
        const again = (yield* engine).send(invoice.name, "one", pay)
        expect(yield* Effect.flip(again)).toMatchObject({ _tag: "ReceiptExpired", key: "a" })
        expect(yield* paid).toBe(5)
      }),
    )
  }).pipe(Effect.provide(database))
})

it.live("a repeat counts once, also if its receipt expires while the machine is on another release", () => {
  const { run, database } = releases("late", 3_600_000)
  const engine = Engine.StatechartEngine
  return Effect.gen(function* () {
    const { db } = yield* driverStorage
    yield* run(
      invoice.register(undefined, version(two)),
      Effect.flatMap(engine, (e) => e.send(invoice.name, "one", pay)),
    )
    // This release makes the same key, but cannot read the machine.
    yield* run(
      lower.register(undefined, version(one)),
      Effect.gen(function* () {
        yield* (yield* engine).send(invoice.name, "one", pay, { discard: true })
        yield* db.sql`SELECT 1 FROM ${db.sql("event_late_c_messages")} WHERE processed=false AND tag='Apply'`.pipe(
          Effect.repeat({ until: (rows) => !rows.length, schedule: Schedule.spaced("10 millis") }),
          Effect.timeout("10 seconds"),
        )
      }),
    )
    // The hour is over, and an operator removes the receipt.
    yield* db.sql`UPDATE ${db.table("receipts")} SET expires_at=1`
    expect(yield* Purge.purgeExpiredReceiptTombstones(db, { beforeMs: Date.now() })).toBe(1)
    yield* run(
      invoice.register(undefined, version(two)),
      Effect.gen(function* () {
        yield* lineOf(0)
        expect(yield* paid).toBe(5)
      }),
    )
  }).pipe(Effect.provide(database))
})

it.live("a release can settle a repeat, conflict or expired submission before the machine can run", () => {
  const { run, database } = releases("three", 3_600_000)
  const late = { ...pay, id: "b" }
  return Effect.gen(function* () {
    const { db } = yield* driverStorage
    const kept = db.sql<{ receipt_key: string }>`SELECT receipt_key FROM ${db.table("receipts")}
      WHERE content_digest IS NOT NULL AND position_seq IS NOT NULL ORDER BY receipt_key`
    yield* run(
      invoice.register(undefined, version(two)),
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.send(invoice.name, "one", pay)
        yield* engine.send(invoice.name, "one", late)
        yield* db.sql`UPDATE ${db.table("receipts")} SET expires_at=1 WHERE receipt_key=${JSON.stringify("b")}`
      }),
    )
    yield* run(
      lower.register(undefined, version(one)),
      Effect.gen(function* () {
        yield* deliver(who, pay, { key: "a" })
        yield* deliver(who, { ...pay, cents: 6 }, { key: "a" })
        yield* deliver(who, late, { key: "b" })
        yield* deliver(who, { _tag: "Mark" })
        expect((yield* lineOf(1)).map(({ raw }) => raw)).toMatchObject([{ _tag: "Mark" }])
        // The look at an expired receipt leaves its row as it is.
        expect(yield* kept).toHaveLength(2)
      }),
    )
    yield* run(
      invoice.register(undefined, version(two)),
      Effect.gen(function* () {
        yield* lineOf(0)
        expect(yield* paid).toBe(10)
        expect(yield* kept).toHaveLength(2)
      }),
    )
  }).pipe(Effect.provide(database))
})

for (const [i, release] of (["the same release", "another release"] as const).entries())
  for (const [j, [reason, setup]] of (
    [
      ["its setup runs", Effect.never],
      ["its setup fails", Effect.die(new Error("setup"))],
      ["its registration has closed", undefined],
    ] as const
  ).entries())
    it.live(`a repeat counts once, also if its receipt expires while ${reason} on ${release}`, () => {
      const prefix = "wait_" + i + j
      const { run, database } = releases(prefix, 3_600_000)
      // The types take no setup for a chart that has no handlers. The engine runs one
      // all the same.
      const none = setup as undefined
      const register =
        release === "the same release"
          ? invoice.register(none, version(two))
          : lower.register(none, version(one))
      return Effect.gen(function* () {
        const { db } = yield* driverStorage
        yield* run(
          invoice.register(undefined, version(two)),
          Effect.flatMap(Engine.StatechartEngine, (engine) => engine.send(invoice.name, "one", pay)),
        )
        yield* run(
          setup
            ? register
            : Effect.acquireUseRelease(
                Scope.make(),
                (scope) => Scope.provide(register, scope),
                (scope) => Scope.close(scope, Exit.void),
              ),
          Effect.gen(function* () {
            // The same payment, and one that nobody has made yet.
            yield* deliver(who, pay, { key: "a" })
            yield* deliver(who, { ...pay, id: "b" }, { key: "b" })
            yield* db.sql`SELECT 1 FROM ${db.sql("event_" + prefix + "_c_messages")}
              WHERE processed=false AND tag='Apply'`.pipe(
              Effect.repeat({ until: (rows) => !rows.length, schedule: Schedule.spaced("10 millis") }),
              Effect.timeout("10 seconds"),
            )
            expect((yield* waiting).at(-1)).toMatchObject({ key: "b" })
          }),
        )
        // The hour is over, and an operator removes the receipt.
        yield* db.sql`UPDATE ${db.table("receipts")} SET expires_at=1`
        expect(yield* Purge.purgeExpiredReceiptTombstones(db, { beforeMs: Date.now() })).toBe(1)
        yield* run(
          invoice.register(undefined, version(two)),
          Effect.gen(function* () {
            yield* lineOf(0)
            expect(yield* paid).toBe(10)
          }),
        )
      }).pipe(Effect.provide(database))
    })

for (const [name, refused] of [
  ["runs", undefined],
  ["fails", "InvalidRegistrable"],
] as const)
  it.live(
    `a caller that repeats a send while the setup ${name} gets its receipt, and it counts once`,
    () => {
      const { run, database } = releases("call_" + name, 3_600_000)
      return Effect.gen(function* () {
        const { db } = yield* driverStorage
        const send = (event: object) =>
          Effect.flatMap(Engine.StatechartEngine, (engine) => engine.send(invoice.name, "one", event))
        yield* run(invoice.register(undefined, version(two)), send(pay))
        const gate = yield* Deferred.make<void>()
        let broken = refused !== undefined
        const setup = Effect.suspend(() =>
          broken ? Effect.die(new Error("setup")) : Effect.as(Deferred.await(gate), {}),
        )
        yield* run(
          // The types take no setup for a chart that has no handlers.
          invoice.register(setup as unknown as undefined, version(two)),
          Effect.gen(function* () {
            const again = yield* Effect.forkScoped(send(pay))
            yield* Effect.sleep("1 second")
            const conflict = yield* Effect.flip(send({ ...pay, cents: 6 })).pipe(
              Effect.timeout("3 seconds"),
            )
            expect(conflict).toMatchObject({ _tag: "Conflict", key: "a" })
            // The hour is over, and an operator removes the receipt.
            yield* db.sql`UPDATE ${db.table("receipts")} SET expires_at=1`
            const expired = yield* Effect.flip(send(pay)).pipe(Effect.timeout("3 seconds"))
            expect(expired).toMatchObject({ _tag: "ReceiptExpired", key: "a" })
            expect(yield* Purge.purgeExpiredReceiptTombstones(db, { beforeMs: Date.now() })).toBe(1)
            broken = false
            yield* Deferred.succeed(gate, undefined)
            const answer = yield* Fiber.join(again).pipe(Effect.timeout("10 seconds"))
            expect(answer).toMatchObject({ key: "a", position: { seq: 2 } })
            yield* send({ _tag: "Mark" }).pipe(
              Effect.retry(Schedule.spaced("50 millis")),
              Effect.timeout("10 seconds"),
            )
            expect(yield* paid).toBe(5)
          }).pipe(Effect.scoped),
        )
      }).pipe(Effect.provide(database))
    },
  )

for (const discard of [false, true])
  it.live(
    `a repeat ${discard ? "that nobody waits for " : ""}finds its receipt although another send has begun a setup that hangs`,
    () => {
      const name = "begun_" + discard
      return Effect.gen(function* () {
        const { db } = yield* driverStorage
        const engine = yield* Engine.StatechartEngine
        const send = (event: object) => engine.send(invoice.name, "one", event)
        yield* invoice.register()
        yield* send(pay)
        const begun = yield* Deferred.make<void>()
        const gate = yield* Deferred.make<void>()
        const setup = Deferred.succeed(begun, undefined).pipe(
          Effect.andThen(Deferred.await(gate)),
          Effect.as({}),
        )
        // The types take no setup for a chart that has no handlers.
        yield* invoice.register(setup as unknown as undefined)
        const other = yield* Effect.forkScoped(send(Mark.make({})))
        yield* Deferred.await(begun).pipe(Effect.timeout("10 seconds"))
        if (discard) yield* engine.send(invoice.name, "one", pay, { discard: true })
        else {
          const answer = yield* send(pay).pipe(Effect.timeout("10 seconds"))
          expect(answer).toMatchObject({ key: "a", position: { seq: 2 } })
        }
        yield* db.sql`SELECT 1 FROM ${db.sql(`event_${name}_c_messages`)}
          WHERE processed=false AND tag='Apply' AND payload LIKE '%cents%'`.pipe(
          Effect.repeat({ until: (rows) => !rows.length, schedule: Schedule.spaced("10 millis") }),
          Effect.timeout("10 seconds"),
        )
        expect(yield* waiting).toHaveLength(0)
        expect(other.pollUnsafe()).toBeUndefined()
        // The hour is over, and an operator removes the receipt.
        yield* db.sql`UPDATE ${db.table("receipts")} SET expires_at=1`
        expect(yield* Purge.purgeExpiredReceiptTombstones(db, { beforeMs: Date.now() })).toBe(1)
        yield* Deferred.succeed(gate, undefined)
        yield* Fiber.join(other).pipe(Effect.timeout("10 seconds"))
        expect(yield* paid).toBe(5)
      }).pipe(Effect.scoped, Effect.provide(services(name, 3_600_000)))
    },
  )

it.live("a stored event whose key is too long does not hold up its machine", () => {
  const logs: unknown[] = []
  const logger = Logger.layer([
    Logger.make(({ logLevel, message, fiber }) => {
      if (logLevel === "Error") logs.push([message, fiber.getRef(References.CurrentLogAnnotations)])
    }),
  ])
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* invoice.register()
    yield* engine.start(invoice.name, "one")
    // Only a server from before the limit stores such events. One without a key
    // needs no receipt, so it counts.
    const long = { ...pay, id: "x".repeat(1500), cents: 987654 }
    yield* deliver(who, long, { key: long.id })
    yield* deliver(who, { ...long, cents: 6 })
    yield* engine.send(invoice.name, "one", { ...pay, id: "b", cents: 7 })
    expect(yield* paid).toBe(13)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ 1: { ...who, event: "Pay" } })
    const entry = inspect(logs, { depth: null })
    expect(entry).toMatch(/Dropped an accepted command[^]*KeyTooLong/)
    // Neither the key nor the data.
    expect(entry).not.toMatch(/xxxx|987654/)
  }).pipe(Effect.provide(Layer.mergeAll(services("long"), logger)))
})

it.live("the log says that an event was dropped because its key was used before", () => {
  const logs: unknown[] = []
  const logger = Logger.layer([
    Logger.make(({ logLevel, message }) => {
      if (logLevel === "Error") logs.push(message)
    }),
  ])
  return Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* invoice.register()
    yield* engine.send(invoice.name, "one", pay)
    yield* engine.send(invoice.name, "one", pay, { discard: true })
    yield* Effect.sync(() => logs.length).pipe(
      Effect.repeat({ until: (length) => length > 0, schedule: Schedule.spaced("10 millis") }),
      Effect.timeout("10 seconds"),
    )
    expect(logs).toEqual([
      [
        "Dropped an accepted command",
        "An event with this key was applied before, and its receipt has expired",
      ],
    ])
    expect(yield* paid).toBe(5)
  }).pipe(Effect.provide(Layer.mergeAll(services("used", 0), logger)))
})

it.live("an accepted payment counts once through a change of key and a rollback", () => {
  const { run, database } = releases("keys")
  /** What a sender of either release asks for. Nobody waits for it. */
  const from = (key: string, id: string) => deliver(who, { ...pay, id }, { key })
  const total = (expected: number) =>
    Effect.gen(function* () {
      yield* (yield* Engine.StatechartEngine).send(invoice.name, "one", { _tag: "Mark" })
      expect(yield* paid).toBe(expected)
    })
  return Effect.gen(function* () {
    yield* run(
      lower.register(),
      Effect.gen(function* () {
        // In both orders, one payment each.
        yield* from("a", "A")
        yield* from("A", "A")
        yield* total(5)
        yield* from("B", "B")
        // Check before a matching request can hide a dropped payment.
        yield* total(10)
        yield* from("b", "B")
        yield* total(10)
      }),
    )
    yield* run(
      invoice.register(),
      Effect.gen(function* () {
        for (const id of ["A", "B"]) {
          for (const key of [id.toLowerCase(), id]) {
            yield* from(key, id)
            const engine = yield* Engine.StatechartEngine
            const result = yield* engine.send(invoice.name, "one", { ...pay, id }, { messageId: key })
            expect(result).toMatchObject({ key, position: { seq: id === "A" ? 2 : 4 } })
          }
        }
        yield* total(10)
      }),
    )
    yield* run(
      lower.register(),
      Effect.gen(function* () {
        // The first release still has its own receipts.
        yield* from("A", "A")
        yield* from("a", "A")
        yield* total(10)
      }),
    )
  }).pipe(Effect.provide(database))
})

for (const outcome of ["Conflict", "ReceiptExpired"] as const)
  it.live(`a release change preserves ${outcome} on the old key even when the new key is free`, () => {
    const { run, database } = releases(
      "old_" + outcome.toLowerCase(),
      outcome === "ReceiptExpired" ? 0 : undefined,
    )
    const first = { ...pay, id: "A" }
    const retry = outcome === "Conflict" ? { ...first, cents: 8 } : first
    return Effect.gen(function* () {
      yield* run(
        lower.register(),
        Effect.flatMap(Engine.StatechartEngine, (engine) => engine.send(invoice.name, "one", first)),
      )
      yield* run(
        invoice.register(),
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          if (outcome === "Conflict") {
            // The same request needs no new receipt, even on the discard path.
            expect(yield* engine.send(invoice.name, "one", first, { messageId: "a" })).toMatchObject({
              key: "a",
              position: { seq: 2 },
            })
            yield* engine.send(invoice.name, "one", first, { messageId: "a", discard: true })
            const mailbox = yield* Mailbox
            const mismatched = { kind: "Send", raw: first, key: "a", expectedKey: "A" } as const
            expect(yield* Effect.flip(mailbox.request(who, mismatched))).toMatchObject({
              _tag: "MalformedEvent",
            })
            expect(
              yield* Effect.flip(mailbox.request(who, { ...mismatched, discard: true })),
            ).toMatchObject({ _tag: "MalformedEvent" })
          }
          for (const send of [
            engine.send(invoice.name, "one", retry, { messageId: "a" }),
            engine.send(invoice.name, "one", retry, { messageId: "a", discard: true }),
          ]) {
            expect(yield* Effect.flip(send)).toMatchObject({ _tag: outcome, key: "a", address: "Pay" })
          }
          // A runner of the old release already admitted this request.
          yield* deliver(who, retry, { key: "a" })
          yield* engine.send(invoice.name, "one", { _tag: "Mark" })
          expect(yield* paid).toBe(5)
          const { db } = yield* driverStorage
          expect(yield* db.sql`SELECT receipt_key FROM ${db.table("receipts")}`).toEqual([
            { receipt_key: JSON.stringify("a") },
          ])
        }),
      )
    }).pipe(Effect.provide(database))
  })

class Names extends Context.Service<Names, (id: string) => Effect.Effect<string>>()("Names") {}
class Bill extends Schema.TaggedClass<Bill, { readonly brand: unique symbol }>()("Bill", {
  id: Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect((id: string) => Effect.flatMap(Names, (name) => name(id))),
      encode: SchemaGetter.passthrough(),
    }),
  ),
  cents: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
class Account extends State.Atomic<Account>()("Account") {
  static rules = Rules.of<typeof Account>()(this, ({ on, provide }) => [
    provide(Pool, { capacity: 1 }),
    on(Bill),
  ])
}
const account = Statechart.make(Account, { accepts: [Bill] })
const pool = account.resource(Pool)
const register = (name: (id: string) => Effect.Effect<string>) =>
  account.register(undefined, { access: [pool.authorize({ input: () => true })] }).pipe(
    Effect.provideService(Names, name),
    Effect.provide(
      Pool.toLayer(
        Pool.of({
          acquire: ({ key }) => Effect.succeed(key),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
        }),
      ),
    ),
  )
const bill = { _tag: "Bill", id: "a", cents: 5 }

const Slot = Pool.slot("Slot")
const Borrow = Activity.make("Borrow", {
  input: Schema.Struct({ item: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Void,
})
/** It uses the Resource of an account, and loads the account's handlers for that. */
class Guest extends State.Atomic<Guest>()("Guest") {
  static rules = Rules.of<typeof Guest>()(this, ({ invoke, on }) => [
    invoke(Borrow, () => ({ item: Pool.acquire("item") })).using(Slot),
    on(Borrow.Done),
    on(Borrow.Error),
  ])
}
const guest = Statechart.make(Guest)

it.live("a send that may not wait is refused before the app decodes the event", () =>
  Effect.gen(function* () {
    const { db } = yield* driverStorage
    const engine = yield* Engine.StatechartEngine
    const decoded: string[] = []
    yield* register((id) => Effect.sync(() => (decoded.push(id), id)))
    // The transaction would wait for the machine, and the machine for the transaction.
    const missing = engine.send("Missing", "one", bill)
    expect(yield* Effect.flip(db.sql.withTransaction(missing))).toMatchObject({
      _tag: "ChartNotRegistered",
    })
    for (const event of [bill, { ...bill, cents: "none" }, { _tag: "Unknown" }])
      expect(
        yield* Effect.flip(db.sql.withTransaction(engine.send(account.name, "one", event))),
      ).toMatchObject({
        _tag: "RequestRoutingUnavailable",
        operation: "AwaitedPeerMailboxSendDuringTransaction",
      })
    expect(decoded).toEqual([])
  }).pipe(Effect.provide(services("transaction"))),
)

it.live("a send uses the newest open registration, as the machine does", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const decoded: string[] = []
    const labelled = (label: string, name: (id: string) => Effect.Effect<string>) =>
      register((id) =>
        Effect.andThen(
          Effect.sync(() => decoded.push(label)),
          name(id),
        ),
      )
    const conflicts = (label: string) =>
      Effect.gen(function* () {
        for (const [options, times] of [
          [{ messageId: "a" }, 1],
          [{}, 2],
        ] as const) {
          decoded.length = 0
          const error = yield* Effect.flip(engine.send(account.name, "one", { ...bill, cents: 6 }, options))
          expect(error).toMatchObject({ _tag: "Conflict", address: "Bill", key: "a" })
          // Once to find a missing key, and once by the machine. Never for the error.
          expect(decoded).toEqual(Array.from({ length: times }, () => label))
        }
      })
    yield* labelled("first", Effect.succeed)
    yield* engine.send(account.name, "one", bill)
    yield* conflicts("first")
    yield* labelled("second", Effect.succeed)
    yield* conflicts("second")
    yield* engine.send(account.name, "one", { ...bill, id: "b" }, { discard: true })
    // The guest loads the handlers of the account too.
    const borrowed = yield* Deferred.make<void>()
    const borrow = Borrow.of(() => Effect.andThen(Deferred.succeed(borrowed, undefined), Effect.never))
    yield* guest.register(
      { activities: { Borrow: borrow } },
      { slots: { Slot: pool.instance(Statechart.id("one")) } },
    )
    yield* engine.start(guest.name, "one")
    yield* Deferred.await(borrowed).pipe(Effect.timeout("10 seconds"))
    yield* conflicts("second")
  }).pipe(Effect.provide(services("decoder"))),
)
