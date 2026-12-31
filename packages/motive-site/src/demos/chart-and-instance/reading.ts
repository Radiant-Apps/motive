import { Simulator, type Snapshot } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Option, Schema } from "effect"
import { AccessGate, AccessGateChart, Unlocked } from "./accessGate.js"

const Event = Schema.Literals(["SwipeBadge", "Latch", "Decommission"])
export const Leaf = Schema.Literals(["Secured", "Unlocked", "Decommissioned"])
export type Leaf = typeof Leaf.Type

/** What one committed Snapshot shows, read through the chart that committed it. */
export const Reading = Schema.Struct({
  seq: Schema.Int,
  status: Schema.String,
  leaf: Leaf,
  zone: Schema.String,
  minLevel: Schema.Int,
  openCount: Schema.Int,
  /** Null while `Unlocked` is not active. */
  badgeId: Schema.NullOr(Schema.String),
  accepts: Schema.Array(Event),
})
export type Reading = typeof Reading.Type

export function read(snapshot: Snapshot.Of<typeof AccessGateChart>): Reading {
  const { zone, minLevel, openCount } = Option.getOrThrow(snapshot.at(AccessGate))
  const accepts = ReadModel.projectAcceptedEventTags(AccessGateChart, snapshot.configuration)
  return {
    seq: snapshot.seq,
    status: snapshot._tag,
    leaf: Schema.decodeUnknownSync(Leaf)(snapshot.configuration.at(-1)),
    zone,
    minLevel,
    openCount,
    badgeId: Option.getOrNull(Option.map(snapshot.at(Unlocked), (state) => state.badgeId)),
    accepts: snapshot._tag === "Running" ? Event.literals.filter((tag) => accepts.includes(tag)) : [],
  }
}

export const inputs = { lobby: { zone: "Lobby" }, vault: { zone: "Vault", minLevel: 3 } }
const birth = (input: (typeof inputs)["lobby" | "vault"]) =>
  read(Effect.runSync(Simulator.make(AccessGateChart, { input })).snapshot)
/** The first Snapshot of both gates in every run, before a page has an engine to ask. */
export const opening = { lobby: birth(inputs.lobby), vault: birth(inputs.vault) }
