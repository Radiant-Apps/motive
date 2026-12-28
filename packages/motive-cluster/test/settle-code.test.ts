import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { Activity, Resource, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { database } from "../../motive-storage/test/backend.js"
import { settle } from "./settle-code.js"

// The lesson on expiration prints settle-code.ts, and readers copy it.
const Code = Resource.make("Code", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.eraseOnAcknowledged(Schema.String),
)
const Issue = Activity.make("Issue", { success: Schema.Struct({ a: Code.Output, b: Code.Output }) })
class Codes extends State.Atomic<Codes>()("Codes") {
  static rules = Rules.of<typeof Codes>()(this, ({ on, provide, invoke }) => [
    provide(Code),
    invoke(Issue),
    on(Issue.Done),
    on(Issue.Error),
  ])
}
const codes = Statechart.make(Codes)

const Renew = Schema.TaggedStruct("Renew", {})
const Admitted = Schema.TaggedStruct("Admitted", { gate: Schema.String })
const Reissue = Activity.make("Reissue", { success: Schema.Struct({ code: Code.Output }) })
const gateRules = Rules.of<typeof Gate>()
class Gate extends State.Compound<Gate>()("Gate") {
  static states = States.make(() => [Issuing, Ready])
  static rules = gateRules(this, ({ on, provide }) => [
    provide(Code),
    on(Admitted).acknowledge(Code, ({ event }) => ({ key: "a", evidence: event.gate })),
  ])
}
class Issuing extends State.Atomic<Issuing>()("Issuing") {
  static rules = gateRules(this, ({ on, invoke }) => [
    invoke(Reissue),
    on(Reissue.Done, Ready),
    on(Reissue.Error),
  ])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = gateRules(this, ({ on }) => [on(Renew, Issuing)])
}
const gate = Statechart.make(Gate, { accepts: [Renew, Admitted] })
type Call = Parameters<typeof settle>[0]

/** The two calls that one activity with outputs `a` and `b` really makes. */
const issued = Effect.gen(function* () {
  const calls: Call[] = []
  const engine = yield* Engine.StatechartEngine
  yield* codes.register({ activities: { Issue: () => Effect.succeed({ a: "a", b: "b" }) } }).pipe(
    Effect.provide(
      Code.toLayer(
        Code.of({
          prepare: ({ material }) => Effect.succeed(material),
          abandon: () => Effect.void,
          settle: (call) => Effect.sync(() => void calls.push(call)),
        }),
      ),
    ),
  )
  yield* engine.start(codes.name, "one")
  while (calls.length < 2) yield* Effect.sleep(5)
  const [a, b] = calls.sort((x, y) => x.order - y.order) as [Call, Call]
  return { a, b }
}).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds"))

/** The calls for a code that is published, admitted twice and published again. */
const admitted = Effect.gen(function* () {
  const calls: Call[] = []
  const engine = yield* Engine.StatechartEngine
  yield* gate.register({ activities: { Reissue: () => Effect.succeed({ code: "a" }) } }).pipe(
    Effect.provide(
      Code.toLayer(
        Code.of({
          prepare: ({ material }) => Effect.succeed(material),
          abandon: () => Effect.void,
          settle: (call) => Effect.sync(() => void calls.push(call)),
        }),
      ),
    ),
  )
  const until = (count: number) =>
    Effect.gen(function* () {
      while (calls.length < count) yield* Effect.sleep(5)
    })
  yield* engine.start(gate.name, "one")
  yield* until(1)
  yield* engine.send(gate.name, "one", Admitted.make({ gate: "east" }))
  yield* engine.send(gate.name, "one", Admitted.make({ gate: "west" }))
  yield* until(3)
  yield* engine.send(gate.name, "one", Renew.make({}))
  yield* until(4)
  return calls.sort((x, y) => x.order - y.order)
}).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds"))

function permutations<A>(items: readonly A[]): A[][] {
  if (!items.length) return [[]]
  return items.flatMap((item, i) => permutations(items.toSpliced(i, 1)).map((rest) => [item, ...rest]))
}

const tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const name of ["codes", "receipts", "staged"]) yield* sql`DROP TABLE IF EXISTS ${sql(name)}`
  yield* sql`CREATE TABLE codes (provider TEXT, key TEXT, text TEXT, last BIGINT, PRIMARY KEY (provider, key))`
  yield* sql`CREATE TABLE receipts (provider TEXT, key TEXT, receipt TEXT, last BIGINT, PRIMARY KEY (provider, key))`
  yield* sql`CREATE TABLE staged (grant_id TEXT, path TEXT, text TEXT, PRIMARY KEY (grant_id, path))`
  const stage = ({ grant, path }: Call, text: string) =>
    sql`INSERT INTO staged VALUES (${grant.id}, ${JSON.stringify(path)}, ${text})`
  const read = Effect.gen(function* () {
    const live = yield* sql<{
      text: string
    }>`SELECT text FROM codes WHERE text IS NOT NULL ORDER BY provider, key`
    const staged = yield* sql`SELECT * FROM staged`
    return { live: live.map((row) => row.text), staged: staged.length }
  })
  const last = ({ provider, key }: Call) =>
    Effect.map(
      sql<{ last: unknown }>`SELECT last FROM codes WHERE provider=${provider} AND key=${key}`,
      ([row]) => Number(row?.last),
    )
  return { stage, read, last }
})
/** The same provider publishes the same key again later. */
const again = (call: Call, order: number): Call => ({
  ...call,
  order,
  grant: { ...call.grant, id: "grant " + order },
})

it.live(
  "the lesson's store keeps every output and every provider's entries",
  () =>
    Effect.gen(function* () {
      const { a, b } = yield* issued
      const { stage, read, last } = yield* tables
      expect([a.key, b.key, b.grant.id]).toEqual(["a", "b", a.grant.id])
      const newer = again(a, 3)
      yield* stage(a, "old a")
      yield* stage(b, "b")
      yield* stage(newer, "new a")
      yield* settle(newer)
      yield* settle(a)
      expect(yield* read).toEqual({ live: ["new a"], staged: 1 })
      yield* settle(b)
      yield* settle(b)
      expect(yield* read).toEqual({ live: ["new a", "b"], staged: 0 })

      const other = { ...again(a, 1), provider: "z" }
      yield* stage(other, "other a")
      yield* settle(other)
      yield* settle({ ...other, _tag: "Acknowledge", order: 2 })
      const sql = yield* SqlClient.SqlClient
      expect(yield* sql`SELECT provider, key, receipt FROM receipts`).toEqual([
        { provider: "z", key: "a", receipt: null },
      ])
      yield* settle({ ...a, _tag: "Expire", order: 2 })
      expect(yield* read).toEqual({ live: ["new a", "b"], staged: 0 })

      // Without its text, the call must fail and leave its number unused.
      const lost = again(a, 4)
      expect((yield* Effect.exit(settle(lost)))._tag).toBe("Failure")
      expect(yield* last(a)).toBe(3)
      yield* stage(lost, "found a")
      yield* settle(lost)
      expect(yield* read).toEqual({ live: ["found a", "b"], staged: 0 })
    }).pipe(Effect.provide(database({ prefix: "lesson" }))),
  20_000,
)

it.live(
  "the lesson's store ends in the same place whatever order concurrent calls run in",
  () =>
    Effect.gen(function* () {
      const { a } = yield* issued
      const { stage, read, last } = yield* tables
      for (let round = 0; round < 20; round++) {
        const key = "k" + round
        const base = round * 10
        const [one, three] = [base + 1, base + 3].map((order) => ({ ...again(a, order), key })) as [
          Call,
          Call,
        ]
        const erase: Call = { ...one, _tag: "Consume", order: base + 2 }
        const end: Call = { ...one, _tag: "Expire", order: base + 4 }
        yield* stage(one, "one " + key)
        yield* stage(three, "three " + key)
        const calls = [three, one, erase, three, one, ...(round % 2 ? [end, end] : [])]
        yield* Effect.forEach(calls, settle, { concurrency: "unbounded" })
        expect(yield* last(three)).toBe(base + (round % 2 ? 4 : 3))
        const { live, staged } = yield* read
        expect(live.includes("three " + key)).toBe(round % 2 === 0)
        expect(live.includes("one " + key)).toBe(false)
        expect(staged).toBe(0)
      }
    }).pipe(Effect.provide(database({ prefix: "lesson" }))),
  30_000,
)

it.live(
  "the lesson's store keeps the newest code and the newest receipt in every order of the calls",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const calls = yield* admitted
      expect(calls.map(({ _tag, order }) => _tag + " " + order)).toEqual([
        "Publish 1",
        "Acknowledge 2",
        "Acknowledge 3",
        "Publish 4",
      ])
      const { stage, read } = yield* tables
      for (const late of permutations(calls)) {
        for (const name of ["codes", "receipts"]) yield* sql`DELETE FROM ${sql(name)}`
        yield* stage(calls[0]!, "first")
        yield* stage(calls[3]!, "second")
        for (const call of [...late, ...late]) yield* settle(call)
        expect(yield* read).toEqual({ live: ["second"], staged: 0 })
        const receipts = yield* sql<{ receipt: string }>`SELECT receipt FROM receipts`
        expect(receipts.map((row) => row.receipt)).toEqual(['"west"'])
      }
    }).pipe(Effect.provide(database({ prefix: "lesson" }))),
  30_000,
)
