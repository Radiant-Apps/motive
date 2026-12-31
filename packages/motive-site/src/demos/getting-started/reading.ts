import { Simulator, type Snapshot } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Schema } from "effect"
import { CallChart } from "./call.js"

export const Command = Schema.Literals(["Dial", "Answer", "Mute", "Unmute", "HangUp"])
export type Command = typeof Command.Type
export const Leaf = Schema.Literals(["Idle", "Ringing", "Live", "Muted", "Ended"])
export type Leaf = typeof Leaf.Type

/** What one committed Snapshot shows, read through the chart that committed it. */
export const Reading = Schema.Struct({
  seq: Schema.Int,
  status: Schema.String,
  path: Schema.String,
  leaf: Leaf,
  accepts: Schema.Array(Command),
})
export type Reading = typeof Reading.Type

export function read(snapshot: Snapshot.Of<typeof CallChart>): Reading {
  const path = [snapshot.chartName, snapshot.configuration.at(-1)].join(".")
  const accepts = ReadModel.projectAcceptedEventTags(CallChart, snapshot.configuration)
  return {
    seq: snapshot.seq,
    status: snapshot._tag,
    path,
    leaf: Schema.decodeUnknownSync(Leaf)(path.split(".").at(-1)),
    accepts: snapshot._tag === "Running" ? Command.literals.filter((tag) => accepts.includes(tag)) : [],
  }
}

/** The first Snapshot of every call, before a page has an engine to ask. */
export const opening = read(Effect.runSync(Simulator.make(CallChart)).snapshot)
