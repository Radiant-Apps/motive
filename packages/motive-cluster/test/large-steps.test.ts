// A step saves its event beside what it replaced. Each of them can fit the limit of
// the PostgreSQL client, and the row with both not. Such a row is read in pieces.
import { expect, it } from "vitest"
import { Context, Effect, Exit, Fiber, Layer, Option, Schedule, Schema, Scope, Stream } from "effect"
import { EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { Statement } from "effect/sql"
import { Migration, Query, Rules, State, Statechart, States, View } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import {
  Purge,
  StatechartMigration as SM,
  StatechartStorage,
  driver as storageDriver,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const maxMessageSize = 65536
const large = (letter: string) => letter.repeat(40_000)
const text = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const count = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const Keep = Schema.TaggedStruct("Keep", { text: Schema.String })
const Tick = Schema.TaggedStruct("Tick", {})
const Shout = Schema.TaggedStruct("Shout", {})
const Tell = Schema.TaggedStruct("Tell", {})
const End = Schema.TaggedStruct("End", {})
const Out = Schema.TaggedStruct("Out", { text: Schema.String })

const rules = Rules.of<typeof Doc>()
class Doc extends State.Compound<Doc>()("Doc", { text, count }) {
  static states = States.make(() => [Open, Closed])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Keep).update(Doc, ({ event }) => ({ text: event.text })),
    on(Tick).update(Doc, ({ target }) => ({ count: target.count + 1 })),
    on(Tell).emit(Out, () => ({ text: "" })),
    // Too much for one answer, and for one row of history.
    on(Shout)
      .emit(Out, () => ({ text: large("e").slice(0, 30_000) }))
      .emit(Out, () => ({ text: large("f").slice(0, 30_000) }))
      .update(Doc, ({ target }) => ({ text: large("s"), count: target.count + 1 })),
    on(End, Closed),
  ])
}
class Closed extends State.Done<Closed>()("Closed") {}
const doc = Statechart.make(Doc, { accepts: [Keep, Tick, Shout, Tell, End] })
const counted = doc.at(Doc).select(
  Query.gen(function* () {
    return (yield* Doc).count
  }),
)
const surface = View.make(doc).withView("count", counted, { schema: Schema.Int, error: Schema.Never })

const execute = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(body))
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("15 seconds"),
  )
const storage = (prefix: string) =>
  StatechartStorage.layerPostgres({ ...pgConfig(), maxConnections: 8, maxMessageSize }, { prefix })
/** One of two servers. It looks for answers once in half a second, so a machine on
 * the other server can go on before its caller has the answer. */
const server = (prefix: string, port: number) =>
  Effect.gen(function* () {
    const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
    const context = yield* layerSingle({
      clusterPrefix: prefix + "_c",
      runnerStorage: "sql",
      recoveryIntervalMillis: 50,
      shardingConfig: {
        runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
        refreshAssignmentsInterval: "100 millis",
        entityReplyPollInterval: "500 millis",
        entityTerminationTimeout: "500 millis",
      },
    }).pipe(Layer.provideMerge(storage(prefix)), Layer.buildWithScope(scope))
    yield* doc.register({ emits: { Out: () => Effect.void } }).pipe(Effect.provideContext(context))
    const sharding = Context.get(context, Sharding.Sharding)
    return {
      engine: Context.get(context, Engine.StatechartEngine),
      store: storageDriver(Context.get(context, StatechartStorage).db),
      holds: (id: string) => sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default")),
      close: Scope.close(scope, Exit.void),
    }
  })
const pair = (prefix: string, port: number) =>
  Effect.gen(function* () {
    const one = yield* server(prefix, port)
    const two = yield* server(prefix, port + 1)
    const ids = Array.from({ length: 200 }, (_, i) => "m" + i)
    const [id = ""] = yield* until(
      Effect.sync(() => ids.filter(one.holds)),
      (held) => held.length > 0 && ids.some(two.holds),
    )
    yield* one.engine.start(doc.name, id)
    yield* one.engine.send(doc.name, id, Keep.make({ text: large("a") }))
    /** Send this from the other server. The machine takes another step meanwhile. */
    const overtaken = (event: object) =>
      Effect.gen(function* () {
        const who = { chartName: doc.name, instanceId: id }
        const before = (yield* one.store.head(who))!.seq
        const call = yield* Effect.forkChild(Effect.exit(two.engine.send(doc.name, id, event)), {
          startImmediately: true,
        })
        yield* until(one.store.head(who), (row) => row!.seq > before)
        yield* one.engine.send(doc.name, id, Tick.make({}))
        return { seq: before + 1, exit: yield* Fiber.join(call) }
      })
    return { one, two, id, overtaken }
  })

it.runIf(postgres)("answers a caller on another server whose machine has gone on", () =>
  Effect.gen(function* () {
    const { overtaken } = yield* pair("ls_call", 41401)
    for (const letter of ["b", "é", "😀"]) {
      const event = Keep.make({ text: letter.repeat(Math.floor(40_000 / Buffer.byteLength(letter))) })
      const { seq, exit } = yield* overtaken(event)
      const ack = yield* exit
      if (!("result" in ack)) throw new Error("Expected a step")
      const { snapshot } = ack.result
      expect(snapshot.seq).toBe(seq)
      expect(Option.getOrThrow(snapshot.at(Doc)).text).toBe(event.text)
    }
  }).pipe(execute),
)

it.runIf(postgres)("says that a step is saved if its answer and its history are too large", () =>
  Effect.gen(function* () {
    const { one, id, overtaken } = yield* pair("ls_both", 41403)
    const { exit } = yield* overtaken(Shout.make({}))
    expect(Exit.isFailure(exit) && exit.cause.reasons).toMatchObject([
      { error: { _tag: "StorageError", operation: "ReplyUnavailable", phase: "AfterCommit" } },
    ])
    const frame = yield* one.engine.snapshot(doc.name, id)
    expect(Option.getOrThrow(frame.at(Doc))).toMatchObject({ text: large("s"), count: 2 })
  }).pipe(execute),
)

it.runIf(postgres)("keeps a view open that is some large steps behind", () =>
  Effect.gen(function* () {
    const { one, two, id, overtaken } = yield* pair("ls_view", 41405)
    /** What a reader asks the database about the history. */
    const read: string[] = []
    const recorded = Statement.CurrentTransformer.of((statement) =>
      Effect.sync(() => {
        const [query] = statement.compile()
        if (/^\s*SELECT[^]*_steps\b/.test(query)) read.push(query)
        return statement
      }),
    )
    let behind = false
    const seen = yield* two.engine.observeView(surface, id, "count").pipe(
      Stream.map(({ value }) => value),
      Stream.tap(() =>
        Effect.gen(function* () {
          if (behind) return
          behind = true
          for (const letter of ["b", "c", "d"]) {
            yield* one.engine.send(doc.name, id, Tick.make({}))
            yield* one.engine.send(doc.name, id, Keep.make({ text: large(letter) }))
          }
        }),
      ),
      Stream.take(4),
      Stream.runCollect,
      Effect.timeout("10 seconds"),
      Effect.provideService(Statement.CurrentTransformer, recorded),
    )
    expect(seen).toEqual([0, 1, 2, 3].map((value) => ({ _tag: "Some", value })))
    expect(read.some((query) => query.includes("undo_json"))).toBe(true)
    const viewed = read.length
    const { exit } = yield* overtaken(Keep.make({ text: large("e") })).pipe(
      Effect.provideService(Statement.CurrentTransformer, recorded),
    )
    yield* exit
    // Going back in time needs only what each step replaced. The events are the
    // larger part, and the machine takes no other event while a reader has them.
    expect(read.slice(viewed).some((query) => query.includes("undo_json"))).toBe(true)
    expect(read.filter((query) => query.includes("event_json"))).toEqual([])
    const changes = yield* two.engine
      .changes(doc.name, id, { after: { seq: 2 } })
      .pipe(Stream.take(6), Stream.runCollect)
    expect(changes.map(({ cursor }) => cursor.seq)).toEqual([3, 4, 5, 6, 7, 8])
    const { entries } = yield* two.engine.timeline(doc.name, id)
    expect(entries.map(({ event }) => event)).toEqual([
      { _tag: "Start" },
      ...["a", "b", "c", "d"].flatMap((letter) => [
        ...(letter === "a" ? [] : [Tick.make({})]),
        Keep.make({ text: large(letter) }),
      ]),
      Keep.make({ text: large("e") }),
      Tick.make({}),
    ])
    const steps = yield* two.store.inspect.steps({ chartName: doc.name, instanceId: id })
    expect(steps.map((step) => step.event)).toEqual(entries.map(({ event }) => event))
    expect(steps[7]!.undo).toBeDefined()
  }).pipe(execute),
)

const folderRules = Rules.of<typeof Folder>()
class Folder extends State.Atomic<Folder>()("Folder", { done: count }) {
  static rules = folderRules(this, ({ spawn, on }) => [
    spawn(doc),
    on(doc.Done).update(Folder, ({ state }) => ({ done: state.done + 1 })),
    on(Keep).send(doc.events.Keep, ({ event }) => ({ text: event.text })),
  ])
}
const folder = Statechart.make(Folder, { accepts: [Keep] })
const newDoc = Migration.make({
  from: doc,
  to: doc,
  migrationId: "new-doc",
  rejection: Schema.Never,
  migrate: () =>
    doc.restore({
      _tag: "Running",
      configuration: [new Doc({ text: large("n"), count: 0 }), new Open()],
      dispositions: [],
    }),
})
const newFolder = Migration.make({
  from: folder,
  to: folder,
  migrationId: "new-folder",
  rejection: Schema.Never,
  migrate: (source) =>
    folder.restore({
      _tag: "Running",
      configuration: [new Folder({ done: 0 })],
      dispositions: [Migration.retain(Option.getOrThrow(source.child(doc)), doc)],
    }),
})
it.runIf(postgres)("redrives, takes over, migrates, ends and purges a machine with large steps", () => {
  let broken = true
  const life = <A, E>(
    body: Effect.Effect<
      A,
      E,
      Engine.StatechartEngine | Engine.StatechartOps | SM.MigrationParticipant | StatechartStorage
    >,
  ) =>
    Effect.gen(function* () {
      yield* doc.register(
        {
          emits: { Out: () => (broken ? Effect.die(new Error("broken")) : Effect.void) },
        },
        { redelivery: { maxAttempts: 1 } },
      )
      yield* folder.register()
      return yield* body
    }).pipe(
      Effect.provide(layerSingle({ clusterPrefix: "ls_life_c", recoveryIntervalMillis: 50 }), {
        local: true,
      }),
    )
  return Effect.gen(function* () {
    const store = yield* driverStorage
    const root = { chartName: folder.name, instanceId: "one" }
    const kid = yield* life(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.start(folder.name, "one")
        const [child] = (yield* engine.snapshot(folder.name, "one")).children
        const target = { chartName: doc.name, instanceId: Identity.child(child!) }
        yield* until(store.head(target), (row) => row?.status === "running")
        for (const letter of ["a", "b"])
          yield* engine.send(doc.name, target.instanceId, Keep.make({ text: large(letter) }))
        yield* engine.send(doc.name, target.instanceId, Tell.make({}))
        const ops = yield* Engine.StatechartOps
        const [row] = yield* until(
          store.inspect.outboxPending(target),
          (rows) => rows[0]?.status === "exhausted",
        )
        expect(yield* ops.listParked(doc.name)).toEqual([])
        broken = false
        yield* ops.redriveOutbox(doc.name, target.instanceId, [row!.id])
        yield* until(store.inspect.outboxPending(target), (rows) => rows.length === 0)
        return target
      }),
    )
    yield* life(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.send(folder.name, "one", Keep.make({ text: large("c") }))
        const read = Effect.map(
          engine.snapshot(doc.name, kid.instanceId),
          (frame) => Option.getOrThrow(frame.at(Doc)).text,
        )
        yield* until(read, (saved) => saved === large("c"))
        const { committed } = yield* SM.migrateTree({
          declaration: newFolder,
          rootId: "one",
          child: () => Option.some(SM.child(newDoc)),
        })
        expect(committed.map(({ chartName }) => chartName)).toEqual([doc.name, folder.name])
        expect(yield* read).toBe(large("n"))
        yield* engine.send(doc.name, kid.instanceId, End.make({}))
        yield* until(
          engine.snapshot(folder.name, "one"),
          (frame) => Option.getOrThrow(frame.at(Folder)).done === 1,
        )
        yield* engine.interrupt(folder.name, "one")
      }),
    )
    const purge = Purge.purgeEndedTree(store.db, root)
    const purged = yield* purge.pipe(Effect.retry({ times: 100, schedule: Schedule.spaced("50 millis") }))
    expect(purged).toMatchObject({ purgedInstances: 2 })
    expect(yield* store.inspect.steps(kid)).toEqual([])
  }).pipe(Effect.provide(storage("ls_life")), execute)
})
