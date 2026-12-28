import { expect, it } from "@effect/vitest"
import {
  Cause,
  Effect,
  Exit,
  PrimaryKey,
  Result,
  Schema,
  SchemaGetter,
  SchemaIssue,
  SchemaTransformation,
} from "effect"
import { Rules, State, Statechart, StatechartEngine as Engine, View } from "@radiantops/motive"

const secret = "ann@example.com"
const Positive = Schema.Int.check(Schema.isGreaterThan(0))
const Email = Schema.String.check(Schema.isPattern(/@/))
class Address extends Schema.Class<Address, { readonly brand: unique symbol }>("Address")({
  city: Schema.NonEmptyString,
}) {}
const Scores = Schema.Record(Schema.String, Schema.Int)
const invalidScores = (scores: typeof Scores.Type) => {
  const fields = Object.fromEntries(Object.keys(scores).map((user) => [user, Positive]))
  const parsed = Schema.decodeResult(Schema.Struct(fields))(scores)
  if (Result.isFailure(parsed)) return parsed.failure.issue
}
const checkScores = SchemaGetter.transformEffect((scores: typeof Scores.Type) => {
  const issue = invalidScores(scores)
  return issue ? Effect.fail(issue) : Effect.succeed(scores)
})
// A declared type can parse with any schema that it likes.
const Votes = Schema.declareConstructor<typeof Scores.Type>()(
  [],
  () => (input, ast, options) => {
    if (!Schema.is(Scores)(input)) return Effect.fail(new SchemaIssue.InvalidType(ast, input, options))
    const issue = invalidScores(input)
    return issue ? Effect.fail(issue) : Effect.succeed(input)
  },
  { toCodec: () => Schema.link<typeof Scores.Type>()(Scores, SchemaTransformation.passthrough()) },
)
const Order = Schema.TaggedStruct("Order", {
  votes: Schema.optional(Votes),
  stay: Schema.optionalKey(
    Schema.Struct({ from: Schema.Int, to: Schema.Int }).check(
      Schema.makeFilter(({ from, to }) =>
        from < to
          ? undefined
          : [
              { path: ["to"], issue: "ends before it starts" },
              { path: ["from"], issue: "starts after it ends" },
            ],
      ),
    ),
  ),
  totals: Schema.optionalKey(
    Scores.pipe(Schema.decodeTo(Scores, { decode: checkScores, encode: checkScores })),
  ),
  rankings: Schema.optionalKey(Scores.check(Schema.makeFilter(invalidScores))),
  accounts: Schema.optionalKey(
    Schema.Array(Schema.Int).check(
      Schema.makeFilter((ids) => (ids.length ? { path: [ids[0]!], issue: "unknown account" } : undefined)),
    ),
  ),
  quantity: Schema.optionalKey(Positive),
  lines: Schema.optionalKey(Schema.Array(Schema.Struct({ count: Positive }))),
  pair: Schema.optionalKey(Schema.Tuple([Schema.String, Positive])),
  scores: Schema.optionalKey(Schema.Record(Schema.String, Positive)),
  people: Schema.optionalKey(Schema.Record(Email, Schema.Struct({ age: Positive }))),
  names: Schema.optionalKey(Schema.Record(Schema.String, Schema.Int).check(Schema.isPropertyNames(Email))),
  seats: Schema.optionalKey(Schema.ReadonlyMap(Schema.String, Positive)),
  address: Schema.optionalKey(Address),
  contact: Schema.optionalKey(
    Schema.Union([Schema.Struct({ email: Email }), Schema.Struct({ phone: Positive })]),
  ),
  method: Schema.optionalKey(
    Schema.Union([
      Schema.TaggedStruct("Card", { digits: Positive }),
      Schema.TaggedStruct("Cash", { amount: Positive }),
    ]),
  ),
  // The check names its own path. The second part is one of the caller's keys.
  limits: Schema.optionalKey(
    Schema.Struct({ byUser: Schema.Record(Schema.String, Schema.Int) }).check(
      Schema.makeFilter(({ byUser }) => {
        const over = Object.keys(byUser).find((user) => byUser[user]! > 9)
        return over === undefined ? undefined : { path: ["byUser", over], issue: "over the limit: " + over }
      }),
    ),
  ),
})
class Booking
  extends Schema.TaggedClass<Booking, { readonly brand: unique symbol }>()("Booking", {
    id: Schema.NonEmptyString,
    nights: Positive,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const refuse = SchemaGetter.checkEffect((text: string) =>
  Effect.succeed(text === secret ? "cannot encode " + text : undefined),
)
const same = SchemaGetter.transform((text: string) => text)
const Note = Schema.TaggedStruct("Note", {
  text: Schema.String.pipe(Schema.decodeTo(Schema.String, { decode: same, encode: refuse })),
})
const Broken = Schema.TaggedStruct("Broken", {
  text: Schema.String.pipe(
    Schema.withConstructorDefault(
      Effect.sync((): string => {
        throw new Error("a bug in the chart")
      }),
    ),
  ),
})
class Shop extends State.Atomic<Shop>()("Shop") {
  static rules = Rules.of<typeof Shop>()(this, ({ on }) => [on(Order), on(Booking), on(Note), on(Broken)])
}
const shop = Statechart.make(Shop, { accepts: [Order, Booking, Note, Broken] })
const clients = Effect.gen(function* () {
  yield* shop.register()
  const client = (yield* shop.client)(Statechart.id("a"))
  yield* client.start()
  const surface = View.make(shop).withSend(Order).withSend(Booking).withSend(Note).withSend(Broken)
  return { client, view: yield* View.client(surface, "a"), engine: yield* Engine.StatechartEngine }
})

const blank: Address = JSON.parse('{"city":""}')
type Fields = Omit<Parameters<typeof Order.make>[0], "_tag">
const paths: readonly (readonly [name: string, fields: Fields, field: string])[] = [
  ["a check that returns a parser issue", { rankings: { [secret]: -1 } }, "rankings"],
  ["a number supplied by a check", { accounts: [497186032] }, "accounts"],
  ["a codec that returns a parser issue", { totals: { [secret]: -1 } }, "totals"],
  ["a declared type that returns a parser issue", { votes: { [secret]: -1 } }, "votes"],
  ["the first field that a check reports", { stay: { from: 2, to: 1 } }, "stay.to"],
  ["a field", { quantity: 0 }, "quantity"],
  ["a field of a nested struct", { stay: { from: 0.5, to: 1 } }, "stay.from"],
  ["a field of a class", { address: blank }, "address.city"],
  ["a field of a list item", { lines: [{ count: 1 }, { count: 0 }] }, "lines.1.count"],
  ["a place in a tuple", { pair: [secret, 0] }, "pair.1"],
  ["only the record, not its key", { scores: { [secret]: -1 } }, "scores"],
  ["only the record around a struct", { people: { [secret]: { age: 0 } } }, "people"],
  ["only the record when its key is not valid", { names: { private: 1 } }, "names"],
  ["only the map, not its key", { seats: new Map([[secret, 0]]) }, "seats"],
  ["a union whose members all fail", { contact: { email: "private" } }, "contact"],
  ["a member that its tag selects", { method: { _tag: "Card", digits: 0 } }, "method.digits"],
  [
    "the declared part of a path that a check gives",
    { limits: { byUser: { [secret]: 10 } } },
    "limits.byUser",
  ],
]
for (const [name, fields, field] of paths)
  it.effect(`names ${name}, and never a value`, () =>
    Effect.gen(function* () {
      const { client, view, engine } = yield* clients
      const expected = new Engine.MalformedEvent({
        chartName: "Shop",
        instanceId: "a",
        address: "Order",
        field,
      })
      expect(expected.message).toBe(
        `Shop "a" cannot take Order: its field ${JSON.stringify(field)} is not valid.`,
      )
      const sends = [Effect.flip(client.send.Order(fields)), Effect.flip(view.send.Order(fields))] as const
      for (const error of yield* Effect.all(sends)) {
        expect(error).toEqual(expected)
        const text = String(error) + JSON.stringify(error) + Cause.pretty(Cause.fail(error))
        expect(text).not.toMatch(/ann@|private|over the limit|497186032/)
      }
      if (!fields.seats) {
        const raw = engine.send("Shop", client.id, { _tag: "Order", ...fields })
        expect(yield* Effect.flip(raw)).toEqual(expected)
      }
      expect((yield* client.snapshot).seq).toBe(1)
    }).pipe(Effect.provide(Engine.layerMemory)),
  )

it.effect("gives the same error for a class, a missing field and a value that cannot be encoded", () =>
  Effect.gen(function* () {
    const { client, view } = yield* clients
    const error = (address: string, field?: string) =>
      new Engine.MalformedEvent({ chartName: "Shop", instanceId: "a", address, ...(field && { field }) })
    const missing: { id: string; nights: number } = JSON.parse('{"id":"b1"}')
    for (const [event, sends] of [
      [
        "nights",
        [client.send.Booking({ id: "b1", nights: 0 }), view.send.Booking({ id: "b1", nights: 0 })],
      ],
      ["nights", [client.send.Booking(missing), view.send.Booking(missing)]],
      ["text", [client.send.Note({ text: secret }), view.send.Note({ text: secret })]],
    ] as const) {
      const address = event === "text" ? "Note" : "Booking"
      expect(yield* Effect.all([Effect.flip(sends[0]), Effect.flip(sends[1])])).toEqual([
        error(address, event),
        error(address, event),
      ])
    }
    const nothing: { id: string; nights: number } = JSON.parse("null")
    const none = yield* Effect.flip(client.send.Booking(nothing))
    expect(none).toEqual(error("Booking"))
    expect(none.message).toBe('Shop "a" cannot take Booking: it is not valid.')
    expect(
      yield* client.send.Booking({ id: "b1", nights: 0 }, { discard: true }).pipe(Effect.flip),
    ).toEqual(error("Booking", "nights"))
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("keeps a default that throws as a defect, because it is a bug in the chart", () =>
  Effect.gen(function* () {
    const { client, view } = yield* clients
    const sends = [Effect.exit(client.send.Broken()), Effect.exit(view.send.Broken())] as const
    const exits: readonly Exit.Exit<unknown, unknown>[] = yield* Effect.all(sends)
    expect(exits.map((exit) => Exit.isFailure(exit) && Cause.hasDies(exit.cause))).toEqual([true, true])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("start names the field of its input, and never a value", () =>
  Effect.gen(function* () {
    class Visit extends State.Atomic<Visit>()("Visit") {}
    const visit = Statechart.make(Visit, {
      input: Schema.Struct({
        guest: Email,
        ages: Schema.Record(Schema.String, Positive),
        note: Broken.fields.text,
      }),
    })
    yield* visit.register()
    const client = (yield* visit.client)(Statechart.id("a"))
    for (const [input, field] of [
      [{ guest: "private", ages: {}, note: "" }, "guest"],
      [{ guest: secret, ages: { [secret]: -1 }, note: "" }, "ages"],
    ] as const) {
      const error = yield* Effect.flip(client.start(input))
      expect(error).toEqual(new Engine.MalformedInput({ chartName: "Visit", instanceId: "a", field }))
      expect(error.message).toBe(`Visit "a" cannot start: its input field "${field}" is not valid.`)
      expect(JSON.stringify(error) + Cause.pretty(Cause.fail(error))).not.toMatch(/ann@|private/)
    }
    const broken = yield* Effect.exit(client.start({ guest: secret, ages: {} }))
    expect(Exit.isFailure(broken) && Cause.hasDies(broken.cause)).toBe(true)
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("start keeps the keys of a record out when a check, a codec or a type gives its own issue", () =>
  Effect.gen(function* () {
    const { rankings, totals, accounts, votes } = Order.fields
    class Audit extends State.Atomic<Audit>()("Audit") {}
    const audit = Statechart.make(Audit, { input: Schema.Struct({ rankings, totals, accounts, votes }) })
    yield* audit.register()
    const client = (yield* audit.client)(Statechart.id("a"))
    const engine = yield* Engine.StatechartEngine
    for (const [input, field] of [
      [{ rankings: { [secret]: -1 } }, "rankings"],
      [{ totals: { [secret]: -1 } }, "totals"],
      [{ accounts: [497186032] }, "accounts"],
      [{ votes: { [secret]: -1 } }, "votes"],
    ] as const)
      for (const start of [
        client.start(input),
        engine.start(audit.name, client.id, Engine.StartInput.make({ input })),
      ]) {
        const error = yield* Effect.flip(start)
        expect(error).toEqual(new Engine.MalformedInput({ chartName: "Audit", instanceId: "a", field }))
        const text = String(error) + JSON.stringify(error) + Cause.pretty(Cause.fail(error))
        expect(text).not.toMatch(/ann@|497186032/)
      }
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("a declared input can return an issue from a schema built from the caller's keys", () =>
  Effect.gen(function* () {
    class Poll extends State.Atomic<Poll>()("Poll") {}
    const poll = Statechart.make(Poll, { input: Votes })
    yield* poll.register()
    const client = (yield* poll.client)(Statechart.id("a"))
    const engine = yield* Engine.StatechartEngine
    const input = { [secret]: -1 }
    for (const start of [
      client.start(input),
      engine.start(poll.name, client.id, Engine.StartInput.make({ input })),
    ]) {
      const error = yield* Effect.flip(start)
      expect(error).toEqual(new Engine.MalformedInput({ chartName: poll.name, instanceId: client.id }))
      expect(String(error) + JSON.stringify(error) + Cause.pretty(Cause.fail(error))).not.toContain(secret)
    }
  }).pipe(Effect.provide(Engine.layerMemory)),
)
