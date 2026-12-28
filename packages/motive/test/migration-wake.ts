import { expect } from "@effect/vitest"
import { Effect, Layer, Option, Schedule, Schema } from "effect"
import { Activity, Migration, Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"

const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
const Tenant = Pool.slot("Tenant")
const Open = Schema.TaggedStruct("Open", {})
const poolRules = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner", {
  seats: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = poolRules(this, ({ provide, on }) => [
    provide(Pool, { capacity: ({ state }) => state.seats }),
    on(Open).update(this, () => ({ seats: 6 })),
  ])
}
const owner = Statechart.make(Owner, { accepts: [Open] })
const account = owner.resource(Pool)
export const provider = { chartName: owner.name, instanceId: Statechart.id("owner") }
const Other = Resource.make("Other", { key: Schema.String, resource: Schema.String })
const movedRules = Rules.of<typeof Moved>()
class Moved extends State.Atomic<Moved>()("Owner") {
  static rules = movedRules(this, ({ provide }) => [provide(Other), provide(Pool, { capacity: 6 })])
}
const moved = Statechart.make(Moved)
export const moveProvider = {
  instanceId: provider.instanceId,
  declaration: Migration.make({
    from: owner,
    to: moved,
    migrationId: "shift-provider",
    rejection: Schema.Never,
    migrate: (s) =>
      moved.restore({
        _tag: "Running",
        configuration: [new Moved()],
        dispositions: [
          Migration.retain(Option.getOrThrow(s.resourceProvider(Pool)), Pool),
          ...s.resourceGrants.map(({ grant }) =>
            Migration.retain(Option.getOrThrow(s.resourceGrant(Pool, grant)), Pool),
          ),
        ],
      }),
  }),
}
const Borrow = Activity.make("Borrow", {
  // The second permit requires a fresh policy decision after the wake.
  input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait), extra: Pool.Input }),
  success: Schema.Void,
})
const Loans = Borrow.each("Loans")
const claim = (key: string) => ({ permit: Pool.acquire(key), extra: Pool.acquire("extra-" + key) })
const oldRules = Rules.of<typeof Client>()
class Client extends State.Compound<Client>()("Client") {
  static states = States.make(() => [Active])
}
class Active extends State.Atomic<Active>()("Active") {
  static rules = oldRules(this, ({ invoke, on }) => [
    invoke(Borrow, () => claim("one")).using(Tenant),
    on(Borrow.Done),
    on(Borrow.Error),
    invoke(Loans, () => ({ a: claim("two"), b: claim("three") })).using(Tenant),
    on(Loans.MemberError),
  ])
}
const before = Statechart.make(Client)
const Alarm = Timer.relative("Alarm")
const rules = Rules.of<typeof Next>()
class Next extends State.Compound<Next>()("Client") {
  static states = States.make(() => [Idle, Active])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ arm, on }) => [arm(Alarm), on(Alarm.Done, Active)])
}
const after = Statechart.make(Next)
export const request = {
  instanceId: "client",
  declaration: Migration.make({
    from: before,
    to: after,
    migrationId: "shift-waiters",
    rejection: Schema.Never,
    migrate: (s) =>
      after.restore({
        _tag: "Running",
        configuration: [new Next(), new Active()],
        dispositions: [
          Migration.retain(Option.getOrThrow(s.activity(Borrow)), Borrow),
          ...["a", "b"].map((k) => Migration.retain(Option.getOrThrow(s.activity(Loans, k)), Loans)),
        ],
      }),
  }),
}
export const fixture = (change: "client" | "provider") =>
  Effect.gen(function* () {
    const calls: string[] = []
    const activities = {
      Borrow: Borrow.of(({ input }) =>
        Effect.andThen(
          Effect.sync(() => calls.push(input.permit)),
          Effect.never,
        ),
      ),
    }
    const slots = { Tenant: account.instance(provider.instanceId) }
    const binding = Pool.toLayer(
      Pool.of({
        acquire: ({ key }) => Effect.succeed(key),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
      }),
    )
    const pool = yield* owner
      .registration(undefined, { access: [account.authorize({ input: () => true })] })
      .pipe(Effect.provide(binding))
    const decisions: string[] = []
    const movedPool = yield* moved
      .registration(undefined, {
        access: [
          moved.resource(Pool).authorize({
            input: ({ provider: target, key }) => {
              decisions.push(key)
              return target.statePath === "" && target.occurrence === "Pool"
            },
          }),
        ],
      })
      .pipe(Effect.provide(binding))
    const original = yield* before.registration({ activities }, { slots })
    const updated = yield* after.registration({ activities, timers: { Alarm: () => 1000 } }, { slots })
    const install = (next: boolean) =>
      Layer.effectDiscard(
        Effect.gen(function* () {
          const engine = yield* Engine.StatechartEngine
          yield* engine.register(next && change === "provider" ? movedPool : pool)
          yield* engine.register(next && change === "client" ? updated : original)
        }),
      )
    const snapshot = Effect.flatMap(Engine.StatechartEngine, (e) =>
      e.snapshot(before.name, request.instanceId),
    )
    const open = Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      yield* e.send(owner.name, provider.instanceId, Open.make({}))
      const ledger = yield* e.resourceLedger(owner.name, provider.instanceId)
      expect(ledger.providers[0]?.ledger.entries.map((r) => r.status)).toEqual([
        "Granted",
        "Granted",
        "Granted",
      ])
    })
    const start = Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      yield* e.start(owner.name, provider.instanceId)
      yield* e.start(before.name, request.instanceId)
      const s = yield* snapshot
      expect(s.activities.map((m) => [m.mount, m.key, m.status])).toEqual([
        [0, undefined, "Waiting"],
        [1, "a", "Waiting"],
        [1, "b", "Waiting"],
      ])
      const ledger = yield* e.resourceLedger(owner.name, provider.instanceId)
      expect(ledger.providers[0]?.ledger.entries.map((r) => r.status)).toEqual([
        "Waiting",
        "Waiting",
        "Waiting",
      ])
      return s.activities.map(({ ref, key, attempt, mount }) => ({ ref, key, attempt, mount: mount + 1 }))
    })
    const verify = Effect.gen(function* () {
      const s = yield* snapshot.pipe(
        Effect.repeat({
          schedule: Schedule.spaced("20 millis"),
          times: 100,
          until: () => calls.length === 3,
        }),
      )
      expect({ status: s.activities.map((m) => m.status), calls: calls.slice().sort() }).toEqual({
        status: ["Running", "Running", "Running"],
        calls: ["one", "three", "two"],
      })
    })
    return {
      source: change === "client" ? original : pool,
      install,
      open,
      start,
      snapshot,
      verify,
      decisions,
    }
  })
