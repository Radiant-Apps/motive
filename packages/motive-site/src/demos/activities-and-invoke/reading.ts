import { Simulator, type Snapshot } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Option, Schema } from "effect"
import { CodeScan, CodeScanChart, Failed, Reviewed, Scanning } from "./code-scan.js"

const Leaf = Schema.Literals(["Queued", "Scanning", "Failed", "Reviewed"])
export type Leaf = typeof Leaf.Type
export const Command = Schema.Literals(["Start", "FileChecked", "Done", "Error", "Cancel", "Late Done"])
export type Command = typeof Command.Type

/** What one committed Snapshot shows. A field is null while no active state owns it. */
export const Reading = Schema.Struct({
  seq: Schema.Int,
  path: Schema.String,
  leaf: Leaf,
  prId: Schema.String,
  checked: Schema.NullOr(Schema.Int),
  reason: Schema.NullOr(Schema.String),
  findings: Schema.NullOr(Schema.Int),
  /** The run that the Snapshot has armed, by its own identity. */
  ref: Schema.NullOr(Schema.String),
  /** What the chart and its armed run would take now. */
  accepts: Schema.Array(Command),
})
export type Reading = typeof Reading.Type

export function read(snapshot: Snapshot.Of<typeof CodeScanChart>): Reading {
  const path = [snapshot.chartName, snapshot.configuration.at(-1)].join(".")
  const ref = snapshot.activities.find(({ status }) => status === "Running")?.ref ?? null
  const events = ReadModel.projectAcceptedEventTags(CodeScanChart, snapshot.configuration)
  const listens = (command: Command) => snapshot._tag === "Running" && events.includes(command)
  return {
    seq: snapshot.seq,
    path,
    leaf: Schema.decodeUnknownSync(Leaf)(path.split(".").at(-1)),
    prId: Option.getOrThrow(snapshot.at(CodeScan)).prId,
    checked: Option.getOrNull(Option.map(snapshot.at(Scanning), ({ checked }) => checked)),
    reason: Option.getOrNull(Option.map(snapshot.at(Failed), ({ reason }) => reason)),
    findings: Option.getOrNull(Option.map(snapshot.at(Reviewed), ({ value }) => value.findings)),
    ref,
    // Only the armed run can report progress or an outcome. Nobody outside can send them.
    accepts: Command.literals.filter((command) =>
      command === "Start" || command === "Cancel"
        ? listens(command)
        : command !== "Late Done" && ref !== null,
    ),
  }
}

export const input = { prId: "#418" }
/** The first Snapshot of every CodeScan, before a page has an engine to ask. */
export const opening = read(Effect.runSync(Simulator.make(CodeScanChart, { input })).snapshot)
