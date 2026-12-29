import { Simulator, Selection } from "@radiantops/motive"
import { Option } from "effect"
import { observed, readout, valueOf } from "../runtime.js"
import { commands, simulation } from "./lab.js"
import * as flat from "./charts/ticket.js"
import * as deep from "./charts/ticketHistory.js"
import { defineLesson, demonstration } from "../authoring.js"
import { sources } from "./sources.js"

const actions = commands("Assign", "Pause", "Resume")
const simple = simulation(
  Simulator.make(flat.TicketChart),
  actions,
  (run, id) =>
    run.send(
      id === "Assign"
        ? flat.Assign.make({ assignee: "Ada" })
        : id === "Pause"
          ? flat.Pause.make({})
          : flat.Resume.make({}),
    ),
  ({ snapshot }) => [
    readout("Assigned.assignee", Option.getOrUndefined(snapshot.at(flat.Assigned))?.assignee ?? "absent"),
  ],
)
const history = simulation(
  Simulator.make(deep.TicketChart),
  actions,
  (run, id) =>
    run.send(
      id === "Assign"
        ? deep.Assign.make({ assignee: "Ada" })
        : id === "Pause"
          ? deep.Pause.make({})
          : deep.Resume.make({}),
    ),
  ({ snapshot }) => [
    readout(
      "Assigned.assignee",
      Option.getOrElse(Selection.option(deep.owner, snapshot), () => "absent"),
    ),
  ],
)

export const honestComparison = defineLesson({
  id: "understand/honest-comparison",
  title: "Comparing Motive, Effect & XState",
  examplePrefix: "honest-comparison",
  deck: "Put Motive side by side with a flat Effect reducer, effect/workflow, and XState v5 on the same pause-and-resume Ticket.",
  summary:
    "See where a plain tagged union is enough, and where state-scoped data and DeepHistory pay for themselves.",
  keywords: ["Ticket", "Effect Machine", "workflow", "XState", "history"],
  symbols: [
    "State.DeepHistory",
    "Query.gen",
    "Schema.TaggedUnion",
    "Match.exhaustive",
    "Workflow.make",
    "Activity.make",
  ],
  diagnostics: [],
  beats: [
    {
      source: sources.ticket,
      focus: ["on(Resume, Open)"],
      title: "Resume to Open drops the previous assignee",
      body: "Click `Assign`, `Pause`, then `Resume`. Because `Resume` targets `Open`, the previous `Assigned` state and its `assignee` field are discarded.",
      ...demonstration(flat.TicketChart, simple),
    },
    {
      source: sources.ticketHistory,
      focus: ["State.DeepHistory"],
      title: "Resume via DeepHistory restores Assigned and its data",
      body: "Run `Assign`, `Pause`, and `Resume` again. `Assigned.assignee` is absent while `Paused`, and `State.DeepHistory` restores `Assigned` with `Ada` on `Resume`.",
      ...demonstration(deep.TicketChart, history),
    },
  ],
  proseSections: [
    {
      id: "effect",
      heading: "Flat Effect reducers and effect/workflow",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A plain reducer built from `Schema.TaggedUnion` and `Match.exhaustive` is often all you need when a single flat union captures every legal state. Here, `Paused` explicitly wraps the prior `Working` union and type narrowing gives you `assignee`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "effect-machine.ts",
          code: `import { Match, Schema } from "effect"

const Working = Schema.TaggedUnion({
  Open: {}, Assigned: { assignee: Schema.String },
})
const Paused = Schema.TaggedStruct("Paused", { saved: Working })
type Ticket = typeof Working.Type | typeof Paused.Type
const Command = Schema.TaggedUnion({
  Assign: { assignee: Schema.String }, Pause: {}, Resume: {},
})
export function step(ticket: Ticket, event: typeof Command.Type): Ticket {
  return Match.value(event).pipe(
    Match.tag("Assign", ({ assignee }) => ticket._tag === "Open"
      ? Working.cases.Assigned.make({ assignee }) : ticket),
    Match.tag("Pause", () => ticket._tag === "Paused"
      ? ticket : Paused.make({ saved: ticket })),
    Match.tag("Resume", () => ticket._tag === "Paused" ? ticket.saved : ticket),
    Match.exhaustive,
  )
}`,
        },
        {
          _tag: "Paragraph",
          text: "Use `effect/workflow` when the logic is a sequential durable procedure with step replay and an idempotent request key. Adding an open-ended human pause/resume loop requires explicit durable waits and signals.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "workflow.ts",
          code: `import { Effect, Schema } from "effect"
import { Activity, Workflow } from "effect/workflow"

export const AssignTicket = Workflow.make("AssignTicket", {
  payload: { ticket: Schema.String, assignee: Schema.String, request: Schema.String },
  idempotencyKey: ({ request }) => request,
  success: Schema.String,
})

export const live = (
  assign: (ticket: string, assignee: string, request: string) => Effect.Effect<string>,
) => AssignTicket.toLayer(({ ticket, assignee, request }) =>
  Effect.gen(function* () {
    return yield* Activity.make({
      name: "RecordAssignment",
      success: Schema.String,
      execute: assign(ticket, assignee, request),
    })
  }),
)`,
        },
        {
          _tag: "Table",
          headers: ["Dimension", "Flat Effect reducer", "effect/workflow", "Motive 0.1.2"],
          rows: [
            [
              "Control flow",
              "Single tagged union and reducer",
              "Sequential Effect steps and durable suspension",
              "Hierarchical states, parallel regions, and history",
            ],
            [
              "Reading scoped data",
              "Narrow the union tag",
              "Return or persist a step result",
              "Anchor a selection at `Assigned`",
            ],
            [
              "Execution",
              "Build your own event loop and persistence",
              "Provide a `WorkflowEngine` and execution Layer",
              "Register the chart with a `StatechartEngine`",
            ],
            [
              "Recovery and hosting",
              "Persist state and coordinate concurrency yourself",
              "Use `ClusterWorkflowEngine` with a durable store",
              "Cluster + SQL, Browser SharedWorker + IndexedDB, or Memory; optional `@radiantops/motive-alchemy` hosting",
            ],
            [
              "Learning surface",
              "`Schema` and `Match`",
              "Replay semantics, activities, and waits",
              "State-scoped data, rules, selections, and drivers",
            ],
          ],
        },
      ],
    },
    {
      id: "xstate",
      heading: "XState v5",
      blocks: [
        {
          _tag: "Paragraph",
          text: "XState v5 is a strong choice if your team already uses actors, Stately tooling, or its framework adapters. It supports nested states, parallel regions, and deep history; because actor context is shared across states, you manage clearing or narrowing state-specific fields yourself (for example via a discriminated union in context).",
        },
        {
          _tag: "Table",
          headers: ["Dimension", "XState v5", "Motive 0.1.2"],
          rows: [
            [
              "Pause and resume",
              "History restores state paths; context updates use `assign`.",
              "History restores state-scoped data; selections check active paths.",
            ],
            [
              "Effect integration",
              "Invoke actors and bridge services at the boundary.",
              "Native Effect `Schema`, Layers, typed Activities, and `Cause`.",
            ],
            [
              "Recovery",
              "Serialize actor snapshots into your own store and lock scheme.",
              "Built-in Cluster + SQL checkpoints and Browser SharedWorker + IndexedDB.",
            ],
            [
              "Hosting",
              "Wire your own server, storage, and RPC transport.",
              "Optional `@radiantops/motive-alchemy` hosting wires storage, RPC, and auth.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For a lightweight client-only widget, weigh XState's ecosystem against adopting Effect and Motive. Keep server packages out of browser bundles by importing only browser-safe subpaths.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Click `Assign`, `Pause`, then `Resume`.",
      expected: "`Assigned.assignee` returns `Ada` after `Resume`.",
      check: (s) =>
        observed(s, "Pause", "Handled") &&
        observed(s, "Resume", "Handled") &&
        valueOf(s, "Assigned.assignee") === "Ada",
    },
  ],
})
