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
  deck: "Inspect a live state machine and try a different outcome from a past step.",
  summary:
    "Pin a step on Ticket T-42, see how missing history affects the inspector, and compare a simulation fork with the live ticket.",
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
      heading: "Who had the ticket at #2?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Pin #2, when Sam took the ticket. Choose Assign (Ada) to advance the live ticket to #5. Fork at #2 and try Resolve.",
        },
        {
          _tag: "Explorable",
          ...explorerWorkbench,
          outcome:
            "Pinning #2 keeps Sam Rivera in the inspector while Assign (Ada) changes the live ticket. Withholding the predecessor leaves #1 selectable but omits it from the comparison, so facet changes are unknown. Resolving the fork at #2 closes the simulated ticket with Sam as the assignee.",
        },
      ],
    },
    {
      id: "inspector-and-boundaries",
      heading: "State, Diff, and JSON views across retention boundaries",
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
          text: "In Workbench, `k`, `j`, and `Home` move through the timeline while keeping State, Diff, or JSON active (dismissing Lint back to the underlying view). Selecting a row explicitly, previewing a step, or releasing the scrubber below the live head switches to Diff. Click a state or transition to open Anatomy without moving the cursor.",
        },
        {
          _tag: "Paragraph",
          text: 'The Lint tab shows chart diagnostics when the host supplies them. In the Ticket Workbench it reads "No lint results supplied."',
        },
        {
          _tag: "Paragraph",
          text: "Diff compares a step with the row immediately before it. At #1, or when retention has removed that row, `ReadModel.projectInspection` sets `views.step.result.predecessorAvailable` to `false`. The list of facet changes is empty because the comparison is unavailable. Try withholding #1 from the diff at #2 above. You can still select #1.",
        },
        {
          _tag: "Paragraph",
          text: "If pruning removes the pinned step itself, Workbench releases the pin, returns to `FollowingHead`, and tells you that history was truncated.",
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
      heading: "Send to live or fork a simulation",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'In Workbench, press `s` to open `EventControls`. Check the heading, "Targets LIVE head (#N)", before you choose "Send to live". Even with #2 pinned, a handled command advances the live ticket. The inspector stays at #2.',
        },
        {
          _tag: "Paragraph",
          text: "Choose Fork Here to try a different command at #2. Workbench passes the decoded snapshot to `Scrubber.createForkSession` and opens the fork beside the live head. `Scrubber.sendToFork` advances only the simulation. `Scrubber.compareFork` shows where active states, status, and facet values differ.",
        },
        {
          _tag: "Paragraph",
          text: "A fork needs the executable state machine for that revision. A document from `ReadModel.exportStatechart` can describe a diagram and help you inspect rows, but it cannot run transitions.",
        },
        {
          _tag: "Paragraph",
          text: "When `Simulator.fromSnapshot` creates a fork, relative timers start with their full durations at the fork's virtual time. Absolute timers resolve to UTC deadlines.",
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

  const branch = yield* Simulator.fromSnapshot(TicketChart, pinned)
  const resolved = Result.getOrThrow(
    branch.send(Resolve.make({ summary: "Fixed on fork" })),
  )

  const head = yield* ticket.snapshot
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
      heading: "How Workbench follows your cursor",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Workbench runs its own state machine, `WorkbenchChart.chart`, in memory. Five regions run in parallel. `Selection` tracks your place in the timeline, and `Availability` decides when you can move. `DiagramView` tracks focus, `DiagramPaint` chooses what to highlight, and `Inspector` remembers your tab.",
        },
        {
          _tag: "Paragraph",
          text: "Press `k` twice while the first step is loading. Workbench counts the second press from the pending step and interrupts the first read. Your last selection stays visible until the new row arrives.",
        },
        {
          _tag: "Paragraph",
          text: "For long histories, `MacrostepList` mounts at most 100 rows at a time and requests more as you scroll. An ELK worker lays out the diagram. Workbench checks the generation of each result so an older layout cannot replace a newer one.",
        },
        {
          _tag: "Paragraph",
          text: 'If Workbench cannot read or project the selected step (`ReadModelProjectionError`), it keeps the timeline and shows "Cannot show this step". You can select another row. If the snapshot is readable but the rules no longer match, you see "Rules unavailable for this step".',
        },
        {
          _tag: "Paragraph",
          text: 'A failed history refresh or an invalid window of rows can leave the previous page on screen with a "Stale" notice. Navigation requires `Availability` to be `Ready`. You can still inspect the displayed data after `OwnerDeposed`.',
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
          text: "Try the shortcuts in [Ticket Workbench](/workbench?scenario=ticket). For read-only queries against SQL and IndexedDB, see [Committed Inspection & Provenance](/docs/observability/committed-inspection-and-provenance).",
        },
      ],
    },
  ],
})
