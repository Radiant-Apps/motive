import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, PrimaryKey, Schema } from "effect"
import { IDBFactory } from "fake-indexeddb"
import { Rules, State, Statechart, Timer } from "@radiantops/motive"
import { journal } from "../../motive/test/author-errors.js"
import { makeBrowserRuntime } from "../src/BrowserRuntime.js"
import { IndexedDbStorage } from "../src/index.js"
import { deriveBrowserEventPrimaryKey, IndexedDbStorageService } from "../src/internal.js"

const fields = { id: Schema.String, cents: Schema.Int }
function build(prefix?: string) {
  class Keyed extends Schema.TaggedClass<Keyed, { readonly brand: unique symbol }>()("Pay", fields) {
    [PrimaryKey.symbol]() {
      return (prefix ?? "") + this.id
    }
  }
  const Pay = prefix === undefined ? Schema.TaggedStruct("Pay", fields) : Keyed
  const Bell = Timer.relative("Bell")
  class Account extends State.Atomic<Account>()("Account", {
    paid: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static rules = Rules.of<typeof Account>()(this, ({ arm, on }) => [
      arm(Bell),
      on(Bell.Done),
      on(Pay).update(Account, ({ state, event }) => ({ paid: state.paid + event.cents })),
    ])
  }
  return Statechart.make(Account, { accepts: [Pay] })
}
const bindings = { timers: { Bell: () => 3_600_000 } }
const who = { chartName: "Account", instanceId: "one" }
const event = { _tag: "Pay", id: "p1", cents: 5 }
const old = build("old/")
const current = build("new/")

const unkeyed = build()
const long = build("x".repeat(1100))
const cases = [
  { title: "a retry finds the payment under the new key", paid: 5 },
  { title: "an identical payment is already on file", receipt: current, paid: 5 },
  { title: "the new key belongs to a different payment", receipt: current, paid: 9, drop: "Conflict" },
  { title: "the new key has expired", receipt: current, paid: 5, drop: "ReceiptExpired" },
  { title: "without a derived key, the stored key counts", worker: unkeyed, paid: 5 },
  { title: "an unkeyed payment stays unkeyed", sender: unkeyed, paid: 10 },
  { title: "the new key is too long", worker: long, paid: 0, drop: "KeyTooLong" },
]
for (const { title, receipt, sender = old, worker = current, paid, drop } of cases) {
  it.live(title, () => {
    const log = journal()
    return Effect.gen(function* () {
      const db = yield* IndexedDbStorageService
      if (receipt)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { driver } = yield* makeBrowserRuntime(
              db,
              drop === "ReceiptExpired" ? { receiptTtlMs: 0 } : {},
            )
            yield* driver.register(yield* receipt.registration(bindings))
            yield* driver.send(
              who.chartName,
              who.instanceId,
              drop === "Conflict" ? { ...event, cents: 9 } : event,
            )
          }),
        )
      // The worker takes the payment and closes while its setup is still running.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { driver } = yield* makeBrowserRuntime(db)
          const began = yield* Deferred.make<void>()
          yield* driver.register(
            yield* sender.registration(Effect.andThen(Deferred.succeed(began, undefined), Effect.never)),
          )
          yield* driver.send(who.chartName, who.instanceId, event, { discard: true })
          yield* Deferred.await(began)
          const held = yield* db.acceptedEvents(who)
          expect(held).toHaveLength(1)
          expect(JSON.parse(held[0]!.payloadJson)).toEqual({
            kind: "Discard",
            raw: event,
            ...(sender === old && { key: "old/p1" }),
          })
        }),
      )
      const { driver } = yield* makeBrowserRuntime(db)
      yield* driver.register(yield* worker.registration(bindings))
      // Start takes its turn after the stored event.
      yield* driver.start(who.chartName, who.instanceId)
      expect(yield* db.acceptedEvents(who)).toHaveLength(0)
      if (!drop) {
        const options = worker === unkeyed ? { messageId: "old/p1" } : {}
        const retry = driver.send(who.chartName, who.instanceId, event, options)
        if (sender === unkeyed) expect(yield* retry).toMatchObject({ position: { seq: 3 } })
        expect(yield* retry).toMatchObject({
          key: options.messageId ?? "new/p1",
          position: { seq: sender === unkeyed ? 3 : 2 },
        })
      }
      if (!drop && sender === old) {
        expect(
          yield* driver.send(who.chartName, who.instanceId, event, { messageId: "old/p1" }),
        ).toMatchObject({
          key: "old/p1",
          position: { seq: 2 },
        })
      }
      const snapshot = yield* driver.snapshot(who.chartName, who.instanceId)
      expect(snapshot.states[0]).toMatchObject({ paid })
      const dropped = log.about("Dropped an accepted command")
      expect(dropped).toHaveLength(drop ? 1 : 0)
      if (drop) {
        expect(JSON.stringify(dropped)).toContain(drop)
        expect(JSON.stringify(dropped)).not.toMatch(/old\/p1|new\/p1|xxxx/)
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.merge(
          log.logger,
          IndexedDbStorage.layer({ database: "keys", namespace: "test", indexedDB: new IDBFactory() }),
        ),
      ),
      Effect.timeout("10 seconds"),
    )
  })
}

it.live("the same payment sent twice counts once if the worker is replaced between them", () =>
  Effect.gen(function* () {
    const db = yield* IndexedDbStorageService
    const sent = {
      target: who,
      payloadJson: JSON.stringify({ kind: "Discard", raw: event, key: "old/p1" }),
      starts: true,
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { driver } = yield* makeBrowserRuntime(db)
        yield* driver.register(yield* old.registration(bindings))
        yield* driver.send(who.chartName, who.instanceId, event)
      }),
    )
    // The old worker had saved both before it applied the first one.
    yield* db.acceptEvent({ ...sent, id: "second" })
    const { driver } = yield* makeBrowserRuntime(db)
    yield* driver.register(yield* current.registration(bindings))
    yield* driver.start(who.chartName, who.instanceId)
    expect(yield* db.acceptedEvents(who)).toHaveLength(0)
    // A tab of the old release sends it again.
    const again = (messageId: string, sent = event) =>
      driver.send(who.chartName, who.instanceId, sent, { messageId })
    expect(yield* again("old/p1")).toMatchObject({ key: "old/p1", position: { seq: 2 } })
    yield* driver.send(who.chartName, who.instanceId, event, { messageId: "old/p1", discard: true })
    expect(yield* Effect.flip(again("old/p2"))).toMatchObject({
      _tag: "MalformedEvent",
      field: PrimaryKey.symbol,
    })
    expect(yield* Effect.flip(again("old/p1", { ...event, cents: 6 }))).toMatchObject({
      _tag: "Conflict",
      key: "old/p1",
    })
    const snapshot = yield* driver.snapshot(who.chartName, who.instanceId)
    expect(snapshot).toMatchObject({ seq: 2, states: [{ paid: 5 }] })
  }).pipe(
    Effect.scoped,
    Effect.provide(
      IndexedDbStorage.layer({ database: "twice", namespace: "test", indexedDB: new IDBFactory() }),
    ),
    Effect.timeout("10 seconds"),
  ),
)

it.live(
  "a repeat counts once, also if the old release comes back after the new one applied the first",
  () =>
    Effect.gen(function* () {
      const db = yield* IndexedDbStorageService
      const payloadJson = JSON.stringify({ kind: "Discard", raw: event, key: "old/p1" })
      for (const release of [current, old])
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* db.acceptEvent({ target: who, id: crypto.randomUUID(), payloadJson, starts: true })
            const { driver } = yield* makeBrowserRuntime(db)
            yield* driver.register(yield* release.registration(bindings))
            yield* driver.start(who.chartName, who.instanceId)
            expect(yield* db.acceptedEvents(who)).toHaveLength(0)
            const again = driver.send(who.chartName, who.instanceId, event, { messageId: "old/p1" })
            expect(yield* again).toMatchObject({ key: "old/p1", position: { seq: 2 } })
            const snapshot = yield* driver.snapshot(who.chartName, who.instanceId)
            expect(snapshot).toMatchObject({ seq: 2, states: [{ paid: 5 }] })
          }),
        )
    }).pipe(
      Effect.provide(
        IndexedDbStorage.layer({ database: "back", namespace: "test", indexedDB: new IDBFactory() }),
      ),
      Effect.timeout("10 seconds"),
    ),
)

for (const outcome of ["Receipt", "Conflict", "ReceiptExpired"] as const)
  it.live(`an old tab and a saved event both respect ${outcome} on the submitted key`, () =>
    Effect.gen(function* () {
      const db = yield* IndexedDbStorageService
      const messageId = "old/p1"
      const sent = outcome === "Conflict" ? { ...event, cents: 9 } : event
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { driver } = yield* makeBrowserRuntime(
            db,
            outcome === "ReceiptExpired" ? { receiptTtlMs: 0 } : {},
          )
          yield* driver.register(yield* old.registration(bindings))
          yield* driver.send(who.chartName, who.instanceId, event)
        }),
      )
      yield* db.acceptEvent({
        target: who,
        id: "queued",
        starts: true,
        payloadJson: JSON.stringify({ kind: "Discard", raw: sent, key: messageId }),
      })
      const { driver, wireSend } = yield* makeBrowserRuntime(db)
      yield* driver.register(yield* current.registration(bindings))
      yield* driver.start(who.chartName, who.instanceId)
      expect(yield* db.acceptedEvents(who)).toHaveLength(0)
      const options = { messageId, primaryKeyHeader: deriveBrowserEventPrimaryKey("Pay", messageId) }
      const retry = wireSend(who, sent, options)
      if (outcome === "Receipt") {
        expect(yield* retry).toMatchObject({
          kind: "Receipt",
          receipt: { key: messageId, position: { seq: 2 } },
        })
      } else {
        expect(yield* Effect.flip(retry)).toMatchObject({ _tag: outcome, key: messageId })
        expect(yield* Effect.flip(wireSend(who, sent, { ...options, discard: true }))).toMatchObject({
          _tag: outcome,
          key: messageId,
        })
      }
      expect(
        yield* Effect.flip(wireSend(who, sent, { ...options, primaryKeyHeader: "other" })),
      ).toMatchObject({
        _tag: "GenerationProtocolFailure",
        reason: "ProviderIdentityHeaderViolation",
      })
      expect(yield* driver.snapshot(who.chartName, who.instanceId)).toMatchObject({
        seq: 2,
        states: [{ paid: 5 }],
      })
      expect(yield* db.lookupReceipt(who, "Pay", "new/p1", "unused", 0)).toBeUndefined()
    }).pipe(
      Effect.scoped,
      Effect.provide(
        IndexedDbStorage.layer({ database: "retry", namespace: "test", indexedDB: new IDBFactory() }),
      ),
      Effect.timeout("10 seconds"),
    ),
  )
