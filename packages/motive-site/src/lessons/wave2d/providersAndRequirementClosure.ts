import { claimLab, placementLab } from "../../demos/providerClosure/Explorables.js"
import { defineLesson } from "../authoring.js"

export const providersAndRequirementClosure = defineLesson({
  id: "resource-boundaries/providers-and-requirement-closure",
  title: "Providers and Requirement Closure",
  examplePrefix: "providers-and-requirement-closure",
  pageLayout: "reference",
  deck: "`provide(Resource)` tells Motive where a provider lives in the state tree, not just how its hooks run. Motive checks which providers are guaranteed active whenever an Activity or child state machine needs one, fails assembly if two guaranteed providers compete, lets open requirements bubble up until a parent or cross-root slot closes them, and blocks starting a root until every requirement has a route.",
  summary:
    "provide(Resource) tells Motive where a provider lives in the state tree, not just how its hooks run.",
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
        { _tag: "Paragraph", text: "Three placements satisfy that guarantee:" },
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
                "**A guaranteed parallel peer**, meaning another region of a shared `Parallel` ancestor (or a single-child chain inside that region), because all regions of a `Parallel` state enter and exit together.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "An **exclusive sibling** never satisfies the check. If `Working` invokes `CompletePrompt` and its sibling `Standby` mounts `provide(ModelPool)` under a `Compound` parent `Service`, `Standby` is guaranteed to be *inactive* whenever `Working` is running. Motive ignores `Standby` as a candidate.",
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
              "**`Unresolved`**",
              "The requirement stays open in `chart.resourceRequirements` and bubbles up through `spawn(...)` so a parent can close it.",
            ],
            [
              "**2 or more**",
              "**`Ambiguous`**",
              "`Statechart.make` fails immediately with `AmbiguousResourceProvider`, listing every competing provider path.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "One detail trips people up at first: a second provider that is only *possibly* active does not create ambiguity. If `Service` mounts `provide(Primary)` at the ancestor and `Standby` also mounts `provide(Backup)` as an exclusive sibling, `Working` still resolves cleanly to `Primary`. Only providers guaranteed active alongside the consumer compete.",
        },
        {
          _tag: "Paragraph",
          text: "The flip side is strict too. If two guaranteed providers exist (for example, `provide(Primary)` and `provide(Fallback)` both on `Service`, or one on `Service` and another in a parallel peer), Motive refuses to guess and throws `AmbiguousResourceProvider` during `Statechart.make`. No state machine is created. The same rule holds if a child state machine already has an internal ambiguity: an outer parent cannot disambiguate two competing local providers inside a child.",
        },
        {
          _tag: "Code",
          filename: "provider-service.ts",
          language: "ts",
          code: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Suspend = Schema.TaggedStruct("Suspend", {})
const ModelPool = Resource.make("ModelPool", {
  key: Schema.String,
  resource: Schema.String,
})
const Primary = ModelPool.as("Primary")
const Fallback = ModelPool.as("Fallback")

const CompletePrompt = Activity.make("CompletePrompt", {
  input: Schema.Struct({ model: ModelPool.Input }),
  success: Schema.String,
})

const rules = Rules.of<typeof Service>()
class Service extends State.Compound<Service>()("Service") {
  static states = States.make(() => [Working, Standby])
  static rules = rules(this, ({ on, provide }) => [
    on(Suspend, Standby),
    // One guaranteed ancestor provider closes Working.CompletePrompt.
    // Adding provide(Fallback) here throws AmbiguousResourceProvider ("Primary, Fallback").
    provide(Primary),
  ])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}
class Standby extends State.Atomic<Standby>()("Standby") {
  // Exclusive sibling: inactive whenever Working runs, so it never competes with Primary.
  static rules = rules(this, ({ provide }) => [provide(Fallback)])
}

const request = () => ({ model: ModelPool.acquire("small") })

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
          text: "Implicit resolution works cleanly when a single provider covers a whole subtree. It stops working the moment a host needs two providers of the same `Resource` active at once (say `Primary` and `Fallback` model pools), or when you want a child state machine to declare an explicit dependency instead of silently picking up whatever happens to be in scope.",
        },
        {
          _tag: "Paragraph",
          text: "That is what named sites (`R.as(...)`) and named slots (`R.slot(...)`) are for.",
        },
        {
          _tag: "Paragraph",
          text: "First, declare a slot on the `Resource` and attach it to the Activity with `.using(slot)`:",
        },
        {
          _tag: "Code",
          filename: "prompt-worker.ts",
          language: "ts",
          code: `const Primary = ModelPool.as("Primary")
const Fallback = ModelPool.as("Fallback")
const WorkerCompletion = ModelPool.slot("WorkerCompletion")

const workerRules = Rules.of<typeof PromptWorker>()
class PromptWorker extends State.Atomic<PromptWorker>()("PromptWorker") {
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(CompletePrompt, request).using(WorkerCompletion),
    on(CompletePrompt.Done),
    on(CompletePrompt.Error),
  ])
}

export const PromptWorkerChart = Statechart.make(PromptWorker)
// PromptWorkerChart.WorkerCompletion is now a public slot token on the state machine.`,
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
                "**Close the slot to a local provider:** `spawn(PromptWorkerChart).bind(PromptWorkerChart.WorkerCompletion, Primary)`. The bound provider must use the exact same `Resource` (`BindingNeedsMatchingResource`) and must be guaranteed active at the `spawn` site (same state, ancestor, or guaranteed parallel peer; never an exclusive sibling). Binding a provider that is absent or only possibly active fails with `BoundProviderMustBeActive`.",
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
          language: "ts",
          code: `const RelayCompletion = ModelPool.slot("Completion")

const relayRules = Rules.of<typeof Relay>()
class Relay extends State.Atomic<Relay>()("Relay") {
  static rules = relayRules(this, ({ spawn }) => [
    spawn(PromptWorkerChart).bind(PromptWorkerChart.WorkerCompletion, RelayCompletion),
  ])
}
export const RelayChart = Statechart.make(Relay)

const hostRules = Rules.of<typeof Host>()
class Host extends State.Atomic<Host>()("Host") {
  static rules = hostRules(this, ({ provide, spawn }) => [
    provide(Primary),
    provide(Fallback),
    // Both providers are active here, and .bind() selects Primary explicitly.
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
          text: "Note that `.bind(...)` belongs on `spawn(...)`, not on `invoke(...)`. If two providers of the same `Resource` are active together and you need to pick one for a local Activity, wrap that work in a child state machine with a slot and bind it at the parent's `spawn(...)`, or place the consumer in a separate root bound through registration `slots`.",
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
          code: `const Pools = PoolChart.resource(ModelPools)

// 1. Provider root: authorize cross-root callers explicitly by direction
const PoolLive = PoolChart.toLayer(undefined, {
  access: [
    Pools.authorize({
      input: ({ consumerRoot, claimant }) =>
        consumerRoot.chartName === "Job" && claimant.chartName !== "Sandbox",
    }),
  ],
}).pipe(Layer.provide(ModelPool.toLayer(poolHooks)))

// 2. Consumer root: wire the open Completion slot to Pool instance "pool"
const JobLive = JobChart.toLayer(jobHandlers, {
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
                '**Every child is authorized as its own `claimant`.** If `Job` spawns `Sandbox` and forwards `Completion` (`spawn(SandboxChart).bind(SandboxChart.Completion, Completion)`), `Sandbox` inherits the pinned route to `"pool"`, not `Job`\'s permission. On every admission, `Pools.authorize` receives:',
              points: [
                "`provider`: `{ chartName, instanceId, id, statePath, occurrence }`",
                '`consumerRoot`: `{ chartName, instanceId }` (here `"Job"` for both `Job` and `Sandbox`)',
                '`claimant`: `{ chartName, instanceId, ref, attempt, key? }` (`"Job"` when `Job` claims, `"Sandbox"` when `Sandbox` claims)',
                "For `input` only: `key`, `permits`, and `serviceClass` (if classified). For `output`, keys do not exist before `prepare()`, so `output` policies see `provider`, `consumerRoot`, and `claimant`.",
              ],
            },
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
