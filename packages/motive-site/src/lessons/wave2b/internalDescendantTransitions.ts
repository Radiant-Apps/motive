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
          text: '"Internal" in Motive is about which states exit, not whether an event is public or private. Every transition computes a **domain**: the retained boundary (the lowest surviving ancestor) below which states exit. Everything strictly below that domain exits inside out, and everything strictly below it along the target path enters outside in. The domain itself never exits, never runs `exit()` or `entry()`, and never tears down its mounted work.',
        },
        {
          _tag: "Paragraph",
          text: "Take a real editor workspace. `Editor` holds a `Workspace`, and `Workspace` holds the user's unsaved `draft`, a five-minute `DraftTimer`, and a live `AutosaveSync` Activity while the user switches between `Overview` and `Profile` tabs.",
        },
        {
          _tag: "Paragraph",
          text: "If you put `on(SelectProfile, Profile)` on `Workspace`, the source is a `State.Compound` and the target `Profile` sits inside it. By default, Motive sets the transition domain to `Workspace` itself. Only the active child beneath `Workspace` (`Overview`, or even `Profile` if you are already on it) exits, and `Profile` enters. Because `Workspace` stays active:",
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
          _tag: "Paragraph",
          text: "If `Workspace` exited every time a parent-level navigation rule switched tabs, putting shared navigation on a compound parent would wipe the very state, timers, and activities that the parent exists to hold across those tabs.",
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
          text: "One nuance trips people up when they introduce `State.Parallel`: a parallel state is **never** chosen as a least common compound ancestor, and a parallel state targeting one of its own descendants (rather than itself) is **not** internal to the parallel state. Suppose a `Reviewing` parallel state has a `Left` region containing `Left.Idle`. Putting `on(ResetLeft, Left.Idle)` on `Reviewing` climbs past `Reviewing` to the nearest enclosing `State.Compound` ancestor, exiting every sibling region and re-entering the whole parallel state. To reset only one region without disturbing its peers, put the rule inside that region. A bare self-target on the parallel state itself (`on(ResetAll, Reviewing)`) does keep `Reviewing` active while exiting and re-entering all of its regions.",
        },
      ],
    },
    {
      id: "when-reenter-runs",
      heading: "When .reenter() actually exits and re-enters the source",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Add `.reenter()` when you deliberately want the source state to exit and start a new lifetime: re-running `exit()` and `entry()`, cancelling and re-arming its timers with new deadlines and occurrence refs, interrupting and restarting its activities, and cancelling any child state machines it spawned. On an ordinary reset like `ResetWorkspace`, that also resets fields back to defaults or fresh producer input (whereas targeting a source's own Deep History child still exits and re-enters the source while restoring its saved fields).",
        },
        {
          _tag: "Paragraph",
          text: 'With `on(ResetWorkspace, Profile).reenter()` on `Workspace`, Motive skips the internal-domain shortcut and walks up from `Workspace`\'s parent (`Editor`) to find the nearest strict `State.Compound` ancestor. Here that ancestor is `Editor` (if `Workspace` were the root state itself, the domain sits above the root, so the root exits and re-enters). Because `Workspace` is strictly below `Editor`, Motive exits `Overview` or `Profile`, then exits `Workspace`, then re-enters `Workspace` and `Profile` outside in. You see Workspace entries (`Editor.workspaceEntries`) climb from `1` to `2`, `Workspace.draft` reset to `""`, and both `DraftTimer` and `AutosaveSync` get brand-new occurrence refs.',
        },
        {
          _tag: "Paragraph",
          text: "Keep three constraints in mind: `.reenter()` requires a target that is the source or a descendant (including a History child), cannot be combined with `.update()` on the exiting source, and requires fresh producer input when the re-entered source has required fields without defaults (a direct producer on a self-target, or a const pair list like `on(Reset, Profile, [[Workspace, makeWorkspace]] as const).reenter()` on a descendant target). For the full `.reenter()` walkthrough, see [.reenter](/docs/events-and-transitions/reenter).",
        },
      ],
    },
    {
      id: "sibling-vs-ancestor-domain",
      heading: "Sibling rule vs. ancestor rule: who wins and how the exit domain changes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When an event arrives, Motive starts at each active leaf in document order and walks upward to the first enabled rule in written order. **The exit domain always belongs to the winning rule's source, not to whichever ancestor also happens to listen.**",
        },
        {
          _tag: "Paragraph",
          text: "Compare two placements of `SelectProfile` when `Editor -> Workspace -> Overview` is active:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Sibling rule on `Overview` (`on(SelectProfile, Profile)`):",
              detail:
                "`Overview` is the winning source, and `Profile` is outside `Overview`. Motive walks up from `Overview`'s parent to the nearest strict `State.Compound` containing both: `Workspace`. `Overview` exits, `Profile` enters, and `Workspace` stays active. Once you are in `Profile`, sending `SelectProfile` again returns `Refused` because `Overview` is no longer active and nothing above `Profile` handles it.",
            },
            {
              lead: "Ancestor rule on `Workspace` (`on(SelectProfile, Profile)`):",
              detail:
                "`Overview` has no rule, so lookup climbs to `Workspace`. `Workspace` is a `State.Compound` targeting its own descendant `Profile`, so the domain is again `Workspace`. From `Overview`, the exit set is identical (`Overview` exits, `Workspace` stays active). The difference shows up from `Profile`: sending `SelectProfile` again is `Handled` by `Workspace`, exiting and re-entering `Profile` while still keeping `Workspace` alive.",
            },
            {
              lead: "Leaf override in front of an ancestor fallback:",
              detail:
                "Suppose `Overview` declares a guarded rule `on(SelectProfile, Profile).when(({ state }) => !state.locked)` and `Workspace` declares `on(SelectProfile, Profile).reenter()`. When `Overview` is unlocked, `Overview`'s rule wins and lookup stops before reaching `Workspace`. The domain is `Workspace`, so `Workspace`'s draft, timer, and activity survive. When `Overview` is locked, `Overview`'s guard returns `false`, lookup climbs to `Workspace`, and `Workspace`'s `.reenter()` rule wins. Now the domain jumps to `Editor`, so `Workspace` exits and re-enters fresh.",
            },
          ],
        },
        priority,
        {
          _tag: "Paragraph",
          text: "When parallel regions are active, Motive runs that same bottom-up lookup from every active leaf. Two rules from different regions can both run in one microstep unless their exit domains overlap (neither being targetless or a retained leaf); when they do overlap, a descendant rule beats an ancestor rule regardless of region order, and otherwise the earlier region in document order wins.",
        },
      ],
    },
  ],
})
