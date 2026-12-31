import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const UnlockDoor = Schema.TaggedStruct("UnlockDoor", {})

const rules = Rules.of<typeof Door>()

export class Door extends State.Compound<Door>()("Door") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(UnlockDoor, Unlocked)])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const DoorChart = Statechart.make(Door, { accepts: UnlockDoor })
