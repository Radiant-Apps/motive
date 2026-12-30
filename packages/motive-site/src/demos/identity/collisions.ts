import { Activity, Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Approve = Schema.TaggedStruct("Approve", {})
const RecordSignoff = Activity.make("RecordSignoff", { success: Schema.Void })

function gate(event = Approve) {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ on, invoke }) => [
        invoke(RecordSignoff),
        on(RecordSignoff.Done),
        on(event, Approved),
      ])
    }
    class Approved extends State.Done<Approved>()("Approved") {}
    return Approval
  })
}

// Test a bare Approve address shared by both regions.
export function bareAddress(split: boolean): Statechart.AnyStatechart {
  const first = gate()
  const second = gate(split ? Schema.TaggedStruct("Approve", {}) : Approve)
  class Rollout extends State.Parallel<Rollout>()("Rollout") {
    static states = States.make(() => [Security, Platform])
  }
  class Security extends first.as<Security>()("Security") {}
  class Platform extends second.as<Platform>()("Platform") {}
  return Statechart.make(Rollout, { accepts: [Approve] })
}

const Gate = gate()
export function siblings(duplicate: boolean): Statechart.AnyStatechart {
  class Rollout extends State.Parallel<Rollout>()("Rollout") {
    static states = States.make(() => [Security, Platform])
  }
  class Security extends Gate.as<Security>()("Security") {}
  class Platform extends Gate.as<Platform>()("Platform") {}
  if (duplicate) {
    class Second extends Gate.as<Second>()("Security") {}
    // @ts-expect-error SiblingTagsMustBeDistinct. Exercise the runtime check too.
    Object.assign(Rollout, { states: States.make(() => [Security, Second]) })
  }
  return Statechart.make(Rollout, { accepts: [Approve] })
}

export function branches(reuse: boolean): Statechart.AnyStatechart {
  const host = Rules.of<typeof Rollout>()
  class Rollout extends State.Parallel<Rollout>()("Rollout") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends State.Compound<Left>()("Left") {
    static rules = host(this, ({ on }) => [on(State.done(Security))])
    static states = States.make(() => [Security])
  }
  class Security extends Gate.as<Security>()("Security") {}
  class Right extends State.Compound<Right>()("Right") {
    static rules = host(this, ({ on }) => [on(State.done(Platform))])
    static states = States.make(() => [Platform])
  }
  class Platform extends Gate.as<Platform>()("Platform") {}
  // A dynamic tree can arrive without TypeScript's proof of unique mounts.
  if (reuse) Object.assign(Right, { states: States.make(() => [Security]) })
  return Statechart.make(Rollout, { accepts: [Approve] })
}
