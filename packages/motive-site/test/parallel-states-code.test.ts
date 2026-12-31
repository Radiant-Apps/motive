import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { expect, it, onTestFinished } from "vitest"
import type { ReleaseChart } from "../src/demos/parallel-states/release-gate.js"
import { printedGate, quotedGate } from "./quotedGate.js"

/** What these tests ask of a simulator, whichever printed chart it runs. */
interface Run {
  readonly snapshot: {
    readonly _tag: string
    readonly seq: number
    readonly configuration: readonly string[]
    at(state: unknown): Option.Option<unknown>
  }
  send(event: unknown): Result.Result<Run, unknown>
}
type Events<Name extends string> = Readonly<Record<Name, { make(fields: object): unknown }>>
interface Gate {
  readonly ReleaseChart: typeof ReleaseChart
}
/** Runs what the page prints, exactly as it prints it, and returns the names it declares. */
async function load<A>(filename: string): Promise<A> {
  const dir = mkdtempSync(join(tmpdir(), "printed-gate-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "dir")
  const file = join(dir, "gate.ts")
  const code = quotedGate(printedGate(filename))
  writeFileSync(file, code.replace(/^(?=(?:const|class) )/gmu, "export "))
  return import(file)
}
const begin = ({ ReleaseChart: chart }: Gate): Run =>
  Effect.runSync(Simulator.make(chart, { input: { version: "2.4.0" } }))
const send = (run: Run, event: unknown) => Result.getOrThrow(run.send(event))
const states = ({ snapshot }: Run) => snapshot.configuration.map((path) => path.split(".").at(-1))

it("runs the printed test to the results in its comments", async () => {
  type Printed = Readonly<Record<"afterScan" | "shipped" | "afterFail" | "blocked" | "cancelled", Run>>
  const { afterScan, shipped, afterFail, blocked, cancelled } = await load<Printed>("release-gate.test.ts")
  expect(afterScan.snapshot._tag).toBe("Running")
  expect(shipped.snapshot).toMatchObject({ _tag: "Done", value: { reportId: "sec-104", reviewer: "lin" } })
  expect(afterFail.snapshot._tag).toBe("Running")
  expect(blocked.snapshot.configuration).toContain("Blocked")
  expect(cancelled.snapshot.configuration).toContain("Cancelled")
})

it("dispatches one event to both regions, and lets the descendant win a conflict", async () => {
  const gate = await load<Gate & Events<"Freeze" | "Pause">>("dispatch-conflict.ts")
  const start = begin(gate)
  const frozen = send(start, gate.Freeze.make({}))
  expect(frozen.snapshot.seq).toBe(start.snapshot.seq + 1)
  expect(states(frozen)).toEqual(["", "Gate", "Security", "ScanFrozen", "Compliance", "AuditFrozen"])
  const paused = send(start, gate.Pause.make({}))
  expect(states(paused)).toEqual(["", "Gate", "Security", "ScanPaused", "Compliance", "AuditPending"])
  // Security has no rule of its own left, so the same event reaches Gate and leaves both regions.
  expect(states(send(paused, gate.Pause.make({})))).toEqual(["", "Held"])
})

it("joins each failure into Blocked with the detail that the page reads from its Exit", async () => {
  type Command = "PassScan" | "FailScan" | "SignAudit" | "RejectAudit"
  const gate = await load<Gate & Events<Command> & { readonly Blocked: unknown }>("parallel-join.ts")
  const blocked = (...events: readonly unknown[]) =>
    Option.getOrThrow(events.reduce(send, begin(gate)).snapshot.at(gate.Blocked))
  const failed = gate.FailScan.make({ finding: "CVE-4412" })
  const rejected = gate.RejectAudit.make({ reason: "no evidence" })
  expect(blocked(failed, gate.SignAudit.make({ reviewer: "lin" }))).toMatchObject({ detail: "CVE-4412" })
  expect(blocked(rejected, failed)).toMatchObject({ detail: "CVE-4412" })
  expect(blocked(gate.PassScan.make({ reportId: "sec-104" }), rejected)).toMatchObject({
    detail: "no evidence",
  })
})

it("reads across regions, and finds the later region absent during entry", async () => {
  type Views = Readonly<
    Record<"scanStatus" | "gateOverview" | "defaultGateView", (snapshot: Run["snapshot"]) => unknown>
  > & { readonly activeRegions: (snapshot: Run["snapshot"]) => Option.Option<unknown> }
  const gate = await load<Gate & Events<"Abort"> & Views>("cross-region-queries.ts")
  const { snapshot } = begin(gate)
  expect(gate.scanStatus(snapshot)).toEqual({
    version: "2.4.0",
    complianceTag: "Compliance",
    auditStage: "AuditPending",
    hasSignoff: false,
  })
  expect(gate.gateOverview(snapshot)).toEqual({ gate: "Gate", regions: ["Security", "Compliance"] })
  expect(gate.defaultGateView(snapshot)).toMatchObject({
    state: { _tag: "Gate" },
    substates: { Security: { _tag: "Security" }, Compliance: { _tag: "Compliance" } },
  })
  expect(Option.isSome(gate.activeRegions(snapshot))).toBe(true)
  const left = send(begin(gate), gate.Abort.make({ reason: "superseded" }))
  expect(Option.isNone(gate.activeRegions(left.snapshot))).toBe(true)

  const entry = await load<Gate & { readonly Security: unknown }>("entry-order.ts")
  expect(Option.getOrThrow(begin(entry).snapshot.at(entry.Security))).toMatchObject({
    peerAtEntry: "not-entered-yet",
  })
})
