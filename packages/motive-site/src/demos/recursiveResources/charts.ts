import {
  Activity,
  Query,
  Resource,
  Rules,
  State,
  Statechart,
  States,
  Violation,
  Simulator,
  StatechartEngine,
} from "@radiantops/motive"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"

export const Pool = Resource.make("Pool", {
  key: Schema.String,
  resource: Schema.String,
}).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})

export const PoolSlot = Pool.slot("PoolSlot")

const rules = Rules.of<typeof WorkNode>()
const maximumDepth = 2

export class WorkNode extends State.Compound<WorkNode>()("WorkNode", { key: Schema.String }) {
  static states = States.make(() => [Branch, Leaf])
}

export class Branch extends State.Atomic<Branch>()("Branch") {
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

export class Leaf extends State.Atomic<Leaf>()("Leaf", { result: Schema.optionalKey(Schema.String) }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      ProcessShard,
      Query.gen(function* () {
        return { lease: Pool.acquire((yield* WorkNode).key) }
      }),
    ).using(Self.PoolSlot),
    on(ProcessShard.Done).update(Leaf, ({ event }) => ({ result: event.value.report })),
    on(ProcessShard.Error),
  ])
}

export const Report = Resource.make("Report", {
  key: Schema.String,
  resource: Schema.String,
})

export const ProcessShard = Activity.make("ProcessShard", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Struct({ report: Report.Output }),
})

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

export const WorkerChart = Self.make(WorkNode, {
  init: ({ input }) => [new WorkNode({ key: input })],
})

const ownerRules = Rules.of<typeof Owner>()

export class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = ownerRules(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 1 }),
    provide(Report),
    spawn(WorkerChart, () => "root")
      .bind(WorkerChart.PoolSlot, Pool)
      .attenuate(WorkerChart.PoolSlot, ""),
  ])
}

export const OwnerChart = Statechart.make(Owner)

export function makePoolHandlers(log: string[]) {
  return Pool.of({
    acquire: ({ key }) =>
      Effect.sync(() => {
        log.push("acquire " + key)
        return key
      }),
    release: ({ key }) =>
      Effect.sync(() => {
        log.push("release " + key)
      }),
    releaseGrant: ({ disposition }) =>
      Effect.sync(() => {
        log.push("releaseGrant " + disposition)
      }),
  })
}

export function makeReportHandlers(log: string[]) {
  return Report.of({
    prepare: ({ material }) =>
      Effect.sync(() => {
        log.push("prepare " + material)
        return "report/" + material
      }),
    abandon: ({ path }) =>
      Effect.sync(() => {
        log.push("abandon " + path.join("."))
      }),
    settle: ({ _tag, key }) =>
      Effect.sync(() => {
        log.push("settle " + _tag + " " + key)
      }),
  })
}

export function probeMissingRecursiveBind() {
  const BrokenSelf = Statechart.contract({
    name: "BrokenWorkNode",
    input: Schema.String,
    output: Schema.Never,
    error: Schema.Never,
    recursive: { maximumDepth },
    resources: [Report.Output],
    slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
  })
  const Children = BrokenSelf.each("Descendants")
  const brokenRules = Rules.of<typeof BrokenWorkNode>()
  class BrokenWorkNode extends State.Compound<BrokenWorkNode>()("BrokenWorkNode", { key: Schema.String }) {
    static states = States.make(() => [Branch, Work])
  }
  class Branch extends State.Atomic<Branch>()("Branch") {
    static rules = brokenRules(this, ({ spawn }) => [
      // Exercise assembly despite the missing binding on this edge.
      spawn(Children, () => ({ relay: "public/relay" })).attenuate(BrokenSelf.PoolSlot, "public") as never,
    ])
  }
  class Work extends State.Atomic<Work>()("Work") {
    static rules = brokenRules(this, ({ invoke, on }) => [
      invoke(ProcessShard, () => ({ lease: Pool.acquire("public/a") })).using(BrokenSelf.PoolSlot),
      on(ProcessShard.Done),
      on(ProcessShard.Error),
    ])
  }
  try {
    BrokenSelf.make(BrokenWorkNode, { init: ({ input }) => [new BrokenWorkNode({ key: input })] })
  } catch (error) {
    if (!(error instanceof Violation) || error._tag !== "ChildResourceSlotMustBeBound") throw error
    const [issue] = Schema.decodeUnknownSync(
      Schema.Array(Schema.Struct({ path: Schema.String, detail: Schema.String })),
    )(error.context)
    const tag: string = error._tag
    return {
      tag,
      path: issue!.path,
      detail: issue!.detail,
      tsCode: "TS2375",
      tsDiagnostic: 'Problem<"ChildResourceSlotMustBeBound", "PoolSlot">',
    }
  }
  throw new Error("The unbound recursive spawn assembled")
}

export function probeDirectRootStart() {
  const error = Effect.runSync(Effect.flip(Simulator.make(WorkerChart, { input: "root" })))
  if (!(error instanceof Violation) || error._tag !== "ResourceRequirementsNotClosed") throw error
  return {
    tag: error._tag,
    requirements: WorkerChart.resourceRequirements.map(({ source, direction, slot, path, reason }) => ({
      resource: source.tag,
      direction,
      slot,
      path,
      reason,
    })),
  }
}

// Parity check for the simulator. Hold the first handler open until both
// children exist, so a fast completion cannot hide the queued request.
export const runLiveMemoryDescent = Effect.gen(function* () {
  const poolLog: string[] = []
  const reportLog: string[] = []
  const opened = yield* Deferred.make<void>()
  const gate = yield* Deferred.make<void>()
  yield* WorkerChart.register({
    activities: {
      ProcessShard: ({ input }) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(opened, undefined)
          yield* Deferred.await(gate)
          return { report: input.lease }
        }),
    },
  })
  yield* OwnerChart.register().pipe(
    Effect.provide(
      Layer.merge(Pool.toLayer(makePoolHandlers(poolLog)), Report.toLayer(makeReportHandlers(reportLog))),
    ),
  )
  const owner = (yield* OwnerChart.client)(Statechart.id("live"))
  yield* owner.start()
  yield* Deferred.await(opened)
  const root = yield* owner.child(WorkerChart)
  const relay = yield* root.child(Descendants, "relay")
  const left = yield* relay.child(Descendants, "left")
  const right = yield* relay.child(Descendants, "right")
  const frames = [yield* root.snapshot, yield* relay.snapshot, yield* left.snapshot, yield* right.snapshot]
  yield* Deferred.succeed(gate, undefined)
  const engine = yield* StatechartEngine.StatechartEngine
  const results = yield* Effect.forEach([left, right], (child) =>
    engine.changes(WorkerChart.name, child.id).pipe(
      Stream.filter(({ snapshot }) => !snapshot.activities.length),
      Stream.runHead,
      Effect.map((row) => Option.getOrThrow(row).snapshot.states.at(-1)),
    ),
  )
  const error = yield* Effect.flip((yield* WorkerChart.client)(Statechart.id("orphan")).start("root"))
  if (error._tag !== "ResourceRequirementsNotClosed") return yield* error
  return { frames, owner: yield* owner.snapshot, poolLog, reportLog, results, error }
}).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds"))
