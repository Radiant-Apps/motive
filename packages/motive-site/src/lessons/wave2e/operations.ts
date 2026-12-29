import { Simulator } from "@radiantops/motive"
import { Effect, Option } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
import { FulfillmentChart, Processing, target } from "./fulfillment.js"

function start() {
  const sim = Effect.runSync(Simulator.make(FulfillmentChart, { name: target.instanceId }))
  const duties = sim.trace[0]!.step!.plan.flatMap((p, index) =>
    p._tag === "Emit" ? [{ name: p.address, index }] : [],
  )
  return {
    sim,
    duties,
    index: 0,
    lookedUp: false,
  }
}

export function fulfillment(mode: "head" | "rows") {
  return experiment(
    start,
    (s) => {
      const { sim, duties, index } = s
      const { snapshot } = sim
      const units = Option.getOrThrow(snapshot.at(Processing)).units
      const coordinate = snapshot.chartName + "/" + snapshot.instanceId
      const facts = [readout("Target", coordinate), readout("Domain", "Processing · " + units + " units")]
      const names = duties.map((d) => d.name + " [" + d.index + "]")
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
    },
    (s, id) => {
      if (mode === "head") return { ...s, index: ["", "Missing", "SQL", "Browser"].indexOf(id) }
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
    },
  )
}
