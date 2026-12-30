import { Simulator, type OccurrenceMember } from "@radiantops/motive"
import { Cause, DateTime, Effect, Result } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
import * as D from "./charts/door.js"
import * as C from "./charts/coordinator.js"

export const doors = experiment(
  () => {
    const saved = Effect.runSync(D.start)
    return { saved, sim: saved, opened: "—", locked: "—", fork: "—" }
  },
  ({ saved, sim, opened, locked, fork }) => {
    const last = sim.trace.at(-1)
    const step = last?.step
    return evidence(
      sim,
      [
        action("Open", "Open door"),
        action("Close", "Close door"),
        action("A", "Open from saved", "preset"),
        action("B", "Lock from saved", "preset"),
        action("Fork", "Fork here", "preset"),
      ],
      [
        readout("Current", sim.snapshot.configuration.at(-1)!, "active"),
        readout("UTC", DateTime.formatIso(sim.now)),
        readout("Saved", saved.snapshot.configuration.at(-1)! + " #" + saved.snapshot.seq),
        readout("A", opened),
        readout("B", locked),
        readout("Trace entries", sim.trace.length),
        readout("Fork origin", fork),
        readout("Operation", last ? last.op + " · " + last.from + " → " + last.to + " ms" : "—"),
        readout("Simulator", last?.outcome ?? "—"),
        readout("Kernel", step?.outcome ?? "—"),
        readout("Committed", String(step?.committed ?? "—")),
        readout("Microsteps", step?.microsteps ?? "—"),
        readout("Plan", step?.plan.length ?? "—"),
        readout(
          "Winning rules",
          step?.trace?.flatMap((row) => row.winners.map((w) => w.source + "#" + w.position)).join(", ") ||
            "—",
        ),
      ],
    )
  },
  (s, id) => {
    if (id === "Fork")
      return {
        ...s,
        sim: Effect.runSync(Simulator.fromSnapshot(D.DoorChart, s.sim.snapshot, { startAt: s.sim.now })),
        fork: "#" + s.sim.snapshot.seq,
      }
    const sim = Result.getOrThrow(
      id === "A"
        ? s.saved.send(D.OpenDoor.make({}))
        : id === "B"
          ? s.saved.send(D.Lock.make({}))
          : id === "Close"
            ? s.sim.send(D.CloseDoor.make({}))
            : s.sim.send(D.OpenDoor.make({})),
    )
    const state = sim.snapshot.configuration.at(-1)!
    return { ...s, sim, opened: id === "A" ? state : s.opened, locked: id === "B" ? state : s.locked }
  },
)

function identity(member: OccurrenceMember | undefined) {
  return member
    ? "mount " + member.mount + " · key " + (member.key ?? "none") + " · attempt " + member.attempt
    : "Retired"
}
export const outcomes = experiment(
  () => ({ sim: Effect.runSync(C.start), old: "", inspected: "" }),
  ({ sim, old, inspected }) => {
    const activity = sim.snapshot.activities[0]
    const child = sim.snapshot.children[0]
    const last = sim.trace.at(-1)!
    return evidence(
      sim,
      [
        action("Inspect", "Inspect mounts", "preset"),
        action("Resolve", "Resolve Activity", "resolve", !!activity),
        action("Reject", "Reject Activity", "reject", !!activity),
        action("Replace", "Replace Activity", "send", !!activity),
        action("Late", "Resolve old ref", "resolve", !!old),
        action("Done", "Resolve child", "resolve", !!child),
        action("Error", "Reject child", "reject", !!child),
      ],
      [
        readout("Activity", identity(activity)),
        readout("Activity ref", activity?.ref ?? "—"),
        readout("Child", identity(child)),
        readout("Child ref", child?.ref ?? "—"),
        readout("Pending channels", inspected || "—"),
        readout(
          "Activity lane",
          sim.snapshot.configuration
            .find((p) => p.startsWith("ActivityLane."))
            ?.split(".")
            .at(-1) ?? "—",
        ),
        readout(
          "Child lane",
          sim.snapshot.configuration
            .find((p) => p.startsWith("ChildLane."))
            ?.split(".")
            .at(-1) ?? "—",
        ),
        readout("Outcome", last.outcome),
        readout("Reason", last.reason ?? "—"),
      ],
    )
  },
  (s, id) => {
    const { sim } = s
    if (id === "Inspect")
      return {
        ...s,
        inspected:
          [...sim.snapshot.activities, ...sim.snapshot.children]
            .map((m) => sim.snapshot.program.mounts[m.mount]!.name + " · Done / Error")
            .join(", ") || "None",
      }
    const ref = sim.snapshot.activities[0]?.ref
    const result =
      id === "Replace"
        ? sim.send(C.Replace.make({}))
        : id === "Done"
          ? sim.resolveChild(C.IndexerSite, "indexed")
          : id === "Error"
            ? sim.rejectChild(C.IndexerSite, Cause.fail("offline"))
            : id === "Reject"
              ? sim.reject(C.FetchRecord, Cause.fail("timeout"), { ref: ref! })
              : sim.resolve(C.FetchRecord, "record 42", { ref: id === "Late" ? s.old : ref! })
    return { ...s, sim: Result.getOrThrow(result), old: id === "Replace" ? ref! : s.old, inspected: "" }
  },
)
