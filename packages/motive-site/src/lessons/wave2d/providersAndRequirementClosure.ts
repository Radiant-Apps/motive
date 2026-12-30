import { claimLab, placementLab } from "../../demos/providerClosure/Explorables.js"
import { defineLesson } from "../authoring.js"

const prompt = `const ModelPool = Resource.make("ModelPool", { key: Schema.String, resource: Schema.String })
const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})
`

const providers = `const Primary = ModelPool.as("Primary")
const Fallback = ModelPool.as("Fallback")`

const worker = `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

${prompt}
const WorkerCompletion = ModelPool.slot("WorkerCompletion")

const workerRules = Rules.of<typeof PromptWorker>()
class PromptWorker extends State.Atomic<PromptWorker>()("PromptWorker") {
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, () => ({ model: ModelPool.acquire("small") })).using(WorkerCompletion),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}

export const PromptWorkerChart = Statechart.make(PromptWorker)`

export const providersAndRequirementClosure = defineLesson({
  id: "resource-boundaries/providers-and-requirement-closure",
  title: "Providers and Requirement Closure",
  examplePrefix: "providers-and-requirement-closure",
  pageLayout: "reference",
  deck: "A provider must be active whenever its consumer needs it. Move `provide(Primary)` between states to see which requirements close, which reach a parent, and which prevent a root from starting. Then follow a claim across roots to see who can use the pool.",
  summary: "How Motive chooses a Resource provider and when to bind a named slot.",
  keywords: [
    "provider",
    "dominance",
    "named slot",
    "ModelPool",
    "authorization",
    "claimant",
    "exclusive sibling",
  ],
  symbols: [
    "resourceRequirements",
    "ModelPool.slot",
    ".using",
    ".bind",
    "Pools.authorize",
    "Pools.instance",
  ],
  diagnostics: [
    "AmbiguousResourceProvider",
    "ResourceRequirementsNotClosed",
    "ChildResourceSlotMustBeBound",
    "BoundProviderMustBeActive",
    "ActivityMustUseSlotResource",
    "ActivitySlotAlreadySelected",
    "BindingNeedsMatchingResource",
    "InvalidResourceDestination",
    "SameRootResourceDestination",
    "DuplicateResourceAccess",
    "ResourceUnavailable",
    "ResourcePublicationRefused",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "provider-boundary",
      heading: "How provide(Resource) resolves against Activities",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When an Activity declares `ModelPool.Input` or `Report.Output`, it is asking for a provider of that exact `Resource` object. Putting `provide(ModelPool)` on a state mounts a provider occurrence there. Its hooks still come from `ModelPool.toLayer(...)`, while the state controls when that provider is open, who can reach it, and who shares its ledger.",
        },
        {
          _tag: "Paragraph",
          text: "At assembly time, Motive inspects every Activity and spawned child in the state machine and asks a simple dominance question: which mounted providers for that same `Resource` are **guaranteed to be active** in every configuration where this consumer can be active?",
        },
        { _tag: "Paragraph", text: "Four placements satisfy that guarantee." },
        {
          _tag: "List",
          ordered: true,
          items: [
            { detail: "**The same state** that invokes the Activity or spawns the child." },
            {
              detail:
                "**An ancestor state**, including the root, since a child cannot be active without its ancestors.",
            },
            {
              detail:
                "**A mandatory descendant**, such as a `Compound` state’s only child. Follow single-child compounds and all regions of a `Parallel` until you reach a choice.",
            },
            {
              detail:
                "**A guaranteed parallel peer**, such as another region of a shared `Parallel` ancestor or a mandatory descendant of that region.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "An **exclusive sibling** never satisfies the check. If `Working` invokes `CompletePrompt` and its sibling `Standby` mounts `provide(Fallback)` under a `Compound` parent `Service`, `Standby` is guaranteed to be *inactive* whenever `Working` is running. Motive ignores `Standby` as a candidate.",
        },
        {
          _tag: "Paragraph",
          text: "From the set of guaranteed candidates for an unslotted use, Motive takes one of three outcomes:",
        },
        {
          _tag: "Table",
          headers: ["Guaranteed candidates", "Outcome", "What happens next"],
          rows: [
            [
              "**Exactly 1**",
              "**Closed**",
              "Motive binds the consumer directly to that provider mount. Nothing appears in `chart.resourceRequirements`.",
            ],
            [
              "**0**",
              "**Unresolved**",
              "The requirement stays open in `chart.resourceRequirements` and bubbles up through `spawn(...)` so a parent can close it.",
            ],
            [
              "**2 or more**",
              "**Ambiguous**",
              "`Statechart.make` fails immediately with `AmbiguousResourceProvider`, listing every competing provider path.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Here `Service` provides `Primary` whenever `Working` runs. Move `provide(Fallback)` from `Standby` to `Service` alongside `provide(Primary)` and remove the empty `static rules` declaration from `Standby`. Both providers are now guaranteed. `Statechart.make` throws `AmbiguousResourceProvider` before a parent can supply a different provider.",
        },
        {
          _tag: "Code",
          filename: "provider-service.ts",
          expand: true,
          language: "ts",
          code: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Suspend = Schema.TaggedStruct("Suspend", {})
${prompt}
${providers}

const rules = Rules.of<typeof Service>()
class Service extends State.Compound<Service>()("Service") {
  static states = States.make(() => [Working, Standby])
  static rules = rules(this, ({ on, provide }) => [
    on(Suspend, Standby),
    provide(Primary),
  ])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, () => ({ model: ModelPool.acquire("small") })),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}
class Standby extends State.Atomic<Standby>()("Standby") {
  // Standby is inactive whenever Working runs.
  static rules = rules(this, ({ provide }) => [provide(Fallback)])
}

export const ServiceChart = Statechart.make(Service, { accepts: [Suspend] })
// ServiceChart.resourceRequirements is []`,
        },
        placementLab,
      ],
    },
    {
      id: "open-requirements-and-root-start",
      heading: "What happens when you assemble, register, or start an open state machine",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Leaving a requirement `Unresolved` is completely normal for a reusable child state machine. Suppose `PromptWorker` invokes `CompletePrompt` with `ModelPool.Input` and mounts no provider of its own:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                '**`Statechart.make(PromptWorker)` succeeds.** Its `PromptWorkerChart.resourceRequirements` array lists the open entry with its `source` (`ModelPool`), `direction` (`"Input"`), `mount` index, `path` (`"CompletePrompt"`), `reason` (`"Unresolved"`), and empty `candidatePaths`.',
            },
            {
              detail:
                "**`PromptWorkerChart.register(handlers)` and `PromptWorkerChart.toLayer(handlers)` succeed.** You only bind `CompletePrompt`'s activity handler here. You do *not* supply `ModelPool.toLayer(...)` on `PromptWorker`, because the provider belongs to whichever parent or external root supplies it.",
            },
            {
              detail:
                "**Calling `client.start()` directly on `PromptWorkerChart` as a root fails with `ResourceRequirementsNotClosed`.**",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "That failure happens before birth. No `init` runs, no instance is created, and no timeline row is committed. The error carries the full `requirements` list (`resource`, `direction`, `path`, optional `slot`, `reason`, and `candidatePaths`), and it checks **every** state in the state machine, including requirements inside states that will only be entered on a later transition. If you pass an open state machine to `Simulator.make`, it rejects with `ResourceRequirementsNotClosed` up front too.",
        },
        {
          _tag: "Paragraph",
          text: 'There is one subtle case with inputless roots: sending an event to an unstarted inputless root triggers implicit birth in the memory engine, so that send also fails with `ResourceRequirementsNotClosed`. If the root declares an `input` schema, an awaited send before `start()` still answers `{ outcome: "NotStarted" }` because birth never begins.',
        },
        {
          _tag: "Paragraph",
          text: "When a parent spawns `PromptWorker`, the open requirement travels upward automatically. If the parent state has a single guaranteed `provide(ModelPool)`, the parent closes the requirement, `ParentChart.resourceRequirements` becomes `[]`, and the parent pins that provider route into the child's birth delegation when it spawns.",
        },
      ],
    },
    {
      id: "slots-and-explicit-binding",
      heading: "Disambiguating and forwarding with .using(slot) and .bind()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Two providers can be active at the same time without competing. Suppose `Primary` is always active with the consumer, while `Fallback` lives under a choice in a parallel region. Even when that region happens to select `Fallback`, implicit resolution still picks `Primary`. Only guaranteed providers count.",
        },
        {
          _tag: "Paragraph",
          text: "When both providers are guaranteed, give the consumer a named slot with `ModelPool.slot(...)`. Attach it to the Activity with `.using(slot)` so the parent can choose a provider.",
        },
        {
          _tag: "Code",
          filename: "prompt-worker.ts",
          expand: true,
          language: "ts",
          code: worker,
        },
        {
          _tag: "Paragraph",
          text: "Two important rules kick in as soon as you write `.using(WorkerCompletion)`:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "**Ambient resolution turns off for that use.** Even if `PromptWorker` itself mounted `provide(Primary)`, a slotted Activity never matches a provider implicitly. It stays open under `WorkerCompletion` until a spawning parent calls `.bind(...)` or a root registration binds it in `options.slots`.",
            },
            {
              detail:
                "**TypeScript and assembly enforce the slot contract.** TypeScript rejects `.using(slot)` if the Activity does not actually use that `Resource` (`ActivityMustUseSlotResource`) or if you attach two slots for the same `Resource` on one `invoke` (`ActivitySlotAlreadySelected`).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "When a parent spawns `PromptWorkerChart`, it **must** bind `PromptWorkerChart.WorkerCompletion` with `.bind(...)`. Omitting it fails TypeScript and assembly with `ChildResourceSlotMustBeBound`. You have two options at the `spawn` site:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Close the slot to a local provider:** `spawn(PromptWorkerChart).bind(PromptWorkerChart.WorkerCompletion, Primary)`. The bound provider must use the exact same `Resource` (`BindingNeedsMatchingResource`) and must be guaranteed active at the `spawn` site. Binding a provider that is absent or only possibly active fails with `BoundProviderMustBeActive`.",
            },
            {
              detail:
                "**Forward the slot upward through a relay:** pass another `Resource.slot(...)` as the second argument instead of a provider site. The relay exposes that new slot on its own public surface, and the host above it closes the chain.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "provider-relay.ts",
          expand: true,
          language: "ts",
          code: `${worker}

const RelayCompletion = ModelPool.slot("Completion")

const relayRules = Rules.of<typeof Relay>()
class Relay extends State.Atomic<Relay>()("Relay") {
  static rules = relayRules(this, ({ spawn }) => [
    spawn(PromptWorkerChart).bind(PromptWorkerChart.WorkerCompletion, RelayCompletion),
  ])
}
export const RelayChart = Statechart.make(Relay)

${providers}
const hostRules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = hostRules(this, ({ provide, spawn }) => [
    provide(Primary),
    provide(Fallback),
    // Both providers are guaranteed. Bind the slot to Primary.
    spawn(RelayChart).bind(RelayChart.Completion, Primary),
  ])
}
export const HostChart = Statechart.make(Host)
// HostChart.resourceRequirements is []`,
        },
        {
          _tag: "Paragraph",
          text: "At runtime, `Host` pins `Primary` when it spawns `Relay`, `Relay` forwards that exact pinned provider down to `PromptWorker`, and `PromptWorker` runs against `Primary` without ever knowing `Fallback` exists. If you want a second worker in the same `Host` to use `Fallback`, spawn the same `PromptWorkerChart` definition a second time and bind its slot to `Fallback`.",
        },
        {
          _tag: "Paragraph",
          text: "Note that `.bind(...)` belongs on `spawn(...)`, not on `invoke(...)`. If two providers of the same `Resource` are guaranteed active and you need to pick one for a local Activity, wrap that work in a child state machine with a slot and bind it at the parent's `spawn(...)`, or place the consumer in a separate root bound through registration `slots`.",
        },
      ],
    },
    {
      id: "cross-root-access-and-slots",
      heading: "Wiring independent roots with resource(site), access, and slots",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Sometimes the provider does not live in the consumer\'s ancestor tree at all. A shared inference pool or browser pool often runs as its own root state machine (`PoolChart`, instance `"pool"`), while independent `Job` roots come and go and borrow capacity from it.',
        },
        {
          _tag: "Paragraph",
          text: "To connect two independent roots, first get a handle to the provider mount with `const Pools = PoolChart.resource(ModelPools)`. That handle gives you two registration tools (plus `Pools.ledger` for observing live grants and waiters):",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "**On the provider root (`access`):** pass `Pools.authorize({ input, output })` to `PoolChart.toLayer(...)` or `PoolChart.register(...)`.",
            },
            {
              detail:
                "**On the consumer root (`slots`):** bind the consumer's open slot name to `Pools.instance(rootId)` or `Pools.instance((consumer) => routePool(consumer))` in `JobChart.toLayer(handlers, { slots })` or `JobChart.register(handlers, { slots })`.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "pool-access.ts",
          language: "ts",
          code: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

${prompt}
const ModelPools = ModelPool.as("ModelPools")
const poolRules = Rules.of<typeof Pool>()
class Pool extends State.Atomic<Pool>()("Pool") {
  static rules = poolRules(this, ({ provide }) => [provide(ModelPools)])
}
const PoolChart = Statechart.make(Pool)
const Pools = PoolChart.resource(ModelPools)
const poolHooks = ModelPool.of({
  acquire: () => Effect.succeed("ready"),
  release: () => Effect.void,
  releaseGrant: () => Effect.void,
})

// 1. Provider root: authorize cross-root callers explicitly by direction
export const PoolLive = PoolChart.toLayer(undefined, {
  access: [
    Pools.authorize({
      input: ({ consumerRoot, claimant }) =>
        consumerRoot.chartName === "Job" && claimant.chartName !== "Sandbox",
    }),
  ],
}).pipe(Layer.provide(ModelPool.toLayer(poolHooks)))

// 2. Consumer root: wire the open Completion slot to Pool instance "pool"
const Completion = ModelPool.slot("Completion")
const jobRules = Rules.of<typeof Job>()
class Job extends State.Atomic<Job>()("Job") {
  static rules = jobRules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, () => ({ model: ModelPool.acquire("small") })).using(Completion),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}
const JobChart = Statechart.make(Job)
const jobHandlers = {
  activities: { CompletePrompt: CompletePrompt.of(({ input }) => Effect.succeed(input.model)) },
}
export const JobLive = JobChart.toLayer(jobHandlers, {
  slots: {
    Completion: Pools.instance(Statechart.id("pool")),
  },
})`,
        },
        { _tag: "Paragraph", text: "A few rules make cross-root wiring safe and predictable:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Only unattenuated named slots can cross roots.** Unnamed requirements cannot be routed via `options.slots`, and a `Resource` with an `.attenuate(...)` policy cannot cross independent roots (registration fails with `InvalidResourceDestination`). Attenuation belongs to parent-to-child delegation inside one tree.",
            },
            {
              detail:
                "**Destination pinning happens at consumer root birth.** When `Job` starts, Motive resolves `Pools.instance(...)` once and pins `{ chartName, instanceId, mount }` into `Job`'s delegations. Changing registration later affects only future births. Pointing a root back at its own `(chartName, instanceId)` fails with `SameRootResourceDestination`.",
            },
            {
              detail:
                "**Each child makes its own claim.** If `Job` forwards `Completion` with `spawn(SandboxChart).bind(SandboxChart.Completion, Completion)`, `Sandbox` inherits the route to the pool. The pool still checks whether `Sandbox` may use it.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["`Pools.authorize` field", "What the policy receives"],
          rows: [
            ["`provider`", "The mount’s `chartName`, `instanceId`, `id`, `statePath` and `occurrence`."],
            [
              "`consumerRoot`",
              "The root’s `chartName` and `instanceId`. Both claims here come from `Job`.",
            ],
            [
              "`claimant`",
              "The caller’s `chartName` (`Job` or `Sandbox`), `instanceId`, `ref`, `attempt` and optional `key`.",
            ],
            [
              "Input only",
              "`key`, `permits` and, if classified, `serviceClass`. Output keys come later, during preparation.",
            ],
          ],
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Omitted directions deny by default.** Passing `{ input }` alone denies cross-root `Output` publication. Put both `input` and `output` in the same `Pools.authorize(...)` entry (registering two `access` entries for the same mount fails with `DuplicateResourceAccess`). Adding `input` or `output` in `access` also pulls the matching `ModelPool` hooks into `PoolChart`'s Layer requirements, even if `PoolChart` has no local Activities of its own.",
            },
            {
              detail:
                '**`Unauthorized` always beats `Closed`.** When a cross-root request arrives, Motive runs `Pools.authorize` *before* checking whether the provider mount is currently open. An unauthorized caller (like `Sandbox`) receives `ResourceUnavailable` (`reason: "Unauthorized"`) for inputs or `ResourcePublicationRefused` (`reason: "Unauthorized"`) for outputs even if the provider state has exited or the pool root is closed. An authorized caller (like `Job`) hitting an inactive or ended provider mount gets `reason: "Closed"`. Both arrive as modeled failures on `Activity.Error`, never as defects. Once a grant or publication has committed, cleanup and settlement never re-check authorization if the policy later changes.',
            },
          ],
        },
        claimLab,
      ],
    },
  ],
})
