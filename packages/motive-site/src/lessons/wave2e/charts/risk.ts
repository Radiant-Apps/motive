import { Activity, Rules, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Context, Effect, Layer, Schema } from "effect"
import { RiskDeclined, sanitize } from "./sanitize.js"

export class RiskGateway extends Context.Service<
  RiskGateway,
  {
    readonly scoreHold: (input: {
      readonly amountCents: number
      readonly idempotencyKey: string
    }) => Promise<{ readonly approved: boolean }>
  }
>()("RiskGateway") {}

export const CheckRiskSafe = Activity.make("CheckRisk", {
  input: Schema.Struct({ amountCents: Schema.Int }),
  success: Schema.Struct({ approved: Schema.Boolean }),
  error: RiskDeclined,
})

export const scoreHold = ({
  input,
  idempotencyKey,
}: {
  input: { readonly amountCents: number }
  idempotencyKey: string
}) =>
  Effect.gen(function* () {
    const gateway = yield* RiskGateway
    const result = yield* Effect.tryPromise({
      try: () => gateway.scoreHold({ ...input, idempotencyKey }),
      catch: sanitize,
    }).pipe(Effect.orDie)
    if (!result.approved) return yield* new RiskDeclined({ code: "DECLINED" })
    return result
  })

const rules = Rules.of<typeof RiskReview>()
class RiskReview extends State.Compound<RiskReview>()("RiskReview") {
  static states = States.make(() => [Checking, Accepted, Declined, Unavailable])
}
class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CheckRiskSafe, () => ({ amountCents: 4900 })),
    on(CheckRiskSafe.Done, Accepted),
    on(CheckRiskSafe.Error, Declined),
    on(CheckRiskSafe.Defect, Unavailable),
  ])
}
class Accepted extends State.Done<Accepted>()("Accepted") {}
class Declined extends State.Done<Declined>()("Declined") {}
class Unavailable extends State.Done<Unavailable>()("Unavailable") {}

const review = Statechart.make(RiskReview)
const live = review.toLayer({ activities: { CheckRisk: CheckRiskSafe.of(scoreHold) } }).pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
  Layer.provide(
    Layer.succeed(RiskGateway, {
      scoreHold: () => Promise.reject(Object.assign(new Error("Synthetic failure"), { status: 502 })),
    }),
  ),
)

export const runReview = Effect.gen(function* () {
  const client = (yield* review.client)(Statechart.id("42"))
  yield* client.start()
  return (yield* client.awaitTerminal).configuration
}).pipe(Effect.provide(live), Effect.scoped)
