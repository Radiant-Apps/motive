import { Migration, Simulator, type Statechart } from "@radiantops/motive"
import { compile, Identity } from "@radiantops/motive/driver"
import { Effect, Option, Result, Schema } from "effect"
import * as factory from "./approval-factory.js"
import * as runtime from "./approval-runtime-data.js"

const { escalatedOrder } = runtime
const digest = (chart: Statechart.AnyStatechart) =>
  Identity.digest(Migration.canonical(compile(chart).manifest))
export const manifestDigest = digest(escalatedOrder)

export class OrderRun {
  sim: Simulator.Simulator

  constructor(
    readonly chart: Statechart.AnyStatechart,
    readonly name: string,
  ) {
    this.sim = Effect.runSync(Simulator.make(chart, { name }))
  }

  get unchanged() {
    const current = this.sim.snapshot.program.chart
    return current === escalatedOrder && digest(current) === manifestDigest
  }

  get reviewer() {
    const frame = this.sim.snapshot
    const placement = frame.program.nodes.find((node) => node.path === "OrderApproval")!
    const data = Option.getOrUndefined(frame.at(placement.ref))
    return data === undefined ? undefined : Schema.decodeUnknownSync(runtime.ApprovalReceipt)(data).reviewer
  }

  dispatch(action: string) {
    if (action === "reset") {
      this.sim = Effect.runSync(Simulator.make(this.chart, { name: this.name }))
      return
    }
    const events = this.sim.snapshot.program.manifest.accepts.includes("Assign") ? runtime : factory
    const event =
      action === "approve"
        ? events.Approve.make({})
        : action === "confirm"
          ? events.Confirm.make({})
          : runtime.Assign.make({ reviewer: action })
    this.sim = Result.getOrThrow(this.sim.send(event))
  }

  get lastStep() {
    const { snapshot, trace } = this.sim
    const last = trace.at(-1)!
    if (last.outcome !== "Step") return last.outcome + " · no sequence change"
    if (last.op === "make") return "Started in " + snapshot.configuration.at(-1)
    const { nodes } = snapshot.program
    const steps = last.step!.trace!
    if (steps[0]?.trigger === "e:Assign" && !steps[0].exits.length && !steps[0].entries.length)
      return "Assign · updated OrderApproval, stayed in " + nodes[snapshot.active.at(-1)!]!.tag
    return steps
      .flatMap(({ trigger, entries }) => {
        if (trigger === "terminal") return []
        const [, source, kind] = trigger.split(":")
        const command = trigger.startsWith("s:")
          ? "State." + kind!.toLowerCase() + "(" + nodes[Number(source)]!.path + ")"
          : source
        return [command, ...entries.map((i) => nodes[i]!.path)]
      })
      .join(" → ")
  }
}

export class Comparison {
  readonly standard = new OrderRun(factory.assembleOrder("standard"), "standard")
  readonly escalated = new OrderRun(factory.assembleOrder("escalated"), "escalated")
  error: string | undefined

  dispatch(command: string) {
    this.error = undefined
    if (command === "urgent") {
      try {
        factory.assembleOrder(command)
      } catch (error) {
        if (!Schema.isSchemaError(error)) throw error
        this.error = error.message + ", received " + JSON.stringify(command)
      }
      return
    }
    const [mode, action] = command.split("-")
    if (action && (mode === "standard" || mode === "escalated")) this[mode].dispatch(action)
  }
}
