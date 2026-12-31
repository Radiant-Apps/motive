import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const CheckRecord = Activity.make("CheckRecord", { success: Schema.String })
const rules = Rules.of<typeof Onboarding>()
export class Onboarding extends State.Compound<Onboarding>()("Onboarding") {
  static states = States.make(() => [Verifying, Approved])
}
export class Verifying extends State.Atomic<Verifying>()("Verifying") {
  static rules = rules(this, ({ invoke, on }) => [invoke(CheckRecord), on(CheckRecord.Done, Approved)])
}
export class Approved extends State.Atomic<Approved>()("Approved") {}
export const OnboardingChart = Statechart.make(Onboarding)
