import { escalation, precedence } from "../../demos/ChildDefectExplorables.js"
import { defineLesson } from "../authoring.js"

export const childDefect = defineLesson({
  id: "supervision/child-defect",
  title: "Child.Defect",
  pageLayout: "hub",
  examplePrefix: "child-defect",
  deck: "Trace what happens across a Workspace → Publication → RenderJob hierarchy when an Activity dies, inspect event.defect vs. event.incident, see how Worker.Defect beats State.defect(scope), and see what parks when nobody catches it.",
  summary:
    "Trace unhandled Activity defects across a three-tier machine hierarchy, compare event.defect (Cause.squash) with per-hop Incident.Record fields (incidentId, origin, ancestry, seq, cause), apply State.defect(scope) precedence rules, and inspect Escalated child snapshots vs. root parking.",
  keywords: [
    "Child.Defect",
    "MemberDefect",
    "State.defect",
    "Escalated",
    "Incident.Record",
    "incidentId",
    "ancestry",
    "Cause.squash",
    "escalate",
    "supervision",
    "parking",
  ],
  symbols: [
    "State.defect",
    "Incident.Record",
    "Incident.redact",
    "Cause.squash",
    "Cause.hasDies",
    "StatechartEngine.layerMemory",
    "StatechartEngine.StatechartOps",
    "Snapshot",
  ],
  diagnostics: [
    "DefectScopeNeedsProducer",
    "DuplicateDefectListener",
    "ListenerCannotBeActive",
    "EscalationRequiresCause",
    "InstanceParked",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "three-tier-escalation",
      heading: "How a defect climbs Workspace → Publication → RenderJob",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Picture a three-tier state machine hierarchy: Workspace (the root) spawns Publication as Publisher, Publication spawns RenderJob as Renderer, and RenderJob invokes an Activity called RenderEdition.",
        },
        {
          _tag: "Paragraph",
          text: "When RenderEdition dies unexpectedly, fails with a mixed Fail + Die cause, or interrupts itself without cancellation (ActivityInterruptedWithoutCancellation), any Die bypasses Retry and .Error dispatch completely (a mixed cause still validates its modeled Fail against the child's error schema across the boundary, and Cluster serializes the cause across hops).",
        },
        escalation,
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Inside the worker (`RenderJob`).",
              detail:
                'If `RenderJob` catches `RenderEdition.Defect` or `State.defect(...)`, it stays `Running` and its single Activity clears from `snapshot.activities`. Otherwise it runs exit actions inside-out, cancels sibling work, and commits terminal `_tag: "Escalated"` with the intact `cause` (a child never parks).',
            },
            {
              lead: "At the middle state machine (`Publication`).",
              detail:
                "`Publication` records `Renderer` as settled in `snapshot.children` (retaining its failed `Exit` while the spawning state stays active, unlike a single Activity) and dispatches `Renderer.Defect`. Catching it stops supervision here, while omitting a handler ends `Publication` as terminal `Escalated` and forwards the outcome upward.",
            },
            {
              lead: "At the root (`Workspace`).",
              detail:
                "`Workspace` marks `Publisher` settled and dispatches `Publisher.Defect`. Handling it keeps `Workspace` `Running` while `RenderJob` and `Publication` stay terminal `Escalated`.",
            },
            {
              lead: "If nobody catches it at the root.",
              detail:
                "With no parent left to supervise it, `Workspace` stays at its last committed `Running` snapshot, interrupts any other running Activities on the root, and places an operational `parked` overlay on the head so ordinary reads and sends fail with `InstanceParked`.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "three-tier-tree.ts",
          expand: false,
          code: `// three-tier-tree.ts
import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export class FontMissing extends Schema.TaggedError<FontMissing>()("FontMissing", {
  font: Schema.NonEmptyString,
}) {}

export const RenderEdition = Activity.make("RenderEdition", {
  success: Schema.Struct({ pdfUrl: Schema.NonEmptyString }),
  error: FontMissing,
})

// Tier 3 (Worker): no RenderEdition.Defect rule, so a Die ends RenderJob as Escalated.
const workerRules = Rules.of<typeof RenderJob>()
export class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
  static states = States.make(() => [Rendering, Rendered, RenderFailed])
}
export class Rendering extends State.Atomic<Rendering>()("Rendering") {
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(RenderEdition),
    on(RenderEdition.Done, Rendered, ({ event }) => event.value),
    on(RenderEdition.Error, RenderFailed, ({ event }) => event.error),
  ])
}
export class Rendered extends State.Done<Rendered>()(
  "Rendered",
  Schema.Struct({ pdfUrl: Schema.NonEmptyString }),
) {}
export class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", FontMissing) {}
export const RenderJobChart = Statechart.make(RenderJob)

// Tier 2 (Middle): no Renderer.Defect rule, so Renderer's escalation also ends Publication as Escalated.
const Renderer = RenderJobChart.as("Renderer")
const middleRules = Rules.of<typeof Publication>()
export class Publication extends State.Compound<Publication>()("Publication") {
  static states = States.make(() => [Publishing, Published, PublishFailed])
}
export class Publishing extends State.Atomic<Publishing>()("Publishing") {
  static rules = middleRules(this, ({ spawn, on }) => [
    spawn(Renderer),
    on(Renderer.Done, Published, ({ event }) => event.value),
    on(Renderer.Error, PublishFailed, ({ event }) => event.error),
  ])
}
export class Published extends State.Done<Published>()(
  "Published",
  Schema.Struct({ pdfUrl: Schema.NonEmptyString }),
) {}
export class PublishFailed extends State.Error<PublishFailed>()("PublishFailed", FontMissing) {}
export const PublicationChart = Statechart.make(Publication)

// Tier 1 (Root): handles Publisher.Defect to keep Workspace Running and record the incident.
const Publisher = PublicationChart.as("Publisher")
const rootRules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Working, Complete, Halted])
}
export class Working extends State.Atomic<Working>()("Working") {
  static rules = rootRules(this, ({ spawn, on }) => [
    spawn(Publisher),
    on(Publisher.Done, Complete, ({ event }) => event.value),
    on(Publisher.Error, Halted, ({ event }) => ({
      reason: \`Font missing: \${event.error.font}\`,
      incidentId: "none",
      origin: "Child",
    })),
    on(Publisher.Defect, Halted, ({ event }) => ({
      reason: String(event.defect),
      incidentId: event.incident.incidentId,
      origin: event.incident.origin,
    })),
  ])
}
export class Complete extends State.Done<Complete>()(
  "Complete",
  Schema.Struct({ pdfUrl: Schema.NonEmptyString }),
) {}
export class Halted extends State.Atomic<Halted>()("Halted", {
  reason: Schema.String,
  incidentId: Schema.String,
  origin: Schema.String,
}) {}
export const WorkspaceChart = Statechart.make(Workspace)`,
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "What an Escalated snapshot actually contains",
          text: 'After exit actions run, `snapshot.active` and `snapshot.configuration` retain the states that were active when the child escalated. The snapshot has `_tag: "Escalated"`, `snapshot.cause` holds the full Effect cause, and `snapshot.value` is `undefined`.',
        },
      ],
    },
    {
      id: "event-defect-vs-incident",
      heading: "What event.defect and event.incident carry",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every `.Defect`, `.MemberDefect`, and `State.defect(scope)` rule receives an event with two core fields (plus `key: string` on family `MemberDefect` events):",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "defect-event.ts",
          code: `import type { Incident } from "@radiantops/motive"

type DefectEvent = {
  readonly defect: unknown
  readonly incident: Incident.Record
}`,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`event.defect` is `Cause.squash(cause)`.",
              detail:
                "Click **Mixed Fail + Die** above. If the Activity failed with a mixed cause holding both `FontMissing` and a thrown `Error`, the `Die` routes the outcome to `.Defect`, yet `Cause.squash` returns the first `Fail` (`FontMissing`), hiding the `Die` completely.",
            },
            {
              lead: "`event.incident` is the full `Incident.Record`.",
              detail:
                "Use it to identify the receiving state machine, trace its ancestry, and inspect every reason in the cause.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["Field on `event.incident`", "Type / Shape", "What it tells you"],
          rows: [
            [
              "`incidentId`",
              "`incident-<uuid>`",
              "Unique identifier minted for this specific machine's hop.",
            ],
            [
              "`origin`",
              '`"Activity" | "Child" | "Engine" | "Timer" | "Transition" | "Resource"`',
              '`"Activity"` for a local Activity defect or `"Child"` for an escalated child.',
            ],
            [
              "`target`",
              "`{ chartName, instanceId }`",
              "The machine currently receiving and evaluating this defect event.",
            ],
            [
              "`ancestry`",
              "`NonEmptyArray<{ chartName, instanceId }>`",
              "Root-first ownership path ending at `target`.",
            ],
            [
              "`cause`",
              "`Cause.Cause<unknown>`",
              "The Effect `Cause` with every `Fail`, `Die`, and `Interrupt` reason.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Each record also carries step metadata: `seq`, `occurredAt`, optional `stimulus` (`"Defect"` or `"MemberDefect"`), optional `messageId`, and `provenance` linking the incident to the immediate delivery that triggered the step (for an escalated child, the child\'s terminal commit).',
        },
        {
          _tag: "Paragraph",
          text: "Before you log, emit, or return an incident across a boundary, pass it through `Incident.redact`:",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "redact-incident.ts",
          code: `// redact-incident.ts
import { Incident } from "@radiantops/motive"

export function safeSummary(record: Incident.Record) {
  // Strips raw thrown values/messages down to structural Evidence ([{ kind: "Die", index: 0 }]),
  // hashes messageId and ExternalAdmission.admissionId, and drops extra private properties.
  return Incident.redact(record)
}`,
        },
      ],
    },
    {
      id: "per-hop-incident-ids",
      heading: "Why each hop mints its own incidentId",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each state machine has its own checkpoint, sequence number (`seq`), and supervision boundary. As the defect climbs from RenderJob through Publication to Workspace, each receiving state machine mints a fresh `incidentId`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`origin` flips once.",
              detail:
                'RenderJob sees `"Activity"` because it invoked RenderEdition. Publication and Workspace each see `"Child"` because the failure arrived from a direct child.',
            },
            {
              lead: "`ancestry` shrinks to match `target`.",
              detail:
                "The path starts with Workspace → Publication → RenderJob, shortens to Workspace → Publication, and ends at Workspace alone. At every hop, `ancestry.at(-1)` equals `target`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The `incidentId` identifies **that state machine's observation and decision**. The `cause` preserves **what originally failed**.",
        },
      ],
    },
    {
      id: "exact-vs-scope-precedence",
      heading: "How on(Worker.Defect) competes with on(State.defect(scope))",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An exact listener like `on(Compiler.Defect)` supervises one occurrence. `on(State.defect(scope))` covers Activities and direct children mounted at or below `scope`.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Exact beats scope on the same state, regardless of written order.",
              detail:
                "On Compiling, `on(Compiler.Defect)` gets the first chance even when `on(State.defect(Compiling))` appears above it.",
            },
            {
              lead: "Guarded exact listeners fall through.",
              detail:
                "If the exact guard returns `false`, Motive checks scope listeners on that state before climbing to its ancestors.",
            },
            {
              lead: "Narrowest scope beats outer scope.",
              detail:
                "Motive checks matching scopes from the mounting state outward. `State.defect(Build)` takes priority over `State.defect(Active)`.",
            },
            {
              lead: "Descendant supervision suppresses parallel peer fallback.",
              detail:
                "If Compiling handles the defect, even without a target, Audit cannot trigger a second response through the fallback on Active.",
            },
          ],
        },
        precedence,
        {
          _tag: "Code",
          language: "ts",
          filename: "precedence.ts",
          expand: false,
          code: `// precedence.ts
import { Rules, State, Statechart, States } from "@radiantops/motive"
import { RenderJobChart } from "./three-tier-tree.js"

const Compiler = RenderJobChart.as("Compiler")
const rules = Rules.of<typeof Pipeline>()

export class Pipeline extends State.Compound<Pipeline>()("Pipeline") {
  static states = States.make(() => [Active, CaughtExact, CaughtInnerScope, CaughtOuterScope])
}
export class Active extends State.Parallel<Active>()("Active") {
  static states = States.make(() => [Build, Audit])
  static rules = rules(this, ({ on }) => [
    // Outer scope fallback: runs only if neither Compiling nor Build handles the defect.
    // Audit walking up here will not double-fire this when Build or Compiling catches it.
    on(State.defect(Active), CaughtOuterScope),
  ])
}
export class Build extends State.Compound<Build>()("Build") {
  static states = States.make(() => [Compiling])
  static rules = rules(this, ({ on }) => [
    // Inner scope fallback: beats Active if Compiling declines or omits Compiler.Defect.
    on(State.defect(Build), CaughtInnerScope),
  ])
}
export class Compiling extends State.Atomic<Compiling>()("Compiling") {
  static rules = rules(this, ({ spawn, on }) => [
    spawn(Compiler),
    on(Compiler.Done),
    on(Compiler.Error),
    // Written AFTER State.defect(Compiling), yet Compiler.Defect still runs first when enabled.
    on(State.defect(Compiling), CaughtInnerScope),
    on(Compiler.Defect, CaughtExact),
  ])
}
export class Audit extends State.Atomic<Audit>()("Audit") {}
export class CaughtExact extends State.Atomic<CaughtExact>()("CaughtExact") {}
export class CaughtInnerScope extends State.Atomic<CaughtInnerScope>()("CaughtInnerScope") {}
export class CaughtOuterScope extends State.Atomic<CaughtOuterScope>()("CaughtOuterScope") {}

export const PipelineChart = Statechart.make(Pipeline)`,
        },
        {
          _tag: "Paragraph",
          text: "Assembly enforces four static rules up front so broken supervision wiring fails before anything runs:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`DefectScopeNeedsProducer`:",
              detail:
                "`State.defect(scope)` requires `scope` to be at or below the listening state, and `scope` (or a descendant) must actually mount at least one `Activity` or `Child`. Timers expose no `Defect` channel.",
            },
            {
              lead: "`DuplicateDefectListener`:",
              detail:
                "A single state cannot declare two separate rules for the same `Child.Defect`, `Family.MemberDefect`, or `State.defect(scope)`. Use a single `on(Child.Defect, ({ match }) => ...)` rule if you need conditional branches.",
            },
            {
              lead: "`ListenerCannotBeActive`:",
              detail:
                "Placing `on(Compiler.Defect)` on a sibling state that can never be active while `Compiling` is active fails assembly immediately.",
            },
            {
              lead: "`EscalationRequiresCause`:",
              detail:
                "Calling `.escalate()` is legal only on `Error`, `Defect`, `MemberError`, `MemberDefect`, `State.error(S)`, or `State.defect(scope)`, and it must be the only action on that rule (no target, no `.emit()`, no `.update()`, and no `.reenter()`).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Child boundaries stay opaque. In Publication, `State.defect(scope)` can catch defects from its own Activities and direct children. It cannot reach inside RenderJob to match `RenderEdition.Defect`.",
        },
      ],
    },
    {
      id: "families-throws-and-contract-mismatches",
      heading: "Families, child rule throws, and contract mismatches",
      blocks: [
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Keyed child families (`.batch` and `.each`).",
              detail:
                "Families report child defects on `Jobs.MemberDefect` instead of `Job.Defect`, adding `event.key` alongside `event.defect` and `event.incident` (with `stimulus: \"MemberDefect\"`). In a `.batch`, handling `MemberDefect` lets the rest of the cohort finish and includes that member's failed `Exit` in the final aggregate `Jobs.Done` record. Leaving `MemberDefect` unhandled escalates the parent immediately and cuts the batch wait short. Note that if a parent's own membership producer produces malformed birth input for a child, no child exists yet: the parent step fails with `ChildArmingDefect` rather than `MemberDefect`.",
            },
            {
              lead: "A child's own rule or guard throws.",
              detail:
                "When a child throws inside a transition rule, guard, or update on a discarded send, engine behavior differs: `StatechartEngine.layerMemory` runs an internal escalation step so the child ends as `Escalated` and reports `Child.Defect` to its parent, whereas `ClusterStatechartEngine` drops the failing command and keeps the child running to accept subsequent commands. On `StatechartEngine.layerMemory`, if a child's own exit action throws during escalation, the root parks (and redriving the root replays recovery).",
            },
            {
              lead: "A child result fails decoding across the parent's contract.",
              detail:
                "Suppose the worker finishes `Done` with a payload shape that the middle state machine's child contract cannot decode (for example during a rolling deploy). The middle state machine cannot admit that outcome, so its `on(Renderer.Defect)` rule does **not** run. Instead, it escalates directly to the root (which can handle `on(Publisher.Defect)`), or if the middle state machine is the root, it parks so operators spot the contract drift.",
            },
          ],
        },
      ],
    },
    {
      id: "when-nobody-catches-it",
      heading: "When nobody catches it at the root",
      blocks: [
        {
          _tag: "Callout",
          tone: "warning",
          title: "Redriving a root parked by an Escalated child replays the same ChildOutcome",
          text: "By the time the root parks, RenderJob and Publication have already committed terminal `Escalated` snapshots. Calling `ops.redriveParked` replays that same recorded `ChildOutcome` against Workspace. Fixing RenderEdition's handler alone leaves the root `StillParked` with a fresh `incidentId`. Deploy an `on(Publisher.Defect)` or `on(State.defect(...))` rule on Workspace so redrive can catch the outcome and decide whether to spawn a fresh Publisher, or end the instance with `ops.interruptParked`.",
        },
        {
          _tag: "Paragraph",
          text: "For the full operator recovery flow, see [Incidents & Parking](/docs/operations/incidents-and-parking).",
        },
      ],
    },
  ],
})
