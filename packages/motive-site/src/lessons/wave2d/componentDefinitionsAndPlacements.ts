import { boundaryLab, ruleLab } from "../../demos/placements/Labs.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { chart as inline } from "./charts/playback01.js"
import { chart as placed } from "./charts/playback02.js"
import { chart as extended } from "./charts/playback03.js"
import { sources } from "./sources.js"
import { hostSource } from "./placementSource.js"

const prefix = "component-definitions-and-placements"
const { lesson } = defineLesson({
  id: "components/" + prefix,
  title: "Component Definitions and Placements",
  pageLayout: "reference",
  examplePrefix: prefix,
  deck: "When you reuse a piece of a state machine, should it change in the same step as its host or wait for a message?",
  summary:
    "Extract a Playback component, compare an inline placement with a spawned child, and see which host rules can intercept Toggle.",
  keywords: ["playback", "placement", "host", "mailbox", "shadowing"],
  symbols: [
    "Component.make",
    "Playback.as",
    "Player.Paused",
    "Player.Playing",
    "chart.paths",
    "spawn",
    "Statechart.make",
    "Rules.of",
  ],
  diagnostics: [
    "HostArmMustNotShadowDefinitionArm",
    "ReferenceMustBelongToChart",
    "MissingSelf",
    "AuthoredTagsMustNotContainDot",
    "ReservedPlacementMember",
  ],
  beats: [],
  exercises: [],
  opening: [
    "Suppose you already wrote a small `Playback` subtree inside `MediaApp`. It flips between `Paused` and `Playing` on `Toggle`. It works fine, and now you want to reuse that same transport logic in another state machine without copying the classes.",
    "You can wrap the subtree in `Component.make` and place it inline with `.as()`, or you can spawn a separate child state machine. Both let you write `Paused` and `Playing` once. A placement changes in the host’s own step. A child has its own instance ID and waits for a message in its mailbox.",
  ],
  proseSections: [
    {
      id: "define-and-place",
      headingAlias: "beat-1",
      heading: "Define Playback and place it as Player",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Open the [inline version in the Playground](/playground?example=component-definitions-and-placements-01). Its rules are tied to `Rules.of<typeof MediaApp>()`, and each state class can only mount once in that tree.",
        },
        {
          _tag: "Code",
          filename: "inline-playback.ts",
          language: "ts",
          code: sources.playback01.trimEnd(),
          expand: false,
          foldLabel: "Before extraction",
        },
        {
          _tag: "Paragraph",
          text: "To pull that subtree out so any host can use it, wrap the state classes in `Component.make` and scope the rules to `Playback` itself.",
        },
        {
          _tag: "Code",
          filename: "playback.ts",
          language: "ts",
          code: excerpt(sources.playback02, "import", "class MediaApp").replace("Statechart, ", ""),
          expand: true,
        },
        {
          _tag: "Paragraph",
          text: "`Component.make` captures a definition. It doesn’t assemble a state machine, register anything with an engine, or start any work. Inside the callback, `Playback` has no idea which host will eventually hold it.",
        },
        {
          _tag: "Paragraph",
          text: 'To mount `Playback` inside `MediaApp`, give the placement its own class and tag with `.as<Self>()("Name")`.',
        },
        {
          _tag: "Code",
          filename: "media-app.ts",
          language: "ts",
          code:
            'import { State, Statechart, States } from "@radiantops/motive"\nimport { Playback, Toggle } from "./playback.js"\n\n' +
            excerpt(sources.playback02, "class MediaApp", "// The same rules"),
        },
        {
          _tag: "Paragraph",
          text: 'Look at `chart.paths`. The host root maps to `""`. Below it you’ll find `Player`, `Player.Paused` and `Player.Playing`. **The placement tag replaces the definition’s root name.** There’s no extra `Playback` segment. Pass `Player` directly to `Statechart.make` as the root and `Player` itself maps to `""`, with `Paused` and `Playing` directly beneath it.',
        },
        {
          _tag: "Paragraph",
          text: "**Every descendant lives on the placement class.** You can target `Player.Paused` in a rule, make a selection with `chart.at(Player.Playing).select()`, or read `snapshot.at(Player.Playing)`. Motive redirects the definition’s internal references to the placed classes. Targeting a raw, unplaced class from the host can fail assembly with `ReferenceMustBelongToChart`.",
        },
        {
          _tag: "Paragraph",
          text: "Keep `<Player>` in `.as<Player>()` or TypeScript reports `MissingSelf`. Dots separate path segments, so a dot in a placement tag gives `AuthoredTagsMustNotContainDot`. A child named `events`, `children`, `resources`, `timers` or `activities` would hide a placement member and gives `ReservedPlacementMember`.",
        },
      ],
    },
    {
      id: "playback-boundary",
      headingAlias: "beat-2",
      heading: "Single macrostep vs. separate mailbox",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Now run the same `Playback` component inside a spawned child. `MediaApp` places it directly as `Player`. A second state machine called `Transport` places it as `Track`. Its parent, `RemoteApp`, spawns it and forwards `Toggle` with `on(Toggle).send(transport.events.Toggle)`.",
        },
        {
          _tag: "Paragraph",
          text: "Send `Toggle` to both hosts. The lab holds the child’s mail so you can compare the sequence numbers, mailbox and compiled paths before you deliver it.",
        },
        boundaryLab,
        {
          _tag: "Paragraph",
          text: "At `#2`, `MediaApp` already has `Player.Playing` in its committed snapshot. `RemoteApp` has also reached `#2`, but what it committed was a `Send` intent. `Transport` is still at `#1` in `Track.Paused`. Only when its mailbox delivers `Toggle` does it reach `#2` in `Track.Playing`.",
        },
        {
          _tag: "Code",
          filename: "playback-boundary.ts",
          language: "ts",
          code: sources.playback02.trimEnd(),
          foldLabel: "Both hosts and the child",
        },
        {
          _tag: "Table",
          headers: ["What changes?", "Placed component", "Spawned child"],
          rows: [
            [
              "`chart.paths`",
              "`Player` and its children belong to `MediaApp`.",
              "`Track` and its children belong to `Transport`.",
            ],
            ["Commit", "One host macrostep.", "Parent and child commit separately."],
            ["Mail", "No outgoing message.", "The parent queues `Send` for the child’s mailbox."],
            [
              "Instances and registrations",
              "Only `MediaApp`.",
              "`RemoteApp` and `Transport` each need their own.",
            ],
            [
              "When to use it",
              "A host update and playback must commit together, or host history needs to remember the player.",
              "The child needs separate supervision, retries or a mailbox, or you need a family with `.batch()` or `.each()`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "The [Playground program](/playground?example=component-definitions-and-placements-02) opens on `MediaApp`. You can see both hosts in its source.",
        },
      ],
    },
    {
      id: "host-extensions-and-shadowing",
      headingAlias: "beat-3",
      heading: "Extending a placement from the host",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose we move the start rule onto `Playback` itself. `Paused` has no rules now. `Playing` keeps its own rule to pause.",
        },
        {
          _tag: "Code",
          filename: "playback-extensions.ts",
          language: "ts",
          code: sources.playback03.trimEnd(),
          excerpt: excerpt(sources.playback03, "export const Playback", "const host"),
          foldLabel: "Reset and the shadowing example",
        },
        {
          _tag: "Paragraph",
          text: "**Adding a new event is straightforward.** Give `Player` a host rule `on(Reset, Player.Paused)` and include `Reset` in the host’s `accepts`. Neither leaf listens for `Reset`, so it bubbles up to `Player` from either one. [Try Reset in the Playground](/playground?example=component-definitions-and-placements-03).",
        },
        {
          _tag: "Paragraph",
          text: "**What happens when both the host and the component root listen for `Toggle`?** Motive puts the host’s rules first on `Player`, followed by the definition’s root rules. The active leaf still gets the first chance to handle the event.",
        },
        {
          _tag: "Paragraph",
          text: "Try the guarded override. Lock `MediaApp` and send `Toggle` while paused. Unlock it and send `Toggle` again to start playback, then lock it again and send `Toggle` while playing. Finally, try the unguarded rule.",
        },
        ruleLab,
        {
          _tag: "Code",
          filename: "playback-host.ts",
          language: "ts",
          code: hostSource,
          foldLabel: "Guarded and unguarded rules",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "**While paused**, the host tries `.when(isLocked)` first. If the guard passes, the host increments `blocked` and stays paused. Otherwise the event falls through to the component root and starts playback.",
            },
            {
              detail:
                "**While playing**, the rule on `Player.Playing` pauses playback before the host guard even runs. Locking the player can prevent a start without getting in the way of a pause.",
            },
            {
              detail:
                "**Without a guard**, `on(Toggle, Player.Paused)` on `Player` would permanently hide the definition’s start rule. TypeScript accepts the declaration. `Statechart.make` rejects it with `HostArmMustNotShadowDefinitionArm` at `Player`. If you deliberately want the host to take over, say so with `.when(() => true)`.",
            },
          ],
        },
      ],
    },
    {
      id: "placement-boundaries",
      heading: "When you place Playback again",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Keep the component’s rules self-contained and put host-specific behavior on the placement class. Outside the definition, read the placed states through that class, even when the placement is the root.",
        },
        {
          _tag: "Paragraph",
          text: "We used one shared `Toggle` because `MediaApp` only had one player. Put `Left` and `Right` in parallel and a shared event can advance both. Use `namespace` inside `Component.make` to give them separate addresses, `Left/Toggle` and `Right/Toggle`. See [Repeated Placements and Occurrence Identity](/docs/components/repeated-placements-and-occurrence-identity).",
        },
        {
          _tag: "Paragraph",
          text: "If the tree itself needs a few structural variants, like an optional extra stage, wrap `Component.make` in a typed factory. See [Parameterized Component Factories](/docs/components/parameterized-component-factories).",
        },
      ],
    },
  ],
})

export const componentDefinitionsAndPlacements: PublishedLesson = {
  lesson,
  examples: [
    {
      chart: inline,
      sourceCode: sources.playback01,
      title: "Inline states before extraction",
      summary: "Send Toggle twice to move between Playback.Playing and Playback.Paused.",
      lessonAnchor: "define-and-place",
    },
    {
      chart: placed,
      sourceCode: sources.playback02,
      title: "Compare Component placement vs. spawned child",
      summary: "Send Toggle to MediaApp and compare the two hosts in the source.",
      lessonAnchor: "playback-boundary",
    },
    {
      chart: extended,
      sourceCode: sources.playback03,
      title: "Extend a placement from the host",
      summary: "Toggle playback on, then send Reset to return to Player.Paused.",
      lessonAnchor: "host-extensions-and-shadowing",
    },
  ].map((example, index) => ({
    ...example,
    id: prefix + "-0" + (index + 1),
    lessonId: lesson.id,
    title: lesson.title + " · " + example.title,
    filename: prefix + ".ts",
    mode: "browser",
  })),
}
