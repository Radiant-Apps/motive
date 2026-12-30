import { Violation } from "@radiantops/motive"
import { Identity, type Decision } from "@radiantops/motive/driver"
import { Cause, Exit, Result, Schema } from "effect"
import { Run } from "../../lessons/wave2c/lab.js"
import {
  AbortRollout,
  Finish,
  FinishRegion,
  RegionChart,
  Regions,
  Reject,
  RejectRegion,
  Results,
  SetPolicy,
  rollout,
} from "./rollout.js"

type Policy = Parameters<typeof rollout>[0]
const encode = Schema.encodeSync(Schema.toCodecJson(Results))

function commit(run: Run, stimulus: string) {
  const step: Decision = run.trace.at(-1)!.step!
  const { program, seq } = step.snapshot
  const names = (indices: readonly number[]) => indices.map((id) => program.nodes[id]!.tag)
  const rows = step.trace!.map(({ index, trigger, exits, entries }) => {
    const [kind, id, channel] = trigger.split(":")
    const rule =
      kind === "w" ? program.mounts[Number(id)]!.name + "." + channel : kind === "e" ? id! : trigger
    return { index, rule, exits: names(exits), entries: names(entries) }
  })
  const mail = step.plan.find((intent) => intent._tag === "Send")
  return { seq, stimulus, rows, mail: mail && mail.address + " → " + mail.member.key }
}

export class RolloutLab {
  readonly machine: ReturnType<typeof rollout>
  readonly parent: Run
  readonly children: { key: string; child: Run; channel?: string }[]
  readonly history: ReturnType<typeof commit>[]
  diagnostic?: string

  constructor(
    public policy: Policy = "Record",
    readonly empty = false,
  ) {
    this.machine = rollout(policy, empty)
    this.parent = new Run(this.machine.chart)
    this.children = this.parent.frame.children.map(({ key }) => ({
      key: key!,
      child: new Run(RegionChart, this.parent, key),
    }))
    this.history = [commit(this.parent, "boot")]
  }

  get phase() {
    return this.parent.frame._tag === "Running" ? this.parent.state : this.parent.frame._tag
  }

  private capture(stimulus: string) {
    const step = commit(this.parent, stimulus)
    this.history.push(step)
    for (const intent of this.parent.plan) {
      if (intent._tag !== "Stop") continue
      const peer = this.children.find(
        ({ child }) => child.frame.instanceId === Identity.child(intent.member),
      )
      if (peer?.child.frame._tag === "Running") peer.child.step({ _tag: "Cancel" })
    }
    return step
  }

  dispatch(command: string): RolloutLab {
    const [action, key] = command.split(":")
    if (action === "Reset") return new RolloutLab()
    if (action === "Empty" || action === "Three") return new RolloutLab(this.policy, action === "Empty")
    if (action === "Unhandled") return new RolloutLab(action)
    delete this.diagnostic
    const active = this.phase === "RollingOut"
    const parent = this.parent
    if (action === "Record" || action === "Halt") {
      if (!active || this.policy === "Unhandled") return new RolloutLab(action)
      if (action !== this.policy) {
        parent.accept(parent.sim.send(SetPolicy.make({ halt: action === "Halt" })))
        this.capture("SetPolicy")
        this.policy = action
      }
      return this
    }
    if (!active) return this
    if (action === "Abort") {
      parent.accept(parent.sim.send(AbortRollout.make({})))
      this.capture("AbortRollout")
      return this
    }
    const row = this.children.find((item) => item.key === key)
    if (!row || !key) return this
    const { child } = row
    if (action === "Defect" || action === "Mixed") {
      if (child.frame._tag !== "Running") return this
      const die = Cause.die("Adapter offline")
      const cause = action === "Mixed" ? Cause.combine(Cause.fail("quota"), die) : die
      child.step({ _tag: "Escalate", cause })
      // Consume the terminal decision directly. Forking the escalated parent
      // would validate a mixed Fail against the parent's Never error schema.
      parent.accept(parent.sim.rejectChild(Regions, key, cause))
    } else if (action === "Finish" || action === "Reject" || action === "Again") {
      const event = (action === "Reject" ? RejectRegion : FinishRegion).make({ key })
      const next = parent.sim.send(event)
      if (Result.isFailure(next)) {
        if (!(next.failure instanceof Violation)) throw next.failure
        this.diagnostic = next.failure._tag + " · " + key
        return this
      }
      parent.accept(next)
      this.capture(event._tag)
      const mail = parent.plan.find((intent) => intent._tag === "Send")
      if (!mail || Identity.child(mail.member) !== child.frame.instanceId)
        throw new Error("Wrong recipient")
      child.accept(child.sim.send(Schema.decodeUnknownSync(Schema.Union([Finish, Reject]))(mail.event)))
      parent.deliver(child, "ChildOutcome")
    } else return this
    const step = this.capture("ChildOutcome(" + key + ")")
    const channel = step.rows.find(({ rule }) => rule.startsWith("Regions.Member"))
    if (channel) row.channel = channel.rule.slice("Regions.".length)
    return this
  }

  read() {
    const { frame } = this.parent
    const { progress, exits, hasRecord } = this.machine.read(frame)
    const members = this.children.map(({ key, child, channel }) => ({
      key,
      channel,
      seq: child.frame.seq,
      state:
        child.frame._tag === "Escalated" || child.frame._tag === "Cancelled"
          ? child.frame._tag
          : child.state,
      slot: frame.children.find((item) => item.key === key)?.status ?? "Retired",
    }))
    return {
      phase: this.phase,
      seq: frame.seq,
      token: Object.values(frame.work)[0]?.token,
      progress,
      members,
      exits,
      json: hasRecord ? JSON.stringify(encode(exits), null, 2) : undefined,
    }
  }
}

export function describe(exit: Exit.Exit<string, string>) {
  if (Exit.isSuccess(exit)) return "Exit.succeed(" + JSON.stringify(exit.value) + ")"
  const reasons = exit.cause.reasons.map((reason) =>
    Cause.isFailReason(reason)
      ? "Fail(" + JSON.stringify(reason.error) + ")"
      : Cause.isDieReason(reason)
        ? "Die(" + JSON.stringify(reason.defect) + ")"
        : "Interrupt",
  )
  return "Exit.failCause(" + reasons.join(" + ") + ")"
}
