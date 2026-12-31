import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: 3 },
})
export const Children: ReturnType<typeof Self.batch<"Children">> = Self.batch("Children")
const request = Query.map(Self.depth, (depth) => ["depth-" + (depth + 1)])
const rules = Rules.of<typeof WorkNode>()
export class WorkNode extends State.Atomic<WorkNode>()("WorkNode", {
  // A defect is often an Error, which Schema.Unknown cannot save.
  fault: Schema.optionalKey(Schema.Defect()),
  aggregate: Schema.optionalKey(Schema.Boolean),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Children, request),
    on(Children.MemberDefect).update(WorkNode, ({ event }) => ({ fault: event.defect })),
    on(Children.Done).update(WorkNode, () => ({ aggregate: true })),
  ])
}
export const chart = Self.make(WorkNode)
