import { State, Statechart, States } from "@radiantops/motive"

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Connected], { initial: () => Muted })
}
export class Idle extends State.Atomic<Idle>()("Idle") {}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
}
export class Live extends State.Atomic<Live>()("Live") {}
export class Muted extends State.Atomic<Muted>()("Muted") {}

export const CallChart = Statechart.make(Call)
