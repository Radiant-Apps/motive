import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {})
export const Ancestry = Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }))
export const Self = Statechart.contract({
  name: "WorkNode",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
  recursive: { maximumDepth: 3 },
})
const Children = Self.each("Children")
export const familyName = Children.name
const rules = Rules.of<typeof WorkNode>()
export const wrongName = Statechart.contract({
  name: "Other",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
})
export const wrongOutput = Statechart.contract({
  name: "WorkNode",
  output: Schema.String,
  error: Schema.Never,
  accepts: [Begin],
})
export class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Complete])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Begin, Complete, Query.ancestry)])
}
class Complete extends State.Done<Complete>()("Complete", Ancestry) {}
export const chart = Self.make(WorkNode)
