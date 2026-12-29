import { escalation, precedence } from "../../demos/ChildDefectExplorables.js"
import { defineLesson } from "../authoring.js"

export const childDefect = defineLesson({
  id: "supervision/child-defect",
  title: "Child.Defect",
  pageLayout: "hub",
  examplePrefix: "child-defect",
  deck: "What happens at each tier of a Root -> Middle -> Worker tree when an Activity dies, what event.defect and event.incident actually carry, how Worker.Defect competes with State.defect(scope), and what happens if nobody catches it.",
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
      heading: "1. What happens at each level of Root -> Middle -> Worker",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Picture a three-tier tree: `Workspace` (`Root`) spawns `Publication` (`Middle`) as `Publisher`, `Publication` spawns `RenderJob` (`Worker`) as `Renderer`, and `RenderJob` invokes an Activity called `RenderEdition`.",
        },
        {
          _tag: "Paragraph",
          text: "Now `RenderEdition` throws an unexpected exception (`Cause.die`), fails with a mixed `Fail` + `Die` cause, or interrupts itself without cancellation (`ActivityInterruptedWithoutCancellation`). Any `Die` in the `Cause` bypasses `Retry` and `.Error` completely. From that point, the engine walks up the ownership tree one machine at a time:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Inside `Worker` (`RenderJob`).",
              detail:
                'The engine checks active defect rules on `Worker` (`on(RenderEdition.Defect)` or `on(State.defect(scope))`). If `Worker` catches it, `Worker` stays `Running`, its single Activity entry clears from `snapshot.activities`, and neither `Middle` nor `Root` ever sees a failure. If `Worker` has no enabled defect rule (or its rule explicitly calls `.escalate()`), `Worker` runs its exit actions inside-out, cancels any sibling work it owns, and commits a terminal snapshot with `_tag: "Escalated"` and the intact `cause`. A child never parks.',
            },
            {
              lead: "At `Middle` (`Publication`).",
              detail:
                'Because `Worker` ended as `Escalated`, the engine delivers a `ChildOutcome` to `Middle`, skipping any child `Retry` schedule and skipping the child\'s `Done` and `Error` codecs. `Middle` records `Renderer` as `status: "Settled"` in `snapshot.children` (keeping the `Exit.Failure` on the child row while the spawning state stays active, unlike a single Activity which disappears once handled) and dispatches `Renderer.Defect`. If `Middle` handles `on(Renderer.Defect)` or `on(State.defect(...))`, supervision stops here: `Worker` stays terminal `Escalated`, `Middle` keeps `Running`, and `Root` never hears about it. If `Middle` omits a handler (or calls `.escalate()`), `Middle` exits inside-out, cancels any sibling work it owns, commits its own terminal `_tag: "Escalated"` snapshot with the same intact `cause`, and delivers `ChildOutcome` upward to `Root`.',
            },
            {
              lead: "At `Root` (`Workspace`).",
              detail:
                '`Root` receives `Publisher.Defect` and marks `Publisher` as `status: "Settled"` in `snapshot.children` for this decision. The row survives commit only if its spawning state stays active. If `Root` handles `on(Publisher.Defect)` or `on(State.defect(...))`, `Root` transitions (for example into `Halted` or a fallback state) and stays `Running`. Both `Worker` and `Middle` are terminal `Escalated`, and nothing parks.',
            },
            {
              lead: "If nobody catches it at `Root`.",
              detail:
                "`Root` has no parent left to supervise it. When `Root`'s decision finishes as `Escalated` with a `Die` cause, the engine intercepts the step before committing an `Escalated` terminal snapshot. Instead, `Root` stays at its last committed `Running` snapshot (for example `Working` at `seq: 1`), interrupts any other running Activities on `Root`, and places an operational `parked` overlay on the head. Ordinary client reads and sends now fail with `InstanceParked` until an operator resolves the incident.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "three-tier-tree.ts",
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
          text: 'When a child commits `_tag: "Escalated"`, its snapshot does not wipe out its configuration. `snapshot.active` and `snapshot.configuration` retain the states that were active when escalation occurred (after running their exit actions inside-out and cancelling sibling work), `snapshot.cause` holds the `Cause.Cause<unknown>`, and `snapshot.value` is `undefined`. Note one subtle case for roots: if a root explicitly calls `.escalate()` on a pure modeled error (`!Cause.hasDies(cause)`), such as `on(State.error(Inner)).escalate()`, it commits a terminal `Escalated` snapshot with that modeled cause instead of parking. Parking is reserved for unhandled `Die` causes.',
        },
      ],
    },
    {
      id: "event-defect-vs-incident",
      heading: "2. What is in event.defect vs. event.incident",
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
                'It extracts one representative value from the `Cause` so quick guards or labels do not have to unwrap an Effect `Cause` manually. There is a trap here: if the Activity failed with a mixed `Cause` containing both a modeled `Fail` and a `Die` (for example `Cause.fromReasons([Cause.makeFailReason(new FontMissing({ font: "Inter" })), Cause.makeDieReason(new Error("Broken rasterizer"))])`), the `Die` is what routes the outcome to `.Defect`, yet `Cause.squash` returns the first `Fail` (`FontMissing`), hiding the `Die` completely.',
            },
            {
              lead: "`event.incident` is the complete `Incident.Record`",
              detail:
                "(also exported under the alias `Incident.Evidence`). Treat `event.incident` as the source of truth whenever you need exact diagnostics, ancestry, or every reason in the `Cause`:",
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
              '`"Activity"` when catching a local Activity defect; `"Child"` when catching an escalated child.',
            ],
            [
              "`target`",
              "`{ chartName, instanceId }`",
              "The machine currently receiving and evaluating this defect event.",
            ],
            [
              "`ancestry`",
              "`NonEmptyArray<{ chartName, instanceId }>`",
              "Root-first ownership path ending at `target` (validated by schema filter so `ancestry.at(-1)` always equals `target`).",
            ],
            [
              "`seq`",
              "`number`",
              "The receiving machine's step sequence (`meta.seq`) where the defect arrived.",
            ],
            [
              "`occurredAt`",
              "`number`",
              "Receiving step timestamp in epoch milliseconds (`meta.receivedAt`).",
            ],
            [
              "`stimulus`",
              '`"Defect" | "MemberDefect"` (optional on wider records)',
              "Whether the defect came from a singular site or a keyed family member.",
            ],
            [
              "`provenance`",
              "`ExternalAdmission | CommittedIntent`",
              "Links the failure back to the external command or parent commit that armed the work.",
            ],
            ["`messageId`", "`string` (optional)", "Step message identifier on the receiving machine."],
            [
              "`cause`",
              "`Cause.Cause<unknown>`",
              "The full native Effect `Cause` with every `Fail`, `Die`, and `Interrupt` reason intact.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Only the chart's own rule sees the native `Cause` inside `event.incident`. If you log, emit, or return an incident over a boundary, pass it through `Incident.redact(event.incident)` first:",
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
      heading: "3. Why each hop gets its own incidentId (while cause stays intact)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each machine in `Root -> Middle -> Worker` is its own durable actor with its own checkpoint, sequence number (`seq`), ancestry, and supervision boundary. When a defect climbs from `RenderEdition` through `RenderJob` and `Publication` up to `Workspace`, Motive does not reuse one `incidentId` across all three machines. Every hop mints a fresh `incidentId` anchored to the machine receiving that step:",
        },
        {
          _tag: "Table",
          headers: [
            "Hop",
            "Receiving machine (`target`)",
            "`origin`",
            "`ancestry`",
            "What happens to `cause`",
          ],
          rows: [
            [
              "Hop 0 (catch at Worker)",
              "`RenderJob`",
              '`"Activity"`',
              "`[Workspace, Publication, RenderJob]`",
              "Native `Cause` from `RenderEdition`",
            ],
            [
              "Hop 1 (catch at Middle)",
              "`Publication`",
              '`"Child"`',
              "`[Workspace, Publication]`",
              "Exact same `Cause` intact",
            ],
            [
              "Hop 2 (catch at Root)",
              "`Workspace`",
              '`"Child"`',
              "`[Workspace]`",
              "Exact same `Cause` intact",
            ],
            [
              "Unhandled at Root (parked)",
              "`Workspace` (via `StatechartOps`)",
              '`"Child"`',
              "`[Workspace]`",
              'Redacted `Evidence` (`[{ kind: "Die", index: 0 }]`) at `Root`\'s last committed `seq`',
            ],
          ],
        },
        { _tag: "Paragraph", text: "Notice two things happening as the failure climbs:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`origin` flips once.",
              detail:
                'Inside `Worker`, the failing mount is an Activity (`origin: "Activity"`). Once `Worker` terminates as `Escalated` and reports upward, every ancestor sees an opaque child site failing (`origin: "Child"`).',
            },
            {
              lead: "`ancestry` shrinks to match `target`.",
              detail:
                "`Incident.Record` enforces that `ancestry.at(-1)` equals `target`. At `Worker`, `ancestry` has length 3 (`[Root, Middle, Worker]`). At `Middle`, it has length 2 (`[Root, Middle]`). At `Root`, it has length 1 (`[Root]`).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "That separation is intentional: `incidentId` identifies **that specific machine's observation and decision** (including retries, multiple child spawns, or a parked root's `expectedIncidentId` token for `StatechartOps`), whereas `cause` preserves **what originally failed** all the way up the tree.",
        },
        escalation,
      ],
    },
    {
      id: "exact-vs-scope-precedence",
      heading: "4. How on(Worker.Defect) competes with on(State.defect(scope))",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Inside any single machine, you can supervise defects either by exact occurrence (`on(Renderer.Defect)` or `on(Renderers.MemberDefect)`) or by state boundary (`on(State.defect(scope))`), which catches defects from any Activity or direct child mounted at or below `scope`.",
        },
        {
          _tag: "Paragraph",
          text: "When both exist on the same machine, Motive resolves them deterministically in four rules:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Exact beats scope on the same state, regardless of written order.",
              detail:
                "When evaluating a state's rules for a defect signal, the kernel checks exact listeners (`Renderer.Defect` / `Renderers.MemberDefect`) first. Only if no exact listener is enabled on that state does it check `State.defect(scope)`. Even if you write `on(State.defect(Publishing))` above `on(Renderer.Defect)` on `Publishing`, `on(Renderer.Defect)` wins whenever its guard passes.",
            },
            {
              lead: "Guarded exact listeners fall through.",
              detail:
                "If `on(Renderer.Defect).when(...)` returns `false`, selection falls through to `on(State.defect(scope))` on the same state, and then climbs to ancestor states.",
            },
            {
              lead: "Narrowest scope beats outer scope.",
              detail:
                "When checking scope listeners on a state, the kernel walks upward from the defect's mounting state toward the root. `State.defect(InnerState)` wins over `State.defect(OuterState)`.",
            },
            {
              lead: "Descendant supervision suppresses parallel peer fallback.",
              detail:
                "If a `Parallel` state `Active` has regions `BuildRegion` and `AuditRegion`, `Active` declares `on(State.defect(Active))`, and `BuildRegion` handles `on(Compiler.Defect)` (even targetlessly), `AuditRegion` walking up to `Active` does **not** also fire `on(State.defect(Active))`. A `State.defect(scope)` rule is strictly a fallback whenever a descendant already handled the defect.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "precedence.ts",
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
    // Outer scope fallback: runs only if neither Compiling nor BuildRegion handles the defect.
    // Audit walking up here will not double-fire this when BuildRegion or Compiling catches it.
    on(State.defect(Active), CaughtOuterScope),
  ])
}
export class Build extends State.Compound<Build>()("Build") {
  static states = States.make(() => [Compiling])
  static rules = rules(this, ({ on }) => [
    // Inner scope fallback: beats Active if Compiling declines or omits Compiler.Defect.
    on(State.defect(BuildRegion), CaughtInnerScope),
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

const BuildRegion = Build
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
          text: "Remember also that child boundaries stay opaque: `State.defect(scope)` inside `Middle` catches defects from `Middle`'s own Activities and direct children, never by reaching inside `Worker` to match `RenderEdition.Defect` directly.",
        },
        precedence,
      ],
    },
    {
      id: "families-throws-and-contract-mismatches",
      heading: "5. Families, child rule throws, and contract mismatches",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Three real-world cases behave slightly differently from a plain single-child Activity `Die`:",
        },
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
                "If a child throws inside a transition rule, guard, or update on a discarded send or Activity result, the child does not park. The engine runs an internal `Escalate` step on the child so it terminates as `Escalated` and reports `Child.Defect` to its parent. Only if the child's own exit action throws during that escalation does the parent park (and redriving the parent re-runs the child's escalation step).",
            },
            {
              lead: "A child result fails decoding across the parent's contract.",
              detail:
                "Suppose `Worker` finishes `Done` with a payload shape that `Middle`'s child contract cannot decode (for example during a rolling deploy). `Middle` cannot admit that outcome, so `Middle`'s `on(Renderer.Defect)` rule does **not** run. Instead, `Middle` escalates directly to `Root` (where `Root` can handle `on(Publisher.Defect)`), or if `Middle` is the root, it parks so operators spot the contract drift.",
            },
          ],
        },
      ],
    },
    {
      id: "when-nobody-catches-it",
      heading: "6. When nobody catches it at the root",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If an unhandled defect climbs all the way through `Worker` and `Middle` and `Root` has no matching `on(Publisher.Defect)` or `on(State.defect(scope))` rule, the root parks at its last committed `Running` step and records an `Engine.Incident` readable through `StatechartEngine.StatechartOps`.",
        },
        {
          _tag: "Paragraph",
          text: "One operational detail matters specifically when a child defect is what parked the root:",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Redriving a root parked by an Escalated child replays the same ChildOutcome",
          text: "By the time `Root` parks, `Worker` and `Middle` have already committed terminal `Escalated` snapshots. Calling `ops.redriveParked` on `Root` replays that same recorded `ChildOutcome` against `Root`; fixing `RenderEdition`'s handler alone will leave `Root` in `StillParked` with a rotated `incidentId`. To recover cleanly, deploy an `on(Publisher.Defect)` (or `on(State.defect(...))`) rule on `Root` so redrive can catch the outcome and decide whether to spawn a fresh `Publisher`, or end the instance with `ops.interruptParked`.",
        },
        {
          _tag: "Paragraph",
          text: "For the full operator recovery flow (`InstanceParked` fencing, held FIFO deliveries, `StatechartOps.redriveParked`, `interruptParked`, `expectedIncidentId` / `ParkIncidentConflict`, and credential redaction across storage and RPC), see [Incidents & Parking](/docs/operations/incidents-and-parking).",
        },
      ],
    },
  ],
})
