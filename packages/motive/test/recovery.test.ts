import { decision } from "./decision-fault.js"
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
} from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { waitFor } from "./contract.js"

const Announce = Schema.TaggedStruct("Announce", {})
const Ping = Schema.TaggedStruct("Ping", {})
const Pong = Schema.TaggedStruct("Pong", {})
const rules = Rules.of<typeof Reporter>()
class Reporter extends State.Atomic<Reporter>()("Reporter") {
  static rules = rules(this, ({ entry, on }) => [
    entry().emit(Announce),
    on(Announce).emit(Ping).emit(Pong),
  ])
}
const reporter = Statechart.make(Reporter, { accepts: [Announce] })
const parked = (ops: Engine.StatechartOps["Service"], name: string, failed = 1) =>
  Effect.gen(function* () {
    for (let n = 0; n < 1000; n++) {
      const incident = (yield* ops.listParked(name))[0]
      if (incident?.duties.filter((d) => d.state === "Failed").length === failed) return incident
      yield* Effect.yieldNow
    }
    throw Error("Expected " + failed + " failed deliveries for " + name)
  })
function retry(i: Engine.Incident) {
  return { target: i.target, expectedIncidentId: i.incidentId }
}

it.effect("a failed entry emit retries the same boot action without a second birth or interrupt", () =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    const attempts: { key: string; mode: string }[] = []
    yield* reporter.register({
      emits: {
        Announce: ({ idempotencyKey, redelivery }) =>
          Effect.suspend(() => {
            attempts.push({ key: idempotencyKey, mode: redelivery })
            return attempts.length === 1 ? Effect.die("private payload") : Effect.void
          }),
      },
    })
    const c = (yield* reporter.client)(Statechart.id("entry"))
    yield* c.start()
    yield* TestClock.adjust(199)
    expect(attempts).toHaveLength(1)
    expect(yield* ops.listParked(reporter.name)).toEqual([])
    yield* ops.redriveOutbox(reporter.name, "entry")
    expect(attempts).toHaveLength(1)
    yield* TestClock.adjust(1)
    expect(attempts).toEqual([
      { key: expect.any(String), mode: "fresh" },
      { key: attempts[0]!.key, mode: "reclaimed" },
    ])
    expect(yield* c.snapshot).toMatchObject({ _tag: "Running", seq: 1 })
  }).pipe(Effect.provide(Engine.layerMemory)),
)

for (const first of ["Ping", "Pong"] as const)
  it.effect("both failed destinations survive " + first + " failing first and another failed replay", () =>
    Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      const firstMayFail = yield* Deferred.make<void>()
      const secondMayFail = yield* Deferred.make<void>()
      const both = yield* Deferred.make<void>()
      const delivered: string[] = []
      const calls: Record<string, string[]> = { Ping: [], Pong: [] }
      const handler = (name: string, key: string, mode: string) =>
        Effect.gen(function* () {
          const keys = calls[name]!
          keys.push(key)
          expect(mode).toBe(keys.length === 1 ? "fresh" : "reclaimed")
          if (keys.length === 1) {
            if (calls.Ping!.length && calls.Pong!.length) yield* Deferred.succeed(both, undefined)
            yield* Deferred.await(name === first ? firstMayFail : secondMayFail)
            return yield* Effect.die(name)
          }
          if (name === first && keys.length === 2) return yield* Effect.die(name)
          delivered.push(name)
        })
      yield* reporter.register({
        emits: {
          Ping: ({ idempotencyKey, redelivery }) => handler("Ping", idempotencyKey, redelivery),
          Pong: ({ idempotencyKey, redelivery }) => handler("Pong", idempotencyKey, redelivery),
        },
      })
      const c = (yield* reporter.client)(Statechart.id("both"))
      yield* c.start()
      yield* c.send.Announce()
      yield* Deferred.await(both)
      yield* Deferred.succeed(firstMayFail, undefined)
      yield* TestClock.adjust(200)
      expect(calls[first]).toHaveLength(2)
      yield* Deferred.succeed(secondMayFail, undefined)
      yield* TestClock.adjust(200)
      expect(delivered).toEqual([first === "Ping" ? "Pong" : "Ping"])
      yield* TestClock.adjust(200)
      expect(yield* ops.listParked(reporter.name)).toEqual([])
      expect(delivered.sort()).toEqual(["Ping", "Pong"])
      expect(calls[first]).toHaveLength(3)
      for (const keys of Object.values(calls)) expect(new Set(keys).size).toBe(1)
      expect((yield* c.snapshot).seq).toBe(2)
    }).pipe(Effect.provide(Engine.layerMemory)),
  )

it.effect(
  "an initial child notification is replayed on its parent, without repeating child binding delivery",
  () =>
    Effect.gen(function* () {
      let broken = true,
        bindings = 0
      const own = Rules.of<typeof Parent>()
      class Parent extends State.Atomic<Parent>()("Parent", { heard: Schema.optionalKey(Schema.String) }) {
        static rules = own(this, ({ spawn, on }) => [
          spawn(reporter),
          on(reporter.emits.Announce).update(Parent, () => {
            if (broken) throw Error("not yet")
            return { heard: "yes" }
          }),
        ])
      }
      const parent = Statechart.make(Parent)
      const ops = yield* Engine.StatechartOps
      yield* reporter.register({
        emits: {
          Announce: () =>
            Effect.sync(() => {
              bindings++
            }),
        },
      })
      yield* parent.register()
      const c = (yield* parent.client)(Statechart.id("notifications"))
      yield* c.start()
      const incident = yield* parked(ops, parent.name)
      expect(incident.duties).toContainEqual(
        expect.objectContaining({
          source: "Boot",
          kind: "ChildEmit",
          owner: expect.objectContaining({ chartName: reporter.name }),
        }),
      )
      broken = false
      yield* ops.redriveParked(retry(incident))
      yield* TestClock.adjust(0)
      expect((yield* c.snapshot).states[0]).toMatchObject({ heard: "yes" })
      expect(bindings).toBe(1)
    }).pipe(Effect.provide(Engine.layerMemory)),
)

const Page = Resource.make("Page", { key: Schema.String, resource: Schema.String }).pipe(
  Resource.eraseOnAcknowledged(Schema.String),
)
const Obtain = Activity.make("Obtain", {
  input: Schema.Struct({ data: Page.Input }),
  success: Schema.Never,
})
const Finish = Schema.TaggedStruct("Finish", {})
for (const replace of [false, true])
  it.effect("a failed child stop preserves the receipt and all duties, replacement=" + replace, () =>
    Effect.gen(function* () {
      const childRules = Rules.of<typeof Kid>()
      const order: string[] = []
      let exits = 0
      class Kid extends State.Atomic<Kid>()("Kid", { n: Schema.optionalKey(Schema.Int) }) {
        static rules = childRules(this, ({ entry, exit }) => [
          entry().update(Kid, () => {
            order.push("born")
            return { n: 0 }
          }),
          exit().update(Kid, () => {
            if (++exits === 1) throw Error("exit failed")
            order.push("cancelled")
            return { n: 1 }
          }),
        ])
      }
      const worker = Statechart.make(Kid)
      const tree = Rules.of<typeof Desk>()
      class Desk extends State.Compound<Desk>()("Desk") {
        static states = States.make(() => [Here, There])
        static rules = tree(this, ({ provide }) => [provide(Page)])
      }
      class Here extends State.Atomic<Here>()("Here") {
        static rules = tree(this, ({ spawn, on }) => [
          spawn(worker),
          on(Finish, There)
            .emit(Ping)
            .acknowledge(Page, () => ({ key: "x", evidence: "done" })),
          on(Announce, Here)
            .reenter()
            .emit(Ping)
            .acknowledge(Page, () => ({ key: "x", evidence: "done" })),
        ])
      }
      class There extends State.Atomic<There>()("There") {}
      const chart = Statechart.make(Desk, { accepts: [Finish, Announce] })
      const delivered: string[] = []
      const hooks = Page.toLayer({
        settle: ({ key }) => Effect.sync(() => delivered.push("erase-" + key)),
      })
      yield* worker.register()
      yield* chart
        .register({ emits: { Ping: () => Effect.sync(() => delivered.push("notice")) } })
        .pipe(Effect.provide(hooks))
      const e = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const client = (yield* chart.client)(Statechart.id("desk"))
      yield* client.start()
      const original = yield* client.child(worker)
      yield* original.snapshot
      const event = { _tag: replace ? "Announce" : "Finish" }
      const send = e.send(chart.name, client.id, event, { messageId: "once" })
      const receipt = { outcome: "Handled", position: { seq: 2 } }
      expect(yield* send).toMatchObject(receipt)
      const incident = yield* parked(ops, chart.name)
      const stop = incident.duties.find((d) => d.kind === "Stop")!
      expect(stop).toMatchObject({ source: "Step", state: "Failed", seq: 2, attempts: 1 })
      expect(
        incident.duties
          .filter((d) => d.state === "Deferred")
          .map((d) => d.kind)
          .sort(),
      ).toEqual([])
      expect(yield* send).toMatchObject({ ...receipt, key: "once" })
      expect((yield* Effect.flip(e.send(chart.name, client.id, event)))._tag).toBe("InstanceParked")
      yield* TestClock.adjust(0)
      expect(order).toEqual(["born"])
      expect(delivered.sort()).toEqual(["erase-x", "notice"])
      expect((yield* ops.redriveParked({ ...retry(incident), dutyId: stop.id })).outcome).toBe(
        "ReplayCommitted",
      )
      yield* TestClock.adjust(0)
      expect(yield* original.snapshot).toMatchObject({ _tag: "Cancelled", seq: 2 })
      expect(order).toEqual(replace ? ["born", "cancelled", "born"] : ["born", "cancelled"])
      expect(delivered.sort()).toEqual(["erase-x", "notice"])
      expect(yield* ops.listParked(chart.name)).toEqual([])
      expect(yield* send).toMatchObject({ ...receipt, key: "once" })
      expect((yield* client.snapshot).seq).toBe(2)
    }).pipe(Effect.provide(Engine.layerMemory)),
  )

it.effect("the initial grant release retries even after terminal entry", () =>
  Effect.gen(function* () {
    const tree = Rules.of<typeof Library>()
    class Library extends State.Compound<Library>()("Library") {
      static states = States.make(() => [Transient, End])
      static rules = tree(this, ({ provide }) => [provide(Page)])
    }
    const Load = Activity.make("Load", { input: Schema.Struct({ data: Page.Input }), success: Schema.Void })
    class Transient extends State.Atomic<Transient>()("Transient") {
      static rules = tree(this, ({ invoke, on }) => [
        invoke(Load, () => ({ data: Page.acquire("initial") })),
        on(Load.Error),
        on(Load.Done, End),
      ])
    }
    class End extends State.Done<End>()("End") {}
    const chart = Statechart.make(Library)
    const ops = yield* Engine.StatechartOps
    const releases: string[] = []
    const hooks = Page.toLayer(
      Page.of({
        acquire: () => Effect.succeed("initial"),
        release: () => Effect.void,
        settle: () => Effect.void,
        releaseGrant: ({ commit }) =>
          Effect.suspend(() => {
            releases.push(commit.id)
            return releases.length === 1 ? Effect.die("offline") : Effect.void
          }),
      }),
    )
    yield* chart.register({ activities: { Load: () => Effect.void } }).pipe(Effect.provide(hooks))
    const c = (yield* chart.client)(Statechart.id("initial-release"))
    yield* c.start()
    yield* TestClock.adjust(200)
    expect(yield* ops.listParked(chart.name)).toEqual([])
    expect(releases).toEqual([expect.any(String), releases[0]])
    expect(yield* c.snapshot).toMatchObject({ _tag: "Done", seq: 2 })
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("a terminal acknowledgement and grant release keep their scoped provider until both finish", () =>
  Effect.gen(function* () {
    const tree = Rules.of<typeof Root>()
    class Root extends State.Compound<Root>()("Files") {
      static states = States.make(() => [Reading, End])
      static rules = tree(this, ({ provide }) => [provide(Page)])
    }
    class Reading extends State.Atomic<Reading>()("Reading") {
      static rules = tree(this, ({ invoke, on }) => [
        invoke(Obtain, () => ({ data: Page.acquire("held") })),
        on(Obtain.Error),
        on(Finish, End).acknowledge(Page, () => ({ key: "held", evidence: "done" })),
      ])
    }
    class End extends State.Done<End>()("End") {}
    const chart = Statechart.make(Root, { accepts: [Finish] })
    const held = yield* Deferred.make<void>(),
      close = yield* Deferred.make<void>(),
      both = yield* Deferred.make<void>()
    const erase = yield* Deferred.make<void>(),
      release = yield* Deferred.make<void>()
    const order: string[] = []
    const action = (name: string, go: Deferred.Deferred<void>) =>
      Effect.gen(function* () {
        order.push(name)
        if (order.length === 2) yield* Deferred.succeed(both, undefined)
        yield* Deferred.await(go)
        order.push(name + " done")
      })
    const hooks = Page.toLayer(
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            order.push("closed")
            yield* Deferred.succeed(close, undefined)
          }),
        )
        return Page.of({
          acquire: () => Effect.succeed("held"),
          release: () => Effect.void,
          releaseGrant: () => action("release", release),
          settle: () => action("erase", erase),
        })
      }),
    )
    yield* chart
      .register({
        activities: { Obtain: () => Effect.andThen(Deferred.succeed(held, undefined), Effect.never) },
      })
      .pipe(Effect.provide(hooks))
    const c = (yield* chart.client)(Statechart.id("terminal"))
    yield* c.start()
    yield* Deferred.await(held)
    yield* c.send.Finish()
    yield* Deferred.await(both)
    yield* Deferred.succeed(erase, undefined)
    yield* TestClock.adjust(0)
    expect(order).not.toContain("closed")
    yield* Deferred.succeed(release, undefined)
    yield* Deferred.await(close)
    expect(order.slice(-3)).toEqual(["erase done", "release done", "closed"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

for (const phase of ["expiry", "settlement"] as const)
  it.effect("publishes only live preparations after a failure in " + phase, () =>
    Effect.gen(function* () {
      const ttl = Timer.relative("TTL", { input: Schema.String }).each("Expiry")
      const Store = Resource.make("Store", { key: Schema.String, resource: Schema.String }).pipe(
        Resource.expires(ttl),
      )
      const Write = Activity.make("Write", { success: Store.Output })
      const tree = Rules.of<typeof Writer>()
      class Writer extends State.Atomic<Writer>()("Writer", { saved: Schema.optionalKey(Schema.String) }) {
        static rules = tree(this, ({ provide, invoke, on }) => [
          provide(Store),
          invoke(Write),
          on(Write.Done).update(Writer, ({ event }) => ({ saved: event.value })),
          on(Write.Error),
        ])
      }
      const chart = Statechart.make(Writer)
      const release = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Effect.asVoid(Deferred.succeed(release, undefined)))
      const attempts: string[] = []
      const log: string[] = []
      let live: string | undefined
      let preparations = 0,
        resolutions = 0,
        settlements = 0
      const provider = Store.toLayer({
        prepare: () =>
          Effect.sync(() => {
            live = "key-" + ++preparations
            log.push("prepare " + live)
            return live
          }),
        abandon: () =>
          Effect.gen(function* () {
            yield* Deferred.await(release)
            log.push("abandon " + live)
            live = undefined
          }),
        settle: ({ _tag, key }) =>
          Effect.suspend(() => {
            if (_tag !== "Publish") return Effect.void
            log.push("publish " + key)
            if (key !== live) return Effect.die("settling abandoned preparation")
            if (++settlements === 1 && phase === "settlement") return Effect.die("offline")
            return Effect.void
          }),
      })
      yield* chart
        .register({
          activities: {
            Write: ({ idempotencyKey }) =>
              Effect.sync(() => {
                attempts.push(idempotencyKey)
                return "material"
              }),
          },
          timers: {
            TTL: () => (++resolutions === 1 && phase === "expiry" ? Effect.die("clock unavailable") : 1000),
          },
        })
        .pipe(Effect.provide(provider))
      const e = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* e.start(chart.name, phase)
      const precommit = phase === "expiry"
      if (precommit) {
        const incident = yield* parked(ops, chart.name)
        expect(incident.seq).toBe(1)
        expect(incident.duties).toContainEqual(
          expect.objectContaining({ kind: "Publish", source: "Held", state: "Failed" }),
        )
        yield* ops.redriveParked(retry(incident))
      } else {
        yield* TestClock.adjust(200)
        expect(yield* ops.listParked(chart.name)).toEqual([])
      }
      // A redrive may arrive before the old host finishes abandoning.
      yield* TestClock.adjust(0)
      if (precommit) expect(log).toEqual(["prepare key-1"])
      yield* Deferred.succeed(release, undefined)
      const done = yield* waitFor(e, chart.name, phase, (s) => s.activities.length === 0)
      expect(done.states[0]).toMatchObject({ saved: precommit ? "key-2" : "key-1" })
      expect(log).toEqual(
        precommit
          ? ["prepare key-1", "abandon key-1", "prepare key-2", "publish key-2"]
          : ["prepare key-1", "publish key-1", "publish key-1"],
      )
      expect(resolutions).toBe(precommit ? 2 : 1)
      expect(attempts).toHaveLength(precommit ? 2 : 1)
      expect(new Set(attempts).size).toBe(1)
      expect(yield* ops.listParked(chart.name)).toEqual([])
    }).pipe(Effect.provide(Engine.layerMemory)),
  )

it.effect("a self-interrupted Publish retries the committed manifest without preparing again", () =>
  Effect.gen(function* () {
    const Create = Activity.make("Create", { success: Schema.Struct({ page: Page.Output }) })
    const tree = Rules.of<typeof Creator>()
    class Creator extends State.Atomic<Creator>()("Creator", { key: Schema.optionalKey(Schema.String) }) {
      static rules = tree(this, ({ provide, invoke, on }) => [
        provide(Page),
        invoke(Create),
        on(Create.Done).update(Creator, ({ event }) => ({ key: event.value.page })),
        on(Create.Error),
      ])
    }
    const chart = Statechart.make(Creator)
    let prepares = 0,
      handlers = 0
    const settlements: string[] = []
    const hooks = Page.toLayer(
      Page.of({
        prepare: () => Effect.sync(() => "key-" + ++prepares),
        abandon: () => Effect.void,
        settle: ({ commit }) =>
          Effect.suspend(() => {
            settlements.push(commit.id)
            return settlements.length === 1 ? Effect.interrupt : Effect.void
          }),
      }),
    )
    yield* chart
      .register({ activities: { Create: () => Effect.sync(() => ({ page: "draft-" + ++handlers })) } })
      .pipe(Effect.provide(hooks))
    const e = yield* Engine.StatechartEngine,
      ops = yield* Engine.StatechartOps
    yield* e.start(chart.name, "x")
    yield* TestClock.adjust(200)
    expect(yield* ops.listParked(chart.name)).toEqual([])
    expect((yield* waitFor(e, chart.name, "x", (s) => s.seq === 3)).states[0]).toMatchObject({
      key: "key-1",
    })
    expect([prepares, handlers]).toEqual([1, 1])
    expect(settlements).toEqual([expect.any(String), settlements[0]])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("a failed or cancelled birth releases the activation and a new start acquires a fresh one", () =>
  Effect.gen(function* () {
    const Slow = Timer.relative("Slow")
    let invalid = true,
      cancel = false,
      opens = 0,
      closes = 0
    const pending = yield* Deferred.make<void>(),
      closed = yield* Deferred.make<void>()
    const tree = Rules.of<typeof Loading>()
    class Loading extends State.Atomic<Loading>()("Loading") {
      static rules = tree(this, ({ arm, on }) => [arm(Slow), on(Slow.Done)])
    }
    const chart = Statechart.make(Loading, {
      input: Schema.Void,
      init: () => {
        if (invalid) throw Error("broken")
        return [new Loading({})]
      },
    })
    yield* chart.register(
      Effect.gen(function* () {
        opens++
        yield* Effect.addFinalizer(() =>
          Effect.suspend(() =>
            ++closes === 3 ? Effect.asVoid(Deferred.succeed(closed, undefined)) : Effect.void,
          ),
        )
        return {
          timers: {
            Slow: () => (cancel ? Effect.andThen(Deferred.succeed(pending, undefined), Effect.never) : 100),
          },
        }
      }),
    )
    const e = yield* Engine.StatechartEngine
    const start = e.start(chart.name, "recover", Engine.StartInput.make({ input: undefined }))
    expect((yield* Effect.flip(start))._tag).toBe("StepDefect")
    expect([opens, closes]).toEqual([1, 1])
    invalid = false
    cancel = true
    const inFlight = yield* Effect.forkChild(start)
    yield* Deferred.await(pending)
    yield* Fiber.interrupt(inFlight)
    expect([opens, closes]).toEqual([2, 2])
    expect((yield* Effect.flip(e.snapshot(chart.name, "recover")))._tag).toBe("InstanceNotStarted")
    cancel = false
    let refreshed = false
    yield* chart.register(
      Effect.gen(function* () {
        refreshed = true
        opens++
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            closes++
            Deferred.doneUnsafe(closed, Effect.void)
          }),
        )
        return { timers: { Slow: () => 200 } }
      }),
    )
    expect((yield* start).outcome).toBe("Started")
    expect(refreshed).toBe(true)
    yield* e.interrupt(chart.name, "recover")
    yield* Deferred.await(closed)
    expect([opens, closes]).toEqual([3, 3])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("an initial release of a private key on entry replays the committed acknowledgement", () =>
  Effect.gen(function* () {
    const tree = Rules.of<typeof Inbox>()
    class Inbox extends State.Atomic<Inbox>()("Inbox") {
      static rules = tree(this, ({ provide, entry }) => [
        provide(Page),
        entry().acknowledge(Page, () => ({ key: "draft", evidence: "received" })),
      ])
    }
    const chart = Statechart.make(Inbox)
    const commits: string[] = []
    const hooks = Page.toLayer(
      Page.of({
        acquire: () => Effect.die("unreachable"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
        settle: ({ commit }) =>
          Effect.suspend(() => {
            commits.push(commit.id)
            return commits.length === 1 ? Effect.die("offline") : Effect.void
          }),
      }),
    )
    yield* chart.register().pipe(Effect.provide(hooks))
    const c = (yield* chart.client)(Statechart.id("boot"))
    const ops = yield* Engine.StatechartOps
    yield* c.start()
    yield* TestClock.adjust(200)
    expect(yield* ops.listParked(chart.name)).toEqual([])
    expect(commits).toEqual([expect.any(String), commits[0]])
    expect(yield* c.snapshot).toMatchObject({ _tag: "Running", seq: 1 })
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const Drop = Activity.make("Drop", { success: Schema.Void, sends: [Ping] })
const dropRules = Rules.of<typeof Dropper>()
class Dropper extends State.Atomic<Dropper>()("Dropper") {
  static rules = dropRules(this, ({ invoke, on }) => [
    invoke(Drop),
    on(Drop.Done),
    on(Ping),
    on(Announce).when((): boolean => {
      throw new Error("offline")
    }),
  ])
}
const dropper = Statechart.make(Dropper, { accepts: [Announce] })
it.live("closes while the Activity of a parked machine reports something as it stops", () =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    const stopping = yield* Deferred.make<void>()
    yield* dropper.register({
      activities: {
        Drop: ({ send }) =>
          Effect.onInterrupt(Effect.never, () =>
            Effect.andThen(Deferred.succeed(stopping, undefined), Effect.ignore(send(Ping.make({})))),
          ),
      },
    })
    const c = (yield* dropper.client)(Statechart.id("closing"))
    yield* c.start()
    yield* c.send.Announce({}, { discard: true })
    yield* parked(ops, dropper.name)
    yield* Deferred.await(stopping)
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)

const Leave = Schema.TaggedStruct("Leave", {})
const Reopen = Timer.relative("Reopen")
const siteRules = Rules.of<typeof Site>()
class Site extends State.Compound<Site>()("Site") {
  static states = States.make(() => [Open, Shut])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = siteRules(this, ({ spawn, on }) => [spawn(dropper), on(dropper.Defect), on(Leave, Shut)])
}
class Shut extends State.Atomic<Shut>()("Shut") {
  static rules = siteRules(this, ({ arm, on }) => [arm(Reopen), on(Reopen.Done, Open)])
}
const site = Statechart.make(Site, { accepts: [Leave] })
const foremanRules = Rules.of<typeof Foreman>()
class Foreman extends State.Atomic<Foreman>()("Foreman") {
  static rules = foremanRules(this, ({ spawn, on }) => [
    spawn(site),
    on(site.Defect),
    on(Announce).when((): boolean => {
      throw new Error("offline")
    }),
  ])
}
const foreman = Statechart.make(Foreman, { accepts: [Announce] })
/** A foreman who parks when asked to announce something, a site, and a dropper that reports as it stops. */
const crew = Effect.gen(function* () {
  const engine = yield* Engine.StatechartEngine
  const ops = yield* Engine.StatechartOps
  const running = yield* Deferred.make<void>()
  const asked = yield* Deferred.make<void>()
  const answer = yield* Deferred.make<void>()
  yield* dropper.register({
    activities: {
      Drop: ({ send }) =>
        Deferred.succeed(running, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Effect.ignore(send(Ping.make({})))),
        ),
    },
  })
  yield* site.register({
    timers: {
      Reopen: () =>
        Deferred.succeed(asked, undefined).pipe(Effect.andThen(Deferred.await(answer)), Effect.as(60_000)),
    },
  })
  yield* foreman.register()
  yield* engine.start(foreman.name, "main")
  yield* Deferred.await(running)
  return {
    leave: Effect.gen(function* () {
      const { children } = yield* engine.snapshot(foreman.name, "main")
      return yield* engine.send(site.name, Identity.child(children[0]!), Leave.make({}))
    }),
    asked: Deferred.await(asked),
    answer: Deferred.succeed(answer, undefined),
    park: Effect.gen(function* () {
      yield* engine.send(foreman.name, "main", Announce.make({}), { discard: true })
      return yield* parked(ops, foreman.name)
    }),
    interrupt: (incident: Engine.Incident) =>
      Effect.suspend(() => {
        return ops.interruptParked(retry(incident))
      }),
  }
})
it.live("closes while an Activity below a parked machine reports something as it stops", () =>
  Effect.flatMap(crew, ({ park }) => park).pipe(
    Effect.provide(Engine.layerMemory),
    Effect.timeout("3 seconds"),
  ),
)
it.live("an interrupt ends an Activity below the machine that reports something as it stops", () =>
  Effect.gen(function* () {
    const { park, interrupt } = yield* crew
    expect(yield* interrupt(yield* park)).toMatchObject({ outcome: "Interrupted" })
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)
it.live("an interrupt ends a machine that was about to stop its own child", () =>
  Effect.gen(function* () {
    const { leave, asked, answer, park, interrupt } = yield* crew
    const left = yield* Effect.forkChild(leave)
    yield* asked
    const incident = yield* park
    yield* answer
    expect(yield* interrupt(incident)).toMatchObject({ outcome: "Interrupted" })
    expect(yield* Fiber.join(left)).toMatchObject({ outcome: "Handled" })
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)

const Push = Schema.TaggedStruct("Push", {})
const Opened = Schema.TaggedStruct("Opened", {})
const Swing = Timer.relative("Swing")
const doorRules = Rules.of<typeof Door>()
class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Ajar])
}
class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = doorRules(this, ({ on }) => [on(Push, Ajar), on(Ping).emit(Opened)])
}
class Ajar extends State.Atomic<Ajar>()("Ajar") {
  static rules = doorRules(this, ({ arm, on }) => [arm(Swing), on(Swing.Done, Closed)])
}
const door = Statechart.make(Door, { accepts: [Push, Ping] })
/** A door whose timer and notification do what `next` says, and a root that is parked on one of them. */
const stuckDoor = (event: typeof Push.Type | typeof Ping.Type) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const calls: string[] = []
    let next: Effect.Effect<void> = Effect.die("offline")
    const answer = (name: string) =>
      Effect.suspend(() => {
        calls.push(name)
        return next
      })
    yield* door.register({
      timers: { Swing: () => Effect.as(answer("Swing"), 60_000) },
      emits: { Opened: () => answer("Opened") },
    })
    yield* engine.start(door.name, "one")
    yield* engine.send(door.name, "one", event, { discard: true })
    const incident = yield* parked(ops, door.name)
    const running = yield* Deferred.make<void>()
    next = Effect.andThen(Deferred.succeed(running, undefined), Effect.never)
    const redrive = yield* Effect.forkChild(ops.redriveParked({ ...retry(incident), requestId: "stuck" }))
    yield* Deferred.await(running)
    return {
      calls,
      engine,
      ops,
      incident,
      redrive,
      answerWith: (effect: Effect.Effect<void>) => {
        next = effect
      },
    }
  })
it.live("an interrupt ends a redrive whose handler holds the step", () =>
  Effect.gen(function* () {
    const { engine, ops, incident, redrive } = yield* stuckDoor(Push.make({}))
    expect(incident.duties).toMatchObject([{ source: "Held" }])
    expect(yield* ops.interruptParked(retry(incident))).toMatchObject({ outcome: "Interrupted" })
    expect(yield* Fiber.join(redrive)).toMatchObject({ outcome: "Superseded", pending: [] })
    expect(yield* engine.snapshot(door.name, "one")).toMatchObject({ _tag: "Interrupted", seq: 2 })
    expect(yield* ops.listParked(door.name)).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)
it.effect("an interrupted machine still owes its notification", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    let attempts = 0
    yield* door.register({
      timers: { Swing: () => 100 },
      emits: { Opened: () => (++attempts === 1 ? Effect.die("offline") : Effect.void) },
    })
    yield* engine.start(door.name, "one")
    yield* engine.send(door.name, "one", Ping.make({}))
    yield* TestClock.adjust(0)
    yield* engine.interrupt(door.name, "one")
    yield* TestClock.adjust(200)
    expect(attempts).toBe(2)
    expect(yield* ops.listParked(door.name)).toEqual([])
    expect((yield* engine.snapshot(door.name, "one"))._tag).toBe("Interrupted")
  }).pipe(Effect.provide(Engine.layerMemory)),
)
it.live("only an interrupt of the whole machine replaces a redrive", () =>
  Effect.gen(function* () {
    const { ops, incident, redrive } = yield* stuckDoor(Push.make({}))
    const conflict = (call: ReturnType<Engine.StatechartOps["Service"]["redriveParked"]>) =>
      Effect.map(Effect.flip(call), ({ _tag }) => expect(_tag).toBe("ParkIncidentConflict"))
    yield* conflict(ops.redriveParked(retry(incident)))
    yield* conflict(ops.interruptParked({ ...retry(incident), dutyId: incident.duties[0]!.id }))
    yield* conflict(ops.interruptParked({ ...retry(incident), expectedIncidentId: "stale" }))
    expect(yield* ops.disposition(incident.target, "stuck")).toMatchObject({ outcome: "Queued" })
    expect(redrive.pollUnsafe()).toBeUndefined()
  }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
)
for (const [name, ping, outcome] of [
  ["starts none of the handlers after it", "hang", "Superseded"],
  ["keeps the answer of a redrive that had already failed", "die", "StillParked"],
] as const)
  it.live("an interrupt of a redrive that never ends " + name, () =>
    Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      const engine = yield* Engine.StatechartEngine
      const calls: string[] = []
      const hanging = yield* Deferred.make<void>()
      const hang = Effect.andThen(Deferred.succeed(hanging, undefined), Effect.never)
      const offline = Effect.die("offline")
      // Both have to start before the first one fails, or the second one waits.
      const both = yield* Deferred.make<void>()
      const together = Effect.suspend(() =>
        calls.length === 2 ? Deferred.succeed(both, undefined) : Deferred.await(both),
      ).pipe(Effect.andThen(offline))
      let answers: Record<string, Effect.Effect<void>> = { Ping: together, Pong: together }
      const deliver = (event: string) =>
        Effect.suspend(() => {
          calls.push(event)
          return answers[event]!
        })
      yield* reporter.register()
      yield* engine.start(reporter.name, "one")
      yield* Effect.forkChild(decision(reporter.name, () => deliver("Ping")))
      yield* Effect.forkChild(decision(reporter.name, () => deliver("Pong")))
      const incident = yield* parked(ops, reporter.name, 2)
      answers = { Ping: ping === "hang" ? hang : offline, Pong: hang }
      const redrive = yield* Effect.forkChild(ops.redriveParked(retry(incident)))
      yield* Deferred.await(hanging)
      const [now] = yield* ops.listParked(reporter.name)
      if (ping === "die") answers = { Ping: Effect.void, Pong: Effect.void }
      expect(yield* ops.interruptParked(retry(now!))).toMatchObject({ outcome: "Interrupted" })
      expect(yield* Fiber.join(redrive)).toMatchObject({ outcome })
      yield* Effect.sleep("20 millis")
      expect(calls.toSorted()).toEqual(
        ping === "hang" ? ["Ping", "Ping", "Pong"] : ["Ping", "Ping", "Pong", "Pong"],
      )
      expect(yield* ops.listParked(reporter.name)).toEqual([])
    }).pipe(Effect.provide(Engine.layerMemory), Effect.timeout("3 seconds")),
  )
