import { resetDomainLab, switchboardLab } from "../../demos/placements/labs.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { chart as single } from "./charts/indicator01.js"
import { chart as shared } from "./charts/indicator02.js"
import { chart as qualified } from "./charts/indicator03.js"
import { resetSource, switchboardSource } from "./placementSources.js"
import { sources } from "./sources.js"

const prefix = "repeated-placements-and-occurrence-identity"
const { lesson } = defineLesson({
  id: "components/" + prefix,
  title: "Repeated Placements and Occurrence Identity",
  pageLayout: "reference",
  examplePrefix: prefix,
  deck: "Say you put the same review lane on a dashboard twice. Both sides are waiting. How do you ping just the left side, or fire its reminder without touching the one on the right?",
  summary:
    "Route commands to one or both placements, replay an old timer ref, and see why resetting one review can undo its sibling’s approval.",
  keywords: [
    "indicator",
    "placement",
    "occurrence",
    "namespace",
    "timer",
    "generation",
    "transition domain",
    "parallel reset",
  ],
  symbols: [
    "Component.make",
    "Component.Context",
    "Namespace.make",
    "Namespace.prepare",
    "Namespace.isPrepared",
    "Timer.relative",
    "sim.fireTimer",
    "Query.each",
    "Query.optionEach",
  ],
  diagnostics: [
    "StateMountsAtMostOnce",
    "SiblingTagsMustBeDistinct",
    "ReservedPlacementMember",
    "AmbiguousEventAddress",
    "EventAddressMismatch",
    "EventAddressConflict",
    "AmbiguousInjection",
    "NotArmed",
    "Superseded",
    "HostArmMustNotShadowDefinitionArm",
  ],
  beats: [],
  exercises: [],
  opening: [
    "Each lane starts in `Waiting` and arms a five-second `Reminder`. A local ping restarts the wait. If the timer fires first, the lane moves to `Escalated`.",
  ],
  proseSections: [
    {
      id: "placement-subtrees",
      headingAlias: "beat-1",
      heading: "One component definition, two live subtrees",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Wrap the lane in [Component.make](/docs/components/component-definitions-and-placements) and place it twice with `.as()`. Both copies live inside one running state machine. The `Parallel` parent keeps both active.",
        },
        {
          _tag: "Code",
          language: "ts",
          code: switchboardSource
            .slice(
              switchboardSource.indexOf("class Dashboard"),
              switchboardSource.indexOf("export const chart"),
            )
            .trimEnd(),
        },
        {
          _tag: "Paragraph",
          text: "Look at `chart.paths`. The placement tag replaces the definition’s root name, so you get `Left.Waiting` and `Right.Waiting` with no extra `ReviewLane` in the middle. Each side owns its own counter. Read them separately with `snapshot.at(Left)` and `snapshot.at(Right)`.",
        },
        {
          _tag: "Paragraph",
          text: 'Mount the same bare state class under two parents and you’ll get `StateMountsAtMostOnce`. TypeScript also catches unrelated cousins with the same tag and field shape. If those really are different states, give each a distinct identity such as `Brand.Brand<"Legal">` in the second type argument of `State.Atomic`.',
        },
      ],
    },
    {
      id: "indicator-boundary",
      headingAlias: "beat-2",
      heading: "Local and shared event addresses",
      blocks: [
        {
          _tag: "Paragraph",
          text: "State paths tell you where each copy lives. They don’t route events. If both lanes listen for a plain `Ping`, both can take it in the same step.",
        },
        {
          _tag: "Paragraph",
          text: "Inside `Component.make`, call `namespace([Ping])`. Place the lane as `Left` and the local reference becomes `Left.events.Ping`, with wire address `Left/Ping`. Place it as `Right` and you get `Right/Ping`.",
        },
        {
          _tag: "Paragraph",
          text: 'For a broadcast, declare `Namespace.make("Global", [Ping])` outside the component. Both copies listen on `Global/Ping`. All three addresses reuse the same schema.',
        },
        {
          _tag: "Paragraph",
          text: "**Send Left/Ping, then Global/Ping.** Watch which counters change. The global rule has no target, so both counters advance in one commit and neither reminder restarts.",
        },
        switchboardLab,
        {
          _tag: "Code",
          language: "ts",
          filename: "switchboard-chart.ts",
          foldLabel: "Full state machine source",
          code: switchboardSource,
        },
        {
          _tag: "Paragraph",
          text: "The host chooses which addresses to expose in `accepts`. Listing individual events lets you keep a raised event like `Recorded` private. On a live client, call `client.send.Left.Ping()`, `client.send.Right.Ping()` or `client.send.Global.Ping()`. The qualified address goes on the wire as the event’s `_tag`. Even identical primary keys on different addresses stay separate.",
        },
        {
          _tag: "Paragraph",
          text: "Try **Probe bare Ping**. The simulator can’t tell which address you meant by `Ping.make({})`. Pass `Namespace.prepare(Left.events.Ping, Ping.make({}))` to `sim.send` to carry the address alongside the value. The pair is frozen. A spread copy won’t pass `Namespace.isPrepared`.",
        },
        {
          _tag: "Paragraph",
          text: 'You can add a relative path with `namespace("Queue", [Ping])` for `Left/Queue/Ping`. Nest the lane inside another placement and the same convention applies. State paths use dots (`Outer.Left.Waiting`) and event addresses use slashes (`Outer/Left/Ping`).',
        },
      ],
    },
    {
      id: "occurrence-identity",
      headingAlias: "beat-3",
      heading: "Which reminder, and which time through Waiting?",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'You bind the timer once by definition tag. The simulator takes `{ timers: { Reminder: 5000 } }`. The live Layer uses `chart.toLayer({ timers: { Reminder: () => "5 seconds" } })`. Each placement gets its own occurrence.',
        },
        {
          _tag: "Paragraph",
          text: "Inside the component, `on(Reminder.Done, Escalated)` resolves against the enclosing placement. From outside, `sim.fireTimer(Reminder)` matches two mounts. Try **Probe bare Reminder** to see both paths.",
        },
        {
          _tag: "Paragraph",
          text: "Reset the [dashboard](#indicator-boundary) and try the same timer three times. The short ref shows the revision, microstep and ordinal. Open **Full timer refs** to compare the entire values.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "**Fire Left.** The simulator fires `Left.Waiting.timers.Reminder`. Left escalates. Right’s timer stays armed.",
            },
            {
              detail:
                "**Fire Left again.** There’s no timer at that mount now. You get `Stale` with reason `NotArmed` and the sequence stays put.",
            },
            {
              detail:
                "**Send Left/Ping, then replay the original Left ref.** Left is waiting again at the very same path, with a fresh ref. The old delivery comes back `Stale` with reason `Superseded`. Both timers keep running.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The same distinction between a definition and its occurrences applies to other work you can mount on `Waiting`.",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "**Activities.** Bind `Verify` once. To finish one side in a test, pass `Left.Waiting.activities.Verify` or `Right.Waiting.activities.Verify` to `sim.resolve` with the result.",
            },
            {
              detail:
                "**Children.** Call `client.child(Left.Waiting.children.Worker)` and `client.child(Right.Waiting.children.Worker)`. The two handles point to different child instance IDs.",
            },
            {
              detail:
                "**Resources.** Each placement has its own capacity and provider ledger. Read `chart.resource(Left.Waiting.resources.Quota).ledger` for the left side.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "A perspective picks the placement for a read, too. If `Waiting` mounts a family called `Jobs`, reuse its `Query.each(jobs)` under `chart.at(Left.Waiting)` or `chart.at(Right.Waiting)`. Knowing Left is waiting tells you nothing about whether Right is waiting. At the root even an optional read needs an address, as in `chart.select(Query.optionEach(Left.Waiting.activities.Jobs))`.",
        },
      ],
    },
    {
      id: "parallel-reset-domain",
      heading: "Why did resetting Left undo Right’s approval?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Here’s the trap. Right has already approved. Left is still waiting. You want a fresh reminder on the left, so you send a command addressed only to Left.",
        },
        {
          _tag: "Paragraph",
          text: "**Try Left/Reset, then Left/Reopen.** Both rules start in `Waiting`. The first targets the leaf. The second targets the component root. Look for `Reviewing.Right.Approved` in the exits.",
        },
        resetDomainLab,
        {
          _tag: "Code",
          language: "ts",
          filename: "reset-domain-chart.ts",
          foldLabel: "Full state machine source",
          code: resetSource,
        },
        {
          _tag: "Paragraph",
          text: "The address decides which rule gets a chance to run. The **transition domain** determines which states leave. Everything active strictly below the domain exits.",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "**Left/Reset.** With `on(local.Reset, Waiting).reenter()`, walk up to the nearest compound state strictly above both source and target. That’s `Reviewing.Left`. Only its child exits and re-enters.",
            },
            {
              detail:
                "**Left/Reopen.** From `Waiting`, the target `Review` means `Reviewing.Left` itself. It can’t strictly contain itself. Skip `Reviewing` because it’s parallel and you land on `Desk`. Both regions exit and start again in `Waiting`.",
            },
            {
              detail:
                "**Left/ResetFromRoot.** Approve Right again, then try the rule on `Review` itself. A compound source targeting itself or a descendant without `.reenter()` stays active as the domain. Left keeps its own fields and resets its child. Right stays approved.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If you need fresh fields on the placement root too, wrap each placement in its own `Compound` region. Now a rule targeting the root from below, or re-entering the root itself, finds that wrapper before it reaches the parallel parent.",
        },
      ],
    },
    {
      id: "placement-diagnostics",
      heading: "Diagnostics for repeated placements",
      blocks: [
        {
          _tag: "Table",
          headers: ["Diagnostic", "Where", "What to check"],
          rows: [
            [
              "`StateMountsAtMostOnce`",
              "TypeScript or assembly",
              "Place a reusable component twice with `.as()`. Brand unrelated, identical cousins for TypeScript.",
            ],
            [
              "`SiblingTagsMustBeDistinct`",
              "TypeScript or assembly",
              "Give siblings different tags. A brand can’t separate two siblings named Waiting.",
            ],
            [
              "`ReservedPlacementMember`",
              "Placement discovery",
              "Rename a child that collides with `events`, `timers`, `activities`, `children` or `resources`. A tag like `Timers` is fine.",
            ],
            [
              "`AmbiguousEventAddress`",
              "`Namespace.resolve`",
              "Pair the value with its address using `Namespace.prepare`.",
            ],
            [
              "`EventAddressMismatch`",
              "`Namespace.prepare`",
              "Match the value’s `_tag` to the last segment of the address.",
            ],
            [
              "`EventAddressConflict`",
              "Assembly",
              "Reuse one schema per wire address or give the events separate namespaces.",
            ],
            [
              "`AmbiguousInjection`",
              "Compilation or simulation",
              "Choose a placement, for example `Left.Waiting.timers.Reminder`.",
            ],
            [
              "`Stale`",
              "`sim.fireTimer`",
              "Check for an inactive timer (`NotArmed`) or an older ref (`Superseded`).",
            ],
            [
              "`HostArmMustNotShadowDefinitionArm`",
              "Assembly",
              "Guard the host rule, give it another event or handle the difference inside the component.",
            ],
          ],
        },
      ],
    },
  ],
})

const programs = [
  ["placement-subtrees", "Single placement with local event and timer", sources.indicator01, single],
  ["indicator-boundary", "Local vs. shared namespaces across two placements", sources.indicator02, shared],
  ["occurrence-identity", "Qualify timer refs per placement", sources.indicator03, qualified],
] as const

export const repeatedPlacements: PublishedLesson = {
  lesson,
  examples: programs.map(([lessonAnchor, title, sourceCode, chart], index) => {
    const example = {
      id: prefix + "-0" + (index + 1),
      lessonId: lesson.id,
      lessonAnchor,
      title: lesson.title + " · " + title,
      summary: "Send Left/Ping and use Diff to see what changed in Dashboard.",
      filename: prefix + ".ts",
      mode: "browser" as const,
      sourceCode,
      chart,
    }
    return { ...example, summary: playgroundSummary(example) }
  }),
}
