import { readFileSync } from "node:fs"
import { issues, StatechartEngine } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Cause, Effect, Logger } from "effect"
import { expect, it } from "vitest"
import {
  FontMissing,
  pipelineCharts,
  treeCharts,
  openTree,
  openPipeline,
} from "../src/demos/childDefect/charts.js"

function run<A, E>(
  effect: Effect.Effect<A, E, StatechartEngine.StatechartEngine | StatechartEngine.StatechartOps>,
) {
  return Effect.runPromise(
    effect.pipe(
      Effect.provide(StatechartEngine.layerMemory),
      Effect.provideService(Logger.CurrentLoggers, new Set()),
      Effect.timeout("3 seconds"),
    ),
  )
}

it("keeps the supervision variants browser-safe and in chart order", () => {
  for (const name of ["charts", "session", "styles"]) {
    const source = readFileSync(
      new URL("../src/demos/childDefect/" + name + ".ts", import.meta.url),
      "utf8",
    )
    expect(source).not.toContain("node:")
    expect(analyzeChartStyleSource(name + ".ts", source)).toEqual([])
  }
})
const id = /^incident-[0-9a-f-]{36}$/u
const path = ["Workspace", "Publication", "RenderJob"]
for (const [policy, index, leaf] of [
  ["worker", 2, "WorkerDegraded"],
  ["middle", 1, "MiddleRecovered"],
  ["root", 0, "RootHalted"],
  ["nobody", -1, "Working"],
] as const) {
  for (const failure of ["die", "mixed"] as const) {
    it(policy + " supervision with " + failure, async () => {
      for (const chart of treeCharts(policy)) expect(issues(chart)).toEqual([])
      const { initial, result } = await run(
        Effect.gen(function* () {
          const bench = yield* openTree(policy)
          return { initial: bench.initial, result: yield* bench.fire(failure) }
        }),
      )
      expect(initial.parked).toEqual([])
      expect(
        [initial.root, initial.middle, initial.worker].map((f) => [
          f.chartName,
          f.seq,
          f._tag,
          f.configuration.at(-1),
        ]),
      ).toEqual([
        ["Workspace", 1, "Running", "Working"],
        ["Publication", 1, "Running", "Publishing"],
        ["RenderJob", 1, "Running", "Rendering"],
      ])
      expect(initial.worker.activities[0]?.status).toBe("Running")
      expect(initial.middle.children[0]?.status).toBe("Running")
      expect(initial.root.children[0]?.status).toBe("Running")
      const frames = [result.root, result.middle, result.worker]
      const kinds = failure === "die" ? ["Die"] : ["Fail", "Die"]
      const evidence = kinds.map((kind, index) => ({ kind, index }))
      const record = result.caught?.incident ?? result.parked[0]!
      expect(record.incidentId).toMatch(id)
      expect(record.origin).toBe(policy === "worker" ? "Activity" : "Child")
      expect(record.target).toEqual(record.ancestry.at(-1))
      expect(record.ancestry.map((a) => a.chartName)).toEqual(path.slice(0, Math.max(0, index) + 1))
      expect(record.target.instanceId).toBe(frames[Math.max(0, index)]!.instanceId)
      expect(result.worker.activities).toHaveLength(0)
      const receiving = Math.max(index, 0)
      expect(frames[receiving]!.configuration.at(-1)).toBe(leaf)
      expect(frames.map((f) => f._tag)).toEqual(
        frames.map((_, i) => (i > receiving ? "Escalated" : "Running")),
      )
      expect(frames.map((f) => f.seq)).toEqual(frames.map((_, i) => (i > receiving || i === index ? 2 : 1)))
      expect([result.root, result.middle].map((f) => f.children[0]?.status)).toEqual(
        [0, 1].map((i) => (i > receiving ? undefined : i === index ? "Settled" : "Running")),
      )
      for (const frame of frames.slice(receiving + 1)) {
        expect(frame.configuration.at(-1)).toBe(
          frame.chartName === "Publication" ? "Publishing" : "Rendering",
        )
        expect(frame.cause?.reasons.map((r) => r._tag)).toEqual(kinds)
        expect(frame.children).toHaveLength(0)
      }
      for (const parent of [result.root, result.middle].filter((f) => f.children[0]?.status === "Settled"))
        expect(parent.children[0]?.exit?._tag).toBe("Failure")
      expect(result.parked).toHaveLength(policy === "nobody" ? 1 : 0)
      expect(result.fence).toEqual(policy === "nobody" ? { error: "InstanceParked", seq: 1 } : undefined)
      expect(record.seq).toBe(policy === "nobody" ? 1 : 2)
      expect(result.caught?.redacted.cause ?? result.parked[0]?.cause).toEqual(evidence)
      expect(JSON.stringify(result.caught?.redacted ?? result.parked[0])).not.toMatch(
        /Missing glyph|Inter|rasterizer/u,
      )
      expect(Boolean(result.caught)).toBe(policy !== "nobody")
      if (policy === "nobody") return
      const { incident, defect } = result.caught!
      const sender = policy === "root" ? result.middle : result.worker
      expect(incident.provenance).toMatchObject({
        _tag: "CommittedIntent",
        owner: { chartName: sender.chartName, instanceId: sender.instanceId },
        seq: policy === "worker" ? initial.worker.seq : sender.seq,
      })
      expect(incident.cause.reasons.map((r) => r._tag)).toEqual(kinds)
      expect(defect).toBe(Cause.squash(incident.cause))
      expect(defect).toBeInstanceOf(failure === "mixed" ? FontMissing : Error)
      expect(defect).toMatchObject(
        failure === "mixed" ? { font: "Inter" } : { message: "Missing glyph table" },
      )
      expect(incident.cause.reasons.at(-1)).toMatchObject({
        defect: new Error(failure === "mixed" ? "Broken rasterizer" : "Missing glyph table"),
      })
    })
  }
}
it("mints another ID after a fresh start", async () => {
  const once = () =>
    run(
      Effect.gen(function* () {
        return (yield* (yield* openTree("root")).fire("die")).caught!.incident.incidentId
      }),
    )
  expect(await once()).not.toBe(await once())
})
for (const [scenario, winner, leaf] of [
  ["order", "exact", "CaughtExact"],
  ["guard", "inner", "CaughtInnerScope"],
  ["inner", "inner", "CaughtInnerScope"],
  ["parallel", "exact", "Active"],
] as const) {
  it("selects one enabled rule for " + scenario, async () => {
    for (const chart of pipelineCharts(scenario)) expect(issues(chart)).toEqual([])
    const frame = await run(
      Effect.gen(function* () {
        const lab = yield* openPipeline(scenario)
        expect(lab.initial.compiler._tag).toBe("Running")
        expect(lab.initial.parent.configuration).toContain("Active.Build.Compiling")
        return yield* lab.fire()
      }),
    )
    expect(frame.compiler._tag).toBe("Escalated")
    expect(frame.compiler.seq).toBe(2)
    expect(frame.parent.configuration).toContain(leaf)
    expect(frame.parent.seq).toBe(2)
    expect(frame.winner).toBe(winner)
    expect(frame.incident?.incidentId).toMatch(id)
    expect(frame.incident?.origin).toBe("Child")
    expect(frame.incident?.ancestry).toEqual([{ chartName: "Pipeline", instanceId: "build-1" }])
    expect(frame.parent.configuration.includes("Active.Audit")).toBe(scenario === "parallel")
    expect(frame.exactHits).toBe(scenario === "parallel" ? 1 : 0)
    expect(frame.scopeHits).toBe(0)
  })
}

it("publishes both instruments with browser-safe examples and no legacy exercises", async () => {
  const { childDefect } = await import("../src/lessons/supervision/childDefect.js")
  expect(childDefect.lesson.beats).toEqual([])
  expect(childDefect.lesson.exercises).toEqual([])
  const blocks = childDefect.lesson.proseSections.flatMap((section) => section.blocks)
  const examples = blocks.filter((b) => b._tag === "Code")
  expect(childDefect.lesson.proseSections[0]!.blocks.slice(0, 3).map((b) => b._tag)).toEqual([
    "Paragraph",
    "Paragraph",
    "Explorable",
  ])
  expect(blocks.filter((b) => b._tag === "Table").map((b) => b.rows.length)).toEqual([5])
  expect(examples.filter((b) => b.expand === false).map((b) => b.filename)).toEqual([
    "three-tier-tree.ts",
    "precedence.ts",
  ])
  expect(examples).toHaveLength(4)
  for (const example of examples) {
    expect(example.code).not.toContain("node:")
    expect(analyzeChartStyleSource(example.filename!, example.code)).toEqual([])
  }
  expect(blocks.filter((b) => b._tag === "Explorable").map((b) => b.outcome)).toEqual([
    expect.stringContaining("Workspace"),
    expect.stringContaining("Compiler.Defect"),
  ])
})
