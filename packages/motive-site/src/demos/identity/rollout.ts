import { Activity, Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Approve = Schema.TaggedStruct("Approve", {})
const Reset = Schema.TaggedStruct("Reset", {})
const RecordSignoff = Activity.make("RecordSignoff", { success: Schema.Void })

function gate(record = RecordSignoff) {
  return Component.make(({ namespace }) => {
    const e = namespace([Approve])
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
      static rules = rules(this, ({ on }) => [on(e.Approve, Approved)])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ invoke, on }) => [invoke(record), on(record.Done)])
    }
    class Approved extends State.Done<Approved>()("Approved") {}
    return Approval
  })
}

export type Construction = "reuse" | "fresh" | "activity" | "shadow"

export function buildRollout(choice: Construction): Statechart.AnyStatechart {
  const first = gate()
  const record =
    choice === "activity" ? Activity.make("RecordSignoff", { success: Schema.Void }) : RecordSignoff
  const second = choice === "reuse" ? first : gate(record)
  const host = Rules.of<typeof Rollout>()
  class Rollout extends State.Parallel<Rollout>()("Rollout") {
    static states = States.make(() => [Security, Platform])
  }
  class Security extends first.as<Security>()("Security") {}
  class Platform extends second.as<Platform>()("Platform") {
    static rules = host(this, ({ on }) => [
      on(choice === "shadow" ? Platform.events.Approve : Reset, Platform.Pending),
    ])
  }
  return Statechart.make(Rollout, {
    accepts: [Security.events.Approve, Platform.events.Approve, Reset],
  })
}

export const rollout = buildRollout("reuse")
export default rollout
