import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
const boundary = { output: Schema.Never, error: Schema.Never }
export const recursive = { maximumDepth: 2 }
export const members = { Planner: boundary, Executor: boundary }
const declare = {
  Planner: Statechart.contract({ name: "Planner", ...boundary }),
  Executor: Statechart.contract({ name: "Executor", ...boundary }),
}
let peers: typeof declare
const plan = Rules.of<typeof Planner>()
export class Planner extends State.Atomic<Planner>()("Planner") {
  static rules = plan(this, ({ spawn }) => [
    spawn(
      peers.Executor.each("Runs"),
      Query.map(peers.Planner.depth, (depth) => (depth < 2 ? ["execute"] : [])),
    ),
  ])
}
const execute = Rules.of<typeof Executor>()
export class Executor extends State.Atomic<Executor>()("Executor") {
  static rules = execute(this, ({ spawn }) => [
    spawn(
      peers.Planner.each("Plans"),
      Query.map(peers.Executor.depth, (depth) => (depth < 2 ? ["plan"] : [])),
    ),
  ])
}
export const group = Statechart.contract({ recursive, members }, (handles) => {
  peers = handles
  const { Planner: planner, Executor: executor } = handles
  return { Planner: planner.make(Planner), Executor: executor.make(Executor) }
})
export const chart = group.Planner

export const registrations: readonly [
  ReturnType<typeof group.Planner.register>,
  ReturnType<typeof group.Executor.register>,
] = [group.Planner.register(), group.Executor.register()]
export default chart
