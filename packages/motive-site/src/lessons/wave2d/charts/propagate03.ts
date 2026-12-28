import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String }).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})
export const Report = Resource.make("Report", { key: Schema.String, resource: Schema.String })
const host = Rules.of<typeof Owner>()
const PoolSlot = Pool.slot("PoolSlot")
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = host(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 1 }),
    provide(Report),
    spawn(worker, () => "root")
      .bind(worker.PoolSlot, Pool)
      .attenuate(worker.PoolSlot, ""),
  ])
}
const UsePool = Activity.make("UsePool", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Struct({ report: Report.Output }),
})
const maximumDepth = 2
export const Self = Statechart.contract({
  name: "WorkNode",
  input: Schema.String,
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth },
  resources: [Report.Output],
  slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
})
export const Descendants: ReturnType<typeof Self.each<"Descendants">> = Self.each("Descendants")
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
    )
      .bind(Self.PoolSlot, Self.PoolSlot)
      .attenuate(
        Self.PoolSlot,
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
    ).using(Self.PoolSlot),
    on(UsePool.Done).update(Leaf, ({ event }) => ({ result: event.value.report })),
    on(UsePool.Error),
  ])
}
export const worker = Self.make(WorkNode, { init: ({ input }) => [new WorkNode({ key: input })] })
export const chart = Statechart.make(Owner)
export default chart
export const leases = Pool.of({
  acquire: ({ key }) => Effect.succeed(key),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})
export function store(calls: string[]) {
  return Report.of({
    prepare: ({ material }) =>
      Effect.sync(() => {
        calls.push("prepare " + material)
        return "report/" + material
      }),
    abandon: ({ path }) =>
      Effect.sync(() => {
        calls.push("abandon " + path.join("."))
      }),
    settle: ({ key }) =>
      Effect.sync(() => {
        calls.push("settle " + key)
      }),
  })
}
