// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  keypad01: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })
const rules = Rules.of<typeof Keypad>()

export class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(EnterCode, Unlocked)])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const KeypadChart = Statechart.make(Keypad, { accepts: [EnterCode] })`,
  keypad02: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })
const rules = Rules.of<typeof Keypad>()

export class Keypad extends State.Compound<Keypad>()("Keypad") {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [
    on(EnterCode, Unlocked).when(({ event }) => event.code === "1234"),
  ])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const KeypadChart = Statechart.make(Keypad, { accepts: [EnterCode] })`,
  keypad03: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const EnterCode = Schema.TaggedStruct("EnterCode", { code: Schema.String })
const rules = Rules.of<typeof Keypad>()
const codeMatches = Query.gen(function* () {
  const event = yield* Query.event(EnterCode)
  const keypad = yield* Keypad
  return event.code === keypad.accessCode
})

export class Keypad extends State.Compound<Keypad>()("Keypad", {
  accessCode: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("1234"))),
}) {
  static states = States.make(() => [Locked, Unlocked])
}
export class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(EnterCode, Unlocked).when(codeMatches)])
}
export class Unlocked extends State.Atomic<Unlocked>()("Unlocked") {}

export const KeypadChart = Statechart.make(Keypad, { accepts: [EnterCode] })`,
}
