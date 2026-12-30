// Generated from the live gate examples by parameterization.test.ts --update.
export const deploymentSource = `import { Activity, Component, Migration, Rules, State, Statechart, States } from "@radiantops/motive"
import { compile } from "@radiantops/motive/driver"
import { Schema } from "effect"

export const Approve = Schema.TaggedStruct("Approve", {})
export const Confirm = Schema.TaggedStruct("Confirm", {})
export const AssignApprover = Schema.TaggedStruct("AssignApprover", {
  approver: Schema.NonEmptyString,
})
export const GateMode = Schema.Literals(["standard", "escalated"])
export type GateMode = typeof GateMode.Type

const RecordSignoff = Activity.make("RecordSignoff", {
  success: Schema.Void,
})

function standardGate() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(RecordSignoff),
        on(RecordSignoff.Done),
        on(Approve, Approved),
      ])
    }
    class Approved extends State.Done<Approved>()("Approved") {}
    return Approval
  })
}

function escalatedGate() {
  return Component.make(() => {
    const rules = Rules.of<typeof Approval>()
    class Approval extends State.Compound<Approval>()("Approval") {
      static states = States.make(() => [Pending, Escalated, Approved])
    }
    class Pending extends State.Atomic<Pending>()("Pending") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(RecordSignoff),
        on(RecordSignoff.Done),
        on(Approve, Escalated),
      ])
    }
    class Escalated extends State.Atomic<Escalated>()("Escalated") {
      static rules = rules(this, ({ on }) => [on(Confirm, Approved)])
    }
    class Approved extends State.Done<Approved>()("Approved") {}
    return Approval
  })
}

function signoffGate(mode: "standard"): ReturnType<typeof standardGate>
function signoffGate(mode: "escalated"): ReturnType<typeof escalatedGate>
function signoffGate(mode: GateMode) {
  return mode === "standard" ? standardGate() : escalatedGate()
}

const DeploymentInput = Schema.Struct({
  changeId: Schema.NonEmptyString,
})

export function assembleDeployment(
  rawMode: unknown,
  edit?: "counter" | "reorder",
): Statechart.AnyStatechart {
  const mode = Schema.decodeUnknownSync(GateMode)(rawMode)
  if (mode === "standard") {
    const Gate = signoffGate(mode)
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

  const Gate = signoffGate(mode)
  const rules = Rules.of<typeof Deployment>()
  class Deployment extends State.Compound<Deployment>()("Deployment", {
    changeId: Schema.NonEmptyString,
    approver: Schema.optionalKey(Schema.NonEmptyString),
  }) {
    static states = States.make(() => [ReleaseApproval, SignedOff])
    static rules = rules(this, ({ on }) => [
      on(AssignApprover).update(Deployment, ({ event }) => ({ approver: event.approver })),
      on(State.done(ReleaseApproval), SignedOff),
    ])
  }
  class ReleaseApproval extends Gate.as<ReleaseApproval>()("ReleaseApproval") {}
  class SignedOff extends State.Done<SignedOff>()("SignedOff") {}
  return Statechart.make(Deployment, {
    input: DeploymentInput,
    init: ({ input }) => [new Deployment({ changeId: input.changeId })],
    accepts: [Approve, Confirm, AssignApprover],
  })
}

export const standardDeployment = assembleDeployment("standard")
export const standardManifest = compile(standardDeployment).manifest
export const standardCanonical = Migration.canonical(standardManifest)`
export const rolloutSource = `import { Activity, Component, Rules, State, Statechart, States } from "@radiantops/motive"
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
export default rollout`
export const collisionsSource = `import { Activity, Component, Rules, State, Statechart, States } from "@radiantops/motive"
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
}`
