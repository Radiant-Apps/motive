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
    "Once you reuse a component across more than one workflow, you hit the same design fork almost immediately: what should be passed into the function that builds the component, and what should live on the running state machine as typed state data?",
    'Take purchase order approval. Routine orders go straight from `Pending` to `Approved` on a single `Approve` command. High-value orders require a second sign-off: `Approve` moves them to `Escalated`, and a second `Confirm` finishes the approval. Meanwhile, every running order can also be assigned (and reassigned) to a human reviewer like `"Ada"` or `"Grace"`. Those two kinds of variation look similar at first glance, yet they belong on opposite sides of the boundary.',
  ],
  proseSections: [
    {
      id: "factory-boundary",
      heading: "Structural parameters vs. runtime state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The practical rule is simple:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "Pass a value as a **factory parameter** when it comes from a small, finite set of structural choices that change which states, transitions, mounted work, or accepted events exist.",
            },
            {
              detail:
                "Store a value in **runtime state data** when the state graph stays identical and only per-instance values change while the state machine runs.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'In purchase order approval, the approval mode (`"standard"` vs. `"escalated"`) changes topology: `"escalated"` adds the `Escalated` state and the `Confirm` command, while `"standard"` has neither. The assigned `reviewer` does not change topology at all. Whether `"Ada"`, `"Grace"`, or nobody is assigned, the states and transitions are the same.',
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
              "Cardinality",
              'Small, finite set known at build time (`"standard" | "escalated"`)',
              'Unbounded per-instance values (`"Ada"`, `"Grace"`, any user)',
            ],
            [
              "Where is it validated?",
              "Decoded with `Schema` before calling `Statechart.make`",
              "Decoded by event and state schemas on each step",
            ],
            [
              "TypeScript effect",
              'Literal overloads remove impossible states (no `Escalated` in `"standard"`)',
              "Narrowed by active state or `Query` on the same state machine type",
            ],
            [
              "How does it change?",
              "Pick a different compiled variant (or migrate releases)",
              "Updated in place via `.update(...)` on a live instance",
            ],
            [
              "Effect on compiled manifest",
              "Produces a distinct canonical manifest per variant",
              "Manifest stays identical across all instances and updates",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: 'If you put a per-instance value like `reviewer` or `orderId` into a factory parameter, you end up compiling a brand-new state machine definition per user or per order. If you push a structural choice like `"escalated"` into a runtime boolean flag instead, every `"standard"` order still carries a dead `Escalated` state and accepts `Confirm`, and TypeScript can no longer rule them out.',
        },
      ],
    },
    {
      id: "validated-factory-overloads",
      heading: "Validate finite modes and narrow with overloads",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A parameterized component factory is just a plain TypeScript function that returns `Component.make(...)`. Two small habits make it safe to call from application startup or configuration code:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                '**Validate untrusted mode inputs with `Schema` before calling `Statechart.make`.** Define the finite set with `Schema.Literals(["standard", "escalated"])` and decode at the boundary with `Schema.decodeUnknownSync(ApprovalMode)(value)`. An unsupported mode like `"urgent"` throws `Schema.SchemaError` immediately, before any component or state machine is assembled.',
            },
            {
              detail:
                '**Give the factory literal function overloads.** Without overloads, TypeScript widens `approval(mode)` to a union of both definitions, which blurs which child states exist. With separate overloads for `"standard"` and `"escalated"`, `approval("standard")` has only `Pending` and `Approved`. Trying to read `OrderApproval.Escalated` or build a selection `order.at(OrderApproval.Escalated)` in the `"standard"` branch is a compile-time error, and the `"standard"` host never even puts `Confirm` in `accepts`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Notice also that `Approved` is declared with `State.Done`, not `State.Atomic`. Making `Approved` a real terminal state means completing the approval settles `OrderApproval` and emits a typed `State.done(OrderApproval)` completion event inside the same macrostep. The host `Order` handles `on(State.done(OrderApproval), Fulfilled)` to transition into its own `State.Done` state, so the order finishes with `snapshot._tag === "Done"` instead of sitting forever in a running dead-end state. If you forget the `State.done(OrderApproval)` handler on the host, `Statechart.make` catches it at assembly with `StateCompletionNeedsHandler`.',
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Placing a component directly as the root",
          text: "Here `Order` wraps `OrderApproval` alongside `Fulfilled` because purchase orders have host-level lifecycle states around approval. If a workflow has no enclosing host states, you can pass `OrderApproval` directly to `Statechart.make(OrderApproval, ...)` as the root; then entering `Approved` (`State.Done`) settles the root state machine directly with no `State.done(...)` relay needed.",
        },
        structuralLab,
        {
          _tag: "Code",
          expand: true,
          filename: "approval-factory.ts",
          language: "ts",
          code: factorySource,
          caption:
            '`Schema.decodeUnknownSync(ApprovalMode)(rawMode)` fails with `SchemaError` before `Statechart.make` runs. Literal overloads keep `OrderApproval.Escalated` absent from the `"standard"` branch, and `Approved` (`State.Done`) settles `OrderApproval` so `Order` advances to `Fulfilled` (`State.Done`).',
        },
      ],
    },
    {
      id: "runtime-state-data",
      heading: "Keep per-instance values in runtime state data",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Now add reviewer assignment to the same approval component. Every purchase order can start unassigned, be assigned to `"Ada"`, get reassigned to `"Grace"` after escalation, and record whoever owned the approval when it finishes.',
        },
        {
          _tag: "Paragraph",
          text: "None of that belongs in the factory arguments. Put `reviewer: Schema.optionalKey(Schema.NonEmptyString)` on `Approval` itself, the narrowest state that stays active across both `Pending` and `Escalated`:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "**Targetless `.update(...)` edits data without disturbing child states.** Handling `on(Assign).update(Approval, ({ event }) => ({ reviewer: event.reviewer }))` on `Approval` updates `OrderApproval.reviewer` in place while the active leaf (`Pending` or `Escalated`) stays active. No exit or re-entry runs.",
            },
            {
              detail:
                "**Transitions between children preserve parent data.** When `Approve` moves from `Pending` to `Escalated`, `OrderApproval` is the transition domain, so it stays active and keeps `reviewer` intact without copying it manually.",
            },
            {
              detail:
                '**`State.Done` carries the final value out cleanly.** Give `Approved` a typed result schema (`ApprovalReceipt`) and read `(yield* Approval).reviewer` with a `Query` on the transition into `Approved`. When `OrderApproval` settles, `State.done(OrderApproval)` delivers that receipt in `event.value`, and `Order` passes it straight into `Fulfilled` (`State.Done`). Once `Fulfilled` commits, `snapshot._tag` is `"Done"`, `snapshot.value` holds `{ reviewer: "Grace" }`, and any later `Assign` is rejected as terminal (`AlreadyTerminal` in `Simulator`, `InstanceEnded` on a live client).',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If a specific host wants to add or restrict reassignment on its own placement rather than inside the component, you can move the `on(Assign).update(OrderApproval, ...)` rule onto `OrderApproval` in the host (just like host rules in [Component Definitions and Placements](/docs/components/component-definitions-and-placements)). And if one host mounts two approvals in parallel (say `Finance` and `Legal`), pass `{ namespace }` to `Component.make(({ namespace }) => ...)` so `Finance.events.Approve` and `Legal.events.Approve` stay isolated (see [Repeated Placements and Occurrence Identity](/docs/components/repeated-placements-and-occurrence-identity)).",
        },
        reviewerLab,
        {
          _tag: "Paragraph",
          text: 'On `PO-1042`, assign `Ada`, click `Approve` to escalate (notice `Ada` survives the transition), reassign to `Grace`, then click `Confirm` to settle into `Fulfilled` with `{ reviewer: "Grace" }`. Meanwhile assign `Ada` on `PO-1043` and keep it in `Pending`. Both instances run on the exact same compiled manifest.',
        },
        {
          _tag: "Code",
          expand: true,
          filename: "approval-runtime-data.ts",
          language: "ts",
          code: runtimeSource,
          caption:
            "`reviewer` lives on `Approval` (the parent of `Pending` and `Escalated`). Targetless `on(Assign).update(...)` updates it in place, `Pending -> Escalated` preserves it automatically, and `captureReceipt` carries it into `Approved` (`State.Done`) and out through `State.done(OrderApproval)` to `Fulfilled`.",
        },
      ],
    },
    {
      id: "pure-deterministic-factories",
      heading: "Keep factory functions pure and deterministic",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A component factory runs at module load or host startup to construct a state machine definition. That definition is not throwaway memory: durable engines (Effect Cluster on SQLite or PostgreSQL, and resident browser SharedWorkers on IndexedDB) compile the registered state machine into a canonical manifest (`Migration.canonical(compile(machine).manifest)`) and compare it against the manifest stored on every checkpoint before taking the next step.",
        },
        {
          _tag: "Paragraph",
          text: "Because of that check, calling a factory with the same parameter must always produce the exact same state paths, field names, mounts, and accepted event addresses across every process, worker, and restart. Never bake any of the following into a factory body:",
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
          _tag: "Paragraph",
          text: "If two runners boot the same deployment and a factory produces even one different state path or field name, the runner refuses to open existing checkpoints with `CheckpointIncompatible`.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Nondeterminism breaks restart recovery, not just tests",
          text: 'Two calls to `assembleOrder("standard")` create fresh JavaScript class constructors, which is fine as long as the compiled topology is identical. If anything inside the factory varies between runs, durable recovery treats the restarted process as an incompatible release.',
        },
        {
          _tag: "Paragraph",
          text: "Next up: [Parameterization Safety and Identity](/docs/components/parameterization-safety-and-identity) shows how to inspect `Migration.canonical(compile(machine).manifest)` directly, verify determinism across fresh factory rebuilds, stamp structural mode changes with `Migration.versioned` release lineage, and diagnose all five placement collision errors.",
        },
      ],
    },
  ],
})
