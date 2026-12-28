import { Activity, Component, Rules, State, Statechart, States, check } from "@radiantops/motive"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Reset = Schema.TaggedStruct("Reset", {})
const RecordVote = Activity.make("RecordVote", { success: Schema.Never })
function approval(vote = RecordVote, event = Approve) {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
      static rules = rules(this, ({ on }) => [on(event, Approved)])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ invoke }) => [invoke(vote)])
    }
    class Approved extends State.Atomic<Approved>()("Approved") {}
    return Approval
  })
}

export type Choice = "reuse" | "fresh" | "event" | "activity" | "shadow"
export function pair(choice: Choice): Statechart.AnyStatechart {
  const first = approval()
  const second =
    choice === "reuse"
      ? first
      : approval(
          choice === "activity" ? Activity.make("RecordVote", { success: Schema.Never }) : RecordVote,
          choice === "event" ? Schema.TaggedStruct("Approve", {}) : Approve,
        )
  const host = Rules.of<typeof Reviews>()
  class Reviews extends State.Parallel<Reviews>()("Reviews") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends first.as<Left>()("Left") {}
  class Right extends second.as<Right>()("Right") {
    static rules = host(this, ({ on }) => [on(choice === "shadow" ? Approve : Reset, Right.Pending)])
  }
  const result = Statechart.make(Reviews, { accepts: [Approve, Reset] })
  check(result)
  return result
}
export const chart = pair("reuse")

// At a JavaScript boundary the hierarchy can arrive without tuple proofs.
export function hierarchy(kind: "sibling" | "mount" | "fixed") {
  const Approval = approval()
  class Reviews extends State.Parallel<Reviews>()("Reviews") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends State.Compound<Left>()("Left") {
    static states = States.make(() => [Primary])
  }
  class Primary extends Approval.as<Primary>()("Primary") {}
  class Right extends State.Compound<Right>()("Right") {
    static states = States.make(() => [Secondary])
  }
  class Secondary extends Approval.as<Secondary>()("Secondary") {}
  if (kind === "sibling")
    Object.assign(Reviews, { states: Reflect.apply(States.make, States, [() => [Left, Left]]) })
  if (kind === "mount") Object.assign(Right, { states: States.make(() => [Primary]) })
  const result = Statechart.make(Reviews, { accepts: [Approve] })
  check(result)
  return [...result.paths.values()]
}

export default chart
