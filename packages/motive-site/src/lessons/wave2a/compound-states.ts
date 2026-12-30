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
  deck: "When a call loses its signal, should the caller still be able to hang up?",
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
    "LeafHasNoChildren",
    "ReferenceMustBelongToChart",
    "TargetsMustBeOrthogonal",
    "InitialNeedsTarget",
    "FixedTupleRequired",
    "SiblingTagsMustBeDistinct",
    "EnteredStatesNeedProducers",
    "TargetOfFieldedStateNeedsProducer",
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
          text: "In a voice call, the caller can be `Live` or `Muted`. Both modes sit inside `Connected`. This parent state stores the audio `bitrate` (48 kbps), arms a `Keepalive` timer, and handles `HangUp` by returning to `Idle`.",
        },
        {
          _tag: "Paragraph",
          text: "The caller steps into an elevator and loses signal. Where should `Reconnecting` go? Both versions below have just handled `DropNetwork`. Send `HangUp`, then switch between them to compare the results.",
        },
        placementBench,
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
          text: 'With `Reconnecting` **beside** `Connected`, the same `DropNetwork` event takes the call out of `Connected`. The active configuration becomes `["", "Reconnecting"]`.',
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
                "`HangUp` is refused. Neither `Reconnecting` nor `Call` has a matching rule. In the bench, send `RestoreNetwork` to return to `Live`, then try `HangUp` again.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Put `Reconnecting` inside `Connected` if the call should keep its bitrate, timer, and shared rules while it waits for signal. Put it beside `Connected` if losing signal should end that connection.",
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
          text: "In the nested example, a single `on(HangUp, Idle)` on `Connected` covers `Live`, `Muted`, and `Reconnecting`. The flat example below repeats the rule on `Live` and `Muted`. You could also put `on(HangUp, Idle).when(Guard.inactive(Idle))` on `Call` to handle hang-ups in every non-idle mode.",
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
                "**Siblings never inherit from each other.** While `Reconnecting` is active, both versions refuse `Mute`. The rule belongs to `Live`, which has already exited.",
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
          text: "Suppose `Connect` targets `Muted` directly. The transition also enters `Connected`. If both states require data, pair each one with its producer. The same rule applies when a child enters by default.",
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
          text: "Omit the producer for a required state along this path and TypeScript reports `EnteredStatesNeedProducers`. At assembly, `Statechart.make` reports `TargetOfFieldedStateNeedsProducer` for the missing producer. Supplying data for a state the transition never enters can instead give `TransitionPropsTargetMustBeEntered`.",
        },
        {
          _tag: "Paragraph",
          text: "A rule on `Connected` that targets itself, `on(Reset, Connected)`, keeps the bitrate and timer and resets the child to `Live`. Chain `.reenter()` to exit `Connected`, reconstruct its data, and restart its work. See [Internal Descendant Transitions](/docs/events-and-transitions/internal-descendant-transitions) and [Reenter](/docs/events-and-transitions/reenter).",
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
          text: 'The function `() => [Idle, Connected]` lets you declare the children later in the file. **Tuple order sets the default.** A fresh call enters `["", "Idle"]`. When `Idle` targets `Connected`, Motive also enters `Live`, the first child of `Connected`.',
        },
        {
          _tag: "Paragraph",
          text: "Suppose a new call should start muted, but a later transition to `Connected` should still start in `Live`. Set `{ initial: () => Muted }` on `Call`. Try changing the tuple order with and without this override.",
        },
        entryExplorer,
        { _tag: "Code", language: "ts", filename: "deep-entry.ts", code: sources.deepEntry },
        {
          _tag: "Paragraph",
          text: 'At birth, Motive enters the whole path to `Muted` (`["", "Connected", "Connected.Muted"]`). The default for `Connected` itself stays the same.',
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
          text: "An explicit `initial` must name a grandchild or deeper descendant. With `{ initial: () => Connected }` on `Call`, TypeScript reports `InvalidStateTopology` and `Statechart.make` reports `InitialMustBeDeepDescendant (Call)`. To start in a direct child, put it first in the tuple, as in `[Connected, Idle]`.",
        },
        {
          _tag: "Paragraph",
          text: "For a single target, assembly first checks whether the state is mounted anywhere in the state machine. An unmounted reference gives `ReferenceMustBelongToChart`. A mounted state outside the owner, the owner itself, or a [History bookmark](/docs/completion-and-history/deep-history) gives `InitialMustBeDeepDescendant`.",
        },
        {
          _tag: "Paragraph",
          text: "Only `State.Compound` accepts `initial`. A `State.Parallel` with valid regions and a single mounted initial target gives `OnlyCompoundTakesInitial`. A leaf with a nonempty child tuple fails earlier with `LeafHasNoChildren`.",
        },
        {
          _tag: "Paragraph",
          text: "To choose entry paths in several regions of a nested `State.Parallel`, use a tuple such as `{ initial: () => [LeafA, LeafB] }`. TypeScript checks each initial target individually. At assembly, `Statechart.make` checks that each pair lies in separate regions of their nearest common ancestor, which must be parallel. Other regions follow their own defaults.",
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
          text: "Adding `OnHold` to `Connected.states` expands the discriminated union. In a `switch (view.substate._tag)`, an exhaustiveness check such as `view.substate satisfies never` in the default branch flags the missing case.",
        },
      ],
    },
    {
      id: "checks",
      heading: "Compile-time and assembly checks",
      blocks: [
        {
          _tag: "Table",
          headers: ["Mistake", "TypeScript", "Assembly (`Statechart.make`)"],
          rows: [
            [
              "Returning a variable-length, nonempty array from `States.make`",
              "`FixedTupleRequired`",
              "Tuple length information is erased",
            ],
            ["Giving siblings the same tag", "`SiblingTagsMustBeDistinct`", "`SiblingTagsMustBeDistinct`"],
            [
              "Omitting the children of a compound state or placing History first",
              "`InvalidStateTopology`",
              "`CompoundNeedsInitial`",
            ],
            [
              "Passing `{ initial }` on a `State.Parallel` with valid regions",
              "`InvalidStateTopology`",
              "`OnlyCompoundTakesInitial`",
            ],
            ["Declaring a nonempty child tuple on a leaf", "`InvalidStateTopology`", "`LeafHasNoChildren`"],
            [
              "Naming an unmounted state as the initial target",
              "`InvalidStateTopology` if its type is distinct",
              "`ReferenceMustBelongToChart`",
            ],
            [
              "Naming a direct child, the owner, a mounted state outside it, or a History bookmark as the single initial target",
              "`InvalidStateTopology`",
              "`InitialMustBeDeepDescendant`",
            ],
            [
              "Choosing two deep initial targets whose nearest common ancestor is compound",
              "Checks each target individually",
              "`TargetsMustBeOrthogonal`",
            ],
            [
              "Passing an array with fewer than two targets to `{ initial }`",
              "Tuple too short for `States.make`",
              "`InitialNeedsTarget`",
            ],
            [
              "Omitting a producer for a newly entered state that requires data",
              "`EnteredStatesNeedProducers`",
              "`TargetOfFieldedStateNeedsProducer`",
            ],
            [
              "Supplying a producer for an unrelated sibling that never enters",
              "`TransitionPropsTargetMustBeEntered`",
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
        "Send `Connect`, `Mute`, then `HangUp`. Notice how `Live` and `Muted` both declare `on(HangUp, Idle)`.",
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
