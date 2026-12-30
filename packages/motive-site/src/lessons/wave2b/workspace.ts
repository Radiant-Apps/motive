import { workspaceLab, assignmentLab } from "../../demos/reenter/Explorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { EditorChart as retained } from "./charts/reenter01.js"
import { EditorChart as restarted } from "./charts/reenter02.js"
import { sources } from "./sources.js"

const deck =
  "Use `.reenter()` on a self or descendant transition to exit the source state and enter it again with fresh timers, activities, and child state machines."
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
      id: "beat-1",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          id: "saved-workspace",
          text: 'Two minutes into a five-minute timer, `Workspace` holds the draft `"Q3 plan"`. Switch `.reenter()` on to see what happens to the draft, deadline, and autosave activity when `SelectProfile` opens the next tab.',
        },
      ],
    },
    { id: "beat-2", heading: "", blocks: [workspaceLab] },
    {
      id: "reenter-lifecycle",
      heading: "What exits and what stays active",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The **exit domain** stays active. Only active states strictly below it exit. By default, a compound state targeting a descendant is its own domain. Here, `Workspace` stays active while `Overview` exits and `Profile` enters. With `.reenter()`, the domain moves up to `Editor`, so `Workspace` exits too.",
        },
        {
          _tag: "Paragraph",
          text: "A self-target also keeps its source active by default. Try **Self: Workspace** with `.reenter()` off. The child resets to the initial tab, `Overview`, while the draft and deadline survive.",
        },
        {
          _tag: "Paragraph",
          text: "With `.reenter()` on and `Profile` selected, Motive computes the next snapshot and a plan for the engine in this order.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Save History.",
              detail:
                "If `Workspace` owns a History bookmark, Motive saves its data and the active children covered by the bookmark before any exit action runs.",
            },
            {
              lead: "Exit from the inside out.",
              detail:
                "Motive runs the `exit()` actions of `Overview`, then `Workspace`, and retires their mounted work in the pending snapshot.",
            },
            {
              lead: "Run transition actions.",
              detail:
                "Actions such as `.emit()`, `.raise()`, and `.update()` can still read departing fields. You can patch `Editor` because it stays active. You cannot patch the departing `Workspace`.",
            },
            {
              lead: "Construct the new state.",
              detail: 'With no producer on this rule, the schema default sets `Workspace.draft` to `""`.',
            },
            {
              lead: "Enter from the outside in.",
              detail:
                "Motive enters `Workspace` before `Profile`. The new `DraftTimer` and `AutosaveSync` get fresh occurrence references. The five-minute timer now expires at minute seven.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The fold compares the original and final work sets and records `Stop` and `Start` instructions in the decision. After commit, the engine carries out the plan, including fiber interruption and resource cleanup. Closing a resource provider refuses waiting requests, preserves granted entries, and detaches retained keys.",
        },
        {
          _tag: "Paragraph",
          text: "The counters live on `Editor` so they survive each restart. Counters on `Workspace` would reset to their defaults on every fresh entry.",
        },
        {
          _tag: "Paragraph",
          text: "Choose **Fire retired DraftTimer** after re-entry. The simulator compares the old occurrence reference with the replacement and reports `Stale (Superseded)`. The new timer and `seq` stay unchanged.",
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
          text: "A `State.Parallel` source targeting a descendant exits by default. Motive skips parallel states when finding the enclosing compound domain. For the same reason, re-entering a compound region directly under a parallel state also restarts its sibling regions. To reset one region independently, put the rule on a child within that region so the compound region stays active. See [Internal Descendant Transitions](/docs/events-and-transitions/internal-descendant-transitions).",
        },
      ],
    },
    {
      id: "restart-scope",
      heading: "Fielded states, producers, and when to choose .update() instead",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A support ticket starts in `Unassigned`. The rule `on(Assign, Assigned, makeAssignee)` enters `Assigned`, supplies its required `assignee` field, and starts a 30-minute `Reminder`.",
        },
        {
          _tag: "Paragraph",
          text: "What happens if you copy that rule onto `Assigned` to handle reassignment?",
        },
        {
          _tag: "Code",
          language: "ts",
          code: `// Rejected because Assigned stays active.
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
          text: "TypeScript and `Statechart.make` reject the rule. A self-target keeps `Assigned` active, so there is no entry on which to use the producer. Choose the rule based on what should happen to the deadline.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Keep the deadline.",
              detail:
                "A targetless `.update()` changes the assignee without running `exit()` or `entry()`. The original `Reminder` keeps ticking.",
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
              lead: "Start a new 30-minute window.",
              detail:
                "Add `.reenter()` to exit `Assigned`, build it again from the producer, and arm a new `Reminder`.",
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
          text: "Sam has 18 minutes left on the reminder. Compare the three rules, then try assigning the ticket to Mina or Devon.",
        },
        assignmentLab,
        {
          _tag: "Paragraph",
          text: "If you add `.reenter()` to a fielded state and forget to pass a producer (for example `on(Assign, Assigned).reenter()`), TypeScript stops you with `ReentryNeedsProducer`, and assembly checks the full entry path with `TargetOfFieldedStateNeedsProducer`.",
        },
        {
          _tag: "Paragraph",
          text: "The target determines how you supply the producer.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Self-target.",
              detail:
                "Pass the producer directly to `on`, as in `on(Assign, Assigned, makeAssignee).reenter()`.",
            },
            {
              lead: "Descendant target.",
              detail:
                "A positional producer supplies the target. To supply fresh fields for the re-entered parent (and for any entered descendant that also needs fields), pass a pair list instead. For example, if `Workspace` requires a fresh draft without a default, write `on(Reset, Profile, [[Workspace, makeWorkspace]] as const).reenter()`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Choose the smallest change that gives you the deadline, fields, and active children you need.",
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
              "The state stays active and only `Reminder` re-arms with fresh input",
            ],
            [
              "Reset child tab without wiping parent data or work",
              "`on(ResetTabs, Workspace)`",
              "`Workspace` keeps its fields, timer, and activity while the child resets",
            ],
            [
              "Tear down state, rebuild fields fresh, and restart all mounted work",
              "`on(Assign, Assigned, makeAssignee).reenter()`",
              "The exit domain and its ancestors stay active. Only active states strictly below the domain exit.",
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
          text: "Use `.reenter()` with targeted transitions such as `on(...)`, `always(...)`, `on(Union, Target).except(...)`, and `then(Target, producer)` inside `match` arms. It is not present on `entry()` or `exit()`, and it cannot accompany `.escalate()`.",
        },
        {
          _tag: "Paragraph",
          text: "Each target must be the source or one of its descendants. If `Overview` targets its sibling `Profile`, the transition already exits `Overview`. To restart `Workspace`, declare the rule on `Workspace`. Even one outside target in a tuple makes `.reenter()` invalid.",
        },
        {
          _tag: "Paragraph",
          id: "reenter-history",
          text: "A History child is a valid descendant. On `Working`, the rule `on(Restart, LastWorking).reenter()` saves the `LastWorking` bookmark as `Working` exits. The same microstep then resolves the History target, restoring the saved owner and child data with fresh mounted work. Even the first restart has a bookmark, so `HistoryDefault` never runs on this path.",
        },
        {
          _tag: "Paragraph",
          text: "You cannot combine `.update(Workspace, ...)` with `.reenter()` on `Workspace` in either order. Both forms fail with `UpdateTargetMustRemainActive`. You can update the exit domain itself, `Editor`, or another ancestor that stays active.",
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
              "Add `.reenter()` to exit and construct fresh data, or switch to `on(Assign).update(Assigned, patch)` to update the field in place.",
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
              "Supply fields through the producer, or use `.update()` on the exit domain or another retained ancestor.",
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
      lessonAnchor: "beat-1",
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
      lessonAnchor: "beat-2",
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
