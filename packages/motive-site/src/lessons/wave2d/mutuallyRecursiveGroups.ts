import { mutuallyRecursiveExplorables as labs } from "../../demos/MutuallyRecursiveExplorables.js"
import { defineLesson } from "../authoring.js"
import { plannerExecutor, taskGroupExports } from "./mutualSources.js"

export const mutuallyRecursiveGroups = defineLesson({
  id: "recursive-systems/mutually-recursive-groups",
  title: "Mutually Recursive Groups",
  pageLayout: "hub",
  examplePrefix: "mutually-recursive-groups",
  deck: "Declare cyclic child trees with one `Statechart.contract` group so TypeScript checks every input and output without circular inference. Return structured results up the stack and stop cleanly at `maximumDepth`.",
  summary:
    "Build a mutually recursive Planner and Executor group that returns a structured WorkReport up the tree, guards base cases with planner.depth and executor.depth, handles RecursiveDepthExceeded on Defect, verifies wrapper detours and closure checks, and exports declaration-safe module boundaries.",
  keywords: [
    "Planner",
    "Executor",
    "mutual recursion",
    "Statechart.contract",
    "maximumDepth",
    "RecursiveDepthExceeded",
    "declaration emit",
    "wrapper",
  ],
  symbols: [
    "Statechart.contract",
    "Statechart.named",
    "StatechartEngine.layerMemory",
    "Query.ancestryDepth",
    "Query.option",
    "Schema.is",
  ],
  diagnostics: [
    "RecursiveGroupNeedsMembers",
    "RecursiveDepthMustBeNatural",
    "ContractGroupMustCloseEveryMember",
    "ContractGroupMustCloseOwnMember",
    "ContractOutputMustMatchClosure",
    "ContractErrorMustMatchClosure",
    "ContractDepthRequiresRecursiveGroup",
    "RecursiveDepthExceeded",
    "NamedRecursiveChartRequiresGroupRebinding",
    "ChartNotRegistered",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "declare-the-cycle",
      heading: "Declare both boundaries in one contract group",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When `Planner` spawns `Executor` and `Executor` can spawn another `Planner` for a sub-task, trying to infer one state machine directly from the other creates a circular type dependency. Pass both boundaries up front to the group overload of `Statechart.contract({ recursive, members }, build)`.",
        },
        {
          _tag: "Paragraph",
          text: "The `members` record pins each member's `input`, `output`, `error` (and any `accepts`, `emits`, `resources`, or `slots`) before either class body exists. TypeScript checks every `spawn`, `on(executor.Done)`, `on(planner.Done)`, `on(planner.Defect)`, and `.make(...)` closure against those fixed schemas instead of chasing an infinite inference cycle. Defining both state machines inside the builder callback also gives each class direct access to the typed `planner` and `executor` handles without a mutable variable at module scope.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Do not split a cycle across two standalone contracts",
          text: 'Calling `Statechart.contract({ name: "Planner", recursive: { maximumDepth: 3 }, ... })` and `Statechart.contract({ name: "Executor", recursive: { maximumDepth: 3 }, ... })` separately creates two distinct `recursive` group identities. At runtime, Motive checks reference equality on the group descriptor. Consecutive hops across separate contracts reset depth to `0` instead of incrementing, and reading a peer\'s `.depth` throws `ContractDepthRequiresRecursiveGroup`. Use the single group overload whenever two or more state machines share a depth budget.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "planner-executor.ts",
          expand: true,
          code: plannerExecutor,
        },
        {
          _tag: "Paragraph",
          text: "Notice two things in the `member` boundary. First, `output: WorkReport` makes `executor.Done` and `planner.Done` required listeners with fully typed `event.value: typeof WorkReport.Type`, and `planner.make` / `executor.make` reject a root whose success schema drifts from `WorkReport` (`ContractOutputMustMatchClosure`). Second, because `error: Schema.Never`, neither peer exposes an `.Error` channel. If you add a modeled error schema to `member`, TypeScript immediately requires both parents to handle or `.escalate()` the peer's `.Error` channel before closure compiles.",
        },
      ],
    },
    {
      id: "return-results-and-depth",
      heading: "Return results up the stack and handle maximumDepth",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every consecutive hop inside the group increments the same depth counter. It starts at `0` at the group entry point. `Planner` at depth `0` spawns `Executor` at `1`, which spawns `Planner` at `2`, which spawns `Executor` at `3`. Inside any member, `planner.depth` and `executor.depth` read that shared counter as a `Query.Of<number>`.",
        },
        {
          _tag: "Paragraph",
          text: "That gives you two complementary stopping mechanisms. Put a depth check in a guard (for example `depth < maximumDepth` in `Planning` or `Inspecting`) when you want a normal base case that completes without raising a defect. Keep `maximumDepth` as the hard runtime fence for any path that still attempts to spawn at `maximumDepth + 1`.",
        },
        {
          _tag: "Paragraph",
          text: 'When `Executor` at depth `3` enters `Subplanning` with `subtasksRemaining: 1` and attempts to spawn `Planner` at depth `4 > 3`, Motive refuses the spawn inside the parent\'s own step before creating any child instance. No child birth is scheduled and `childOption` stays `None`. Instead, the parent receives `planner.Defect` whose `event.defect` is `{ _tag: "RecursiveDepthExceeded", chart: "Planner", maximumDepth: 3, depth: 4 }` alongside the full `event.incident`.',
        },
        {
          _tag: "Paragraph",
          text: "Guarding `on(planner.Defect, ExecDone, ...)` with `Schema.is(DepthExceeded)(event.defect)` converts the depth cap into a concrete `WorkReport` that unwinds cleanly to the root, while still allowing unrelated defects to escalate unhandled. The simulator shows the escalation reaching the root. In the memory engine an unhandled child defect parks the root at its last commit. On a `.batch` or `.each` child family, the same refusal arrives on `MemberDefect` (and on `.batch`, a depth refusal suppresses aggregate `.Done`).",
        },
        labs.stack,
      ],
    },
    {
      id: "detours-and-closure",
      heading: "Wrapper detours, registration, and closure checks",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Group depth counts only consecutive edges inside the same recursive group. If `Planner` spawns a non-member `Wrapper` state machine and `Wrapper` spawns `Executor`, total `Query.ancestryDepth` climbs from `0` to `1` to `2`, while `Executor`'s group depth resets to `0`. Inside `Wrapper`, `Query.option(planner.depth)` returns `None`, and a strict `yield* planner.depth` fails with `ContractDepthRequiresRecursiveGroup`.",
        },
        {
          _tag: "Paragraph",
          text: "Register every member of the group with the engine before starting an instance (`group.Planner.register()` and `group.Executor.register()`, or `Layer.mergeAll(group.Planner.toLayer(), group.Executor.toLayer())`). Registering only `Planner` compiles. Here, `Planner` spawns immediately, so even `client.start(...)` fails with `ChartNotRegistered` for `Executor`.",
        },
        {
          _tag: "Table",
          headers: ["Check", "When it fires", "Cause"],
          rows: [
            [
              "`RecursiveDepthMustBeNatural`",
              "`Statechart.contract(...)`",
              "`maximumDepth` is negative, fractional, or not a safe integer.",
            ],
            [
              "`RecursiveGroupNeedsMembers`",
              "`Statechart.contract(...)`",
              "`members` is empty or no builder callback was passed.",
            ],
            [
              "`ContractGroupMustCloseEveryMember`",
              "Builder return check",
              "The builder returned a different number of keys than it declared.",
            ],
            [
              "`ContractGroupMustCloseOwnMember`",
              "Builder return check",
              "A key points to a swapped state machine, a spread copy or a result from another handle.",
            ],
            [
              "`ContractOutputMustMatchClosure`",
              "`planner.make(Planner, ...)`",
              "The root’s success schema differs from the contract’s `output`.",
            ],
            [
              "`ContractErrorMustMatchClosure`",
              "`planner.make(Planner, ...)`",
              "Root's boundary error (including `.escalate()`) does not match the contract's `error`.",
            ],
            [
              "`NamedRecursiveChartRequiresGroupRebinding`",
              "`Statechart.named(chart, name)`",
              "Attempted to rename one member of a recursive group in isolation.",
            ],
          ],
        },
        labs.boundaries,
      ],
    },
    {
      id: "module-exports",
      heading: "Export a recursive group cleanly with declaration emit",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Inside an application package, keeping `class Planner` and `class Executor` inside the `Statechart.contract` builder callback works out of the box. If you publish a library package with TypeScript `declaration: true` (`.d.ts` emit), exporting the inferred group directly can fail. Try `export const group = makeTaskGroup(3, "catch")` in this example. TypeScript reports `TS4023` because it cannot name every type in the local state class constructors.',
        },
        {
          _tag: "Paragraph",
          text: "Keep `group` module-private and export the typed boundary consumers actually use. The first file exports the input and output schemas, `registerTasks` and `startPlan`. In a second file, turn those into a registration `Layer` and a typed entry function. If external parent state machines need to spawn `Planner`, give them a forward contract.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "task-group-exports.ts",
          expand: true,
          code: taskGroupExports,
        },
        {
          _tag: "Paragraph",
          text: "Because `group.Planner.register()` returns `Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>` and `runPlan` succeeds with `WorkReport`, neither export mentions the private `Planner` or `Executor` class constructors. Provide `TaskGroupLayer` to `runPlan` and supply the same engine to both. Only hoist and export the state classes at module scope if external packages genuinely need `group.Planner.at(Delegating)` perspectives against internal states.",
        },
        {
          _tag: "Paragraph",
          text: "Finally, `Statechart.named` refuses to rename a single member of an assembled recursive group (`NamedRecursiveChartRequiresGroupRebinding`), because both peers and the shared depth group depend on the full member set. If you need two differently named recursive groups in one engine, wrap the `Statechart.contract({ recursive, members }, ...)` call in a small factory parameterized by the member names. Match each root tag to its member name.",
        },
        {
          _tag: "Paragraph",
          text: "For a state machine that spawns itself, see [Statechart.contract](/docs/recursive-systems/statechart-contract) and [Depth & Recursion Queries](/docs/recursive-systems/depth-and-recursion-queries). To thread shared `Resource` providers and named slots down recursive edges, see [Recursive Resource Propagation](/docs/recursive-systems/recursive-resource-propagation).",
        },
      ],
    },
  ],
})
