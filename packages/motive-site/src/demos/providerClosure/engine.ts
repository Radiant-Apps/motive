import {
  Activity,
  Resource,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
  Violation,
} from "@radiantops/motive"
import { compile, ResourceProtocol } from "@radiantops/motive/driver"
import { Effect, Option, Result, Schema, Stream } from "effect"

const ModelPool = Resource.make("ModelPool", { key: Schema.String, resource: Schema.String })
const Primary = ModelPool.as("Primary")
const Fallback = ModelPool.as("Fallback")
const Backup = ModelPool.as("Backup")
const WorkerCompletion = ModelPool.slot("WorkerCompletion")
const Completion = ModelPool.slot("Completion")
const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})
const request = () => ({ model: ModelPool.acquire("small") })
const handlers = {
  activities: { CompletePrompt: CompletePrompt.of(({ input }) => Effect.succeed(input.model)) },
}
const hooks = (value: (provider: string) => string) =>
  ModelPool.toLayer({
    acquire: ({ provider }) => Effect.succeed(value(provider)),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  })

const result = { result: Schema.optionalKey(Schema.String) }
function committed(name: string, id: string) {
  return Effect.gen(function* () {
    const engine = yield* StatechartEngine.StatechartEngine
    const row = yield* engine.changes(name, id).pipe(
      Stream.filter(({ snapshot }) => !snapshot.activities.length),
      Stream.runHead,
    )
    return Option.getOrThrow(row).snapshot
  })
}

export const placements = [
  "Same state",
  "Ancestor",
  "Parallel peer",
  "Exclusive sibling",
  "Two providers",
  "Explicit binding",
] as const
export const targets = ["Primary", "Fallback", "Backup"] as const
export const Placement = Schema.Struct({
  placement: Schema.Literals(placements),
  target: Schema.Literals(targets),
  local: Schema.Boolean,
  ancestor: Schema.Boolean,
})
export type Placement = typeof Placement.Type
const Suspend = Schema.TaggedStruct("Suspend", {})

function leaf(local: boolean) {
  const rules = Rules.of<typeof PromptWorker>()
  class PromptWorker extends State.Atomic<PromptWorker>()("PromptWorker", result) {
    static rules = rules(this, ({ invoke, on, provide }) => [
      invoke(CompletePrompt, request),
      on(CompletePrompt.Done).update(PromptWorker, ({ event }) => ({ result: event.value })),
      on(CompletePrompt.Error),
      ...(local ? [provide(Primary)] : []),
    ])
  }
  const chart = Statechart.make(PromptWorker)
  return { chart, register: chart.register(handlers) }
}
const Resume = Schema.TaggedStruct("Resume", {})
function ancestorProvider() {
  const rules = Rules.of<typeof Service>()
  class Service extends State.Compound<Service>()("Service") {
    static states = States.make(() => [Working])
    static rules = rules(this, ({ provide }) => [provide(Primary)])
  }
  class Working extends State.Atomic<Working>()("Working", result) {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(CompletePrompt, request),
      on(CompletePrompt.Done).update(Working, ({ event }) => ({ result: event.value })),
      on(CompletePrompt.Error),
    ])
  }
  const chart = Statechart.make(Service)
  return { chart, register: chart.register(handlers) }
}
function service({ placement, ancestor }: Placement) {
  const rules = Rules.of<typeof Service>()
  class Service extends State.Compound<Service>()("Service") {
    static states = States.make(() => [Working, Standby])
    static rules = rules(this, ({ on, provide }) => [
      on(Suspend, Standby),
      ...(placement === "Exclusive sibling" && !ancestor ? [] : [provide(Primary)]),
      ...(placement === "Two providers" ? [provide(Fallback)] : []),
    ])
  }
  class Working extends State.Atomic<Working>()("Working", result) {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(CompletePrompt, request),
      on(CompletePrompt.Done).update(Working, ({ event }) => ({ result: event.value })),
      on(CompletePrompt.Error),
    ])
  }
  class Standby extends State.Atomic<Standby>()("Standby") {
    static rules = rules(this, ({ provide, on }) => [
      on(Resume, Working),
      ...(placement === "Exclusive sibling" ? [provide(Fallback)] : []),
    ])
  }
  const chart = Statechart.make(Service, { accepts: [Suspend, Resume] })
  return { chart, register: chart.register(handlers) }
}
function parallel() {
  const rules = Rules.of<typeof Workspace>()
  class Workspace extends State.Parallel<Workspace>()("Workspace") {
    static states = States.make(() => [Runtime, Execution])
  }
  class Runtime extends State.Atomic<Runtime>()("Runtime") {
    static rules = rules(this, ({ provide }) => [provide(Primary)])
  }
  class Execution extends State.Atomic<Execution>()("Execution", result) {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(CompletePrompt, request),
      on(CompletePrompt.Done).update(Execution, ({ event }) => ({ result: event.value })),
      on(CompletePrompt.Error),
    ])
  }
  const chart = Statechart.make(Workspace)
  return { chart, register: chart.register(handlers) }
}

const workerRules = Rules.of<typeof PromptWorker>()
class PromptWorker extends State.Atomic<PromptWorker>()("PromptWorker", result) {
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(WorkerCompletion),
    on(CompletePrompt.Done).update(PromptWorker, ({ event }) => ({ result: event.value })),
    on(CompletePrompt.Error),
  ])
}
const PromptWorkerChart = Statechart.make(PromptWorker)
const relayRules = Rules.of<typeof Relay>()
class Relay extends State.Atomic<Relay>()("Relay") {
  static rules = relayRules(this, ({ spawn }) => [
    spawn(PromptWorkerChart).bind(PromptWorkerChart.WorkerCompletion, Completion),
  ])
}
const RelayChart = Statechart.make(Relay)
function host(target: Placement["target"]) {
  const rules = Rules.of<typeof Host>()
  class Host extends State.Compound<Host>()("Host") {
    static states = States.make(() => [Working, Standby])
    static rules = rules(this, ({ provide, on }) => [
      provide(Primary),
      provide(Fallback),
      on(Suspend, Standby),
    ])
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = rules(this, ({ spawn }) => [
      target === "Backup"
        ? // Let the runtime validate this deliberately invalid binding.
          (spawn(RelayChart).bind(RelayChart.Completion, Backup) as never)
        : spawn(RelayChart).bind(RelayChart.Completion, target === "Primary" ? Primary : Fallback),
    ])
  }
  class Standby extends State.Atomic<Standby>()("Standby") {
    static rules = rules(this, ({ provide }) => [provide(Backup)])
  }
  return Statechart.make(Host, { accepts: [Suspend] })
}

const instanceId = Statechart.id("example")
function providerLayer(chart: Statechart.AnyStatechart) {
  const program = compile(chart)
  return hooks((provider) => {
    const mount = program.mounts.find(
      (m) => ResourceProtocol.providerId({ chartName: chart.name, instanceId }, m) === provider,
    )
    if (!mount) throw new Error("Unknown provider " + provider)
    return mount.name
  })
}
function bind(target: Placement["target"]) {
  const chart = host(target)
  return {
    chart,
    route: [
      PromptWorkerChart.resourceRequirements[0]!.slot,
      RelayChart.resourceRequirements[0]!.slot,
      target,
    ].join(" → "),
    run: Effect.gen(function* () {
      yield* PromptWorkerChart.register(handlers)
      yield* RelayChart.register()
      yield* chart.register().pipe(Effect.provide(providerLayer(chart)))
      const client = (yield* chart.client)(instanceId)
      const start = yield* client.start()
      const relay = yield* client.child(RelayChart)
      const worker = yield* relay.child(PromptWorkerChart)
      const frame = yield* committed(PromptWorkerChart.name, worker.id)
      return { start: start.outcome, served: Option.getOrThrow(frame.at(PromptWorker)).result! }
    }),
  }
}
function implicit(options: Placement) {
  const { chart, register } =
    options.placement === "Same state"
      ? leaf(options.local)
      : options.placement === "Parallel peer"
        ? parallel()
        : options.placement === "Ancestor"
          ? ancestorProvider()
          : service(options)
  return {
    chart,
    route: undefined,
    run: Effect.gen(function* () {
      yield* register.pipe(Effect.provide(providerLayer(chart)))
      const client = (yield* chart.client)(instanceId)
      const start = yield* Effect.result(client.start())
      if (Result.isFailure(start)) {
        const error = start.failure
        if (error._tag !== "ResourceRequirementsNotClosed") return yield* error
        return { start: error._tag, error }
      }
      const frame = yield* committed(chart.name, client.id)
      const served = frame.states.find(Schema.is(Schema.Struct({ result: Schema.String })))
      if (!served) return yield* Effect.die("No committed CompletePrompt.Done")
      return { start: start.success.outcome, served: served.result }
    }),
  }
}

export function assemble(options: Placement) {
  try {
    const { chart, route, run } =
      options.placement === "Explicit binding" ? bind(options.target) : implicit(options)
    const requirements = chart.resourceRequirements.map(
      ({ source, direction, mount, path, slot, reason, candidatePaths }) => ({
        source: source.tag,
        direction,
        mount,
        path,
        slot,
        reason,
        candidatePaths,
      }),
    )
    const start: Effect.Effect<
      Effect.Success<typeof run>,
      Effect.Error<typeof run>,
      StatechartEngine.StatechartEngine
    > = run
    return {
      assembly: "OK",
      requirements,
      route,
      run: start.pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds")),
    }
  } catch (error) {
    if (
      !(error instanceof Violation) ||
      !["AmbiguousResourceProvider", "BoundProviderMustBeActive"].includes(error._tag)
    )
      throw error
    const assembly: string = error._tag
    return { assembly, context: error.context }
  }
}

const Drain = Schema.TaggedStruct("Drain", {})
const Reopen = Schema.TaggedStruct("Reopen", {})
const ModelPools = ModelPool.as("ModelPools")
const poolRules = Rules.of<typeof Pool>()
class Pool extends State.Compound<Pool>()("Pool") {
  static states = States.make(() => [Open, Draining])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = poolRules(this, ({ on, provide }) => [provide(ModelPools), on(Drain, Draining)])
}
class Draining extends State.Atomic<Draining>()("Draining") {
  static rules = poolRules(this, ({ on }) => [on(Reopen, Open)])
}
const PoolChart = Statechart.make(Pool, { accepts: [Drain, Reopen] })
const Pools = PoolChart.resource(ModelPools)

const Claim = Schema.TaggedStruct("Claim", {})
const Delegate = Schema.TaggedStruct("Delegate", {})
export const claimants = ["Job", "Sandbox"] as const
export const pools = ["Open", "Draining", "Not started"] as const
export const policies = ["Allow Job, deny Sandbox", "Allow both", "Omit input policy"] as const
export const ClaimOptions = Schema.Struct({
  claimant: Schema.Literals(claimants),
  pool: Schema.Literals(pools),
  policy: Schema.Literals(policies),
})

const sandboxRules = Rules.of<typeof Sandbox>()
class Sandbox extends State.Atomic<Sandbox>()("Sandbox", result) {
  static rules = sandboxRules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(Completion),
    on(CompletePrompt.Done).update(Sandbox, ({ event }) => ({ result: 'Done ("' + event.value + '")' })),
    on(CompletePrompt.Error).update(Sandbox, ({ event }) => ({
      result: event.error._tag + " · " + event.error.reason,
    })),
  ])
}
const SandboxChart = Statechart.make(Sandbox)
const jobRules = Rules.of<typeof Job>()
class Job extends State.Compound<Job>()("Job", result) {
  static states = States.make(() => [Idle, Direct, Delegating])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = jobRules(this, ({ on }) => [on(Claim, Direct), on(Delegate, Delegating)])
}
class Direct extends State.Atomic<Direct>()("Direct") {
  static rules = jobRules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(Completion),
    on(CompletePrompt.Done).update(Job, ({ event }) => ({ result: 'Done ("' + event.value + '")' })),
    on(CompletePrompt.Error).update(Job, ({ event }) => ({
      result: event.error._tag + " · " + event.error.reason,
    })),
  ])
}
class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = jobRules(this, ({ spawn }) => [
    spawn(SandboxChart).bind(SandboxChart.Completion, Completion),
  ])
}
const JobChart = Statechart.make(Job, { accepts: [Claim, Delegate] })

interface Call {
  consumerRoot: string
  claimant: string
  key: string
  permits: number
  decision: boolean
}
export function claim(options: typeof ClaimOptions.Type) {
  return Effect.gen(function* () {
    const calls: Call[] = []
    const access =
      options.policy === "Omit input policy"
        ? []
        : [
            Pools.authorize({
              input: ({ consumerRoot, claimant, key, permits }) => {
                const decision =
                  consumerRoot.chartName === "Job" &&
                  (options.policy === "Allow both" || claimant.chartName !== "Sandbox")
                calls.push({
                  consumerRoot: consumerRoot.chartName,
                  claimant: claimant.chartName,
                  key,
                  permits,
                  decision,
                })
                return decision
              },
            }),
          ]
    yield* PoolChart.register(undefined, { access }).pipe(Effect.provide(hooks(() => "ready")))
    const id = Statechart.id("pool")
    yield* SandboxChart.register(handlers)
    yield* JobChart.register(handlers, { slots: { Completion: Pools.instance(id) } })
    const pool = (yield* PoolChart.client)(id)
    if (options.pool !== "Not started") yield* pool.start()
    if (options.pool === "Draining") yield* pool.send.Drain()
    const snapshot = yield* Effect.result(pool.snapshot)
    if (Result.isFailure(snapshot) && snapshot.failure._tag !== "InstanceNotStarted")
      return yield* snapshot.failure
    const mount = Result.isFailure(snapshot)
      ? "Not started"
      : Option.isSome(snapshot.success.at(Open))
        ? "Pool.Open"
        : "Pool.Draining"
    const job = (yield* JobChart.client)(Statechart.id("job"))
    yield* job.start()
    if (options.claimant === "Sandbox") {
      yield* job.send.Delegate()
      const sandbox = yield* job.child(SandboxChart)
      const frame = yield* committed(SandboxChart.name, sandbox.id)
      return { calls, mount, outcome: Option.getOrThrow(frame.at(Sandbox)).result! }
    }
    yield* job.send.Claim()
    const frame = yield* committed(JobChart.name, job.id)
    return { calls, mount, outcome: Option.getOrThrow(frame.at(Job)).result! }
  }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds"))
}
