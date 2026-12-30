import { familyViewsLab } from "../../demos/familyViews/lab.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import * as first from "./charts/views01.js"
import * as second from "./charts/views02.js"
import { sources } from "./sources.js"

const prefix = "dynamic-family-views"
const { lesson } = defineLesson({
  id: "multiplicity/dynamic-family-views",
  title: "Dynamic Family Views",
  pageLayout: "hub",
  examplePrefix: prefix,
  deck: "Say `guide` finishes and your sidebar counter ticks up to `1`. Someone replaces `guide`. What does the counter say now?",
  summary:
    "Read a family from the snapshot with Query.each and Query.option. Compare a paused workspace with an empty roster and see what an interrupted snapshot retains.",
  keywords: [
    "Watchers",
    "Workspace",
    "Watching",
    "Paused",
    "Interrupted",
    "Option",
    "ref",
    "exit",
    "Publishing",
    "replacement",
  ],
  symbols: [
    "Query.gen",
    "Query.each",
    "Query.option",
    "Query.optionEach",
    "Query.map",
    "Selection.option",
    "Guard.active",
    "Simulator.make",
    "Watchers",
  ],
  diagnostics: [
    "StrictReadMustBeProvablyActive",
    "StrictEachReadRequiresMountedSite",
    "ReadMustBelongToChart",
    "AmbiguousFamilyRead",
    "InvalidQuerySubject",
    "MemberAlreadySettled",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "beat-1",
      heading: "What a family query returns",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Click Finish on `guide`, then Replace. Compare the two counts below.",
        },
        familyViewsLab,
        {
          _tag: "Paragraph",
          text: "After you finish and replace `guide`, both watchers are running again. The trace still counts the first `guide`, but the snapshot shows only the current roster.",
        },
        {
          _tag: "Paragraph",
          text: 'Here the `Watching` state mounts `Watchers = WatchDocument.each("Watchers")`. Inside `Query.gen`, `yield* Watchers` is shorthand for `yield* Query.each(Watchers)`. You get a frozen record keyed by document.',
        },
        {
          _tag: "Code",
          filename: "watcher-view.ts",
          language: "ts",
          code: `import type { Exit, Option } from "effect"

export type WatcherView<A, E> = Readonly<
  Record<string, {
    readonly ref: string
    readonly exit: Option.Option<Exit.Exit<A, E>>
  }>
>`,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { lead: "Key absent.", detail: "Remove `guide` and the entry disappears altogether." },
            {
              lead: "`exit: None`.",
              detail:
                "The watcher has no outcome yet. An activity can be running, waiting on a Resource or retrying.",
            },
            {
              lead: "`exit: Some(exit)`.",
              detail:
                'Finish records `Exit.succeed("guide.md")`. Fail records `Exit.fail("offline")`. An exit can also carry a defect or interruption.',
            },
            {
              lead: "New `ref`.",
              detail:
                "Replace restarts `guide` under the same key. The new watcher starts with `exit: None`. The lab shortens each `ref` to its last three coordinates. Expand the comparison to see the full strings.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "An activity with `Resource.Output` records its exit when it enters `Publishing`. At that point `.cancel` fails with `MemberAlreadySettled`, even though publication can still be in flight. Check the work status if your UI needs confirmation.",
        },
        {
          _tag: "Paragraph",
          text: "You can read a fixed `.batch` this way too. With timers and child state machines, the `Exit` types follow what each member produces. Try [the strict read in the Playground](/playground?example=dynamic-family-views-01).",
        },
      ],
    },
    {
      id: "presence",
      heading: "Strict vs. optional family queries",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Now put `Paused` next to `Watching`. From `Watching`, TypeScript can prove who owns `Watchers`. Move that same strict read up to `Workspace` and you get `StrictReadMustBeProvablyActive`. The workspace could be paused.",
        },
        {
          _tag: "Code",
          filename: "watcher-selections.ts",
          language: "ts",
          code: `import { Guard, Query } from "@radiantops/motive"
import {
  Watchers, Watching, Workspace, WorkspaceChart,
} from "./views02.js"

export const watcherView = WorkspaceChart.at(Watching).select(
  Query.each(Watchers),
)

export const guarded = WorkspaceChart.when(Guard.active(Watching))
  .select(Query.each(Watchers))

export const workspaceView = WorkspaceChart.at(Workspace).select(
  Query.option(Watchers),
)`,
        },
        {
          _tag: "Paragraph",
          text: "You can supply the proof with `Guard.active(Watching)`. In a rule, put it first in `Guard.and(Guard.active(Watching), checkWatchers)` so the second guard runs only when the owner is active.",
        },
        {
          _tag: "Paragraph",
          text: "If the sidebar stays visible while paused, use `Query.option(Watchers)`. You can also write `Query.optionEach(Watchers)`.",
        },
        {
          _tag: "Paragraph",
          text: "Wrap the family read before you compose it with `Query.all` or `Query.map`. Even an optional read must identify one family in this state machine.",
        },
        {
          _tag: "Code",
          filename: "views02.ts",
          language: "ts",
          // Keep the Playground source intact. The lesson shows just the two selections above.
          code: `import {
  Activity, Query, Rules, State, Statechart, States,
} from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const SetDocuments = Schema.TaggedStruct("SetDocuments", {
  keys: Schema.Array(Schema.String),
})
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
export const Replace = Schema.TaggedStruct("Replace", {
  key: Schema.String,
})

export const WatchDocument = Activity.make("WatchDocument", {
  success: Schema.String,
  error: Schema.String,
})
export const Watchers = WatchDocument.each("Watchers")

const rules = Rules.of<typeof Workspace>()
export class Workspace extends State.Compound<Workspace>()(
  "Workspace",
) {
  static states = States.make(() => [Watching, Paused])
}
export class Watching extends State.Atomic<Watching>()("Watching", {
  keys: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(["guide", "spec"])),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Watchers, ({ state }) => state.keys),
    on(SetDocuments).update(Watching, ({ event }) => ({
      keys: event.keys,
    })),
    on(Watchers.MemberError),
    on(Replace).restart(Watchers, ({ event }) => event.key),
    on(Pause, Paused),
  ])
}
export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [
    on(Resume, Watching, () => ({ keys: [] })),
  ])
}

export const WorkspaceChart = Statechart.make(Workspace, {
  accepts: [SetDocuments, Pause, Resume, Replace],
})

export const watcherView = WorkspaceChart.at(Watching).select(
  Query.each(Watchers),
)
export const workspaceView = WorkspaceChart.at(Workspace).select(
  Query.option(Watchers),
)`,
          expand: false,
          foldLabel: "Full workspace and selections",
        },
      ],
    },
    {
      id: "beat-2",
      heading: "Paused or empty?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In [the lab](#beat-1), try Pause, then Resume empty. Neither snapshot lists a watcher. Only the second has a mounted family.",
        },
        {
          _tag: "Paragraph",
          text: "`Selection.option` adds an outer `Option` for the anchor. With `workspaceView`, the inner `Option` tells you whether the family is mounted. You see the same layers with `client.read` and `client.observe`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`Some(Some({ guide, spec }))`.",
              detail: "Both watchers have entries. Each has its own optional exit.",
            },
            {
              lead: "`Some(Some({}))`.",
              detail:
                "The workspace is watching an empty list. The strict selection at `Watching` gives `Some({})`.",
            },
            {
              lead: "`Some(None)`.",
              detail:
                "The workspace is present, but the family is unmounted. While paused, the strict selection gives `None` because Motive skips the query.",
            },
            {
              lead: "`None`.",
              detail:
                "Even `Workspace` is absent. You can see this if you interrupt an instance before birth.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "[Open the workspace in the Playground](/playground?example=dynamic-family-views-02) to try `Pause` and `Resume` yourself.",
        },
      ],
    },
    {
      id: "interrupted",
      heading: "What survives an interrupt?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Choose Interrupted in [the lab](#beat-1). Compare `data` and `work` in the header. Motive ran the exit actions and tore down the watchers, but it kept `Workspace` and `Watching` in the snapshot so you can see where the state machine stopped.",
        },
        {
          _tag: "Paragraph",
          text: "That’s why the strict selection throws here. `Watching` is still in `snapshot.data`, so the anchor check passes. Then `Query.each` looks in `snapshot.work` and finds no mount. You get `StrictEachReadRequiresMountedSite`. You can also hit it by calling `Query.evaluateSnapshot` directly on a paused snapshot, bypassing the proof.",
        },
        {
          _tag: "Code",
          filename: "interrupt.ts",
          language: "ts",
          code: `import { Query, Selection, Simulator } from "@radiantops/motive"
import { Effect, Result } from "effect"
import {
  Watchers, Watching, WorkspaceChart, workspaceView,
} from "./views02.js"

const running = Effect.runSync(Simulator.make(WorkspaceChart))
const stopped = Result.getOrThrow(running.interrupt()).snapshot

export const workspace = Selection.option(workspaceView, stopped)
const safe = WorkspaceChart.at(Watching).select(
  Query.optionEach(Watchers),
)
export const watching = Selection.option(safe, stopped)`,
        },
        {
          _tag: "Paragraph",
          text: "Both reads give `Some(None)` here. For a timeline inspector, I’d use the optional read at `Watching`. It gives you `None` while paused and `Some(None)` when interrupted in `Watching`. In a rule that only runs while the family is mounted, the strict read is fine.",
        },
      ],
    },
    {
      id: "settled-count",
      heading: "Counting the watchers that have finished",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Back to the sidebar. Map over the optional record and count the entries that have an exit. You can put that selection right beside the component that uses it.",
        },
        {
          _tag: "Code",
          filename: "settled-count.ts",
          language: "ts",
          code: `import { Query } from "@radiantops/motive"
import { Option } from "effect"
import { Watchers, Workspace, WorkspaceChart } from "./views02.js"

export const settledCount = WorkspaceChart.at(Workspace).select(
  Query.option(Watchers).pipe(
    Query.map(
      Option.map((members) =>
        Object.values(members).filter((member) =>
          Option.isSome(member.exit)
        ).length,
      ),
    ),
  ),
)`,
        },
        {
          _tag: "Paragraph",
          text: "Finish `guide` and you get `Some(Some(1))`. Replace it and you’re back to `Some(Some(0))`. The trace still has the first watcher’s settlement. It records each member separately, even while `spec` is running. The family’s `Settled` signal waits until the running count drops to zero.",
        },
        {
          _tag: "Paragraph",
          text: "Pause or interrupt and you get `Some(None)`. Now the sidebar can tell you watching is off instead of showing a misleading zero.",
        },
        {
          _tag: "Paragraph",
          text: "For how the roster changes, see [Dynamic Families with .each](/docs/multiplicity/dynamic-families) and [Keys and Incarnation Identity](/docs/multiplicity/keys-and-incarnation-identity). For the same pattern with state data, see [Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives) and [Optional Reads](/docs/data-and-queries/query-option#nested-option).",
        },
      ],
    },
  ],
})

export const dynamicFamilyViews: PublishedLesson = {
  lesson,
  examples: [
    {
      title: "Read member status under Watching",
      summary: "Send SetDocuments to change the keys and inspect the watchers under Watching.",
      chart: first.WorkspaceChart,
      sourceCode: sources.views01,
    },
    {
      title: "Distinguish paused vs. empty with Query.option",
      summary: "Send Pause and Resume, then SetDocuments to open guide and spec again.",
      chart: second.WorkspaceChart,
      sourceCode: sources.views02,
    },
  ].map((example, index) => ({
    ...example,
    id: prefix + "-0" + (index + 1),
    lessonId: lesson.id,
    lessonAnchor: "beat-" + (index + 1),
    title: lesson.title + " · " + example.title,
    filename: prefix + ".ts",
    mode: "browser",
  })),
}
