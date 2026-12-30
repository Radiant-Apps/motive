import * as Motive from "@radiantops/motive"
import { Schema } from "effect"

const { Activity, Component, Rules, State, States } = Motive
const Approve = Schema.TaggedStruct("Approve", {})
export const Reset = Schema.TaggedStruct("Reset", {})
export const RecordSignoff = Activity.make("RecordSignoff", { success: Schema.Void })

export function gate(record = RecordSignoff) {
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

const SecurityGate = gate(RecordSignoff)
const PlatformGate = gate(RecordSignoff)
const host = Rules.of<typeof Rollout>()
class Rollout extends State.Parallel<Rollout>()("Rollout") {
  static states = States.make(() => [Security, Platform])
  static rules = host(this, ({ on }) => [on(Platform.events.Approve)])
}
class Security extends SecurityGate.as<Security>()("Security") {}
class Platform extends PlatformGate.as<Platform>()("Platform") {
  static rules = host(this, ({ on }) => [on(Reset, Platform.Pending)])
}

const accepts = [Security.events.Approve, Platform.events.Approve, Reset] as const
export const rollout: Motive.Statechart.ChartOf<typeof Rollout, typeof accepts> = Motive.Statechart.make(
  Rollout,
  {
    accepts,
  },
)
export default rollout
