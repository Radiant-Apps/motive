import { Migration, Rules, State, Statechart } from "@radiantops/motive"
import { ClusterMigration } from "@radiantops/motive-cluster"
import { StatechartMigration as SM } from "@radiantops/motive-storage/internal"
import { Effect, Option, Schema } from "effect"

export const Ping = Schema.TaggedStruct("Ping", {})
const decisionRules = Rules.of<typeof Decision>()
export class Decision extends State.Atomic<Decision>()("Decision") {
  static rules = decisionRules(this, ({ on }) => [on(Ping)])
}
export const decision = Statechart.make(Decision, { accepts: [Ping] })
export const DecisionSite = decision.as("Review")
const nodeRules = Rules.of<typeof Node>()
export class Node extends State.Atomic<Node>()("Node") {
  static rules = nodeRules(this, ({ on, spawn }) => [on(Ping), spawn(DecisionSite)])
}
export const node = Statechart.make(Node, { accepts: [Ping] })
export const Nodes = node.each("Nodes")
const graphRules = Rules.of<typeof Graph>()
export class Graph extends State.Atomic<Graph>()("Graph") {
  static rules = graphRules(this, ({ spawn }) => [spawn(Nodes, () => ["N-001"])])
}
export const graph = Statechart.make(Graph)
export const root = { chartName: graph.name, instanceId: "graph" }

/** `during` runs before the children are cancelled. */
export const replaceNode = (
  during: Effect.Effect<void> = Effect.void,
  cancelChild = ClusterMigration.cancelChild,
) =>
  SM.migrate({
    declaration: Migration.make({
      from: graph,
      to: graph,
      migrationId: "replace-node",
      rejection: Schema.Never,
      migrate: (source) =>
        Effect.andThen(
          during,
          graph.restore({
            _tag: "Running",
            configuration: [new Graph()],
            dispositions: [Migration.replace(Option.getOrThrow(source.child(Nodes, "N-001")), Nodes)],
          }),
        ),
    }),
    instanceId: root.instanceId,
    cancelChild,
  })
