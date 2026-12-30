import { type Frame } from "@radiantops/motive"
import { compile, Identity, Kernel, type Decision, type Stimulus } from "@radiantops/motive/driver"
import { Exit, Option, Schema } from "effect"
import {
  Disconnect,
  Disconnected,
  ExportJob,
  ExportJobChart,
  Finish,
  Render,
  RenderJobChart,
  RenderProgress,
  Restart,
  RetryRender,
} from "./ordered-retry-export.js"

type Packet = Extract<Stimulus, { _tag: "ChildEmit" | "ChildOutcome" | "ChildRetry" }>
interface Row {
  readonly packet: Packet
  outcome?: Decision["outcome"]
}

const parent = compile(ExportJobChart)
const renderer = compile(RenderJobChart)

function spawn(frame: Frame) {
  const member = frame.children[0]!
  return Kernel.boot(renderer, member.input, {
    instanceId: Identity.child(member),
    ancestors: frame.ancestry,
  }).snapshot
}

export const refLabel = (ref: string) => "ref-" + Identity.digest(ref).slice(0, 5)

export function label(packet: Packet) {
  if (packet._tag !== "ChildEmit") return packet._tag + " · through " + packet.through
  const { percent } = Schema.decodeUnknownSync(RenderProgress)(packet.event)
  return "ChildEmit #" + packet.n + " · " + percent + "%"
}

// Only the transport is manual. A row keeps its original coordinate even
// after the mounting state has left or the retry deadline has fired.
export class DeliveryQueue {
  frame = Kernel.boot(parent).snapshot
  child = spawn(this.frame)
  emitted = 0
  readonly rows: Row[] = []
  last?: { index: number; decision: Decision; before: Frame }
  get state() {
    return this.frame.configuration.at(-1)!
  }
  get progress() {
    return Option.getOrThrow(this.frame.at(ExportJob)).progress
  }
  get member() {
    return this.frame.children.at(0)
  }
  get canProduce() {
    return this.member?.status === "Running" && this.child._tag === "Running"
  }
  produce(action: "first" | "second" | "finish" | "disconnect") {
    const member = this.member
    if (!member || !this.canProduce) return
    if ((action === "first" && this.emitted !== 0) || (action === "second" && this.emitted !== 1)) return
    const event =
      action === "finish"
        ? Finish.make({ file: "guide.pdf" })
        : action === "disconnect"
          ? Disconnect.make({})
          : Render.make({ documentId: "guide", percent: action === "first" ? 40 : 80 })
    const step = Kernel.step(renderer, this.child, { _tag: "Event", event })
    this.child = step.snapshot
    const { mount, ref, attempt } = member
    const coordinate = { mount, ref, attempt }
    for (const item of step.plan) {
      if (item._tag !== "Emit" || !parent.mounts[mount]!.subscriptions.includes(item.address)) continue
      this.rows.push({
        packet: {
          ...coordinate,
          _tag: "ChildEmit",
          address: item.address,
          event: item.event,
          n: ++this.emitted,
        },
      })
    }
    const through = this.emitted
    if (this.child._tag === "Done") {
      this.rows.push({
        packet: { ...coordinate, _tag: "ChildOutcome", through, exit: Exit.succeed(this.child.value) },
      })
    } else if (this.child._tag === "Error") {
      const error = Option.getOrThrow(this.child.at(Disconnected)).error
      // A one-retry host with a manual clock, like the child-order kernel test.
      const at = step.meta.receivedAt
      this.rows.push({
        packet:
          attempt === 1
            ? {
                ...coordinate,
                _tag: "ChildRetry",
                through,
                journal: {
                  policy: RetryRender.name,
                  version: "1",
                  firstFailure: error,
                  evaluations: [{ at, error }],
                  deadline: at + 1000,
                },
              }
            : { ...coordinate, _tag: "ChildOutcome", through, exit: Exit.failCause(this.child.cause!) },
      })
    }
  }
  deliver(index: number) {
    const row = this.rows[index]
    if (!row) return
    const before = this.frame
    const decision = Kernel.step(parent, before, row.packet)
    this.frame = decision.snapshot
    row.outcome = decision.outcome
    this.last = { index, decision, before }
  }
  restart(action: "retry" | "replace") {
    const member = this.member
    if (!member || (action === "retry" && member.status !== "Retrying")) return
    if (action === "replace" && this.child._tag === "Running")
      this.child = Kernel.step(renderer, this.child, { _tag: "Cancel" }).snapshot
    const before = this.frame
    const decision =
      action === "retry"
        ? Kernel.step(parent, before, { ...member, _tag: "Retry" }, { now: member.deadline! })
        : Kernel.step(parent, before, { _tag: "Event", event: Restart.make({}) })
    this.frame = decision.snapshot
    this.child = spawn(this.frame)
    this.emitted = 0
    this.last = { index: -1, decision, before }
  }
}
