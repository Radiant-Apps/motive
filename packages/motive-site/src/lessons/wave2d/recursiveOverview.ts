import { recursiveOverviewExplorable } from "../../demos/recursiveOverview/RecursiveOverviewExplorable.js"
import { defineLesson } from "../authoring.js"

const taskNode = `import { Query, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const TaskInput = Schema.Struct({
  label: Schema.NonEmptyString,
  remaining: Schema.Int,
})

export const TaskSummary = Schema.Struct({
  trail: Schema.Array(Schema.String),
  capped: Schema.Boolean,
})

const DepthExceeded = Schema.TaggedStruct("RecursiveDepthExceeded", {
  chart: Schema.String,
  maximumDepth: Schema.Int,
  depth: Schema.Int,
})

const MAX_DEPTH = 2

export const Self = Statechart.contract({
  name: "TaskNode",
  input: TaskInput,
  output: TaskSummary,
  error: Schema.Never,
  recursive: { maximumDepth: MAX_DEPTH },
})

const Subtask = Self.as("Subtask")
const rules = Rules.of<typeof TaskNode>()

export class TaskNode extends State.Compound<TaskNode>()("TaskNode", TaskInput) {
  static states = States.make(() => [Evaluating, Delegating, Finished])
}

class Evaluating extends State.Atomic<Evaluating>()("Evaluating") {
  static rules = rules(this, ({ always }) => [
    always(Delegating).when(
      Query.gen(function* () {
        const task = yield* TaskNode
        const depth = yield* Self.depth
        return task.remaining > 0 && depth < MAX_DEPTH
      }),
    ),
    always(
      Finished,
      Query.gen(function* () {
        const task = yield* TaskNode
        const depth = yield* Self.depth
        return { trail: [\`\${task.label}@\${depth}\`], capped: false }
      }),
    ),
  ])
}

class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(
      Subtask,
      Query.gen(function* () {
        const task = yield* TaskNode
        return { label: \`\${task.label}/sub\`, remaining: task.remaining - 1 }
      }),
    ),
    on(Subtask.Done, Finished, ({ event }) =>
      Query.gen(function* () {
        const task = yield* TaskNode
        const depth = yield* Self.depth
        return {
          trail: [\`\${task.label}@\${depth}\`, ...event.value.trail],
          capped: event.value.capped,
        }
      }),
    ),
    on(Subtask.Defect, Finished, ({ event }) =>
      Query.gen(function* () {
        const task = yield* TaskNode
        const depth = yield* Self.depth
        const hit = Schema.is(DepthExceeded)(event.defect) ? event.defect : undefined
        return {
          trail: [
            \`\${task.label}@\${depth}\`,
            hit ? \`refused:\${hit.chart}@\${hit.depth}/\${hit.maximumDepth}\` : "refused:defect",
          ],
          capped: true,
        }
      }),
    ).when(({ event }) => Schema.is(DepthExceeded)(event.defect)),
  ])
}

class Finished extends State.Done<Finished>()("Finished", TaskSummary) {}

export const TaskChart = Self.make(TaskNode, {
  init: ({ input }) => [new TaskNode(input)],
})

export const runTree = Effect.gen(function* () {
  yield* TaskChart.register()
  const root = (yield* TaskChart.client)(Statechart.id("job-1"))
  yield* root.start({ label: "root", remaining: 2 })
  return yield* root.awaitTerminal
}).pipe(Effect.provide(StatechartEngine.layerMemory))`

export const recursiveOverview = defineLesson({
  id: "recursive-systems/overview",
  title: "Recursive Systems",
  pageLayout: "hub",
  examplePrefix: "recursive-systems",
  deck: "Decide when a recursive child state machine beats a Component or loop, see how one finite definition graph expands into a bounded runtime tree, and jump straight to the exact reference you need.",
  summary:
    "Lifecycle criteria comparing loops, Components, and recursive child state machines, a live expansion from one finite definition cycle into a depth 0 → 1 → 2 runtime tree with RecursiveDepthExceeded at the depth cap, and a linked map of all five recursive-systems pages.",
  keywords: [
    "recursive systems",
    "Statechart.contract",
    "maximumDepth",
    "RecursiveDepthExceeded",
    "Component vs child",
    "instance tree",
    "definition graph",
  ],
  symbols: [
    "Statechart.contract",
    "Self.as",
    "Self.depth",
    "Self.make",
    "Component.make",
    "Simulator.make",
    "StatechartEngine.layerMemory",
  ],
  diagnostics: [
    "RecursiveDepthExceeded",
    "ContractOutputMustMatchClosure",
    "ContractMayCloseOnce",
    "ChildResourceSlotMustBeBound",
    "ResourceRequirementsNotClosed",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "choose-the-boundary",
      heading: "Loop, Component, or recursive child machine?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Before declaring a recursive `Statechart.contract`, check whether your problem actually needs nested runtime instances. In-state loops and flat worker families handle fixed-depth repetition inside one boundary, while `Component.make` with `.as()` expands statically into the host's compiled state table so sibling subtrees commit atomically in a single macrostep (see [Component Definitions and Placements](/docs/components/component-definitions-and-placements)).",
        },
        {
          _tag: "Paragraph",
          text: "Reach for a recursive child state machine (`Statechart.contract` with `recursive: { maximumDepth }`) when nesting depth comes from runtime data or alternating `Planner` and `Executor` cycles, or when each level needs its own durable instance ID, mailbox, checkpoint, independent retry policy, and subtree cancellation when a parent exits.",
        },
        {
          _tag: "Table",
          headers: [
            "Dimension",
            "In-state loop / flat family",
            "`Component` placement (`.as()`)",
            "Recursive child (`Statechart.contract`)",
          ],
          rows: [
            [
              "Nesting depth",
              "Fixed at 0 or 1 level",
              "Fixed and statically known at assembly",
              "Decided at runtime up to `maximumDepth`",
            ],
            [
              "Commit and mailbox boundary",
              "One host macrostep (flat family workers have their own)",
              "Always the host's single macrostep and mailbox",
              "Separate instance, mailbox, and commit per spawned node",
            ],
            [
              "Instance identity and recovery",
              "One host instance ID (plus flat worker IDs)",
              "Shares the host's instance ID and checkpoint",
              "Deterministic child ID per node derived from `(ref, attempt)`",
            ],
            [
              "Failure and cancellation scope",
              "Local exit or flat member cancellation",
              "Exits and rolls back with the host transition",
              "Exiting any parent cancels its descendant subtree. Defects route to the parent's `Defect`",
            ],
            [
              "Resource ownership",
              "Local provider or one-hop delegation",
              "Uses the host's providers directly",
              "Propagates unnamed requirements or forwarded `.bind()` slots down every recursive edge",
            ],
          ],
        },
      ],
    },
    {
      id: "definition-to-tree",
      heading: "How one finite definition graph expands into a bounded runtime tree",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Motive never unrolls a recursive state machine at compile or assembly time. Calling `Statechart.contract` fixes the public boundary (name, input, output, error, accepted events, emissions, resources, and slots) and `recursive: { maximumDepth }` before the root class exists. Your compiled graph stays finite. You can have one `TaskNode` class referencing its own child site (`Subtask = Self.as("Subtask")`), or a closed group of peers referencing each other\'s handles. TypeScript checks every `spawn`, `Done`, and `Error` rule against those fixed schemas without chasing an infinite type cycle.',
        },
        {
          _tag: "Paragraph",
          text: "At runtime, each `spawn` expands that single finite definition into a distinct child instance with its own deterministic ID, its own active state, its own local fields, and its own group-local `Self.depth` counter (`0` at the root of the recursive group, `1` at its child, `2` at its grandchild). When a parent leaves its spawning state, Motive cancels every active descendant beneath it.",
        },
        { _tag: "Paragraph", text: "Two complementary mechanisms bound the depth of each branch." },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Authored base case.",
              detail:
                "Guard the `spawn` branch on `Self.depth < MAX_DEPTH` (or domain termination data such as `remaining > 0`). Leaves settle directly into `State.Done` and return typed values back up the parent chain with zero defects.",
            },
            {
              lead: "Hard runtime fence (`maximumDepth`).",
              detail:
                'If any branch still attempts to spawn at `maximumDepth + 1`, Motive refuses the spawn inside the parent\'s own step before scheduling a child birth or creating a child instance. `childOption` stays `None`, and the parent receives `{ _tag: "RecursiveDepthExceeded", chart, maximumDepth, depth }` on `Defect` (or `MemberDefect` on `.batch` / `.each`, where `.batch` also suppresses aggregate `Done`).',
            },
          ],
        },
        { _tag: "Code", language: "ts", filename: "task-node.ts", expand: false, code: taskNode },
        {
          _tag: "Paragraph",
          text: "Depth is only one axis of a recursive tree. `maximumDepth` bounds chain length, while each parent independently controls sibling fan-out (`.batch` / `.each`), shared `Resource` capacity limits concurrent permits across the whole tree, and `.attenuate()` narrows authority on each downward edge. Those orthogonal limits compose on the same finite definition without altering the depth cap.",
        },
      ],
    },
    {
      id: "live-expansion",
      heading: "Watch one finite cycle expand and hit maximumDepth",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Compare the static 3-state definition graph with the live runtime instance tree. In the default base-case run (`remaining: 2`, guarded at `Self.depth < 2`), the single `TaskNode` definition expands cleanly across depths 0\u00a0→\u00a01\u00a0→\u00a02 and unwinds a three-node `TaskSummary` back to the root. Switch to an unguarded depth-3 request (`remaining: 3`) to trigger `RecursiveDepthExceeded` at depth `3` before any depth-3 child instance is created. The simulator shows the escalation reaching the root. In the memory engine an unhandled child defect parks the root at its last commit.",
        },
        recursiveOverviewExplorable,
      ],
    },
    {
      id: "where-to-go-next",
      heading: "Where to go next",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each topic below covers one specific layer of recursive state machines without repeating the others. Open the row that matches the boundary you are designing right now.",
        },
        {
          _tag: "Table",
          headers: ["Page", "Open this when you need to...", "Key APIs and diagnostics"],
          rows: [
            [
              "[Statechart.contract](/docs/recursive-systems/statechart-contract)",
              "Declare a forward handle before the root class exists, verify single-closure rules, and bubble typed leaf results back up a self-recursive chain.",
              "`Statechart.contract`, `Self.each`, `Self.make`, `ContractRootNameMustMatch`, `ContractOutputMustMatchClosure`, `ContractMayCloseOnce`",
            ],
            [
              "[Depth & Recursion Queries](/docs/recursive-systems/depth-and-recursion-queries)",
              "Separate total `Query.ancestryDepth` from group-local `Self.depth`, safely read `Query.option(Self.depth)` outside a recursive group, and inspect `RecursiveDepthExceeded` refusals and `.batch` aggregate suppression.",
              "`Query.ancestryDepth`, `Self.depth`, `Query.option`, `ContractDepthRequiresRecursiveGroup`, `RecursiveDepthExceeded`",
            ],
            [
              "[Child Lifecycle & Restart](/docs/recursive-systems/child-lifecycle-and-restart)",
              "Trace deterministic child IDs derived from `(ref, attempt)`, validate and restore parent/child wire checkpoints, and compare runner recovery, modeled retry, and remove/re-add replacement.",
              "`Identity.child`, `Snapshot.validate`, `ChildRetry`, `childThrough`, `CheckpointIncompatible`",
            ],
            [
              "[Mutually Recursive Groups](/docs/recursive-systems/mutually-recursive-groups)",
              "Close alternating peer state machines (`Planner` and `Executor`) inside one shared `maximumDepth` group, account for non-member wrapper detours, and export `.d.ts`-safe module boundaries.",
              "`Statechart.contract({ recursive, members }, build)`, `Statechart.named`, `ContractGroupMustCloseEveryMember`, `ContractGroupMustCloseOwnMember`, `NamedRecursiveChartRequiresGroupRebinding`",
            ],
            [
              "[Recursive Resource Propagation](/docs/recursive-systems/recursive-resource-propagation)",
              "Declare `Input` and `Output` `Resource` requirements on `Statechart.contract`, forward and narrow named slots across every recursive edge with `.bind()` and `.attenuate()`, and separate compile-time slot errors from runtime root boot errors.",
              "`Pool.Input`, `Report.Output`, `.using()`, `.bind()`, `.attenuate()`, `ChildResourceSlotMustBeBound`, `ResourceRequirementsNotClosed`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "If your nesting depth is fixed at compile time and sibling subtrees need to commit inside one host macrostep, start with [Component Definitions and Placements](/docs/components/component-definitions-and-placements) instead. If you only need a non-recursive parent spawning a worker child, see [Child charts and spawn](/docs/child-charts/child-charts-and-spawn).",
        },
      ],
    },
  ],
})
