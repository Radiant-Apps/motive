import { Simulator, Violation, type Frame } from "@radiantops/motive"
import { Effect, Result, Schema } from "effect"
import * as normal from "../../lessons/wave2f/charts/drain.js"
import * as cycle from "../../lessons/wave2f/charts/loop.js"
import { Audit, completion } from "./completion.js"
import { skipped } from "./skipped.js"

export const presets = ["Raise + always", "Queue with State.done", "Eventless cycle"] as const
export type Preset = (typeof presets)[number]
export const head = (frame: Frame) => frame.configuration.at(-1) + " #" + frame.seq
const failure = Schema.Struct({ chart: Schema.String, limit: Schema.Int, trigger: Schema.String })
export interface Round {
  index: number
  trigger: string
  active: string
  queue: string[]
  popped?: string
}

export function inspect(preset: Preset, always: boolean, send: boolean) {
  const chart =
    preset === presets[2]
      ? cycle.PipelineChart
      : preset === presets[1]
        ? completion
        : always
          ? normal.PipelineChart
          : skipped
  const before = Effect.runSync(Simulator.make(chart))
  const initial = head(before.snapshot)
  const rounds: Round[] = []
  const start = { initial, rounds, ignored: undefined, final: undefined, abort: undefined }
  if (!send) return start
  const result = before.send(normal.Drain.make({}))
  if (Result.isFailure(result)) {
    const fault = result.failure
    if (!(fault instanceof Violation) || fault._tag !== "MicrostepLimitExceeded") throw fault
    return { ...start, abort: { law: fault._tag, ...Schema.decodeUnknownSync(failure)(fault.context) } }
  }
  const { snapshot, trace } = result.success
  const { nodes } = snapshot.program
  const active = new Set(before.snapshot.active)
  const queue: string[] = []
  // The public trace records winners, not the fold's private FIFO. Project just
  // these charts' payloadless raises and nested Done entries in execution order.
  function raises(actions: (typeof nodes)[number]["actions"]["entry"]) {
    for (const action of actions) {
      if (action.kind !== "raise") continue
      if (action.event === normal.Finish) queue.push("Finish")
      else if (action.event === Audit) queue.push("Audit")
      else throw new Error("Unknown Pipeline raise")
    }
  }
  for (const row of trace.at(-1)!.step!.trace!) {
    const trigger = row.trigger.startsWith("s:")
      ? "State.done(" + nodes[Number(row.trigger.split(":")[1])]!.tag + ")"
      : row.trigger.slice(2) || "always"
    const popped = row.index > 1 && row.trigger ? queue.shift() : undefined
    if (popped && popped !== trigger) throw new Error("Pipeline FIFO disagrees with the trace")
    for (const i of row.exits) active.delete(i)
    for (const winner of row.winners) {
      const edge = nodes[winner.source]!.dispatch[row.trigger]!.find((e) => e.position === winner.position)!
      raises(edge.actions)
    }
    for (const i of row.entries) {
      const node = nodes[i]!
      active.add(i)
      raises(node.actions.entry)
      if (node.kind === "Done") queue.push("State.done(" + nodes[node.parent]!.tag + ")")
    }
    const leaves = [...active].map((i) => nodes[i]!).filter((n) => !n.children.length)
    rounds.push({
      index: row.index,
      trigger,
      active: leaves.map((n) => n.path).join(" + "),
      queue: [...queue],
      ...(popped && { popped }),
    })
  }
  return { ...start, final: head(snapshot), ignored: queue.at(0) }
}
