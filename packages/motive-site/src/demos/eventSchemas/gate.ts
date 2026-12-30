import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Approve, Finance, Legal } from "./approvals.js"

const rules = Rules.of<typeof ApprovalGate>()
class ApprovalGate extends State.Parallel<ApprovalGate>()("ApprovalGate") {
  static states = States.make(() => [FinanceReview, LegalReview])
}

function inside(event: Approve) {
  return { tag: event._tag, instance: event instanceof Approve, badge: event.badge() }
}

class FinanceReview extends State.Compound<FinanceReview>()("FinanceReview") {
  static states = States.make(() => [FinancePending, FinanceCleared])
  static rules = rules(this, ({ on }) => [on(Finance.Reject, FinancePending)])
}
class FinancePending extends State.Atomic<FinancePending>()("FinancePending") {
  static rules = rules(this, ({ on }) => [
    on(Finance.Approve, FinanceCleared, ({ event }) => inside(event)),
  ])
}
const evidence = { tag: Schema.String, instance: Schema.Boolean, badge: Schema.String }
export class FinanceCleared extends State.Atomic<FinanceCleared>()("FinanceCleared", evidence) {}

class LegalReview extends State.Compound<LegalReview>()("LegalReview") {
  static states = States.make(() => [LegalPending, LegalCleared])
  static rules = rules(this, ({ on }) => [on(Legal.Reject, LegalPending)])
}
class LegalPending extends State.Atomic<LegalPending>()("LegalPending") {
  static rules = rules(this, ({ on }) => [on(Legal.Approve, LegalCleared, ({ event }) => inside(event))])
}
export class LegalCleared extends State.Atomic<LegalCleared>()("LegalCleared", evidence) {}

export const GateChart = Statechart.make(ApprovalGate, { accepts: [Finance, Legal] })
