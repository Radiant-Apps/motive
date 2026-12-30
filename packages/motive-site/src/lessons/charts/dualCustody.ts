import { Guard, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const ApprovePrimary = Schema.TaggedStruct("ApprovePrimary", {})
const ApproveEscort = Schema.TaggedStruct("ApproveEscort", {})
const RemindPrimary = Schema.TaggedStruct("RemindPrimary", {})
const rules = Rules.of<typeof DualCustody>()

class DualCustody extends State.Parallel<DualCustody>()("DualCustody") {
  static states = States.make(() => [PrimaryCheck, EscortCheck])
  static rules = rules(this, ({ on }) => [on(RemindPrimary).when(Guard.not(Guard.done(PrimaryCheck)))])
}
class PrimaryCheck extends State.Compound<PrimaryCheck>()("PrimaryCheck") {
  static states = States.make(() => [AwaitingPrimary, PrimaryApproved])
}
class AwaitingPrimary extends State.Atomic<AwaitingPrimary>()("AwaitingPrimary") {
  static rules = rules(this, ({ on }) => [on(ApprovePrimary, PrimaryApproved)])
}
class PrimaryApproved extends State.Done<PrimaryApproved>()("PrimaryApproved") {}
class EscortCheck extends State.Compound<EscortCheck>()("EscortCheck") {
  static states = States.make(() => [AwaitingEscort, EscortApproved])
}
class AwaitingEscort extends State.Atomic<AwaitingEscort>()("AwaitingEscort") {
  static rules = rules(this, ({ on }) => [on(ApproveEscort, EscortApproved).when(Guard.done(PrimaryCheck))])
}
class EscortApproved extends State.Done<EscortApproved>()("EscortApproved") {}

export const DualCustodyChart = Statechart.make(DualCustody, {
  accepts: [ApprovePrimary, ApproveEscort, RemindPrimary],
})
