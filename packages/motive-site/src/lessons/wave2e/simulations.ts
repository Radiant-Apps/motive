import { Simulator, type OccurrenceMember } from "@radiantops/motive"
import { DateTime, Effect, Result } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
import * as W from "./charts/serviceWindow.js"

type WindowSim = Simulator.Simulator<typeof W.ServiceWindowChart>
function timer(sim: WindowSim, site: typeof W.RightDeadline | typeof W.LeftDeadline) {
  const mount = sim.snapshot.program.locate(site)
  return sim.snapshot.timers.find((m) => m.mount === mount)
}
const origin = DateTime.toEpochMillis(W.startAt)
function deadline(member: OccurrenceMember | undefined) {
  return member?.deadline === undefined ? "Expired" : "+" + (member.deadline - origin) / 1000 + "s"
}
export const windows = experiment(
  () => ({ sim: Effect.runSync(W.start), old: "", fault: "", fork: "—" }),
  ({ sim, old, fault, fork }) => {
    const left = timer(sim, W.LeftDeadline)
    const right = timer(sim, W.RightDeadline)
    const last = sim.trace.at(-1)
    return evidence(
      sim,
      [
        action("Four", "+4 seconds", "advance"),
        action("Five", "+5 seconds", "advance"),
        action("Until", "To 09:00:05", "advance"),
        action("Fire", "Fire Right", "advance", !!right),
        action("Restart", "Restart Right", "send", !!right),
        action("Late", "Fire old ref", "advance", !!old),
        action("Fork", "Compare fork", "preset", !!left || !!right),
      ],
      [
        readout("Clock", DateTime.formatIso(sim.now), "active"),
        readout("Left due", deadline(left)),
        readout("Right due", deadline(right)),
        readout("Right ref", right?.ref ?? "—"),
        readout("Retired ref", old || "—"),
        readout("Outcome", fault || last?.outcome || "—"),
        readout("Reason", fault ? "—" : (last?.reason ?? "—")),
        readout(
          "Firing order",
          sim.trace
            .flatMap(({ op, step }, i) => {
              if (op !== "advance" || !step) return []
              const before = sim.trace.slice(0, i).findLast((row) => row.step)?.step?.snapshot
              return (
                before?.timers.flatMap((m) =>
                  step.snapshot.timers.some((next) => next.ref === m.ref)
                    ? []
                    : [before.program.mounts[m.mount]!.name],
                ) ?? []
              )
            })
            .join(" → ") || "—",
        ),
        readout("Fork · Left / Right", fork),
      ],
    )
  },
  (s, id) => {
    const { sim } = s
    if (id === "Fork") {
      const branch = Effect.runSync(
        Simulator.fromSnapshot(W.ServiceWindowChart, sim.snapshot, { startAt: sim.now, timers: W.timers }),
      )
      return {
        ...s,
        fork: deadline(timer(branch, W.LeftDeadline)) + " / " + deadline(timer(branch, W.RightDeadline)),
      }
    }
    const ref = timer(sim, W.RightDeadline)?.ref
    const result =
      id === "Restart"
        ? sim.send(W.RestartRight.make({}))
        : id === "Fire" || id === "Late"
          ? sim.fireTimer(W.RightDeadline, { ref: id === "Late" ? s.old : ref! })
          : id === "Until"
            ? sim.advanceTo(DateTime.makeUnsafe(origin + 5000))
            : sim.advance(id === "Four" ? "4 seconds" : "5 seconds")
    return Result.isFailure(result)
      ? { ...s, fault: result.failure._tag }
      : { ...s, sim: result.success, fault: "", old: id === "Restart" ? ref! : s.old }
  },
)
