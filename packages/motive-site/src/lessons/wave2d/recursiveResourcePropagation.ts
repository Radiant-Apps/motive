import { recursiveResourceExplorable } from "../../demos/recursiveResources/RecursiveResourceExplorable.js"
import { defineLesson } from "../authoring.js"

export const recursiveResourcePropagation = defineLesson({
  id: "recursive-systems/recursive-resource-propagation",
  title: "Recursive Resource Propagation",
  pageLayout: "reference",
  examplePrefix: "recursive-resource-propagation",
  deck: "Forward `Pool.Input` through a named slot at every recursive spawn, let `Report.Output` propagate to a dominating root provider automatically, and see which missing binding stops assembly versus runtime root boot.",
  summary:
    "How a recursive worker state machine shares an attenuated Pool Input slot and an unattenuated Report Output provider from one root host, and which exact error fires when a recursive .bind() is omitted versus when the open worker is started directly as a root.",
  keywords: [
    "recursive resources",
    "Pool.Input",
    "Report.Output",
    "slot forwarding",
    ".bind",
    ".attenuate",
    "ChildResourceSlotMustBeBound",
    "ResourceRequirementsNotClosed",
  ],
  symbols: [
    "Statechart.contract",
    "Resource.make",
    "Resource.wait",
    "Pool.slot",
    "Pool.Input",
    "Report.Output",
    ".using",
    ".bind",
    ".attenuate",
    "resourceRequirements",
  ],
  diagnostics: [
    "ChildResourceSlotMustBeBound",
    "ResourceRequirementsNotClosed",
    "ContractSlotsMustMatchClosure",
    "ContractResourcesMustMatchClosure",
    "ChildInputMustBeAttenuated",
    "ResourceScopeMustNarrow",
    "ResourceNeedsAttenuationPolicy",
    "ResourceCannotBeAttenuated",
    "ResourceMarkerWrongDirection",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "live-propagation",
      heading: "Trace depths 0 to 2 and trigger both missing-binding errors",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Finish `left` to watch `right` acquire the single permit and follow both reports to publication, then trigger both missing-binding probes below.",
        },
        recursiveResourceExplorable,
      ],
    },
    {
      id: "contract-directions",
      heading: "Declare Pool.Input and Report.Output separately on Statechart.contract",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An input resource like `Pool` controls admission to a live handle, so its attenuation policy can narrow which keys a descendant may claim. An output resource like `Report` controls durable publication, and because its key only exists after `prepare` runs on returned material, outputs cannot be attenuated.",
        },
        {
          _tag: "Paragraph",
          text: 'On `Statechart.contract`, place `Pool.Input` behind a named `Pool.slot("PoolSlot")` in `slots` so every spawning parent must choose a provider or forward the slot. Place `Report.Output` in `resources` so it resolves upward to the single dominating `provide(Report)` on the root host.',
        },
      ],
    },
    {
      id: "forwarding-and-host",
      heading: "Forward PoolSlot across every recursive spawn and close both providers at the root",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Every recursive `spawn` targeting `Self` or a `Self.each(...)` family must forward the named slot with `.bind(Self.PoolSlot, Self.PoolSlot)` and narrow its scope with `.attenuate(Self.PoolSlot, ...)`, stepping the prefix from `""` to `"public"` to `"public/"`. Omitting the scope fails with `ChildInputMustBeAttenuated`, and returning a wider prefix fails `narrows` with `ResourceScopeMustNarrow`.',
        },
        {
          _tag: "Code",
          language: "ts",
          expand: false,
          filename: "workNode.ts",
          code: `import { Activity, Query, Resource, Rules,
  State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Pool = Resource.make("Pool", {
  key: Schema.String,
  resource: Schema.String,
}).attenuate({
  scope: Schema.String,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})

const PoolSlot = Pool.slot("PoolSlot")

export const Report = Resource.make("Report", {
  key: Schema.String,
  resource: Schema.String,
})

const ProcessShard = Activity.make("ProcessShard", {
  input: Schema.Struct({ lease: Pool.Input.pipe(Resource.wait) }),
  success: Schema.Struct({ report: Report.Output }),
})

const maximumDepth = 2

const Self = Statechart.contract({
  name: "WorkNode",
  input: Schema.String,
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth },
  resources: [Report.Output],
  slots: [{ slot: PoolSlot, resources: [Pool.Input] }],
})

const Descendants = Self.each("Descendants")
const rules = Rules.of<typeof WorkNode>()

class WorkNode extends State.Compound<WorkNode>()("WorkNode", {
  key: Schema.String,
}) {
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

class Leaf extends State.Atomic<Leaf>()("Leaf", {
  result: Schema.optionalKey(Schema.String),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      ProcessShard,
      Query.gen(function* () {
        return { lease: Pool.acquire((yield* WorkNode).key) }
      }),
    ).using(Self.PoolSlot),
    on(ProcessShard.Done).update(Leaf, ({ event }) => ({
      result: event.value.report,
    })),
    on(ProcessShard.Error),
  ])
}

export const WorkerChart = Self.make(WorkNode, {
  init: ({ input }) => [new WorkNode({ key: input })],
})`,
        },
        {
          _tag: "Paragraph",
          text: 'Direction checks start at `Activity.make`, where swapping input and output markers fails with `ResourceMarkerWrongDirection`. Closing the contract with `Self.make` compares open uses by resource object identity, direction, and slot name, so a second `Resource.make("Pool", ...)` with the same tag is treated as a distinct resource.',
        },
        {
          _tag: "Paragraph",
          text: '`Report.Output` takes neither `.bind(...)` nor `.attenuate(...)` and propagates automatically through every recursive edge to the root host\'s `provide(Report)`. If preparation fails before commit, `abandon` cleans up the staged material without touching committed state. To route reports across multiple providers, give `Report` its own `Report.slot("ReportSlot")` with `resources: [Report.Output]`.',
        },
        {
          _tag: "Code",
          language: "ts",
          expand: false,
          filename: "owner.ts",
          code: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Pool, Report, WorkerChart } from "./workNode.js"

const ownerRules = Rules.of<typeof Owner>()

class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = ownerRules(this, ({ provide, spawn }) => [
    provide(Pool, { capacity: 1 }),
    provide(Report),
    spawn(WorkerChart, () => "root")
      .bind(WorkerChart.PoolSlot, Pool)
      .attenuate(WorkerChart.PoolSlot, ""),
  ])
}

export const OwnerChart = Statechart.make(Owner)`,
        },
      ],
    },
    {
      id: "compile-vs-boot-errors",
      heading: "Missing bindings: compile and assembly vs. runtime root boot",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'An open recursive worker like `WorkerChart` still registers cleanly for spawning via `WorkerChart.register({ activities: { ProcessShard: handler } })`. Calling `.start("root")` directly on `StatechartEngine.layerMemory` without a providing ancestor fails with typed `ResourceRequirementsNotClosed` listing all four unresolved entries across `Branch.Descendants` and `Leaf.ProcessShard`.',
        },
        {
          _tag: "Table",
          headers: ["Mistake", "Stage", "Exact error", "What to do"],
          rows: [
            [
              "Omit `.bind()` on a recursive spawn or the host spawn",
              "TypeScript and assembly",
              "`ChildResourceSlotMustBeBound`",
              "Bind the slot before assembly.",
            ],
            [
              "Omit `.attenuate()` for the scoped input",
              "TypeScript and assembly",
              "`ChildInputMustBeAttenuated`",
              "Supply a scope on every edge.",
            ],
            [
              "Return a wider prefix",
              "Child birth",
              "`ResourceScopeMustNarrow`",
              "Choose a child prefix that passes `narrows`.",
            ],
            [
              "Try to attenuate `Report.Output`",
              "TypeScript for `Report` and assembly for outputs",
              "`ResourceNeedsAttenuationPolicy` / `ResourceCannotBeAttenuated`",
              "Publish through the output provider without a scope.",
            ],
            [
              "Close a worker whose open slot uses disagree with the contract's slots list",
              "`Self.make`",
              "`ContractSlotsMustMatchClosure`",
              "Match the contract's declared slot names and directions to the worker's open uses.",
            ],
            [
              "Omit `Report.Output` or flip its direction",
              "TypeScript and `Self.make`",
              "`ContractResourcesMustMatchClosure`",
              "Correct the unnamed requirement and retry closure.",
            ],
            [
              "Start `WorkerChart` directly",
              "Runtime root boot",
              "`ResourceRequirementsNotClosed`",
              "Register the worker and spawn it under `OwnerChart`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For an unattenuated named slot, `register(handlers, { slots: { ... } })` can bind a standalone root to a running provider in another root via `ProviderChart.resource(site).instance(...)`. Attenuated inputs like `Pool` cannot cross independent roots. Unnamed requirements like `Report.Output` need a dominating provider or their own named slot. See [Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure) and [Delegating Resource Authority with Attenuation](/docs/resource-boundaries/delegating-resource-authority-with-attenuation).",
        },
      ],
    },
  ],
})
