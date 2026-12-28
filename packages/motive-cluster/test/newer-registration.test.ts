import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect"
import { EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { TestClock } from "effect/testing"
import { Activity, Resource, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { Purge, StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { comesLate } from "../../motive/test/replaced-setup.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle, RecoveryReadiness, type Options } from "../src/index.js"
import { Mailbox } from "../src/internal.js"
import { Registry } from "../src/Runtime.js"

const Note = Schema.TaggedStruct("Note", {})
const Work = Activity.make("Work", { success: Schema.Void })
class Desk extends State.Atomic<Desk>()("Desk", {
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = Rules.of<typeof Desk>()(this, ({ invoke, on }) => [
    invoke(Work),
    on(Work.Done).update(Desk, ({ state }) => ({ log: state.log + "w" })),
    on(Note).update(Desk, ({ state }) => ({ log: state.log + "n" })),
  ])
}
const desk = Statechart.make(Desk, { accepts: [Note] })

const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Deadlines")
const File = Resource.make("File", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.expires(Ttl),
)
const Save = Activity.make("Save", { success: Schema.Struct({ key: File.Output }) })
class Shelf extends State.Atomic<Shelf>()("Shelf") {
  static rules = Rules.of<typeof Shelf>()(this, ({ provide }) => [provide(File)])
}
const shelf = Statechart.make(Shelf)
const file = shelf.resource(File)
const Shared = File.slot("Shared")
class Writer extends State.Atomic<Writer>()("Writer", {
  saved: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  notes: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
    invoke(Save).using(Shared),
    on(Save.Done).update(Writer, ({ state }) => ({ saved: state.saved + 1, notes: state.notes })),
    on(Save.Error),
    on(Note).update(Writer, ({ state }) => ({ saved: state.saved, notes: state.notes + 1 })),
  ])
}
const writer = Statechart.make(Writer, { accepts: [Note] })
const Soon = Timer.relative("Soon")
class Clocked extends State.Atomic<Clocked>()("Clocked", {
  rings: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = Rules.of<typeof Clocked>()(this, ({ arm, on }) => [
    arm(Soon),
    on(Soon.Done).update(Clocked, ({ state }) => ({ rings: state.rings + 1 })),
  ])
}
const clocked = Statechart.make(Clocked)
class Peer extends State.Atomic<Peer>()("Peer") {}
const peer = Statechart.make(Peer)

const timers = { timers: { Ttl: () => Effect.succeed(60_000) } }
const binding = File.toLayer(
  File.of({
    acquire: () => Effect.succeed("text"),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
    prepare: () => Effect.succeed("a"),
    abandon: () => Effect.void,
    settle: () => Effect.void,
  }),
)
const place = (handlers: Effect.Effect<typeof timers>) =>
  shelf
    .register(handlers, { access: [file.authorize({ output: () => true })] })
    .pipe(Effect.provide(binding))
/** The Activity of the writer publishes a file of the shelf when `work` ends. */
const write = (work: (idempotencyKey: string) => Effect.Effect<unknown>) =>
  writer.register(
    { activities: { Save: ({ idempotencyKey }) => Effect.as(work(idempotencyKey), { key: "text" }) } },
    { slots: { Shared: file.instance(Statechart.id("one")) } },
  )

const run = <A, E>(
  prefix: string,
  body: (
    logs: string[],
  ) => Effect.Effect<
    A,
    E,
    Engine.StatechartEngine | StatechartStorage | Engine.StatechartOps | RecoveryReadiness | Mailbox
  >,
  { hears, ...options }: Options & { readonly hears?: (line: string) => void } = {},
  file?: string,
) => {
  const logs: string[] = []
  const logger = Logger.make(({ logLevel, message }) => {
    if (logLevel !== "Warn" && logLevel !== "Error") return
    logs.push(String(message))
    hears?.(String(message))
  })
  return body(logs).pipe(
    Effect.provide(
      layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 50, ...options }).pipe(
        Layer.provideMerge(database({ prefix }, file)),
        Layer.provideMerge(Logger.layer([logger])),
      ),
    ),
  )
}
const soon = <A, E, R>(effect: Effect.Effect<A, E, R>, seconds = 15) =>
  Effect.timeout(effect, Duration.seconds(seconds))
const unmade = "The handlers of a registration cannot be made. What needs them waits."
const slow = "The handlers of a registration are not made yet. What needs them waits."

it.live("handler setup reports unexpected background defects once per activation", () =>
  run("newer_defect", (logs) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const target = { chartName: desk.name, instanceId: "one" }
      const handlers = { activities: { Work: () => Effect.never } }
      yield* desk.register(handlers)
      yield* engine.start(desk.name, target.instanceId)
      const message = "Could not prepare the machine's handlers."
      const reports = () => logs.filter((line) => line.includes(message))
      let beforeDefect: string[] | undefined
      const prepare = vi
        .spyOn(Registry.prototype, "make")
        .mockReturnValueOnce(Effect.interrupt)
        .mockReturnValueOnce(Effect.fail(new Engine.RuntimeStopped(target)))
        .mockImplementationOnce(() => {
          beforeDefect = reports()
          return Effect.die(new Error("first setup defect"))
        })
        .mockReturnValueOnce(Effect.die(new Error("second setup defect")))
      yield* desk.register(handlers)
      const mailbox = yield* Mailbox
      for (let i = 0; i < 4; i++) yield* mailbox.wake(target)
      yield* soon(engine.send(desk.name, target.instanceId, Note.make({})))
      expect(prepare.mock.calls.length).toBeGreaterThan(4)
      expect(beforeDefect).toEqual([])
      expect(reports()).toHaveLength(1)
    }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks()))),
  ),
)

for (const [title, failures, hangs] of [
  ["fail twice", 2, false],
  ["cannot be made until the next registration", Infinity, false],
  ["never end", Infinity, true],
] as const)
  it.live(
    `a machine in memory waits while the newest handlers ${title}, and its work goes on`,
    () =>
      run(`newer_${failures}_${hangs}`, (logs) =>
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const [entered, gate] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
          let [runs, builds] = [0, 0]
          const work = Effect.suspend(() => {
            runs++
            return Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(gate))
          })
          const handlers = { activities: { Work: () => work } }
          yield* peer.register()
          yield* desk.register(handlers)
          yield* engine.start(desk.name, "one")
          yield* Deferred.await(entered)
          yield* desk.register(
            Effect.suspend(() => {
              if (++builds > failures) return Effect.succeed(handlers)
              return hangs ? Effect.never : Effect.die(new Error("no settings yet"))
            }),
          )
          let refusals = 0
          const sent = yield* engine.send(desk.name, "one", Note.make({})).pipe(
            Effect.tapErrorTag("InvalidRegistrable", () => Effect.sync(() => refusals++)),
            Effect.retry({
              while: ({ _tag }) => _tag === "InvalidRegistrable",
              schedule: Schedule.spaced("50 millis"),
            }),
            Effect.forkScoped,
          )
          yield* Effect.repeat(
            Effect.sync(() => builds),
            { until: (count) => count >= (hangs ? 1 : 2), schedule: Schedule.spaced("20 millis") },
          )
          // Other machines on this runner do not wait.
          yield* soon(engine.start(peer.name, "other"), 5)
          yield* Deferred.succeed(gate, undefined)
          if (failures === Infinity) {
            expect(sent.pollUnsafe()).toBeUndefined()
            yield* desk.register(handlers)
          }
          const { states } = yield* soon(
            engine.snapshot(desk.name, "one").pipe(
              Effect.repeat({
                until: ({ states }) => /"log":"(wn|nw)"/.test(JSON.stringify(states)),
                schedule: Schedule.spaced("20 millis"),
              }),
            ),
          )
          expect(JSON.stringify(states)).toMatch(/"log":"(wn|nw)"/)
          expect(runs).toBe(1)
          if (hangs) expect(refusals).toBe(0)
          else expect(refusals).toBeGreaterThan(0)
          expect(logs.filter((line) => line.includes(unmade))).toHaveLength(hangs ? 0 : 1)
          expect(yield* (yield* Engine.StatechartOps).listParked(desk.name)).toEqual([])
        }).pipe(Effect.scoped),
      ),
    40000,
  )

// The first case needs them for the deadline in its step, the second for its work.
for (const [when, hangs] of [
  ["ends", false],
  ["begins", false],
  ["ends", true],
  ["begins", true],
] as const)
  it.live(
    `an Activity that ${when} waits for the newest handlers of its Resource's chart${hangs ? ", which never end" : ""}`,
    () =>
      run(`newer_provider_${when}_${hangs}`, (logs) =>
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const [working, finish] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
          let builds = 0
          const broken = Effect.suspend(() => {
            builds++
            return hangs ? Effect.never : Effect.die(new Error("no settings yet"))
          })
          yield* peer.register()
          yield* place(Effect.succeed(timers))
          yield* write(() => Effect.andThen(Deferred.succeed(working, undefined), Deferred.await(finish)))
          yield* engine.start(shelf.name, "one")
          if (when === "begins") yield* place(broken)
          yield* engine.start(writer.name, "one")
          if (when === "ends") {
            yield* Deferred.await(working)
            yield* place(broken)
          }
          yield* Deferred.succeed(finish, undefined)
          yield* Effect.repeat(
            Effect.sync(() => builds),
            { until: (count) => count >= (hangs ? 1 : 2), schedule: Schedule.spaced("20 millis") },
          ).pipe(soon)
          yield* soon(engine.start(peer.name, "other"), 5)
          const ops = yield* Engine.StatechartOps
          expect(yield* ops.listParked(writer.name)).toEqual([])
          yield* place(Effect.succeed(timers))
          yield* soon(
            engine.snapshot(writer.name, "one").pipe(
              Effect.repeat({
                until: ({ states }) => JSON.stringify(states).includes('"saved":1'),
                schedule: Schedule.spaced("20 millis"),
              }),
            ),
          )
          expect(yield* ops.listParked(writer.name)).toEqual([])
          expect(logs.filter((line) => line.includes(unmade))).toHaveLength(hangs ? 0 : 1)
          expect(logs.filter((line) => !line.includes(unmade))).toEqual([])
        }),
      ),
    40000,
  )

const settled = (id: string, holds: RegExp) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.snapshot(writer.name, id).pipe(
      Effect.repeat({
        until: ({ states }) => holds.test(JSON.stringify(states)),
        schedule: Schedule.spaced("20 millis"),
      }),
      soon,
    )
  })
it.live("a machine whose Activity waits to save a result still answers", () =>
  run("newer_answers", (logs) =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const finish = yield* Deferred.make<void>()
      let [runs, builds] = [0, 0]
      yield* place(Effect.succeed(timers))
      yield* write(() =>
        Effect.andThen(
          Effect.sync(() => runs++),
          Deferred.await(finish),
        ),
      )
      yield* engine.start(shelf.name, "one")
      const ids = ["goes on", "is interrupted"]
      for (const id of ids) yield* engine.start(writer.name, id)
      yield* Effect.repeat(
        Effect.sync(() => runs),
        { until: (count) => count === 2, schedule: Schedule.spaced("20 millis") },
      ).pipe(soon)
      yield* place(
        Effect.suspend(() => {
          builds++
          return Effect.die(new Error("no settings yet"))
        }),
      )
      yield* Deferred.succeed(finish, undefined)
      yield* Effect.repeat(
        Effect.sync(() => builds),
        { until: (count) => count >= 2, schedule: Schedule.spaced("20 millis") },
      ).pipe(soon)
      yield* soon(engine.send(writer.name, "goes on", Note.make({})), 5)
      yield* soon(engine.interrupt(writer.name, "is interrupted"), 5)
      yield* settled("goes on", /"saved":0,"notes":1/)
      yield* place(Effect.succeed(timers))
      yield* settled("goes on", /"saved":1,"notes":1/)
      expect((yield* engine.snapshot(writer.name, "is interrupted"))._tag).toBe("Interrupted")
      expect(runs).toBe(2)
      expect(yield* (yield* Engine.StatechartOps).listParked(writer.name)).toEqual([])
      expect(logs).toEqual([unmade])
    }),
  ),
)

it.live("an Activity whose result still waits when its runner closes runs again on the next one", () => {
  const file = join(mkdtempSync(join(tmpdir(), "motive-newer-")), "db.sqlite")
  const keys: string[] = []
  const working = Deferred.makeUnsafe<void>()
  const finish = Deferred.makeUnsafe<void>()
  const saves = write((key) =>
    Effect.sync(() => keys.push(key)).pipe(
      Effect.andThen(Deferred.succeed(working, undefined)),
      Effect.andThen(Deferred.await(finish)),
    ),
  )
  return Effect.gen(function* () {
    yield* run(
      "newer_again",
      (logs) =>
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          let builds = 0
          yield* place(Effect.succeed(timers))
          yield* saves
          yield* engine.start(shelf.name, "one")
          yield* engine.start(writer.name, "one")
          yield* soon(Deferred.await(working))
          yield* place(
            Effect.suspend(() => {
              builds++
              return Effect.die(new Error("no settings yet"))
            }),
          )
          yield* Deferred.succeed(finish, undefined)
          yield* Effect.repeat(
            Effect.sync(() => builds),
            { until: (count) => count >= 2, schedule: Schedule.spaced("20 millis") },
          ).pipe(soon)
          expect(logs).toEqual([unmade])
        }),
      {},
      file,
    )
    expect(keys).toHaveLength(1)
    yield* run(
      "newer_again",
      (logs) =>
        Effect.gen(function* () {
          yield* place(Effect.succeed(timers))
          yield* saves
          yield* settled("one", /"saved":1/)
          // The key is the same, so a service can recognise the second run.
          expect(keys).toEqual([keys[0], keys[0]])
          expect(yield* (yield* Engine.StatechartOps).listParked(writer.name)).toEqual([])
          expect(logs).toEqual([])
        }),
      {},
      file,
    )
  })
})

/** How many messages of one kind the machines of a chart have been sent. */
const stored = (prefix: string, chart: string, tag: string) =>
  Effect.flatMap(driverStorage, ({ db }) =>
    Effect.map(
      db.sql<{ found: number }>`SELECT CAST(COUNT(*) AS INTEGER) AS found
        FROM ${db.sql(prefix + "_c_messages")} WHERE entity_type=${"Statechart/" + chart} AND tag=${tag}`,
      ([row]) => Number(row!.found),
    ),
  )
/** How often a call can ask in this time, if only its own pauses count. */
const asksIn = (millis: number) => {
  let most = 1
  for (let time = 0; time <= millis; most++) time += Math.min(1000, 50 * 1.2 ** (most - 1))
  return most
}

it.live("a call that waits for handlers does not ask again at each step of other machines", () =>
  run("newer_quiet", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const handlers = { activities: { Work: () => Effect.never } }
      yield* peer.register()
      yield* desk.register(handlers)
      yield* engine.start(desk.name, "one")
      yield* desk.register(Effect.never)
      const before = yield* stored("newer_quiet", desk.name, "Apply")
      const from = performance.now()
      yield* Effect.forkScoped(engine.send(desk.name, "one", Note.make({})))
      for (let i = 0; i < 100; i++) yield* engine.start(peer.name, "other" + i)
      const asked = (yield* stored("newer_quiet", desk.name, "Apply")) - before
      expect(asked).toBeGreaterThan(0)
      expect(asked).toBeLessThanOrEqual(asksIn(performance.now() - from))
    }).pipe(Effect.scoped),
  ),
)

const server = (prefix: string, port: number) =>
  Effect.gen(function* () {
    const context = yield* Layer.buildWithScope(
      layerSingle({
        clusterPrefix: prefix + "_c",
        recoveryIntervalMillis: 50,
        runnerStorage: "sql",
        shardingConfig: {
          runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
          refreshAssignmentsInterval: 100,
          entityMessagePollInterval: 50,
          entityReplyPollInterval: 20,
        },
      }).pipe(Layer.provideMerge(database({ prefix }))),
      yield* Effect.scope,
    )
    const sharding = Context.get(context, Sharding.Sharding)
    return {
      engine: Context.get(context, Engine.StatechartEngine),
      run: Effect.provideContext(context),
      owns: (id: string) => sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default")),
    }
  })
// The other runner has the machine. This one made its handlers for a Resource.
describe.runIf(postgres)("a call to another runner", () => {
  it.live("does not ask again at each step of this one", () =>
    Effect.gen(function* () {
      const a = yield* server("newer_remote", 38701)
      const b = yield* server("newer_remote", 38702)
      const ids = Array.from({ length: 40 }, (_, i) => "writer" + i)
      yield* Effect.repeat(
        Effect.sync(
          () =>
            [...ids, "one"].every((id) => a.owns(id) !== b.owns(id)) &&
            [a, b].every(({ owns }) => ids.some(owns)),
        ),
        { until: (shared) => shared, schedule: Schedule.spaced("20 millis") },
      ).pipe(soon)
      const [there, here] = a.owns("one") ? [a, b] : [b, a]
      const working = yield* Deferred.make<void>()
      for (const { run } of [there, here]) {
        yield* run(place(Effect.succeed(timers)))
        yield* run(write(() => Effect.andThen(Deferred.succeed(working, undefined), Effect.never)))
      }
      yield* there.engine.start(shelf.name, "one")
      const mine = ids.find(here.owns)!
      yield* here.engine.start(writer.name, mine)
      yield* soon(Deferred.await(working))
      yield* there.run(place(Effect.never))
      const asked = here.run(stored("newer_remote", shelf.name, "Apply"))
      const before = yield* asked
      const from = performance.now()
      const call = yield* Effect.forkScoped(here.engine.start(shelf.name, "one"))
      for (let i = 0; i < 150; i++) yield* here.engine.send(writer.name, mine, Note.make({}))
      const asks = (yield* asked) - before
      expect(asks).toBeGreaterThan(0)
      expect(asks).toBeLessThanOrEqual(asksIn(performance.now() - from))
      yield* there.run(place(Effect.succeed(timers)))
      yield* soon(Fiber.join(call))
    }).pipe(Effect.scoped),
  )
})

it.live(
  "a machine with due work is woken less and less often while its handlers never end",
  () =>
    run("newer_slow", () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const bell = { timers: { Soon: () => Effect.succeed(100) } }
        yield* clocked.register(bell)
        yield* engine.start(clocked.name, "one")
        yield* clocked.register(Effect.never)
        const woken = stored("newer_slow", clocked.name, "Perform")
        const before = yield* woken
        const from = performance.now()
        yield* Effect.repeat(woken, {
          until: (count) => count - before >= 8,
          schedule: Schedule.spaced("20 millis"),
        }).pipe(soon)
        // The scan runs every 50 ms, and pauses 50, 100, 200, 400 and 800 ms. Two of the
        // wake-ups can have another reason, such as the timer itself.
        expect(performance.now() - from).toBeGreaterThan(700)
      }),
    ),
  20_000,
)

it.live("a machine with due work is not woken before its handlers are tried again", () =>
  run("newer_due", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      let builds = 0
      const bell = { timers: { Soon: () => Effect.succeed(300) } }
      yield* clocked.register(bell)
      yield* engine.start(clocked.name, "one")
      const before = yield* stored("newer_due", clocked.name, "Perform")
      yield* clocked.register(
        Effect.suspend(() => {
          builds++
          return Effect.die(new Error("no settings yet"))
        }),
      )
      yield* Effect.repeat(
        Effect.sync(() => builds),
        { until: (count) => count >= 5, schedule: Schedule.spaced("20 millis") },
      ).pipe(soon)
      // Without a pause, each of the scans in between would wake it.
      const woken = (yield* stored("newer_due", clocked.name, "Perform")) - before
      expect(woken).toBeLessThanOrEqual(builds + 3)
      yield* clocked.register(bell)
      yield* soon(
        engine.snapshot(clocked.name, "one").pipe(
          Effect.repeat({
            until: ({ states }) => JSON.stringify(states).includes('"rings":1'),
            schedule: Schedule.spaced("20 millis"),
          }),
        ),
      )
    }),
  ),
)

/** Wait until a machine has answered all its messages. */
const quiet = (prefix: string, id: string) =>
  Effect.flatMap(driverStorage, ({ db }) =>
    db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")}
      WHERE entity_id=${id} AND kind=0 AND processed=false`.pipe(
      Effect.repeat({ until: (rows) => !rows.length, schedule: Schedule.spaced("20 millis") }),
      soon,
    ),
  )

for (const [ends, title] of [
  ["made", "its handlers are made"],
  ["replaced", "a newer registration has ended a setup that hangs"],
  ["failed", "a newer registration follows a setup that failed late"],
  ["closed", "a setup has failed because its registration closed, and an older one is open"],
  ["earlier", "a setup has failed because its registration closed, and the older one had failed before"],
] as const)
  it.live(`a held event is applied once ${title}, without another message or a later scan`, () =>
    run(
      "newer_held_" + ends,
      (logs) =>
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const { duties } = yield* driverStorage
          const [building, ready] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
          const handlers = { activities: { Work: () => Effect.never } }
          const send = engine.send(desk.name, "one", Note.make({}), { discard: true })
          const fails = Effect.die(new Error("no settings yet"))
          const failed = Effect.repeat(
            Effect.sync(() => logs.includes(unmade)),
            { until: (told) => told, schedule: Schedule.spaced("20 millis") },
          ).pipe(soon)
          const closes = ends === "closed" || ends === "earlier"
          yield* desk.register(handlers)
          yield* engine.start(desk.name, "one")
          if (ends === "earlier") {
            let tries = 0
            yield* desk.register(Effect.suspend(() => (++tries === 1 ? fails : Effect.succeed(handlers))))
            yield* send
            yield* failed
          }
          const scope = yield* Scope.make()
          const setup = Effect.gen(function* () {
            yield* Deferred.succeed(building, undefined)
            yield* Deferred.await(ready)
            // The registration closes and the setup fails, before anybody notices the close.
            if (closes) yield* Scope.close(scope, Exit.void)
            return ends === "failed" || closes ? yield* fails : handlers
          })
          yield* Scope.provide(desk.register(setup), scope)
          if (ends !== "earlier") yield* send
          yield* soon(Deferred.await(building))
          yield* quiet("newer_held_" + ends, "one")
          // One scan finds the event. After that no scan finds anything, also if one
          // still comes from the start or from a registration.
          const { awaitReady } = yield* RecoveryReadiness
          yield* awaitReady
          const nothing = duties.live("no such chart", "", 0)
          const blind = vi.spyOn(duties, "live").mockReturnValue(nothing)
          yield* awaitReady
          yield* quiet("newer_held_" + ends, "one")
          // The pause after the first failure of the older one is over then.
          if (ends === "earlier") yield* Effect.sleep("300 millis")
          if (ends !== "replaced") yield* Deferred.succeed(ready, undefined)
          if (ends === "failed") {
            yield* failed
            // Nothing runs now, so the scan of the next registration has to find it.
            blind.mockRestore()
          }
          if (ends === "failed" || ends === "replaced") yield* desk.register(handlers)
          yield* engine.snapshot(desk.name, "one").pipe(
            Effect.repeat({
              until: ({ states }) => JSON.stringify(states).includes('"log":"n"'),
              schedule: Schedule.spaced("20 millis"),
            }),
            (applied) => soon(applied, 5),
          )
        }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks()))),
      { recoveryIntervalMillis: 60_000 },
    ),
  )

it.live("a held event is applied at once if a registration comes in its turn and needs no time", () =>
  run(
    "newer_between",
    () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const { duties } = yield* driverStorage
        const handlers = { activities: { Work: () => Effect.never } }
        yield* desk.register(handlers)
        yield* engine.start(desk.name, "one")
        const { awaitReady } = yield* RecoveryReadiness
        yield* awaitReady
        const nothing = duties.live("no such chart", "", 0)
        vi.spyOn(duties, "live").mockReturnValue(nothing)
        yield* awaitReady
        yield* desk.register(Effect.never)
        yield* engine.send(desk.name, "one", Note.make({}), { discard: true })
        yield* quiet("newer_between", "one")
        const late = yield* comesLate(yield* desk.registration(handlers))
        late.may = true
        // It ends the setup that hangs, which wakes the machine once.
        yield* desk.register(handlers)
        yield* late.came
        yield* engine.snapshot(desk.name, "one").pipe(
          Effect.repeat({
            until: ({ states }) => JSON.stringify(states).includes('"log":"n"'),
            schedule: Schedule.spaced("20 millis"),
          }),
          (applied) => soon(applied, 5),
        )
      }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks()))),
    { recoveryIntervalMillis: 60_000 },
  ),
)

it.live("a machine that is purged while its handlers are made is not woken", () =>
  run("newer_purged", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const { db } = yield* driverStorage
      const [building, ready] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const handlers = { activities: { Work: () => Effect.never } }
      yield* desk.register(handlers)
      yield* engine.start(desk.name, "one")
      yield* engine.interrupt(desk.name, "one")
      const setup = Effect.andThen(Deferred.succeed(building, undefined), Deferred.await(ready))
      // It goes on after the purge.
      yield* desk.register(Effect.as(Effect.uninterruptible(setup), handlers))
      // This fiber makes the handlers, and would wake the machine at its end.
      let making: Fiber.Fiber<unknown, unknown> | undefined
      vi.spyOn(Registry.prototype, "make").mockImplementationOnce(function (this: Registry, who, home) {
        return Effect.withFiber((fiber) => {
          making = fiber
          return this.make(who, home)
        })
      })
      yield* Effect.addFinalizer(() => Deferred.succeed(ready, undefined))
      const call = yield* Effect.forkScoped(engine.send(desk.name, "one", Note.make({})))
      yield* soon(Deferred.await(building))
      yield* Fiber.interrupt(call)
      yield* quiet("newer_purged", "one")
      const { purgedInstances } = yield* Purge.purgeEndedTree(db, {
        chartName: desk.name,
        instanceId: "one",
      }).pipe(Effect.retry(Schedule.spaced("20 millis")), soon)
      expect(purgedInstances).toBe(1)
      expect(making!.pollUnsafe()).toBeUndefined()
      yield* Deferred.succeed(ready, undefined)
      yield* soon(Fiber.await(making!))
      expect(yield* stored("newer_purged", desk.name, "Perform")).toBe(0)
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(() => vi.restoreAllMocks()))),
  ),
)

it.live("a machine that is purged during its turn stays away if a registration comes then", () =>
  run(
    "newer_purged_turn",
    () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const { db } = store
        const target = { chartName: desk.name, instanceId: "one" }
        const handlers = { activities: { Work: () => Effect.never } }
        yield* desk.register(handlers)
        yield* engine.start(desk.name, "one")
        yield* engine.interrupt(desk.name, "one")
        yield* quiet("newer_purged_turn", "one")
        const [missed, goesOn] = [yield* Deferred.make<boolean>(), yield* Deferred.make<void>()]
        const fork = Effect.runForkWith(yield* Effect.context<Engine.StatechartEngine>())
        yield* desk.register(handlers)
        let turn: Fiber.Fiber<unknown, unknown> | undefined
        // Only the registry of the turn, because each try asks for them too.
        vi.spyOn(Registry.prototype, "track").mockImplementationOnce(function (this: Registry, used) {
          const from = this.track(used)
          const take = from.getReady.bind(from)
          from.getReady = (who, home) => {
            fork(desk.register(handlers))
            return Effect.withFiber((fiber) => {
              turn = fiber
              return Effect.tap(take(who, home), (found) =>
                Effect.andThen(Deferred.succeed(missed, !found), Deferred.await(goesOn)),
              )
            })
          }
          return from
        })
        yield* (yield* Mailbox).wake(target)
        expect(yield* soon(Deferred.await(missed))).toBe(true)
        const { purgedInstances } = yield* Purge.purgeEndedTree(db, target)
        expect(purgedInstances).toBe(1)
        yield* Deferred.succeed(goesOn, undefined)
        yield* soon(Fiber.await(turn!))
        yield* quiet("newer_purged_turn", "one")
        expect(yield* stored("newer_purged_turn", desk.name, "Perform")).toBe(0)
        expect(yield* store.head(target)).toBeUndefined()
      }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks()))),
    { recoveryIntervalMillis: 60_000 },
  ),
)

it.live("an alarm that arrives after the purge of its machine does not bring it back", () => {
  const prefix = "newer_old_alarm"
  const path = join(mkdtempSync(join(tmpdir(), "motive-newer-")), "db.sqlite")
  const who = { chartName: clocked.name, instanceId: "one" }
  const bell = { timers: { Soon: () => Effect.succeed(3_600_000) } }
  const [opens, goesOn] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()]
  // The alarm waits for its machine to open, so the purge cannot remove it any more.
  const onGrant = () => Effect.andThen(Deferred.succeed(opens, undefined), Deferred.await(goesOn))
  const first = Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const { db } = yield* driverStorage
    yield* clocked.register(bell)
    yield* engine.start(clocked.name, "one")
    yield* engine.interrupt(clocked.name, "one")
    yield* db.sql`SELECT 1 FROM ${db.sql(prefix + "_c_messages")}
      WHERE kind=0 AND tag<>'Due' AND processed=false`.pipe(
      Effect.repeat({ until: (rows) => !rows.length, schedule: Schedule.spaced("20 millis") }),
      soon,
    )
  })
  const second = Effect.gen(function* () {
    const store = yield* driverStorage
    const { db } = store
    yield* db.sql`UPDATE ${db.sql(prefix + "_c_messages")} SET deliver_at=1 WHERE tag='Due'`
    yield* clocked.register(bell)
    yield* soon(Deferred.await(opens))
    expect(yield* Purge.purgeEndedTree(db, who)).toMatchObject({ purgedInstances: 1 })
    const step = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>()
    const track: Registry["track"] = Reflect.get(Registry.prototype, "track")
    vi.spyOn(Registry.prototype, "track").mockImplementationOnce(function (this: Registry, used) {
      Deferred.doneUnsafe(step, Effect.succeed(Fiber.getCurrent()!))
      return track.call(this, used)
    })
    yield* Deferred.succeed(goesOn, undefined)
    yield* soon(Effect.flatMap(Deferred.await(step), Fiber.await))
    expect(yield* store.head(who)).toBeUndefined()
    expect(yield* stored(prefix, clocked.name, "Perform")).toBe(0)
  }).pipe(Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())))
  return Effect.andThen(
    Effect.scoped(run(prefix, () => first, {}, path)),
    Effect.scoped(run(prefix, () => second, { onGrant, recoveryIntervalMillis: 60_000 }, path)),
  )
})

it.live("a wake-up from before a purge begins no setup for the purged machine", () =>
  run(
    "newer_late_wake",
    () =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const target = { chartName: desk.name, instanceId: "one" }
        yield* desk.register({ activities: { Work: () => Effect.never } })
        yield* engine.start(desk.name, "one")
        yield* engine.interrupt(desk.name, "one")
        yield* quiet("newer_late_wake", "one")
        let builds = 0
        yield* desk.register(
          Effect.suspend(() => {
            builds++
            return Effect.never
          }),
        )
        expect(yield* Purge.purgeEndedTree(store.db, target)).toMatchObject({ purgedInstances: 1 })
        yield* (yield* Mailbox).wake(target)
        yield* quiet("newer_late_wake", "one")
        expect(builds).toBe(0)
        expect(yield* store.head(target)).toBeUndefined()
      }),
    { recoveryIntervalMillis: 60_000 },
  ),
)

it.live("a runner closes although the newest handlers of its machine never end", () =>
  Effect.gen(function* () {
    const building = yield* Deferred.make<void>()
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(
      layerSingle({
        clusterPrefix: "newer_close_c",
        recoveryIntervalMillis: 50,
        // The runner would wait for an hour until it stops the machine.
        shardingConfig: { entityTerminationTimeout: "1 hour" },
      }).pipe(Layer.provideMerge(database({ prefix: "newer_close" }))),
      scope,
    )
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      yield* desk.register({ activities: { Work: () => Effect.never } })
      yield* engine.start(desk.name, "one")
      yield* desk.register(Effect.andThen(Deferred.succeed(building, undefined), Effect.never))
      yield* Effect.forkScoped(engine.send(desk.name, "one", Note.make({})))
      yield* soon(Deferred.await(building))
    }).pipe(Scope.provide(scope), Effect.provideContext(context))
    yield* soon(Scope.close(scope, Exit.void))
  }),
)

it.effect("handlers that take long are named once, and a new registration ends the wait", () => {
  const logs: unknown[] = []
  const logger = Logger.make(({ message }) => void logs.push(message))
  return Effect.gen(function* () {
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    const who = { chartName: desk.name, instanceId: "one" }
    registry.register(yield* desk.registration(Effect.never))
    const waiting = yield* Effect.forEach([1, 2], () => Effect.forkScoped(registry.make(who, scope)))
    yield* TestClock.adjust("9 seconds")
    expect(logs).toEqual([])
    yield* TestClock.adjust("1 minute")
    expect(logs).toHaveLength(1)
    registry.register(yield* desk.registration({ activities: { Work: () => Effect.never } }))
    yield* TestClock.adjust("100 millis")
    expect(yield* Effect.forEach(waiting, Fiber.join)).toEqual([undefined, undefined])
    expect(yield* registry.make(who, scope)).toBeDefined()
  }).pipe(Effect.provide(Logger.layer([logger])))
})

it.effect("a warning that throws does not stop handlers that take long", () => {
  const logger = Logger.make(() => {
    throw new Error("the logger failed")
  })
  return Effect.gen(function* () {
    const scope = yield* Effect.scope
    const registry = new Registry(scope)
    let builds = 0
    const handlers = { activities: { Work: () => Effect.never } }
    registry.register(
      yield* desk.registration(
        Effect.suspend(() => {
          builds++
          return Effect.as(Effect.sleep("11 seconds"), handlers)
        }),
      ),
    )
    const waiting = yield* Effect.forkScoped(
      registry.make({ chartName: desk.name, instanceId: "one" }, scope),
    )
    yield* TestClock.adjust("12 seconds")
    expect(yield* Fiber.join(waiting)).toBeDefined()
    expect(builds).toBe(1)
  }).pipe(Effect.provide(Logger.layer([logger])))
})

it.live(
  "a send goes on although the warning about its handlers throws",
  () =>
    run(
      "newer_logger",
      (logs) =>
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          const handlers = { activities: { Work: () => Effect.never } }
          const gate = yield* Deferred.make<void>()
          let [builds, stops] = [0, 0]
          yield* desk.register(handlers)
          yield* engine.start(desk.name, "one")
          yield* desk.register(
            Effect.suspend(() => {
              builds++
              return Deferred.await(gate).pipe(
                Effect.onInterrupt(() => Effect.sync(() => stops++)),
                Effect.as(handlers),
              )
            }),
          )
          const sent = yield* Effect.forkScoped(engine.send(desk.name, "one", Note.make({})))
          yield* Effect.repeat(
            Effect.sync(() => logs.length),
            { until: (count) => count > 0, schedule: Schedule.spaced("20 millis") },
          ).pipe((warned) => soon(warned, 25))
          yield* Deferred.succeed(gate, undefined)
          yield* soon(Fiber.join(sent))
          expect([builds, stops]).toEqual([1, 0])
          expect(logs).toEqual([slow])
        }).pipe(Effect.scoped),
      {
        hears: () => {
          throw new Error("the logger failed")
        },
      },
    ),
  40000,
)

it.effect("handlers that were made for a cold load can be slow again, and the log says so", () => {
  const logs: string[] = []
  const logger = Logger.make(({ message }) => void logs.push(String(message)))
  return Effect.gen(function* () {
    const registry = new Registry(yield* Effect.scope)
    const who = { chartName: desk.name, instanceId: "one" }
    let handlers: Effect.Effect<{ activities: { Work: () => Effect.Effect<never> } }> = Effect.never
    registry.register(yield* desk.registration(Effect.suspend(() => handlers)))
    const waits = Effect.gen(function* () {
      const waiting = yield* Effect.forkScoped(registry.make(who, yield* Effect.scope))
      yield* TestClock.adjust("11 seconds")
      yield* Fiber.interrupt(waiting)
    }).pipe(Effect.scoped)
    yield* waits
    handlers = Effect.die(new Error("no settings yet"))
    yield* Effect.scoped(Effect.flatMap(Effect.scope, (scope) => registry.make(who, scope)))
    expect(registry.rests(who)).toBeGreaterThan(0)
    expect(logs).toEqual([slow, unmade])
    // The runner loads the machine, which does not go through `make`.
    handlers = Effect.succeed({ activities: { Work: () => Effect.never } })
    yield* Effect.scoped(Effect.flatMap(Effect.scope, (scope) => registry.get(who, scope)))
    expect(registry.rests(who)).toBe(0)
    handlers = Effect.never
    yield* waits
    expect(logs).toEqual([slow, unmade, "The handlers of a registration are made now.", slow])
  }).pipe(Effect.provide(Logger.layer([logger])))
})
