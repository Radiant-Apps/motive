import { expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schedule, Schema } from "effect"
import { EntityId, RunnerAddress, Sharding } from "effect/cluster"
import { Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine, type Registration } from "@radiantops/motive/driver"
import { StatechartMigration as SM } from "@radiantops/motive-storage"
import { one, two, version } from "../../motive/test/message-release.js"
import { database, postgres } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"

const Approve = Schema.TaggedStruct("Approve", { by: Schema.String })
const approvals = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
class OldOrder extends State.Compound<OldOrder>()("Order") {
  static states = States.make(() => [OldReview, OldApproved])
}
class OldReview extends State.Atomic<OldReview>()("Review") {
  static rules = Rules.of<typeof OldOrder>()(this, ({ on }) => [
    on(Approve, OldApproved, () => ({ approvals: 1 })),
  ])
}
class OldApproved extends State.Atomic<OldApproved>()("Approved", { approvals }) {}
const oldOrder = Statechart.make(OldOrder, { accepts: [Approve] })

// The old Approved is called Packing here and is inside a group. A new state has its name, and Review comes last.
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Approved, Work, Review])
}
class Approved extends State.Atomic<Approved>()("Approved", { approvals }) {}
class Work extends State.Compound<Work>()("Work") {
  static states = States.make(() => [Waiting, Packing])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {}
class Packing extends State.Atomic<Packing>()("Packing", { approvals }) {
  static rules = Rules.of<typeof Order>()(this, ({ on }) => [
    on(Approve).update(Packing, ({ state }) => ({ approvals: state.approvals + 1 })),
  ])
}
class Review extends State.Atomic<Review>()("Review") {}
const newOrder = Statechart.make(Order, { accepts: [Approve] })
const target = { chartName: oldOrder.name, instanceId: "one" }
const upgrade = SM.migrate({
  instanceId: target.instanceId,
  declaration: Migration.make({
    from: oldOrder,
    to: newOrder,
    migrationId: "order-two",
    rejection: Schema.Never,
    migrate: (s) => {
      const { approvals } = Option.getOrThrow(s.snapshot.at(OldApproved))
      return newOrder.restore({
        _tag: "Running",
        configuration: [new Order(), new Work(), new Packing({ approvals })],
      })
    },
  }),
})

it.live("answers a repeated command from before an upgrade that renamed and moved the states", () =>
  Effect.gen(function* () {
    const old: Registration = yield* oldOrder.registration(undefined, version(one))
    const current: Registration = yield* newOrder.registration(undefined, version(two, one))
    const release = <A, E, R>(
      chart: Registration,
      body: (engine: Engine.Driver) => Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        const engine = yield* Engine.StatechartEngine
        yield* engine.register(chart)
        return yield* body(engine)
      }).pipe(
        Effect.provide(layerSingle({ clusterPrefix: "repeated_c", migrationSources: [old] }), {
          local: true,
        }),
      )
    const approve = (engine: Engine.Driver, by: string, messageId: string) =>
      engine.send(target.chartName, target.instanceId, Approve.make({ by }), { messageId })
    const receipt = yield* release(old, (engine) =>
      Effect.gen(function* () {
        yield* engine.start(target.chartName, target.instanceId)
        yield* approve(engine, "Ann", "first")
        return yield* approve(engine, "Ann", "first")
      }),
    )
    expect(receipt).toMatchObject({ outcome: "Handled", key: "first", position: { seq: 2 } })
    yield* release(current, (engine) =>
      Effect.gen(function* () {
        yield* upgrade
        const packing = Effect.map(engine.snapshot(target.chartName, target.instanceId), (frame) => ({
          seq: frame.seq,
          approvals: Option.getOrThrow(frame.at(Packing)).approvals,
        }))
        expect(yield* packing).toEqual({ seq: 3, approvals: 1 })
        expect(yield* approve(engine, "Ann", "first")).toEqual(receipt)
        expect(yield* Effect.flip(approve(engine, "Bob", "first"))).toMatchObject({ _tag: "Conflict" })
        expect(yield* packing).toEqual({ seq: 3, approvals: 1 })
        // The command itself still works, so it was the receipt that answered.
        yield* approve(engine, "Ann", "second")
        expect(yield* packing).toEqual({ seq: 4, approvals: 2 })
      }),
    )
  }).pipe(Effect.provide(database({ prefix: "repeated" }).pipe(Layer.orDie))),
)

// Servers share a PostgreSQL database. SQLite is for one at a time.
if (postgres)
  it.live("a caller on another release learns that its event was handled, and a repeat counts once", () =>
    Effect.gen(function* () {
      const old: Registration = yield* oldOrder.registration(undefined, version(one))
      const current: Registration = yield* newOrder.registration(undefined, version(two, one))
      const server = (port: number, chart: Registration) =>
        Effect.gen(function* () {
          const context = yield* Layer.build(
            layerSingle({
              clusterPrefix: "elsewhere_c",
              runnerStorage: "sql",
              migrationSources: [old],
              shardingConfig: {
                runnerAddress: Option.some(RunnerAddress.make("localhost", port)),
                refreshAssignmentsInterval: "100 millis",
              },
            }).pipe(Layer.provideMerge(database({ prefix: "elsewhere" }))),
          )
          const engine = Context.get(context, Engine.StatechartEngine)
          yield* engine.register(chart)
          const sharding = Context.get(context, Sharding.Sharding)
          const has = (id: string) => sharding.hasShardId(sharding.getShardId(EntityId.make(id), "default"))
          return { engine, has }
        })
      const before = yield* server(35310, old)
      const after = yield* server(35311, current)
      const ids = Array.from({ length: 40 }, (_, i) => "m" + i)
      yield* Effect.sync(
        () => ids.some(after.has) && ids.every((id) => after.has(id) !== before.has(id)),
      ).pipe(
        Effect.repeat({ until: (shared) => shared, schedule: Schedule.spaced("50 millis") }),
        Effect.timeout("20 seconds"),
      )
      const id = ids.find(before.has)!
      yield* before.engine.start(target.chartName, id)
      const approve = after.engine.send(target.chartName, id, Approve.make({ by: "Ann" }), {
        messageId: "first",
      })
      // The result names states by their places, which are different in this release.
      expect(yield* Effect.flip(approve)).toMatchObject({
        _tag: "CheckpointIncompatible",
        phase: "Reply",
        seq: 2,
      })
      expect(yield* approve).toMatchObject({ outcome: "Handled", key: "first", position: { seq: 2 } })
      const frame = yield* before.engine.snapshot(target.chartName, id)
      expect([frame.seq, Option.getOrThrow(frame.at(OldApproved)).approvals]).toEqual([2, 1])
    }),
  )
