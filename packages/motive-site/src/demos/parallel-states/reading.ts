import { Simulator, type Snapshot } from "@radiantops/motive"
import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Option, Schema } from "effect"
import { Cancelled, Release, ReleaseChart } from "./release-gate.js"

export const Command = Schema.Literals(["PassScan", "FailScan", "SignAudit", "Abort"])
export type Command = typeof Command.Type
export const Scan = Schema.Literals(["ScanPending", "ScanPassed", "ScanFailed"])
export type Scan = typeof Scan.Type
export const Audit = Schema.Literals(["AuditPending", "AuditSigned"])
export type Audit = typeof Audit.Type
const Phase = Schema.Literals(["Gate", "Shipped", "Blocked", "Cancelled"])

/** What one committed Snapshot shows, read through the chart that committed it. */
export const Reading = Schema.Struct({
  seq: Schema.Int,
  phase: Phase,
  /** Null once Gate has been left, because both of its regions go with it. */
  scan: Schema.NullOr(Scan),
  audit: Schema.NullOr(Audit),
  version: Schema.String,
  reason: Schema.NullOr(Schema.String),
  accepts: Schema.Array(Command),
})
export type Reading = typeof Reading.Type

export function read(snapshot: Snapshot.Of<typeof ReleaseChart>): Reading {
  const active = snapshot.configuration.map((path) => path.split(".").at(-1))
  const one = <A extends string>(names: readonly A[]) => names.find((name) => active.includes(name))
  const accepts = ReadModel.projectAcceptedEventTags(ReleaseChart, snapshot.configuration)
  return {
    seq: snapshot.seq,
    phase: Schema.decodeUnknownSync(Phase)(one(Phase.literals)),
    scan: one(Scan.literals) ?? null,
    audit: one(Audit.literals) ?? null,
    version: Option.getOrThrow(snapshot.at(Release)).version,
    reason: Option.getOrNull(Option.map(snapshot.at(Cancelled), ({ reason }) => reason)),
    accepts: snapshot._tag === "Running" ? Command.literals.filter((tag) => accepts.includes(tag)) : [],
  }
}

/** How the join stands. A region has no Exit until it settles, and Gate waits for both. */
export function join({ phase, scan, audit }: Reading) {
  if (phase === "Shipped") return "{ Security: Success, Compliance: Success }"
  if (phase === "Blocked") return "{ Security: Failure, Compliance: Success }"
  if (phase === "Cancelled") return "Gate exited (both regions cleared)"
  if (scan === "ScanPending" && audit === "AuditPending") return "waiting (0/2 settled)"
  const security = { ScanPending: "running", ScanPassed: "Success", ScanFailed: "Failure" }[
    scan ?? "ScanPending"
  ]
  return `Security: ${security} · Compliance: ${audit === "AuditSigned" ? "Success" : "running"}`
}

export const input = { version: "2.4.0" }
/** What the plate's four commands carry. */
export const payloads = {
  PassScan: { reportId: "sec-104" },
  FailScan: { finding: "CVE-4412" },
  SignAudit: { reviewer: "lin" },
  Abort: { reason: "superseded" },
} as const
/** The first Snapshot of every run, before a page has an engine to ask. */
export const opening = read(Effect.runSync(Simulator.make(ReleaseChart, { input })).snapshot)
