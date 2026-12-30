import { historyLab, readersLab } from "../../demos/clientReads/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { TicketChart } from "./charts/ticket.js"
import { paragraph } from "./page.js"
import { sources } from "./sources.js"

const declarations = sources.ticket.slice(
  sources.ticket.indexOf("export const Assign ="),
  sources.ticket.indexOf("export const assignment ="),
)
const birth = `export const birth = Effect.gen(function* () {
  const client = (yield* TicketChart.client)(Statechart.id("42"))
  const before = yield* Effect.result(client.snapshot)
  const history = yield* client.timeline()
  const early = yield* client.send.Assign({ assignee: "Mina" })
  yield* client.start()
  return { before, history, early }
}).pipe(Effect.provide(live), Effect.scoped)`
const confirm = `  const receipt = yield* writer.send.AddNote({ text: "Call after lunch" })
  return yield* view.read("owner", {
    after: receipt.position,
    positioned: true,
  })`

const { lesson } = defineLesson({
  id: "run-and-observe/client-reads-and-timeline",
  title: "Client Reads & Timeline",
  pageLayout: "reference",
  examplePrefix: "client-reads-and-timeline",
  beats: [],
  exercises: [],
  deck: "Mina adds a private note to a ticket. The trusted client sees another commit. The customer’s View still says Mina and emits nothing. How do you confirm the write?",
  summary:
    "Compare live reads with retained history, confirm a write across handles and recover a driver stream when its cursor falls behind.",
  keywords: [
    "snapshot",
    "cursor",
    "receipt",
    "causal floor",
    "timeline",
    "history",
    "retention",
    "positioned",
    "owner",
  ],
  symbols: [
    "Statechart.id",
    "client.start",
    "client.snapshot",
    "client.read",
    "client.observe",
    "client.changes",
    "client.awaitPresent",
    "client.awaitTerminal",
    "client.timeline",
    "View.make",
    "View.client",
    "view.read",
    "view.observe",
    "resourceLedger",
    "observeLedger",
  ],
  diagnostics: [
    "InstanceNotStarted",
    "InstanceEnded",
    "InstanceParked",
    "ChangesHistoryGap",
    "PositionMismatch",
    "EndedBeforePresence",
    "EventRefused",
    "InputMismatch",
    "ViewRefused",
    "UnknownView",
    "InvalidView",
    "StepDefect",
  ],
  proseSections: [
    {
      id: "birth",
      headingAlias: "beat-1",
      heading: "Before start()",
      blocks: [
        paragraph(
          'If you’re in the same process as the engine and trusted to inspect the whole state machine, bind a client with `(yield* TicketChart.client)(Statechart.id("42"))`. That registers the declaration and hands you a handle. It doesn’t create or start an instance.',
        ),
        paragraph(
          "Try reading `Ticket/42` before `client.start()`. Observation never starts a state machine. You can still ask for its history.",
        ),
        {
          _tag: "Table",
          headers: ["Before start()", "What you get"],
          rows: [
            [
              "`client.snapshot`, `client.read(selection)`, `client.changes` or `client.observe(selection)`",
              "The read or stream fails with `InstanceNotStarted`.",
            ],
            [
              "`client.awaitPresent`, `client.awaitTerminal`, `view.read` or `view.observe`",
              "These fail with `InstanceNotStarted` too. They don’t wait for birth.",
            ],
            ["`client.timeline()`", "`{ entries: [] }`. Reading history never wakes the instance."],
          ],
        },
        paragraph(
          'Sending a command depends on whether you declared `input` in `Statechart.make`. Ticket declares `input` even though its only field, `subject`, is optional. An awaited `client.send.Assign` returns `{ outcome: "NotStarted" }`. A discarded send (`{ discard: true }`) or a View send fails with `InstanceNotStarted`. Nothing commits.',
        ),
        paragraph(
          "Leave `input` out altogether and the first command can start the instance at `#1` and run at `#2`. On Ticket, call `client.start()` explicitly. You get `Started` at `#1`. Start again with the same encoded input and you get `AlreadyStarted`. Different input fails with `InputMismatch`.",
        ),
        {
          _tag: "Code",
          filename: "ticket-birth.ts",
          language: "ts",
          foldLabel: "Ticket and startup",
          excerpt: birth,
          code: `import { Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Effect, Layer, Option, Schema } from "effect"

${declarations}
export const live = TicketChart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

${birth}`,
        },
        paragraph(
          "[Open the Ticket declaration in the Playground](/playground?example=client-reads-and-timeline-01).",
        ),
      ],
    },
    {
      id: "trusted-vs-view",
      headingAlias: "beat-2",
      heading: "Trusted client reads and scoped Views",
      blocks: [
        paragraph(
          "Try Assign before Start. Then start the ticket and try Resolve while it’s unassigned. Assign Mina, send AddNote through the agent’s View and compare the streams at `#3`. Confirm the receipt before you resolve the ticket.",
        ),
        readersLab,
        paragraph(
          "A handled command returns `Handled` with a `position` containing `{ chart, instance, seq }`. If no rule handles the command, the client returns `Refused` and a View send fails with `EventRefused`. Neither advances `seq` or writes a timeline row.",
        ),
        { _tag: "Subheading", text: "What do you need to read?" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`client.snapshot`",
              detail:
                "fetches the current immutable `Snapshot.Frame` once. You get every active state, state-scoped fields (private notes and all), work records and history.",
            },
            {
              lead: "`client.read(selection)`",
              detail:
                "evaluates a selection against the current frame. The outer `None` means the anchor state or guard is inactive. If you select `Assigned.note`, `Some(None)` means the ticket is assigned and the note is empty.",
            },
            {
              lead: "`client.changes`",
              detail:
                "streams the current frame first, then each committed macrostep in sequence order. It unwraps `{ cursor, snapshot }` into bare frames and takes no `after` option.",
            },
            {
              lead: "`client.observe(owner)`",
              detail:
                'applies `Selection.option(owner, frame)` to each frame. It doesn’t deduplicate. You get `Some("Mina")` at `#2` and `Some("Mina")` again at `#3`.',
            },
          ],
        },
        paragraph(
          "Use `client.awaitPresent(TicketChart.at(Assigned))` when you need a frame where `Assigned` is active. See [Selections & Perspectives](/docs/run-and-observe/selections-and-perspectives) for what that proves. To wait for the final frame, use `client.awaitTerminal`.",
        ),
        paragraph(
          "After `Done`, `Error`, `Escalated`, `Interrupted` or `Cancelled`, `client.snapshot` still returns the final frame. A fresh `client.changes` emits it and ends. A fresh send fails with `InstanceEnded`.",
        ),
        paragraph(
          "Resource grants and queues can change between commits without advancing `seq`. Pass `Chart.resource(site).ledger` to `client.read` or `client.observe` and Motive uses `driver.resourceLedger` or `driver.observeLedger` automatically. Adapters can share a subscription with `observeLedger(client)` from `@radiantops/motive/driver`.",
        ),
        { _tag: "Subheading", text: "How do you confirm a private write?" },
        paragraph(
          'Give the customer a View exposing only `owner`. Bind it locally with `yield* View.client(surface, "42")` or serve the same surface over [Views & RPC](/docs/views-and-rpc/overview). With `ViewRpc` the server evaluates the selection. Only the encoded `None` or `Some` value crosses the wire as the projection. `Assigned.note` stays on the host. In the resident browser engine, tabs receive snapshots from the SharedWorker and run `View.client` locally.',
        ),
        paragraph(
          '`view.observe("owner")` starts at the current state. It skips consecutive values with identical canonical encodings. The note at `#3` leaves `"Mina"` unchanged. When `Resolve` commits at `#4`, the stream emits `None` and completes. [Inspect the owner selection in the Playground](/playground?example=client-reads-and-timeline-02).',
        ),
        paragraph(
          "Don’t wait for a View emission to confirm a write that only changes private fields. Pass the writer’s receipt to a positioned read.",
        ),
        {
          _tag: "Code",
          filename: "ticket-owner.ts",
          language: "ts",
          foldLabel: "Owner View and writer",
          excerpt: confirm.replace(/^  /gmu, ""),
          code: `import { Query, Statechart, View } from "@radiantops/motive"
import { Effect, Schema } from "effect"
import { AddNote, Assigned, TicketChart, live } from "./ticket-birth.js"

const owner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
const surface = View.make(TicketChart).withView("owner", owner, {
  schema: Schema.String,
  error: Schema.Never,
})

export const observeOwner = Effect.gen(function* () {
  const view = yield* View.client(surface, "42")
  return view.observe("owner", { positioned: true })
})

export const confirmNote = Effect.gen(function* () {
  const client = (yield* TicketChart.client)(Statechart.id("42"))
  const view = yield* View.client(surface, "42")
  const writer = yield* View.client(surface.withSend(AddNote), "42")
  yield* client.start()
  yield* client.send.Assign({ assignee: "Mina" })
${confirm}
}).pipe(Effect.provide(live), Effect.scoped)`,
        },
        paragraph(
          'On `view.read` and `view.observe`, `after` is an inclusive causal floor. A position at `#3` means “wait until at least `#3`.” If you’re already at `#4`, you get the current value. With `positioned: true` you get `{ value, position }`, so you can distinguish `Some("Mina")` at `#3` from the same value at `#2`.',
        ),
        paragraph(
          "A View handle remembers the highest position its own sends acknowledged and applies that floor to subsequent reads. Pass `after` explicitly when a different handle performed the write. Try a position for another ticket, or a position past the final commit, to see `PositionMismatch`.",
        ),
      ],
    },
    {
      id: "coordinates",
      headingAlias: "beat-3",
      heading: "Driver cursors, timeline pages and gap recovery",
      blocks: [
        paragraph(
          "This ticket starts assigned to Mina at `#2`. We use `StatechartEngine.layerMemoryWith({ timelineRetention: 2 })` so you can see what happens when old steps drop out of history. Resume from `#1`, then add a note. Even though `#1` is gone, memory can still deliver `#2`. Add another note and resume again. Now the next step you need is gone too.",
        ),
        historyLab,
        paragraph(
          "Watch what `after` means at each layer. A driver cursor tracks what you’ve already consumed. A View position says how current the answer needs to be.",
        ),
        {
          _tag: "Table",
          headers: ["Request", "What happens at #2"],
          rows: [
            [
              "`driver.changes` with `after: { seq: 2 }`",
              "Exclusive. Skip `#2` and resume at `#3`. If `#2` is still the running head, wait.",
            ],
            [
              "`client.timeline` with `fromSeq: 2`",
              "Inclusive. Start with `#2` or the oldest retained step if it’s later.",
            ],
            [
              "`view.read` or `view.observe` with `after: position` at `#2`",
              "Inclusive floor. Read the current value once `seq >= 2`. There’s no historical replay.",
            ],
          ],
        },
        { _tag: "Subheading", text: "When the cursor falls behind" },
        paragraph(
          "Use `Engine.Driver.changes` from `@radiantops/motive/driver` to resume. If retention has removed the history you need, you get `ChangesHistoryGap` with `expected` and `observed`. A future or invalid cursor can give the same error. So can overflowing a slow in-memory subscriber’s 128-frame live queue.",
        ),
        paragraph(
          "Try a future cursor, then choose Recover. Rebuild from `driver.snapshot` and subscribe strictly after its `seq`. Add another note to see the first new commit arrive. If history moves past you again while you’re rebuilding, repeat the recovery.",
        ),
        {
          _tag: "Code",
          filename: "resume-ticket.ts",
          language: "ts",
          expand: true,
          code: `import type { Engine } from "@radiantops/motive/driver"
import { Effect, Stream } from "effect"

export function resubscribe(driver: Engine.Driver, chart: string, id: string) {
  return Stream.unwrap(Effect.gen(function* () {
    const current = yield* driver.snapshot(chart, id)
    const later = driver.changes(chart, id, { after: { seq: current.seq } })
    return Stream.concat(
      Stream.succeed(current),
      Stream.map(later, (change) => change.snapshot),
    )
  }))
}`,
        },
        { _tag: "Subheading", text: "Paging retained steps" },
        paragraph(
          "Start at `fromSeq: 1` with `limit: 1`. Follow `page.next` until you get `{ entries: [] }`. Every full page sets `next` to the last row’s `seq + 1`, even when you just read the head. That’s why the last request can come back empty.",
        ),
        paragraph(
          "By default, `fromSeq` is `1` and `limit` is `100` (maximum `1,000`). Each row includes `seq`, `occurredAt`, the event, provenance, an encoded snapshot and a microstep trace. The optional `rules` digest identifies the rules behind the trace. Even when live reads fail with `InstanceParked`, `client.timeline()` stays readable.",
        ),
        paragraph(
          "[Open the positioned read and timeline request in the Playground](/playground?example=client-reads-and-timeline-03).",
        ),
      ],
    },
    {
      id: "diagnostics",
      heading: "Read and cursor failures at a glance",
      blocks: [
        {
          _tag: "Table",
          headers: ["Failure", "What to check"],
          rows: [
            [
              "`InstanceNotStarted`",
              "Start the instance before a live read, discarded send or View send. An awaited client send can return `NotStarted`.",
            ],
            ["`InstanceEnded`", "A fresh send reached a terminal instance. Read the final snapshot."],
            [
              "`InstanceParked`",
              "Live reads are blocked. Inspect `client.timeline()` and the incident before redriving.",
            ],
            [
              "`ChangesHistoryGap`",
              "The driver can’t resume continuously. Take a snapshot and reopen `changes` after its `seq`.",
            ],
            [
              "`PositionMismatch`",
              "Check the chart, instance and sequence passed to the View. A floor beyond termination fails, as does a unary read that exceeds `readAfterTimeoutMillis` (30 seconds by default).",
            ],
            [
              "`EndedBeforePresence`",
              "The stream ended before `client.awaitPresent` found the perspective. Inspect the terminal frame.",
            ],
            [
              "`ViewRefused`",
              "The driver reports an authorization refusal. Handle the View’s decoded error on the client.",
            ],
            [
              "`UnknownView` or `InvalidView`",
              "Check the View name, surface, authorization result and codecs used for the read or stream.",
            ],
            [
              "`StepDefect`",
              'During timeline export, `phase: "Export"` points to encoding. Check the failing step’s codecs.',
            ],
          ],
        },
      ],
    },
  ],
})

export const clientReads: PublishedLesson = {
  lesson,
  examples: (
    [
      ["Reads and commands before start()", "Read the ticket before starting it, then assign Mina."],
      [
        "Private updates and deduplicated View streams",
        "Watch the owner while an agent adds a private note.",
      ],
      [
        "Timeline paging and positioned View reads",
        "Confirm a private write and page through the ticket’s history.",
      ],
    ] as const
  ).map(([title, summary], index) => {
    const id = "client-reads-and-timeline-0" + (index + 1)
    return {
      id,
      title: lesson.title + " · " + title,
      summary,
      filename: id + ".ts",
      lessonId: lesson.id,
      mode: "browser",
      chart: TicketChart,
      sourceCode: sources.ticket,
    }
  }),
}
