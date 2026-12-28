import { Simulator } from "@radiantops/motive"
import { Option } from "effect"
import { switches, readout, valueOf } from "../runtime.js"
import { commands, simulation } from "./lab.js"
import * as first from "./charts/order01.js"
import * as second from "./charts/order02.js"
import * as third from "./charts/order03.js"
import { defineLesson, demonstration } from "../authoring.js"
import { sources } from "./sources.js"

const atomic = simulation(
  Simulator.make(second.OrderChart),
  commands("ConfirmOrder"),
  (run) => run.send(second.ConfirmOrder.make({ orderId: "A17" })),
  ({ snapshot }) => [readout("Order ID", Option.getOrThrow(snapshot.at(second.Order)).orderId)],
)
export const OrderStoryLive = simulation(
  Simulator.make(third.OrderChart),
  commands("Rush", "ConfirmOrder"),
  (run, id) => run.send(id === "Rush" ? third.Rush.make({}) : third.ConfirmOrder.make({ orderId: "A17" })),
  ({ snapshot }) => {
    const order = Option.getOrThrow(snapshot.at(third.Order))
    return [
      readout("Order ID", order.orderId),
      readout("Audit", order.audit.join(" → ") || "empty"),
      readout("Stock held", String(Option.getOrUndefined(snapshot.at(third.Stock))?.held ?? "absent")),
    ]
  },
)

export const publication = defineLesson({
  id: "understand/macrosteps-and-atomic-publication",
  title: "Atomic Publication and Rollback",
  examplePrefix: "macrosteps-and-atomic-publication",
  deck: "State transitions, exit/transition/entry updates, and data changes commit together, or roll back completely if any action fails.",
  summary:
    "Confirm an order with atomic field and audit updates, then trigger UpdateTargetMustRemainActive to observe a full fold rollback.",
  keywords: ["order", "atomicity", "rollback"],
  symbols: ["exit", ".update", "entry"],
  diagnostics: ["UpdateTargetMustRemainActive"],
  beats: [
    {
      source: sources.order01,
      focus: ["on(ConfirmOrder"],
      title: "Single-commit state transition",
      body: "Click `ConfirmOrder`: `Reviewing` exits and `Confirmed` enters in commit `#2`.",
      ...demonstration(first.OrderChart, switches(first.OrderChart)),
    },
    {
      source: sources.order02,
      focus: [".update(Order"],
      title: "State and data update in the same snapshot",
      body: 'Click `ConfirmOrder`: `Confirmed` and `Order.orderId = "A17"` appear together at `#2`, so no reader ever sees `Confirmed` with a pending ID.',
      ...demonstration(second.OrderChart, atomic),
    },
    {
      source: sources.order03,
      focus: ["exit().update"],
      title: "Action ordering and rollback on invalid .update()",
      body: "Click `Rush` first: `Reviewing` exits `Checks` while `Stock` tries to update its own departing state, rolling back the entire fold (`UpdateTargetMustRemainActive`). Then click `ConfirmOrder` to see `exit → transition → entry` commit together.",
      ...demonstration(third.OrderChart, OrderStoryLive),
    },
  ],
  proseSections: [
    {
      id: "rollback",
      heading: "Why an invalid update rolls back earlier exit actions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "On `Rush`, both transitions win because `Stock`'s rule is targetless, but `.update(Stock, ...)` fails with `UpdateTargetMustRemainActive` since `Stock` is exiting. Motive discards the entire proposed macrostep, including the earlier `exit()` audit write, leaving `#1` intact.",
        },
        {
          _tag: "Paragraph",
          text: "Never run network I/O inside transition callbacks, because rolled-back folds cannot undo external side effects. Schedule I/O via `.emit()` or Activities so it runs only after commit.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Click `Rush` while `Reviewing` and `Stock` are active.",
      expected: "`Rejected fold` is `UpdateTargetMustRemainActive`, `#1` holds, and `Audit` stays `empty`.",
      check: (s) =>
        s.seq === 1 &&
        valueOf(s, "Rejected fold") === "UpdateTargetMustRemainActive" &&
        valueOf(s, "Audit") === "empty" &&
        valueOf(s, "Order ID") === "pending" &&
        valueOf(s, "Stock held") === "false",
    },
    {
      beatId: "beat-3",
      prompt: "Click `ConfirmOrder` from the initial snapshot.",
      expected: "`Order ID` is `A17` and `Audit` is `exit → transition → entry` at `#2`.",
      check: (s) =>
        s.seq === 2 &&
        s.activePaths.includes("Confirmed") &&
        valueOf(s, "Order ID") === "A17" &&
        valueOf(s, "Audit") === "exit → transition → entry",
    },
  ],
})
