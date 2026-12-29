import { Selection, Simulator, type Snapshot } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { defineLesson, demonstration } from "../authoring.js"
import { action, evidence, experiment, readout, switches, type Execution } from "../runtime.js"
import { OrderChart as flat } from "./charts/orderFlat.js"
import * as parallel from "./charts/orderParallel.js"
import * as reset from "./charts/orderReset.js"
import { sources } from "./sources.js"

function readings(snapshot: Snapshot.Frame, model: typeof parallel | typeof reset) {
  const { Door, Payment } = Option.getOrThrow(Selection.option(model.regions, snapshot))
  return [
    readout("Query.substates(Order)", JSON.stringify({ Door, Payment })),
    readout(
      "Query.substate(Door)",
      Option.getOrThrow(Selection.option(model.door, snapshot))._tag,
      "active",
    ),
    readout(
      "Query.substate(Payment)",
      Option.getOrThrow(Selection.option(model.payment, snapshot))._tag,
      "active",
    ),
  ]
}

function project(run: Execution, model: typeof parallel | typeof reset) {
  const steps = run.trace.at(-1)?.step?.trace ?? []
  const path = (index: number) => run.snapshot.program.nodes[index]!.path
  const winners = steps.flatMap((step) => step.winners.map((edge) => path(edge.source)))
  const exits = steps.flatMap((step) => step.exits.map(path))
  return evidence(
    run,
    Object.keys(model.OrderEvent.cases).map((id) => action(id)),
    [
      ...readings(run.snapshot, model),
      readout("Winning sources", winners.join(", ") || "None"),
      readout("Exited together", exits.join(", ") || "None"),
    ],
  )
}

const independent = experiment(
  () => Effect.runSync(Simulator.make(parallel.OrderChart)),
  (run) => project(run, parallel),
  (run, id) => Result.getOrThrow(run.send(Schema.decodeUnknownSync(parallel.OrderEvent)({ _tag: id }))),
)
const together = experiment(
  () => Effect.runSync(Simulator.make(reset.OrderChart)),
  (run) => project(run, reset),
  (run, id) => Result.getOrThrow(run.send(Schema.decodeUnknownSync(reset.OrderEvent)({ _tag: id }))),
)

export const parallelStates = defineLesson({
  id: "state-modeling/parallel-states",
  title: "Parallel States",
  examplePrefix: "parallel-states",
  deck: "Track independent dimensions in parallel regions instead of multiplying states into every combination.",
  summary: "Split a 4-state locker chart into Door and Payment regions, then reset both in one step.",
  keywords: ["Order", "Door", "Payment", "coactive", "region", "Reset", "atomic commit"],
  symbols: ["State.Parallel", "States.make", "Query.substates", "Query.substate"],
  diagnostics: ["ParallelNeedsRegions", "TargetsMustBeOrthogonal"],
  beats: [
    {
      ...demonstration(flat, switches(flat, "order", "OpenDoor")),
      source: sources.orderFlat,
      focus: ["[ClosedUnpaid, OpenUnpaid", "on(OpenDoor, OpenPaid)"],
      title: "Count the combinations",
      body: "Two door positions and two payment states give four leaves and eight rules. Find the two copies of `OpenDoor`. Each must remember whether the customer paid.",
    },
    {
      ...demonstration(parallel.OrderChart, independent),
      source: sources.orderParallel,
      focus: ["State.Parallel", "Query.substates(Order)", "Query.substate(Door)"],
      title: "Give each dimension its own region",
      body: "With `State.Parallel`, both `Door` and `Payment` enter together. Pay, then open the door: each region transitions independently without duplicating rules.",
    },
    {
      ...demonstration(reset.OrderChart, together),
      source: sources.orderReset,
      focus: ["on(Reset, Closed)", "on(Reset, Unpaid)"],
      title: "Reset both regions in one commit",
      body: "Open the door and pay. Send `Reset` once. The trace shows one new frame with both changes. Try again with just one region away from its initial state.",
      note: "Sending `Reset` transitions both regions in one commit. Click `Reset demo` to clear the trace.",
    },
  ],
  proseSections: [
    {
      id: "every-region",
      heading: "Read the regions and their choices",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A parallel state needs at least two executable regions. Direct `Done` and `Error` children cannot serve as regions. Every region is active in one configuration. They share an event and a commit sequence, with no separate threads required.",
        },
        {
          _tag: "Paragraph",
          text: "`Query.substates(Order)` returns a record of the immediate region instances. To distinguish `Open` from `Closed`, read the child union with `Query.substate(Door)`. The payment choice has its own union.",
        },
      ],
    },
    {
      id: "test-the-topology",
      heading: "How regions share a single event",
      blocks: [
        {
          _tag: "Table",
          headers: ["Before Reset", "Winning sources", "Sequence change"],
          rows: [
            ["Open / Paid", "Open and Paid", "+1"],
            ["Open / Unpaid", "Open", "+1"],
            ["Closed / Paid", "Paid", "+1"],
            ["Closed / Unpaid", "Neither", "0 · refused"],
          ],
        },
        {
          _tag: "Paragraph",
          text: "The two exits are compatible because they affect separate regions. Add a third binary region and count the leaves. Two more local states would double the flat model to eight combinations. Try adding `LockDoor` inside `Door` without touching `Payment`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Open the door, pay and send Reset once.",
      expected: "The sequence advances by one. Both leaves exit in the same step.",
      check: ({ trace }) =>
        trace.some(
          (row, i) =>
            row.trigger === "Reset" &&
            row.outcome === "Handled" &&
            row.seq === trace[i - 1]!.seq + 1 &&
            row.transitions?.length === 2 &&
            row.activePaths.includes("Door.Closed") &&
            row.activePaths.includes("Payment.Unpaid"),
        ),
    },
    {
      beatId: "beat-3",
      prompt: "Send Reset while Door is already Closed and Payment is Paid.",
      expected: "Only `Payment.Paid` transitions, returning to `Unpaid` in one step.",
      check: ({ trace }) =>
        trace.some(
          (row, i) =>
            row.trigger === "Reset" &&
            row.outcome === "Handled" &&
            row.transitions?.length === 1 &&
            trace[i - 1]?.activePaths.includes("Payment.Paid") === true,
        ),
    },
  ],
})
