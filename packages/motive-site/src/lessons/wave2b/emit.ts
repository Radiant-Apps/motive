import { comparisonLab, receiptLab } from "../../demos/emit/Labs.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { OrderChart as plain } from "./charts/emit01.js"
import { OrderChart } from "./charts/emit02.js"
import { sources } from "./sources.js"

const order = excerpt(sources.emit02, "import", "export interface Delivery").replace("Deferred, ", "")

const { lesson } = defineLesson({
  id: "side-effects/emit",
  title: ".emit",
  pageLayout: "reference",
  examplePrefix: "emit",
  deck: "Sometimes a transition needs to notify the outside world, like requesting a receipt or writing an audit record, without waiting for a response. That’s what `.emit()` is for.",
  summary:
    "Inspect a committed emit, bind a handler and see how a receiver recognizes the same delivery after a crash.",
  keywords: ["Approve", "ReceiptRequested", "idempotencyKey", "redelivery", "handler", "outbox"],
  symbols: [".emit", "emits", "StatechartEngine.layerMemory"],
  diagnostics: [],
  beats: [],
  exercises: [],
  opening: [
    "Calling `.emit(ReceiptRequested, ...)` records an outbound intent in the decision plan. It doesn’t run an Effect inside the transition. Once the step commits, the engine delivers the event to a bound handler or a listening parent state machine.",
  ],
  proseSections: [
    {
      id: "beat-1",
      heading: "What goes into the committed plan",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Take an `Order` state machine that moves from `Pending` to `Approved` on `Approve`. With just `on(Approve, Approved)`, entering `Approved` emits nothing. There are zero `Emit` entries in `decision.plan`.",
        },
        {
          _tag: "Paragraph",
          text: "Add `.emit(ReceiptRequested, ({ event }) => ({ orderId: event.orderId }))` to that rule and the new state and the `ReceiptRequested` intent commit together. The producer copies the order ID from the incoming event.",
        },
        {
          _tag: "Code",
          filename: "emit-receipt.ts",
          language: "ts",
          foldLabel: "Full Order state machine and handler binding",
          code: `${order}

export const OrderLive = OrderChart.toLayer({
  emits: {
    ReceiptRequested: ({ event, idempotencyKey, redelivery, stamp }) =>
      Effect.logInfo(event.orderId, idempotencyKey, redelivery, stamp),
  },
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))`,
        },
      ],
    },
    {
      id: "beat-2",
      heading: "Delivery after commit",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Handlers for plain `.emit()` events are optional. Register `OrderChart.toLayer()` and the order still commits with the same intent. With no destination, there’s no outbox delivery. Bind `{ emits: { ReceiptRequested: handler } }` and the handler receives the decoded event after commit.",
        },
        {
          _tag: "Paragraph",
          text: "If you want the compiler to require a handler from every host, put the notification on a [Port](/docs/child-charts/ports) with `Port.emit(...)`.",
        },
        receiptLab,
      ],
    },
    {
      id: "delivery",
      heading: "At-least-once delivery and idempotent receivers",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose a worker calls your webhook and crashes before marking the outbox row delivered. Its successor delivers the same row again. That’s why a durable engine promises at-least-once delivery.",
        },
        {
          _tag: "Paragraph",
          text: "The engine delivers in order per instance and destination. A slow handler at one destination doesn’t hold up another. Here’s what each handler receives.",
        },
        {
          _tag: "Table",
          headers: ["Field", "What it tells you"],
          rows: [
            ["`event`", "The decoded payload, including `orderId` in this example."],
            [
              "`idempotencyKey`",
              "A stable key for the committed emit row. Every attempt to deliver that row carries the same key.",
            ],
            [
              "`redelivery`",
              '`"fresh"` on first delivery, `"reclaimed"` on automatic retry or recovery (including worker takeover), or `"redriven"` after an operator calls `redriveOutbox`.',
            ],
            [
              "`stamp`",
              "`{ seq, actionIndex }` identifies the committed step and the action slot within it.",
            ],
            ["`origin`", "Where the emit came from in the state tree or an Activity."],
            [
              "`provenance`",
              "One causal reference. In memory, it points to the committed emit itself. On Cluster and in the browser, it’s the provenance of the step that planned the emit.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Store the `idempotencyKey` atomically with the side effect. For a receipt, make the key a unique column on the receipt row. If a provider issues the receipt, pass the key in its idempotency header. An in-memory `Set` like the one in the lab disappears on restart.",
        },
        {
          _tag: "Paragraph",
          text: "The handler’s return value never becomes an event. If the handler fails, the order stays `Approved`. The transition has already committed.",
        },
      ],
    },
    {
      id: "emit-raise-invoke",
      heading: "Choosing .emit(), .raise() or invoke(Activity)",
      blocks: [
        {
          _tag: "Table",
          headers: ["Use", "When you need", "What happens"],
          renderCode: (h, code) => {
            const label = h.code.class("ms-inline-code").children(code)
            if (code === ".raise(E)") return h.a.attr("href", "/docs/actions/raise").children(label)
            if (code === "invoke(Activity)")
              return h.a.attr("href", "/docs/side-effects/activities-and-invoke").children(label)
            return label
          },
          rows: [
            [
              "`.emit(E)`",
              "An outward notification.",
              "The state machine commits and keeps going. A parent can subscribe with `on(Child.emits.E)`.",
            ],
            [
              "`.raise(E)`",
              "Another rule in the same state machine to handle the event.",
              "The queue drains in the same macrostep before commit. Assembly requires a listener somewhere in the state machine.",
            ],
            [
              "`invoke(Activity)`",
              "The result of outside work to drive the next state.",
              "Handle `Done`, `Error` or `Defect`, retry the work or settle a Resource.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Both state machines below use the same `ReceiptRequested` schema. Both have `on(ReceiptRequested, ReceiptLogged)` on `Approved`. Send `Approve` to both. Only `.raise()` reaches the local listener. An emit never loops back into the state machine that sent it.",
        },
        comparisonLab,
        {
          _tag: "Code",
          filename: "emit-or-raise.ts",
          language: "ts",
          foldLabel: "Both state machines and their shared listener",
          code: `${excerpt(sources.emit01, "import", "const rules")}

function listeningOrder(action: "emit" | "raise") {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Pending, Approved, ReceiptLogged])
  }
  class Pending extends State.Atomic<Pending>()("Pending") {
    static rules = rules(this, ({ on }) => [
      action === "emit"
        ? on(Approve, Approved).emit(ReceiptRequested, ({ event }) => ({ orderId: event.orderId }))
        : on(Approve, Approved).raise(ReceiptRequested, ({ event }) => ({ orderId: event.orderId })),
    ])
  }
  class Approved extends State.Atomic<Approved>()("Approved") {
    static rules = rules(this, ({ on }) => [on(ReceiptRequested, ReceiptLogged)])
  }
  class ReceiptLogged extends State.Atomic<ReceiptLogged>()("ReceiptLogged") {}

  return Statechart.make(Order, { accepts: [Approve, ReceiptRequested] })
}

export const Outward = listeningOrder("emit")
export const Internal = listeningOrder("raise")`,
        },
      ],
    },
  ],
})

const example = { lessonId: lesson.id, filename: "emit.ts", mode: "browser", summary: "" } as const
export const emit: PublishedLesson = {
  lesson,
  examples: [
    {
      ...example,
      id: "emit-01",
      title: ".emit · State transitions emit nothing by default",
      chart: plain,
      sourceCode: sources.emit01,
    },
    {
      ...example,
      id: "emit-02",
      title: ".emit · Record and deliver an outbound event",
      chart: OrderChart,
      sourceCode: sources.emit02,
    },
  ].map((program) => ({ ...program, summary: playgroundSummary(program) })),
}
