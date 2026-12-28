import { Simulator } from "@radiantops/motive"
import { Effect, Option } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
import { FulfillmentChart, Processing, target } from "./charts/fulfillment.js"

const paths = [
  ["Park", "Match the current incident", "Queue a duty repair"],
  ["Outbox", "Authorize outstanding rows", "Wake the target"],
  ["Lost reply", "Recover original key and bytes", "Read the retained receipt or reconcile"],
  ["Migration", "Identify a stranded epoch", "Close open fences, retain commits"],
  ["Retire", "Verify ended tree and no obligations", "Remove eligible records"],
] as const

function start() {
  const sim = Effect.runSync(Simulator.make(FulfillmentChart, { name: target.instanceId }))
  const duties = sim.trace[0]!.step!.plan.flatMap((p, index) =>
    p._tag === "Emit" ? [{ name: p.address, index }] : [],
  )
  return {
    sim,
    duties,
    index: 0,
    authorized: false,
    stale: false,
    result: "—",
    repaired: 0,
    listed: false,
    inspected: false,
    lookedUp: false,
  }
}

export function fulfillment(mode: "head" | "rows" | "triage" | "list" | "incident" | "repair") {
  return experiment(
    start,
    (s) => {
      const { sim, duties, index } = s
      const { snapshot } = sim
      const units = Option.getOrThrow(snapshot.at(Processing)).units
      const coordinate = snapshot.chartName + "/" + snapshot.instanceId
      const facts = [readout("Target", coordinate), readout("Domain", "Processing · " + units + " units")]
      const names = duties.map((d) => d.name + " [" + d.index + "]")
      if (mode === "head" || mode === "rows") {
        const projections = [
          ["headCheckpoint", "Processing #" + snapshot.seq],
          ["members", "0 keyed rows"],
          ["steps", "1…1 · Start"],
          ["outboxPending", s.lookedUp ? names[1]! : names[0]!],
          ["instancesByStatus", "running · " + coordinate],
          ["parkJournal", "Empty page"],
        ] as const
        return evidence(
          sim,
          mode === "head"
            ? [
                action("Missing", "Read missing ID", "preset"),
                action("SQL", "Read SQL head", "preset"),
                action("Browser", "Read browser head", "preset"),
              ]
            : [
                ...projections.map(([id]) => action(id, id, "preset")),
                action("Next", "Read after Pick", "preset", index === 3 && !s.lookedUp),
              ],
          mode === "head"
            ? [
                readout("Target", index === 1 ? "Fulfillment/404" : coordinate),
                readout("Read", ["—", "undefined · None", "Head #1", "Some(InspectHead #1)"][index]!),
                readout("Wakes", 0),
              ]
            : [
                ...facts,
                readout("Projection", projections[index]![0]),
                readout("Page", projections[index]![1]),
              ],
        )
      }
      if (mode === "triage") {
        const [path, prerequisite, outcome] = paths[index]!
        return evidence(
          sim,
          [
            ...paths.map(([id]) => action(id, id, "preset")),
            action("Grant", "Grant authority", "preset", !s.authorized),
            action("Stale", "Use old ID", "preset", index === 0),
            action("Refresh", "Read current ID", "preset", index === 0),
            action("Act", "Check request", "send"),
          ],
          [
            ...facts,
            readout("Path", path),
            readout("Requires", prerequisite),
            readout("If accepted", outcome),
            readout("Authority", s.authorized ? "Operator" : "Read only"),
            readout("Expected incident", index === 0 ? (s.stale ? "P6" : "P7") : "—"),
            readout("Result", s.result),
          ],
        )
      }
      const repairing = mode === "repair"
      const visible = mode !== "list" || s.listed
      const details = repairing || s.inspected
      const active = s.repaired < 2 && s.result !== "Interrupted"
      return evidence(
        sim,
        mode === "list"
          ? [action("List", "List parked orders", "preset")]
          : mode === "incident"
            ? [action("Inspect", "Read P7", "preset"), action("Lookup", "Find check-again", "preset")]
            : [
                action("Outbox", "Redrive Pick and Label", "send", active && s.repaired === 0),
                action("Stale", "Try P6", "send", active),
                action("Check", "Redrive Check", "send", active && s.repaired === 1),
                action("Interrupt", "Interrupt instance", "send", active),
              ],
        [
          ...facts,
          readout("Engine", "Cluster · SQLite"),
          readout(
            "Instance status",
            !visible
              ? "Not queried"
              : active
                ? "Parked · P7"
                : s.result === "Interrupted"
                  ? "Interrupted"
                  : "Running",
          ),
          ...(visible
            ? [
                readout("Incident", "#1 · 09:00 UTC · Fail [0]"),
                readout("Failed duty", active ? "Check" : "None"),
                readout(
                  "Exhausted",
                  details ? (s.repaired ? "None" : duties.map((d) => d.name).join(", ")) : duties.length,
                ),
              ]
            : []),
          ...(mode === "incident" ? [readout("check-again", s.lookedUp ? "No request" : "—")] : []),
          ...(repairing
            ? [
                readout("Disposition", s.result),
                readout(
                  "Held suffix",
                  !active ? (s.result === "Interrupted" ? "Dropped" : "Resumed") : "Fenced",
                ),
              ]
            : []),
        ],
      )
    },
    (s, id) => {
      if (mode === "head") return { ...s, index: ["", "Missing", "SQL", "Browser"].indexOf(id) }
      if (mode === "rows")
        return id === "Next"
          ? { ...s, lookedUp: true }
          : {
              ...s,
              index: [
                "headCheckpoint",
                "members",
                "steps",
                "outboxPending",
                "instancesByStatus",
                "parkJournal",
              ].indexOf(id),
              lookedUp: false,
            }
      if (mode === "triage") {
        if (id === "Act")
          return {
            ...s,
            result: !s.authorized
              ? "AccessDenied"
              : s.index === 0 && s.stale
                ? "ParkIncidentConflict"
                : s.index === 4
                  ? "TreeInstanceStillRunning"
                  : paths[s.index]![2],
          }
        if (id === "Grant") return { ...s, authorized: true, result: "—" }
        if (id === "Stale" || id === "Refresh") return { ...s, stale: id === "Stale", result: "—" }
        return { ...s, index: paths.findIndex(([v]) => v === id), result: "—" }
      }
      switch (id) {
        case "List":
          return { ...s, listed: true }
        case "Inspect":
          return { ...s, inspected: true }
        case "Lookup":
          return { ...s, lookedUp: true }
        case "Stale":
          return { ...s, result: "ParkIncidentConflict" }
        case "Interrupt":
          return { ...s, result: "Interrupted" }
        case "Outbox":
          return { ...s, repaired: 1, result: "Outbox sent" }
        default:
          return { ...s, repaired: 2, result: "ReplayCommitted" }
      }
    },
  )
}
