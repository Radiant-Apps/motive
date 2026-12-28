import { expect, it } from "vitest"
import { Effect, Layer, Queue, Schema } from "effect"
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { Purge, StatechartMigration, driverStorage } from "@radiantops/motive-storage/internal"
import { move, run, target } from "../../motive/test/work-keys.js"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const work = (clusterPrefix: string) =>
  Effect.flatMap(driverStorage, (store) =>
    run(
      (registration) => registration.pipe(Layer.provideMerge(layerSingle({ clusterPrefix }))),
      StatechartMigration.migrate({ declaration: move, instanceId: "same" }),
      (owner) => store.duties.list(owner),
    ),
  )

it("repeated work keeps its keys, and a new start or another database gets new ones", async () => {
  const first = Effect.gen(function* () {
    const store = yield* driverStorage
    const before = yield* work("mc_keys_c")
    // Each of the three processes took the machine over from the one before.
    expect(yield* store.head(target("Bill"))).toMatchObject({ epoch: 3, status: "done" })
    for (const name of ["Bill", "Loan"] as const)
      expect((yield* Purge.purgeEndedTree(store.db, target(name))).purgedInstances).toBe(1)
    return [...before, ...(yield* work("mc_keys_c"))]
  }).pipe(Effect.provide(database({ prefix: "mc_keys" })))
  const other = work("mc_keys_other_c").pipe(Effect.provide(database({ prefix: "mc_keys_other" })))
  const keys = await Effect.runPromise(Effect.all([first, other], { concurrency: 1 }))
  expect(new Set(keys.flat()).size).toBe(12)
}, 60_000)

const Pay = Activity.make("Pay", { success: Schema.Void })
const rules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Open, Paid])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ invoke, on }) => [invoke(Pay), on(Pay.Done, Paid), on(Pay.Error)])
}
class Paid extends State.Done<Paid>()("Paid") {}
const order = Statechart.make(Order)
it.each(["this runner", "another runner"])(
  "a purged ID that %s starts again pays with a new key, although an old owner still holds it",
  async (next) => {
    const prefix = next === "this runner" ? "mc_again" : "mc_again_other"
    await Effect.runPromise(
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        const store = yield* driverStorage
        const owner = { chartName: order.name, instanceId: "one" }
        const keys = yield* Queue.unbounded<string>()
        yield* order.register({
          activities: { Pay: ({ idempotencyKey }) => Effect.asVoid(Queue.offer(keys, idempotencyKey)) },
        })
        const pay = Effect.gen(function* () {
          yield* engine.start(owner.chartName, owner.instanceId)
          yield* engine.awaitTerminal(owner.chartName, owner.instanceId)
          return yield* Queue.take(keys)
        })
        const first = yield* pay
        const old = yield* store.head(owner)
        yield* Purge.purgeEndedTree(store.db, owner)
        if (next === "another runner") yield* store.reserve(owner)
        expect(yield* pay).not.toBe(first)
        expect((yield* store.head(owner))!.epoch).toBeGreaterThan(old!.epoch)
        expect(yield* engine.start(owner.chartName, owner.instanceId)).toMatchObject({
          outcome: "AlreadyStarted",
        })
      }).pipe(
        Effect.provide(
          layerSingle({ clusterPrefix: prefix + "_c" }).pipe(Layer.provideMerge(database({ prefix }))),
        ),
        Effect.timeout("15 seconds"),
      ),
    )
  },
  20_000,
)
