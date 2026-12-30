import { delivery, perspective } from "../../demos/perspectives/instruments.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { TicketChart } from "./charts/ticket.js"
import { paragraph } from "./page.js"
import { sources } from "./sources.js"

const ticket =
  `import { Guard, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Option, Schema } from "effect"

` + excerpt(sources.ticket, "export const Assign =", "export const surface =")

const proofs = `import { Guard, Query, Selection, type SnapshotOf } from "@radiantops/motive"
import { Option } from "effect"
import { Assigned, Resolved, Ticket, TicketChart, Unassigned } from "./ticket.js"
import { assignment, closedBy, note, owner } from "./ticket.js"

export const banner = assignment.select(
  Query.gen(function* () {
    return { subject: (yield* Ticket).subject, who: (yield* Assigned).assignee }
  }),
)

type Frame = SnapshotOf<typeof TicketChart>

export function readOwner(frame: Frame) {
  return Selection.option(owner, frame)
}

export function readTogether(frame: Frame) {
  if (assignment.isPresent(frame)) {
    return Option.some({ name: owner(frame), rawNote: note(frame), label: banner(frame) })
  }
  return Option.none()
}

// Type checks only. Leave this function uncalled.
export function rejected(frame: Frame) {
  assignment.select(
    // @ts-expect-error StrictReadMustBeProvablyActive<"Resolved", "perspective">
    Query.gen(function* () { return (yield* Resolved).value }),
  )

  TicketChart.when(
    Guard.or(Guard.active(Unassigned), Guard.active(Assigned)),
  ).select(
    // @ts-expect-error StrictReadMustBeProvablyActive<"Assigned", "perspective">
    Query.gen(function* () { return (yield* Assigned).assignee }),
  )

  // @ts-expect-error GuardMustProveActiveState
  TicketChart.when(Guard.inactive(Resolved))

  if (assignment.isPresent(frame)) {
    // @ts-expect-error SnapshotAt for Assigned cannot prove Resolved
    closedBy(frame)
  }
}`

const renderNote = `import type { Statechart } from "@radiantops/motive"
import { ChartUI } from "@radiantops/motive-ui-effect"
import { note, type TicketChart } from "./ticket.js"
${sources.renderNote}
export function notePanel(client: Statechart.Client<typeof TicketChart>) {
  const source = ChartUI.fromClient(client)
  return ChartUI.view({
    name: "TicketNote",
    chart: source,
    reads: { note: source.observe(note) },
    view: (h) => h.p.children(ChartUI.render(h.reads.note, noteCases).text),
  })
}`

const slug = "selections-and-perspectives"
const { lesson } = defineLesson({
  id: "run-and-observe/" + slug,
  title: "Selections & Perspectives",
  examplePrefix: slug,
  pageLayout: "reference",
  beats: [],
  exercises: [],
  deck: "Should the note editor show an empty box, or should it stay out of the way until someone takes the ticket? A selection tells you which.",
  summary:
    "Read Assigned and its parent strictly, distinguish an empty note from an absent assignment, and handle a ticket that ends while you wait.",
  keywords: ["owner", "proof", "optional", "terminal", "authorization", "nested Options"],
  symbols: [
    "chart.at",
    "chart.when",
    "Selection.option",
    "Selection.SnapshotAt",
    "Query.option",
    "Guard.active",
    "client.awaitPresent",
    "ChartUI.render",
  ],
  diagnostics: [
    "StrictReadMustBeProvablyActive",
    "GuardMustProveActiveState",
    "ImpossiblePerspective",
    "EndedBeforePresence",
    "InstanceEnded",
  ],
  proseSections: [
    {
      id: "proof",
      headingAlias: "beat-1",
      heading: "What can you read at Assigned?",
      blocks: [
        paragraph(
          "A `Query` says what you want to read. A **perspective** says when it’s safe to run. Click **Assign Mina** and watch the note change before you’ve written a word.",
        ),
        perspective,
        paragraph(
          "The ticket owns its subject. Only `Assigned` owns an assignee and a note. `Resolved.value` keeps the name of the assignee at resolution.",
        ),
        {
          _tag: "Code",
          filename: "ticket.ts",
          language: "ts",
          code: ticket,
          expand: false,
          foldLabel: "State machine and selections",
        },
        paragraph(
          "Take `yield* Assigned`. Motive tracks that strict read in the type of the query. Anchor it at `TicketChart.at(Assigned)` and call `.select(query)`. Now TypeScript knows that whenever the query runs, both `Assigned` and its parent `Ticket` are active. You can read the subject and the assignee together without checking either one.",
        ),
        paragraph(
          "The proof follows ancestors, all mandatory parallel regions and the only child of a single-child compound. It stops at a choice. Start at `Ticket` instead and the ticket could still be `Unassigned`. Use `Query.option(Assigned)` there.",
        ),
        { _tag: "Subheading", text: "What if you leave out the query?" },
        {
          _tag: "List",
          items: [
            {
              lead: "Leaf:",
              detail:
                "`assignment.select()` gives you the whole `Assigned` instance, including `assignee` and `note`.",
            },
            {
              lead: "Compound:",
              detail:
                "`TicketChart.select()` and `TicketChart.at(Ticket).select()` both give you `{ state, substate }`. Switch on `substate._tag` to cover `Unassigned`, `Assigned` and `Resolved`. A history bookmark never appears here. Add a real child and TypeScript flags an exhaustive switch that missed it.",
            },
            {
              lead: "Parallel:",
              detail: "You get `{ state, substates }`, with one entry per region keyed by its tag.",
            },
          ],
        },
      ],
    },
    {
      id: "calling",
      heading: "Check once or read once",
      blocks: [
        paragraph(
          'For one read, use `Selection.option(owner, frame)`. If the ticket is unassigned, you get `None` and the generator never runs. While Mina has the ticket, you get `Some("Mina")`.',
        ),
        paragraph(
          "For several reads, check `assignment.isPresent(frame)` once. Inside that branch `frame` has type `Selection.SnapshotAt<typeof assignment>`. Call `owner(frame)` directly for a string. The note still has its own `Option`.",
        ),
        paragraph(
          "In `rejected`, TypeScript flags two strict reads at `.select`, an inactivity check at `.when` and a call to `closedBy` with the wrong proof. Remove any `@ts-expect-error` to see the diagnostic.",
        ),
        { _tag: "Code", filename: "perspective-proofs.ts", language: "ts", code: proofs, expand: true },
      ],
    },
    {
      id: "nested-options",
      headingAlias: "beat-2",
      heading: "What does Some(None) mean?",
      blocks: [
        paragraph(
          "Look at `Selection.option(note, frame)` again. The outer `Option` answers “Is Assigned active?” The inner one answers “Is there a note?”",
        ),
        {
          _tag: "Table",
          headers: ["Ticket", "Note selection", "What to show"],
          rows: [
            ["Unassigned", "`None`", "Offer to assign the ticket."],
            ["Mina takes it", "`Some(None)`", "Open an empty note editor."],
            ["Mina adds a note", '`Some(Some("Call after lunch"))`', "Show the text."],
            [
              "Resolved",
              "`None`",
              "Hide the editor. Read the assignee at resolution from `Resolved.value`.",
            ],
          ],
        },
        paragraph(
          "Reach for `Option.flatten` here and both of the first two rows give you `None`. Now you need another read just to decide whether to show the editor. The same split shows up at the parent. While `Ticket` is active, selecting `Query.option(Assigned)` gives you `Some(None)` or `Some(Some(assigned))`.",
        ),
        { _tag: "Subheading", text: "What does a guard prove?" },
        paragraph(
          "In `ticket.ts`, `onDuty` asks for `Assigned` to be active and `Resolved` inactive. `TicketChart.when(guard).select(query)` needs an explicit query. `Guard.and` combines the proofs. With `Guard.or` you keep only what every alternative proves. Both branches in the rejected example prove `Ticket`, but only one proves `Assigned`.",
        ),
        paragraph(
          "Try **Require both** in [the ticket above](#proof). Requiring `Assigned` and `Resolved` together throws `ImpossiblePerspective` as soon as you construct the perspective. Motive checks what the tree permits. To explore which configurations your rules actually reach, use [Model Checking](/docs/run-and-observe/model-checking).",
        ),
      ],
    },
    {
      id: "terminal",
      headingAlias: "beat-3",
      heading: "What if the ticket ends while you wait?",
      blocks: [
        paragraph(
          'On a running client, `yield* client.read(note)` gets the current selection. `client.observe(note)` starts with the current frame and emits on every commit through the terminal frame. Even adding a private note sends `Some("Mina")` again to `client.observe(owner)`. A `View` can suppress unchanged projections. See [Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline) and [Views & RPC](/docs/views-and-rpc/overview).',
        ),
        paragraph(
          "Use `const proof = yield* client.awaitPresent(assignment)` when you need to wait. It watches for `assignment.presence` and gives you the narrowed snapshot itself. If Mina already has the ticket, `owner(proof)` works straight away.",
        ),
        paragraph(
          "After `Resolve`, the final snapshot still contains `Resolved`. The note selection returns `None`. A new wait for `Assigned` fails with `EndedBeforePresence`. A fresh send fails with `InstanceEnded`.",
        ),
        paragraph(
          "Click **Await Assigned**, then **Assign Mina** and **Add note**. Try **Reconnecting**, **Lost** and **ViewRefused** while the ticket is still open. Switch back to **Live** and click **Resolve**. Now try **Await Assigned** and **Resolve** again.",
        ),
        delivery,
      ],
    },
    {
      id: "display",
      heading: "What should the note editor show?",
      blocks: [
        paragraph(
          "The ticket runs in memory. The delivery controls above simulate a connection and pass each result to the real `ChartUI.render`. While reconnecting, you can still see the last note. A refusal hides it immediately.",
        ),
        paragraph(
          "For a local or worker client, create a source with `ChartUI.fromClient(client)`. Register the shared observation provider from `source.observe(note)` in `reads`. An owner label and the note editor can observe different selections on the same client and share one `client.changes` subscription within a registry.",
        ),
        paragraph(
          "Pass `h.reads.note` to `ChartUI.render`. Loading has its own branch. Outside `Assigned`, a successful read calls `absent`. An empty note calls `present` with `Option.none()`. A failure hides the note even if `previousSuccess` still holds it.",
        ),
        {
          _tag: "Code",
          filename: "render-note.ts",
          language: "ts",
          code: renderNote,
          expand: true,
        },
        { _tag: "Subheading", text: "When does a remote view retry?" },
        paragraph(
          "If the connection fails before the first live frame, `ChartUI.render` calls `failure` immediately. Once a frame arrives, `ChartUI.fromView` retries transient failures such as HTTP 503. The nominal delay grows from 500 ms to 5 s, with ±20% jitter. The last value stays visible with `waiting: true`. After 30 seconds without recovery, `Lost` routes the result to `failure` while retries continue.",
        ),
        paragraph(
          'For a typed View RPC handle, pass a schema for RPC and transport errors as `fault` in `ChartUI.fromView(surface, handle, "owner", { fault })`. The handle decodes a wire `ViewRefused` into the View’s declared error. RPC authorization can fail separately with `AccessDenied`. Both hide the value immediately.',
        ),
      ],
    },
    {
      id: "diagnostics",
      heading: "Where does the mistake show up?",
      blocks: [
        {
          _tag: "Table",
          headers: ["Mistake", "Where", "Diagnostic"],
          rows: [
            [
              "Read an unproved sibling or assume one branch of `Guard.or`",
              "TypeScript at `.select`",
              "`StrictReadMustBeProvablyActive`",
            ],
            ["Anchor at a foreign state", "TypeScript at `.at`", "`PerspectiveMustBelongToChart`"],
            ["Read a foreign state", "TypeScript at `.select`", "`ReadMustBelongToChart`"],
            ["Anchor at history", "Types and construction", "`HistoryCannotBeActive`"],
            ["Prove only inactivity", "Types and construction", "`GuardMustProveActiveState`"],
            [
              "Test the root for presence or absence",
              "TypeScript at `.when`",
              "`ActiveGuardIsVacuous` or `InactiveGuardIsImpossible`",
            ],
            [
              "Negate `Guard.active` or `Guard.inactive`",
              "Types and construction",
              "`UseActiveOrInactive`",
            ],
            ["Require exclusive siblings together", "Construction at `.when`", "`ImpossiblePerspective`"],
            [
              "Read `Query.event` from a snapshot selection",
              "TypeScript at `.select`",
              "`QueryEventMustMatchTrigger`",
            ],
            [
              "Call a selection without its proof",
              "TypeScript at the call",
              "Incompatible `Selection.SnapshotAt`",
            ],
            ["Stream ends before a match", "`client.awaitPresent`", "`EndedBeforePresence`"],
            ["Send a fresh command after termination", "`client.send`", "`InstanceEnded`"],
          ],
        },
        {
          _tag: "Table",
          foldLabel: "Runtime checks and interrupted instances",
          headers: ["Read", "What went wrong", "Diagnostic"],
          rows: [
            [
              "`Selection.option`",
              "The selection fails the `Selection.isSelection` brand check.",
              "`SelectionRequired`",
            ],
            ["`Selection.option`", "The snapshot is a plain object.", "`SnapshotRequired`"],
            [
              "`Selection.option`",
              "The frame belongs to another state machine.",
              "`SnapshotMustBelongToChart`",
            ],
            [
              "`Query.evaluateSnapshot`",
              "The reader from `Query.snapshotArgs` has no perspective proof. A strict read reached an inactive state.",
              "`SnapshotStrictReadRequiresActiveState`",
            ],
            [
              "`Query.each(family)`",
              "An interruption can leave the root present after its child family unmounts. Select `Query.option(family)` there for `Some(None)`. Before birth, even the root is absent.",
              "`StrictEachReadRequiresMountedSite`",
            ],
          ],
        },
      ],
    },
  ],
})

export const perspectives: PublishedLesson = {
  lesson,
  examples: (
    [
      ["01", "Strict reads anchored at Assigned", "proof"],
      ["02", "Nested Options distinguish inactive state from missing field", "nested-options"],
      ["03", "Terminal snapshots, awaitPresent, and post-end sends", "terminal"],
    ] as const
  ).map(([number, title, lessonAnchor]) => ({
    id: slug + "-" + number,
    lessonId: lesson.id,
    lessonAnchor,
    title: lesson.title + " · " + title,
    filename: slug + "-" + number + ".ts",
    mode: "browser",
    chart: TicketChart,
    sourceCode: sources.ticket,
    summary: lesson.summary,
  })),
}
