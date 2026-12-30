import { structuralLab, reviewerLab } from "../../demos/approval/Labs.js"
import { factorySource, runtimeSource } from "./approvalSources.js"
import { defineLesson } from "../authoring.js"

export const parameterizedComponentFactories = defineLesson({
  id: "components/parameterized-component-factories",
  title: "Parameterized Component Factories",
  pageLayout: "reference",
  examplePrefix: "parameterized-component-factories",
  deck: "Use pure factory functions for finite structural variants and typed state fields for per-instance runtime data, so impossible states disappear at compile time without multiplying state machine definitions.",
  summary:
    "Draw the line between factory parameters and runtime state data on a purchase order approval component, validate structural modes with `Schema` before assembly, preserve literal variant types with overloads, update reviewers at runtime with `.update(...)`, and settle cleanly into `State.Done`.",
  keywords: [
    "approval",
    "factory",
    "overload",
    "topology",
    "reviewer",
    "runtime state",
    "State.Done",
    "SchemaError",
    "deterministic",
  ],
  symbols: [
    "Component.make",
    "Approval.as",
    "Schema.Literals",
    "Schema.decodeUnknownSync",
    "Schema.isSchemaError",
    "Schema.optionalKey",
    "State.Done",
    "State.done",
    "Query.gen",
    ".update",
    "Statechart.make",
  ],
  diagnostics: ["SchemaError", "StateCompletionNeedsHandler", "CheckpointIncompatible"],
  beats: [],
  exercises: [],
  opening: [
    "A routine purchase order goes straight from `Pending` to `Approved` on a single `Approve` command. A high-value order needs a second sign-off. The same command moves it to `Escalated`, where it waits for `Confirm`.",
    "Either order can change reviewers while approval is in progress. Which of these choices belongs in the function that builds the component?",
  ],
  proseSections: [
    {
      id: "factory-boundary",
      heading: "Structural parameters vs. runtime state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The mode determines which states and commands exist, while the reviewer belongs to one running order.",
        },
        {
          _tag: "Table",
          headers: ["Question", "Factory parameter (`mode`)", "Runtime state data (`reviewer`)"],
          rows: [
            [
              "What does it change?",
              "State tree, transitions, mounted work, and `accepts`",
              "Typed fields on an active state instance",
            ],
            [
              "Which values fit?",
              'A finite set known before assembly (`"standard"` or `"escalated"`)',
              'Unbounded per-instance values (`"Ada"`, `"Grace"`, any user)',
            ],
            [
              "Where is it validated?",
              "Decoded with `Schema` before calling `Statechart.make`",
              "Validated by event and state schemas on assignment",
            ],
            [
              "What can TypeScript prove?",
              'Literal overloads remove impossible states (no `Escalated` in `"standard"`)',
              "Narrowed by active state or `Query` on the same state machine type",
            ],
            [
              "How does it change?",
              "Pick a different compiled variant (or migrate releases)",
              "Updated in place via `.update(...)` on a live instance",
            ],
            [
              "What happens to the manifest?",
              "Each approval mode has a distinct manifest",
              "Manifest stays identical across all instances and updates",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Building a new definition for each reviewer would duplicate the same state tree. A single tree with a runtime flag for escalation would still expose the extra state and command to TypeScript on routine orders.",
        },
      ],
    },
    {
      id: "validated-factory-overloads",
      heading: "Validate finite modes and narrow with overloads",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A factory is a TypeScript function that returns a component definition. Check the mode at runtime and preserve its literal type for callers.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                '**Validate the mode before assembly.** Declare the choices with `Schema.Literals` and decode the incoming value with `Schema.decodeUnknownSync`. An unsupported mode like `"urgent"` throws `Schema.SchemaError` before the factory runs.',
            },
            {
              detail:
                '**Give the factory literal overloads.** Without them, TypeScript infers a union of both definitions. With them, `approval("standard")` has only Pending and Approved. Reading `OrderApproval.Escalated` in that branch is a compile-time error. The host accepts only Approve.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Entering `Approved` settles the component because it’s a `State.Done` state. The host handles `State.done(OrderApproval)` by entering Fulfilled in the same step. Omit that handler and `Statechart.make` reports `StateCompletionNeedsHandler` at assembly.",
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Placing a component directly as the root",
          text: "If the workflow ends with approval, you can pass `OrderApproval` directly to `Statechart.make` as the root. Entering Approved then settles the whole machine without a completion handler.",
        },
        structuralLab,
        {
          _tag: "Code",
          expand: true,
          filename: "approval-factory.ts",
          language: "ts",
          code: factorySource,
        },
      ],
    },
    {
      id: "runtime-state-data",
      heading: "Keep per-instance values in runtime state data",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose Ada takes an order while it’s pending and Grace takes over after escalation. Put the optional `reviewer` field on Approval, the narrowest state that stays active through both phases.",
        },
        {
          _tag: "Paragraph",
          text: "Assign uses `.update(...)` without a transition target, so changing reviewers leaves the current phase alone. When Approve moves the order from Pending to Escalated, the parent stays active. Ada’s name survives without a copy.",
        },
        {
          _tag: "Paragraph",
          text: "On Confirm, the `captureReceipt` query reads the current reviewer. The host receives the receipt in `event.value` and passes it to Fulfilled. If Grace took over, her name is now in `snapshot.value`. A later assignment returns `AlreadyTerminal` in the simulator or fails with `InstanceEnded` on a live client.",
        },
        {
          _tag: "Paragraph",
          text: "For reassignment rules specific to one host, put the rule on its [placement](/docs/components/component-definitions-and-placements). If Finance and Legal review the same order in parallel, [namespace their commands](/docs/components/repeated-placements-and-occurrence-identity) so each approval reaches the right team.",
        },
        reviewerLab,
        {
          _tag: "Code",
          expand: true,
          filename: "approval-runtime-data.ts",
          language: "ts",
          code: runtimeSource,
        },
      ],
    },
    {
      id: "pure-deterministic-factories",
      heading: "Keep factory functions pure and deterministic",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Durable engines compare the compiled manifest with the one stored on the checkpoint before resuming an order. Every runner needs to build the same structure from the same mode.",
        },
        {
          _tag: "Paragraph",
          text: "Keep these inputs out of the factory body.",
        },
        {
          _tag: "List",
          items: [
            {
              detail: "**Clocks or timestamps** (such as `Date.now()` in a state tag or default config).",
            },
            {
              detail: "**Randomness or generated IDs** (such as `Math.random()` or `crypto.randomUUID()`).",
            },
            {
              detail:
                "**Per-request or per-instance values** (such as `orderId`, `tenantId`, or a caller's user ID).",
            },
            {
              detail:
                "**Unvalidated ambient reads** (reading `process.env` or mutable module state inside the factory instead of decoding a finite mode schema up front).",
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "What changes on restart?",
          text: 'Two calls to `assembleOrder("standard")` create fresh JavaScript class constructors, which is fine as long as the compiled manifest is identical. If a manifest-visible piece (a state path, field name, state kind, accepted event address, or mount) varies between boots, durable recovery rejects existing checkpoints with `CheckpointIncompatible`. Worse, if a guard, producer, or action closure varies without changing the manifest, the restarted runner silently reopens the same checkpoint with different runtime behavior.',
        },
        {
          _tag: "Paragraph",
          text: "[Parameterization Safety and Identity](/docs/components/parameterization-safety-and-identity) shows how to compare manifests across builds and version a structural change with `Migration.versioned`.",
        },
      ],
    },
  ],
})
