import { Simulator } from "@radiantops/motive"
import { Effect, Result } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
import { DocumentChart, Publish } from "./charts/document.js"

const failures = ["Scope close", "Process crash", "Tab reload", "Browser storage cleared", "Shard handoff"]
const lifetimes = {
  Memory: {
    boundary: "Scope · no durable transaction",
    guard: "Deduplicate at receiver",
    survives: [false, false, false, true, false],
  },
  Resident: {
    boundary: "IndexedDB readwrite transaction",
    guard: "Web Lock + receiver deduplication",
    survives: [true, true, true, false, false],
  },
  Cluster: {
    boundary: "Shared SQL transaction",
    guard: "ProviderFence epoch + receiver deduplication",
    survives: [true, true, true, true, true],
  },
}
type Engine = keyof typeof lifetimes
export function documents(engine: Engine, compare = false) {
  return experiment(
    () => ({ sim: Effect.runSync(Simulator.make(DocumentChart)), engine, failure: 0 }),
    ({ sim, engine, failure }) => {
      const policy = lifetimes[engine]
      const intent = sim.trace.flatMap(
        (row) => row.step?.plan.flatMap((p) => (p._tag === "Emit" ? [p.address] : [])) ?? [],
      )[0]
      const applicable = failure !== 4 || engine === "Cluster"
      const survives = policy.survives[failure]
      const head = sim.snapshot.configuration.at(-1)!
      return evidence(
        sim,
        [
          { ...action("Publish", "Publish edition 1", "send", !intent), group: "Action" },
          ...(compare
            ? Object.keys(lifetimes).map((key) => ({
                ...action(key, key, "preset"),
                group: "Engine",
                active: key === engine,
              }))
            : []),
          ...failures.map((name, index) => ({
            ...action(name, name, "preset"),
            group: "Failure mode",
            active: index === failure,
          })),
        ],
        [
          readout("Engine", engine),
          readout("Commit boundary", policy.boundary),
          readout("Before loss", head + " #" + sim.snapshot.seq),
          readout("Plan", intent ?? "Empty"),
          readout("Failure", failures[failure]!, "active"),
          readout("Surviving head", !applicable ? "No shards" : survives ? head : "Lost"),
          readout(
            "Outbox",
            !applicable
              ? "No shards"
              : !intent
                ? "Empty"
                : engine === "Memory"
                  ? "No durable duty"
                  : survives
                    ? intent + " owed"
                    : "Lost",
          ),
          readout("Guard", policy.guard),
        ],
      )
    },
    (s, id) => {
      if (id === "Publish")
        return { ...s, sim: Result.getOrThrow(s.sim.send(new Publish({ request: "guide-1", edition: 1 }))) }
      if (Object.hasOwn(lifetimes, id)) return { ...s, engine: id as Engine }
      return { ...s, failure: failures.indexOf(id) }
    },
  )
}
