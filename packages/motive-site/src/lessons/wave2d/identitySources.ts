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

export function signoffGate(mode: "standard"): ReturnType<typeof standardGate>
export function signoffGate(mode: "escalated"): ReturnType<typeof escalatedGate>
export function signoffGate(mode: GateMode) {
  return mode === "standard" ? standardGate() : escalatedGate()
}

export const DeploymentInput = Schema.Struct({
  changeId: Schema.NonEmptyString,
})

export function assembleDeployment(rawMode: unknown): Statechart.AnyStatechart {
  const mode = Schema.decodeUnknownSync(GateMode)(rawMode)
  if (mode === "standard") {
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
export const rolloutSource = `import * as Motive from "@radiantops/motive"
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
export default rollout`
