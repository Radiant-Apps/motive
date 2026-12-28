import { Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"

export const OpenDoor = Schema.TaggedStruct("OpenDoor", {})
export const CloseDoor = Schema.TaggedStruct("CloseDoor", {})
export const Lock = Schema.TaggedStruct("Lock", {})
const rules = Rules.of<typeof Door>()

export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Closed, Open, Locked])
}
export class Closed extends State.Atomic<Closed>()("Closed") {
  static rules = rules(this, ({ on }) => [on(OpenDoor, Open), on(Lock, Locked)])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(CloseDoor, Closed)])
}
export class Locked extends State.Atomic<Locked>()("Locked") {}

export const DoorChart = Statechart.make(Door, { accepts: [OpenDoor, CloseDoor, Lock] })

export const start = Simulator.make(DoorChart, { name: "side-door" })
export const compare = Effect.gen(function* () {
  const saved = yield* start
  const opened = Result.getOrThrow(saved.send(OpenDoor.make({})))
  const locked = Result.getOrThrow(saved.send(Lock.make({})))
  const refused = Result.getOrThrow(locked.send(OpenDoor.make({})))
  const last = refused.trace.at(-1)
  const fork = yield* Simulator.fromSnapshot(DoorChart, opened.snapshot, {
    startAt: opened.now,
  })
  return { saved, opened, locked, last, fork }
})
