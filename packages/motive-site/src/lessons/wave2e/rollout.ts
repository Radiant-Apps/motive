import { Simulator } from "@radiantops/motive"
import { Effect } from "effect"
import { action, evidence, experiment, readout } from "../runtime.js"
import { before, compare, original, variants } from "./charts/releases.js"

const options = Object.keys(variants) as (keyof typeof variants)[]
export const rollout = experiment(
  () => ({ sim: Effect.runSync(Simulator.make(original)), change: options[0]!, decision: "—" }),
  ({ sim, change, decision }) => {
    const { after, same, forward, rollback } = compare(change)
    const a = before.states[1]!
    const b = after.states[1]!
    const describe = (state: typeof a) => [state.path, state.kind, state.fields.join(", ")].join(" · ")
    return evidence(
      sim,
      [
        ...options.map((key) => action(key, key === "Unmarked" ? "Rename without ID" : key, "preset")),
        action("Decode", "Try direct activation", "preset"),
        action("Migrate", "Write a migration", "preset"),
      ],
      [
        readout("V1", describe(a)),
        readout("V2", describe(b)),
        readout("Identity", a.id + " → " + b.id),
        readout("Canonical manifest", same ? "Same" : "Changed"),
        readout("V1 → V2 messages", forward ? "Readable" : "Undeclared"),
        readout("V2 → V1 messages", rollback ? "Readable" : "Undeclared"),
        readout("Decision", decision),
      ],
    )
  },
  (s, id) => {
    if (id === "Decode")
      return { ...s, decision: compare(s.change).same ? "Test decoding" : "Manifest mismatch" }
    if (id === "Migrate") return { ...s, decision: "Migration.make" }
    return { ...s, change: id as keyof typeof variants, decision: "—" }
  },
)
