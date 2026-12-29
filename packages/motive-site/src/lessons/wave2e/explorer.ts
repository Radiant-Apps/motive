import { explorerWorkbench } from "../../demos/ExplorerExplorable.js"
import { defineLesson } from "../authoring.js"

export const explorer = defineLesson({
  id: "observability/explorer",
  title: "Explorer",
  pageLayout: "hub",
  companionScenario: "ticket",
  examplePrefix: "explorer",
  beats: [],
  exercises: [],
  deck: "Inspect a live state machine with synchronized diagrams, time-travel pinning, honest retention diffs, and side-effect-free simulation forks.",
  summary:
    "Pin a retained step on Ticket T-42 while live commits continue, check State/Diff/JSON views across a missing predecessor boundary, and fork an isolated Simulator branch without touching live state.",
  keywords: ["Workbench", "Explorer", "pin", "scrubber", "diff", "predecessor", "fork", "ELK", "shortcuts"],
  symbols: [
    "WorkbenchChart",
    "ReadModel.exportStatechart",
    "ReadModel.projectStatechart",
    "ReadModel.inspectStepRow",
    "ReadModel.projectInspection",
    "DiagramModel.buildSemanticIndex",
    "DiagramModel.projectSelectedSignals",
    "Scrubber.createForkSession",
    "Scrubber.sendToFork",
    "Scrubber.compareFork",
    "Simulator.fromSnapshot",
  ],
  diagnostics: ["ReadModelProjectionError", "RowResolutionError", "ForkCreationError"],
  proseSections: [
    {
      id: "pin-inspect-fork",
      heading: "Pin a step, inspect the diff, and fork safely",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Open [Ticket in the Workbench](/workbench?scenario=ticket). On your first visit, T-42 is at #4. It started Unassigned at #1, took Assign to Sam Rivera at #2, then Pause at #3. Resume at #4 restored Sam from deep history.",
        },
        {
          _tag: "Paragraph",
          text: "While you follow the head (LIVE), every commit updates the diagram, timeline, and inspector. Pin #2 below and try Reassign (Ada), an extra command in this example. The live head advances to #5 while you stay at #2, now three steps back. Drop the predecessor to see what the diff can still tell you, then fork from #2 to try Resolve.",
        },
        {
          _tag: "Explorable",
          ...explorerWorkbench,
          outcome:
            "Pinning #2 on Ticket T-42 keeps the State, Diff, and JSON inspector anchored while live commands advance the head. Removing the #1 predecessor marks facet changes unavailable instead of showing an empty diff. Forking from #2 runs Resolve in an isolated Simulator without changing the live instance.",
        },
      ],
    },
    {
      id: "inspector-and-boundaries",
      heading: "State, Diff, and JSON views and missing predecessors",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`ReadModel.projectInspection` turns one validated step row and a chart read model into three synchronized views without waking an instance or consulting a wall clock.",
        },
        {
          _tag: "Table",
          headers: ["Tab", "Projection field", "What it proves"],
          rows: [
            [
              "State",
              "`views.now`",
              "Active state tree, owner data, mounted families (distinguishing an empty mounted family from an inactive one), child generations, and armed timers. Timer countdowns appear only when the coherent live head holds the same activation.",
            ],
            [
              "Diff",
              "`views.step`",
              "Trigger cause, candidate rules in document order, microstep exits, transitions, entries, planned effects, and facet changes against the exact `seq - 1` predecessor.",
            ],
            ["JSON", "`views.json`", "Verbatim canonical snapshot JSON for the selected sequence."],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Selecting, scrubbing, or releasing a retained step switches the inspector to Diff automatically. Clicking any state or transition opens the Anatomy overlay above the tabs without moving your timeline cursor, and the local Lint tab shows static style diagnostics for the chart.",
        },
        {
          _tag: "Paragraph",
          text: 'Diffing facets requires the exact `seq - 1` row. At step #1, or whenever retention pruning removes the predecessor of a pinned step, `ReadModel.projectInspection` sets `views.step.result.predecessorAvailable` to `false` and returns no facet diffs. The UI renders "Exact predecessor unavailable. Facet changes cannot be determined." instead of pretending nothing changed. If pruning passes the pinned sequence itself, Workbench drops the pin and returns to `FollowingHead` with a truncation notice.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "explorer-project.ts",
          caption:
            "Project a pinned step with and without its predecessor row, then resolve diagram signals from the same chart read model.",
          code: `import { Statechart, StatechartEngine } from "@radiantops/motive"
import { DiagramModel, ReadModel } from "@radiantops/motive-ui"
import { DateTime, Effect, Layer, Result } from "effect"
import { TicketChart } from "./ticketChart.js"

const live = TicketChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemoryWith({ trace: true })),
)

export const inspectPinnedStep = Effect.gen(function* () {
  const id = Statechart.id("T-42")
  const ticket = (yield* TicketChart.client)(id)
  yield* ticket.start({ ticketId: "T-42" })
  yield* ticket.send.Assign({ assignee: "Sam Rivera" })
  yield* ticket.send.Pause({ reason: "Waiting for a reply" })
  yield* ticket.send.Resume()

  const target = { chartName: TicketChart.name, instanceId: id }
  const rows = (yield* ticket.timeline()).entries.map((row) =>
    ReadModel.inspectStepRow(target, row),
  )
  const model = ReadModel.projectStatechart(TicketChart)
  const selected = rows[1]!
  const referenceTime = DateTime.makeUnsafe(selected.occurredAt)

  const withDiff = Result.getOrThrow(
    ReadModel.projectInspection({
      model,
      selected,
      predecessor: rows[0],
      armingRows: [],
      referenceTime,
    }),
  )
  const atBoundary = Result.getOrThrow(
    ReadModel.projectInspection({
      model,
      selected,
      armingRows: [],
      referenceTime,
    }),
  )
  const index = Result.getOrThrow(DiagramModel.buildSemanticIndex(model))
  const signals = Result.getOrThrow(
    DiagramModel.projectSelectedSignals(index, withDiff.selected),
  )

  return {
    diffAvailable: withDiff.views.step.result.predecessorAvailable,
    changes: withDiff.views.step.result.dataChanges,
    boundaryAvailable: atBoundary.views.step.result.predecessorAvailable,
    activeStates: signals.active.map((item) => item.value),
  }
}).pipe(Effect.provide(live), Effect.scoped)`,
        },
      ],
    },
    {
      id: "live-sends-and-forks",
      heading: "Sending from a pinned past vs. forking a simulation",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Manual sends never target a historical step. Pressing `s` opens `EventControls` with the header "Targets LIVE head (#N)" and a "Send to live" button. Dispatching an accepted event while pinned at #2 commits to the live instance, advances the head, and leaves your pinned view and scroll position intact.',
        },
        {
          _tag: "Paragraph",
          text: 'To test a different command from #2, choose Fork Here. Workbench passes the decoded snapshot for #2 to `Scrubber.createForkSession` (built on `Simulator.fromSnapshot`), opens a side-by-side `ForkPanel` against the live head, and labels the fork form "Simulation only · live is unchanged". `Scrubber.sendToFork` steps only the immutable `Simulator` and runs `Scrubber.compareFork` against the latest live frame so you can compare active states, terminal status, and facet diffs without running live activities or touching storage.',
        },
        {
          _tag: "Paragraph",
          text: "Two constraints apply to forks. First, forking requires the executable chart for that revision. An exported `ReadModel.exportStatechart` document can render diagrams and inspect rows, but it cannot execute transitions. Second, `Simulator.fromSnapshot` restarts virtual timer durations from their full bindings at the fork instant. It does not preserve the remaining wall-clock time from a live runner.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "explorer-fork.ts",
          caption:
            "Fork an isolated simulation from a pinned snapshot while the live instance moves ahead.",
          code: `import { Simulator, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Result } from "effect"
import { Resolve, TicketChart } from "./ticketChart.js"

const live = TicketChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)

export const forkFromPin = Effect.gen(function* () {
  const ticket = (yield* TicketChart.client)(Statechart.id("T-42"))
  yield* ticket.start({ ticketId: "T-42" })
  yield* ticket.send.Assign({ assignee: "Sam Rivera" })
  const pinned = yield* ticket.snapshot

  // Live commits continue independently of the pinned snapshot.
  yield* ticket.send.Pause({ reason: "Waiting for a reply" })
  yield* ticket.send.Resume()
  const head = yield* ticket.snapshot

  const branch = yield* Simulator.fromSnapshot(TicketChart, pinned)
  const resolved = Result.getOrThrow(
    branch.send(Resolve.make({ summary: "Fixed on fork" })),
  )

  return {
    liveSeq: head.seq,
    liveStatus: head._tag,
    forkSeq: resolved.snapshot.seq,
    forkStatus: resolved.snapshot._tag,
  }
}).pipe(Effect.provide(live), Effect.scoped)`,
        },
      ],
    },
    {
      id: "workbench-architecture-and-shortcuts",
      heading: "Workbench state machine, layout generation, and shortcuts",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Workbench runs `WorkbenchChart.chart` in memory with parallel regions for `Selection` (`Unresolved`, `FollowingHead`, `PinnedHistory`, `ScrubbingHistory`, `PlayingHistory`), `Availability` (`CatchingUp`, `Ready`, `Reconnecting`, `OwnerDeposed`), `DiagramView` (`Unfocused`, `Focused`), `DiagramPaint` (`ModelPaint`, `ObservedPaint`), and `Inspector` (`StateMode`, `DiffMode`, `JSONMode`).",
        },
        {
          _tag: "Paragraph",
          text: "Because each region owns its own lifetime, pressing `k` twice while a window read is in flight reenters `Resolving` and interrupts the older `ResolveWindow` activity so only the latest target can land, keeping the last valid pin on screen until the new row arrives. Diagram layouts run in an ELK worker tagged with a monotonic generation counter so stale geometry never overwrites newer structure, and `MacrostepList` virtualizes large diaries to at most 100 mounted rows while requesting scroll windows on demand.",
        },
        {
          _tag: "Paragraph",
          text: "If a refresh races with a concurrent write or a stored row cannot be projected (`ReadModelProjectionError`), `bindWorkbenchChart` holds the last checked page with a Stale notice instead of mixing snapshots and step evidence from different commits. If the snapshot is readable but the rules no longer match, you see “Rules unavailable for this step”. Read-only inspection still works after `OwnerDeposed`, while navigation commands require `Availability` to be `Ready`.",
        },
        {
          _tag: "Table",
          headers: ["Shortcut", "Action"],
          rows: [
            ["`j` / `↓`", "Next step"],
            ["`k` / `↑`", "Previous step"],
            ["`Home`", "Oldest retained step"],
            ["`End`", "Follow live"],
            ["`Enter`", "Select a step"],
            ["`s`", "Send a live event (targets LIVE head even while pinned)"],
            ["`?`", "Show shortcuts"],
            ["`Esc`", "Close the front panel (shortcuts, send controls, or anatomy), then return to live"],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Ready to try the full interactive diagram, virtualized timeline, and browser IndexedDB worker? [Open Ticket in the Workbench](/workbench?scenario=ticket) or see [Committed Inspection & Provenance](/docs/observability/committed-inspection-and-provenance) for read-only SQL and IndexedDB queries.",
        },
      ],
    },
  ],
})
