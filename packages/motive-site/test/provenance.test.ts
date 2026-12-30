import { Provenance } from "@radiantops/motive"
import { Effect, Logger, Option, Result } from "effect"
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import ts from "typescript-ts6"
import { expect, it, onTestFinished } from "vitest"
import { inspect, runBench, runChain } from "../src/demos/observability/captureTrace.js"
import { runCaptureTrace, CheckRisk, Reserve, simulation } from "../src/lessons/wave2e/charts/capture.js"
import { reconstructChain } from "../src/lessons/wave2e/charts/reconstruct.js"
import { runReview } from "../src/lessons/wave2e/charts/risk.js"
import { provenance } from "../src/lessons/wave2e/provenance.js"
import { createSandboxSession } from "../src/playground/sandboxWorker.js"
import { checkProgram } from "./checkLessonSource.js"

const owner = { chartName: "Capture", instanceId: "42" }
const envelope = Option.some({ caseId: "C7", desk: "refunds", route: { lane: 2 } })

it("shows the exact plan ordering behind the committed action indexes", async () => {
  const open = await Effect.runPromise(simulation)
  const pending = Result.getOrThrow(open.send(Reserve.make({ amountCents: 4900 })))
  const reserved = Result.getOrThrow(pending.resolve(CheckRisk, { approved: true }))
  const expired = Result.getOrThrow(reserved.advance("10 seconds"))
  expect(expired.trace.map((row) => row.step?.plan.map((intent) => intent._tag))).toEqual([
    [],
    ["Start"],
    ["Stop", "Start"],
    ["Stop"],
  ])
})

it("links a real timer and Activity outcome to the exact Reserve admission", async () => {
  const { rows, observed } = await Effect.runPromise(runCaptureTrace)
  expect(rows.map((r) => r.provenance)).toEqual([
    { _tag: "ExternalAdmission", admissionId: '["Capture","42",1]' },
    { _tag: "ExternalAdmission", admissionId: '["Capture","42",2]' },
    { _tag: "CommittedIntent", owner, seq: 2, actionIndex: 0 },
    { _tag: "CommittedIntent", owner, seq: 3, actionIndex: 1 },
  ])
  expect(observed.map((o) => [o.stage, o.meta.seq, o.ambient, o.fromProvenance])).toEqual([
    ["CheckRisk", 2, envelope, envelope],
    ["Hold", 3, envelope, envelope],
  ])
  expect(Provenance.correlationOf(rows[0]!.provenance)).toEqual(Option.none())
  for (const row of rows.slice(1)) {
    const local = Provenance.correlationOf(row.provenance)
    expect(local).toEqual(envelope)
    expect(Object.isFrozen(Option.getOrThrow(local))).toBe(true)
    expect(Object.isFrozen(Option.getOrThrow(local).route)).toBe(true)
    expect(Provenance.correlationOf({ ...row.provenance })).toEqual(Option.none())
  }
  expect(JSON.stringify(rows)).not.toContain("C7")
})

it("walks retained coordinates across skew, restart, and missing history", async () => {
  const rows = await Effect.runPromise(runChain)
  expect(rows.map((r) => [r.event._tag, r.state.at(-1)])).toEqual([
    ["Start", "Open"],
    ["Reserve", "Authorizing"],
    ["Outcome", "Reserved"],
    ["Timer", "Expired"],
  ])
  const skewed = rows.map((row) => ({
    ...row,
    occurredAt: row.seq === 3 ? row.occurredAt + 15000 : row.occurredAt,
  }))
  for (const restart of [false, true]) {
    const { chain, correlation } = inspect(skewed, 4, restart)
    expect(chain.map((link) => link.kind === "Step" && [link.row.seq, link.hasCorrelation])).toEqual([
      [4, !restart],
      [3, !restart],
      [2, !restart],
    ])
    expect(correlation).toEqual(restart ? Option.none() : envelope)
  }
  expect(reconstructChain(rows.slice(2), rows[3]!).at(-1)).toEqual({
    kind: "PrunedAncestor",
    target: { ...owner, seq: 2 },
    actionIndex: 0,
  })
  expect(inspect(rows, 1, false).chain).toHaveLength(1)
})

it("stops at the Cluster SQL packet admission even with all earlier rows present", async () => {
  const rows = await Effect.runPromise(runChain)
  const packet = { _tag: "ExternalAdmission", admissionId: "packet-3" } as const
  const stored = rows.map((row) => (row.seq === 3 ? { ...row, provenance: packet } : row))
  const chain = reconstructChain(stored, stored[3]!)
  expect(chain.map((link) => link.kind === "Step" && link.row.seq)).toEqual([4, 3])
})

it.each([false, true])(
  "checks all span keys, redaction and the original boundary with sanitization %s",
  async (safe) => {
    const result = await Effect.runPromise(runBench(safe))
    expect(result.spans).toHaveLength(5)
    for (const { name, attributes } of result.spans) {
      const expected =
        name === "Statechart.execute"
          ? ["stimulus", "causation.type", "step.seq"]
          : ["activity.tag", "activity.occurrence", "activity.state", "activity.attempt"]
      expect(Object.keys(attributes).sort()).toEqual(
        [...expected, "chart.name", "instance.id"].map((key) => "motive." + key).sort(),
      )
    }
    expect(
      result.spans.find((s) => s.name === "Statechart.activity")?.attributes["motive.activity.tag"],
    ).toBe("CheckRisk")
    expect(result).toMatchObject({
      cleanAttributes: true,
      cleanProvenance: true,
      cleanEvidence: true,
      noCorrelation: true,
      evidence: [{ kind: "Die", index: 0 }],
    })
    expect(JSON.parse(result.incident)).toMatchObject({
      provenance: { _tag: "ExternalAdmission", admissionId: expect.stringMatching(/^[a-f0-9]{64}$/u) },
      cause: result.evidence,
    })
    expect(result.boundary).toEqual(
      safe
        ? JSON.stringify({ _tag: "SafeRiskDefect", code: "UPSTREAM_502", status: 502 })
        : "Error: Bearer tok-live-secret",
    )
  },
)

it.each(provenance.examples)("runs $id to expiration in the Playground", (example) => {
  const source = provenance.lesson.proseSections
    .flatMap((s) => s.blocks)
    .find((b) => b._tag === "Code" && b.filename === "capture-provenance-chain.ts")
  if (source?._tag !== "Code") throw new Error("Missing Capture program")
  checkProgram(example.filename, example.sourceCode, source.code)
  const javascript = ts.transpileModule(example.sourceCode, {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText
  const run = createSandboxSession()
  expect(run({ type: "load", javascript })).toMatchObject({ chartName: "Capture", status: "Running" })
  const check = run({ type: "send", tag: "Reserve", fields: { amountCents: 4900 } })
  const reserved = run({ type: "resolve", ref: check.runningWork[0]!.ref, payload: { approved: true } })
  expect(reserved.runningTimers[0]?.remaining).toBe(10000)
  expect(run({ type: "advance", milliseconds: 10000 })).toMatchObject({
    seq: 4,
    status: "Done",
    activePaths: ["", "Expired"],
  })
})

it("runs the sanitized Activity to a handled defect", async () => {
  expect(await Effect.runPromise(runReview.pipe(Effect.provide(Logger.layer([]))))).toEqual([
    "",
    "Unavailable",
  ])
})

it("compares live and copied provenance in the third Playground file", async () => {
  const example = provenance.examples[2]!
  const dir = mkdtempSync(join(tmpdir(), "capture-redaction-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(dir, "node_modules"), "dir")
  const file = join(dir, example.filename)
  writeFileSync(file, example.sourceCode)
  const program = await import(file)
  const result = await Effect.runPromise(program.compareRedaction)
  expect(result).toMatchObject({
    live: envelope,
    copied: Option.none(),
    safe: true,
    incident: { cause: [{ kind: "Die", index: 0 }] },
  })
})
