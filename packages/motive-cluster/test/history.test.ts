import { Cause, Effect, Exit, Layer, Option, Schema, Stream } from "effect"
import { Statement } from "effect/sql"
import { expect, it } from "vitest"
import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage, rawSteps, StatechartStorage } from "@radiantops/motive-storage/internal"
import { database, pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { makeReads } from "../src/Reads.js"
import { Registry } from "../src/Runtime.js"
import { Watch } from "../src/Watch.js"

const Next = Schema.TaggedStruct("Next", {})
const rules = Rules.of<typeof Pair>()
class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [Counter, Witness])
}
class Counter extends State.Atomic<Counter>()("Counter", {
  box: Schema.Struct({
    counts: Schema.Array(Schema.Int),
    detail: Schema.Struct({ n: Schema.FiniteFromString }),
  }).pipe(Schema.withConstructorDefault(Effect.succeed({ counts: [0], detail: { n: 0 } }))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Next).update(Counter, ({ state }) => {
      const n = state.box.detail.n + 1
      return { box: { counts: n % 2 ? [n, n + 1] : [n], detail: { n } } }
    }),
  ])
}
class Witness extends State.Atomic<Witness>()("Witness") {}
const chart = Statechart.make(Pair, { accepts: [Next] })
const target = { chartName: chart.name, instanceId: "test" }
const { chartName, instanceId } = target
const live = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c" }).pipe(
    Layer.provideMerge(database({ prefix, stepRetention: "all" })),
  )
const start = (steps: number) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const store = yield* driverStorage
    const reg = yield* chart.registration()
    yield* engine.register(reg)
    yield* engine.start(chartName, instanceId)
    const next = engine.send(chartName, instanceId, Next.make({}))
    for (let i = 1; i < steps; i++) yield* next
    return { engine, store, reg, next }
  })
function failure<A, E>(body: Effect.Effect<A, E>) {
  return Effect.gen(function* () {
    const exit = yield* Effect.exit(body)
    if (!Exit.isFailure(exit)) throw new Error("Expected a typed failure")
    expect(exit.cause.reasons.map((r) => r._tag)).toEqual(["Fail"])
    return exit.cause.reasons.find(Cause.isFailReason)!.error
  })
}
it("separates nested facets across a 128-row fetch and detects a hole at the next page", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { engine, store } = yield* start(131)
      const { db } = store
      const { sql } = db
      const page = (fromSeq: number, limit: number) =>
        engine.timeline(chartName, instanceId, { fromSeq, limit })
      const full = yield* page(1, 131)
      expect(full.entries).toHaveLength(131)
      expect(full.next).toBe(132)
      for (const [n, step] of full.entries.entries()) {
        const one = yield* page(n + 1, 1)
        expect(step).toEqual(one.entries[0])
        expect(step.snapshot).toMatchObject({
          seq: n + 1,
          facets: {
            Counter: { box: { counts: n % 2 ? [n, n + 1] : [n], detail: { n: String(n) } } },
          },
        })
      }
      expect((yield* page(3, 2)).entries).toEqual(full.entries.slice(2, 4))
      yield* sql`DELETE FROM ${db.table("steps")} WHERE seq=3`
      for (const from of [1, 3])
        expect(yield* failure(page(from, 131))).toMatchObject({
          _tag: "CheckpointIncompatible",
          artifact: "History",
          phase: "Read",
          seq: 3,
        })
      expect(
        yield* failure(engine.changes(chartName, instanceId, { after: { seq: 2 } }).pipe(Stream.runHead)),
      ).toMatchObject({ _tag: "ChangesHistoryGap", expected: 3 })
      yield* sql`DELETE FROM ${db.table("steps")} WHERE seq<3`
      expect((yield* page(1, 2)).entries).toEqual(full.entries.slice(3, 5))
    }).pipe(Effect.provide(live("diary_page")), Effect.timeout("45 seconds")),
  )
}, 50000)

it("rejects malformed paths, unknown coordinates and invalid historical configurations before delivery", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { engine, store, reg } = yield* start(4)
        const { db } = store
        const { sql } = db
        const registry = new Registry(yield* Effect.scope)
        registry.register(reg)
        const { committed } = makeReads(store, registry, new Watch(db))
        const counter = reg.program.nodes.find((n) => n.ref === Counter)!
        const witness = reg.program.nodes.find((n) => n.ref === Witness)!
        const old = (yield* rawSteps(store.db, { ...target, fromSeq: 3, limit: 1 }))[0]!.undo_json
        const update = (undo: string) => sql`UPDATE ${db.table("steps")} SET undo_json=${undo} WHERE seq=3`
        const next = engine.changes(chartName, instanceId, { after: { seq: 1 } }).pipe(Stream.runHead)
        const broken = [
          { path: ["states"], value: {} },
          { path: ["states", witness.id] },
          { path: ["states", "absent"], value: { _tag: "Unknown" } },
          { path: ["states", counter.id, "box", "detail", "n"], value: "bad" },
          { path: ["providers", "foreign"], value: 1 },
          { path: ["unknown", "key"], value: 1 },
          { path: ["unknown"], value: 2 },
          { path: ["states", counter.id, "box", "counts", "length"], value: -1 },
          { path: "invalid", value: 1 },
        ]
        for (const delta of broken) {
          yield* update(JSON.stringify({ fields: [delta], removed: [], replaced: [], changed: [] }))
          const expected = { _tag: "CheckpointIncompatible", artifact: "History", phase: "Read", seq: 2 }
          expect(yield* failure(next)).toMatchObject(expected)
          expect(
            yield* failure(engine.timeline(chartName, instanceId, { fromSeq: 2, limit: 1 })),
          ).toMatchObject(expected)
          expect(yield* failure(committed(target, 2))).toMatchObject({ ...expected, phase: "Reply" })
          expect((yield* engine.snapshot(chartName, instanceId)).seq).toBe(4)
        }
        yield* update(old)
        expect((yield* committed(target, 2)).snapshot.configuration).toEqual(["", "Counter", "Witness"])
      }).pipe(Effect.provide(live("diary_broken")), Effect.timeout("12 seconds")),
    ),
  )
}, 15000)

it("preserves SQL evidence and distinguishes read, rollback and already committed reply failures", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { engine, store, reg, next } = yield* start(2)
        const { db } = store
        const { sql } = db
        const ops = yield* Engine.StatechartOps
        const registry = new Registry(yield* Effect.scope)
        registry.register(reg)
        const { committed } = makeReads(store, registry, new Watch(db))
        const hidden = db.table("hidden")
        const sqlFault = { _tag: "StorageError", phase: "Read", evidence: [{ kind: "Fail", index: 0 }] }
        yield* sql`ALTER TABLE ${db.table("heads")} RENAME TO ${hidden}`
        expect(yield* failure(engine.snapshot(chartName, instanceId))).toMatchObject(sqlFault)
        expect(yield* failure(engine.timeline(chartName, instanceId))).toMatchObject(sqlFault)
        expect(yield* failure(ops.listParked(chartName))).toMatchObject(sqlFault)
        expect(yield* failure(committed(target, 2))).toMatchObject({ ...sqlFault, phase: "AfterCommit" })
        yield* sql`ALTER TABLE ${hidden} RENAME TO ${db.table("heads")}`
        yield* sql`ALTER TABLE ${db.table("park_dispositions")} RENAME TO ${hidden}`
        expect(yield* failure(ops.disposition(target, "absent"))).toMatchObject(sqlFault)
        yield* sql`ALTER TABLE ${hidden} RENAME TO ${db.table("park_dispositions")}`
        yield* sql`ALTER TABLE ${db.table("park_incidents")} RENAME TO ${hidden}`
        expect(yield* failure(ops.incident(target, "absent"))).toMatchObject(sqlFault)
        yield* sql`ALTER TABLE ${hidden} RENAME TO ${db.table("park_incidents")}`
        yield* sql`ALTER TABLE ${db.table("steps")} RENAME TO ${hidden}`
        expect(yield* failure(next)).toMatchObject({ ...sqlFault, phase: "BeforeCommit" })
        yield* sql`ALTER TABLE ${hidden} RENAME TO ${db.table("steps")}`
        expect((yield* engine.snapshot(chartName, instanceId)).seq).toBe(2)
        expect((yield* engine.timeline(chartName, instanceId)).entries).toHaveLength(2)
        expect(yield* next).toMatchObject({ outcome: "Handled", position: { seq: 3 } })
      }).pipe(Effect.provide(live("diary_sql")), Effect.timeout("8 seconds")),
    ),
  )
}, 12000)

it("restores a removed __proto__ map entry as an own property in history", async () => {
  const Clear = Schema.TaggedStruct("Clear", {})
  const initial = { ["__proto__"]: { n: 1 } }
  const book = Rules.of<typeof Bag>()
  class Bag extends State.Atomic<Bag>()("Bag", {
    map: Schema.Record(Schema.String, Schema.Struct({ n: Schema.Int })).pipe(
      Schema.withConstructorDefault(Effect.succeed(initial)),
    ),
  }) {
    static rules = book(this, ({ on }) => [on(Clear).update(Bag, () => ({ map: {} }))])
  }
  const bag = Statechart.make(Bag, { accepts: [Clear] })
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* bag.register()
      yield* engine.start(bag.name, "bag")
      yield* engine.send(bag.name, "bag", Clear.make({}))
      const page = yield* engine.timeline(bag.name, "bag", { fromSeq: 1 })
      expect(page.entries.map((e) => e.snapshot.facets)).toEqual(
        [initial, {}].map((map) => ({ "": { _tag: "Bag", map } })),
      )
    }).pipe(Effect.provide(live("diary_map"))),
  )
})

it("reuses the live machine's committed fields on its next decision", async () => {
  const book = Rules.of<typeof Doc>()
  class Doc extends State.Atomic<Doc>()("Doc", {
    text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("x".repeat(2048)))),
    n: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static rules = book(this, ({ on }) => [on(Next).update(Doc, ({ state }) => ({ n: state.n + 1 }))])
  }
  const doc = Statechart.make(Doc, { accepts: [Next] })
  const reads: string[] = []
  const capture = Statement.CurrentTransformer.of((statement) =>
    Effect.sync(() => {
      const query = statement.compile()[0]
      if (query.startsWith("SELECT") && query.includes("diary_live_head_fields")) reads.push(query)
      return statement
    }),
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* doc.register()
      yield* engine.start(doc.name, "one")
      reads.length = 0
      yield* engine.send(doc.name, "one", Next.make({}))
      expect(reads).toHaveLength(0)
      expect((yield* engine.snapshot(doc.name, "one")).seq).toBe(2)
      expect(reads).toHaveLength(1)
    }).pipe(
      Effect.provide(live("diary_live")),
      Effect.provideService(Statement.CurrentTransformer, capture),
    ),
  )
})

it("rewinds through inline and detached values after the previous field was retired", async () => {
  const SetText = Schema.TaggedStruct("SetText", { text: Schema.String })
  const book = Rules.of<typeof Doc>()
  class Doc extends State.Atomic<Doc>()("Doc", {
    text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  }) {
    static rules = book(this, ({ on }) => [on(SetText).update(Doc, ({ event }) => ({ text: event.text }))])
  }
  const doc = Statechart.make(Doc, { accepts: [SetText] })
  const old = "x".repeat(10000)
  const edits = [old, old + "!", "a", old + "?"]
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* doc.register()
      yield* engine.start(doc.name, "one")
      for (const text of edits) yield* engine.send(doc.name, "one", SetText.make({ text }))
      const page = yield* engine.timeline(doc.name, "one", { fromSeq: 1, limit: 5 })
      expect(page.entries.map((step) => step.snapshot.facets)).toEqual(
        ["", ...edits].map((text) => ({ "": { _tag: "Doc", text } })),
      )
      const store = yield* driverStorage
      expect(yield* store.db.sql`SELECT digest FROM diary_fields_head_fields`).toHaveLength(1)
      yield* store.db.sql`DELETE FROM diary_fields_steps`
      expect((yield* engine.snapshot(doc.name, "one")).seq).toBe(5)
    }).pipe(Effect.provide(live("diary_fields"))),
  )
})

it("counts steps beyond 32 bits and refuses the first one that a number cannot hold", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { engine, store, next } = yield* start(1)
      const { db } = store
      const { sql } = db
      const jump = (from: number, to: number) =>
        sql.batch(
          ["heads", "steps"].map((table) => sql`UPDATE ${db.table(table)} SET seq=${to} WHERE seq=${from}`),
        )
      const last = 2147483647
      yield* jump(1, last - 1)
      yield* next
      yield* next
      const key = { messageId: "once" }
      const once = engine.send(chartName, instanceId, Next.make({}), key)
      for (const reply of [yield* once, yield* once])
        expect(reply).toMatchObject({ outcome: "Handled", position: { seq: last + 2 } })
      const { entries } = yield* engine.timeline(chartName, instanceId, { fromSeq: last - 1 })
      expect(entries.map((entry) => entry.seq)).toEqual([last - 1, last, last + 1, last + 2])
      expect(entries.map((entry) => entry.snapshot.seq)).toEqual([last - 1, last, last + 1, last + 2])
      expect((yield* store.inspect.steps(target)).map((step) => step.seq)).toEqual(
        entries.map((e) => e.seq),
      )
      yield* jump(last + 2, Number.MAX_SAFE_INTEGER)
      expect(yield* failure(next)).toMatchObject({ _tag: "StepDefect", phase: "Decision" })
      expect((yield* store.head(target))?.seq).toBe(Number.MAX_SAFE_INTEGER)
    }).pipe(Effect.provide(live("diary_long")), Effect.timeout("20 seconds")),
  )
}, 25000)

const Rewrite = Schema.TaggedStruct("Rewrite", { text: Schema.String })
class Page extends State.Atomic<Page>()("Page", { text: Schema.String }) {
  static rules = Rules.of<typeof Page>()(this, ({ on }) => [
    on(Rewrite).update(Page, ({ event }) => ({ text: event.text })),
  ])
}
const book = Statechart.make(Page, {
  accepts: [Rewrite],
  input: Schema.String,
  init: ({ input }) => [new Page({ text: input })],
})
for (const [size, words] of [
  ["one value", 500],
  ["several pieces", 9000],
] as const)
  it(
    "keeps emoji that share half of their code when the text is saved as " + size,
    async () => {
      // The second shares its first half with the first, and its other half with the third.
      const texts = ["\u{1f328}", "\u{1f329}", "\u{1f729}"].map(
        (emoji) => "rain ".repeat(words) + emoji + " wind".repeat(words),
      )
      const prefix = "emoji_" + words
      const host = <A, E, R>(body: Effect.Effect<A, E, R>) =>
        Effect.provide(body, layerSingle({ clusterPrefix: prefix + "_c" }))
      await Effect.runPromise(
        Effect.gen(function* () {
          const before = yield* host(
            Effect.gen(function* () {
              const engine = yield* Engine.StatechartEngine
              yield* book.register()
              yield* engine.start(book.name, "one", Engine.StartInput.make({ input: texts[0]! }))
              for (const text of texts.slice(1))
                yield* engine.send(book.name, "one", Rewrite.make({ text }))
              return yield* engine.timeline(book.name, "one")
            }),
          )
          const { db } = yield* driverStorage
          const [, second, third] = yield* rawSteps(db, { chartName: book.name, instanceId: "one" })
          // Only half of each emoji changed, so that is what the history has.
          expect(second!.undo_json).toContain('"\\udf28"')
          expect(third!.undo_json).toContain('"\\ud83c"')
          yield* host(
            Effect.gen(function* () {
              const engine = yield* Engine.StatechartEngine
              yield* book.register()
              const frame = yield* engine.snapshot(book.name, "one")
              expect(Option.getOrThrow(frame.at(Page)).text).toBe(texts[2])
              const { entries } = yield* engine.timeline(book.name, "one")
              expect(entries).toEqual(before.entries)
              for (const [i, text] of texts.entries())
                expect(JSON.stringify(entries[i]!.snapshot)).toContain(text)
            }),
          )
        }).pipe(Effect.provide(database({ prefix, stepRetention: "all" })), Effect.timeout("10 seconds")),
      )
    },
    15000,
  )

it("rewinds a page of oversized steps with at most one extra history query", async () => {
  const prefix = "history_pieces"
  const storage = postgres
    ? StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize: 65536 }, { prefix })
    : database({ prefix })
  await Effect.runPromise(
    Effect.gen(function* () {
      const { engine, store } = yield* start(8)
      const page = engine.timeline(chartName, instanceId, { fromSeq: 1, limit: 8 })
      const original = yield* page
      yield* store.db
        .sql`UPDATE history_pieces_steps SET undo_json=undo_json || ${" ".repeat(70000)} WHERE seq>1`
      const queries: string[] = []
      const capture: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          const [text] = statement.compile()
          if (
            text.includes("history_pieces_steps") &&
            (text.includes("ORDER BY seq DESC") || text.includes("generate_series"))
          )
            queries.push(text)
          return statement
        })
      expect(yield* Effect.provideService(page, Statement.CurrentTransformer, capture)).toEqual(original)
      expect(queries).toHaveLength(postgres ? 2 : 1)
    }).pipe(
      Effect.provide(layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(storage))),
    ),
  )
})
