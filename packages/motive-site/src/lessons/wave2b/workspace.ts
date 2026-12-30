import { workspaceLab, assignmentLab } from "../../demos/reenter/Explorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { EditorChart as retained } from "./charts/reenter01.js"
import { EditorChart as restarted } from "./charts/reenter02.js"
import { sources } from "./sources.js"

const deck =
  "Add `.reenter()` to a self or descendant transition when you want the state itself to exit, drop its fields, and restart its timers, activities, and child state machines."
const { lesson } = defineLesson({
  id: "events-and-transitions/reenter",
  title: ".reenter",
  examplePrefix: "reenter",
  pageLayout: "reference",
  deck,
  summary: deck,
  keywords: [
    "Workspace",
    "DraftTimer",
    "AutosaveSync",
    "restart",
    "lifetime",
    "reentry",
    "Assigned",
    "Reminder",
  ],
  symbols: [
    ".reenter",
    "entry",
    "exit",
    "arm",
    "invoke",
    ".update",
    ".restart",
    "Schema.withConstructorDefault",
  ],
  diagnostics: [
    "ReentryNeedsTarget",
    "ReentryMustTargetSourceOrDescendant",
    "TransitionPropsTargetMustBeEntered",
    "ReentryNeedsProducer",
    "TargetOfFieldedStateNeedsProducer",
    "ReenterOnce",
    "UpdateTargetMustRemainActive",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "saved-workspace",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a state declares a transition that targets itself or one of its own descendants, Motive keeps that state active by default. Its fields stay put, its timers keep their deadlines, and any activities or child state machines mounted on it keep running uninterrupted.",
        },
        {
          _tag: "Paragraph",
          text: "Sometimes you actually want a clean slate. Maybe switching tabs in an `Editor` should wipe the current `Workspace` draft and restart its five-minute `DraftTimer` and `AutosaveSync` activity. That is what `.reenter()` is for.",
        },
        {
          _tag: "Paragraph",
          text: 'Toggle `.reenter()` below against a `Workspace` that already has `"Q3 plan"` saved two minutes into its timer, and watch what happens when `SelectProfile` arrives.',
        },
        workspaceLab,
      ],
    },
    {
      id: "reenter-lifecycle",
      heading: "What .reenter() actually tears down and rebuilds",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Look closely at what changed when you flipped `.reenter()` on. Without it, `Workspace` was the transition domain: Motive exited `Overview` and entered `Profile` underneath it, so `Workspace` never left. With `.reenter()`, the transition domain climbs one level up to `Editor`, the nearest strict `State.Compound` ancestor.",
        },
        {
          _tag: "Paragraph",
          text: "Inside that single committed macrostep, Motive runs a strict sequence:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "History bookmarks record first.",
              detail:
                "If `Workspace` has a shallow or deep history child, Motive snapshots its active configuration before any `exit()` actions run.",
            },
            {
              lead: "`exit()` runs inside out, and mounted work shuts down.",
              detail:
                "`Overview` exits, then `Workspace` exits. Every timer mounted on `Workspace` is cancelled, every running activity is interrupted, any spawned child state machine is cancelled, and any local resource mount cleans up.",
            },
            {
              lead: "Transition actions run.",
              detail:
                "Any `.emit()`, `.raise()`, or `.update()` chained on the rule runs now. You can still read departing fields and patch a retained ancestor above the exit domain (like `Editor`), but you cannot `.update()` `Workspace` itself because it is leaving.",
            },
            {
              lead: "Fresh state data is built.",
              detail:
                'Motive constructs a brand-new frozen instance of `Workspace` from your producer or its schema defaults, dropping the old `"Q3 plan"` draft.',
            },
            {
              lead: "`entry()` runs outside in, and fresh work arms.",
              detail:
                "`Workspace` enters and runs its `entry()` actions, then `Profile` enters. `DraftTimer` and `AutosaveSync` arm again with brand-new occurrence refs and a fresh five-minute deadline.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Notice why `entries` and `exits` live on `Editor` in the workspace example rather than on `Workspace`. Because `Workspace` gets reconstructed fresh on re-entry, any counter stored on `Workspace` would reset back to its default every time. Keep data that needs to survive a restart on an enclosing parent that stays active.",
        },
        {
          _tag: "Paragraph",
          text: "There is also a quiet safety guarantee baked into those new occurrence refs. If a delayed timer fire or late activity reply from the retired lifetime shows up after `.reenter()`, Motive rejects it as `Stale (Superseded)` without incrementing `seq` or touching the new run. You can test that directly in the lab above by clicking **Fire retired `DraftTimer`**.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "workspace-reenter.ts",
          foldLabel: "Full program",
          excerpt: `static rules = rules(this, ({ arm, entry, exit, invoke, on }) => [
  entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
  exit().update(Editor, ({ target }) => ({ exits: target.exits + 1 })),
  arm(DraftTimer),
  on(DraftTimer.Done),
  invoke(AutosaveSync),
  on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
  // Without .reenter(), Workspace stays active and keeps draft, DraftTimer, and AutosaveSync.
  // With .reenter(), Workspace exits under Editor, drops draft, and arms fresh work.
  on(SelectProfile, Profile).reenter(),
  on(ResetWorkspace, Workspace).reenter(),
])`,
          code: `import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
export const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
export const ResetWorkspace = Schema.TaggedStruct("ResetWorkspace", {})

export const DraftTimer = Timer.relative("DraftTimer")
export const AutosaveSync = Activity.make("AutosaveSync", { success: Schema.Never })

const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  entries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  exits: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Workspace])
}

export class Workspace extends State.Compound<Workspace>()("Workspace", {
  draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Overview, Profile])
  static rules = rules(this, ({ arm, entry, exit, invoke, on }) => [
    entry().update(Editor, ({ target }) => ({ entries: target.entries + 1 })),
    exit().update(Editor, ({ target }) => ({ exits: target.exits + 1 })),
    arm(DraftTimer),
    on(DraftTimer.Done),
    invoke(AutosaveSync),
    on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
    // Without .reenter(), Workspace stays active and keeps draft, DraftTimer, and AutosaveSync.
    // With .reenter(), Workspace exits under Editor, drops draft, and arms fresh work.
    on(SelectProfile, Profile).reenter(),
    on(ResetWorkspace, Workspace).reenter(),
  ])
}

export class Overview extends State.Atomic<Overview>()("Overview") {}
export class Profile extends State.Atomic<Profile>()("Profile") {}

export const EditorChart = Statechart.make(Editor, {
  accepts: [SaveDraft, SelectProfile, ResetWorkspace],
})`,
        },
        {
          _tag: "Paragraph",
          text: "One topology detail is worth keeping in mind if you use `State.Parallel`. Because Motive skips `State.Parallel` when searching upward for a common compound ancestor, putting `.reenter()` on a compound state that sits directly inside a parallel region climbs all the way to the enclosing compound above the `Parallel`, exiting and re-entering its sibling regions too. If you want one region to reset independently without disturbing its peers, put `.reenter()` on a child inside that region (so the region's own compound stays as the domain) or wrap the region in a compound state. See [Internal Descendant Transitions](/docs/events-and-transitions/internal-descendant-transitions) for a full walkthrough of exit domains.",
        },
      ],
    },
    {
      id: "restart-scope",
      heading: "Fielded states, producers, and when to choose .update() instead",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The place where `.reenter()` bites people most often is a state with required fields and no defaults.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose a support `Ticket` moves from `Unassigned` to `Assigned`, where `Assigned` holds a required `assignee` string and arms a 30-minute `Reminder` timer. On `Unassigned`, writing `on(Assign, Assigned, makeAssignee)` works as expected because the transition enters `Assigned` and uses `makeAssignee` to build it.",
        },
        {
          _tag: "Paragraph",
          text: "Now suppose you want to support reassigning a ticket that is already `Assigned`, so you copy that exact line onto `Assigned`:",
        },
        {
          _tag: "Code",
          language: "ts",
          code: `// Fails TypeScript and Statechart.make assembly with TransitionPropsTargetMustBeEntered
class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Reminder),
    on(Reminder.Done),
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}`,
        },
        {
          _tag: "Paragraph",
          text: "Motive rejects that rule with `TransitionPropsTargetMustBeEntered` (both in TypeScript on the rule table and at `Statechart.make` assembly). Why? Because a self-target on `Assigned` is internal by default. It retains `Assigned`, so its entry path is empty and `Assigned` is never entered. Rather than silently throwing away your producer function, Motive stops and asks you to say which behavior you actually meant:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Keep the current lifetime and change only the assignee:",
              detail:
                "use a targetless `.update()` rule. `Assigned` stays active, `exit()` and `entry()` do not run, and the existing 30-minute `Reminder` keeps ticking toward its original deadline.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          code: `on(Assign).update(Assigned, ({ event }) => ({ assignee: event.assignee }))`,
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Start a fresh lifetime with a new SLA window:",
              detail:
                "keep the producer and add `.reenter()`. `Assigned` exits, cancels the old `Reminder`, constructs a fresh `Assigned` from the producer, runs `entry()`, and arms a new 30-minute `Reminder`.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          code: `on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })).reenter()`,
        },
        {
          _tag: "Paragraph",
          text: 'Try all of them below on the same ticket, already assigned to `"Sam"` with 18 minutes left on his reminder, when `Assign({ assignee: "Mina" })` arrives.',
        },
        assignmentLab,
        {
          _tag: "Paragraph",
          text: "If you add `.reenter()` to a fielded state and forget to pass a producer (for example `on(Assign, Assigned).reenter()`), TypeScript stops you with `ReentryNeedsProducer`, and assembly checks the full entry path with `TargetOfFieldedStateNeedsProducer`.",
        },
        {
          _tag: "Paragraph",
          text: "The producer syntax depends on whether you target the source itself or one of its descendants:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Self-target:",
              detail:
                "pass the producer directly to `on`, as in `on(Assign, Assigned, makeAssignee).reenter()`.",
            },
            {
              lead: "Descendant target:",
              detail:
                "a single positional producer supplies the target, not the source. To supply fresh fields for the re-entered parent (and for any entered descendant that also needs fields), pass a pair list instead. For example, if `Workspace` requires a fresh draft without a default, write `on(Reset, Profile, [[Workspace, makeWorkspace]] as const).reenter()`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "`.reenter()` applies only to transitions targeting the source state or a descendant (targetless rules cannot re-enter). Supply a producer if the re-entered state has required fields without defaults, and do not `.update()` a state that the same transition exits.",
        },
        {
          _tag: "Paragraph",
          text: "Use `.reenter()` when you genuinely want to tear down and restart everything owned by that state: timers, activities, child state machines, and resource bindings. Reach for a lighter tool whenever only one piece needs to change:",
        },
        {
          _tag: "Table",
          headers: ["What you want to happen", "Rule to write", "What stays alive"],
          rows: [
            [
              "Change a field only",
              "`on(Assign).update(Assigned, patch)`",
              "Timers, activities, children, and other fields stay untouched",
            ],
            [
              "Change a field and push back one timer",
              "`on(Assign).update(Assigned, patch).restart(Reminder)`",
              "State stays active; only `Reminder` re-arms with fresh input",
            ],
            [
              "Reset child tab without wiping parent data or work",
              "`on(ResetTabs, Workspace)`",
              "`Workspace` keeps its fields, timer, and activity; child resets to initial",
            ],
            [
              "Tear down state, rebuild fields fresh, and restart all mounted work",
              "`on(Assign, Assigned, makeAssignee).reenter()`",
              "Only ancestors above the exit domain survive",
            ],
          ],
        },
      ],
    },
    {
      id: "reenter-rules",
      heading: "Where .reenter() is legal and why outside targets are rejected",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`.reenter()` is available anywhere a transition names a target: `on(...)`, `always(...)`, `on(Union, Target).except(...)`, and inside `match` arms via `then(Target, producer).reenter()`. It is not present on `entry()` or `exit()`, and it cannot accompany `.escalate()`.",
        },
        {
          _tag: "Paragraph",
          text: "Every target on a `.reenter()` edge must be the source state itself or a descendant of the source. That includes a `History` child of the source: `on(Restart, LastWorking).reenter()` on `Working` records the current child before exit, re-enters `Working` with fresh mounted work, and restores the bookmarked child (or runs `HistoryDefault` if none was saved yet).",
        },
        {
          _tag: "Paragraph",
          text: "What happens if you try to put `.reenter()` on a transition to an outside state, such as `Overview` targeting its sibling `Profile`? Both TypeScript and assembly reject it with `ReentryMustTargetSourceOrDescendant`. That is not an arbitrary restriction: an outside target already exits `Overview` on its own because the least common compound ancestor (`Workspace`) sits strictly above `Overview`. Allowing `.reenter()` there would look like it should also restart `Workspace`, when in fact the rule belongs to `Overview`. If you want `Workspace` to restart, declare the `.reenter()` rule on `Workspace` itself. The same rule holds for multi-target transitions: if even one target in a tuple lies outside the source, `.reenter()` is invalid.",
        },
        {
          _tag: "Paragraph",
          text: "You also cannot chain `.update()` on the source state alongside `.reenter()`, in either order (`.update(Workspace, ...).reenter()` or `.reenter().update(Workspace, ...)`). Both fail with `UpdateTargetMustRemainActive` because the state you tried to patch is leaving in the same microstep. Patching an ancestor above the exit domain (like `.update(Editor, ...)`) stays completely valid.",
        },
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "What caused it", "How to fix"],
          rows: [
            [
              "`ReentryNeedsTarget`",
              "Compile time",
              "Calling `.reenter()` on a targetless rule such as `on(SaveDraft).reenter()`.",
              "Pass the source state or a descendant as the target, or drop `.reenter()`.",
            ],
            [
              "`ReentryMustTargetSourceOrDescendant`",
              "Compile time & assembly",
              "Calling `.reenter()` when any target lies outside the source (for example a sibling or ancestor).",
              "Remove `.reenter()` (outside targets already exit the source), or move the rule up to the ancestor you want to restart.",
            ],
            [
              "`TransitionPropsTargetMustBeEntered`",
              "Compile time, assembly & runtime",
              "Passing a producer for a retained self-target without `.reenter()`, like `on(Assign, Assigned, makeAssignee)` on `Assigned`.",
              "Add `.reenter()` to exit and construct fresh data, or switch to `on(Assign).update(Assigned, patch)` to mutate in place.",
            ],
            [
              "`ReentryNeedsProducer`",
              "Compile time",
              "Calling `.reenter()` on a state with required fields (no defaults) without supplying constructor props.",
              "Pass a producer directly for a self-target, or a `[[Source, makeSource]] as const` pair list for a descendant target.",
            ],
            [
              "`TargetOfFieldedStateNeedsProducer`",
              "Assembly",
              "Missing constructor props for any state entered along the re-entry path (including defaults-free descendants).",
              "Add the missing `[State, producer]` pair to the rule's producer list.",
            ],
            [
              "`ReenterOnce`",
              "Compile time",
              "Calling `.reenter().reenter()` twice on the same rule.",
              "Keep a single `.reenter()` call.",
            ],
            [
              "`UpdateTargetMustRemainActive`",
              "Compile time & assembly",
              "Calling `.update(Source, ...)` on a transition that exits `Source` via `.reenter()` (in either order).",
              "Supply new fields through the re-entry producer, or `.update()` a retained ancestor above the exit domain instead.",
            ],
          ],
        },
      ],
    },
  ],
})

const summary =
  "Send SaveDraft and then SelectProfile. Check the draft on Workspace and inspect the exits in Diff."
export const reenter: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "reenter-01",
      lessonId: lesson.id,
      title: ".reenter · Default transition keeps Workspace active",
      filename: "reenter.ts",
      mode: "browser",
      chart: retained,
      sourceCode: sources.reenter01,
      summary,
    },
    {
      id: "reenter-02",
      lessonId: lesson.id,
      title: ".reenter · Exit and re-enter Workspace with .reenter()",
      filename: "reenter.ts",
      mode: "browser",
      chart: restarted,
      sourceCode: sources.reenter02,
      summary,
    },
  ],
}
