import { orderLifecyclePlate, simulatorForkPlate } from "../demos/crash-course/plates.js"
import { defineLesson, type PublishedLesson } from "./authoring.js"

const orderShapeCode = `import { Activity, Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const AddItem = Schema.TaggedStruct("AddItem", { amountCents: Schema.Int })
const Submit = Schema.TaggedStruct("Submit", { paymentMethodId: Schema.NonEmptyString })
const SwitchCard = Schema.TaggedStruct("SwitchCard", { paymentMethodId: Schema.NonEmptyString })
const Cancel = Schema.TaggedStruct("Cancel", { reason: Schema.NonEmptyString })

const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Open, Charging, Paid, Cancelled, Failed])
  static rules = rules(this, ({ on }) => [
    on(Cancel, Cancelled, ({ event }) => CancelledReceipt.make({ reason: event.reason })),
  ])
}

export const OrderChart = Statechart.make(Order, {
  input: Schema.Struct({ orderId: Schema.NonEmptyString }),
  accepts: [AddItem, Submit, SwitchCard, Cancel],
  init: ({ input }) => [
    new Order({ orderId: input.orderId }),
    new Open({ totalCents: 0, itemCount: 0 }),
  ],
})`

const guardsAndReentryCode = `class Open extends State.Atomic<Open>()("Open", {
  totalCents: Schema.Int,
  itemCount: Schema.Int,
}) {
  static rules = rules(this, ({ on }) => [
    on(AddItem).update(Open, ({ target, event }) => ({
      totalCents: target.totalCents + event.amountCents,
      itemCount: target.itemCount + 1,
    })),
    on(Submit, Charging, ({ state, event }) => ({
      totalCents: state.totalCents,
      paymentMethodId: event.paymentMethodId,
    })).when(({ state }) => state.totalCents > 0),
  ])
}

// Inside Charging.rules: re-enter instead of patching in place
on(SwitchCard, Charging, ({ state, event }) => ({
  totalCents: state.totalCents,
  paymentMethodId: event.paymentMethodId,
})).reenter()`

const chargeActivityCode = `class PaymentDeclined extends Schema.TaggedError<PaymentDeclined>()("PaymentDeclined", {
  reason: Schema.NonEmptyString,
  retryable: Schema.Boolean,
}) {}

const ChargeCard = Activity.make("ChargeCard", {
  input: Schema.Struct({
    orderId: Schema.NonEmptyString,
    totalCents: Schema.Int,
    paymentMethodId: Schema.NonEmptyString,
  }),
  success: Schema.Struct({ receiptId: Schema.NonEmptyString }),
  error: PaymentDeclined,
})

const ChargeRetry = Retry.make("ChargeRetry")`

const chargingStateCode = `class Charging extends State.Atomic<Charging>()("Charging", {
  totalCents: Schema.Int,
  paymentMethodId: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      ChargeCard,
      Query.gen(function* () {
        const { orderId } = yield* Order
        const { totalCents, paymentMethodId } = yield* Charging
        return { orderId, totalCents, paymentMethodId }
      }),
    ).retry(ChargeRetry),
    on(ChargeCard.Done, Paid, ({ event }) =>
      PaidReceipt.make({ receiptId: event.value.receiptId }),
    ),
    on(ChargeCard.Error, Failed, ({ event }) => event.error),
    on(SwitchCard, Charging, ({ state, event }) => ({
      totalCents: state.totalCents,
      paymentMethodId: event.paymentMethodId,
    })).reenter(),
  ])
}`

const outcomesCode = `const PaidReceipt = Schema.TaggedStruct("Paid", {
  receiptId: Schema.NonEmptyString,
})
const CancelledReceipt = Schema.TaggedStruct("Cancelled", {
  reason: Schema.NonEmptyString,
})

class Paid extends State.Done<Paid>()("Paid", PaidReceipt) {}
class Cancelled extends State.Done<Cancelled>()("Cancelled", CancelledReceipt) {}
class Failed extends State.Error<Failed>()("Failed", PaymentDeclined) {}

const terminal = yield* order.awaitTerminal
if (terminal._tag === "Done") {
  // terminal.value is typeof PaidReceipt.Type | typeof CancelledReceipt.Type
  console.log(terminal.value._tag)
} else if (terminal._tag === "Error") {
  // terminal.cause is Cause.Cause<PaymentDeclined>
  const declined = Cause.findErrorOption(terminal.cause)
}`

const layerBindingCode = `const OrderLive = OrderChart.toLayer({
  activities: {
    ChargeCard: ({ input, idempotencyKey }) =>
      Effect.gen(function* () {
        const gateway = yield* PaymentGateway
        return yield* gateway.charge({
          orderId: input.orderId,
          amountCents: input.totalCents,
          paymentMethodId: input.paymentMethodId,
          idempotencyKey,
        })
      }),
  },
  retries: {
    ChargeRetry: () => ({
      times: 2,
      schedule: Schedule.exponential("200 millis"),
      while: (error) => error.retryable,
    }),
  },
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))`

const simulatorCode = `const testCheckout = Effect.gen(function* () {
  let sim = yield* Simulator.make(OrderChart, { input: { orderId: "ord-42" } })

  // Guard refuses Submit while totalCents is 0 (outcome: "Unhandled")
  const blocked = yield* Effect.fromResult(
    sim.send(Submit.make({ paymentMethodId: "pm_visa" })),
  )

  sim = yield* Effect.fromResult(sim.send(AddItem.make({ amountCents: 2500 })))
  sim = yield* Effect.fromResult(
    sim.send(Submit.make({ paymentMethodId: "pm_visa" })),
  )

  // Fork the same Charging snapshot into success and decline
  const paid = yield* Effect.fromResult(
    sim.resolve(ChargeCard, { receiptId: "rcpt_99" }),
  )
  const failed = yield* Effect.fromResult(
    sim.reject(
      ChargeCard,
      Cause.fail(new PaymentDeclined({ reason: "card_declined", retryable: false })),
    ),
  )

  return { blocked: blocked.trace.at(-1)?.outcome, paid: paid.snapshot._tag, failed: failed.snapshot._tag }
})`

const { lesson } = defineLesson({
  id: "start/crash-course",
  title: "Crash Course",
  examplePrefix: "checkout",
  pageLayout: "reference",
  deck: "A five-minute tour of a real checkout state machine: typed state data, guards, re-entry, Effect Activities with retries, terminal outcomes, Layer bindings, and deterministic simulation.",
  summary:
    "Build a complete Order checkout state machine with Open and Charging states, .when() guards, .update() vs .reenter(), a ChargeCard Activity with PaymentDeclined and Retry, State.Done vs State.Error outcomes, toLayer bindings, and Simulator tests.",
  keywords: [
    "crash course",
    "checkout",
    "guards",
    "update",
    "reenter",
    "activity",
    "retry",
    "done",
    "error",
    "layer",
    "simulator",
  ],
  symbols: [
    "Rules.of",
    "State.Compound",
    "State.Atomic",
    "State.Done",
    "State.Error",
    "Activity.make",
    "Retry.make",
    "Statechart.make",
    "Simulator.make",
    "StatechartEngine.layerMemory",
  ],
  diagnostics: [],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "order-shape",
      heading: "The shape of a checkout state machine",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A realistic checkout flow has more going on than toggling a status string. An open cart accepts item updates until it is worth charging, a charging phase owns a live payment request that must be cancelled if the customer bails out, and the order ends in one of three distinct terminal states.",
        },
        orderLifecyclePlate,
        {
          _tag: "Paragraph",
          text: "In Motive, each state class owns only the fields that exist while that state is active. `Order` holds `orderId` across the whole run, `Open` holds the cart totals, `Charging` holds the chosen payment method and owns the `ChargeCard` Activity, and leaving `Charging` for `Cancelled` interrupts that Activity automatically.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "order-shape.ts",
          expand: true,
          code: orderShapeCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Parent-owned rules:",
              detail:
                "Declaring `on(Cancel, Cancelled, ...)` on `Order` covers both `Open` and `Charging` in one place. Cancelling while `Charging` exits `Charging` first, interrupting the in-flight charge before entering `Cancelled`.",
            },
            {
              lead: "Explicit public commands:",
              detail:
                "Only events listed in `accepts` become callable on `client.send`. Anything omitted stays private to internal raises or Activity completions.",
            },
            {
              lead: "Typed initial seeds:",
              detail:
                "Tuple index `0` in `Order.states` makes `Open` the initial child, so `init` returns the exact tuple `[new Order(...), new Open(...)]` and TypeScript rejects missing or extra seeds at `Statechart.make`.",
            },
          ],
        },
      ],
    },
    {
      id: "guards-update-reenter",
      heading: "Guards, in-place updates, and re-entry",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a command arrives, Motive picks the first matching rule from the active leaf upward whose `.when(...)` guard returns `true`. If `Submit` arrives while `totalCents` is still `0`, the guard returns `false`, no ancestor handles `Submit`, and the engine returns `Refused` without advancing the sequence number.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "guards-and-reentry.ts",
          expand: true,
          code: guardsAndReentryCode,
        },
        {
          _tag: "Paragraph",
          text: "Changing state data without leaving the state uses `.update(Open, ...)`. Patching `Open` validates the merged fields against `Open`'s Schema and keeps any timers or work mounted on `Open` running untouched.",
        },
        {
          _tag: "Paragraph",
          text: "Switching cards inside `Charging` wants the opposite behavior: abort the old `ChargeCard` call, discard its retry schedule, construct fresh `Charging` fields, and invoke a new charge. A self-target retains the state by default (so passing new props without `.reenter()` is a type error); appending `.reenter()` explicitly opts into full exit, fresh construction, and restarted work.",
        },
      ],
    },
    {
      id: "activities-and-retries",
      heading: "Typed Effect Activities, retries, and modeled errors",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Side effects never run inside a rule callback. Instead, you declare a pure `Activity` contract with Effect Schemas for its `input`, `success`, and modeled `error`, plus an optional `Retry` token if the engine should retry transient failures before reporting an error.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "charge-activity.ts",
          expand: true,
          code: chargeActivityCode,
        },
        {
          _tag: "Paragraph",
          text: "Inside `Charging.rules`, `invoke(ChargeCard, ...)` builds the Activity input using a `Query.gen` that reads `orderId` from the active parent `Order` and the payment fields from `Charging`. Attaching `.retry(ChargeRetry)` gives the engine durable ownership of the retry budget so a process restart preserves the attempt count and committed backoff deadline.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "charging-state.ts",
          expand: true,
          code: chargingStateCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Every modeled outcome needs a handler:",
              detail:
                "Because `ChargeCard` declares both `success` and `error: PaymentDeclined`, omitting an unconditional `on(ChargeCard.Done, ...)` or `on(ChargeCard.Error, ...)` fails typechecking at `Statechart.make`. Modeled errors cannot vanish silently.",
            },
            {
              lead: "Retries run before ChargeCard.Error:",
              detail:
                "While `ChargeRetry` keeps retrying transient `PaymentDeclined` errors, the machine stays in `Charging`. Only when the policy stops or exhausts does Motive deliver the final failure to `on(ChargeCard.Error, Failed, ...)`.",
            },
            {
              lead: "Defects never impersonate PaymentDeclined:",
              detail:
                "An unexpected throw or `Effect.die` inside the gateway bypasses retry and never triggers `ChargeCard.Error`. Defects surface separately on `ChargeCard.Defect` or park the root instance for operator recovery.",
            },
          ],
        },
      ],
    },
    {
      id: "three-outcomes",
      heading: "Three order outcomes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A checkout can finish cleanly in more than one way, or fail with a modeled domain error. Motive separates those two cases in the type system: `State.Done` settles the state machine with a typed success `value`, while `State.Error` settles it with a typed Effect `Cause`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "outcomes.ts",
          expand: true,
          code: outcomesCode,
        },
        {
          _tag: "Paragraph",
          text: 'Both `Paid` and `Cancelled` are `State.Done` leaves, so the root `OrderChart` infers their union `typeof PaidReceipt.Type | typeof CancelledReceipt.Type` as its success output. `Failed` is a `State.Error` leaf carrying `PaymentDeclined`, so entering it settles the snapshot with `_tag: "Error"` and a typed `Cause.Cause<PaymentDeclined>`.',
        },
        {
          _tag: "Paragraph",
          text: "Callers waiting for an order to finish yield `order.awaitTerminal`, which resolves to the first non-`Running` snapshot. Narrowing on `terminal._tag` gives you `terminal.value` for `Done`, `terminal.cause` for `Error`, and distinct tags if the instance was interrupted or escalated.",
        },
      ],
    },
    {
      id: "bind-and-simulate",
      heading: "Bind once with Layer, test without mocks",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Notice that `OrderChart` has zero imports of a payment SDK, HTTP client, or database. Bind `ChargeCard` and `ChargeRetry` once in `OrderChart.toLayer(...)`, and any Effect services the handler yields (like `PaymentGateway`) flow straight into the resulting `Layer` requirements.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "order-layer.ts",
          expand: true,
          code: layerBindingCode,
        },
        {
          _tag: "Paragraph",
          text: "Motive passes a stable `idempotencyKey` into the `ChargeCard` handler that stays identical across retries and crash recovery, so you can hand it directly to your payment provider. To move from local memory to a browser worker or durable Effect Cluster runners, swap `StatechartEngine.layerMemory` for that host's engine `Layer`.",
        },
        simulatorForkPlate,
        {
          _tag: "Paragraph",
          text: "For unit tests, you do not need to mock `PaymentGateway` or wait on real backoff timers. `Simulator.make(OrderChart, ...)` executes the exact same decision kernel synchronously over immutable snapshots, letting you inject `resolve` and `reject` outcomes directly and fork multiple futures from the same `Charging` state.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "order-simulator.ts",
          expand: true,
          code: simulatorCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Zero Layers required:",
              detail:
                "`Simulator` never invokes live Activity or Retry handlers; `sim.resolve` and `sim.reject` feed validated outcomes straight into `ChargeCard.Done` and `ChargeCard.Error`.",
            },
            {
              lead: "Immutable branching:",
              detail:
                "Every `send`, `resolve`, and `reject` returns a fresh `Result<Simulator, ...>`, so `paid` and `failed` can branch off the exact same `Charging` snapshot without re-running setup.",
            },
            {
              lead: "Full trace inspection:",
              detail:
                "Each step appends a typed entry to `sim.trace` recording whether the stimulus produced a `Step`, `Unhandled`, `Stale`, or `AlreadyTerminal` outcome.",
            },
          ],
        },
      ],
    },
    {
      id: "where-to-read-next",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            [
              "State trees, atomic macrosteps, Queries, and Views",
              "[Core Concepts](/docs/understand/concepts)",
            ],
            [
              "Activity lifecycles, progress sends, and cancellation",
              "[Activities & invoke](/docs/side-effects/activities-and-invoke)",
            ],
            [
              "Durable retry schedules, budgets, and exhaustion",
              "[Retry Policies and Exhaustion](/docs/supervision/retry-policies-and-exhaustion)",
            ],
            [
              "Keeping credentials and live handles out of checkpoints",
              "[Resource Boundaries](/docs/resource-boundaries/overview)",
            ],
            [
              "Virtual clocks, trace assertions, and snapshot forks",
              "[Simulation & Trace](/docs/run-and-observe/simulation-and-trace)",
            ],
            [
              "Durable Cluster runners, checkpoints, and crash recovery",
              "[Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery)",
            ],
          ],
        },
      ],
    },
  ],
})

export const checkout: PublishedLesson = {
  lesson,
  examples: [],
}
