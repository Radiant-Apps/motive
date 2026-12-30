import { gatewayLab } from "../../demos/PortsExplorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { OrderChart } from "./charts/ports03.js"
import { sources } from "./sources.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"

const deck =
  "If you have a payment gateway, a browser history adapter, or an external job runner where one subsystem owns both the Activities a state machine invokes and the outbound events it emits, bundle them with `Port.make`."
const { lesson } = defineLesson({
  id: "child-charts/ports",
  title: "Ports",
  pageLayout: "reference",
  examplePrefix: "ports",
  deck,
  summary: deck,
  keywords: ["Gateway", "authorize", "Layer", "receipt", "audit", "Deposit", "Balance"],
  symbols: [
    "Port.make",
    "Port.activity",
    "Port.emit",
    "Gateway.of",
    "Gateway.toLayer",
    "Statechart.CurrentInstance",
    "StatechartEngine.layerMemory",
  ],
  diagnostics: [
    "PortRequiresEveryHandler",
    "PortBindingRequired",
    "DuplicatePortBinding",
    "ReservedPortMember",
    "PortNeedsName",
    "EventAddressConflict",
    "PortDefinitionConflict",
    "InvalidOccurrence",
    "InvalidPortMember",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "gateway",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Here is the whole boundary in one piece: declaring the Port, using it in a state machine, implementing it with `Gateway.toLayer(Gateway.of(...))`, and wiring the Layers together.",
        },
        {
          _tag: "Code",
          filename: "payment-gateway.ts",
          language: "ts",
          expand: true,
          code: `import { Port, Rules, State, Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

export const PaymentDeclined = Schema.TaggedStruct("PaymentDeclined", {
  reason: Schema.String,
})

export const Gateway = Port.make("Gateway", {
  authorize: Port.activity({
    input: Schema.Struct({ amountCents: Schema.Int }),
    success: Schema.Struct({ authId: Schema.String }),
    error: PaymentDeclined,
  }),
  audit: Port.emit({
    stage: Schema.Literals(["issued", "accepted", "declined"]),
    detail: Schema.String,
  }),
})

const rules = Rules.of<typeof Order>()

export class Order extends State.Atomic<Order>()("Order", {
  amountCents: Schema.Int,
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Gateway.authorize, ({ state }) => ({ amountCents: state.amountCents })),
    on(Gateway.authorize.Done).emit(Gateway.audit, ({ event }) => ({
      stage: "accepted" as const,
      detail: event.value.authId,
    })),
    on(Gateway.authorize.Error).emit(Gateway.audit, ({ event }) => ({
      stage: "declined" as const,
      detail: event.error.reason,
    })),
  ])
}

export const OrderChart = Statechart.make(Order, {
  input: Schema.Struct({ amountCents: Schema.Int }),
  init: ({ input }) => [new Order(input)],
})

export const SandboxGateway = Gateway.toLayer(
  Gateway.of({
    authorize: ({ input, address, emit }) =>
      Effect.gen(function* () {
        const authId = \`sandbox-\${address.occurrence}-\${input.amountCents}\`
        yield* emit(Gateway.audit, { stage: "issued", detail: authId })
        return { authId }
      }),
    audit: ({ event }) =>
      Effect.logInfo(\`gateway audit [\${event.stage}]: \${event.detail}\`),
  }),
)

export const OrderLive = OrderChart.toLayer().pipe(
  Layer.provide(SandboxGateway),
  Layer.provideMerge(StatechartEngine.layerMemory),
)`,
        },
        {
          _tag: "Paragraph",
          text: 'Two things follow immediately. `OrderChart.toLayer()` takes no handlers because every Activity and outbound emit belongs to `Gateway`, and the Layer carries the `Port.Service<"Gateway">` requirement so you cannot finish wiring `OrderLive` without providing a `Gateway` Layer.',
        },
        {
          _tag: "Paragraph",
          text: "Every Activity on a Port also inherits that Port's `Port.emit` facts automatically, so `authorize` can call `emit(Gateway.audit, ...)` without listing `audit` in its own `emits` array. Use `Gateway.of(...)` for contextual parameter inference (passing a plain object directly to `Gateway.toLayer(...)` runs the same checks).",
        },
        {
          _tag: "Paragraph",
          text: "If a Port Activity also needs to send events back into its owning state machine, you still declare `sends: [...]` inside `Port.activity(...)` and handle those listeners in the state machine as usual.",
        },
      ],
    },
    {
      id: "when-to-use-a-port",
      heading: "When to use a Port instead of plain toLayer",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Bind handlers directly on `chart.toLayer({ activities, emits })` when an Activity or notification is local to one state machine and nobody else needs to supply it as a unit.",
        },
        {
          _tag: "Paragraph",
          text: "Reach for `Port.make` when an external capability has multiple moving parts that have to travel together:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Port emits are mandatory.",
              detail:
                "Regular `.emit()` handlers on `chart.toLayer({ emits })` are optional. You can omit them and the state machine still commits and records the emit. With a Port, every `Port.emit` member is required in `Gateway.of(...)` alongside every `Port.activity` member. Even a Port that only declares `Port.emit` facts still owns its Layer requirement and forces an implementation.",
            },
            {
              lead: "No split ownership across `toLayer` and the Port.",
              detail:
                "Once a state machine mounts a Port Activity or emits a Port fact, Motive removes those keys from `chart.toLayer(...)`. You cannot accidentally bind `Gateway.authorize` on the state machine in one file and through `Gateway.toLayer` in another.",
            },
            {
              lead: "Clean environment swaps.",
              detail:
                "Because the state machine only depends on the `Gateway` Port service, swapping `SandboxGateway` for `LiveGateway` happens purely in Layer composition. Neither `Order` nor `OrderChart.toLayer()` changes.",
            },
            {
              lead: "Reuse across state machines.",
              detail:
                "Multiple state machines (or Components) can import `Gateway` and invoke `Gateway.authorize` or emit `Gateway.audit`. One provided `Gateway` Layer satisfies all of them.",
            },
          ],
        },
      ],
    },
    {
      id: "sharing-a-binding",
      heading: "Sharing one Port binding across .as(), .batch(), and .each()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Port Activities work with `.as()`, `.batch()`, and `.each()` the same way standalone Activities do. Each alias or family gets its own lifecycle, input producer, and outcome channels (`Deposit.Done`, `Balance.Done`, `Splits.MemberDone`, `Splits.Done`), while every occurrence routes to the single `Gateway.authorize` implementation.",
        },
        {
          _tag: "Code",
          filename: "split-order.ts",
          language: "ts",
          expand: true,
          code: `import { Rules, State } from "@radiantops/motive"
import { Schema } from "effect"
import { Gateway } from "./payment-gateway.js"

export const Deposit = Gateway.authorize.as("Deposit")
export const Balance = Gateway.authorize.as("Balance")

const splitRules = Rules.of<typeof SplitOrder>()

export class SplitOrder extends State.Atomic<SplitOrder>()("SplitOrder", {
  depositCents: Schema.Int,
  balanceCents: Schema.Int,
}) {
  static rules = splitRules(this, ({ invoke, on }) => [
    invoke(Deposit, ({ state }) => ({ amountCents: state.depositCents })),
    invoke(Balance, ({ state }) => ({ amountCents: state.balanceCents })),
    on(Deposit.Done).emit(Gateway.audit, ({ event }) => ({
      stage: "accepted" as const,
      detail: event.value.authId,
    })),
    on(Deposit.Error).emit(Gateway.audit, ({ event }) => ({
      stage: "declined" as const,
      detail: event.error.reason,
    })),
    on(Balance.Done).emit(Gateway.audit, ({ event }) => ({
      stage: "accepted" as const,
      detail: event.value.authId,
    })),
    on(Balance.Error).emit(Gateway.audit, ({ event }) => ({
      stage: "declined" as const,
      detail: event.error.reason,
    })),
  ])
}`,
        },
        {
          _tag: "Paragraph",
          text: "Inside the shared `authorize` handler, `address` tells you which site triggered the call:",
        },
        {
          _tag: "List",
          items: [
            { detail: "`address.statePath` is the mounting state path." },
            {
              detail:
                '`address.occurrence` is `"Deposit"` or `"Balance"` (or the base tag `"Gateway.authorize"` for an unaliased mount).',
            },
            { detail: "`address.key` is populated for `.batch()` and `.each()` family members." },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Both occurrences emit through the same `Gateway.audit` handler, preserving commit order across handler emissions and transition emissions.",
        },
      ],
    },
    {
      id: "per-instance",
      heading: "Per-instance scoped state with Statechart.CurrentInstance",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a Port implementation needs per-instance identity or scoped cleanup (such as tagging requests with the order ID, holding a per-instance client session, or closing a subscription when the instance stops), pass an infallible `Effect` to `Gateway.toLayer(...)` instead of a plain handler record.",
        },
        {
          _tag: "Code",
          filename: "live-gateway.ts",
          language: "ts",
          expand: true,
          code: `import { Statechart } from "@radiantops/motive"
import { Context, Effect } from "effect"
import { Gateway, type PaymentDeclined } from "./payment-gateway.js"

class StripeClient extends Context.Service<
  StripeClient,
  {
    readonly authorize: (
      orderId: string,
      occurrence: string,
      amountCents: number,
      idempotencyKey: string,
    ) => Effect.Effect<{ readonly authId: string }, typeof PaymentDeclined.Type>
    readonly recordAudit: (orderId: string, stage: string, detail: string) => Effect.Effect<void>
  }
>()("app/StripeClient") {}

export const LiveGateway = Gateway.toLayer(
  Effect.gen(function* () {
    const instance = yield* Statechart.CurrentInstance
    const stripe = yield* StripeClient
    const issued: string[] = []

    yield* Effect.addFinalizer(() =>
      Effect.logInfo(\`closed gateway session for \${instance.instanceId} (\${issued.length} authorizations)\`),
    )

    return Gateway.of({
      authorize: ({ input, address, idempotencyKey, emit }) =>
        Effect.gen(function* () {
          const result = yield* stripe.authorize(
            instance.instanceId,
            address.occurrence,
            input.amountCents,
            idempotencyKey,
          )
          issued.push(result.authId)
          yield* emit(Gateway.audit, { stage: "issued", detail: result.authId })
          return result
        }),
      audit: ({ event }) => stripe.recordAudit(instance.instanceId, event.stage, event.detail),
    })
  }),
)`,
        },
        {
          _tag: "Paragraph",
          text: "Motive runs that `Effect.gen` once per state machine instance activation, inside a `Scope` owned by that instance:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                "Every `.as()`, `.batch()`, and `.each()` occurrence mounted in that instance shares the single built handler set (and any local state like `issued`).",
            },
            {
              detail:
                "`Statechart.CurrentInstance` (giving `{ chartName, instanceId }`) and `Scope` (from `Effect.addFinalizer` or `Effect.acquireRelease`) are satisfied by the runtime at activation time and stripped from the `LiveGateway` Layer requirements.",
            },
            {
              detail:
                'Ordinary Effect services you yield, like `StripeClient`, remain in the `R` channel of `LiveGateway` (`Layer.Layer<Port.Service<"Gateway">, never, StripeClient>`).',
            },
            {
              detail:
                'Interrupting or ending instance `"order-101"` closes its `Scope` and runs its finalizers independently without disturbing `"order-102"`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Keep the builder `Effect` infallible (`E = never`). Acquire fallible application infrastructure in its own service Layer (like the `StripeClient` Layer) and yield that service inside `Gateway.toLayer`.",
        },
      ],
    },
    { id: "beat-1", heading: "", blocks: [gatewayLab] },
    {
      id: "handlers",
      heading: "Complete Port bindings",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Motive enforces Port boundaries at compile time first (through missing or excess keys, excluded `toLayer` members, and the `Port.Service<"Gateway">` Layer requirement) and backs every check with a runtime guardrail. Where the lower-level driver reports `PortBindingRequired` or `DuplicatePortBinding` directly, `StatechartEngine.layerMemory` logs that violation when the instance activates and returns `InvalidRegistrable` with `reason: "ActivationFailed"`.',
        },
        {
          _tag: "Table",
          headers: ["Mistake", "TypeScript check", "Runtime check"],
          rows: [
            [
              "Missing or extra handler key in `Gateway.of(...)` / `Gateway.toLayer(...)`",
              "Missing property or excess key constrained to `never` (`TS2345`)",
              "`PortRequiresEveryHandler`",
            ],
            [
              "Forgetting to provide `Gateway.toLayer(...)` to `OrderChart.toLayer()` or `OrderChart.register()`",
              'Unsatisfied `Port.Service<"Gateway">` requirement on the Layer or Effect (`TS2345`)',
              "`PortBindingRequired` at driver activation (`InvalidRegistrable` / `ActivationFailed` on `layerMemory`)",
            ],
            [
              "Binding `Gateway.authorize` or `Gateway.audit` directly inside `OrderChart.toLayer({ activities, emits })`",
              "The handler map for `chart.toLayer` excludes Port members (`TS2379` / excess property)",
              "`DuplicatePortBinding` at driver activation (`InvalidRegistrable` / `ActivationFailed` on `layerMemory`)",
            ],
            [
              "Naming a member `_tag`, `name`, `members`, `of`, or `toLayer` in `Port.make(...)`",
              '`Problem<"ReservedPortMember", ...>` type diagnostic on the member map',
              "`ReservedPortMember` at `Port.make`",
            ],
            [
              'Defining two separate `Port.make("Gateway", ...)` objects and mixing them or providing the other Layer',
              "Both produce the same named Port service type",
              'Overlapping fact addresses fail assembly with `EventAddressConflict`. With distinct facts, registration fails with `law: "PortDefinitionConflict"`. Supplying the other Port’s Layer raises `PortDefinitionConflict` at driver activation.',
            ],
            [
              'Empty Port name (`Port.make("", ...)`) or object-spread member copy (`{ ...Gateway.authorize }`)',
              "Accepted by TypeScript",
              "`PortNeedsName` at `Port.make`; `InvalidOccurrence` on mount or `InvalidPortMember` at registration",
            ],
          ],
        },
      ],
    },
  ],
})

// Existing Playground links can still resolve the two aliases independently.
const example = {
  id: "ports-03",
  lessonId: lesson.id,
  title: "Ports · Swap the Port Layer at registration",
  filename: "ports.ts",
  mode: "browser",
  chart: OrderChart,
  sourceCode: sources.ports03,
  summary: deck,
} as const
export const ports: PublishedLesson = {
  lesson,
  examples: [{ ...example, summary: playgroundSummary(example) }],
}
