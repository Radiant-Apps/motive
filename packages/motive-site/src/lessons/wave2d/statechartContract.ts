import { closureLab, treeLab } from "../../demos/contract/labs.js"
import { defineLesson } from "../authoring.js"
import { auditBoundary, dependencyAudit } from "./contractSources.js"

export const statechartContract = defineLesson({
  id: "recursive-systems/statechart-contract",
  title: "Statechart.contract",
  pageLayout: "hub",
  examplePrefix: "statechart-contract",
  deck: "Declare a forward boundary with `Statechart.contract` so a state machine can spawn itself (or let a parent assemble against it) before its root state class exists, then close and verify that contract once with `Self.make`.",
  summary:
    "Declare a forward handle for a recursive DependencyAudit state machine, inspect what Statechart.contract unlocks before and after Self.make, trigger real single-closure diagnostics (ContractRootNameMustMatch, ContractOutputMustMatchClosure, ContractMayCloseOnce), and step a four-level descent and MemberDone return tree with Self.depth and Query.ancestry.",
  keywords: ["closure", "ancestry", "lineage", "family", "DependencyAudit", "maximumDepth", "recursion"],
  symbols: [
    "Statechart.contract",
    "Self.as",
    "Self.batch",
    "Self.each",
    "Self.events",
    "Self.depth",
    "Self.make",
    "Query.ancestry",
    "SubAudits.MemberDone",
  ],
  diagnostics: [
    "ContractRootNameMustMatch",
    "ContractOutputMustMatchClosure",
    "ContractErrorMustMatchClosure",
    "ContractMayCloseOnce",
    "ContractMissingPublicEvent",
    "AcceptedEventMustBelongToChart",
    "InternalEventCannotBeAccepted",
    "ContractEmitsMustMatchClosure",
    "ContractResourcesMustMatchClosure",
    "ContractSlotsMustMatchClosure",
    "RecursiveDepthMustBeNatural",
    "RecursiveDepthExceeded",
  ],
  beats: [],
  exercises: [],
  opening: [
    "With `Statechart.make(Root, ...)`, Motive derives a state machine's output, error, emissions, and open resource requirements directly from `Root` and its state tree (while `accepts` declares its public events). That works cleanly until you hit a circular authoring problem.",
    'Suppose you are building a `DependencyAudit` state machine that walks a package\'s transitive dependency tree, spawning another `DependencyAudit` for each nested dependency. Inside `Auditing`, your transition rules need to mount `Self.each("SubAudits")` (or `Self.as(...)` / `Self.batch(...)`), read `Self.depth`, and listen for `SubAudits.MemberDone`. Those rules belong to a state class under `DependencyAudit`, which does not exist yet when you write the rules. If TypeScript tries to infer `DependencyAudit` from its rules while the rules try to infer the child boundary from `DependencyAudit`, both type inference and runtime evaluation lock up in a cycle.',
    "The same problem shows up even without self-recursion: a `ReleaseGate` parent in one module may want to assemble against `DependencyAudit` (spawning it, sending `events`, subscribing to `emits`, binding `slots`) before the `DependencyAudit` implementation exists or without importing its state classes. `Statechart.contract` breaks both cycles by letting you fix the public boundary up front, write rules against the returned handle, and verify the real root class against that boundary later with `Self.make(Root)`.",
  ],
  proseSections: [
    {
      id: "contract-boundary",
      heading: "What Statechart.contract fixes up front",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Statechart.contract` declares everything a spawning parent (including the state machine itself) needs to know before the root class is defined. Three fields are required: `name`, `output`, and `error`. Everything else is optional and defaults to empty (or non-recursive when `recursive` is omitted).",
        },
        {
          _tag: "Table",
          headers: ["Option", "Required", "What it fixes on the forward handle"],
          rows: [
            [
              "`name`",
              "Yes",
              "Durable state machine identity (up to 139 UTF-8 bytes, no NUL or leading BOM). Must match the root state's tag at closure.",
            ],
            [
              "`output`",
              "Yes",
              "Result schema delivered on `Done` / `MemberDone`. Use `Schema.Never` only when the root has no `Done` outcome: not a `State.Done` root itself, no declared direct `State.Done` child, and not a completable `Parallel` (an unreachable `State.Done` still contributes its schema, and a `Parallel` whose regions all settle with errors still completes with regional `Exit`s).",
            ],
            [
              "`error`",
              "Yes",
              "Boundary error schema delivered on `Error` / `MemberError`. Covers both root `State.Error` and directly `.escalate()`d modeled errors. Use `Schema.Never` if no modeled failure can cross the boundary.",
            ],
            [
              "`input`",
              "No",
              "Birth input schema validated at every `spawn(...)` call site. Carried into `Self.make(Root, { init })` automatically.",
            ],
            [
              "`accepts`",
              "No",
              "Public incoming event vocabulary (nested lists, namespaces, unions, or `Schema.Never`). Builds `Self.events` for `.send(...)` and carries into `Self.make` automatically.",
            ],
            [
              "`emits`",
              "No",
              "Outward event vocabulary the state machine publishes. Builds `Self.emits` so parents can subscribe with `on(site.emits.X)`.",
            ],
            [
              "`resources`",
              "No",
              "Unnamed open `Resource` markers (`R.Input`, `R.Output`) that propagate upward to a dominating provider.",
            ],
            [
              "`slots`",
              "No",
              "Named `Resource` slots (`[{ slot, resources }]`) exposed as properties on the handle for `.using(...)` and `.bind(...)`. Slot names must be unique and cannot collide with built-in handle members (`events`, `emits`, `depth`, `make`, `as`, `each`, `batch`, `Defect`, or `Done`/`Error` when those channels exist).",
            ],
            [
              "`recursive`",
              "No",
              "`{ maximumDepth }` (non-negative safe integer, otherwise `RecursiveDepthMustBeNatural`). Opts the handle into recursive group depth tracking (`Self.depth`) and enforces the hard runtime depth fence.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Because `Statechart.contract` only knows the external interface, the open handle gives you **authoring capabilities** and deliberately withholds **runtime capabilities**:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Available before `Self.make(Root)`:",
              detail:
                "`Self` itself (as the default single child site), `Self.as(name)`, `Self.batch(name)`, `Self.each(name)`, `Self.events`, `Self.emits`, `Self.depth`, any declared slot properties, outcome channels (`Done`, `Error`, `Defect`, or family channels on `.each` / `.batch`), and `Self.make`.",
            },
            {
              lead: "Available only after `Self.make(Root)`:",
              detail:
                "`client`, `register`, `toLayer`, `at`, `when`, `select`, `paths`, `initialize`, `restore`, `resource`, and `resourceRequirements`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'That split is intentional. Before closure, there is no state topology, no initial path, and no transition table to execute, register, or select against. You can wire every parent rule and derive child sites like `const SubAudits = Self.each("SubAudits")` early, but nobody can accidentally boot or register an unclosed contract.',
        },
        {
          _tag: "Paragraph",
          text: "Notice also where `init` goes: `input` and `accepts` are declared once on `Statechart.contract(...)`, so you do not pass them again to `Self.make`. Instead, `Self.make(DependencyAudit, { init })` accepts only `init`, because `init` constructs concrete state class instances (`new DependencyAudit(input)`) that did not exist when you wrote the contract.",
        },
        {
          _tag: "Code",
          filename: "audit-boundary.ts",
          language: "ts",
          expand: true,
          code: auditBoundary,
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Mutually recursive peers",
          text: "If two or more state machines spawn each other (`Planner` and `Executor`), do not create two separate standalone contracts. Use the group overload `Statechart.contract({ recursive, members }, build)` so they share one depth budget. See [Mutually Recursive Groups](/docs/recursive-systems/mutually-recursive-groups).",
        },
      ],
    },
    {
      id: "single-closure-verification",
      heading: "Single-closure verification at Self.make(Root)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When you finally pass your root class to `Self.make(DependencyAudit, { init })`, Motive assembles the state machine using the contract's `input` and `accepts`, runs all normal topology checks, and then verifies that the real implementation matches every promise made on the handle. TypeScript catches mismatches at the `Self.make(...)` call site. Motive also checks the actual schemas and resource identities at runtime assembly, which matters for dynamic factories and untyped boundaries.",
        },
        {
          _tag: "Paragraph",
          text: "Here is what `Self.make` checks. Assembly can also reject an unknown or private event in `accepts` before the contract checks run.",
        },
        {
          _tag: "Table",
          headers: ["Check", "Diagnostic", "What is verified"],
          rows: [
            [
              "Already closed",
              "`ContractMayCloseOnce`",
              "Checked first. Once a handle has closed cleanly, any second `Self.make(...)` call fails immediately without assembling.",
            ],
            [
              "Root tag",
              "`ContractRootNameMustMatch`",
              "The assembled state machine's name (`chart.name`, taken from the root state's tag) must equal `spec.name`.",
            ],
            [
              "Output schema",
              "`ContractOutputMustMatchClosure`",
              "`spec.output` must match `chart.output` by AST identity or canonical portable schema representation (`Schema.toRepresentation`). Refinements count: promising `Schema.Int` and closing with `Schema.Finite` fails.",
            ],
            [
              "Boundary error schema",
              "`ContractErrorMustMatchClosure`",
              "`spec.error` must match `chart.boundaryError`, which covers both root `State.Error` states and modeled Activity or child errors forwarded with `.escalate()`.",
            ],
            [
              "Open resources and slots",
              "`ContractResourcesMustMatchClosure` / `ContractSlotsMustMatchClosure`",
              "Every open unnamed requirement and named slot must match by exact `Resource` object identity (not just tag string), direction (`Input` vs. `Output`), and slot name.",
            ],
            [
              "Accepted events",
              "`AcceptedEventMustBelongToChart`, `InternalEventCannotBeAccepted`, `ContractMissingPublicEvent`",
              "Every event in `accepts` must belong to the state machine's listened alphabet and cannot be private/internal. Conversely, every listener explicitly marked public with `event(...)` from `@radiantops/motive/experimental` on the implementation must appear in `accepts`. Private listeners can stay private without appearing in `accepts`.",
            ],
            [
              "Emitted events",
              "`ContractEmitsMustMatchClosure`",
              "The contract's `emits` list must match the state machine's published emissions in count, addressed name, and exact event schema object identity.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "One subtle detail in how closure state is stored makes testing and recovery clean: Motive only marks the handle as closed **after every check passes**.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Failed close leaves the handle open.",
              detail:
                "If `Self.make(WrongRoot)` throws `ContractRootNameMustMatch` or `ContractOutputMustMatchClosure`, the handle stays unsealed. You can fix the root class (or pass the real one in a test) and call `Self.make(DependencyAudit, { init })` on that same handle, and it will close cleanly.",
            },
            {
              lead: "Succeeded close seals the handle permanently.",
              detail:
                "The moment one `Self.make(...)` succeeds, the handle seals permanently. Any later `Self.make(...)` call on that handle hits `ContractMayCloseOnce` immediately, preventing the same contract handle from being closed against a second state machine definition at assembly time (at runtime, the engine still resolves spawned children by their registered chart name).",
            },
          ],
        },
        closureLab,
      ],
    },
    {
      id: "recursive-descent-and-return",
      heading: "From one finite definition to a live recursive tree",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive never unrolls a recursive state machine at compile or assembly time. Our `DependencyAudit` definition stays completely finite (just three states: `Queued`, `Auditing`, and `Complete`), yet at runtime each `spawn` instantiates a distinct child state machine with its own deterministic child ID, active state, local `packageName` field, and group-local depth counter.",
        },
        {
          _tag: "Paragraph",
          text: 'Consider walking a four-package transitive dependency chain: `"api-gateway"` (depth 0) → `"auth-sdk"` (depth 1) → `"jose-verify"` (depth 2) → `"asn1-parse"` (depth 3), where `"asn1-parse"` also depends on `"bytes-core"` beyond our depth budget of `3`.',
        },
        {
          _tag: "Paragraph",
          text: "Three small rules make the whole tree work cleanly:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Separate root startup from spawned child startup.",
              detail:
                "At depth `0`, `Queued` waits for an explicit `StartAudit` command (`on(StartAudit, Auditing)`). Spawned children start at `depth > 0`, so an eventless edge `always(Auditing).when(Query.map(Self.depth, (d) => d > 0))` moves them straight into `Auditing` on birth without needing an extra send from the parent.",
            },
            {
              lead: "Stop at an authored base case using `Self.depth`.",
              detail:
                'Inside `Auditing`, the `SubAudits` family producer reads `yield* Self.depth` and only returns the next dependency entry while `depth < MAX_DEPTH`. At depth `3` (`"asn1-parse"`), even though `"bytes-core"` sits in the dependency map, `nextDependencies` returns `{}` (an empty roster) and `always(Complete, ...).when(depth === 3)` settles the leaf immediately with `{ leafPackage: "asn1-parse", lineage: yield* Query.ancestry }`.',
            },
            {
              lead: "Bubble the typed result back up with `SubAudits.MemberDone`.",
              detail:
                'When depth `3` reaches `Complete` (`State.Done`), Motive delivers its `AuditReport` payload to depth `2` on `SubAudits.MemberDone` (`event.key` is `"asn1-parse"`, `event.value` is `{ leafPackage, lineage }`). Depth `2` transitions to `Complete` forwarding `event.value`, which delivers `SubAudits.MemberDone` to depth `1`, and finally to depth `0`. All four instances settle cleanly with the same four-entry `Query.ancestry` lineage (`[depth 0, depth 1, depth 2, depth 3]`).',
            },
          ],
        },
        {
          _tag: "Subheading",
          text: "What happens if you run past `maximumDepth`?",
        },
        {
          _tag: "Paragraph",
          text: 'Treat `recursive: { maximumDepth: 3 }` as a hard safety fence, not normal control flow. If you remove both the `depth < 3` base-case check in `nextDependencies` and the early `always(Complete)` leaf edge (so depth `3` stays in `Auditing` instead of completing before queued defect delivery), `"asn1-parse"` asks Motive to spawn `"bytes-core"` at depth `4 > 3`.',
        },
        {
          _tag: "Paragraph",
          text: "Motive refuses that spawn **inside the parent's own step** before creating a child instance or scheduling a child birth:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                'No depth-4 instance is created (`client.childOption(SubAudits, "bytes-core")` returns `Option.none()`).',
            },
            {
              detail:
                'The member row settles immediately with `status: "Settled"`, `exit: Exit.die(defect)`, and a frozen refusal payload `{ _tag: "RecursiveDepthExceeded", chart: "DependencyAudit", maximumDepth: 3, depth: 4 }`.',
            },
            {
              detail:
                "Motive delivers that refusal on `Defect` (for single `Self` / `Self.as`) or `MemberDefect` (for `Self.each` / `Self.batch`). On a `.batch` family, a recursive depth refusal also suppresses aggregate `Done` for that pass.",
            },
            {
              detail:
                "If the parent handles `MemberDefect` (as the unguarded lab below does so you can inspect the refused member row), it stays alive and can read `event.defect`. If the parent omits that listener, the defect escalates (in the Simulator the parent ends `Escalated`; on the Memory engine an unhandled child defect propagates upward and parks an unhandled root).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "For the full breakdown of `Query.ancestryDepth` vs. `Self.depth`, `Query.option(Self.depth)` outside a recursive group, and narrowing `event.defect` with `Schema.is`, see [Depth & Recursion Queries](/docs/recursive-systems/depth-and-recursion-queries). For threading shared `Resource` providers and slots down recursive edges, see [Recursive Resource Propagation](/docs/recursive-systems/recursive-resource-propagation).",
        },
        {
          _tag: "Code",
          filename: "dependency-audit.ts",
          language: "ts",
          expand: true,
          code: dependencyAudit,
        },
        treeLab,
      ],
    },
  ],
})
