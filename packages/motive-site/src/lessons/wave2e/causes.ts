import { investigate } from "./charts/notification.js"
import { Provenance } from "@radiantops/motive"
import { type Engine, evidence as sanitize } from "@radiantops/motive/driver"
import { Effect, Option, Result } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
import * as C from "./charts/capture.js"

function start() {
  const open = Effect.runSync(C.simulation)
  const sim = Result.getOrThrow(open.send(C.Reserve.make({})))
  const commit = sim.trace.at(-1)!.step!
  const { chartName, instanceId, seq } = sim.snapshot
  const admission: Engine.Provenance = {
    _tag: "ExternalAdmission",
    admissionId: JSON.stringify([chartName, instanceId, seq]),
  }
  const firing: Engine.Provenance = {
    _tag: "CommittedIntent",
    owner: C.target,
    seq,
    actionIndex: commit.plan.findIndex((p) => p._tag === "Start"),
  }
  return {
    sim,
    origin: Effect.runSync(C.attach(admission)),
    firing,
    skew: false,
    inspected: false,
    telemetry: true,
    checked: false,
  }
}
export function causes(mode: "admission" | "intent" | "context") {
  return experiment(
    start,
    (s) => {
      const fired = s.sim.snapshot.seq > 2
      const origin = fired ? s.firing : s.origin
      const context = Provenance.correlationOf(origin)
      const redacted = C.redact(origin, sanitize)
      const actions =
        mode === "context"
          ? [
              action("Drop", "Drop process context", "preset", Option.isSome(context)),
              action("Mute", "Drop spans", "preset", s.telemetry),
              action("Check", "Test synthetic token", "preset"),
            ]
          : [
              ...(mode === "admission"
                ? [action("Skew", "Offset the log clock", "preset")]
                : [action("Fire", "Advance 10 seconds", "send", !fired)]),
              action("Inspect", "Trace this admission", "preset"),
            ]
      return evidence(s.sim, actions, [
        readout("Capture 42", s.sim.snapshot.configuration.at(-1)! + " #" + s.sim.snapshot.seq),
        readout("Cause", origin._tag),
        readout("Coordinate", s.inspected || mode === "context" ? C.explain(origin) : "—"),
        ...(mode === "admission" ? [readout("Log clock", s.skew ? "09:00:15" : "09:00:00")] : []),
        ...(mode === "intent"
          ? [readout("Plan at #2", "Start Hold · actionIndex " + s.firing.actionIndex)]
          : []),
        ...(mode === "context"
          ? [
              readout("Correlation", Option.isSome(context) ? JSON.stringify(context.value) : "None"),
              readout("Span sample", s.telemetry ? redacted.telemetry : "Dropped"),
              readout("Serialized", redacted.storage),
              readout(
                "Token",
                !s.checked ? "Unchecked" : redacted.safe && redacted.omitted ? "Excluded" : "Leaked",
              ),
            ]
          : []),
      ])
    },
    (s, id) => {
      switch (id) {
        case "Skew":
          return { ...s, skew: true }
        case "Fire":
          return { ...s, sim: Result.getOrThrow(s.sim.advance("10 seconds")), inspected: false }
        case "Drop":
          return { ...s, origin: { ...s.origin } }
        case "Mute":
          return { ...s, telemetry: false }
        case "Check":
          return { ...s, checked: true }
        default:
          return { ...s, inspected: true }
      }
    },
  )
}

const lenses = [
  ["Client snapshot", "Requested", "No delivery count"],
  ["Retained step", "ExternalAdmission · Notify", "One decision, delivery unconfirmed"],
  ["Outbox duty", "MailRequested", "Outstanding · receiver may already have accepted it"],
  ["Ambient telemetry", "Two sample attempts", "Check the receiver’s idempotency record"],
] as const

export const notifications = experiment(
  () => ({ ...Effect.runSync(investigate), index: 0 }),
  ({ sent, actionIndex, seq, index }) => {
    const [lens, finding, limit] = lenses[index]!
    return evidence(
      sent,
      lenses.map(([id]) => action(id, id, "preset")),
      [
        readout("Lens", lens),
        readout("chartName", sent.snapshot.chartName),
        readout("instanceId", sent.snapshot.instanceId),
        readout("seq", index === 3 ? "Unverified" : seq),
        readout("actionIndex", index === 2 ? actionIndex : "—"),
        readout("Evidence", finding),
        readout("Limit", limit),
      ],
    )
  },
  (s, id) => ({ ...s, index: lenses.findIndex(([v]) => v === id) }),
)
