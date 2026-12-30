// The source fold is checked against the executable checkout in wave2b.test.ts.
export const checkoutSource = `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Begin = Schema.TaggedStruct("Begin", {
  totalCents: Schema.Int,
  addressVerified: Schema.Boolean,
})
export const VerifyAddress = Schema.TaggedStruct("VerifyAddress", {})
const StampOrder = Schema.TaggedStruct("StampOrder", {})

const rules = Rules.of<typeof Checkout>()

const isStandardOrder = Query.gen(function* () {
  const checkout = yield* Checkout
  return checkout.addressVerified && checkout.totalCents <= 50_000
})

const isHighValueOrder = Query.gen(function* () {
  const checkout = yield* Checkout
  return checkout.addressVerified && checkout.totalCents > 50_000
})

export const fields = {
  totalCents: Schema.Int.pipe(
    Schema.withConstructorDefault(Effect.succeed(12_000)),
  ),
  addressVerified: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(true)),
  ),
  prepared: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false)),
  ),
  stampedIn: Schema.String.pipe(
    Schema.withConstructorDefault(Effect.succeed("none")),
  ),
}

export class Checkout extends State.Compound<Checkout>()(
  "Checkout",
  fields,
) {
  static states = States.make(() => [
    Idle,
    Preparing,
    Validating,
    Ready,
    ManualReview,
  ])
}

export class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [
    on(Begin, Preparing).update(Checkout, ({ event }) => ({
      totalCents: event.totalCents,
      addressVerified: event.addressVerified,
      prepared: false,
      stampedIn: "none",
    })),
  ])
}

export class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ always, entry, on }) => [
    entry()
      .update(Checkout, () => ({ prepared: true }))
      .raise(StampOrder),
    always(Validating),
    on(StampOrder).update(Checkout, () => ({ stampedIn: "Preparing" })),
  ])
}

export class Validating extends State.Atomic<Validating>()("Validating") {
  static rules = rules(this, ({ always, on }) => [
    always(Ready).when(isStandardOrder),
    always(ManualReview, () => ({ reason: "Order over $500" })).when(
      isHighValueOrder,
    ),
    on(VerifyAddress).update(Checkout, () => ({ addressVerified: true })),
    on(StampOrder).update(Checkout, () => ({ stampedIn: "Validating" })),
  ])
}

export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [
    on(StampOrder).update(Checkout, () => ({ stampedIn: "Ready" })),
  ])
}

export class ManualReview extends State.Atomic<ManualReview>()(
  "ManualReview",
  {
    reason: Schema.NonEmptyString,
  },
) {
  static rules = rules(this, ({ on }) => [
    on(StampOrder).update(Checkout, () => ({ stampedIn: "ManualReview" })),
  ])
}

export const CheckoutChart = Statechart.make(Checkout, {
  accepts: [Begin, VerifyAddress],
})`

export const totalRoute = `always(({ match }) =>
  match
    .when(
      isHighValueOrder,
      (then) => then(ManualReview, () => ({
        reason: "Order over $500",
      })),
    )
    .orElse((then) => then(Ready)),
)`
