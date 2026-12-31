import { Query, Selection, Simulator, type Snapshot } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"
import { Draining, Offline, Online, Session, SessionChart, Streaming } from "./session.js"

export const Command = Schema.Literals(["Subscribe", "Drain", "Reset", "Disconnect", "Reconnect"])
export type Command = typeof Command.Type
export const Leaf = Schema.Literals(["Standby", "Streaming", "Draining", "Offline"])
export type Leaf = typeof Leaf.Type

/** What each leaf takes, whether it or a parent declares the rule. Online leaves Reset out at Standby. */
export const accepts: Readonly<Record<Leaf, readonly Command[]>> = {
  Standby: ["Subscribe", "Disconnect"],
  Streaming: ["Drain", "Reset", "Disconnect"],
  Draining: ["Reset", "Disconnect"],
  Offline: ["Reconnect"],
}

const online = SessionChart.select(Query.option(Query.compound(Online)))

/** What one committed Snapshot shows, read through the chart that committed it. */
export const Reading = Schema.Struct({
  seq: Schema.Int,
  path: Schema.String,
  leaf: Leaf,
  sessionId: Schema.String,
  topic: Schema.NullOr(Schema.String),
  pending: Schema.NullOr(Schema.Int),
  reason: Schema.NullOr(Schema.String),
  online: Schema.NullOr(Schema.Struct({ lease: Schema.String, child: Schema.String })),
  /** The Heartbeat has a deadline. */
  armed: Schema.Boolean,
})
export type Reading = typeof Reading.Type

export function read(snapshot: Snapshot.Of<typeof SessionChart>): Reading {
  const field = <A, B>(state: Option.Option<A>, value: (state: A) => B) =>
    Option.getOrNull(Option.map(state, value))
  const path = [snapshot.chartName, snapshot.configuration.at(-1)].join(".")
  return {
    seq: snapshot.seq,
    path,
    leaf: Schema.decodeUnknownSync(Leaf)(path.split(".").at(-1)),
    sessionId: Option.getOrThrow(snapshot.at(Session)).sessionId,
    topic: field(snapshot.at(Streaming), ({ topic }) => topic),
    pending: field(snapshot.at(Draining), ({ pending }) => pending),
    reason: field(snapshot.at(Offline), ({ reason }) => reason),
    online: field(Option.flatten(Selection.option(online, snapshot)), ({ state, substate }) => ({
      lease: state.leaseId,
      child: substate._tag,
    })),
    armed: snapshot.timers.some(({ status }) => status === "Running"),
  }
}

export const lease = (count: number) => "L-" + count
export const firstLease = 17
export const input = { sessionId: "s-409", leaseId: lease(firstLease) }
/** The first Snapshot of the session, before a page has an engine to ask. */
export const opening = read(
  Effect.runSync(Simulator.make(SessionChart, { input, timers: { Heartbeat: "30 seconds" } })).snapshot,
)
