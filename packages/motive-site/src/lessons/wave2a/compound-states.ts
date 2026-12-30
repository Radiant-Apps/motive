import { entryExplorer, placementBench } from "../../demos/compoundStates/labs.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { CallChart as flat } from "./charts/callFlat.js"
import { CallChart as nested } from "./charts/callNested.js"
import { CallChart as outside } from "./charts/callOutside.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "state-modeling/compound-states",
  title: "Compound States",
  pageLayout: "reference",
  examplePrefix: "compound-states",
  deck: "So here is the real question you hit the moment a state machine grows beyond a flat list of modes.",
  summary:
    "Put a sub-state inside a compound parent when it should keep that parent's data, mounted work, and shared transitions alive.",
  keywords: [
    "Call",
    "initial child",
    "deep target",
    "Reconnecting",
    "inheritance",
    "HangUp",
    "Keepalive",
    "tuple order",
  ],
  symbols: ["State.Compound", "States.make", "Rules.of", "Query.substate", "Query.compound"],
  diagnostics: [
    "InitialMustBeDeepDescendant",
    "CompoundNeedsInitial",
    "InvalidStateTopology",
    "OnlyCompoundTakesInitial",
    "TargetsMustBeOrthogonal",
    "InitialNeedsTarget",
    "FixedTupleRequired",
    "SiblingTagsMustBeDistinct",
    "EnteredStatesNeedProducers",
    "TransitionPropsTargetMustBeEntered",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "inside-vs-beside",
      heading: "Inside a parent or beside it?",
      headingAlias: "beat-3",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Imagine you are modeling a voice call. Once the call connects, the caller can be `Live` or `Muted`. Both modes sit inside a `Connected` parent state that owns the negotiated audio `bitrate` (48 kbps), arms a `Keepalive` timer, and handles `HangUp` by returning to `Idle`.",
        },
        {
          _tag: "Paragraph",
          text: "Now the caller steps into an elevator and loses signal. You need a `Reconnecting` state. Before you write a single transition out of `Reconnecting`, you have an architectural choice, and in code it is literally a one-line difference in which child tuple lists `Reconnecting`:",
        },
        placementBench,
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "Put `Reconnecting` **inside** `Connected`: `Connected.states = States.make(() => [Live, Muted, Reconnecting])`.",
            },
            {
              detail:
                "Put `Reconnecting` **beside** `Connected` as a sibling under `Call`: `Call.states = States.make(() => [Idle, Connected, Reconnecting])`.",
            },
          ],
        },
        { _tag: "Paragraph", text: "It looks like a tidy diagram choice until `DropNetwork` arrives." },
        {
          _tag: "Paragraph",
          text: 'When `Reconnecting` sits **inside** `Connected`, transitioning from `Live` to `Reconnecting` never leaves `Connected`. The active configuration moves from `["", "Connected", "Connected.Live"]` to `["", "Connected", "Connected.Reconnecting"]`. Because `Connected` stayed active across that step:',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`Connected.bitrate` stays at `48 kbps`. Nothing drops it, and you never have to hoist an optional `bitrate?: number` up onto `Call`.",
            },
            {
              detail:
                "The `Keepalive` timer mounted on `Connected` stays armed with its existing deadline.",
            },
            {
              detail:
                "If the caller gives up and taps `HangUp`, Motive walks up from `Reconnecting` to `Connected`, finds `on(HangUp, Idle)`, and ends the call cleanly.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Now move `Reconnecting` **beside** `Connected`. The second `DropNetwork` arrives, Motive has to exit `Connected` in order to enter its sibling `Reconnecting`. The active configuration becomes `["", "Reconnecting"]`, and everything owned by `Connected` tears down in that same step:',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`Connected.bitrate` vanishes. Reading `snapshot.at(Connected)` returns `Option.none()`.",
            },
            { detail: "`Keepalive` is cancelled on exit." },
            {
              detail:
                "When the caller taps `HangUp`, Motive checks `Reconnecting`, checks `Call`, finds no matching rule, and refuses the event. The caller is stuck unless you remember to duplicate `on(HangUp, Idle)` on `Reconnecting`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "That is the real test for `State.Compound`. Nesting is not folder organization for nicer pictures. A compound state is a shared lifetime boundary. Put a sub-state inside a compound parent when it should keep that parent's data, mounted work, and shared transitions alive. Put it beside the parent when entering it should cleanly tear all of those down.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "call-inside.ts",
          code: sources["call-inside"],
          expand: false,
          foldLabel: "Reconnecting inside Connected",
        },
      ],
    },
    {
      id: "test-the-boundary",
      heading: "Shared transitions and leaf-first lookup",
      headingAlias: "beat-1",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When an event arrives, Motive starts at the active leaf, checks its rules in written order, and if none matches, climbs to its parent, then that parent's parent, all the way up to the root.",
        },
        {
          _tag: "Paragraph",
          text: "That upward walk is why `on(HangUp, Idle)` written once on `Connected` covers `Live`, `Muted`, and `Reconnecting`. In a flat state machine (`[Idle, Live, Muted, Reconnecting]`), every active mode needs its own copy of `on(HangUp, Idle)`, and the day someone adds `OnHold` and forgets to copy `HangUp`, callers are trapped there.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "call-flat.ts",
          code: sources.callFlat,
          expand: false,
          foldLabel: "Spot the duplicated rule",
        },
        {
          _tag: "Code",
          language: "ts",
          code: excerpt(sources["call-inside"], "export class Connected", "export class Live"),
        },
        { _tag: "Paragraph", text: "Keep an eye on how priority and isolation work along that walk:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Descendants get first refusal.** If a child declares its own unguarded `on(HangUp, ...)`, it handles the event and stops Motive from checking `Connected`. If the child guards that rule with `.when(...)` and the guard returns `false`, the event continues walking up to `Connected`.",
            },
            {
              detail:
                "**Siblings never inherit from each other.** Placing `Reconnecting` inside `Connected` gives it `Connected`'s `HangUp` rule, not `Live`'s `Mute` rule or `Muted`'s `Unmute` rule. Sending `Mute` while `Reconnecting` is active is refused in both topologies because `Live` already exited. Only active ancestors participate in lookup.",
            },
          ],
        },
      ],
    },
    {
      id: "nested-ownership",
      heading: "Nested data, mounted work, and multi-state entry",
      headingAlias: "beat-2",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `State.Compound` class is still a full Effect `Schema.TaggedClass`, a `Query` token, and a scoped owner for timers (`arm`), activities (`invoke`), child state machines (`spawn`), and resource providers (`provide`). Place every field and every piece of work on the narrowest state that stays active for as long as it should live:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`Call` stays active for the entire instance, so an identifier like `callId` belongs on `Call`.",
            },
            {
              detail:
                "`Connected` stays active across `Live`, `Muted`, and `Reconnecting` and exits on `HangUp`, so `bitrate` and `Keepalive` belong on `Connected`.",
            },
            {
              detail:
                "A field that only matters while muted (say `mutedReason`) belongs on `Muted`, so leaving `Muted` drops it automatically.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "What if `Connected` has a required field without a constructor default? Entering `Connected` directly from `Idle` takes a positional producer:",
        },
        {
          _tag: "Code",
          language: "ts",
          code: "on(Connect, Connected, ({ event }) => ({ bitrate: event.bitrate }))",
        },
        {
          _tag: "Paragraph",
          text: "Now suppose `Connect` jumps straight into a deep child `Muted` that also requires its own field, or enters `Connected` whose default first child `Live` also needs data. Because a single transition is newly entering more than one fielded state along the entry path, pass a pair list naming each newly entered state and its producer:",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "call-producers.ts",
          code: sources["call-producers"],
          expand: false,
          foldLabel: "Multi-state entry",
          excerpt:
            "on(Connect, Muted, [\n  [Connected, ({ event }) => ({ bitrate: event.bitrate })],\n  [Muted, ({ event }) => ({ reason: event.reason })],\n])",
        },
        {
          _tag: "Paragraph",
          text: "Motive checks the entire entry path in TypeScript and again at assembly. Omit a required state along the path and TypeScript stops you with `EnteredStatesNeedProducers`. Supply a producer for a state that is not actually entered (such as a parent that stays active across an internal move) and you get `TransitionPropsTargetMustBeEntered`.",
        },
        {
          _tag: "Paragraph",
          text: "One quick boundary to keep straight: if a rule on `Connected` targets `Connected` itself (`on(Reset, Connected)`), Motive retains `Connected` (keeping `bitrate` and `Keepalive` intact) and only resets its active child back to `Connected`'s initial child (`Live`). Chain `.reenter()` when you want `Connected` itself to exit, reconstruct its data, and restart its work. See [Internal Descendant Transitions](/docs/events-and-transitions/internal-descendant-transitions) and [Reenter](/docs/events-and-transitions/reenter) for the full mechanics.",
        },
      ],
    },
    {
      id: "entry-follows-an-initial-path",
      heading: "Tuple order and explicit deep initial",
      blocks: [
        { _tag: "Paragraph", text: "Look at how a compound state declares its children:" },
        {
          _tag: "Code",
          language: "ts",
          code: 'export class Call extends State.Compound<Call>()("Call") {\n  static states = States.make(() => [Idle, Connected])\n}',
        },
        {
          _tag: "Paragraph",
          text: 'The arrow function `() => [Idle, Connected]` is lazy so you can write classes top-down from parent to child in the file without hitting JavaScript class initialization order errors. Meanwhile, **tuple order controls runtime behavior**. A compound state always enters the first child in its tuple by default, and Motive keeps following first children until it reaches a leaf. Because `Call` lists `Idle` first, a fresh call boots into `["", "Idle"]`. When `Idle` transitions to `Connected`, Motive enters `Connected` and automatically enters `Connected`\'s first child, `Live`, landing in `["", "Connected", "Connected.Live"]`.',
        },
        entryExplorer,
        {
          _tag: "Paragraph",
          text: "Because Motive inspects that tuple statically, it enforces these structural rules right away:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { detail: "Return a fixed tuple, not a widened array (`FixedTupleRequired` in TypeScript)." },
            {
              detail:
                "Keep sibling tags distinct (`SiblingTagsMustBeDistinct` on `States.make` and at `Statechart.make`).",
            },
            {
              detail:
                "Include at least one occupiable child, and never put a History bookmark first in the tuple (`InvalidStateTopology` in TypeScript, `CompoundNeedsInitial` at `Statechart.make`).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Now suppose you want a call to boot already connected and muted (`["", "Connected", "Connected.Muted"]`), skipping `Idle` and also bypassing `Connected`\'s own default `Live`. You do not want to reorder `Connected` to `[Muted, Live]`, because normal `Idle -> Connected` transitions should still start `Live`.',
        },
        {
          _tag: "Paragraph",
          text: "That is what the optional `{ initial }` option on `States.make` is for:",
        },
        { _tag: "Code", language: "ts", filename: "deep-entry.ts", code: sources.deepEntry },
        {
          _tag: "Paragraph",
          text: 'At birth, Motive enters every state along the path down to `Muted`: `["", "Connected", "Connected.Muted"]`.',
        },
        {
          _tag: "Paragraph",
          text: "Here is the exact rule enforced in `Statechart.ts` (and `Topology.ts`) that catches people off guard at first: **explicit `initial` only accepts a proper deep descendant (a grandchild or deeper). Direct children are rejected.**",
        },
        {
          _tag: "Paragraph",
          text: "If you write `States.make(() => [Idle, Connected], { initial: () => Connected })`, TypeScript flags `InvalidStateTopology` and `Statechart.make` throws `InitialMustBeDeepDescendant` naming `Call`. Why? Because tuple order already chooses a direct child. If you want `Connected` to be `Call`'s default child, put `Connected` first: `States.make(() => [Connected, Idle])`. Allowing `{ initial }` to pick a direct child would create a second mechanism that contradicts the first slot of the tuple.",
        },
        {
          _tag: "Paragraph",
          text: "The exact same rule in `Statechart.ts` rejects targeting the owner itself, targeting any state outside the owner, or targeting a [History bookmark](/docs/completion-and-history/deep-history) (`InitialMustBeDeepDescendant`). Only `State.Compound` accepts `initial` (`OnlyCompoundTakesInitial` on a `State.Parallel` or leaf). When a compound state contains a nested `State.Parallel`, `initial` may return a tuple of orthogonal deep descendants (`{ initial: () => [LeafA, LeafB] }`), provided every pair first meets at a `State.Parallel` and none is a History state (`TargetsMustBeOrthogonal` otherwise, and `InitialNeedsTarget` for an array with fewer than two targets). Untargeted parallel regions enter by their own defaults.",
        },
      ],
    },
    {
      id: "reading-compound-states",
      heading: "Reading a compound state with Query.substate and Query.compound",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Inside any descendant (such as a rule on `Live`, or `CallChart.at(Live).select(...)`), `Connected` is provably active. Writing `yield* Connected` gives you `{ bitrate: number }` directly without `Option`.",
        },
        {
          _tag: "Paragraph",
          text: "When you are anchored at `Connected` and want to branch on which child is currently active, Motive gives you `Query.substate` and `Query.compound`:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`Query.substate(Connected)` returns the active immediate child as an exhaustive union (`Live | Muted | Reconnecting`). History bookmarks are automatically excluded because they are never active states.",
            },
            {
              detail:
                "`Query.compound(Connected)` pairs the parent and its active immediate child as `{ state: Connected, substate: Live | Muted | Reconnecting }`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Calling `CallChart.at(Connected).select()` with no query argument derives that exact `{ state, substate }` shape automatically:",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "call-queries.ts",
          code: `import { Query } from "@radiantops/motive"
import { Call, CallChart, Connected } from "./call-inside.js"

// Anchored at Connected: both parent data and the active immediate child are guaranteed.
export const connectedView = CallChart.at(Connected).select()

// Read just the active child union (Live | Muted | Reconnecting):
export const activeChild = CallChart.at(Connected).select(Query.substate(Connected))

// Anchored at Call: Connected might be inactive, so wrap in Query.option:
export const maybeConnected = CallChart.at(Call).select(
  Query.option(Query.compound(Connected)),
)`,
        },
        {
          _tag: "Paragraph",
          text: "If you later add `OnHold` to `Connected.states`, TypeScript immediately flags every exhaustive `switch (view.substate._tag)` so callers cannot silently miss the new mode.",
        },
      ],
    },
    {
      id: "checks",
      heading: "Compile-time and assembly checks",
      blocks: [
        {
          _tag: "Table",
          headers: ["Mistake", "Where caught", "Diagnostic"],
          rows: [
            [
              "Returning a widened array from `States.make` instead of a fixed tuple",
              "TypeScript (`States.make`)",
              "`FixedTupleRequired`",
            ],
            [
              "Giving sibling states under one compound parent the same tag",
              "TypeScript (`States.make`) and `Statechart.make`",
              "`SiblingTagsMustBeDistinct`",
            ],
            [
              "Leaving a compound state empty or placing a History state first in its tuple",
              "TypeScript (`InvalidStateTopology`) and `Statechart.make`",
              "`CompoundNeedsInitial`",
            ],
            [
              "Passing `{ initial }` on a `State.Parallel` or leaf state",
              "TypeScript (`InvalidStateTopology`) and `Statechart.make`",
              "`OnlyCompoundTakesInitial`",
            ],
            [
              "Passing a direct child, self, foreign state, or History state to `{ initial }`",
              "TypeScript (`InvalidStateTopology`) and `Statechart.make`",
              "`InitialMustBeDeepDescendant`",
            ],
            [
              "Passing multiple `{ initial }` targets that do not first meet at a `State.Parallel`",
              "TypeScript and `Statechart.make`",
              "`TargetsMustBeOrthogonal`",
            ],
            [
              "Passing an array with fewer than two targets to `{ initial }`",
              "TypeScript (`States.make`) and `Statechart.make`",
              "`InitialNeedsTarget`",
            ],
            [
              "Entering a compound path without producers for every required entered state",
              "TypeScript (`Rules.of`) and `Statechart.make`",
              "`EnteredStatesNeedProducers`",
            ],
            [
              "Supplying a producer for a state that is not entered (such as a retained parent)",
              "TypeScript (`Rules.of`) and `Statechart.make`",
              "`TransitionPropsTargetMustBeEntered`",
            ],
          ],
        },
      ],
    },
  ],
})

export const compoundStates: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "compound-states-01",
      lessonId: lesson.id,
      lessonAnchor: "test-the-boundary",
      title: "Compound States · Spot the duplicated rule",
      filename: "compound-states.ts",
      mode: "browser",
      chart: flat,
      sourceCode: sources.callFlat,
      summary:
        "Send `Connect`, `Mute`, then `HangUp`. Both `Live` and `Muted` need a copy of `on(HangUp, Idle)` to let the caller leave.",
    },
    {
      id: "compound-states-02",
      lessonId: lesson.id,
      lessonAnchor: "nested-ownership",
      title: "Compound States · Keep Connected active across child transitions",
      filename: "compound-states.ts",
      mode: "browser",
      chart: nested,
      sourceCode: sources.callNested,
      summary:
        "Target `Connected` from `Idle`. Entering `Connected` automatically enters its first child (`Live`). Send `Mute` and watch the leaf switch to `Muted` while `Connected` stays active.",
    },
    {
      id: "compound-states-03",
      lessonId: lesson.id,
      lessonAnchor: "inside-vs-beside",
      title: "Compound States · Can you hang up while reconnecting?",
      filename: "compound-states.ts",
      mode: "browser",
      chart: outside,
      sourceCode: sources.callOutside,
      summary:
        "Send `Connect`, then `DropNetwork`. When the caller taps `HangUp`, Motive checks `Reconnecting`, checks `Call`, finds no matching rule, and refuses the event.",
    },
  ],
}
