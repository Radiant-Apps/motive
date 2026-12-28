import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})

const UsePool = Activity.make("UsePool", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.String,
})
const PoolSlot = Pool.slot("PoolSlot")
export function build(
  maximumDepth: number,
  breadth: number,
  capacity: number,
  prefix: string,
): {
  chart: Statechart.AnyStatechart
  worker: Statechart.AnyStatechart
} {
  const Self = Statechart.contract({
    name: "WorkNode",
    input: Schema.String,
    output: Schema.Never,
    error: Schema.Never,
    recursive: { maximumDepth },

    slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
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
                Array.from({ length: breadth }, (_, i) => [String(i), i === 0 ? "public/a" : "private/b"]),
              )
            : {},
        ),
      )
        .bind(Self.PoolSlot, Self.PoolSlot)
        .attenuate(Self.PoolSlot, prefix),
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
      ).using(Self.PoolSlot),
      on(UsePool.Done).update(Leaf, ({ event }) => ({ result: event.value })),
      on(UsePool.Error),
    ])
  }
  const worker = Self.make(WorkNode, { init: ({ input }) => [new WorkNode({ key: input })] })
  const host = Rules.of<typeof Owner>()
  class Owner extends State.Atomic<Owner>()("Owner") {
    static rules = host(this, ({ provide, spawn }) => [
      provide(Pool, { capacity: Resource.Capacity.make(capacity) }),

      spawn(worker, () => "root")
        .bind(worker.PoolSlot, Pool)
        .attenuate(worker.PoolSlot, ""),
    ])
  }
  return { chart: Statechart.make(Owner), worker }
}
export const { chart, worker } = build(1, 1, 1, "public/")
export default chart
