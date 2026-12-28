import { captureRegistration } from "../src/Runtime.js"
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Option, Schema, Stream, Fiber } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import { waitFor } from "./contract.js"

const Credits = Resource.make("Credits", { key: Schema.String, resource: Schema.Int })
const Tenant = Credits.slot("Tenant")
const Run = Activity.make("Run", {
  input: Schema.Struct({ amount: Credits.Input.pipe(Resource.wait) }),
  success: Schema.Int,
})
const Log = Activity.make("Log", { success: Schema.Struct({ receipt: Credits.Output }) })
const rules = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = rules(this, ({ provide }) => [provide(Credits, { capacity: 1 })])
}
const owner = Statechart.make(Owner)
const account = owner.resource(Credits)
const ask = Rules.of<typeof Consumer>()
const Again = Schema.TaggedStruct("Again", {})
class Consumer extends State.Atomic<Consumer>()("Consumer", {
  result: Schema.optionalKey(Schema.Unknown),
}) {
  static rules = ask(this, ({ invoke, on }) => [
    invoke(Run, () => ({ amount: Credits.acquire("key") })).using(Tenant),
    on(Again, Consumer).reenter(),
    on(Run.Done).update(Consumer, ({ event }) => ({ result: event.value })),
    on(Run.Error).update(Consumer, ({ event }) => ({ result: event.error })),
  ])
}
const consumer = Statechart.make(Consumer, { accepts: [Again] })
const write = Rules.of<typeof Publisher>()
class Publisher extends State.Atomic<Publisher>()("Publisher", {
  result: Schema.optionalKey(Schema.Unknown),
}) {
  static rules = write(this, ({ invoke, on }) => [
    invoke(Log).using(Tenant),
    on(Log.Done).update(Publisher, ({ event }) => ({ result: event.value })),
    on(Log.Error).update(Publisher, ({ event }) => ({ result: event.error })),
  ])
}
const publisher = Statechart.make(Publisher)
const operations = Credits.toLayer(
  Credits.of({
    acquire: () => Effect.succeed(7),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
    prepare: ({ material }) => Effect.succeed("issue:" + material),
    settle: () => Effect.void,
    abandon: () => Effect.void,
  }),
)
const pool = Statechart.id("pool")
const Allow = Context.Service<"Allow", string>("test/policy")
const handler = Run.of(({ input }) => Effect.succeed(input.amount))
const first = Statechart.id("first")
const slots = { Tenant: account.instance(pool) }
it.effect(
  "foreign slots pin the route once and authorize every fresh claim, including key and permits",
  () =>
    Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      const checks: string[] = []
      let address: unknown
      const access = account.authorize({
        input: ({ provider, consumerRoot, claimant, key, permits }) =>
          Effect.gen(function* () {
            expect(provider).toEqual(address)
            expect(provider).toMatchObject({ statePath: "", occurrence: "Credits" })
            expect(provider).not.toHaveProperty("mount")
            expect(claimant).not.toHaveProperty("mount")
            checks.push(
              [provider.instanceId, consumerRoot.instanceId, claimant.chartName, key, permits].join("/"),
            )
            return consumerRoot.instanceId === (yield* Allow)
          }),
      })
      yield* owner
        .register(undefined, { access: [access] })
        .pipe(Effect.provideService(Allow, first), Effect.provide(operations))
      const provider = (yield* owner.client)(pool)
      yield* provider.start()
      address = Option.getOrThrow(yield* provider.read(account.ledger)).provider
      let routes = 0
      yield* consumer.register(
        { activities: { Run: handler } },
        {
          slots: {
            Tenant: account.instance(() => {
              ++routes
              return pool
            }),
          },
        },
      )
      const client = yield* consumer.client
      const a = client(first)
      yield* a.start()
      const report = (id: string) =>
        waitFor(e, consumer.name, id, (s) => s.states.some((row) => "result" in row))
      expect((yield* report(a.id)).states[0]).toMatchObject({ result: 7 })
      yield* a.send.Again()
      yield* report(a.id)
      expect(routes).toBe(1)
      const b = client(Statechart.id("denied"))
      yield* b.start()
      expect((yield* report(b.id)).states[0]).toMatchObject({
        result: { _tag: "ResourceUnavailable", reason: "Unauthorized", permits: 1, key: "key" },
      })
      expect(checks).toEqual([
        "pool/first/Consumer/key/1",
        "pool/first/Consumer/key/1",
        "pool/denied/Consumer/key/1",
      ])
      expect(Option.getOrThrow(yield* provider.read(account.ledger)).requests).toEqual([])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect(
  "one foreign provider orders roots and reclaims granted and waiting requests on interruption",
  () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      let count = 0
      yield* owner
        .register(undefined, { access: [account.authorize({ input: () => true })] })
        .pipe(Effect.provide(operations))
      const provider = (yield* owner.client)(pool)
      yield* provider.start()
      const borrow = Run.of(() =>
        Effect.gen(function* () {
          if (++count === 2) yield* Deferred.succeed(started, undefined)
          return yield* Effect.never
        }),
      )
      yield* consumer.register({ activities: { Run: borrow } }, { slots })
      const client = yield* consumer.client
      const a = client(first),
        b = client(Statechart.id("second")),
        c = client(Statechart.id("third"))
      const subscribed = yield* Deferred.make<void>()
      const observer = yield* provider.observe(account.ledger).pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.map((r) => Option.getOrThrow(r).requests.length),
        Stream.take(4),
        Stream.runCollect,
        Effect.forkChild,
      )
      yield* Deferred.await(subscribed)
      const before = yield* (yield* Engine.StatechartEngine).resourceLedger(provider.chartName, pool)
      yield* a.start()
      yield* b.start()
      yield* c.start()
      expect(yield* Fiber.join(observer)).toEqual([0, 1, 2, 3])
      const after = yield* (yield* Engine.StatechartEngine).resourceLedger(provider.chartName, pool)
      expect(after.revision).toBeGreaterThan(before.revision)
      expect(after.snapshot.seq).toBe(before.snapshot.seq)
      expect(yield* Stream.runHead(provider.observe(account.ledger))).toEqual(
        Option.some(yield* provider.read(account.ledger)),
      )
      yield* TestClock.adjust(0)
      const ledger = provider.read(account.ledger).pipe(
        Effect.map(Option.getOrThrow),
        Effect.map((l) => l.requests.map((r) => [r.key, r.claimant.instanceId, r.status])),
      )
      expect(yield* ledger).toEqual([
        ["key", "first", "Granted"],
        ["key", "second", "Waiting"],
        ["key", "third", "Waiting"],
      ])
      yield* b.interrupt
      yield* a.interrupt
      yield* Deferred.await(started)
      expect(yield* ledger).toEqual([["key", "third", "Granted"]])
      yield* c.interrupt
      expect(yield* ledger).toEqual([])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("a keyed claimant has the same public identity in the ledger and output policy", () =>
  Effect.gen(function* () {
    const Writes = Activity.make("Write", { input: Run.spec.input, success: Log.spec.success }).each(
      "Writes",
    )
    class Writer extends State.Atomic<Writer>()("Writer") {
      static rules = Rules.of<typeof Writer>()(this, ({ invoke, on }) => [
        invoke(Writes, () => ({ draft: { amount: Credits.acquire("key") } })).using(Tenant),
        on(Writes.MemberError),
      ])
    }
    const writer = Statechart.make(Writer)
    let authorized: unknown
    const access = account.authorize({
      input: () => true,
      output: ({ provider, claimant }) => {
        expect(provider).not.toHaveProperty("mount")
        authorized = claimant
        return true
      },
    })
    yield* owner.register(undefined, { access: [access] }).pipe(Effect.provide(operations))
    const provider = (yield* owner.client)(pool)
    yield* provider.start()
    yield* writer.register({ activities: { Write: () => Effect.never } }, { slots })
    const client = (yield* writer.client)(first)
    yield* client.start()
    const { requests } = Option.getOrThrow(yield* provider.read(account.ledger))
    expect(requests).toHaveLength(1)
    const { claimant, grant } = requests[0]!
    expect(claimant).toStrictEqual({
      chartName: writer.name,
      instanceId: first,
      key: "draft",
      ref: grant.arming,
      attempt: grant.attempt,
    })
    expect(authorized).toStrictEqual(claimant)
  }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect(
  "foreign output is denied before the handler, closed after permission and published only at a live destination",
  () =>
    Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      let entered = 0
      yield* owner
        .register(undefined, {
          access: [account.authorize({ output: ({ claimant }) => claimant.instanceId !== "denied" })],
        })
        .pipe(Effect.provide(operations))
      yield* publisher.register(
        { activities: { Log: () => Effect.sync(() => ({ receipt: ++entered })) } },
        { slots },
      )
      const client = yield* publisher.client
      const publish = Effect.fn("test.publish")(function* (name: string) {
        const c = client(Statechart.id(name))
        yield* c.start()
        return (yield* waitFor(e, c.chartName, c.id, (s) => s.states.some((row) => "result" in row)))
          .states[0]
      })
      expect(yield* publish("denied")).toMatchObject({
        result: { _tag: "ResourcePublicationRefused", resource: "Credits", reason: "Unauthorized" },
      })
      expect(yield* publish("early")).toMatchObject({ result: { reason: "Closed" } })
      const provider = (yield* owner.client)(pool)
      yield* provider.start()
      expect(yield* publish("ok")).toMatchObject({ result: { receipt: "issue:1" } })
      yield* provider.interrupt
      expect(yield* publish("late")).toMatchObject({ result: { reason: "Closed" } })
      expect(entered).toBe(1)
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect(
  "registration rejects copied access, copied destinations and unused slots, and open roots fail before birth",
  () =>
    Effect.gen(function* () {
      const rule = account.authorize({ input: () => true })
      for (const access of [[{ ...rule }], [rule, rule]])
        expect((yield* Effect.flip(captureRegistration(owner, {}, { access })))._tag).toBe(
          "InvalidRegistrable",
        )
      for (const target of [{ Tenant: { ...slots.Tenant } }, { Unknown: slots.Tenant }]) {
        expect(
          (yield* Effect.flip(
            captureRegistration(consumer, { activities: { Run: handler } }, { slots: target }),
          ))._tag,
        ).toBe("InvalidRegistrable")
      }
      expect((yield* Effect.flip(captureRegistration(consumer, {}, { access: [rule] })))._tag).toBe(
        "InvalidRegistrable",
      )
      yield* consumer.register({ activities: { Run: handler } })
      expect(consumer.resourceRequirements).toMatchObject([
        { slot: "Tenant", direction: "Input", reason: "Unresolved" },
      ])
      const c = (yield* consumer.client)(first)
      expect((yield* Effect.flip(c.start()))._tag).toBe("ResourceRequirementsNotClosed")
      expect((yield* Effect.flip(c.snapshot))._tag).toBe("InstanceNotStarted")
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect(
  "one pool deduplicates redelivery without collapsing independent publishers at the same action",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine,
        ops = yield* Engine.StatechartOps
      const calls: Resource.Commit[] = [],
        accepted = new Map<string, string>()
      yield* owner.register(undefined, { access: [account.authorize({ output: () => true })] }).pipe(
        Effect.provide(
          Credits.toLayer({
            prepare: ({ material }) => Effect.succeed(String(material)),
            abandon: () => Effect.void,
            settle: ({ commit, key }) =>
              Effect.suspend(() => {
                calls.push(commit)
                if (accepted.has(commit.id)) return Effect.void
                accepted.set(commit.id, key)
                return commit.instanceId === "A" ? Effect.die("reply lost") : Effect.void
              }),
          }),
        ),
      )
      yield* engine.start(owner.name, pool)
      let n = 0
      yield* publisher.register({ activities: { Log: () => Effect.succeed({ receipt: ++n }) } }, { slots })
      yield* engine.start(publisher.name, "A")
      yield* TestClock.adjust(0)
      expect(yield* ops.listParked(publisher.name)).toEqual([])
      yield* engine.start(publisher.name, "B")
      const finished = (id: string) => waitFor(engine, publisher.name, id, (s) => s.activities.length === 0)
      yield* finished("B")
      yield* TestClock.adjust(200)
      yield* finished("A")
      expect([...accepted.values()]).toEqual(["1", "2"])
      expect(calls.map((c) => [c.chartName, c.instanceId, c.seq, c.actionIndex])).toEqual([
        [publisher.name, "A", 2, 0],
        [publisher.name, "B", 2, 0],
        [publisher.name, "A", 2, 0],
      ])
      expect(calls[0]).toEqual(calls[2])
    }).pipe(Effect.provide(Engine.layerMemory)),
)

it.effect("keeps committed Output authority through a wait and asks again on re-entry", () =>
  Effect.gen(function* () {
    const Write = Activity.make("Write", {
      input: Run.spec.input,
      success: Log.spec.success,
    })
    class Edit extends State.Atomic<Edit>()("Edit", { result: Schema.optionalKey(Schema.Unknown) }) {
      static rules = Rules.of<typeof Edit>()(this, ({ invoke, on }) => [
        invoke(Write, () => ({ amount: Credits.acquire("key") })).using(Tenant),
        on(Write.Done).update(Edit, ({ event }) => ({ result: event.value })),
        on(Write.Error).update(Edit, ({ event }) => ({ result: event.error })),
        on(Again, Edit).reenter(),
      ])
    }
    const edit = Statechart.make(Edit, { accepts: [Again] })
    let allowed = true
    const decisions: boolean[] = []
    const seen = new Map<string, Engine.Provenance>()
    const calls = Credits.toLayer(
      Credits.of({
        acquire: ({ provenance }) =>
          Effect.sync(() => {
            seen.set("acquire", provenance)
            return 7
          }),
        release: ({ provenance }) =>
          Effect.sync(() => {
            seen.set("release", provenance)
          }),
        releaseGrant: ({ provenance }) =>
          Effect.sync(() => {
            seen.set("releaseGrant", provenance)
          }),
        prepare: ({ provenance, material }) =>
          Effect.sync(() => {
            seen.set("prepare", provenance)
            return "issue:" + material
          }),
        settle: ({ provenance }) =>
          Effect.sync(() => {
            seen.set("settle", provenance)
          }),
        abandon: () => Effect.void,
      }),
    )
    const engine = yield* Engine.StatechartEngine
    yield* owner
      .register(undefined, {
        access: [
          account.authorize({
            input: () => true,
            output: () => {
              decisions.push(allowed)
              return allowed
            },
          }),
        ],
      })
      .pipe(Effect.provide(calls))
    yield* (yield* owner.client)(pool).start()
    yield* consumer.register({ activities: { Run: () => Effect.never } }, { slots })
    yield* edit.register(
      { activities: { Write: ({ input }) => Effect.succeed({ receipt: input.amount }) } },
      { slots },
    )
    const blocker = (yield* consumer.client)(first)
    const waiter = (yield* edit.client)(Statechart.id("writer"))
    yield* blocker.start()
    yield* waiter.start()
    expect((yield* waiter.snapshot).activities[0]?.status).toBe("Waiting")
    expect(decisions).toEqual([true])
    allowed = false
    yield* blocker.interrupt
    const result = waitFor(engine, edit.name, waiter.id, (s) => s.states.some((row) => "result" in row))
    expect((yield* result).states[0]).toMatchObject({ result: { receipt: "issue:7" } })
    expect(decisions).toEqual([true])
    yield* waiter.send.Again()
    expect((yield* result).states[0]).toMatchObject({ result: { reason: "Unauthorized" } })
    expect(decisions).toEqual([true, false])
    yield* TestClock.adjust(0)
    for (const name of ["acquire", "release", "releaseGrant", "prepare", "settle"])
      expect(seen.get(name)?._tag).toMatch(/^(ExternalAdmission|CommittedIntent)$/)
  }).pipe(Effect.provide(Engine.layerMemory)),
)
