import { expect, it } from "@effect/vitest"
import { Effect, Layer, PrimaryKey, Schedule, Schema } from "effect"
import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Engine, PrimaryKeyAssertionTypeId } from "@radiantops/motive/driver"

const payment = { id: Schema.String, cents: Schema.Int, note: Schema.optionalKey(Schema.String) }
const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
class Pay
  extends Schema.TaggedClass<Pay, { readonly brand: unique symbol }>()("Pay", payment)
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
class Paid
  extends Schema.TaggedClass<Paid, { readonly brand: unique symbol }>()("Paid", payment)
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
export const Mark = Schema.TaggedStruct("Mark", {})
const invoiceRules = Rules.of<typeof Invoice>()
export class Invoice extends State.Atomic<Invoice>()("Invoice", { paid: zero, marks: zero }) {
  static rules = invoiceRules(this, ({ on }) => [
    on(Pay).update(Invoice, ({ state, event }) => ({ paid: state.paid + event.cents })),
    on(Mark).update(Invoice, ({ state }) => ({ marks: state.marks + 1 })),
  ])
}
export const invoice = Statechart.make(Invoice, { accepts: [Pay, Mark] })

/** Its Activity sends one payment twice, on purpose. */
const Import = Activity.make("Import", { success: Schema.Void, sends: [Pay] })
const bookRules = Rules.of<typeof Book>()
class Book extends State.Atomic<Book>()("Book", { paid: zero, done: zero }) {
  static rules = bookRules(this, ({ invoke, on }) => [
    invoke(Import),
    on(Import.Done).update(Book, () => ({ done: 1 })),
    on(Pay).update(Book, ({ state, event }) => ({ paid: state.paid + event.cents })),
  ])
}
const book = Statechart.make(Book, { accepts: [Pay] })

/** It emits one payment twice. Its parent hears both, and so does the handler. */
const tillRules = Rules.of<typeof Till>()
class Till extends State.Atomic<Till>()("Till") {
  static rules = tillRules(this, ({ entry }) => [
    entry()
      .emit(Paid, () => ({ id: "a", cents: 5 }))
      .emit(Paid, () => ({ id: "a", cents: 5 })),
  ])
}
const till = Statechart.make(Till)
const shopRules = Rules.of<typeof Shop>()
class Shop extends State.Atomic<Shop>()("Shop", { paid: zero }) {
  static rules = shopRules(this, ({ spawn, on }) => [
    spawn(till),
    on(till.emits.Paid).update(Shop, ({ state, event }) => ({ paid: state.paid + event.cents })),
  ])
}
const shop = Statechart.make(Shop)

export const pay = { _tag: "Pay", id: "a", cents: 5 }
const charts = (heard: Paid[]) =>
  Layer.effectDiscard(
    Effect.all([
      invoice.register(),
      book.register({
        activities: {
          Import: Import.of(({ send }) =>
            Effect.andThen(send(Pay, { id: "a", cents: 5 }), send(Pay, { id: "a", cents: 5 })),
          ),
        },
      }),
      till.register({ emits: { Paid: ({ event }) => Effect.sync(() => void heard.push(event)) } }),
      shop.register(),
    ]),
  )
export type Charts = ReturnType<typeof charts>
const until = (name: string, ready: (state: object) => boolean) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    engine
      .snapshot(name, "one")
      .pipe(
        Effect.repeat({ until: ({ states }) => ready(states[0]!), schedule: Schedule.spaced("5 millis") }),
        Effect.timeout("10 seconds"),
      ),
  )

/** Every engine must give the same answers. A receipt lives as long as `receiptMillis`. */
export function eventKeys<E>(
  host: (name: string, charts: Charts, receiptMillis?: number) => Layer.Layer<Engine.StatechartEngine, E>,
) {
  it.live("an event with a PrimaryKey is applied once, also if the send names no key", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(invoice.name, "one")
      const send = (event: object, options?: Engine.SendOptions) =>
        engine.send(invoice.name, "one", event, options)
      const first = yield* send(pay)
      expect(first).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
      // A client gives the key as `messageId`.
      for (const again of [send(pay), send(pay, { messageId: "a" }), send(pay)])
        expect(yield* again).toMatchObject({
          outcome: "Handled",
          position: { seq: 2 },
          address: "Pay",
          key: "a",
        })
      expect(yield* Effect.flip(send({ ...pay, cents: 6 }))).toMatchObject({
        _tag: "Conflict",
        address: "Pay",
        key: "a",
      })
      expect(yield* Effect.flip(send(pay, { messageId: "b" }))).toMatchObject({
        _tag: "MalformedEvent",
        address: "Pay",
        field: PrimaryKey.symbol,
      })
      expect(yield* send({ ...pay, id: "b" })).toMatchObject({ position: { seq: 3 } })
      // Without a key, each one is a new event.
      for (const seq of [4, 5]) expect(yield* send({ _tag: "Mark" })).toMatchObject({ position: { seq } })
      const { states } = yield* engine.snapshot(invoice.name, "one")
      expect(states[0]).toMatchObject({ paid: 10, marks: 2 })
    }).pipe(Effect.provide(host("awaited", charts([])))),
  )

  it.live("the error for a key that does not match is right if only one side has a key", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(invoice.name, "one")
      // An RPC server says which key it has found in the event, or that there is none.
      const refused = (event: { readonly _tag: string }, found: string | null) =>
        engine
          .send(
            invoice.name,
            "one",
            Object.defineProperty({ ...event }, PrimaryKeyAssertionTypeId, { value: found }),
            found === null ? {} : { messageId: found },
          )
          .pipe(Effect.flip)
      for (const error of [yield* refused({ _tag: "Mark" }, "a"), yield* refused(pay, null)]) {
        expect(error).toMatchObject({ _tag: "MalformedEvent", field: PrimaryKey.symbol })
        expect(error.message).toContain(
          "its key does not match. Either `messageId` is not its `PrimaryKey`, " +
            "or two releases of the app make the key in different ways.",
        )
      }
      const { seq } = yield* engine.snapshot(invoice.name, "one")
      expect(seq).toBe(1)
    }).pipe(Effect.provide(host("mismatch", charts([])))),
  )

  it.live("an event with a PrimaryKey is applied once, also if nobody waits for it", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(invoice.name, "one")
      const discard = (event: object, key?: { messageId: string }) =>
        engine.send(invoice.name, "one", event, { discard: true, ...key })
      yield* discard(pay)
      yield* discard(pay)
      // Not every engine tells the caller here that the key belongs to another event.
      const other = yield* Effect.result(discard({ ...pay, cents: 6 }))
      if (other._tag === "Failure") expect(other.failure).toMatchObject({ _tag: "Conflict", key: "a" })
      yield* discard({ _tag: "Mark" }, { messageId: "m" })
      yield* discard({ _tag: "Mark" }, { messageId: "m" })
      yield* until(invoice.name, (state) => (state as Invoice).marks === 1)
      // The first of them has saved the receipt that this one finds.
      expect(yield* engine.send(invoice.name, "one", pay)).toMatchObject({ position: { seq: 2 } })
      const { states, seq } = yield* engine.snapshot(invoice.name, "one")
      expect([states[0], seq]).toMatchObject([{ paid: 5, marks: 1 }, 3])
    }).pipe(Effect.provide(host("discarded", charts([])))),
  )

  it.live("a repeat after the receipt has expired is refused, and the error has the key", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* engine.start(invoice.name, "one")
      yield* engine.send(invoice.name, "one", pay)
      expect(yield* Effect.flip(engine.send(invoice.name, "one", pay))).toMatchObject({
        _tag: "ReceiptExpired",
        address: "Pay",
        key: "a",
      })
    }).pipe(Effect.provide(host("expired", charts([]), 0))),
  )

  it.live(
    "an Activity can send its own machine the same event twice, and a machine can emit it twice",
    () => {
      const heard: Paid[] = []
      return Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(book.name, "one")
        const { states } = yield* until(book.name, (state) => (state as Book).done === 1)
        expect(states[0]).toMatchObject({ paid: 10 })
        // The engine numbers those. So the key is still free for a caller.
        yield* engine.send(book.name, "one", pay)
        yield* engine.send(book.name, "one", pay)
        expect((yield* engine.snapshot(book.name, "one")).states[0]).toMatchObject({ paid: 15 })
        yield* engine.start(shop.name, "one")
        yield* until(shop.name, (state) => (state as Shop).paid === 10 && heard.length > 1)
        expect(heard.map(({ id }) => id)).toEqual(["a", "a"])
      }).pipe(Effect.provide(host("own", charts(heard))))
    },
  )
}
