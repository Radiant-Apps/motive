import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { Approve, AssignApprover, DeploymentInput, signoffGate } from "./deployment.js"

export function variant(edit: "counter" | "reorder"): Statechart.AnyStatechart {
  const Gate = signoffGate("standard")
  const rules = Rules.of<typeof Deployment>()
  class Deployment extends State.Compound<Deployment>()("Deployment", {
    changeId: Schema.NonEmptyString,
    approver: Schema.optionalKey(Schema.NonEmptyString),
  }) {
    static states = States.make(() => [ReleaseApproval, SignedOff])
    static rules = rules(this, ({ on }) => {
      const assign = on(AssignApprover).update(Deployment, ({ event }) => ({
        approver: event.approver,
      }))
      const finish = on(State.done(ReleaseApproval), SignedOff)
      return edit === "reorder" ? [finish, assign] : [assign, finish]
    })
  }
  class ReleaseApproval extends Gate.as<ReleaseApproval>()(
    edit === "counter" ? "ReleaseApproval2" : "ReleaseApproval",
  ) {}
  class SignedOff extends State.Done<SignedOff>()("SignedOff") {}
  return Statechart.make(Deployment, {
    input: DeploymentInput,
    init: ({ input }) => [new Deployment({ changeId: input.changeId })],
    accepts: [Approve, AssignApprover],
  })
}
