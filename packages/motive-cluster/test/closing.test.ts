import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Deferred, Effect, Fiber, Layer, Option, Schedule, Schema } from "effect"
import { expect, it } from "vitest"
import { Activity, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { closes, closings } from "../../motive/test/closing.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

for (const [i, closing] of closings.entries())
  it.concurrent(`${closing.user} waits for ${closing.way} while the app closes`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "motive-closing-"))
    const prefix = "closing_" + i
    const engine = layerSingle({ clusterPrefix: prefix + "_c" }).pipe(
      Layer.provide(database({ prefix }, join(dir, "state.sqlite"))),
    )
    const result = await Effect.runPromise(
      closes((register) => Layer.provideMerge(register, engine), closing),
    ).finally(() => rmSync(dir, { recursive: true, force: true }))
    expect(result).toEqual({ log: closing.ends, parked: [] })
  })

const Told = Schema.TaggedStruct("Told", {})
const tellerRules = Rules.of<typeof Teller>()
class Teller extends State.Atomic<Teller>()("Teller") {
  static rules = tellerRules(this, ({ entry }) => [entry().emit(Told).emit(Told)])
}
const teller = Statechart.make(Teller)
const Work = Activity.make("Work", { success: Schema.Never })
const slowRules = Rules.of<typeof Slow>()
class Slow extends State.Atomic<Slow>()("Slow") {
  static rules = slowRules(this, ({ invoke }) => [invoke(Work)])
}
const slow = Statechart.make(Slow)

// The registrations outlive the runner here, so only the runner itself can tell
// that it closes. Cluster refuses to record how the work ended then, so the work
// goes back to its queue, and each wake-up would run it again.
for (const end of ["succeeds", "fails"] as const)
  it(
    `a notification that ${end} while its runner closes runs again on the next one, and not before`,
    () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const prefix = "closing_wakes_" + end
          const process = layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 60_000 })
          const store = yield* driverStorage
          const { sql } = store.db
          const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, until: (value: A) => boolean) =>
            read.pipe(
              Effect.repeat({ until, schedule: Schedule.spaced("20 millis") }),
              Effect.timeout("8 seconds"),
            )
          const who = { chartName: teller.name, instanceId: "one" }
          const [telling, working, closing] = [
            yield* Deferred.make<void>(),
            yield* Deferred.make<void>(),
            yield* Deferred.make<void>(),
          ]
          const [answer, cleaned] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
          const ready = yield* Deferred.make<Mailbox["Service"]>()
          let calls = 0
          const runner = yield* Effect.gen(function* () {
            const engine = yield* Engine.StatechartEngine
            yield* teller.register({
              emits: {
                Told: () =>
                  Effect.suspend(() => {
                    if (calls++) return Effect.die(new Error("refused"))
                    return Deferred.succeed(telling, undefined).pipe(
                      Effect.andThen(Deferred.await(answer)),
                      Effect.andThen(end === "fails" ? Effect.die(new Error("refused")) : Effect.void),
                    )
                  }),
              },
            })
            // Cluster closes the charts in reverse order, so this one holds the
            // runner open while the other machine still reads its wake-ups.
            yield* slow.register({
              activities: {
                Work: () =>
                  Deferred.succeed(working, undefined).pipe(
                    Effect.andThen(Effect.never),
                    Effect.ensuring(
                      Effect.andThen(Deferred.succeed(closing, undefined), Deferred.await(cleaned)),
                    ),
                  ),
              },
            })
            yield* engine.start(teller.name, who.instanceId)
            yield* engine.start(slow.name, "slow")
            yield* Effect.andThen(Deferred.await(telling), Deferred.await(working))
            return yield* Mailbox
          }).pipe(
            Effect.tap((mailbox) => Deferred.succeed(ready, mailbox)),
            Effect.provide(process, { local: true }),
            Effect.forkChild,
          )
          const mailbox = yield* Deferred.await(ready)
          yield* Deferred.await(closing).pipe(Effect.timeout("8 seconds"))
          const owed = store.duties.list(who)
          yield* Deferred.succeed(answer, undefined)
          yield* eventually(owed, (duties) => duties.every(({ status }) => status === "pending"))
          // By then the work that was released is due again.
          yield* Effect.sleep("400 millis")
          yield* Effect.repeat(mailbox.wake(who), { times: 39 })
          yield* eventually(
            sql`SELECT 1 FROM ${sql(prefix + "_c_messages")}
            WHERE entity_id=${who.instanceId} AND tag='Perform' AND processed=false`,
            (wakes) => wakes.length === 0,
          )
          yield* Deferred.succeed(cleaned, undefined)
          yield* Fiber.join(runner)
          expect(calls).toBe(1)
          expect(yield* owed).toMatchObject([
            { status: "pending", attempts: 1 },
            { status: "pending", attempts: 0 },
          ])

          // Its first scan finds the work. The next one is a minute later.
          yield* Effect.gen(function* () {
            yield* teller.register({
              emits: {
                Told: () =>
                  Effect.sync(() => {
                    calls++
                  }),
              },
            })
            yield* eventually(owed, (duties) => duties.length === 0)
          }).pipe(Effect.provide(process, { local: true }))
          expect(calls).toBe(3)
          expect(yield* store.head(who)).toMatchObject({ status: "running", incident_id: null })
        }).pipe(
          Effect.scoped,
          Effect.provide(database({ prefix: "closing_wakes_" + end }).pipe(Layer.orDie)),
        ),
      ),
    30000,
  )

const Go = Schema.TaggedStruct("Go", {})
const log = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const Soon = Timer.relative("Soon")
const Bell = Timer.relative("Bell")
const callerRules = Rules.of<typeof Caller>()
class Caller extends State.Compound<Caller>()("Caller", { log }) {
  static states = States.make(() => [Idle, Calling])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = callerRules(this, ({ arm, on }) => [
    arm(Soon),
    on(Soon.Done, Calling).update(Caller, ({ target }) => ({ log: target.log + "rang" })),
    on(Go, Calling).update(Caller, ({ target }) => ({ log: target.log + "went" })),
  ])
}
class Calling extends State.Atomic<Calling>()("Calling") {
  static rules = callerRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done)])
}
const caller = Statechart.make(Caller, { accepts: [Go] })
const Room = Resource.make("Room", { key: Schema.String, resource: Schema.String })
const hostRules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = hostRules(this, ({ provide }) => [provide(Room)])
}
const host = Statechart.make(Host)
const room = host.resource(Room)
const Shared = Room.slot("Shared")
const Sit = Activity.make("Sit", {
  input: Schema.Struct({ seat: Room.Input }),
  success: Schema.Void,
})
const visitorRules = Rules.of<typeof Visitor>()
class Visitor extends State.Compound<Visitor>()("Visitor", { log }) {
  static states = States.make(() => [Outside, Inside])
}
class Outside extends State.Atomic<Outside>()("Outside") {
  static rules = visitorRules(this, ({ on }) => [on(Go, Inside)])
}
class Inside extends State.Atomic<Inside>()("Inside") {
  static rules = visitorRules(this, ({ invoke, on }) => [
    invoke(Sit, ({ meta }) => ({ seat: Room.acquire(meta.instanceId) })).using(Shared),
    on(Sit.Done).update(Visitor, ({ target }) => ({ log: target.log + "sat" })),
    on(Sit.Error).update(Visitor, ({ target }) => ({ log: target.log + "failed" })),
  ])
}
const visitor = Statechart.make(Visitor, { accepts: [Go] })
const pairs = ["one", "two"]
type Uses = "an accepted event" | "an alarm" | "acquire" | "releaseGrant"

/** Three charts with five machines, all busy. The setup of each opens a connection that its
 * handlers use, and that takes a moment to close. The registrations outlive the server, so
 * a handler that fails while the server closes would count. */
const office = (prefix: string, slow: Uses, hostLast: boolean) =>
  Effect.gen(function* () {
    const process = layerSingle({ clusterPrefix: prefix + "_c" })
    const connections: { open: boolean; late: boolean }[] = []
    const began = yield* Deferred.make<void>()
    let first = true
    const connect = Effect.map(
      Effect.acquireRelease(
        Effect.sync(() => {
          const connection = { open: true, late: false, closing: Deferred.makeUnsafe<void>() }
          connections.push(connection)
          return connection
        }),
        (connection) =>
          Effect.suspend(() => {
            connection.open = false
            return Effect.andThen(Deferred.succeed(connection.closing, undefined), Effect.sleep(200))
          }),
      ),
      (connection) => (use: Uses) =>
        Effect.gen(function* () {
          if (first && use === slow) {
            yield* Deferred.succeed(began, undefined)
            // Longer than the other four need to close one after the other.
            yield* Effect.timeoutOption(Deferred.await(connection.closing), "1200 millis")
          }
          if (connection.open) return
          connection.late = true
          return yield* Effect.die(new Error("The connection is closed"))
        }),
    )
    const alarm = slow === "an alarm"
    const register = Effect.gen(function* () {
      const hosts = host.register(undefined, { access: [room.authorize({ input: () => true })] }).pipe(
        Effect.provide(
          Room.toLayer(
            Effect.map(connect, (use) =>
              Room.of({
                acquire: () => Effect.as(use("acquire"), "seat"),
                release: () => Effect.void,
                releaseGrant: () => use("releaseGrant"),
              }),
            ),
          ),
        ),
      )
      if (!hostLast) yield* hosts
      yield* caller.register(
        Effect.map(connect, (use) => ({
          timers: {
            Soon: () => (alarm ? 50 : 3_600_000),
            Bell: () => Effect.as(use(alarm ? "an alarm" : "an accepted event"), 3_600_000),
          },
        })),
      )
      yield* visitor.register(Effect.as(connect, { activities: { Sit: () => Effect.void } }), {
        slots: { Shared: room.instance(Statechart.id("host")) },
      })
      if (hostLast) yield* hosts
    })
    yield* Effect.gen(function* () {
      yield* register
      const engine = yield* Engine.StatechartEngine
      if (!hostLast) yield* engine.start(host.name, "host")
      for (const id of pairs) {
        yield* engine.start(caller.name, id)
        yield* engine.start(visitor.name, id)
      }
      if (hostLast) yield* engine.start(host.name, "host")
      for (const id of pairs) {
        if (!alarm) yield* engine.send(caller.name, id, Go.make({}), { discard: true })
        yield* engine.send(visitor.name, id, Go.make({}), { discard: true })
      }
      yield* Effect.timeout(Deferred.await(began), "8 seconds")
    }).pipe(Effect.provide(process, { local: true }))
    const left = connections.filter(({ open }) => open).length
    first = false
    const result = yield* Effect.gen(function* () {
      yield* register
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const logs = Effect.forEach(pairs, (id) =>
        Effect.gen(function* () {
          const [calls, visits] = [
            yield* Effect.option(engine.snapshot(caller.name, id)),
            yield* Effect.option(engine.snapshot(visitor.name, id)),
          ]
          return [
            Option.map(
              Option.flatMap(calls, (frame) => frame.at(Caller)),
              ({ log }) => log,
            ),
            Option.map(
              Option.flatMap(visits, (frame) => frame.at(Visitor)),
              ({ log }) => log,
            ),
          ].map(Option.getOrElse(() => "?"))
        }),
      )
      const done = (all: string[][]) => all.flat().every((log) => log.length > 1)
      yield* logs.pipe(
        Effect.repeat({ until: done, schedule: Schedule.spaced("50 millis") }),
        Effect.timeoutOption("8 seconds"),
      )
      const parked = yield* Effect.forEach([caller, visitor, host], ({ name }) => ops.listParked(name))
      return { logs: yield* logs, parked: parked.flat().map(({ target }) => target.chartName) }
    }).pipe(Effect.provide(process, { local: true }))
    return { ...result, left, late: connections.filter(({ late }) => late).length }
  }).pipe(Effect.scoped, Effect.provide(database({ prefix }).pipe(Layer.orDie)))

for (const [i, [slow, hostLast]] of (
  [
    ["an accepted event", false],
    ["an alarm", false],
    ["acquire", false],
    ["acquire", true],
    ["releaseGrant", false],
    ["releaseGrant", true],
  ] as const
).entries())
  it(
    `a server that closes during ${slow} closes the machines before what their setup opened` +
      (slow === "acquire" || slow === "releaseGrant"
        ? `, with the Resource made ${hostLast ? "last" : "first"}`
        : ""),
    async () => {
      const did = slow === "an alarm" ? "rang" : "went"
      expect(await Effect.runPromise(office("closing_order_" + i, slow, hostLast))).toEqual({
        logs: [
          [did, "sat"],
          [did, "sat"],
        ],
        parked: [],
        left: 0,
        late: 0,
      })
    },
    40000,
  )

it(
  "a server closes although a handler ends only when its own setup closes",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const process = layerSingle({
          clusterPrefix: "closing_waits_c",
          shardingConfig: { entityTerminationTimeout: "300 millis" },
        })
        const began = yield* Deferred.make<void>()
        const send = Effect.gen(function* () {
          yield* caller.register(
            Effect.map(
              Effect.acquireRelease(Deferred.make<void>(), (closed) => Deferred.succeed(closed, undefined)),
              (closed) => ({
                timers: {
                  Soon: () => 3_600_000,
                  Bell: () =>
                    Deferred.succeed(began, undefined).pipe(
                      Effect.andThen(Deferred.await(closed)),
                      Effect.as(3_600_000),
                    ),
                },
              }),
            ),
          )
          const engine = yield* Engine.StatechartEngine
          yield* engine.start(caller.name, "one")
          yield* engine.send(caller.name, "one", Go.make({}), { discard: true })
          yield* Deferred.await(began)
        })
        yield* send.pipe(Effect.provide(process, { local: true }), Effect.timeout("10 seconds"))
        const store = yield* driverStorage
        expect(yield* store.head({ chartName: caller.name, instanceId: "one" })).toMatchObject({ seq: 1 })
        yield* Effect.gen(function* () {
          yield* caller.register({ timers: { Soon: () => 3_600_000, Bell: () => 3_600_000 } })
          const engine = yield* Engine.StatechartEngine
          const read = Effect.map(engine.snapshot(caller.name, "one"), (frame) =>
            Option.map(frame.at(Caller), ({ log }) => log),
          )
          yield* read.pipe(
            Effect.repeat({ until: Option.contains("went"), schedule: Schedule.spaced("50 millis") }),
            Effect.timeout("8 seconds"),
          )
        }).pipe(Effect.provide(process, { local: true }))
      }).pipe(Effect.scoped, Effect.provide(database({ prefix: "closing_waits" }).pipe(Layer.orDie))),
    ),
  30000,
)
