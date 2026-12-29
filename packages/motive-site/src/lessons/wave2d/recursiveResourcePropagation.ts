import { recursiveResourceExplorable } from "../../demos/recursiveResources/RecursiveResourceExplorable.js"
import { defineLesson } from "../authoring.js"

export const recursiveResourcePropagation = defineLesson({
  id: "recursive-systems/recursive-resource-propagation",
  title: "Recursive Resource Propagation",
  pageLayout: "reference",
  examplePrefix: "recursive-resource-propagation",
  deck: "Forward `Pool.Input` through a named slot at every recursive spawn. Let `Report.Output` reach its provider automatically. See which mistake stops assembly and which stops a worker at startup.",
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
      id: "contract-directions",
      heading: "Declare Pool.Input and Report.Output separately on Statechart.contract",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `Pool` Input Resource controls admission to a live handle. Its attenuation policy narrows which keys a descendant may claim. A `Report` Output Resource controls durable publication. Its key only exists once `prepare` runs after the Activity returns material, so Outputs cannot be attenuated.",
        },
        {
          _tag: "Paragraph",
          text: 'On `Statechart.contract`, put `Pool.Input` behind a named `Pool.slot("PoolSlot")` in `slots`. Every spawning parent must choose a provider or forward the slot. Put `Report.Output` in `resources` so it resolves to the single dominating `provide(Report)` on the root host.',
        },
      ],
    },
    {
      id: "live-propagation",
      heading: "Trace depths 0 to 2 and trigger both missing-binding errors",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Finish `left` to see `right` acquire the only permit. Follow each report to publication, then try omitting the recursive binding and starting the worker on its own.",
        },
        recursiveResourceExplorable,
      ],
    },
    {
      id: "forwarding-and-host",
      heading: "Forward PoolSlot across every recursive spawn and close both providers at the root",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Because `PoolSlot` is a named slot, every `spawn` targeting `Self` or a family built from `Self.each(...)` must forward it explicitly with `.bind(Self.PoolSlot, Self.PoolSlot)`. Because `Pool` has an attenuation policy, each spawn must also supply a scope with `.attenuate(Self.PoolSlot, ...)`. The prefix narrows from `""` to `"public"` to `"public/"`. Omitting the scope fails with `ChildInputMustBeAttenuated`. Returning a wider prefix fails `narrows({ parent, child })` with `ResourceScopeMustNarrow`.',
        },
        {
          _tag: "Code",
          language: "ts",
          expand: false,
          filename: "workNode.ts",
          code: `import { Activity, Query, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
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
      ProcessShard,
      Query.gen(function* () {
        return { lease: Pool.acquire((yield* WorkNode).key) }
      }),
    ).using(Self.PoolSlot),
    on(ProcessShard.Done).update(Leaf, ({ event }) => ({ result: event.value.report })),
    on(ProcessShard.Error),
  ])
}

export const WorkerChart = Self.make(WorkNode, {
  init: ({ input }) => [new WorkNode({ key: input })],
})`,
        },
        {
          _tag: "Paragraph",
          text: 'Direction checks start at `Activity.make`. Putting `Pool.Output` in the input schema or `Report.Input` in the success schema fails with `ResourceMarkerWrongDirection`. When you close the contract, `Self.make` compares the actual open uses by Resource object identity, direction and slot name. A second `Resource.make("Pool", ...)` with the same tag is a different object.',
        },
        {
          _tag: "Paragraph",
          text: '`Report.Output` takes neither `.bind(...)` nor `.attenuate(...)`. It propagates upward automatically through every recursive edge to the root host’s `provide(Report)`. To route reports across multiple providers, give `Report` its own `Report.slot("ReportSlot")` with `resources: [Report.Output]`. A slot only accepts markers belonging to its own Resource.',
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
        {
          _tag: "Paragraph",
          text: "At runtime, `Owner` mounts two independent providers. Both leaves claim against the same `Pool` provider ID. With `capacity: 1` and `Pool.Input.pipe(Resource.wait)`, the second claim waits durably. In this run, `left` acquires first. The `release` hook closes its handle. Committing the grant release wakes `right` and schedules `releaseGrant`.",
        },
        {
          _tag: "Paragraph",
          text: 'Both leaves publish through the same `Report` provider. After `prepare` stages material, the state machine commits the key manifest and the provider runs `settle` with `Publish`. Only after confirmation does `ProcessShard.Done` store `"report/public/a"` on `left`. If preparation fails before commit, `abandon` cleans up the stage.',
        },
      ],
    },
    {
      id: "compile-vs-boot-errors",
      heading: "Missing bindings: compile and assembly vs. runtime root boot",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Omit `.bind(Self.PoolSlot, ...)` inside `Branch` and TypeScript flags the spawn with `TS2375` under `exactOptionalPropertyTypes`. Even in JavaScript, `Self.make` throws a `ChildResourceSlotMustBeBound` Violation naming path `Branch` and slot `PoolSlot`. Omitting the binding on `Owner` fails at `Statechart.make` with the root path `""`.',
        },
        {
          _tag: "Paragraph",
          text: "A valid `WorkerChart` still has two open requirements. Look at the four entries in `WorkerChart.resourceRequirements`. Both `Pool.Input` on `PoolSlot` and unnamed `Report.Output` appear at the recursive spawn and the leaf invocation. Register the worker for spawning with `WorkerChart.register({ activities: { ProcessShard: handler } })`.",
        },
        {
          _tag: "Paragraph",
          text: 'Try `Simulator.make(WorkerChart, { input: "root" })` without a providing ancestor. It fails with a `ResourceRequirementsNotClosed` Violation. On `StatechartEngine.layerMemory`, `(yield* WorkerChart.client)(Statechart.id("orphan")).start("root")` fails with the typed Effect error of the same name, listing the unresolved uses.',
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
              "Omit `.attenuate()` for the scoped Input",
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
              "TypeScript for `Report` and assembly for Outputs",
              "`ResourceNeedsAttenuationPolicy` / `ResourceCannotBeAttenuated`",
              "Publish through the Output provider without a scope.",
            ],
            [
              "Omit `PoolSlot` or flip its direction",
              "TypeScript and `Self.make`",
              "`ContractSlotsMustMatchClosure`",
              "Correct the named slot and retry closure.",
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
          text: "For an unattenuated named slot, `register(handlers, { slots: { ... } })` can bind a standalone root to a running provider in another root via `ProviderChart.resource(site).instance(...)`. Attenuated Inputs like `Pool` cannot cross independent roots. Unnamed requirements like `Report.Output` need a dominating provider or their own named slot. See [Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure) and [Delegating Resource Authority with Attenuation](/docs/resource-boundaries/delegating-resource-authority-with-attenuation).",
        },
      ],
    },
  ],
})
