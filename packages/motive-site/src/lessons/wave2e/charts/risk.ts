import { Activity } from "@radiantops/motive"
import { Context, Effect, Schema } from "effect"

export class RiskDeclined extends Schema.TaggedError<RiskDeclined, { readonly brand: unique symbol }>()(
  "RiskDeclined",
  {
    code: Schema.NonEmptyString,
  },
) {}

export class SafeRiskDefect extends Schema.TaggedError<SafeRiskDefect, { readonly brand: unique symbol }>()(
  "SafeRiskDefect",
  {
    code: Schema.NonEmptyString,
    status: Schema.optionalKey(Schema.Int),
  },
) {}

export class RiskGateway extends Context.Service<
  RiskGateway,
  {
    readonly scoreHold: (input: {
      readonly amountCents: number
      readonly idempotencyKey: string
    }) => Promise<{ readonly approved: boolean }>
    readonly classifyFailure: (raw: unknown) => {
      readonly kind: "declined" | "defect"
      readonly code: string
      readonly status?: number
    }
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
    return yield* Effect.tryPromise({
      try: () => gateway.scoreHold({ amountCents: input.amountCents, idempotencyKey }),
      // Drop headers, tokens, bodies, and raw SDK error objects right at the boundary.
      catch: (raw) => gateway.classifyFailure(raw),
    }).pipe(
      Effect.catch((classified) =>
        classified.kind === "declined"
          ? Effect.fail(new RiskDeclined({ code: classified.code }))
          : Effect.die(
              new SafeRiskDefect({
                code: classified.code,
                ...(classified.status !== undefined ? { status: classified.status } : {}),
              }),
            ),
      ),
    )
  })

export const checkRiskHandler = CheckRiskSafe.of(scoreHold)
