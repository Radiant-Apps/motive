import { expect, expectTypeOf, it } from "@effect/vitest"
import { Effect, Option, Result, Schema, Stream, type Layer } from "effect"
import { Activity, Resource, Rules, Simulator, State, Statechart } from "@radiantops/motive"
import { Engine, type ResourceProtocol } from "@radiantops/motive/driver"

const Tier = Resource.ServiceClass.make(["steady", "burst", "other"])
type Tier = typeof Tier.schema.Type
const Slots = Resource.make("Slots", { key: Schema.String, resource: Schema.String }).classify(Tier)
const Work = Activity.make("Work", {
  input: Schema.Struct({ slot: Slots.Input.pipe(Resource.wait) }),
  success: Schema.Never,
})
const Jobs = Work.each("Jobs")
const fields = { slots: Schema.Int, jobs: Schema.Record(Schema.String, Tier.schema) }
const Plan = Schema.TaggedStruct("Plan", fields)
const equal = { steady: 1, burst: 1, other: 1 }
export function weightedPool(weights: Readonly<Record<Tier, number>> = equal) {
  const rules = Rules.of<typeof Pool>()
  class Pool extends State.Atomic<Pool>()("Pool", {
    slots: fields.slots.pipe(Schema.withConstructorDefault(Effect.succeed(2))),
    jobs: fields.jobs.pipe(Schema.withConstructorDefault(Effect.succeed({}))),
  }) {
    static rules = rules(this, ({ provide, invoke, on }) => [
      provide(Slots, {
        capacity: ({ state }) => state.slots,
        discipline: Resource.Discipline.weightedFair({ weights }),
      }),
      invoke(Jobs, ({ state }) =>
        Object.fromEntries(
          Object.entries(state.jobs).map(([id, serviceClass]) => [
            id,
            { slot: Slots.acquire(id, { serviceClass }) },
          ]),
        ),
      ),
      on(Jobs.MemberError),
      on(Plan).update(Pool, ({ event }) => ({ slots: event.slots, jobs: event.jobs })),
    ])
  }
  return Statechart.make(Pool, { accepts: [Plan] })
}

interface Desk<E = never> {
  /** Add a job, end one, or change the number of slots. Each is one step. */
  readonly add: (id: string, tier: Tier, slots?: number) => Effect.Effect<void, E>
  readonly end: (id: string, slots?: number) => Effect.Effect<void, E>
  readonly held: Effect.Effect<readonly unknown[], E>
  readonly ledger: Effect.Effect<ResourceProtocol.Ledger, E>
}
function desk<E, F>(
  send: (plan: typeof Plan.Type) => Effect.Effect<unknown, E>,
  provider: Effect.Effect<ResourceProtocol.Provider, F>,
): Desk<E | F> {
  const jobs = new Map<string, Tier>()
  const plan = (slots: number) =>
    Effect.asVoid(Effect.suspend(() => send(Plan.make({ slots, jobs: Object.fromEntries(jobs) }))))
  return {
    add: (id, tier, slots = 2) => Effect.suspend(() => plan((jobs.set(id, tier), slots))),
    end: (id, slots = 2) => Effect.suspend(() => plan((jobs.delete(id), slots))),
    held: Effect.map(provider, (p) =>
      p.ledger.entries.filter((e) => e.status === "Granted").map((e) => e.key),
    ),
    ledger: Effect.map(provider, (p) => p.ledger),
  }
}
export const engineDesk = (pool = weightedPool()) =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* pool.register({ activities: { Work: () => Effect.never } }).pipe(
      Effect.provide(
        Slots.toLayer(
          Slots.of({
            acquire: ({ key }) => Effect.succeed(key),
            release: () => Effect.void,
            releaseGrant: () => Effect.void,
          }),
        ),
      ),
    )
    const handle = (yield* pool.client)(Statechart.id("fair"))
    yield* handle.start()
    return desk(
      (plan) => handle.send.Plan({ slots: plan.slots, jobs: plan.jobs }),
      Effect.map(engine.resourceLedger(pool.name, handle.id), (l) => l.providers[0]!),
    )
  })
const simulatedDesk = Effect.gen(function* () {
  let run = yield* Simulator.make(weightedPool())
  return desk(
    (plan) => Effect.sync(() => (run = Result.getOrThrow(run.send(plan)))),
    Effect.sync(() => Object.values(run.snapshot.facets.providers)[0]!),
  )
})

const cases: Record<string, <E>(desk: Desk<E>) => Effect.Effect<void, E>> = {
  "two classes that take turns cannot keep the slot from a waiting request": ({ add, end, held }) =>
    Effect.gen(function* () {
      yield* add("first", "steady", 1)
      yield* add("waiting", "steady", 1)
      const begun = [...(yield* held)]
      for (const [i, tier] of (["burst", "other", "burst", "other"] as const).entries()) {
        yield* add(tier + i, tier, 1)
        yield* end(String(begun.at(-1)), 1)
        begun.push(...(yield* held))
      }
      expect(begun).toEqual(["first", "waiting", "burst0", "other1", "burst2"])
    }),
  "requests cancelled during a pause cannot pass a waiting request": ({ add, end, held }) =>
    Effect.gen(function* () {
      yield* add("first", "steady", 1)
      yield* add("waiting", "steady", 1)
      yield* end("first", 0)
      for (let i = 0; i < 8; i++) {
        yield* add("late" + i, i % 2 ? "other" : "burst", 0)
        if (i) yield* end("late" + (i - 1), 0)
      }
      for (let i = 0; i < 3; i++) yield* add("batch" + i, "other", 0)
      yield* end("nothing", 1)
      expect(yield* held).toEqual(["waiting"])
      yield* end("waiting", 1)
      expect(yield* held).toEqual(["late7"])
    }),
  "a returning class starts from the earliest live holder": ({ add, end, held }) =>
    Effect.gen(function* () {
      yield* add("long", "steady")
      yield* add("short0", "steady")
      for (let i = 1; i <= 8; i++) {
        yield* add("short" + i, "steady")
        yield* end("short" + (i - 1))
      }
      yield* add("waiting", "steady")
      yield* add("batch0", "burst")
      yield* add("batch1", "burst")
      yield* end("short8")
      expect(yield* held).toEqual(["long", "batch0"])
      yield* end("batch0")
      expect(yield* held).toEqual(["long", "batch1"])
      yield* end("batch1")
      expect(yield* held).toEqual(["long", "waiting"])
    }),
  "a new class shares slots that another class holds and queues for": ({ add, end, held }) =>
    Effect.gen(function* () {
      for (const [name, tier] of [
        ["free", "steady"],
        ["paid", "burst"],
      ] as const)
        for (let i = 1; i <= 4; i++) yield* add(name + "-" + i, tier)
      const begun = [...(yield* held)]
      expect(begun).toEqual(["free-1", "free-2"])
      // Jobs finish in the order they began.
      for (let i = 0; i < 6; i++) {
        yield* end(String(begun[i]))
        begun.push(...(yield* held).filter((id) => !begun.includes(id)))
      }
      expect(begun.slice(2)).toEqual(["paid-1", "free-3", "paid-2", "free-4", "paid-3", "paid-4"])
    }),
}

/** An author sees the same values on every engine, and no more than the type says. */
const selection = () =>
  Effect.gen(function* () {
    const pool = weightedPool()
    const { add, end } = yield* engineDesk(pool)
    yield* add("first", "steady", 1)
    yield* add("second", "burst", 1)
    yield* add("third", "steady", 1)
    yield* end("first", 1)
    const { ledger } = pool.resource(Slots)
    const handle = (yield* pool.client)(Statechart.id("fair"))
    const queue = Option.getOrThrow(yield* handle.read(ledger))
    expectTypeOf<keyof typeof queue.group>().toEqualTypeOf<
      "capacity" | "exclusive" | "policy" | "classes"
    >()
    expect(queue.group).toStrictEqual({
      capacity: 1,
      exclusive: false,
      policy: Resource.Discipline.weightedFair({ weights: equal }),
      classes: ["steady", "burst", "other"],
    })
    type Shown = (typeof queue.requests)[number]
    expectTypeOf<keyof Shown>().toEqualTypeOf<
      | "key"
      | "permits"
      | "status"
      | "serviceClass"
      | "order"
      | "overtakes"
      | "claimant"
      | "finish"
      | "path"
      | "grant"
    >()
    const request = (key: string, serviceClass: Tier, status: Shown["status"], order: number): Shown => ({
      key,
      permits: 1,
      status,
      serviceClass,
      order,
      overtakes: 0,
      finish: [2n, 1n],
      path: ["slot"],
      grant: { id: expect.any(String), arming: expect.any(String), attempt: 1 },
      claimant: expect.objectContaining({ chartName: "Pool", instanceId: "fair", key }),
    })
    expect(queue.requests).toStrictEqual([
      request("second", "burst", "Granted", 2),
      request("third", "steady", "Waiting", 3),
    ])
    expect(yield* Stream.runHead(handle.observe(ledger))).toEqual(Option.some(Option.some(queue)))
  })

/** The same requests get the same turns on every engine. */
export function fairShare<E>(
  layer: (name: string) => Layer.Layer<Engine.StatechartEngine | Engine.StatechartOps, E>,
) {
  for (const [i, [name, body]] of Object.entries(cases).entries())
    it.effect(name, () => Effect.flatMap(engineDesk(), body).pipe(Effect.provide(layer("case" + i))), 60000)
  it.effect(
    "a ledger selection exposes grant identity and the exact request coordinate",
    () => selection().pipe(Effect.provide(layer("shown"))),
    60000,
  )
}
export function simulatedFairShare() {
  for (const [name, body] of Object.entries(cases))
    it.effect(name + " in the Simulator", () => Effect.flatMap(simulatedDesk, body))
}
