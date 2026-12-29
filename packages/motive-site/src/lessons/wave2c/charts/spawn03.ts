import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Verify = Schema.TaggedStruct("Verify", { record: Schema.String })
const identityRules = Rules.of<typeof IdentityCheck>()

export class IdentityCheck extends State.Compound<IdentityCheck>()("IdentityCheck") {
  static states = States.make(() => [Checking, Verified])
}
export class Checking extends State.Atomic<Checking>()("Checking") {
  static rules = identityRules(this, ({ on }) => [on(Verify, Verified, ({ event }) => event.record)])
}
export class Verified extends State.Done<Verified>()("Verified", Schema.String) {}
export const IdentityCheckChart = Statechart.make(IdentityCheck, { accepts: [Verify] })

const Verification = IdentityCheckChart.as("Verification")
const rules = Rules.of<typeof Onboarding>()
export class Onboarding extends State.Compound<Onboarding>()("Onboarding") {
  static states = States.make(() => [Verifying, Approved])
}
export class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = rules(this, ({ spawn, on }) => [spawn(Verification), on(Verification.Done, Approved)])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}
export const OnboardingChart = Statechart.make(Onboarding)

export default OnboardingChart
