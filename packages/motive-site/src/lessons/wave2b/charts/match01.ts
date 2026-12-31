import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })

const rules = Rules.of<typeof Keypad>()

export class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked, Denied])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [
    on(EnterCode, Unlocked).when(({ event }) => event.code === "1234"),
  ])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}
export class Denied extends State.Atomic<Denied>()("Denied") {}

export const KeypadChart = Statechart.make(Keypad, { accepts: EnterCode })
