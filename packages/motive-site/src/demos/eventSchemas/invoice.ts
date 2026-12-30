import { Rules, State, Statechart, States } from "@radiantops/motive"
import { DateTime, Effect, PrimaryKey, Schema } from "effect"

export const SubmitForReview = Schema.TaggedStruct("SubmitForReview", {
  submittedBy: Schema.Trim.check(Schema.isNonEmpty()),
})

// Optional second type parameter for branding: { readonly brand: unique symbol }
export class AuthorizePayout
  extends Schema.TaggedClass<AuthorizePayout, { readonly brand: unique symbol }>()("AuthorizePayout", {
    requestId: Schema.NonEmptyString,
    amountCents: Schema.Int.check(Schema.isGreaterThan(0)),
    memo: Schema.Trim.check(Schema.isNonEmpty()),
    releaseAt: Schema.DateTimeUtcFromString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.requestId
  }

  isLarge() {
    return this.amountCents >= 100_000
  }
}

export const RecordAudit = Schema.TaggedStruct("RecordAudit", {
  reason: Schema.NonEmptyString,
})

const rules = Rules.of<typeof Invoice>()

export class Invoice extends State.Compound<Invoice>()("Invoice", {
  auditCount: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Draft, InReview, Scheduled])
  static rules = rules(this, ({ on }) => [
    on(RecordAudit).update(Invoice, ({ target }) => ({
      auditCount: target.auditCount + 1,
    })),
  ])
}

export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(SubmitForReview, InReview, ({ event }) => ({
      submittedBy: event.submittedBy,
    })),
  ])
}

export class InReview extends State.Atomic<InReview>()("InReview", {
  submittedBy: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(AuthorizePayout, Scheduled, ({ event }) => ({
      memo: event.memo,
      amountCents: event.amountCents,
      releaseAt: event.releaseAt,
      flaggedLarge: event.isLarge(),
    }))
      .when(({ event }) => DateTime.isDateTime(event.releaseAt))
      .raise(RecordAudit, ({ event }) => ({
        reason: event.isLarge() ? "high-value-payout" : "standard-payout",
      })),
  ])
}

export class Scheduled extends State.Atomic<Scheduled>()("Scheduled", {
  memo: Schema.NonEmptyString,
  amountCents: Schema.Int,
  releaseAt: Schema.DateTimeUtc,
  flaggedLarge: Schema.Boolean,
}) {}

export const InvoiceChart = Statechart.make(Invoice, {
  accepts: [SubmitForReview, AuthorizePayout],
})
