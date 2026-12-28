// Generated from lessons/charts. Refresh with lessons.test.ts --update.
export const sources = {
  checkout: `import {
  Activity,
  Query,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
} from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"

export class SubmitOrder extends Schema.TaggedClass<
  SubmitOrder,
  { readonly brand: unique symbol }
>()("SubmitOrder", {
  total: Schema.Finite,
  restart: Schema.optionalKey(Schema.Boolean),
}) {}
export class CardDeclined extends Schema.TaggedError<
  CardDeclined,
  { readonly brand: unique symbol }
>()("CardDeclined", { reason: Schema.String }) {}
const Receipt = Schema.Struct({ receiptId: Schema.String })
export const AuthorizePayment = Activity.make("AuthorizePayment", {
  input: Schema.Struct({ total: Schema.Finite }),
  success: Receipt,
  error: CardDeclined,
})

const hasPositiveTotal = Query.gen(function* () {
  const event = yield* Query.event(SubmitOrder)
  return event.total > 0
})

const rules = Rules.of<typeof Order>()
export class Order extends State.Compound<Order>()("Order", {
  restart: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false)),
  ),
  total: Schema.Finite.pipe(
    Schema.withConstructorDefault(Effect.succeed(0)),
  ),
}) {
  static states = States.make(() => [Draft, Checkout, Fulfilled, Declined])
  static rules = rules(this, ({ on }) => [
    on(State.done(Checkout), Fulfilled, ({ event }) => event.value)
      .when(({ state }) => state.restart)
      .reenter(),
    on(State.done(Checkout), Fulfilled, ({ event }) => event.value),
  ])
}
export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(SubmitOrder, Checkout)
      .when(hasPositiveTotal)
      .update(Order, ({ event }) => ({
        total: event.total,
        restart: event.restart ?? false,
      })),
  ])
}
export class Checkout extends State.Compound<Checkout>()("Checkout") {
  static states = States.make(() => [Authorizing, Authorized])
}
export class Authorizing extends State.Atomic<Authorizing>()(
  "Authorizing",
) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(
      AuthorizePayment,
      Query.gen(function* () {
        return { total: (yield* Order).total }
      }),
    ),
    on(AuthorizePayment.Done, Authorized, ({ event }) => event.value),
    on(AuthorizePayment.Error, Declined, ({ event }) => event.error),
  ])
}
export class Authorized extends State.Done<Authorized>()(
  "Authorized",
  Receipt,
) {}
export class Fulfilled extends State.Done<Fulfilled>()(
  "Fulfilled",
  Receipt,
) {}
export class Declined extends State.Error<Declined>()(
  "Declined",
  CardDeclined,
) {}

export const CheckoutChart = Statechart.make(Order, {
  accepts: SubmitOrder,
})
export const authorize = (total: number) =>
  total > 500
    ? Effect.fail(new CardDeclined({ reason: "manual review required" }))
    : Effect.succeed({ receiptId: \`receipt-\${total}\` })

export const CheckoutLive = CheckoutChart.toLayer({
  activities: { AuthorizePayment: ({ input }) => authorize(input.total) },
}).pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export const runCheckout = Effect.fn("runCheckout")(function* (
  instance: string,
  total: number,
) {
  const checkout = (yield* CheckoutChart.client)(Statechart.id(instance))
  yield* checkout.start()
  const before = yield* checkout.snapshot
  const sent = yield* checkout.send.SubmitOrder({ total })
  if (sent._tag === "Handled") {
    return { before, sent, terminal: yield* checkout.awaitTerminal }
  }
  return { before, sent, after: yield* checkout.snapshot }
})

export const program = Effect.all([
  runCheckout("accepted", 42),
  runCheckout("refused", 0),
  runCheckout("boundary", 500),
  runCheckout("declined", 501),
]).pipe(Effect.provide(CheckoutLive), Effect.scoped)`,
}
