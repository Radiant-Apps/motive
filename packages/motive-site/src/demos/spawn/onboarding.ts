import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { CheckInput, IdentityCheckChart, VerificationReceipt } from "./identityCheck.js"

export { AwaitingOfficerReview, Flagged, IdentityCheckChart } from "./identityCheck.js"

export const BeginVerification = Schema.TaggedStruct("BeginVerification", {})
export const WithdrawApplication = Schema.TaggedStruct("WithdrawApplication", {
  reason: Schema.NonEmptyString,
})

export const Verification = IdentityCheckChart.as("Verification")

const onboardingRules = Rules.of<typeof Onboarding>()

export class Onboarding extends State.Compound<Onboarding>()("Onboarding", {
  applicantId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Submitted, Verifying, Approved, Rejected, Withdrawn])
}

export class Submitted extends State.Atomic<Submitted>()("Submitted") {
  static rules = onboardingRules(this, ({ on }) => [on(BeginVerification, Verifying)])
}

export class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = onboardingRules(this, ({ spawn, on }) => [
    spawn(
      Verification,
      Query.gen(function* () {
        return { applicantId: (yield* Onboarding).applicantId }
      }),
    ),
    on(Verification.Done, Approved, ({ event }) => event.value),
    on(Verification.Error, Rejected, ({ event }) => ({
      referenceId: event.error.referenceId,
      reason: event.error.reason,
    })),
    on(WithdrawApplication, Withdrawn, ({ event }) => ({ reason: event.reason })),
  ])
}

export class Approved extends State.Done<Approved>()("Approved", VerificationReceipt) {}

export class Rejected extends State.Error<Rejected>()(
  "Rejected",
  Schema.Struct({
    referenceId: Schema.NonEmptyString,
    reason: Schema.NonEmptyString,
  }),
) {}

export class Withdrawn extends State.Atomic<Withdrawn>()("Withdrawn", {
  reason: Schema.NonEmptyString,
}) {}

export const OnboardingChart = Statechart.make(Onboarding, {
  input: CheckInput,
  init: ({ input }) => [new Onboarding(input)],
  accepts: [BeginVerification, WithdrawApplication],
})
