import { comparison, priority } from "../../demos/internalDescendant/Explorables.js"
import { defineLesson } from "../authoring.js"

export const internalDescendantTransitions = defineLesson({
  id: "events-and-transitions/internal-descendant-transitions",
  title: "Internal Descendant Transitions",
  pageLayout: "reference",
  examplePrefix: "internal-descendant-transitions",
  deck: "When a compound state targets itself or one of its descendants, Motive keeps that compound state active by default. Add `.reenter()` only when you want it to exit, drop its data, and restart its mounted work.",
  summary:
    "When a compound state targets itself or one of its descendants, Motive keeps that compound state active by default.",
  keywords: [
    "Workspace",
    "Profile",
    "Overview",
    "sibling",
    "ancestor",
    "retained",
    "draft",
    "DraftTimer",
    "AutosaveSync",
    "domain",
    "targetless",
    "Parallel",
  ],
  symbols: ["on", "States.make", "arm", "invoke", ".reenter", ".update", ".when"],
  diagnostics: [
    "ReentryNeedsTarget",
    "ReentryMustTargetSourceOrDescendant",
    "ReentryNeedsProducer",
    "TargetOfFieldedStateNeedsProducer",
    "ReenterOnce",
    "UpdateTargetMustRemainActive",
    "TransitionPropsTargetMustBeEntered",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "internal-domain",
      heading: "Why compound-to-descendant transitions are internal by default",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An `Editor` contains a `Workspace` with two tabs, `Overview` and `Profile`. The user types a draft in `Overview`, then switches to `Profile`. The draft, a five-minute `DraftTimer`, and an `AutosaveSync` Activity all belong to `Workspace`. What survives the switch?",
        },
        {
          _tag: "Paragraph",
          text: "Put `on(SelectProfile, Profile)` on `Workspace`. The source is a `State.Compound` and the target is its descendant. By default this transition is **internal**. Motive exits `Overview` and enters `Profile` without leaving `Workspace`.",
        },
        {
          _tag: "Paragraph",
          text: "Here `Workspace` is the transition’s **domain**. The exit set contains every active state strictly below that boundary and excludes the boundary itself. Motive exits those states from the inside out, then enters the target path below the boundary from the outside in. A targetless rule has no exit domain.",
        },
        {
          _tag: "Paragraph",
          text: "Even if `Profile` is already active, this rule exits and re-enters `Profile` alone. Here’s what stays with `Workspace`.",
        },
        {
          _tag: "List",
          items: [
            { detail: "`Workspace.draft` keeps whatever the user typed." },
            { detail: "`DraftTimer` keeps its original deadline and occurrence ref." },
            { detail: "`AutosaveSync` keeps running without interruption." },
            {
              detail: "Any child state machines or resource providers mounted on `Workspace` stay mounted.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "editor-workspace.ts",
          code: `import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SaveDraft = Schema.TaggedStruct("SaveDraft", { draft: Schema.String })
export const SelectProfile = Schema.TaggedStruct("SelectProfile", {})
export const ResetTabs = Schema.TaggedStruct("ResetTabs", {})
export const ResetWorkspace = Schema.TaggedStruct("ResetWorkspace", {})

export const DraftTimer = Timer.relative("DraftTimer")
export const AutosaveSync = Activity.make("AutosaveSync", {
  success: Schema.Never,
})

const rules = Rules.of<typeof Editor>()

export class Editor extends State.Compound<Editor>()("Editor", {
  workspaceEntries: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Workspace])
}

export class Workspace extends State.Compound<Workspace>()("Workspace", {
  draft: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static states = States.make(() => [Overview, Profile])
  static rules = rules(this, ({ arm, entry, invoke, on }) => [
    entry().update(Editor, ({ target }) => ({
      workspaceEntries: target.workspaceEntries + 1,
    })),
    arm(DraftTimer),
    on(DraftTimer.Done),
    invoke(AutosaveSync),
    // Targetless: no domain. Nothing exits.
    on(SaveDraft).update(Workspace, ({ event }) => ({ draft: event.draft })),
    // Compound -> descendant: keep Workspace and switch tabs.
    on(SelectProfile, Profile),
    // Compound -> self: keep Workspace and reset to Overview.
    on(ResetTabs, Workspace),
    // Explicit re-entry: exit and restart Workspace under Editor.
    on(ResetWorkspace, Profile).reenter(),
  ])
}

export class Overview extends State.Atomic<Overview>()("Overview") {}
export class Profile extends State.Atomic<Profile>()("Profile") {}

export const EditorChart = Statechart.make(Editor, {
  accepts: [SaveDraft, SelectProfile, ResetTabs, ResetWorkspace],
})`,
        },
        comparison,
      ],
    },
    {
      id: "self-targets-and-targetless",
      heading: "Self-targets, targetless rules, and the Parallel caveat",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Compare three closely related internal rules and what exits under each:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Targetless (`on(SaveDraft).update(...)`)",
              detail:
                "has no exit domain at all. Nothing exits and nothing enters. `Workspace` stays active and whichever child tab is active stays right where it is.",
            },
            {
              lead: "Internal self-target on a compound (`on(ResetTabs, Workspace)`)",
              detail:
                "sets the domain to `Workspace`. `Workspace` stays active with its `draft`, `DraftTimer`, and `AutosaveSync` intact, while its active child exits and `Workspace` enters its initial path (`Overview`).",
            },
            {
              lead: "Internal self-target on an atomic state (`on(Ping, Profile)` declared on `Profile`)",
              detail:
                "sets the domain to `Profile`. Because an atomic state has no children below it, its exit set is also empty: nothing exits and nothing enters. Use `.update(Profile, ...)` to patch fields in place, or add `.reenter()` to exit and rebuild `Profile` fresh.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Motive skips `State.Parallel` when looking for the least common compound ancestor. A rule on a parallel state that targets one of its descendants therefore exits the parallel state. A self-target such as `on(ResetAll, Reviewing)` keeps the parallel state active and re-enters all its regions.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose the parallel state `Reviewing` has a `Left` region containing `Left.Idle`. Put `on(ResetLeft, Left.Idle)` on `Reviewing` and the domain is the nearest enclosing `State.Compound`. Every region exits and re-enters. To reset only `Left`, put the rule inside that region.",
        },
      ],
    },
    {
      id: "when-reenter-runs",
      heading: "When .reenter() actually exits and re-enters the source",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Add `.reenter()` to start a new lifetime for the source state. Motive runs its `exit()` and `entry()` actions again, re-arms its timers with new deadlines and occurrence refs, interrupts and restarts its activities, and cancels any child state machines it spawned. An ordinary reset like `ResetWorkspace` also gives the state fresh fields from defaults or a producer.",
        },
        {
          _tag: "Paragraph",
          text: "With `on(ResetWorkspace, Profile).reenter()` on `Workspace`, the domain moves up to `Editor`, the nearest strict `State.Compound` ancestor. Motive exits the active tab, then `Workspace`. It enters `Workspace` again, then `Profile`. If `Workspace` were the root, the domain would sit above it and the root would exit and re-enter.",
        },
        {
          _tag: "Paragraph",
          text: 'In `editor-workspace.ts`, the first `ResetWorkspace` raises `Editor.workspaceEntries` from `1` to `2`, resets `Workspace.draft` to `""`, and gives `DraftTimer` and `AutosaveSync` new occurrence refs.',
        },
        {
          _tag: "Paragraph",
          text: "Three rules apply when you add `.reenter()`.",
        },
        {
          _tag: "List",
          items: [
            { detail: "Target the source itself or one of its descendants, including a History child." },
            { detail: "Don’t use `.update()` on the source you’re exiting." },
            {
              detail:
                "If the source has required fields without defaults, supply a producer. See [.reenter](/docs/events-and-transitions/reenter) for the syntax.",
            },
          ],
        },
      ],
    },
    {
      id: "sibling-vs-ancestor-domain",
      heading: "Sibling rule vs. ancestor rule: who wins and how the exit domain changes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When an event arrives, Motive starts at each active leaf in document order and walks upward to the first enabled rule in written order. **The winning rule determines the exit domain.**",
        },
        {
          _tag: "Paragraph",
          text: "Compare two placements of `SelectProfile` when `Editor → Workspace → Overview` is active:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Sibling rule on `Overview` (`on(SelectProfile, Profile)`):",
              detail:
                "`Overview` is the winning source, and `Profile` is outside `Overview`. The nearest strict `State.Compound` ancestor of both states is `Workspace`. `Overview` exits, `Profile` enters, and `Workspace` stays active. Once you are in `Profile`, sending `SelectProfile` again returns `Refused` because `Overview` is no longer active and nothing above `Profile` handles it.",
            },
            {
              lead: "Ancestor rule on `Workspace` (`on(SelectProfile, Profile)`):",
              detail:
                "`Overview` has no rule, so lookup climbs to `Workspace`. `Workspace` is a `State.Compound` targeting its own descendant `Profile`, so the domain is again `Workspace`. From `Overview`, the exit set is identical (`Overview` exits, `Workspace` stays active). The difference shows up from `Profile`: sending `SelectProfile` again is `Handled` by `Workspace`, exiting and re-entering `Profile` while still keeping `Workspace` alive.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Now give both states a rule. Add a lock to `Overview` and guard its rule with `!state.locked`. With the lock off, the guarded rule on `Overview` wins and `Workspace` keeps its draft, timer, and activity. With the lock on, the guard fails and the fallback on `Workspace` wins, so `Workspace` re-enters under `Editor` and clears the draft.",
        },
        priority,
        {
          _tag: "Paragraph",
          text: "In [Parallel States](/docs/state-modeling/parallel-states), a descendant’s rule takes priority over its ancestor’s when their exit sets overlap.",
        },
      ],
    },
  ],
})
