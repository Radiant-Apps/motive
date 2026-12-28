import { State, Statechart, States } from "@radiantops/motive"

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Live])
}
export class Idle extends State.Atomic<Idle>()("Idle") {}
export class Live extends State.Atomic<Live>()("Live") {}

export const CallChart = Statechart.make(Call)
