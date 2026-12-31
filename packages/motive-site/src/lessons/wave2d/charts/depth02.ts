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
export const descendants = Query.gen(function* () {
  const depth = yield* Self.depth
  return depth < 3 ? ["depth-" + (depth + 1)] : []
})
const rules = Rules.of<typeof WorkNode>()
export const lineage = Query.all([Self.depth, Query.ancestryDepth, Query.instanceId])
export class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Delegating, Complete])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on, always }) => [
    on(Begin, Delegating),
    always(Delegating).when(Query.map(Self.depth, (depth) => depth > 0)),
  ])
}
class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on, always }) => [
    spawn(Children, descendants),
    always(Complete, Query.ancestry).when(Query.map(Self.depth, (depth) => depth === 3)),
    on(Children.MemberDone, Complete, ({ event }) => event.value),
  ])
}
class Complete extends State.Done<Complete>()("Complete", Ancestry) {}
export const chart = Self.make(WorkNode)
