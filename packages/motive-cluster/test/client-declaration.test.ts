import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import {
  Context,
  Effect,
  Layer,
  Option,
  PrimaryKey,
  Queue,
  Schedule,
  Schema,
  SchemaGetter,
  Scope,
  Stream,
} from "effect"
import { EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { Activity, Query, Resource, Rules, State, Statechart, Timer, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { database, postgres } from "../../motive-storage/test/backend.js"
import {
  layerMemory,
  layerSingle,
  layerWith,
  RecoveryReadiness,
  TimelySqlMessageStorage,
} from "../src/index.js"
import { Mailbox } from "../src/internal.js"

class Decode extends Context.Service<Decode, (text: string) => string>()("test/Decode") {}
const text = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((s: string) =>
      Effect.gen(function* () {
        const scope = yield* Effect.serviceOption(Scope.Scope)
        if (Option.isSome(scope) && scope.value.state._tag === "Closed")
          return yield* Effect.die(new Error("Decoder kept a closed scope"))
        return (yield* Decode)(s)
      }),
    ),
    encode: SchemaGetter.passthrough(),
  }),
)
class Append extends Schema.TaggedClass<Append, { readonly brand: unique symbol }>()("Append", {
  id: text,
}) {
  [PrimaryKey.symbol]() {
    return this.id
  }
}
class Copy extends State.Atomic<Copy>()("Copy", {
  saved: text.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Copy>()(this, ({ on }) => [
    on(Append).update(Copy, ({ event }) => ({ saved: event.id })),
  ])
}
const copy = Statechart.make(Copy, { accepts: [Append] })
const Seat = Resource.make("Seat", { key: Schema.String, resource: Schema.String })
const Bell = Timer.relative("Bell")
class Page extends State.Atomic<Page>()("Page", { log: text }) {
  static rules = Rules.of<typeof Page>()(this, ({ on, arm, provide, spawn }) => [
    spawn(copy),
    arm(Bell),
    on(Bell.Done),
    provide(Seat),
    on(Append).update(Page, ({ state, event }) => ({ log: state.log + event.id })),
  ])
}
const page = Statechart.make(Page, {
  accepts: [Append],
  input: Schema.Struct({ log: text }),
  init: ({ input }) => [new Page(input)],
})
const view = View.make(page).withView(
  "log",
  page.select(
    Query.gen(function* () {
      return (yield* Page).log
    }),
  ),
  { schema: Schema.String, error: Schema.Never },
)
const id = Statechart.id("one")
const event = { _tag: "Append", id: "a" }
const missing = <A, E, R>(command: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(command), (error) => {
    expect(error).toMatchObject({ _tag: "ChartNotRegistered", chartName: copy.name })
  })
const refused = Effect.gen(function* () {
  const client = (yield* copy.client)(id)
  yield* missing(client.start())
  yield* missing(client.send.Append({ id: "a" }))
  yield* missing(client.send.Append({ id: "b" }, { discard: true }))
  yield* missing(client.interrupt)
  yield* missing((yield* Engine.StatechartEngine).send(copy.name, id, event))
}).pipe(Effect.timeout("500 millis"))

it.live("a single runner refuses commands for an unregistered client immediately", () =>
  refused.pipe(Effect.provide(layerMemory())),
)

it.live("a runner that owns the shard requires registration even after declaring the child", () =>
  Effect.gen(function* () {
    const sharding = yield* Sharding.Sharding
    const shard = sharding.getShardId(EntityId.make(id), "default")
    yield* page.register({ timers: { Bell: () => 60_000 } })
    yield* page.client
    const engine = yield* Engine.StatechartEngine
    // The registered parent's declaration makes the child's codecs available for reads.
    expect(yield* Effect.flip(engine.snapshot(copy.name, id))).toMatchObject({
      _tag: "InstanceNotStarted",
    })
    yield* Effect.yieldNow.pipe(
      Effect.repeat({ until: () => sharding.hasShardId(shard), schedule: Schedule.spaced(10) }),
      Effect.timeout("5 seconds"),
    )
    yield* refused
    expect(yield* sharding.activeEntityCount).toBe(0)
  }).pipe(
    Effect.provideService(Decode, (s) => s),
    Effect.provide(
      layerSingle({ runnerStorage: postgres ? "sql" : "memory" }).pipe(
        Layer.provideMerge(database({ prefix: "client_local" })),
      ),
    ),
  ),
)

it.live("a registered parent's client rejects a different child under the same name", () =>
  Effect.gen(function* () {
    yield* page.register({ timers: { Bell: () => 60_000 } })
    yield* Statechart.make(Copy, { accepts: [Append] }).register()
    expect(yield* Effect.flip(page.client)).toMatchObject({
      _tag: "ChartRegistrationConflict",
      chartName: copy.name,
    })
  }).pipe(
    Effect.provideService(Decode, (s) => s),
    Effect.provide(layerMemory()),
  ),
)

const prefix = "client_declaration"
const node = (file: string, runner: boolean) =>
  Layer.build(
    layerSingle({
      runnerStorage: postgres ? "sql" : "memory",
      rediscoverMillis: 30,
      shardingConfig: {
        runnerAddress: runner ? Option.some(RunnerAddress.make("localhost", 34620)) : Option.none(),
      },
    }).pipe(Layer.provideMerge(database({ prefix }, file))),
  )

it.live(
  "a client declares codecs once and uses the machines of another runner",
  () =>
    Effect.gen(function* () {
      const folder = yield* Effect.acquireRelease(
        Effect.sync(() => mkdtempSync(join(tmpdir(), "client-declaration-"))),
        (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
      )
      const file = join(folder, "db.sqlite")
      const runner = yield* node(file, true)
      const remote = yield* node(file, false)
      const engine = Context.get(remote, Engine.StatechartEngine)
      const sharding = Context.get(remote, Sharding.Sharding)
      yield* Effect.gen(function* () {
        yield* copy.register()
        yield* page.register(
          { timers: { Bell: () => 60_000 } },
          { lineage: { release: "one", build: "one" } },
        )
      }).pipe(
        Effect.provideService(Decode, (s) => s),
        Effect.provideContext(runner),
      )
      expect(yield* Effect.flip(engine.start(page.name, id))).toMatchObject({ _tag: "ChartNotRegistered" })
      const decoded: string[] = []
      yield* engine.declare(page).pipe(
        Effect.provideService(Decode, (s) => {
          decoded.push(s)
          return s
        }),
        Effect.scoped,
      )
      const client = (yield* page.client.pipe(
        Effect.provideContext(remote),
        Effect.provideService(Decode, () => "wrong"),
      ))(id)
      expect(
        yield* Effect.flip(engine.declare(Statechart.make(Copy, { accepts: [Append] }))),
      ).toMatchObject({
        _tag: "ChartRegistrationConflict",
        chartName: copy.name,
      })
      expect(yield* client.start({ log: "+" })).toMatchObject({ outcome: "Started" })
      const changes = yield* Stream.toQueue(client.changes, { capacity: "unbounded" })
      const observed = yield* Stream.toQueue(engine.observeView(view, id, "log"), { capacity: "unbounded" })
      expect((yield* Queue.take(changes)).seq).toBe(1)
      expect((yield* Queue.take(observed)).value).toEqual({ _tag: "Some", value: "+" })
      const reply = yield* engine.send(page.name, id, event)
      expect(reply).toMatchObject({ outcome: "Handled", position: { seq: 2 } })
      if (!("result" in reply)) throw new Error("Missing remote decision")
      expect(Option.getOrThrow(reply.result.snapshot.at(Page)).log).toBe("+a")
      expect(decoded).toContain("a")
      expect((yield* Queue.take(changes)).seq).toBe(2)
      expect((yield* Queue.take(observed)).value).toEqual({ _tag: "Some", value: "+a" })
      const second = { ...event, id: "b" }
      yield* engine.send(page.name, id, second, { discard: true })
      expect(decoded).toContain("b")
      expect((yield* Queue.take(changes)).seq).toBe(3)
      for (const [key, seq] of [
        ["a", 2],
        ["b", 3],
      ] as const) {
        expect(yield* engine.send(page.name, id, { ...event, id: key })).toMatchObject({
          key,
          position: { seq },
        })
      }
      expect((yield* engine.readView(view, id, "log")).value).toEqual({ _tag: "Some", value: "+ab" })
      expect(Option.getOrThrow((yield* client.snapshot).at(Page)).log).toBe("+ab")
      expect((yield* engine.resourceLedger(page.name, id)).providers).toHaveLength(1)
      const child = yield* client.child(copy)
      const childReads: string[] = []
      yield* engine.declare(copy).pipe(
        Effect.provideService(Decode, (s) => {
          childReads.push(s)
          return s
        }),
        Effect.scoped,
      )
      // Neither lookup supplies the child's decoder again.
      yield* copy.client.pipe(Effect.provideContext(remote))
      yield* page.client.pipe(Effect.provideContext(remote))
      yield* engine.send(copy.name, child.id, { ...event, id: "direct" })
      expect(childReads).toContain("direct")
      yield* child.send.Append({ id: "child" })
      childReads.length = 0
      expect(Option.getOrThrow((yield* child.snapshot).at(Copy)).saved).toBe("child")
      expect(childReads).toContain("child")
      expect((yield* client.interrupt)._tag).toBe("Interrupted")
      expect((yield* client.awaitTerminal)._tag).toBe("Interrupted")
      expect((yield* client.timeline()).entries.map((entry) => entry.seq)).toEqual([1, 2, 3, 4])
      yield* Context.get(remote, RecoveryReadiness).awaitReady
      expect(yield* sharding.activeEntityCount).toBe(0)
    }).pipe(Effect.scoped, Effect.timeout("15 seconds")),
  20_000,
)

const Borrowed = Seat.slot("Borrowed")
const Sit = Activity.make("Sit", { input: Schema.Struct({ seat: Seat.Input }), success: Schema.Void })
class Room extends State.Atomic<Room>()("Room") {
  static rules = Rules.of<typeof Room>()(this, ({ provide }) => [provide(Seat)])
}
const room = Statechart.make(Room)
class Guest extends State.Atomic<Guest>()("Guest") {
  static rules = Rules.of<typeof Guest>()(this, ({ invoke, on }) => [
    invoke(Sit, () => ({ seat: Seat.acquire("seat") })).using(Borrowed),
    on(Sit.Done),
    on(Sit.Error),
  ])
}
const guest = Statechart.make(Guest)
class Visitor extends State.Atomic<Visitor>()("Guest") {}
const visitor = Statechart.make(Visitor)

it.live(
  "interrupt reads a previous release with a provider declared only on the client",
  () =>
    Effect.gen(function* () {
      const runner = yield* Layer.build(layerSingle({ rediscoverMillis: 30 }))
      const owner = Context.get(runner, Engine.StatechartEngine)
      const pool = room.resource(Seat)
      yield* room.register(undefined, { access: [pool.authorize({ input: () => true })] }).pipe(
        Effect.provideContext(runner),
        Effect.provide(
          Seat.toLayer(
            Seat.of({
              acquire: () => Effect.succeed("seat"),
              release: () => Effect.void,
              releaseGrant: () => Effect.void,
            }),
          ),
        ),
      )
      const original = yield* guest.registration(
        { activities: { Sit: () => Effect.never } },
        { slots: { Borrowed: pool.instance(id) } },
      )
      yield* owner.register(original)
      yield* owner.start(room.name, id)
      yield* owner.start(guest.name, id)
      const ended = yield* owner.interrupt(guest.name, id)
      expect(Object.values(ended.facets.delegations)).toHaveLength(1)

      // The client role belongs to the supplied Cluster, even when layerWith
      // receives no sharding options.
      const remote = yield* layerWith({ migrationSources: [original] }).pipe(
        Layer.provideMerge(
          TimelySqlMessageStorage.layerWith({ shardingConfig: { runnerAddress: Option.none() } }),
        ),
        Layer.build,
      )
      const client = Context.get(remote, Engine.StatechartEngine)
      yield* client.declare(visitor)
      yield* client.declare(room)
      const result = yield* client.interrupt(visitor.name, id)
      expect(result._tag).toBe("Interrupted")
      expect(result.seq).toBe(ended.seq)
      expect(result.program.chart).toBe(guest)
      expect(yield* Effect.flip(client.snapshot(visitor.name, id))).toMatchObject({
        _tag: "CheckpointIncompatible",
      })
    }).pipe(
      Effect.scoped,
      Effect.provide(database({ prefix: "client_source" })),
      Effect.timeout("10 seconds"),
    ),
  15_000,
)

it.live("declaring a child does not let a runner start it until it is registered", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const mailbox = yield* Mailbox
    yield* engine.declare(copy).pipe(Effect.provideService(Decode, () => "wrong"))
    expect(yield* Effect.flip(mailbox.wake({ chartName: copy.name, instanceId: id }))).toMatchObject({
      _tag: "ChartNotRegistered",
    })
    const other = Statechart.make(Copy, { accepts: [Append] })
    expect(yield* Effect.flip(other.register())).toMatchObject({ _tag: "ChartRegistrationConflict" })
    yield* page.register({ timers: { Bell: () => 60_000 } })
    const client = (yield* page.client)(id)
    expect(yield* Effect.flip(client.start({ log: "+" }))).toMatchObject({
      _tag: "ChartNotRegistered",
      chartName: copy.name,
    })
    yield* copy.register()
    expect((yield* client.start({ log: "+" })).outcome).toBe("Started")
    expect((yield* engine.send(copy.name, id, event)).outcome).toBe("Handled")
    expect(yield* engine.send(copy.name, id, event)).toMatchObject({ key: "a" })
  }).pipe(
    Effect.provideService(Decode, (s) => s),
    Effect.provide(layerSingle().pipe(Layer.provideMerge(database({ prefix: "client_upgrade" })))),
  ),
)
