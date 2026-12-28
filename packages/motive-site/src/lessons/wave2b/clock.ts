import type { Statechart, Timer } from "@radiantops/motive"
import { DateTime, Result } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
import type { BeginWaiting, Complete } from "./charts/timersAndArm03.js"
import type { CancelDeadline, RestartDeadline } from "./charts/restartAndCancel02.js"
import { refEnd, send, start, type Run } from "./trials.js"

export function ms(time: number | undefined) {
  return time === undefined ? "None" : time + " ms"
}

export function clock(run: Run) {
  return [
    readout("Virtual clock", ms(DateTime.toEpochMillis(run.now))),
    readout("Mounted timers", run.snapshot.timers.length),
    readout("Sequence", run.snapshot.seq),
  ]
}

export function advances(run: Run, ...steps: number[]) {
  const started = !run.snapshot.configuration.includes("Idle")
  return steps.map((n) => action(String(n), "Advance " + ms(n), "advance", started))
}

export function advance(run: Run, id: string): Run {
  return Result.getOrThrow(run.advance(Number(id)))
}

export function deadline(run: Run) {
  return readout("Resolved deadline", ms(run.snapshot.timers[0]?.deadline))
}

interface Session {
  readonly SessionChart: Statechart.AnyStatechart
  readonly BeginWaiting: typeof BeginWaiting
  readonly Complete?: typeof Complete
  readonly RestartDeadline?: typeof RestartDeadline
  readonly CancelDeadline?: typeof CancelDeadline
}

// Keep the previous ref even if the newest operation committed no snapshot.
function retired(run: Run) {
  const live = run.snapshot.timers[0]?.ref
  return run.trace.findLast(({ step }) => {
    const timer = step?.snapshot.timers[0]
    return timer && timer.ref !== live
  })?.step?.snapshot.timers[0]?.ref
}

export function singleTimer(
  model: Session,
  site: Timer.Timer,
  duration: number,
  steps: number[],
  inspectDone = false,
) {
  const chart = model.SessionChart
  const createRuntime = experiment(
    () => start(chart, { [site.tag]: duration }),
    (run) => {
      const current = run.snapshot.timers[0]
      const previous = retired(run)
      const waiting = run.snapshot.configuration.includes("Waiting")
      const last = run.trace.at(-1)!
      const fired = run.trace.some((row) => row.op === "advance" && row.step?.committed)
      const redelivery = inspectDone || model.Complete || model.RestartDeadline
      return evidence(
        run,
        [
          action("BeginWaiting", "Begin waiting", "send", run.snapshot.configuration.includes("Idle")),
          ...advances(run, ...steps),
          ...(model.Complete ? [action("Complete", "Complete", "send", waiting)] : []),
          ...(model.RestartDeadline ? [action("RestartDeadline", "Restart timer", "send", waiting)] : []),
          ...(model.CancelDeadline ? [action("CancelDeadline", "Cancel timer", "send", !!current)] : []),
          ...(redelivery
            ? [
                action(
                  "retired",
                  inspectDone ? "Redeliver retired ref" : "Fire retired ref",
                  "preset",
                  !!previous,
                ),
              ]
            : []),
        ],
        [
          ...clock(run),
          deadline(run),
          ...(redelivery
            ? [
                readout("Current ref", current ? refEnd(current.ref) : "None"),
                readout("Retired ref", previous ? refEnd(previous) : "None"),
              ]
            : []),
          ...(inspectDone
            ? [readout("IdleDeadline.Done payload", fired ? "void (undefined)" : "Not fired")]
            : []),
          readout("Last outcome", last.reason ? last.outcome + " · " + last.reason : last.outcome),
        ],
      )
    },
    (run, id) => {
      if (id === "retired") return Result.getOrThrow(run.fireTimer(site, { ref: retired(run)! }))
      if (id === "BeginWaiting") return send(run, model.BeginWaiting.make({}))
      if (id === "Complete") return send(run, model.Complete!.make({}))
      if (id === "RestartDeadline") return send(run, model.RestartDeadline!.make({}))
      if (id === "CancelDeadline") return send(run, model.CancelDeadline!.make({}))
      return advance(run, id)
    },
  )
  return { chart, createRuntime }
}
