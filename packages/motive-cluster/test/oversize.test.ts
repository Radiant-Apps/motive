import { Effect, Exit, Layer, Logger, Schedule, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import {
  Activity,
  HistoryDefault,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import {
  StatechartMigration as SM,
  StatechartStorage,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { warnings } from "../../motive/test/message-release.js"
import { pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness } from "../src/index.js"

const operation = "PostgresCheckpointExceedsMaxMessageSize"
const refusal = [{ kind: "Fail", index: 0, operation }]
const maxMessageSize = 65536
const database = (prefix: string) =>
  StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize }, { prefix })
const runner = (prefix: string) =>
  layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
    Layer.provideMerge(database(prefix)),
  )
// Long enough that one of its sixteen pieces exceeds the limit.
const large = () => "private-content".repeat(80_000)
const original = "saved".repeat(800)
const saved = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(original)))
const text = Schema.optionalKey(Schema.String)
const Grow = Schema.TaggedStruct("Grow", {})
const Ping = Schema.TaggedStruct("Ping", {})
const inboxRules = Rules.of<typeof Inbox>()
class Inbox extends State.Atomic<Inbox>()("Inbox", { text }) {
  static rules = inboxRules(this, ({ on }) => [on(Grow).update(Inbox, () => ({ text: large() })), on(Ping)])
}
const inbox = Statechart.make(Inbox, { accepts: [Grow, Ping] })
const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, until: (value: A) => boolean) =>
  read.pipe(Effect.repeat({ until, schedule: Schedule.spaced(20) }), Effect.timeout("8 seconds"))

it.runIf(postgres)(
  "parks one oversized Activity delivery until an operator retries or interrupts it",
  async () => {
    const Fetch = Activity.make("Fetch", { success: Schema.Void })
    const rules = Rules.of<typeof File>()
    class File extends State.Atomic<File>()("File", { text: saved }) {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(Fetch),
        on(Fetch.Done).update(File, () => ({ text: large() })),
      ])
    }
    const file = Statechart.make(File)
    const target = { chartName: file.name, instanceId: "one" }
    const live = layerSingle({ clusterPrefix: "mc_file_c", recoveryIntervalMillis: 50 })
    let runs = 0
    const register = file.register({
      activities: {
        Fetch: () =>
          Effect.sync(() => {
            runs++
          }),
      },
    })
    const { messages, logger } = warnings(operation)
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* driverStorage
        const fields = store.db.sql`SELECT value_json FROM mc_file_head_fields`
        const check = Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* inbox.register()
          const scan = (yield* RecoveryReadiness).awaitReady
          for (let i = 0; i < 3; i++) {
            yield* scan
            expect((yield* engine.send(inbox.name, "healthy", Ping.make({}))).outcome).toBe("Handled")
          }
          expect(runs).toBe(1)
          expect(yield* store.head(target)).toMatchObject({ seq: 1, status: "parked" })
          expect(yield* fields).toEqual([{ value_json: JSON.stringify(original) }])
          expect(yield* store.duties.list(target)).toMatchObject([
            { kind: "Activity", status: "failed", attempts: 1 },
          ])
        })
        const incident = yield* Effect.gen(function* () {
          yield* register
          yield* (yield* Engine.StatechartEngine).start(file.name, target.instanceId)
          const [first] = yield* eventually(
            (yield* Engine.StatechartOps).listParked(file.name),
            (items) => !!items.length || runs > 1,
          )
          yield* check
          return first!.incidentId
        }).pipe(Effect.provide(live, { local: true }))
        yield* Effect.gen(function* () {
          const ops = yield* Engine.StatechartOps
          yield* register
          yield* check
          const recorded = yield* ops.incident(target, incident)
          expect(recorded?.cause).toEqual(refusal)
          expect(recorded?.duties[0]?.failure).toEqual(refusal)
          expect(messages).toHaveLength(1)
          expect(messages[0]).toContain("File")
          expect(messages[0]).toContain("one")
          expect(messages[0]).toContain("text")
          expect(messages[0]).toContain(String(maxMessageSize))
          expect(messages[0]).not.toContain("private-content")
          const request = { target, expectedIncidentId: incident, requestId: "again" }
          yield* ops.redriveParked(request)
          yield* eventually(ops.disposition(target, "again"), (d) => d?.outcome === "StillParked")
          expect(runs).toBe(2)
          const [next] = yield* ops.listParked(file.name)
          expect(next!.incidentId).not.toBe(incident)
          expect(next!.duties).toMatchObject([{ kind: "Activity", state: "Failed", attempts: 2 }])
          expect((yield* store.head(target))?.head_json).toContain(original)
          expect(
            (yield* ops.interruptParked({ target, expectedIncidentId: next!.incidentId })).outcome,
          ).toBe("Interrupted")
          expect(yield* ops.listParked(file.name)).toEqual([])
          expect(yield* store.duties.list(target)).toEqual([])
          expect(yield* store.head(target)).toMatchObject({ status: "interrupted", incident_id: null })
          expect(yield* fields).toEqual([{ value_json: JSON.stringify(original) }])
          expect(runs).toBe(2)
        }).pipe(Effect.provide(live, { local: true }))
      }).pipe(Effect.provide(database("mc_file").pipe(Layer.provideMerge(logger)))),
    )
  },
)

function publication() {
  const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String })
  const Write = Activity.make("Write", { success: Page.Output })
  class Publisher extends State.Atomic<Publisher>()("Publisher", { text }) {
    static rules = Rules.of<typeof Publisher>()(this, ({ provide, invoke, on }) => [
      provide(Page),
      invoke(Write),
      on(Write.Error),
      on(Write.Done).update(Publisher, () => ({ text: large() })),
    ])
  }
  const publisher = Statechart.make(Publisher)
  const calls: string[] = []
  const register = publisher
    .register({
      activities: { Write: () => Effect.succeed("draft") },
    })
    .pipe(
      Effect.provide(
        Page.toLayer({
          prepare: () =>
            Effect.sync(() => {
              calls.push("prepare")
              return "key"
            }),
          abandon: () => Effect.die("Already published"),
          settle: ({ _tag }) =>
            Effect.sync(() => {
              calls.push(_tag)
            }),
        }),
      ),
    )
  return { publisher, register, calls }
}

it.runIf(postgres)(
  "holds only the oversized Publish confirmation until a larger runner replays it",
  async () => {
    const { publisher, register, calls } = publication()
    const prefix = "mc_pub_root"
    const target = { chartName: publisher.name, instanceId: "root" }
    const incident = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* driverStorage
        const ops = yield* Engine.StatechartOps
        yield* register
        yield* (yield* Engine.StatechartEngine).start(publisher.name, target.instanceId)
        const [parked] = yield* eventually(
          ops.listParked(publisher.name),
          (items) => !!items.length || calls.length > 2,
        )
        expect(calls).toEqual(["prepare", "Publish"])
        expect(parked?.cause).toEqual(refusal)
        const duties = yield* store.duties.list(target)
        expect(duties).toMatchObject([{ kind: "Publish", source: "Held", status: "failed" }])
        expect(JSON.parse(duties[0]!.payload_json)).toMatchObject({ kind: "Deliver" })
        return parked!
      }).pipe(Effect.provide(runner(prefix))),
    )
    const larger = layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
      Layer.provideMerge(
        StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize: maxMessageSize * 64 }, { prefix }),
      ),
    )
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* register
        const ops = yield* Engine.StatechartOps
        const store = yield* driverStorage
        yield* ops.redriveParked({ target, expectedIncidentId: incident.incidentId, requestId: "finish" })
        yield* eventually(ops.disposition(target, "finish"), (d) => d?.outcome === "ReplayCommitted")
        expect(yield* store.duties.list(target)).toEqual([])
        expect(yield* ops.listParked(publisher.name)).toEqual([])
        const head = yield* store.head(target)
        expect(head?.seq).toBe(incident.seq + 1)
        expect(head?.head_json.includes(large())).toBe(true)
        expect(calls).toEqual(["prepare", "Publish"])
      }).pipe(Effect.provide(larger)),
    )
  },
)

it.runIf(postgres)("a child escalates an oversized confirmation without publishing again", async () => {
  const { publisher, register, calls } = publication()
  class Editor extends State.Atomic<Editor>()("Editor", { text }) {
    static rules = Rules.of<typeof Editor>()(this, ({ spawn, on }) => [
      spawn(publisher),
      on(publisher.Defect).update(Editor, () => ({ text: "failed" })),
    ])
  }
  const editor = Statechart.make(Editor)
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* register
      yield* editor.register()
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const store = yield* driverStorage
      yield* engine.start(editor.name, "root")
      const parent = yield* eventually(
        engine.snapshot(editor.name, "root"),
        (s) => s.seq > 1 || calls.length > 2,
      )
      expect(calls).toEqual(["prepare", "Publish"])
      expect(parent.states[0]).toMatchObject({ text: "failed" })
      const child = { chartName: publisher.name, instanceId: Identity.child(parent.children[0]!) }
      expect(yield* store.head(child)).toMatchObject({ status: "escalated", incident_id: null })
      expect(yield* store.duties.list(child)).toEqual([])
      expect(yield* ops.listParked(editor.name)).toEqual([])
      expect(yield* ops.listParked(publisher.name)).toEqual([])
    }).pipe(Effect.provide(runner("mc_pub_child"))),
  )
})

it.runIf(postgres)("parks a refused direct timer and commits its repaired redrive once", async () => {
  const Bell = Timer.relative("Bell")
  const Sent = Schema.TaggedStruct("Sent", {})
  const rules = Rules.of<typeof Clocked>()
  let fired = 0
  let repaired = false
  let sent = 0
  class Clocked extends State.Atomic<Clocked>()("Clocked", { text: saved }) {
    static rules = rules(this, ({ arm, on }) => [
      arm(Bell),
      on(Bell.Done)
        .emit(Sent)
        .update(Clocked, ({ state }) => {
          fired++
          return { text: repaired ? state.text + "!" : large() }
        }),
    ])
  }
  const chart = Statechart.make(Clocked)
  const commits: number[] = []
  const live = layerSingle({
    clusterPrefix: "mc_bell_c",
    recoveryIntervalMillis: 60000,
    onCommit: (_, d) => commits.push(d.snapshot.seq),
  }).pipe(Layer.provideMerge(database("mc_bell")))
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const ops = yield* Engine.StatechartOps
      yield* chart.register({
        timers: { Bell: () => 250 },
        emits: {
          Sent: () =>
            Effect.sync(() => {
              sent++
            }),
        },
      })
      yield* (yield* Engine.StatechartEngine).start(chart.name, "one")
      // Give the single persisted alarm the first turn, then force recovery scans.
      yield* eventually(
        store.db.sql`SELECT id FROM mc_bell_c_messages WHERE tag='Due' AND processed`,
        (rows) => !!rows.length,
      )
      const scan = (yield* RecoveryReadiness).awaitReady
      const [parked] = yield* eventually(
        Effect.andThen(scan, ops.listParked(chart.name)),
        (items) => !!items.length || fired > 1,
      )
      expect(fired).toBe(1)
      expect(sent).toBe(0)
      expect(parked?.cause).toEqual(refusal)
      expect(parked?.duties).toMatchObject([{ kind: "Timer", state: "Failed" }])
      const { target, incidentId } = parked!
      expect(yield* store.duties.list(target)).toMatchObject([{ kind: "Timer", status: "failed" }])
      const { sql } = store.db
      const fields = sql`SELECT value_json FROM mc_bell_head_fields`
      expect(yield* fields).toEqual([{ value_json: JSON.stringify(original) }])
      // Abort at COMMIT, after the replacement and the disposition.
      // A sequence survives rollback and counts both attempts to save the field.
      yield* sql`CREATE SEQUENCE mc_bell_attempts`
      yield* sql`CREATE FUNCTION mc_bell_abort() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF nextval('mc_bell_attempts')=1 THEN RAISE EXCEPTION 'first attempt' USING ERRCODE='55P03'; END IF;
        RETURN NEW; END $$`
      yield* sql`CREATE CONSTRAINT TRIGGER reject_first AFTER INSERT ON mc_bell_head_fields
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION mc_bell_abort()`
      repaired = true
      yield* ops.redriveParked({ target, expectedIncidentId: incidentId, requestId: "repair" })
      yield* eventually(ops.disposition(target, "repair"), (d) => d?.outcome === "ReplayCommitted")
      yield* eventually(store.duties.list(target), (jobs) => !jobs.length)
      expect(yield* sql`SELECT last_value::int AS n FROM mc_bell_attempts`).toEqual([{ n: 2 }])
      expect(yield* fields).toEqual([{ value_json: JSON.stringify(original + "!") }])
      const head = yield* store.head(target)
      expect(head).toMatchObject({ seq: 2, status: "running", resolving: null, incident_id: null })
      expect(head?.head_json).toContain(JSON.stringify(original + "!"))
      expect((yield* store.inspect.steps(target)).map((s) => s.seq)).toEqual([1, 2])
      expect(commits).toEqual([1, 2])
      expect(sent).toBe(1)
    }).pipe(Effect.provide(live)),
  )
})

const Notice = Activity.make("Notice", { success: Schema.Never })
/** The largest machine of a chart, parked by an unhandled Activity defect. */
function brimful(prefix: string) {
  const maxMessageSize = 32768
  let size = 0
  let broken = true
  // A longer text gets a row of its own, so only many short ones fill the head.
  const longestText = 490
  const short = (i: number) =>
    Schema.String.pipe(
      Schema.withConstructorDefault(
        Effect.sync(() => "x".repeat(Math.min(Math.max(size - i * longestText, 0), longestText))),
      ),
    )
  const longest = (letter: string) => letter + "\0".repeat(182) + "12345"
  expect(JSON.stringify(longest("a"))).toHaveLength(1_100)
  const start = (name: string) =>
    Effect.gen(function* () {
      const store = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const { sql } = store.db
      yield* engine.start(name, "a")
      const [small] = yield* sql<{ bytes: number }>`SELECT octet_length(chart_name||instance_id||start_id
        ||manifest_digest||COALESCE(birth_digest,'')||head_json) AS bytes FROM ${store.db.table("heads")}`
      // The 98 bytes of the row itself, what an incident can add to it, and a longer status in the state.
      const incident = "interrupted".length + "incident-".length + 36 + 1_100
      const longer = "Interrupted".length - "Running".length
      size = maxMessageSize - 98 - incident - longer - small!.bytes + 1
      expect(yield* Effect.flip(engine.start(name, "b"))).toMatchObject({ operation })
      size--
      yield* engine.start(name, "c")
      const target = { chartName: name, instanceId: "c" }
      const [parked] = yield* eventually(
        Effect.map(ops.listParked(name), (rows) => rows.filter((r) => r.target.instanceId === "c")),
        (rows) => !!rows.length,
      )
      const { incidentId } = parked!
      expect(yield* store.head(target)).toMatchObject({ status: "parked", incident_id: incidentId })
      broken = false
      const request = { target, expectedIncidentId: incidentId }
      yield* ops.redriveParked({ ...request, requestId: longest("a") })
      expect(yield* store.head(target)).toMatchObject({ status: "parked", resolving: longest("a") })
      return { ...request, requestId: longest("b") }
    })
  return {
    texts: Object.fromEntries(Array.from({ length: 64 }, (_, i) => ["t" + i, short(i)] as const)),
    handlers: {
      activities: { Notice: () => Effect.suspend(() => (broken ? Effect.die("broken") : Effect.never)) },
    },
    start,
    live: (limit = maxMessageSize) =>
      layerSingle({ clusterPrefix: prefix + "_c" }).pipe(
        Layer.provideMerge(
          StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize: limit }, { prefix }),
        ),
      ),
  }
}
it.runIf(postgres)("parks, redrives and interrupts the largest machine that a step can save", async () => {
  const { texts, handlers, start, live } = brimful("mc_brim")
  class Brim extends State.Atomic<Brim>()("Brim", texts) {
    static rules = Rules.of<typeof Brim>()(this, ({ invoke }) => [invoke(Notice)])
  }
  const brim = Statechart.make(Brim)
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const ops = yield* Engine.StatechartOps
      yield* brim.register(handlers)
      const request = yield* start(brim.name)
      const { target, requestId } = request
      expect(yield* ops.interruptParked(request)).toMatchObject({ outcome: "Interrupted", requestId })
      expect(yield* store.head(target)).toMatchObject({ seq: 2, status: "interrupted", resolving: null })
    }).pipe(Effect.provide(live())),
  )
})
it.runIf(postgres)("an interrupt that saves too much history leaves the machine parked", async () => {
  const { texts, handlers, start, live } = brimful("mc_past")
  class Tree extends State.Compound<Tree>()("Tree", texts) {
    static states = States.make(() => [Open, Past])
    static rules = Rules.of<typeof Tree>()(this, ({ invoke }) => [invoke(Notice)])
  }
  class Open extends State.Atomic<Open>()("Open") {}
  class Past extends State.DeepHistory()("Past") {
    static default = HistoryDefault.make(this, () => Open)
  }
  const tree = Statechart.make(Tree)
  const request = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const ops = yield* Engine.StatechartOps
      yield* tree.register(handlers)
      const request = yield* start(tree.name)
      const before = yield* store.head(request.target)
      expect(yield* Effect.flip(ops.interruptParked(request))).toMatchObject({ operation })
      expect(yield* store.head(request.target)).toEqual(before)
      return request
    }).pipe(Effect.provide(live())),
  )
  // The way out that the README describes.
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const ops = yield* Engine.StatechartOps
      yield* tree.register(handlers)
      // The replacement owner may have committed a new delivery of the
      // still-running Activity. Only the interrupt adds a terminal step.
      const before = yield* store.head(request.target)
      expect(yield* ops.interruptParked(request)).toMatchObject({ outcome: "Interrupted" })
      expect(yield* store.head(request.target)).toMatchObject({
        seq: before!.seq + 1,
        status: "interrupted",
      })
    }).pipe(Effect.provide(live(65536))),
  )
})

it.runIf(postgres)("refuses a step or a start whose family member could not be read back", async () => {
  const Copy = Activity.make("Copy", { input: Schema.String, success: Schema.Void })
  const Copies = Copy.each("Copies")
  const Resize = Schema.TaggedStruct("Resize", { size: Schema.Int })
  const rules = Rules.of<typeof Desk>()
  class Desk extends State.Atomic<Desk>()("Desk", { size: Schema.Int }) {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Copies, ({ state }) => ({
        ["private-key-" + state.size]: "private-content".repeat(state.size),
      })),
      on(Copies.MemberDone),
      on(Resize).update(Desk, ({ event }) => ({ size: event.size })),
    ])
  }
  const desk = Statechart.make(Desk, {
    accepts: [Resize],
    input: Schema.Int,
    init: ({ input }) => [new Desk({ size: input })],
  })
  const { messages, logger } = warnings(operation)
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const engine = yield* Engine.StatechartEngine
      yield* desk.register({ activities: { Copy: () => Effect.never } })
      const resize = (size: number) => engine.send(desk.name, "one", Resize.make({ size }))
      const target = { chartName: desk.name, instanceId: "one" }
      yield* engine.start(desk.name, target.instanceId, { _tag: "Input", input: 1 })
      const before = yield* store.members(target)
      expect(before).toHaveLength(1)
      expect(yield* Effect.flip(resize(80_000))).toMatchObject({ _tag: "StorageError", operation })
      expect(yield* store.members(target)).toEqual(before)
      expect((yield* resize(2)).outcome).toBe("Handled")
      expect(yield* store.head(target)).toMatchObject({ seq: 2, status: "running" })
      expect(
        yield* Effect.flip(engine.start(desk.name, "two", { _tag: "Input", input: 80_000 })),
      ).toMatchObject({
        _tag: "StorageError",
        operation,
      })
      expect(yield* store.members({ ...target, instanceId: "two" })).toEqual([])
      expect(messages).toHaveLength(2)
      for (const message of messages) {
        expect(message).toContain("Copies")
        expect(message).not.toContain("private")
      }
    }).pipe(Effect.provide(runner("mc_family").pipe(Layer.provideMerge(logger)))),
  )
})

it.runIf(postgres)(
  "parks the receiving root if its child result makes the checkpoint too large",
  async () => {
    const childRules = Rules.of<typeof Child>()
    class Child extends State.Compound<Child>()("Child") {
      static states = States.make(() => [Working, Finished])
    }
    class Working extends State.Atomic<Working>()("Working") {
      static rules = childRules(this, ({ always }) => [always(Finished)])
    }
    class Finished extends State.Done<Finished>()("Finished") {}
    const child = Statechart.make(Child)
    const parentRules = Rules.of<typeof Parent>()
    let delivered = 0
    class Parent extends State.Atomic<Parent>()("Parent", { text }) {
      static rules = parentRules(this, ({ spawn, on }) => [
        spawn(child),
        on(child.Done).update(Parent, () => {
          delivered++
          return { text: large() }
        }),
      ])
    }
    const parent = Statechart.make(Parent)
    await Effect.runPromise(
      Effect.gen(function* () {
        const ops = yield* Engine.StatechartOps
        yield* child.register()
        yield* parent.register()
        yield* (yield* Engine.StatechartEngine).start(parent.name, "one")
        const [parked] = yield* eventually(
          ops.listParked(parent.name),
          (items) => !!items.length || delivered > 1,
        )
        expect(delivered).toBe(1)
        expect(parked?.duties).toMatchObject([{ kind: "ChildOutcome", state: "Failed", attempts: 1 }])
        expect(yield* ops.listParked(child.name)).toEqual([])
      }).pipe(Effect.provide(runner("mc_parent"))),
    )
  },
)

it.runIf(postgres)(
  "warns on a discarded size refusal and lets the caller continue after an awaited one",
  async () => {
    const { messages, logger } = warnings(operation)
    await Effect.runPromise(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* inbox.register()
        for (const id of ["discarded", "awaited"]) yield* engine.start(inbox.name, id)
        yield* engine.send(inbox.name, "discarded", Grow.make({}), { discard: true })
        expect(yield* Effect.flip(engine.send(inbox.name, "awaited", Grow.make({})))).toMatchObject({
          _tag: "StorageError",
          operation,
        })
        for (const id of ["discarded", "awaited"])
          expect(yield* engine.send(inbox.name, id, Ping.make({}))).toMatchObject({
            outcome: "Handled",
            position: { seq: 2 },
          })
        expect(messages.join(" ")).toContain("discarded")
        expect(messages.join(" ")).not.toContain("private-content")
      }).pipe(Effect.provide(runner("mc_inbox").pipe(Layer.provide(logger)))),
    )
  },
)

it.runIf(postgres)("parks the parent once if its child is too large at birth", async () => {
  let births = 0
  class Big extends State.Atomic<Big>()("Big", {
    text: Schema.String.pipe(
      Schema.withConstructorDefault(
        Effect.sync(() => {
          births++
          return large()
        }),
      ),
    ),
  }) {}
  const child = Statechart.make(Big)
  const rules = Rules.of<typeof Nest>()
  class Nest extends State.Atomic<Nest>()("Nest") {
    static rules = rules(this, ({ spawn }) => [spawn(child)])
  }
  const parent = Statechart.make(Nest)
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* child.register()
      yield* parent.register()
      yield* (yield* Engine.StatechartEngine).start(parent.name, "nest")
      const [parked] = yield* eventually(
        (yield* Engine.StatechartOps).listParked(parent.name),
        (items) => !!items.length || births > 1,
      )
      expect(births).toBe(1)
      expect(parked?.duties).toMatchObject([{ kind: "Birth", state: "Failed", attempts: 1 }])
    }).pipe(Effect.provide(runner("mc_nest"))),
  )
})

it.runIf(postgres)(
  "drops a held event whose checkpoint is too large, and applies the next one",
  async () => {
    const target = { chartName: inbox.name, instanceId: "one" }
    const lost: unknown[] = []
    const logger = Logger.layer([
      Logger.make(({ logLevel, message }) => {
        if (logLevel === "Error") lost.push(message)
      }),
    ])
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* driverStorage
        const engine = yield* Engine.StatechartEngine
        yield* inbox.register()
        yield* engine.start(inbox.name, target.instanceId)
        const fence = { target, epoch: "e", migrationId: "m" }
        yield* SM.beginMigrationFence({ ...fence, sourceSeq: 1 })
        for (const event of [Grow.make({}), Ping.make({})])
          yield* engine.send(inbox.name, target.instanceId, event, { discard: true })
        yield* eventually(store.duties.list(target), (jobs) => jobs.length === 2)
        yield* SM.closeMigrationFence(fence)
        yield* eventually(store.duties.list(target), (jobs) => !jobs.length)
        expect(yield* store.head(target)).toMatchObject({ seq: 2, status: "running", incident_id: null })
        expect(lost).toMatchObject([["Dropped an accepted command", { operation }]])
      }).pipe(Effect.provide(runner("mc_held").pipe(Layer.provideMerge(logger)))),
    )
  },
)

it.runIf(postgres)("retries an Activity after a one-time storage error", async () => {
  const Fetch = Activity.make("Fetch", { success: Schema.Void })
  const rules = Rules.of<typeof Task>()
  class Task extends State.Atomic<Task>()("Task", { text }) {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Fetch),
      on(Fetch.Done).update(Task, () => ({ text: "ok" })),
    ])
  }
  const chart = Statechart.make(Task)
  let runs = 0
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      yield* sql`CREATE SEQUENCE mc_once`
      yield* sql`CREATE FUNCTION mc_abort() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF nextval('mc_once')=1 THEN RAISE EXCEPTION 'one-time write failure'; END IF;
      RETURN NEW; END $$`
      yield* sql`CREATE TRIGGER mc_abort BEFORE UPDATE ON ${store.db.table("heads")} FOR EACH ROW
      WHEN (NEW.seq>1) EXECUTE FUNCTION mc_abort()`
      yield* chart.register({
        activities: {
          Fetch: () =>
            Effect.sync(() => {
              runs++
            }),
        },
      })
      yield* (yield* Engine.StatechartEngine).start(chart.name, "retried")
      const target = { chartName: chart.name, instanceId: "retried" }
      yield* eventually(
        store.duties.list(target),
        (jobs) => jobs.length === 0 || jobs[0]?.status === "failed",
      )
      expect(runs).toBe(2)
      expect(yield* store.duties.list(target)).toEqual([])
      expect((yield* store.head(target))?.head_json).toContain('"ok"')
    }).pipe(Effect.provide(runner("mc_transient"))),
  )
})

it.runIf(postgres)(
  "keeps other machines going beside a state that only another server can read",
  async () => {
    const prefix = "mc_wide"
    const logs: string[] = []
    const logger = Logger.layer([
      Logger.make(({ logLevel, message }) => {
        if (logLevel === "Warn" || logLevel === "Error") logs.push(String(message))
      }),
    ])
    const life = <E>(
      limit: number,
      body: Effect.Effect<void, E, Engine.StatechartEngine | StatechartStorage>,
    ) =>
      Effect.runPromise(
        Effect.andThen(inbox.register(), body).pipe(
          Effect.provide(
            layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50 }).pipe(
              Layer.provideMerge(
                StatechartStorage.layerPostgres({ ...pgConfig(), maxMessageSize: limit }, { prefix }),
              ),
              Layer.provideMerge(logger),
            ),
          ),
        ),
      )
    const high = maxMessageSize * 64
    await life(
      high,
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.send(inbox.name, "one", Grow.make({}))
        // The log must name this one too, although no work waits for it.
        yield* engine.send(inbox.name, "two", Grow.make({}))
        const { db } = yield* driverStorage
        // Work that waits for the machine, as after a crash.
        yield* db.sql`INSERT INTO ${db.table("duties")}
          (id,chart_name,instance_id,seq,action_index,kind,source,destination,payload_json,status)
          VALUES('owed',${inbox.name},'one',2,9,'Wake','Step','one','{"kind":"Wake"}','pending')`
      }),
    )
    logs.length = 0
    await life(
      maxMessageSize,
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const about = () => logs.filter((line) => line.includes("Cannot read the saved state"))
        yield* eventually(Effect.sync(about), (lines) => lines.length > 0)
        for (let i = 0; i < 20; i++) yield* engine.start(inbox.name, "other" + i)
        // The one read loop waits for each restart of a machine.
        expect(logs.filter((line) => line.includes("restarting"))).toEqual([])
        expect(yield* Effect.flip(engine.snapshot(inbox.name, "one"))).toMatchObject({
          operation: "PostgresMessageExceedsMaxMessageSize",
          phase: "Read",
        })
        expect(about()).toHaveLength(1)
        expect(about()[0]).toContain('["Inbox","one"]')
        for (let i = 0; i < 2; i++) yield* Effect.flip(engine.send(inbox.name, "two", Ping.make({})))
        expect(about()).toHaveLength(2)
        expect(about()[1]).toContain('["Inbox","two"]')
      }),
    )
    await life(
      high,
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        expect((yield* engine.send(inbox.name, "one", Ping.make({}))).outcome).toBe("Handled")
      }),
    )
  },
)

/** What the step of the next four charts saves. */
let result = () => ""
const Wake = Timer.relative("Wake")
const Work = Activity.make("Work", { success: Schema.Void })
class Leaf extends State.Atomic<Leaf>()("Leaf") {}
class End extends State.Done<End>()("End") {}
class Short extends State.Compound<Short>()("Short") {
  static states = States.make(() => [Leaf, End])
  static rules = Rules.of<typeof Short>()(this, ({ always }) => [always(End)])
}
const short = Statechart.make(Short)
class Taker extends State.Atomic<Taker>()("Taker", { text }) {
  static rules = Rules.of<typeof Taker>()(this, ({ on }) => [
    on(Grow).update(Taker, () => ({ text: result() })),
  ])
}
const taker = Statechart.make(Taker, { accepts: [Grow] })
class Sleeper extends State.Atomic<Sleeper>()("Sleeper", { text }) {
  static rules = Rules.of<typeof Sleeper>()(this, ({ arm, on }) => [
    arm(Wake),
    on(Wake.Done).update(Sleeper, () => ({ text: result() })),
  ])
}
const sleeper = Statechart.make(Sleeper)
class Worker extends State.Atomic<Worker>()("Worker", { text }) {
  static rules = Rules.of<typeof Worker>()(this, ({ invoke, on }) => [
    invoke(Work),
    on(Work.Done).update(Worker, () => ({ text: result() })),
  ])
}
const worker = Statechart.make(Worker)
class Elder extends State.Atomic<Elder>()("Elder", { text }) {
  static rules = Rules.of<typeof Elder>()(this, ({ spawn, on }) => [
    spawn(short),
    on(short.Done).update(Elder, () => ({ text: result() })),
  ])
}
const elder = Statechart.make(Elder)
for (const [what, { name }, register] of [
  ["an accepted event", taker, taker.register()],
  ["a timer", sleeper, sleeper.register({ timers: { Wake: () => 50 } })],
  ["an Activity", worker, worker.register({ activities: { Work: () => Effect.void } })],
  ["the result of a child", elder, elder.register()],
] as const)
  it.runIf(postgres)(
    `keeps ${what} for the next registration if this one closes during a step that is too large`,
    () => {
      const scope = Scope.makeUnsafe()
      result = () => {
        result = () => "fits"
        Effect.runFork(Scope.close(scope, Exit.void))
        return large()
      }
      return Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* driverStorage
          const engine = yield* Engine.StatechartEngine
          const ops = yield* Engine.StatechartOps
          yield* short.register()
          yield* register
          yield* register.pipe(Scope.provide(scope))
          yield* engine.start(name, "one")
          if (name === taker.name) yield* engine.send(name, "one", Grow.make({}), { discard: true })
          const head = yield* eventually(
            store.head({ chartName: name, instanceId: "one" }),
            (row) => !!row?.head_json.includes('"fits"') || row?.status === "parked",
          )
          expect(head!.status).toBe("running")
          expect([...(yield* ops.listParked(name)), ...(yield* ops.listParked(short.name))]).toEqual([])
        }).pipe(Effect.provide(runner("mc_kept_" + name.toLowerCase()))),
      )
    },
  )
