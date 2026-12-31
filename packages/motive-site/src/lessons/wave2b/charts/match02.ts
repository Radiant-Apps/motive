import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })
export const NewAttempt = Schema.TaggedStruct("NewAttempt", {})

const rules = Rules.of<typeof Keypad>()

export class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked, Denied, Maintenance])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [
    on(EnterCode, ({ match }) =>
      match
        .when(
          ({ event }) => event.code === "9999",
          (then) => then(Maintenance),
        )
        .when(
          ({ event }) => event.code === "1234" || event.code === "9999",
          (then) => then(Unlocked),
        )
        .orElse((then) => then(Denied)),
    ),
  ])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {
  static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
}
export class Denied extends State.Atomic<Denied>()("Denied") {
  static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
}
export class Maintenance extends State.Atomic<Maintenance>()("Maintenance") {
  static rules = rules(this, ({ on }) => [on(NewAttempt, Locked)])
}

export const KeypadChart = Statechart.make(Keypad, { accepts: [EnterCode, NewAttempt] })
