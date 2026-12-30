import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CheckInput = Schema.Struct({
  applicantId: Schema.NonEmptyString,
})

export const Clear = Schema.TaggedStruct("Clear", {
  referenceId: Schema.NonEmptyString,
})
export const Flagged = Schema.TaggedStruct("Flagged", {
  referenceId: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
})
export const ScreeningReport = Schema.Union([Clear, Flagged])

export const VerificationReceipt = Schema.Struct({
  referenceId: Schema.NonEmptyString,
  approvedBy: Schema.NonEmptyString,
})

export const DeclineReason = Schema.TaggedStruct("ComplianceDeclined", {
  referenceId: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
})

export const ApproveReview = Schema.TaggedStruct("ApproveReview", {
  officer: Schema.NonEmptyString,
})
export const DeclineReview = Schema.TaggedStruct("DeclineReview", {
  reason: Schema.NonEmptyString,
})

export const RunSanctionsCheck = Activity.make("RunSanctionsCheck", {
  input: CheckInput,
  success: ScreeningReport,
})

const checkRules = Rules.of<typeof IdentityCheck>()

export class IdentityCheck extends State.Compound<IdentityCheck>()("IdentityCheck") {
  static states = States.make(() => [Screening, AwaitingOfficerReview, Verified, Declined])
}

export class Screening extends State.Atomic<Screening>()("Screening", CheckInput.fields) {
  static rules = checkRules(this, ({ invoke, on }) => [
    invoke(RunSanctionsCheck, ({ state }) => ({ applicantId: state.applicantId })),
    on(RunSanctionsCheck.Done, ({ match }) =>
      match
        .tag("Clear", (then) =>
          then(Verified, ({ event }) => ({
            referenceId: event.value.referenceId,
            approvedBy: "automated",
          })),
        )
        .tag("Flagged", (then) =>
          then(AwaitingOfficerReview, ({ event }) => ({
            referenceId: event.value.referenceId,
            reason: event.value.reason,
          })),
        )
        .exhaustive(),
    ),
  ])
}

export class AwaitingOfficerReview extends State.Atomic<AwaitingOfficerReview>()("AwaitingOfficerReview", {
  referenceId: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
}) {
  static rules = checkRules(this, ({ on }) => [
    on(ApproveReview, Verified, ({ state, event }) => ({
      referenceId: state.referenceId,
      approvedBy: event.officer,
    })),
    on(DeclineReview, Declined, ({ state, event }) =>
      DeclineReason.make({
        referenceId: state.referenceId,
        reason: event.reason,
      }),
    ),
  ])
}

export class Verified extends State.Done<Verified>()("Verified", VerificationReceipt) {}
export class Declined extends State.Error<Declined>()("Declined", DeclineReason) {}

export const IdentityCheckChart = Statechart.make(IdentityCheck, {
  input: CheckInput,
  init: ({ input }) => [new Screening(input)],
  accepts: [ApproveReview, DeclineReview],
})
