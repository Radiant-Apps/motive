import { expect, it } from "@effect/vitest"
import { Effect, Fiber, Layer, Option, Queue, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory, IDBObjectStore } from "fake-indexeddb"
import { afterEach, beforeEach, vi } from "vitest"
import { Activity, Migration, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, type Snapshot } from "@radiantops/motive/driver"
import { BrowserInspect, BrowserMigration, BrowserStatechartEngine } from "../src/index.js"
import {
  IndexedDbDatabase,
  IndexedDbStorage,
  IndexedDbStorageService,
  type Grant,
  type StepCommitInput,
} from "../src/internal.js"

// What each step hands to IndexedDB.
const spies = () => ({
  put: vi.spyOn(IDBObjectStore.prototype, "put"),
  add: vi.spyOn(IDBObjectStore.prototype, "add"),
  delete: vi.spyOn(IDBObjectStore.prototype, "delete"),
})
let calls: ReturnType<typeof spies>
beforeEach(() => {
  calls = spies()
})
afterEach(() => {
  vi.restoreAllMocks()
})
const stores = (operation: keyof typeof calls) =>
  calls[operation].mock.contexts.map((store) => (store instanceof IDBObjectStore ? store.name : ""))
const written = (name: string) =>
  (["put", "add", "delete"] as const).flatMap((o) => stores(o).flatMap((s) => (s === name ? [o] : [])))

const config = () => ({ database: "letters", namespace: "desk", indexedDB: new IDBFactory() })
const letter = "Dear reader. ".repeat(400)
const reply = "Dear writer. ".repeat(400)

const Count = Schema.TaggedStruct("Count", {})
const Write = Schema.TaggedStruct("Write", { text: Schema.String })
const Send = Schema.TaggedStruct("Send", {})
const Reminder = Timer.relative("Reminder")
const rules = Rules.of<typeof Letter>()
class Letter extends State.Compound<Letter>()("Letter", { n: Schema.Int }) {
  static states = States.make(() => [Draft, Sent])
  static rules = rules(this, ({ on }) => [on(Count).update(Letter, ({ state }) => ({ n: state.n + 1 }))])
}
class Draft extends State.Atomic<Draft>()("Draft", { text: Schema.String }) {
  static rules = rules(this, ({ on }) => [
    on(Write).update(Draft, ({ event }) => ({ text: event.text })),
    on(Send, Sent, ({ state }) => ({ text: state.text })),
  ])
}
class Sent extends State.Atomic<Sent>()("Sent", {
  text: Schema.String,
  reminded: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder),
    on(Reminder.Done).update(Sent, () => ({ reminded: true })),
  ])
}
const letters = Statechart.make(Letter, {
  input: Schema.String,
  init: ({ input }) => [new Letter({ n: 0 }), new Draft({ text: input })],
  accepts: [Count, Write, Send],
})
const target = { chartName: letters.name, instanceId: "42" }
const worker = (options: IndexedDbStorage.LayerOptions) =>
  BrowserStatechartEngine.layer(letters.toLayer({ timers: { Reminder: () => 1000 } }), {
    beforeReady: Effect.void,
  }).pipe(Layer.provideMerge(IndexedDbStorage.layer(options)))
const begin = (instanceId: string, input: string) =>
  Effect.flatMap(Engine.StatechartEngine, (engine) =>
    engine.start(letters.name, instanceId, Engine.StartInput.make({ input })),
  )
const send = (event: { readonly _tag: string; readonly text?: string }) =>
  Effect.gen(function* () {
    vi.clearAllMocks()
    yield* (yield* Engine.StatechartEngine).send(letters.name, "42", event)
  })
const text = Effect.gen(function* () {
  const frame = yield* (yield* Engine.StatechartEngine).snapshot(letters.name, "42")
  return Option.getOrUndefined(
    Option.orElse(
      Option.map(frame.at(Draft), (s) => s.text),
      () => Option.map(frame.at(Sent), (s) => s.text),
    ),
  )
})

it.effect("writes a large field when its value changes, and the chart's description once", () =>
  Effect.gen(function* () {
    yield* begin("42", letter)
    expect([written("head_fields"), written("manifests")]).toEqual([["put"], ["put"]])
    yield* send({ _tag: "Count" })
    expect([stores("put"), stores("add"), stores("delete")]).toEqual([["heads"], ["steps"], []])
    const saved = [...calls.put.mock.calls, ...calls.add.mock.calls].map(
      ([row]) => JSON.stringify(row).length,
    )
    expect(saved.reduce((a, b) => a + b)).toBeLessThan(2000)
    // The next state carries the same text, so only its place changes.
    yield* send({ _tag: "Write", text: reply })
    expect(written("head_fields")).toEqual(["put", "delete"])
    yield* send({ _tag: "Send" })
    expect([written("heads"), written("head_fields")]).toEqual([["put"], []])
    expect(yield* text).toBe(reply)
    vi.clearAllMocks()
    yield* begin("43", letter)
    expect([written("head_fields"), written("manifests")]).toEqual([["put"], []])
    yield* (yield* IndexedDbStorageService).validate
  }).pipe(Effect.provide(worker(config()))),
)

it.effect("keeps a field that becomes small in the head", () =>
  Effect.gen(function* () {
    yield* begin("42", letter)
    yield* send({ _tag: "Write", text: "Bye." })
    expect(written("head_fields")).toEqual(["delete"])
    expect(yield* text).toBe("Bye.")
    yield* send({ _tag: "Write", text: letter })
    expect(written("head_fields")).toEqual(["put"])
    expect(yield* text).toBe(letter)
  }).pipe(Effect.provide(worker(config()))),
)

it.effect("the next worker finds the fields, the history and the work that is due", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0)
    const options = config()
    const history = Effect.gen(function* () {
      const { entries } = yield* (yield* Engine.StatechartEngine).timeline(letters.name, "42")
      return entries.map((entry) => JSON.stringify(entry.snapshot))
    })
    const before = yield* Effect.gen(function* () {
      yield* begin("42", letter)
      for (const event of [{ _tag: "Write", text: reply }, { _tag: "Count" }, { _tag: "Send" }])
        yield* send(event)
      return yield* history
    }).pipe(Effect.provide(worker(options), { local: true }))
    expect(before.map((saved) => [saved.includes(letter), saved.includes(reply)])).toEqual([
      [true, false],
      [false, true],
      [false, true],
      [false, true],
    ])
    yield* Effect.gen(function* () {
      expect(yield* text).toBe(reply)
      expect(yield* history).toEqual(before)
      const inspected = yield* (yield* BrowserInspect).headCheckpoint(target)
      const { states } = Option.getOrThrow(inspected).head
      expect(Object.values(yield* Schema.decodeUnknownEffect(Schema.JsonObject)(states))).toContainEqual(
        expect.objectContaining({ text: reply, reminded: false }),
      )
      const engine = yield* Engine.StatechartEngine
      yield* TestClock.adjust(1000)
      const sent = engine
        .snapshot(letters.name, "42")
        .pipe(Effect.map((frame) => Option.getOrThrow(frame.at(Sent))))
      while (!(yield* sent).reminded) yield* TestClock.adjust(1)
      expect((yield* sent).text).toBe(reply)
    }).pipe(Effect.provide(worker(options), { local: true }))
  }),
)

for (const [size, words] of [
  ["one value", 500],
  ["several pieces", 9000],
] as const)
  it.effect("keeps emoji that share half of their code when the text is saved as " + size, () =>
    Effect.gen(function* () {
      const options = config()
      // The second shares its first half with the first, and its other half with the third.
      const texts = ["\u{1f328}", "\u{1f329}", "\u{1f729}"].map(
        (emoji) => "rain ".repeat(words) + emoji + " wind".repeat(words),
      )
      yield* Effect.gen(function* () {
        yield* begin("42", texts[0]!)
        for (const text of texts.slice(1)) {
          yield* send({ _tag: "Write", text })
          // Only half of the emoji changed, so that is what the history has.
          const half = text === texts[1] ? "\\udf28" : "\\ud83c"
          expect(JSON.stringify(calls.add.mock.calls)).toContain(half)
        }
      }).pipe(Effect.provide(worker(options), { local: true }))
      yield* Effect.gen(function* () {
        expect(yield* text).toBe(texts[2])
        const { entries } = yield* (yield* Engine.StatechartEngine).timeline(letters.name, "42")
        for (const [i, text] of texts.entries())
          expect(entries[i]!.snapshot).toMatchObject({ facets: { Draft: { text } } })
        yield* (yield* IndexedDbStorageService).validate
      }).pipe(Effect.provide(worker(options), { local: true }))
    }),
  )

it.effect("migrates a machine from its separate fields and keeps the ones that stay the same", () =>
  Effect.gen(function* () {
    const migration = Migration.make({
      from: letters,
      to: letters,
      migrationId: "add-one",
      rejection: Schema.Never,
      migrate: (source) =>
        letters.restore({
          _tag: "Running",
          configuration: [
            new Letter({ n: Option.getOrThrow(source.snapshot.at(Letter)).n + 1 }),
            new Draft({ text: Option.getOrThrow(source.snapshot.at(Draft)).text }),
          ],
          dispositions: [],
        }),
    })
    yield* begin("42", letter)
    yield* begin("43", reply)
    vi.clearAllMocks()
    expect(yield* BrowserMigration.migrate({ declaration: migration, instanceId: "42" })).toMatchObject({
      _tag: "Migrated",
      seq: 2,
    })
    expect([written("heads").length, written("head_fields"), written("manifests")]).toEqual([1, [], []])
    expect(yield* text).toBe(letter)
    const tree = yield* BrowserMigration.migrateTree({
      declaration: migration,
      rootId: "43",
      child: () => Option.some(BrowserMigration.child(migration)),
    })
    expect(tree.committed).toHaveLength(1)
    const engine = yield* Engine.StatechartEngine
    const moved = yield* engine.snapshot(letters.name, "43")
    expect(Option.getOrThrow(moved.at(Draft)).text).toBe(reply)
  }).pipe(Effect.provide(worker(config()))),
)

// A family. Each member has its own copy of a text.
const Texts = Schema.Record(Schema.String, Schema.String)
const Fill = Schema.TaggedStruct("Fill", { texts: Texts })
const Reopen = Schema.TaggedStruct("Reopen", { texts: Texts })
const Copy = Activity.make("Copy", {
  input: Schema.Struct({ text: Schema.String }),
  success: Schema.Never,
  sends: [Count],
})
const Copies = Copy.each("Copies")
const shelfRules = Rules.of<typeof Shelf>()
class Shelf extends State.Atomic<Shelf>()("Shelf", { texts: Texts }) {
  static rules = shelfRules(this, ({ invoke, on }) => [
    invoke(
      Copies,
      ({ state }) => new Map(Object.entries(state.texts).map(([key, text]) => [key, { text }] as const)),
    ),
    on(Copies.MemberError),
    on(Count),
    on(Fill).update(Shelf, ({ event }) => ({ texts: event.texts })),
    on(Reopen, Shelf, ({ event }) => ({ texts: event.texts })).reenter(),
  ])
}
const shelves = Statechart.make(Shelf, {
  input: Texts,
  init: ({ input }) => [new Shelf({ texts: input })],
  accepts: [Fill, Reopen],
})

it.effect("a family member writes only what changed, and history has its old values", () =>
  Effect.gen(function* () {
    const options = config()
    const bell = yield* Queue.unbounded<void>()
    const rung = yield* Queue.unbounded<void>()
    const shelfWorker = BrowserStatechartEngine.layer(
      shelves.toLayer({
        activities: {
          Copy: ({ send }) =>
            Queue.take(bell).pipe(
              Effect.andThen(send(Count.make({}))),
              Effect.andThen(Queue.offer(rung, undefined)),
              Effect.forever,
            ),
        },
      }),
      { beforeReady: Effect.void },
    ).pipe(Layer.provideMerge(IndexedDbStorage.layer(options)))
    const texts = (frame: Snapshot.Frame) =>
      Object.fromEntries(
        Object.values(frame.facets.work).flatMap((cohort) =>
          Object.values(cohort.rows).map((member) => [member.key, member.input]),
        ),
      )
    const two = { a: { text: letter }, b: { text: reply } }
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const shelf = (event: { readonly _tag: string; readonly texts: typeof Texts.Type }) =>
        Effect.suspend(() => {
          vi.clearAllMocks()
          return engine.send(shelves.name, "1", event)
        })
      yield* engine.start(shelves.name, "1", Engine.StartInput.make({ input: { a: letter, b: reply } }))
      expect(written("member_fields")).toEqual(["put", "put"])
      vi.clearAllMocks()
      yield* Queue.offer(bell, undefined)
      yield* Queue.take(rung)
      expect([written("members"), written("member_fields")]).toEqual([["put"], []])
      const steps = calls.add.mock.calls.map(([row]) => JSON.stringify(row))
      expect(steps.filter((row) => row.includes("undoJson")).map((row) => row.length < 2000)).toEqual([
        true,
      ])

      // The same keys with new members. The first time, their texts stay the same.
      yield* shelf({ _tag: "Reopen", texts: { a: letter, b: reply } })
      expect([written("members"), written("member_fields")]).toEqual([["put", "put"], []])
      yield* shelf({ _tag: "Reopen", texts: { a: reply, b: reply } })
      expect(written("member_fields")).toEqual(["put", "delete"])
      expect(yield* raw(options, "member_fields")).toHaveLength(2)

      yield* shelf({ _tag: "Fill", texts: { b: reply } })
      expect([written("members"), written("member_fields")]).toEqual([["delete"], ["delete"]])
      expect(yield* raw(options, "members")).toHaveLength(1)
      expect(yield* raw(options, "member_fields")).toHaveLength(1)
      yield* (yield* IndexedDbStorageService).validate
    }).pipe(Effect.provide(shelfWorker, { local: true }))

    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      expect(texts(yield* engine.snapshot(shelves.name, "1"))).toEqual({ b: { text: reply } })
      const history = yield* engine
        .changes(shelves.name, "1", { after: { seq: 1 } })
        .pipe(Stream.take(4), Stream.runCollect)
      expect(history.map(({ snapshot }) => [snapshot.seq, texts(snapshot)])).toEqual([
        [2, two],
        [3, two],
        [4, { a: { text: reply }, b: { text: reply } }],
        [5, { b: { text: reply } }],
      ])
      const target = { chartName: shelves.name, instanceId: "1" }
      const [member] = yield* (yield* BrowserInspect).members(target)
      expect(member!.member).toMatchObject({ key: "b", input: { text: reply } })
    }).pipe(Effect.provide(shelfWorker, { local: true }))
  }),
)

const Enclosed = letters.as("Enclosed")
const officeRules = Rules.of<typeof Office>()
class Office extends State.Atomic<Office>()("Office") {
  static rules = officeRules(this, ({ invoke, spawn, on }) => [
    invoke(Copies, () => new Map([["a", { text: letter }] as const])),
    on(Copies.MemberError),
    on(Count),
    spawn(Enclosed, () => letter),
  ])
}
const office = Statechart.make(Office)
class Elsewhere extends State.Atomic<Elsewhere>()("Office", { place: Schema.String }) {}
const elsewhere = Statechart.make(Elsewhere, {
  input: Schema.String,
  init: ({ input }) => [new Elsewhere({ place: input })],
})
it.effect("a damaged root or another source chart stops the upgrade of a tree before anything moves", () =>
  Effect.gen(function* () {
    const options = config()
    const moveLetter = Migration.make({
      from: letters,
      to: letters,
      migrationId: "letter-2",
      rejection: Schema.Never,
      migrate: () =>
        letters.restore({
          _tag: "Running",
          configuration: [new Letter({ n: 9 }), new Draft({ text: reply })],
          dispositions: [],
        }),
    })
    const moveOffice = Migration.make({
      from: office,
      to: office,
      migrationId: "office-2",
      rejection: Schema.Never,
      migrate: (source) =>
        office.restore({
          _tag: "Running",
          configuration: [new Office()],
          dispositions: [
            Migration.retain(Option.getOrThrow(source.child(Enclosed)), Enclosed),
            Migration.retain(Option.getOrThrow(source.activity(Copies, "a")), Copies),
          ],
        }),
    })
    yield* Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      yield* (yield* Engine.StatechartEngine).start(office.name, "1")
      const child = Effect.map(
        store.migration!.family({ chartName: office.name, instanceId: "1" }),
        ({ heads }) => heads.find((head) => head.chartName === letters.name),
      )
      while (!(yield* child)?.seq) yield* TestClock.adjust(1)
      const tree = { rootId: "1", child: () => Option.some(BrowserMigration.child(moveLetter)) }
      const upgrade = BrowserMigration.migrateTree({ ...tree, declaration: moveOffice })
      // A large value, a small value and the state of the root, each read by another part of the check.
      for (const [name, column, from, to] of [
        ["member_fields", "valueJson", "Dear", "Near"],
        ["members", "bodyJson", '"attempt"', '"atempt"'],
        ["heads", "bodyJson", '"_tag"', '"_tg"'],
      ] as const) {
        const rows = yield* raw(options, name, (store, saved) => {
          for (const row of saved)
            if (row["chartName"] === office.name)
              store.put({ ...row, [column]: String(row[column]).replaceAll(from, to) })
        })
        expect(rows.filter((row) => String(row[column]).includes(from))).not.toEqual([])
        expect(yield* Effect.flip(upgrade)).toMatchObject({ chartName: office.name })
        expect((yield* child)?.seq).toBe(1)
        yield* raw(options, name, (store) => {
          for (const row of rows) store.put(row)
        })
      }
      const moveElsewhere = Migration.make({
        from: elsewhere,
        to: office,
        migrationId: "office-2",
        rejection: Schema.Never,
        migrate: () => office.restore({ _tag: "Running", configuration: [new Office()] }),
      })
      expect(
        yield* Effect.flip(BrowserMigration.migrateTree({ ...tree, declaration: moveElsewhere })),
      ).toMatchObject({ chartName: office.name })
      expect((yield* child)?.seq).toBe(1)
      expect((yield* upgrade).committed.map((moved) => moved.chartName)).toEqual([
        letters.name,
        office.name,
      ])
    }).pipe(
      Effect.provide(
        BrowserStatechartEngine.layer(
          Layer.mergeAll(
            office.toLayer({ activities: { Copy: () => Effect.never } }),
            letters.toLayer({ timers: { Reminder: () => 1000 } }),
          ),
          { beforeReady: Effect.void },
        ).pipe(Layer.provideMerge(IndexedDbStorage.layer(options))),
      ),
    )
  }),
)

// The store by itself.
const state = (name: string, text: string, n = 0) =>
  JSON.stringify({ status: "Running", states: { [name]: { text, n } } })
function commit(
  grant: Grant,
  seq: number,
  headJson: string,
  extra: Partial<StepCommitInput> = {},
): StepCommitInput {
  const { chartName, instanceId, epoch } = grant
  return {
    target: { chartName, instanceId },
    epoch,
    previousSeq: seq - 1,
    status: "running",
    headJson,
    ...(seq === 1 && { lineageJson: '{"name":"Letter"}' }),
    through: seq,
    step: {
      chartName,
      instanceId,
      seq,
      occurredAt: seq,
      eventJson: "{}",
      provenanceJson: "{}",
      traceJson: "[]",
      undoJson: "{}",
    },
    putMembers: [],
    removeMembers: [],
    ...extra,
  }
}
const member = (memberKey: string, text: string) => ({
  mountId: "copies",
  memberKey,
  memberJson: JSON.stringify({ ref: memberKey, input: { text } }),
})
type Row = Record<string, string>
/** Read all rows of a store, and change them behind the engine's back. */
const raw = (
  options: IndexedDbDatabase.Options,
  store: string,
  change?: (rows: IDBObjectStore, saved: readonly Row[]) => void,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* IndexedDbDatabase.openExisting(options)
      return yield* IndexedDbDatabase.transaction(
        handle,
        [store],
        "readwrite",
        "strict",
        function* (tx): IndexedDbDatabase.Program<readonly Row[]> {
          const rows = tx.objectStore(store)
          const saved: readonly Row[] = yield* IndexedDbDatabase.request(rows.getAll())
          change?.(rows, saved)
          return saved
        },
        (cause) => IndexedDbDatabase.accessError(options, "fixture", "Failed", cause),
      )
    }),
  )

it.effect("a step that cannot be saved leaves the fields of the last one", () =>
  Effect.gen(function* () {
    const options = config()
    const store = yield* IndexedDbStorage.make(options)
    const grant = yield* store.reserve(target)
    const saved = Effect.gen(function* () {
      return {
        head: { ...(yield* store.head(target)), epoch: 0 },
        fields: yield* raw(options, "head_fields"),
        members: yield* store.members(target),
        memberFields: yield* raw(options, "member_fields"),
      }
    })
    yield* store.commitStep(
      commit(grant, 1, state("Draft", letter), { putMembers: [member("a", letter), member("b", letter)] }),
    )
    const first = yield* saved
    const next = commit(grant, 2, state("Draft", reply), {
      removeMembers: [member("a", "")],
      putMembers: [member("b", reply)],
    })
    const unchanged = Effect.gen(function* () {
      expect(yield* saved).toEqual(first)
      yield* store.validate
    })

    // A row that already exists aborts the transaction after the fields were replaced.
    yield* raw(options, "steps", (steps) => steps.add({ ...next.step, namespace: options.namespace }))
    expect(yield* Effect.flip(store.commitStep(next))).toMatchObject({
      _tag: "StorageError",
      phase: "BeforeCommit",
    })
    yield* unchanged
    yield* raw(options, "steps", (steps) =>
      steps.delete([options.namespace, target.chartName, target.instanceId, 2]),
    )

    // The disk is full. The step works once there is room.
    vi.clearAllMocks()
    calls.add.mockImplementationOnce(() => {
      throw new DOMException("No room", "QuotaExceededError")
    })
    expect(yield* Effect.flip(store.commitStep(next))).toMatchObject({
      _tag: "StorageError",
      phase: "BeforeCommit",
    })
    expect([written("head_fields"), written("member_fields")]).toEqual([
      ["put", "delete"],
      ["put", "delete", "delete"],
    ])
    yield* unchanged

    const fiber = yield* Effect.forkChild(store.commitStep(next), { startImmediately: true })
    yield* Fiber.interrupt(fiber)
    yield* unchanged

    // A new worker takes the machine over. The old one can no longer touch its fields.
    const second = yield* store.reserve(target)
    expect(second.epoch).toBe(2)
    expect(yield* Effect.flip(store.commitStep(next))).toMatchObject({ operation: "StaleEpochOrSequence" })
    yield* unchanged
    yield* store.commitStep({ ...next, epoch: second.epoch })
    const last = yield* saved
    expect(last.head).toMatchObject({ headJson: state("Draft", reply) })
    expect(last.members).toEqual([{ ...target, ...member("b", reply) }])
    expect([last.fields.length, last.memberFields.length]).toEqual([1, 1])
    yield* store.validate
  }),
)

it.effect("parks and resolves a machine without touching its fields", () =>
  Effect.gen(function* () {
    const options = config()
    const store = yield* IndexedDbStorage.make(options)
    const grant = yield* store.reserve(target)
    const headJson = JSON.stringify({ status: "Done", result: letter, states: {} })
    yield* store.commitStep(commit(grant, 1, headJson, { status: "done" }))
    vi.clearAllMocks()
    const incident = { ...target, incidentId: "stuck" }
    yield* store.commitPark({
      target,
      epoch: grant.epoch,
      incident: { ...incident, seq: 1, occurredAt: 2, causeJson: "[]" },
      duties: [],
    })
    expect(yield* store.head(target)).toMatchObject({ status: "parked", headJson })
    yield* store.setResolving(target, grant.epoch, "stuck", "again", true)
    expect(yield* store.head(target)).toMatchObject({ status: "done", headJson })
    expect(written("head_fields")).toEqual([])
  }),
)

it.effect(
  "migrates a tree beside a damaged machine, and the next start repairs a changed description",
  () =>
    Effect.gen(function* () {
      const options = config()
      const migration = Migration.make({
        from: letters,
        to: letters,
        migrationId: "rewrite",
        rejection: Schema.Never,
        migrate: () =>
          letters.restore({
            _tag: "Running",
            configuration: [new Letter({ n: 9 }), new Draft({ text: reply })],
            dispositions: [],
          }),
      })
      const move = (rootId: string) =>
        BrowserMigration.migrateTree({ declaration: migration, rootId, child: BrowserMigration.noChildren })
      yield* Effect.gen(function* () {
        yield* begin("42", letter)
        yield* begin("43", reply)
        yield* raw(options, "head_fields", (rows, saved) => {
          const { namespace, chartName, instanceId, digest } = saved.find((f) => f["instanceId"] === "43")!
          rows.delete([namespace!, chartName!, instanceId!, digest!])
        })
        expect((yield* move("42")).committed).toHaveLength(1)
        expect(yield* text).toBe(reply)
        const refused = { _tag: "StorageError", operation: "InvalidCheckpointFields", instanceId: "43" }
        expect(yield* Effect.flip(move("43"))).toMatchObject(refused)

        yield* raw(options, "manifests", (rows, [row]) => rows.put({ ...row, manifestJson: "{}" }))
        expect(yield* Effect.flip(text)).toMatchObject({ operation: "InvalidCheckpointFields" })
        yield* begin("44", letter)
        expect(yield* text).toBe(reply)
      }).pipe(Effect.provide(worker(options)))
    }),
)

const damage: Record<string, readonly [store: string, change: (rows: IDBObjectStore, row: Row) => void]> = {
  "a missing field": [
    "head_fields",
    (rows, row) => rows.delete([row["namespace"]!, row["chartName"]!, row["instanceId"]!, row["digest"]!]),
  ],
  "a changed field": ["head_fields", (rows, row) => rows.put({ ...row, valueJson: '"Dear stranger."' })],
  "an index that names no field": ["heads", (rows, row) => rows.put({ ...row, fieldsJson: "[]" })],
  "an index with a wrong place": [
    "heads",
    (rows, row) => rows.put({ ...row, fieldsJson: row["fieldsJson"]!.replace("Draft", "Sent") }),
  ],
  "an index that is not JSON": ["heads", (rows, row) => rows.put({ ...row, fieldsJson: "[" })],
  "a changed description": [
    "manifests",
    (rows, row) => rows.put({ ...row, manifestJson: '{"name":"Postcard"}' }),
  ],
  "a missing description": ["manifests", (rows, row) => rows.delete([row["namespace"]!, row["digest"]!])],
}
for (const [name, [table, change]] of Object.entries(damage))
  it.effect(`notices ${name} and leaves other machines alone`, () =>
    Effect.gen(function* () {
      const options = config()
      const store = yield* IndexedDbStorage.make(options)
      const other = { ...target, instanceId: "other" }
      yield* store.commitStep(commit(yield* store.reserve(target), 1, state("Draft", letter)))
      const [saved] = yield* raw(options, table)
      yield* store.commitStep({
        ...commit(yield* store.reserve(other), 1, state("Draft", reply)),
        lineageJson: '{"name":"Letter","version":2}',
      })
      yield* store.validate
      yield* raw(options, table, (rows) => change(rows, saved!))
      const refused = {
        _tag: "StorageError",
        operation: "InvalidCheckpointFields",
        phase: "Read",
        ...target,
      }
      expect(yield* Effect.flip(store.head(target))).toMatchObject(refused)
      expect(yield* Effect.flip(store.inspect.headCheckpoint(target))).toMatchObject(refused)
      expect(yield* Effect.flip(store.migration!.current(target, "move"))).toMatchObject(refused)
      expect(yield* Effect.flip(store.validate)).toMatchObject({ _tag: "IndexedDbStoreShapeError" })
      expect((yield* store.head(other))?.headJson).toBe(state("Draft", reply))
      expect(
        yield* store.inspect.instancesByStatus({ chartName: target.chartName, status: "running" }),
      ).toHaveLength(2)
      expect((yield* store.reserve(target)).epoch).toBe(2)
    }),
  )

const memberDamage: typeof damage = {
  "a missing field": [
    "member_fields",
    (rows, row) =>
      rows.delete(
        ["namespace", "chartName", "instanceId", "mountId", "memberKey", "digest"].map((k) => row[k]!),
      ),
  ],
  "a changed field": ["member_fields", (rows, row) => rows.put({ ...row, valueJson: '"Dear stranger."' })],
  "an index with a wrong place": [
    "members",
    (rows, row) => rows.put({ ...row, fieldsJson: row["fieldsJson"]!.replace("input", "exit") }),
  ],
}
for (const [name, [table, change]] of Object.entries(memberDamage))
  it.effect(`notices ${name} of a family member and leaves other machines alone`, () =>
    Effect.gen(function* () {
      const options = config()
      const store = yield* IndexedDbStorage.make(options)
      const other = { ...target, instanceId: "other" }
      const putMembers = [member("a", letter), member("b", "short"), member("c", reply)]
      for (const who of [target, other])
        yield* store.commitStep(commit(yield* store.reserve(who), 1, state("Draft", ""), { putMembers }))
      yield* store.validate
      expect(yield* store.members(target)).toEqual(putMembers.map((row) => ({ ...target, ...row })))
      yield* raw(options, table, (rows, saved) => change(rows, saved[0]!))
      const refused = {
        _tag: "StorageError",
        operation: "InvalidCheckpointFields",
        phase: "Read",
        ...target,
      }
      expect(yield* Effect.flip(store.members(target))).toMatchObject(refused)
      expect(yield* Effect.flip(store.inspect.members(target))).toMatchObject(refused)
      expect(yield* Effect.flip(store.validate)).toMatchObject({ _tag: "IndexedDbStoreShapeError" })
      expect(yield* store.members(other)).toEqual(putMembers.map((row) => ({ ...other, ...row })))
    }),
  )
