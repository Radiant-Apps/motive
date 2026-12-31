import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
export const Advance = Schema.TaggedStruct("Advance", {})
export const Leave = Schema.TaggedStruct("Leave", {})
const rules = Rules.of<typeof Desk>()
export class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Pair, Sent, Archived])
}
export class Pair extends State.Parallel<Pair>()("Pair") {
  static states = States.make(() => [Left, Right])
}
export class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [Draft, Ready])
  static rules = rules(this, ({ on }) => [on(Leave, Sent)])
}
export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [on(Advance, Ready)])
}
export class Ready extends State.Atomic<Ready>()("Ready") {}
export class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Cold, Warm])
  static rules = rules(this, ({ on }) => [on(Leave, Archived)])
}
export class Cold extends State.Atomic<Cold>()("Cold") {
  static rules = rules(this, ({ on }) => [on(Advance, Warm)])
}
export class Warm extends State.Atomic<Warm>()("Warm") {}
export class Sent extends State.Atomic<Sent>()("Sent") {}
export class Archived extends State.Atomic<Archived>()("Archived") {}
export const DeskChart = Statechart.make(Desk, { accepts: [Advance, Leave] })
