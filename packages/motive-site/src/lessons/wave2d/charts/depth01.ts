import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: 3 },
})
export const optional = Query.option(Self.depth)
export const total = Query.ancestryDepth
class WorkNode extends State.Atomic<WorkNode>()("WorkNode") {}
export const worker = Self.make(WorkNode)
const rules = Rules.of<typeof Wrapper>()
class Wrapper extends State.Atomic<Wrapper>()("Wrapper") {
  static rules = rules(this, ({ spawn }) => [spawn(worker)])
}
export const chart = Statechart.make(Wrapper)
export default chart
