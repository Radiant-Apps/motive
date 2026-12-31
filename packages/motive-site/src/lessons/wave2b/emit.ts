import { Effect } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as plain from "./charts/emit01.js"
import * as order from "./charts/emit02.js"
import { sources } from "./sources.js"
import { send, start, type Run } from "./trials.js"

interface Trial {
  run: Run
  desk: ReturnType<typeof order.receiptDesk>
  liveState?: string
}

function approval(model: typeof plain | typeof order) {
  const outward = model === order
  const chart = model.OrderChart
  const begin = (): Trial => ({ run: start(chart), desk: order.receiptDesk() })
  const createRuntime = experiment(
    begin,
    ({ run, desk, liveState }) => {
      const plan = run.trace.at(-1)?.step?.plan.filter((item) => item._tag === "Emit") ?? []
      const last = desk.calls.at(-1)
      return evidence(
        run,
        outward
          ? [
              action("bound", "Bound handler", "preset"),
              action("unbound", "Unbound emit", "preset"),
              action("redeliver", "Redeliver with same key", "preset", !!last),
            ]
          : [action("Approve", "Approve order", "send", run.snapshot.configuration.includes("Pending"))],
        [
          readout("Emit intents", plan.length),
          readout("decision.plan", JSON.stringify(plan)),
          ...(outward
            ? [
                readout("Live order", liveState ?? "Not started"),
                readout("Delivered order ID", last?.event.orderId ?? "None"),
                readout("idempotencyKey", last?.idempotencyKey ?? "None"),
                readout("redelivery", last?.redelivery ?? "None"),
              ]
            : []),
          readout("Handler calls", desk.calls.length),
          readout("Receipts issued", desk.receipts.size),
        ],
      )
    },
    (trial, id) => {
      if (id === "redeliver") {
        const { desk } = trial
        Effect.runSync(desk.receive({ ...desk.calls[0]!, redelivery: "redriven" }))
        return trial
      }
      const orderId = "order-42"
      const run = send(start(chart), model.Approve.make({ orderId }))
      if (!outward) return { ...trial, run }
      const { desk, snapshot } = Effect.runSync(order.approve(orderId, id === "bound"))
      return { run, desk, liveState: snapshot.configuration.at(-1)! }
    },
  )
  return { chart, createRuntime }
}

export const emit = defineLesson({
  id: "side-effects/emit",
  title: ".emit",
  examplePrefix: "emit",
  deck: "Emit typed outbound events with .emit() and deduplicate redeliveries with each delivery's idempotencyKey.",
  summary:
    "Inspect the planned emit intent, compare unbound and bound handlers, and replay a delivery under the same idempotency key.",
  keywords: ["Approve", "ReceiptRequested", "idempotencyKey", "redelivery", "handler"],
  symbols: [".emit", "emits", "StatechartEngine.layerMemory"],
  diagnostics: [],
  beats: [
    {
      ...approval(plain),
      source: sources.emit01,
      focus: ["on(Approve, Approved)"],
      title: "State transitions emit nothing by default",
      body: "Click `Approve order`. The order enters `Approved`, and `Emit intents` stays `0`. Reaching a state never triggers outbound side effects unless a transition calls `.emit()`.",
    },
    {
      ...approval(order),
      source: sources.emit02,
      focus: [".emit(ReceiptRequested"],
      title: "Record and deliver an outbound event",
      body: "Click `Unbound emit`, then `Bound handler`. Both commit the same `ReceiptRequested` plan entry in the chart, while the bound Layer runs the receipt handler on the memory engine.",
      note: '`Redeliver with same key` replays the recorded delivery with `redelivery: "redriven"` without sending another `Approve` event. Watch `Handler calls` rise to 2 while `Receipts issued` stays at 1.',
    },
  ],
  proseSections: [
    {
      id: "delivery",
      heading: "At-least-once delivery and idempotent receivers",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`.raise()` queues an internal chart event in the same macrostep; `.emit()` records an outbound event in the committed decision plan for the engine to deliver after the commit. Handler return values never become chart events. Regular `emits` handlers are optional (with an empty `OrderChart.toLayer()`, the chart still commits and records the emit), whereas a `Port` can require bindings.",
        },
        {
          _tag: "Paragraph",
          text: "Deliveries carry a `redelivery` flag (`fresh`, `reclaimed`, or `redriven`) and a stable `idempotencyKey`. In production, store the `idempotencyKey` alongside the side effect in durable storage rather than an in-memory map so retries after a crash recognize already-processed work.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Deliver the receipt request twice while issuing only one receipt.",
      expected: "`Handler calls` is 2, `Receipts issued` is 1, and `redelivery` is `redriven`.",
      check: (s) =>
        valueOf(s, "Handler calls") === "2" &&
        valueOf(s, "Receipts issued") === "1" &&
        valueOf(s, "redelivery") === "redriven",
    },
  ],
})
