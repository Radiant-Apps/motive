import { depthRecursionExplorable } from "../../demos/DepthRecursionExplorable.js"
import { defineLesson } from "../authoring.js"

export const depthAndRecursionQueries = defineLesson({
  id: "recursive-systems/depth-and-recursion-queries",
  title: "Depth & Recursion Queries",
  pageLayout: "reference",
  examplePrefix: "depth-and-recursion-queries",
  beats: [],
  exercises: [],
  deck: "Compare total ancestry depth (Query.ancestryDepth) against consecutive recursive group depth (contract.depth), guard your base case cleanly, and handle RecursiveDepthExceeded across single, .batch, and .each spawns.",
  summary:
    "Read Query.ancestry, Query.instanceId, Query.rootInstanceId, Query.ancestryDepth, and contract.depth (strict vs. Query.option), guard recursive base cases, inspect RecursiveDepthExceeded delivery across single, .batch, and .each spawns, and narrow event.defect safely.",
  keywords: [
    "ancestry",
    "ancestryDepth",
    "instanceId",
    "rootInstanceId",
    "depth",
    "recursion",
    "wrapper",
    "refusal",
    "MemberDefect",
  ],
  symbols: [
    "Query.ancestry",
    "Query.instanceId",
    "Query.rootInstanceId",
    "Query.ancestryDepth",
    "Query.option",
    "Statechart.contract",
    "Schema.Defect",
  ],
  diagnostics: ["ContractDepthRequiresRecursiveGroup", "RecursiveDepthExceeded"],
  opening: [],
  proseSections: [
    {
      id: "ancestry-vs-group-depth",
      heading: "Ancestry depth vs. recursive group depth",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive exposes five built-in reads for recursive trees, and keeping the first four separate from the fifth saves a lot of bugs when a recursive machine runs under an outer orchestrator. Four live on `Query`: `Query.ancestry` returns `readonly { readonly chartName: string; readonly instanceId: string }[]` ordered root first through self, `Query.instanceId` returns the current instance ID, `Query.rootInstanceId` returns the root ancestor's ID (or self at the root), and `Query.ancestryDepth` returns `ancestors.length` (`0` at the root, `+1` for every spawn hop regardless of chart name).",
        },
        {
          _tag: "Paragraph",
          text: "The fifth lives on the contract handle itself as `contract.depth` (for example `Self.depth`, `Planner.depth`, or `Executor.depth`). It is a `Query.Of<number>` that counts consecutive ancestors belonging to that exact recursive group, starting at `0` when execution first enters the group. If an unrelated `Wrapper` machine at the root spawns `WorkNode`, `Wrapper` sees `Query.ancestryDepth` as `0`, and `WorkNode` sees `Query.ancestryDepth` as `1` while its `Self.depth` starts at `0`.",
        },
        {
          _tag: "Paragraph",
          text: "The same consecutive rule governs mutually recursive groups created with `Statechart.contract({ recursive, members }, build)`. Because `Planner` and `Executor` share one recursive group handle, `Planner` (`0`) spawning `Executor` (`1`) spawning `Planner` (`2`) increments `contract.depth` on every hop even though the chart names alternate. If `Planner` spawns an unrelated `Wrapper` that then spawns `Executor`, the consecutive streak breaks: `Executor` sees `Query.ancestryDepth` equal to `2`, while its group depth resets to `0`.",
        },
        {
          _tag: "Paragraph",
          text: 'Reading strict `Self.depth` outside `Self`\'s recursive group (for instance on `Wrapper`, in a non-recursive machine, or from a different recursive group) throws a `Violation` tagged `ContractDepthRequiresRecursiveGroup`. When a shared query or selection can run both inside and outside the group, wrap it in `Query.option(Self.depth)` (`Query.Of<Option.Option<number>>`). `Query.option` catches only `Violation` errors with `_tag === "ContractDepthRequiresRecursiveGroup"`, turning them into `Option.none()` while preserving `Option.some(0)` at group entry and rethrowing any unrelated failure.',
        },
        {
          _tag: "Table",
          headers: [
            "Query",
            "Return type",
            "Root Wrapper",
            "WorkNode under Wrapper",
            "Planner → Executor → Planner (leaf)",
          ],
          rows: [
            [
              "Query.ancestry",
              "readonly { chartName, instanceId }[]",
              "[Wrapper]",
              "[Wrapper, WorkNode]",
              "[Planner, Executor, Planner]",
            ],
            ["Query.instanceId", "string", "Wrapper ID", "WorkNode ID", "Leaf Planner ID"],
            ["Query.rootInstanceId", "string", "Wrapper ID", "Wrapper ID", "Root Planner ID"],
            ["Query.ancestryDepth", "number", "0", "1", "2"],
            [
              "Self.depth (strict)",
              "number",
              "Throws ContractDepthRequiresRecursiveGroup",
              "0",
              "2 (via Planner.depth)",
            ],
            [
              "Query.option(Self.depth)",
              "Option.Option<number>",
              "Option.none()",
              "Option.some(0)",
              "Option.some(2) (via Planner.depth)",
            ],
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "wrapper-vs-group-depth.ts",
          code: `import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const Self = Statechart.contract({
  name: "WorkNode",
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: 3 },
})

export const optionalGroupDepth = Query.option(Self.depth)
export const ancestrySummary = Query.all({
  ancestry: Query.ancestry,
  instanceId: Query.instanceId,
  rootInstanceId: Query.rootInstanceId,
  ancestryDepth: Query.ancestryDepth,
  groupDepth: optionalGroupDepth,
})

class WorkNode extends State.Atomic<WorkNode>()("WorkNode") {}
export const workNode = Self.make(WorkNode)

const wrapperRules = Rules.of<typeof Wrapper>()
class Wrapper extends State.Atomic<Wrapper>()("Wrapper") {
  static rules = wrapperRules(this, ({ spawn }) => [spawn(workNode)])
}

export const wrapper = Statechart.make(Wrapper)`,
          caption:
            "On Wrapper, ancestrySummary evaluates ancestryDepth to 0 and groupDepth to Option.none(). On its spawned WorkNode child, ancestryDepth is 1 while groupDepth is Option.some(0) and strict Self.depth is 0.",
        },
      ],
    },
    {
      id: "base-case-guard",
      heading: "Writing a clean base-case guard",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Treat `recursive: { maximumDepth }` on `Statechart.contract` as a safety fence, not normal control flow. If a machine keeps requesting children past `maximumDepth`, Motive refuses the spawn through a defect channel rather than completing cleanly. Instead, read `Self.depth` in both your spawn decision and your terminal base-case rule so leaf instances stop spawning on their own.",
        },
        {
          _tag: "Paragraph",
          text: "Because `Self.depth` is an ordinary `Query.Of<number>`, it works identically inside `Query.gen`, `Query.map`, `Query.all`, `.when(...)` guards, and family spawn producers. For `.each` or `.batch` families, return an empty roster (`[]`) once `depth === targetDepth` and take an eventless `always(Complete, ...)` edge guarded on `depth === targetDepth`. For a single `spawn(Self)` occurrence (which always spawns when its owning state enters), put the depth guard on the transition into the spawning state so depth `N` transitions straight to `Complete` without entering the state that mounts `spawn(Self)`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "base-case-guard.ts",
          code: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const MAX_DEPTH = 3

export const Begin = Schema.TaggedStruct("Begin", {})
export const Ancestry = Schema.Array(
  Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }),
)

export const Self = Statechart.contract({
  name: "WorkNode",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
  recursive: { maximumDepth: MAX_DEPTH },
})

const Children = Self.each("Children")

const nextKeys = Query.gen(function* () {
  const depth = yield* Self.depth
  return depth < MAX_DEPTH ? [\`depth-\${depth + 1}\`] : []
})

const atLeaf = Query.map(Self.depth, (depth) => depth === MAX_DEPTH)
const isDescendant = Query.map(Self.depth, (depth) => depth > 0)

const rules = Rules.of<typeof WorkNode>()

export class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Delegating, Complete])
}

class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on, always }) => [
    on(Begin, Delegating),
    always(Delegating).when(isDescendant),
  ])
}

class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on, always }) => [
    spawn(Children, nextKeys),
    always(Complete, Query.ancestry).when(atLeaf),
    on(Children.MemberDone, Complete, ({ event }) => event.value),
  ])
}

class Complete extends State.Done<Complete>()("Complete", Ancestry) {}

export const workNode = Self.make(WorkNode)`,
          caption:
            "At depth 3, nextKeys returns [] and always(Complete, Query.ancestry) settles the leaf with zero refusals. Each parent receives Children.MemberDone and completes up to depth 0.",
        },
      ],
    },
    {
      id: "refusal-channels",
      heading: "How RecursiveDepthExceeded arrives across single, .batch, and .each spawns",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'When a parent enters a state or reconciles a family that requests a child beyond `maximumDepth`, Motive allocates the occurrence generation (`revision`, `microstep`, `ordinal`, `ref`) before checking the recursive depth limit. If `depth > group.maximumDepth`, Motive freezes the refusal payload `{ _tag: "RecursiveDepthExceeded", chart, maximumDepth, depth }`, settles that member row immediately with `status: "Settled"`, `refusal`, and `exit: Exit.die(defect)`, emits no `Start` intent (so no child instance is created), and enqueues a defect event in the same macrostep.',
        },
        {
          _tag: "Paragraph",
          text: "Two details trip people up the first time they handle a refusal. First, `MemberDefect` carries `key`, `incident`, and `defect`, but no `ref`. Read the retained member row for the allocated `ref` (via `yield* Children` inside a query, or `snapshot.children` on a `Frame`). Second, on a `.batch` family, any member refused for recursive depth suppresses aggregate `Children.Done` for that pass, even though every slot is now settled. On an `.each` family, `MemberAdded` still fires in that macrostep, while `Settled` does not fire because the refused slot never transitioned from running to settled.",
        },
        {
          _tag: "Table",
          headers: [
            "Spawn mode",
            "Delivered channel",
            "Event fields",
            "Where ref lives",
            "Child instance & client",
            "Family / aggregate side effects",
            "If unhandled",
          ],
          rows: [
            [
              'Single: spawn(Self) / Self.as("Next")',
              "`Site.Defect` (or ancestor `State.defect(scope)`)",
              "`{ incident, defect }` (no `key`, no `ref`)",
              'Retained member row in `snapshot.children` (`status: "Settled"`, `exit: Exit.die(...)`)',
              "None started; `client.childOption(Site)` returns `Option.none()`; `client.child(Site)` fails `ChildClientTargetMustExist`",
              "None (single occurrence)",
              "Parent ends `Escalated` with `Cause.die(defect)`; propagates up as the outer parent's `Defect` / `MemberDefect`, or parks an unhandled root on a post-boot step",
            ],
            [
              '.batch: spawn(Self.batch("Children"), producer)',
              "`Children.MemberDefect` (or ancestor `State.defect(scope)`)",
              "`{ key, incident, defect }` (no `ref`)",
              "Retained member row via `(yield* Children)[event.key].ref` (`exit: Option.some(Exit.die(...))`) or `snapshot.children`",
              "None started; `client.childOption(Children, key)` returns `Option.none()`; `client.children(Children)` omits the refused key",
              "Aggregate `Children.Done` is suppressed whenever any batch member has a recursive depth refusal",
              "Parent ends `Escalated` with `Cause.die(defect)`",
            ],
            [
              '.each: spawn(Self.each("Children"), producer)',
              "`Children.MemberDefect` (or ancestor `State.defect(scope)`)",
              "`{ key, incident, defect }` (no `ref`)",
              "Retained member row via `(yield* Children)[event.key].ref` (`exit: Option.some(Exit.die(...))`) or `snapshot.children`",
              "None started; `client.childOption(Children, key)` returns `Option.none()`; `client.children(Children)` omits the refused key",
              "`MemberAdded` still fires in the same macrostep; `Settled` does not fire (the slot started settled); no aggregate `Done` exists; keeping the key retains the settled row without re-arming; removing the key fires `MemberRemoved` (and `Empty` if the roster becomes empty)",
              "Parent ends `Escalated` with `Cause.die(defect)`",
            ],
          ],
        },
        {
          _tag: "Explorable",
          ...depthRecursionExplorable,
          outcome:
            "Compares Query.ancestryDepth against Self.depth and Query.option(Self.depth) from a direct WorkNode root or under an unrelated Wrapper parent, runs a guarded depth-3 base case to completion with zero refusals, and exercises unguarded .batch and .each depth-4 RecursiveDepthExceeded refusals showing the MemberDefect payload without ref, the allocated ref on the retained member row, zero Start intents, suppressed aggregate Done on .batch, and MemberAdded / MemberRemoved / Empty lifecycle behavior on .each.",
        },
        {
          _tag: "Callout",
          tone: "guarantee",
          title: "No child identity ever starts on a refused slot",
          text: "Because Motive rejects the spawn before emitting a `Start` intent, `Identity.child(row)` never corresponds to a running or terminal child instance. Calling `engine.snapshot(chartName, Identity.child(row))` fails with `InstanceNotStarted`, and `client.childOption` returns `Option.none()`.",
        },
      ],
    },
    {
      id: "narrowing-defect",
      heading: "Safely narrowing event.defect (unknown)",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'On both `Defect` and `MemberDefect`, `event.defect` is typed as `unknown` because Motive produces it by calling `Cause.squash(cause)` on the incident `Cause`. `RecursiveDepthExceeded` is a frozen plain object (`{ _tag: "RecursiveDepthExceeded", chart, maximumDepth, depth }`), not a class instance. Avoid type assertions (`as`) and narrow it with a `Schema.Struct` guard via `Schema.is`.',
        },
        {
          _tag: "Paragraph",
          text: "Keep storage codecs in mind if you persist defect information in a state field. Once narrowed with `Schema.is(RecursiveDepthExceeded)`, you can store the typed `RecursiveDepthExceeded` struct (or selected fields plus the `ref` read from `yield* Children`) directly in state. If you also need to store arbitrary fallback `event.defect` values, type that fallback field with `Schema.Defect()` rather than `Schema.Unknown`: ordinary runtime defects can be `Error` instances, which `Schema.Unknown` cannot JSON-encode across durable checkpoints. When you need the unsquashed `Cause.Cause<unknown>` (for example to distinguish mixed failures from dies or inspect incident provenance), read `event.incident.cause`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "narrow-recursive-defect.ts",
          code: `import { Query, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

export const RecursiveDepthExceeded = Schema.Struct({
  _tag: Schema.Literal("RecursiveDepthExceeded"),
  chart: Schema.String,
  maximumDepth: Schema.Int,
  depth: Schema.Int,
})
export type RecursiveDepthExceeded = typeof RecursiveDepthExceeded.Type

export const isRecursiveDepthExceeded = Schema.is(RecursiveDepthExceeded)

const DepthRefusalRecord = Schema.Struct({
  key: Schema.String,
  ref: Schema.NullOr(Schema.String),
  incidentId: Schema.String,
  reason: RecursiveDepthExceeded,
})

export const Self = Statechart.contract({
  name: "WorkNode",
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: 3 },
})

const Children = Self.batch("Children")
const alwaysNext = Query.map(Self.depth, (depth) => [\`depth-\${depth + 1}\`])

const rules = Rules.of<typeof WorkNode>()

export class WorkNode extends State.Atomic<WorkNode>()("WorkNode", {
  depthRefusal: Schema.optionalKey(DepthRefusalRecord),
  // Use Schema.Defect() for arbitrary fallback defects so Error values serialize durably.
  otherDefect: Schema.optionalKey(Schema.Defect()),
  aggregateDelivered: Schema.optionalKey(Schema.Boolean),
}) {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Children, alwaysNext),
    on(Children.MemberDefect).update(WorkNode, ({ event }) =>
      Query.gen(function* () {
        const members = yield* Children
        const ref = members[event.key]?.ref ?? null
        if (isRecursiveDepthExceeded(event.defect)) {
          return {
            depthRefusal: {
              key: event.key,
              ref,
              incidentId: event.incident.incidentId,
              reason: event.defect,
            },
          }
        }
        return { otherDefect: event.defect }
      }),
    ),
    on(Children.Done).update(WorkNode, () => ({ aggregateDelivered: true })),
  ])
}

export const workNode = Self.make(WorkNode)`,
          caption:
            "Schema.is(RecursiveDepthExceeded) narrows event.defect safely, yield* Children reads the allocated ref from the retained member row, and Schema.Defect() keeps non-depth Error defects durably serializable.",
        },
      ],
    },
  ],
})
