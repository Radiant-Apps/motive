import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})

// A named alternative must be forwarded explicitly at every spawn.
const PoolSlot = Pool.slot("PoolSlot")
export const named = Statechart.contract({
  name: "WorkNode",
  input: Schema.String,
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: 2 },
  slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
})
const UsePool = Activity.make("UsePool", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.String,
})

const maximumDepth = 2
export const Self = Statechart.contract({
  name: "WorkNode",
  input: Schema.String,
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth },
  resources: [Pool.Input],
})
const Descendants = Self.each("Descendants")
const rules = Rules.of<typeof WorkNode>()
class WorkNode extends State.Compound<WorkNode>()("WorkNode", { key: Schema.String }) {
  static states = States.make(() => [Branch, Leaf])
}
class Branch extends State.Atomic<Branch>()("Branch") {
  static rules = rules(this, ({ spawn, always }) => [
    spawn(
      Descendants,
      Query.map(Self.depth, (depth) =>
        depth < maximumDepth
          ? Object.fromEntries(
              depth === 0
                ? [["relay", "public/relay"]]
                : [
                    ["left", "public/a"],
                    ["right", "public/b"],
                  ],
            )
          : {},
      ),
    ).attenuate(
      Pool,
      Query.map(Self.depth, (depth) => (depth === 0 ? "public" : "public/")),
    ),
    always(Leaf).when(Query.map(Self.depth, (depth) => depth === maximumDepth)),
  ])
}
class Leaf extends State.Atomic<Leaf>()("Leaf", { result: Schema.optionalKey(Schema.String) }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      UsePool,
      Query.gen(function* () {
        return { lease: Pool.acquire((yield* WorkNode).key) }
      }),
    ),
    on(UsePool.Done).update(Leaf, ({ event }) => ({ result: event.value })),
    on(UsePool.Error),
  ])
}
export const worker = Self.make(WorkNode, { init: ({ input }) => [new WorkNode({ key: input })] })
const host = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = host(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 1 }),

    spawn(worker, () => "root").attenuate(Pool, ""),
  ])
}
export const chart = Statechart.make(Owner)
export default chart
