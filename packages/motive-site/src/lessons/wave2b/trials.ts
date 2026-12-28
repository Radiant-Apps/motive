import { Simulator, type Statechart } from "@radiantops/motive"
import { Effect, Result } from "effect"
import { readout, type Execution } from "../runtime.js"

export function start(chart: Statechart.AnyStatechart, timers: Simulator.Options["timers"] = {}) {
  return Effect.runSync(Simulator.make(chart, { timers }))
}
export type Run = ReturnType<typeof start>

export function send(run: Run, event: Parameters<Run["send"]>[0]) {
  return Result.getOrThrow(run.send(event))
}

export function paths(run: Execution, phase: "entries" | "exits") {
  const { snapshot, trace } = run
  return (
    trace
      .at(-1)
      ?.step?.trace?.flatMap((step) =>
        step[phase].map((index) => snapshot.program.nodes[index]!.path || snapshot.chartName),
      )
      .join(" → ") || "None"
  )
}

// References include the full owner path. Format Ref/v1 tuples in the same
// readable Name · gen N style used across lessons while keeping distinct
// revisions, keys, microsteps, or ordinals distinguishable.
export function refEnd(ref: string) {
  try {
    const data: unknown = JSON.parse(ref)
    if (
      Array.isArray(data) &&
      data[0] === "Ref/v1" &&
      typeof data[3] === "string" &&
      typeof data[5] === "number"
    ) {
      const name = data[3].split("/").at(-1)
      if (typeof name === "string") {
        const key = typeof data[4] === "string" ? " · " + data[4] : ""
        const ordinal = typeof data[7] === "number" && data[7] > 0 ? " · #" + data[7] : ""
        return `${name}${key} · gen ${data[5]}${ordinal}`
      }
    }
  } catch {
    // Fall through to tail display for non-Ref/v1 strings.
  }
  return "…" + ref.slice(-11)
}

export function timer(run: Execution, label: string) {
  const initial = run.trace[0]!.step!.snapshot.timers[0]!.ref
  const current = run.snapshot.timers[0]!.ref
  return [
    readout("Timer lifetime", current === initial ? "Original" : "Replaced"),
    readout(label + " ref now", refEnd(current)),
    readout(label + " ref at start", refEnd(initial)),
  ]
}

export function commits(run: Execution) {
  const sends = run.trace.filter((step) => step.op === "send")
  return [
    readout("External sends", sends.length),
    readout("Commits after start", sends.filter((row) => row.step?.committed).length),
    readout("Last send · microsteps", sends.at(-1)?.step?.microsteps ?? 0),
  ]
}
