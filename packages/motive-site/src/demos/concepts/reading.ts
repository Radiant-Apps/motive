import { Selection, Simulator, type Snapshot } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Option, Schema } from "effect"
import { Assigned, banner, Paused, Ticket, TicketChart } from "./ticket.js"

export const Command = Schema.Literals(["Assign", "Pause", "Resume", "Resolve"])
export type Command = typeof Command.Type
export const Leaf = Schema.Literals(["Unassigned", "Assigned", "Paused", "Resolved"])
export type Leaf = typeof Leaf.Type

/** What one committed Snapshot shows, read through the chart that committed it. */
export const Reading = Schema.Struct({
  seq: Schema.Int,
  path: Schema.String,
  leaf: Leaf,
  ticketId: Schema.String,
  assignee: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
  banner: Schema.NullOr(Schema.Struct({ id: Schema.String, who: Schema.String })),
  /** The Reminder has a deadline. */
  armed: Schema.Boolean,
  /** Working's history holds Assigned, so Resume returns there and not to the default. */
  remembered: Schema.Boolean,
  accepts: Schema.Array(Command),
})
export type Reading = typeof Reading.Type

export function read(snapshot: Snapshot.Of<typeof TicketChart>): Reading {
  const field = <A>(state: Option.Option<A>, value: (state: A) => string) =>
    Option.getOrNull(Option.map(state, value))
  const path = [snapshot.chartName, snapshot.configuration.at(-1)].join(".")
  const accepts = ReadModel.projectAcceptedEventTags(TicketChart, snapshot.configuration)
  return {
    seq: snapshot.seq,
    path,
    leaf: Schema.decodeUnknownSync(Leaf)(path.split(".").at(-1)),
    ticketId: Option.getOrThrow(snapshot.at(Ticket)).ticketId,
    assignee: field(snapshot.at(Assigned), ({ assignee }) => assignee),
    reason: field(snapshot.at(Paused), ({ reason }) => reason),
    banner: Option.getOrNull(Selection.option(banner, snapshot)),
    armed: snapshot.timers.some(({ status }) => status === "Running"),
    remembered: Object.values(snapshot.history).some((record) =>
      Object.values(record).some((state) => state instanceof Assigned),
    ),
    accepts: snapshot._tag === "Running" ? Command.literals.filter((tag) => accepts.includes(tag)) : [],
  }
}

export const input = { ticketId: "42" }
/** The first Snapshot of every run, before a page has an engine to ask. */
export const opening = read(
  Effect.runSync(Simulator.make(TicketChart, { input, timers: { Reminder: "1 day" } })).snapshot,
)
