import { Simulator, type OccurrenceMember } from "@radiantops/motive"
import { DateTime, Effect, Result } from "effect"
import { heartbeat } from "../../lessons/wave2e/charts/heartbeat.js"
import * as W from "../../lessons/wave2e/charts/serviceWindow.js"

type WindowRun = Simulator.Simulator<typeof W.ServiceWindowChart>
type Pulse = Effect.Success<ReturnType<typeof heartbeat>>
type Comparison = {
  readonly recovered: WindowRun
  readonly fork: WindowRun
  // A fork starts without a make entry. Keep its original frame for the ruler.
  readonly seed: WindowRun
}
type WindowClock = {
  readonly preset: "ServiceWindow"
  readonly sim: WindowRun
  readonly old?: string
  readonly comparison?: Comparison
}
type HeartbeatClock = {
  readonly preset: "Heartbeat"
  readonly sim: Pulse
  readonly duration: 100 | 0
}
export type Clock = (WindowClock | HeartbeatClock) & { readonly failure?: string }
export const origin = DateTime.toEpochMillis(W.startAt)
export function start(): WindowClock {
  return { preset: "ServiceWindow", sim: Effect.runSync(W.start) }
}

export function currentRight(sim: WindowRun) {
  const mount = sim.snapshot.program.locate(W.RightDeadline)
  return sim.snapshot.timers.find((t) => t.mount === mount)
}

export function operate(clock: Clock, action: string): Clock {
  if (action === "window") return clock.preset === "ServiceWindow" ? clock : start()
  if (action === "heartbeat" || action === "regular" || action === "immediate") {
    if (action === "heartbeat" && clock.preset === "Heartbeat") return clock
    const duration = action === "immediate" ? 0 : 100
    return { preset: "Heartbeat", duration, sim: Effect.runSync(heartbeat(duration)) }
  }
  if (clock.preset === "Heartbeat") {
    if (action !== "pulse") return clock
    const { sim, duration, preset } = clock
    const next = duration === 0 ? sim.advance(0) : sim.advanceTo(DateTime.makeUnsafe(310))
    return Result.isFailure(next)
      ? { ...clock, failure: next.failure._tag }
      : { preset, duration, sim: next.success }
  }
  const { preset, sim, comparison, old } = clock
  const live: WindowClock = { preset, sim, ...(old && { old }) }
  if (action === "compare") {
    if (comparison) return live
    const recovered = sim.crash()
    if (Result.isFailure(recovered)) return { ...clock, failure: recovered.failure._tag }
    const fork = Effect.runSync(
      Simulator.fromSnapshot(W.ServiceWindowChart, sim.snapshot, {
        startAt: sim.now,
        timers: W.timers,
      }),
    )
    return { ...live, comparison: { recovered: recovered.success, fork, seed: fork } }
  }

  const current = currentRight(sim)?.ref
  if (action === "restart" || action === "old" || action === "fire") {
    const ref = action === "old" ? old : current
    if (!ref) return clock
    const next =
      action === "restart" ? sim.send(W.RestartRight.make({})) : sim.fireTimer(W.RightDeadline, { ref })
    if (Result.isFailure(next)) return { ...clock, failure: next.failure._tag }
    return { ...live, sim: next.success, ...(action === "restart" && { old: ref }) }
  }

  function jump(run: WindowRun) {
    switch (action) {
      case "one":
      case "all":
        return run.advance("1 second")
      case "four":
        return run.advance("4 seconds")
      case "until":
        return run.advanceTo(DateTime.makeUnsafe(origin + 5000))
      case "reverse":
        return run.advanceTo(DateTime.makeUnsafe(origin + 2000))
    }
  }
  const next = jump(sim)
  if (!next) return clock
  if (Result.isFailure(next)) return { ...clock, failure: next.failure._tag }
  if (!comparison) return { ...live, sim: next.success }
  const recovered = jump(comparison.recovered)!
  const fork = jump(comparison.fork)!
  if (Result.isFailure(recovered)) return { ...clock, failure: recovered.failure._tag }
  if (Result.isFailure(fork)) return { ...clock, failure: fork.failure._tag }
  return {
    ...live,
    sim: next.success,
    comparison: { seed: comparison.seed, recovered: recovered.success, fork: fork.success },
  }
}

export type Interval = {
  readonly member: OccurrenceMember
  readonly name: string
  readonly start: number
  readonly end?: { readonly time: number; readonly seq: number; readonly superseded: boolean }
}

// Both programs own only singular timers. A send replaces Right, and a timer
// step retires exactly one ref, even when Beat re-arms on the same mount.
export function timeline(sim: WindowRun | Pulse, seed?: WindowRun) {
  const bars = new Map<string, Interval>()
  const fired = new Map<Simulator.TraceEntry, string>()
  const arm = (member: OccurrenceMember, start: number) => {
    const name = sim.snapshot.program.mounts[member.mount]!.name
    bars.set(member.ref, { member, name, start })
  }
  let previous = seed?.snapshot.timers ?? []
  if (seed) for (const member of previous) arm(member, DateTime.toEpochMillis(seed.now))
  for (const row of sim.trace) {
    if (!row.step) continue
    const { timers, seq } = row.step.snapshot
    for (const member of previous) {
      if (timers.some((t) => t.ref === member.ref)) continue
      const bar = bars.get(member.ref)!
      const superseded = row.op === "send"
      if (!superseded) fired.set(row, bar.name)
      bars.set(member.ref, { ...bar, end: { time: row.to, seq, superseded } })
    }
    for (const member of timers) if (!bars.has(member.ref)) arm(member, row.to)
    previous = timers
  }
  return { bars: [...bars.values()], fired }
}
