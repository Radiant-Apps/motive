// A child's message comes to a parked machine that still has to stop another child.
import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schedule, Schema } from "effect"
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const Speak = Schema.TaggedStruct("Speak", {})
const Spoken = Schema.TaggedStruct("Spoken", {})
const Rung = Activity.make("Rung", { success: Schema.Void })
const Leave = Schema.TaggedStruct("Leave", {})
class Friend extends State.Atomic<Friend>()("Friend") {
  static rules = Rules.of<typeof Friend>()(this, ({ on }) => [on(Speak).emit(Spoken)])
}
const friend = Statechart.make(Friend, { accepts: [Speak] })
class Guest extends State.Atomic<Guest>()("Guest") {}
const guest = Statechart.make(Guest)
const rules = Rules.of<typeof House>()
class House extends State.Compound<House>()("House") {
  static states = States.make(() => [Full, Empty])
  static rules = rules(this, ({ on, spawn, invoke }) => [
    spawn(friend),
    on(friend.emits.Spoken),
    invoke(Rung),
    on(Rung.Done),
  ])
}
class Full extends State.Atomic<Full>()("Full") {
  static rules = rules(this, ({ on, spawn }) => [spawn(guest), on(Leave, Empty)])
}
class Empty extends State.Atomic<Empty>()("Empty") {}
const house = Statechart.make(House, { accepts: [Leave] })
const root = { chartName: house.name, instanceId: "one" }
/** Fresh tables, so the test can run twice on one database. */
const prefix = "incident_stop_" + crypto.randomUUID().slice(0, 8)
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeout("10 seconds"),
  )

it.live("the incident of a parked machine names no Stop that it does not hold back", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const ops = yield* Engine.StatechartOps
    const mailbox = yield* Mailbox
    const store = yield* driverStorage
    const { sql } = store.db
    const jobs = store.db.table("duties")
    yield* friend.register()
    yield* guest.register()
    const trigger = yield* Deferred.make<void>()
    yield* house.register({
      activities: { Rung: () => Effect.andThen(Deferred.await(trigger), Effect.die(new Error("offline"))) },
    })
    yield* engine.start(house.name, root.instanceId)
    const [kid] = yield* until(
      sql<{
        instance_id: string
      }>`SELECT instance_id FROM ${store.db.table("heads")} WHERE chart_name=${friend.name} AND seq>0`,
      (rows) => rows.length > 0,
    )
    const { duties } = store
    const enqueue = duties.enqueue.bind(duties)
    // The friend's message and the Stop are both on their way for a while.
    const later = Number.MAX_SAFE_INTEGER
    duties.enqueue = (rows) =>
      enqueue(
        rows.map((row) =>
          row.kind === "ChildEmit" || row.kind === "Stop" ? { ...row, next_deliver_at: later } : row,
        ),
      )
    yield* engine.send(friend.name, kid!.instance_id, { _tag: "Speak" })
    yield* engine.send(house.name, root.instanceId, { _tag: "Leave" })
    yield* Deferred.succeed(trigger, undefined)
    const kinds = Effect.map(
      ops.listParked(house.name),
      ([one]) => one?.duties.map((d) => d.kind + " " + d.state).sort() ?? [],
    )
    yield* until(kinds, (all) => all.length > 0)
    yield* sql`UPDATE ${jobs} SET next_deliver_at=NULL WHERE kind='ChildEmit'`
    yield* mailbox.wake({ chartName: friend.name, instanceId: kid!.instance_id })
    yield* until(duties.list(root), (rows) => rows.some((row) => row.source === "Held"))
    expect(yield* kinds).toEqual(["Activity Failed", "ChildEmit Deferred"])
    expect((yield* duties.list(root)).filter((row) => row.kind === "Stop")).toMatchObject([
      { status: "pending" },
    ])
  }).pipe(
    Effect.provide(
      layerSingle({ clusterPrefix: prefix + "_c", recoveryIntervalMillis: 20 }).pipe(
        Layer.provideMerge(database({ prefix })),
      ),
    ),
  ),
)
