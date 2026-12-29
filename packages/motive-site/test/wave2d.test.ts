import { spawnSync } from "node:child_process"
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  issues,
  Migration,
  Query,
  Selection,
  Statechart,
  StatechartEngine,
  type Frame,
} from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Deferred, Effect, Exit, Layer, Option, Schema, Stream } from "effect"
import ts from "typescript-ts6"
import { expect, expectTypeOf, it, onTestFinished } from "vitest"
import { previewRange } from "../src/lessons/authoring.js"
import { createSandboxSession } from "../src/playground/sandboxWorker.js"
import { resourceOverview } from "../src/lessons/wave2d/resourceOverview.js"
import { overview01 } from "../src/lessons/wave2d/overviewSource.js"
import { wave2dLessons as rest } from "../src/lessons/wave2d/index.js"
import { sources as otherSources } from "../src/lessons/wave2d/sources.js"
import { resources } from "../src/lessons/resources.js"
import * as draft from "../src/lessons/wave2d/charts/private03.js"
import * as docs from "../src/lessons/wave2d/charts/input02.js"
import * as evidence from "../src/lessons/wave2d/charts/output03.js"
import * as pool from "../src/lessons/wave2d/charts/provider03.js"
import * as leaf from "../src/lessons/wave2d/charts/provider01.js"
import { TestClock } from "effect/testing"
import * as limited from "../src/lessons/wave2d/charts/scope03.js"
import * as codes from "../src/lessons/wave2d/charts/expiry03.js"
import * as fast from "../src/lessons/wave2d/charts/capacity03.js"
import * as redeem from "../src/lessons/wave2d/charts/voucher02.js"
import { serialize } from "../src/lessons/wave2d/inputs.js"
import { destinationOf } from "../src/lessons/runtime.js"
import { curriculum } from "../src/lessons/curriculum.js"
import { Protocol } from "@radiantops/motive-browser/internal"
import { compile, Identity, Kernel, Snapshot } from "@radiantops/motive/driver"
import * as lineage from "../src/lessons/wave2d/charts/contract04.js"
import * as wrapper from "../src/lessons/wave2d/charts/depth01.js"
import * as fence from "../src/lessons/wave2d/charts/depth03.js"
import * as reloaded from "../src/lessons/wave2d/charts/restart02.js"
import * as jobs from "../src/lessons/wave2d/charts/restart03.js"
import { resume, retain } from "../src/lessons/wave2d/restart.js"
import * as mutual from "../src/lessons/wave2d/charts/mutual03.js"
import * as shared from "../src/lessons/wave2d/charts/propagate03.js"
import * as player from "../src/lessons/wave2d/charts/playback02.js"
import * as dashboard from "../src/lessons/wave2d/charts/indicator03.js"
import * as factory from "../src/lessons/wave2d/charts/factory02.js"
import * as reviewers from "../src/lessons/wave2d/charts/factory03.js"
import * as versions from "../src/lessons/wave2d/charts/identity03.js"
import * as collision from "../src/lessons/wave2d/charts/identity04.js"

import { resourceSyllabus as syllabus, wave2dPaths as paths } from "./exercisePaths.js"

const sources = { overview01, ...otherSources }
const wave2dLessons = [resourceOverview, ...rest]
const root = join(import.meta.dirname, "../src/lessons/wave2d")
const workspace = join(import.meta.dirname, "../../..")
const programs = wave2dLessons.flatMap(({ lesson, examples }, i) => {
  const [id, base] = syllabus[i]!
  return lesson.beats.map((beat, index) => {
    const number = String(index + 1).padStart(2, "0")
    const key = (base + number) as keyof typeof paths
    return {
      lesson,
      beat,
      example: examples[index]!,
      key,
      id,
      exampleId: id.split("/")[id.endsWith("/overview") ? 0 : 1] + "-" + number,
    }
  })
})
function start(key: keyof typeof sources) {
  return programs.find((p) => p.key === key)!.beat.createRuntime!()
}
function literal(value: string) {
  const quote = String.fromCharCode(96)
  return (
    quote +
    value
      .replaceAll("\\", "\\\\")
      .replaceAll(quote, "\\" + quote)
      .replaceAll("${", "\\${") +
    quote
  )
}
it("derives the entire source catalog verbatim from the compiled chart modules", async () => {
  const folder = join(root, "charts")
  const files = readdirSync(folder).sort()
  expect(files).toEqual(["overview01.ts", ...programs.map((p) => p.key + ".ts")].sort())
  const header = "// Generated from charts by wave2d.test.ts --update.\n"
  const overview =
    header +
    "export const overview01 = " +
    literal(readFileSync(join(folder, "overview01.ts"), "utf8").trimEnd()) +
    "\n"
  await expect(overview).toMatchFileSnapshot("../src/lessons/wave2d/overviewSource.ts")
  const generated =
    "// Generated from charts by wave2d.test.ts --update.\nexport const sources = {\n" +
    files
      .filter((f) => f !== "overview01.ts")
      .map((f) => "  " + f.slice(0, -3) + ": " + literal(readFileSync(join(folder, f), "utf8")) + ",\n")
      .join("") +
    "}\n"
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2d/sources.ts")
  expect(Object.keys(sources).sort()).toEqual(files.map((f) => f.slice(0, -3)))
  for (const { key, example, beat } of programs) {
    expect(example.sourceCode).toBe(readFileSync(join(folder, key + ".ts"), "utf8"))
    expect(beat.sourceCode).toBe(example.sourceCode)
  }
})
it("keeps every browser file and every copied program within the current authoring rules", () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => ({ filename: f.name, sourceCode: readFileSync(join(f.parentPath, f.name), "utf8") }))
  for (const { filename, sourceCode } of [...files, ...programs.map((p) => p.example)]) {
    expect(sourceCode).not.toMatch(
      /node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema|StatechartProxy|Instance\.Ancestry|ComponentNamesMustBeChartUnique|StatechartError\.RecursiveDepthExceeded|CapacityCount|chart\.definition\.resourceRequirements/u,
    )
    expect(analyzeChartStyleSource(filename, sourceCode)).toEqual([])
  }
})
it("publishes the canonical nineteen lessons and fifty-five browser programs in reading order", () => {
  expect(wave2dLessons.map((p) => p.lesson.id)).toEqual(syllabus.map(([id]) => id))
  expect(resourceOverview.examples).toMatchObject([
    { id: "resource-boundaries-01", filename: "thread.ts", sourceCode: overview01, mode: "browser" },
  ])
  expect(resourceOverview.examples[0]?.beatId).toBeUndefined()
  expect(issues(resourceOverview.examples[0]!.chart!)).toEqual([])
  expect(wave2dLessons.flatMap((p) => p.examples.map((e) => e.id))).toEqual([
    "resource-boundaries-01",
    "confidential-and-external-data-01",
    "confidential-and-external-data-02",
    "confidential-and-external-data-03",
    "durable-keys-and-resource-input-01",
    "durable-keys-and-resource-input-02",
    "durable-publication-with-resource-output-01",
    "durable-publication-with-resource-output-02",
    "durable-publication-with-resource-output-03",
    "providers-and-requirement-closure-01",
    "providers-and-requirement-closure-02",
    "providers-and-requirement-closure-03",
    "delegating-resource-authority-with-attenuation-01",
    "delegating-resource-authority-with-attenuation-02",
    "delegating-resource-authority-with-attenuation-03",
    "contention-and-weighted-capacity-01",
    "contention-and-weighted-capacity-02",
    "contention-and-weighted-capacity-03",
    "resource-settlement-and-retention-01",
    "resource-settlement-and-retention-02",
    "resource-settlement-and-retention-03",
    "expiration-and-acknowledgement-01",
    "expiration-and-acknowledgement-02",
    "expiration-and-acknowledgement-03",
    "expiration-and-acknowledgement-04",
    "recursive-systems-01",
    "statechart-contract-01",
    "statechart-contract-02",
    "statechart-contract-03",
    "statechart-contract-04",
    "depth-and-recursion-queries-01",
    "depth-and-recursion-queries-02",
    "depth-and-recursion-queries-03",
    "child-lifecycle-and-restart-01",
    "child-lifecycle-and-restart-02",
    "child-lifecycle-and-restart-03",
    "mutually-recursive-groups-01",
    "mutually-recursive-groups-02",
    "mutually-recursive-groups-03",
    "recursive-resource-propagation-01",
    "recursive-resource-propagation-02",
    "recursive-resource-propagation-03",
    "component-definitions-and-placements-01",
    "component-definitions-and-placements-02",
    "component-definitions-and-placements-03",
    "repeated-placements-and-occurrence-identity-01",
    "repeated-placements-and-occurrence-identity-02",
    "repeated-placements-and-occurrence-identity-03",
    "parameterized-component-factories-01",
    "parameterized-component-factories-02",
    "parameterized-component-factories-03",
    "parameterization-safety-and-identity-01",
    "parameterization-safety-and-identity-02",
    "parameterization-safety-and-identity-03",
    "parameterization-safety-and-identity-04",
  ])
  for (const [i, { lesson, examples }] of wave2dLessons.entries()) {
    expect(lesson.title).toBe(curriculum.flatMap((s) => s.pages).find((p) => p.id === lesson.id)?.title)
    expect(lesson.beats).toHaveLength(syllabus[i]![2])
    expect(examples.filter((example) => example.beatId)).toHaveLength(lesson.beats.length)
    expect(lesson.exercises.map((e) => e.beatId)).toEqual(lesson.beats.map((beat) => beat.id))
  }
})
for (const { lesson, beat, example, id, key, exampleId } of programs) {
  it(exampleId + " has a checked chart, a complete preview and a reachable exercise", () => {
    expect(lesson.id).toBe(id)
    expect(example.id).toBe(exampleId)
    expect(example.lessonId).toBe(id)
    expect(example.beatId).toBe(beat.id)
    expect(beat.playgroundExampleId).toBe(exampleId)
    expect(example.mode).toBe("browser")
    expect(example.chart).toBe(beat.chart)
    const chart = beat.chart!
    expect(Statechart.isStatechart(chart)).toBe(true)
    expect(issues(chart)).toEqual([])
    // A cycle points back to a diagram already present. Render each chart once.
    const diagrams = [chart, ...(beat.relatedCharts ?? [])]
    expect(new Set(diagrams).size).toBe(diagrams.length)
    const owners: Statechart.AnyStatechart[] = diagrams.slice()
    if (key === "playback02") owners.push(player.remote)
    const children = new Set(
      owners.flatMap((d) =>
        compile(d).mounts.flatMap((m) => (m.site.kind === "Child" ? [m.site.spec.name] : [])),
      ),
    )
    for (const child of beat.relatedCharts ?? []) expect(children.has(child.name)).toBe(true)
    for (const name of children) expect(diagrams.some((c) => c.name === name)).toBe(true)
    for (const child of beat.relatedCharts ?? []) {
      expect(Statechart.isStatechart(child)).toBe(true)
      expect(issues(child)).toEqual([])
    }
    const { start: from, end } = previewRange(beat)
    const lines = beat.sourceCode.split("\n")
    expect(beat.highlightLines.length).toBeGreaterThan(0)
    expect(beat.highlightLines[0]!.startLine).toBeGreaterThan(from)
    expect(beat.highlightLines[0]!.startLine).toBeLessThanOrEqual(end)
    for (const range of beat.highlightLines) expect(lines[range.startLine - 1]?.trim()).toBeTruthy()
    expect(
      ts.transpileModule(lines.slice(from, end).join("\n"), { reportDiagnostics: true }).diagnostics,
    ).toEqual([])
    const exercise = lesson.exercises.find((e) => e.beatId === beat.id)!
    const run = start(key)
    const initial = run.snapshot()
    expect(initial.trace.length).toBeGreaterThan(0)
    expect(exercise.check!(initial)).toBe(false)
    for (const action of initial.actions.filter((a) => a.enabled)) {
      expect(run.dispatch(action.id).activePaths).toContain("")
      expect(run.reset()).toEqual(initial)
    }
    for (const id of paths[key].split(" ")) {
      const before = run.snapshot()
      expect(run.dispatch("undeclared")).toBe(before)
      for (const disabled of before.actions.filter((a) => !a.enabled))
        expect(run.dispatch(disabled.id)).toBe(before)
      expect(before.actions.find((a) => a.id === id)?.enabled).toBe(true)
      const next = run.dispatch(id)
      expect(next.activePaths).toContain("")
      for (const path of next.activePaths) expect([...chart.paths.values()]).toContain(path)
    }
    expect(exercise.check!(run.snapshot())).toBe(true)
    expect(run.reset()).toEqual(initial)
    expect(exercise.check!(run.snapshot())).toBe(false)
  })
}

it.each(["typescript-ts6", "typescript"])(
  "checks each standalone program and prose snippet with %s",
  (compiler) => {
    const dir = mkdtempSync(join(import.meta.dirname, "../.wave2d-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const files = new Map(programs.map(({ example }) => [example.id + ".ts", example.sourceCode]))
    for (const { lesson } of wave2dLessons)
      for (const { blocks } of lesson.proseSections)
        for (const block of blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          expect(block.filename).toMatch(/^(?!w2[a-f]-)[\w.-]+\.ts$/u)
          expect(files.has(block.filename!)).toBe(false)
          files.set(block.filename!, block.code)
        }
    expect(files.size).toBeGreaterThan(54)
    for (const [name, text] of files) writeFileSync(join(dir, name), text)
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: "../../../tsconfig.base.json",
        compilerOptions: { strict: true, skipLibCheck: false, noEmit: true, types: ["node"] },
        include: ["*.ts"],
      }),
    )
    const result = spawnSync(
      process.execPath,
      [join(workspace, "node_modules", compiler, "bin/tsc"), "-p", dir, "--pretty", "false"],
      { cwd: dir, encoding: "utf8", timeout: 180000 },
    )
    if (result.error) throw result.error
    expect({ status: result.status, diagnostics: result.stdout + result.stderr }).toEqual({
      status: 0,
      diagnostics: "",
    })
  },
  190000,
)

function inspect(key: keyof typeof sources, sequence = "") {
  const run = start(key)
  for (const id of sequence.split(" ").filter(Boolean)) {
    expect(run.snapshot().actions.find((a) => a.id === id)?.enabled).toBe(true)
    run.dispatch(id)
  }
  return Object.fromEntries(run.snapshot().readouts.map((r) => [r.label, r.value]))
}

it("keeps the private draft out of all four serialized surfaces", () => {
  expect(inspect("private01", "field key")["Snapshot matches"]).toBe("0")
  expect(inspect("private03", "count")).toMatchObject({
    "Handler input": expect.stringContaining(draft.sentinel),
    "Word count": "5",
    Snapshots: "0",
    Claims: "0",
    Outcome: "0",
    Projection: "0",
  })
})
it("preserves both alias paths while projecting each claim into three distinct shapes", () => {
  for (const [i, path] of ["", "alias"].entries()) {
    const r = inspect("input02", path)
    expect(r.Field).toBe("documents." + i + ".source")
    expect(JSON.parse(r.Producer!)).toEqual({
      _tag: "ResourceClaim",
      resource: "SourceDocument",
      key: "doc-42",
      permits: 1,
    })
    expect(JSON.parse(r.Durable!)).toEqual({ key: "doc-42", permits: 1, contention: "FailFast" })
    expect(JSON.parse(r.Handler!)).toEqual(docs.sample)
    expect(r.Grants).toBe("1")
  }
  expect(inspect("input02", "conflict").Admission).toBe("ResourceClaimConflict")
})
it("abandons uncommitted stages and confirms distinct paths before delivering either outcome", () => {
  expect(inspect("output02", "success crash")).toMatchObject({
    Manifest: "Absent",
    Staged: "0",
    "Provider calls": "prepare → prepare → abandon → abandon",
  })
  expect(inspect("output02", "distinct commit")["Prepared paths"]).toContain("audit → evidence-2")
  expect(inspect("output02", "error commit confirm1")).toMatchObject({
    Attempt: "Publishing",
    IssueToken: "Pending",
    Confirmations: "1",
    "Prepared paths": expect.stringContaining("cause.0.rejection"),
  })
  expect(inspect("output02", "error commit confirm1 confirm0").IssueToken).toBe("Error · evidence-1")
  const partial = inspect("output02", "success commit confirm0")
  expect(JSON.parse(partial["Last settlement"]!).path).toEqual(["evidence"])
  const replay = inspect("output03", "success commit lose confirm0")
  expect(replay["Replayed commit"]).toContain("Settlement/v1")
  const op = JSON.parse(replay["Last settlement"]!)
  expect(op).toMatchObject({
    _tag: "Publish",
    key: "evidence-1",
    grant: { attempt: 1 },
    commit: { id: replay["Replayed commit"] },
    path: ["evidence"],
  })
  expect(op).toEqual(JSON.parse(inspect("output03", "success commit lose")["Last settlement"]!))
  expect(replay["Visible publications"]).toBe("1")
  expect(inspect("output03", "success commit leave confirm0 confirm1")).toMatchObject({
    State: "Closed",
    IssueToken: "Owner exited",
    "Visible publications": "2",
    "Last reply": "Stale",
    "Provider calls": "prepare → prepare → Publish evidence-1 → Publish evidence-1",
  })
})
it("distinguishes implicit dominance, explicit binding and foreign admission", () => {
  expect(leaf.chart.resourceRequirements).toMatchObject([
    {
      source: leaf.ModelPool.source,
      direction: "Input",
      mount: 0,
      path: "CompletePrompt",
      reason: "Unresolved",
    },
  ])
  expect(inspect("provider02").Resolution).toBe("Unresolved")
  expect(inspect("provider02", "double").Resolution).toBe("AmbiguousResourceProvider")
  expect(inspect("provider02", "single").Requirements).toBe("[]")
  expect(inspect("provider02", "bind")["Pinned provider"]).toContain("ModelPools")
  expect(pool.chart.resourceRequirements).toEqual([])
  expect(inspect("provider03", "job").Authorization).toBe("Granted")
  expect(inspect("provider03", "other").Authorization).toBe("Unauthorized")
  expect(inspect("provider03", "sandbox").Authorization).toBe("Unauthorized")
})
it("guards every narrowing dimension at birth and models invalid claims as errors", () => {
  expect(inspect("scope02", "narrow")["Middle boot"]).toBe("Accepted")
  for (const id of ["prefix", "permits", "tier"])
    expect(inspect("scope02", id)["Middle boot"]).toBe("ResourceScopeMustNarrow")
  for (const id of ["missing", "damaged"])
    expect(inspect("scope02", id)["Middle boot"]).toBe("ChildInputMustBeAttenuated")
  expect(inspect("scope03", "read")["Reader result"]).toBe("Handbook")
  for (const id of ["path", "permits", "tier"])
    expect(inspect("scope03", id)).toMatchObject({
      Failure: "ResourceUnavailable",
      "Reader result": "Unauthorized",
    })
})
it("compares four live queues, including overtake bounds and what each class got", () => {
  expect(inspect("capacity01", "large").Probe).toBe("ExceedsCapacity")
  const paused = inspect("capacity02", "pause")
  expect(paused["FIFO permits held"]).toBe("2")
  const opened = inspect("capacity02", "pause grow")
  expect(opened.fifo).toContain("export · Granted")
  expect(opened.strictPriority).toContain("preview · Granted")
  expect(opened.boundedPriority).toContain("export · Waiting · passes 1")
  expect(opened.weightedFair).toContain("preview · Granted · passes 0")
  expect(opened.weightedFair).toContain("interactive got 2, weight 3 | background got 2, weight 1")
  const freed = inspect("capacity02", "grow release")
  expect(freed.strictPriority).toContain("scrub · Granted")
  expect(freed.weightedFair).toContain("scrub · Granted")
  expect(freed.weightedFair).toContain("interactive got 4, weight 3 | background got 2, weight 1")
  expect(freed.boundedPriority).toContain("export · Granted")
  expect(inspect("capacity02", "grow shrink")["FIFO permits held"]).toBe("4")
  expect(inspect("capacity03", "pause try wait")).toMatchObject({
    FailFast: "Busy",
    Waiting: "1",
    "Admitted handlers": "0",
  })
})
it("replays the original Consume only for success and retains on failure and cancellation", () => {
  expect(inspect("voucher01", "redeem")).toMatchObject({
    "Local releases": "1",
    releaseGrant: "Succeeded",
    "Consume commits": "0",
  })
  const owed = inspect("voucher02", "redeem")
  expect(JSON.parse(owed.Consume!)).toMatchObject({
    _tag: "Consume",
    key: "voucher-1",
    path: ["voucher"],
    grant: { attempt: 1 },
    commit: { seq: 2 },
  })
  expect(owed).toMatchObject({ Activity: "Publishing", Receipt: "receipt-1", Credit: "Pending" })
  const delivered = inspect("voucher02", "redeem replay publish")
  expect(delivered.Consume).toBe(owed.Consume)
  expect(delivered.Credit).toBe("25")
  for (const mode of ["fail", "cancel"])
    expect(inspect("voucher03", mode)).toMatchObject({
      "Local releases": "1",
      releaseGrant: mode === "fail" ? "Failed" : "Cancelled",
      Voucher: "Intact",
      "Consume commits": "0",
    })
})
it("keeps the first deadline through republication, detaches alarms and protects granted readers", () => {
  const first = inspect("expiry02", "publish")
  expect(inspect("expiry02", "publish tick publish")).toMatchObject({
    "Generation ID": first["Generation ID"],
    Deadline: "100",
    Clock: "40",
  })
  for (const leave of ["close", "interrupt"]) {
    expect(inspect("expiry02", "publish " + leave).Detached).toBe("Yes")
    expect(inspect("expiry02", "publish " + leave + " expire")["Expiry count"]).toBe("1")
  }
  expect(inspect("expiry02", "publish read expire").Readers).toBe("1")
  expect(inspect("expiry02", "publish read expire finish")["Reader result"]).toBe("Read complete")
  expect(inspect("expiry02", "publish expire read")["Reader result"]).toBe("Expired")
})
it("acknowledges one generation and rejects its alarm even at the replacement deadline", () => {
  const ack = inspect("expiry03", "publish ack")
  expect(JSON.parse(ack.Settlement!)).toMatchObject({
    _tag: "Acknowledge",
    key: "code-1",
    evidence: { gate: "A" },
  })
  expect(ack.Deadline).toBe("None")
  expect(inspect("expiry03", "publish ack publish stale")).toMatchObject({
    "Old alarm": "Stale",
    "Expiry count": "0",
    Generation: "New",
  })
  expect(inspect("expiry03", "publish ack publish stale expire")["Expiry count"]).toBe("1")
})
it("lets a late Expire remove a republished code only from the store that skips the order check", () => {
  expect(inspect("expiry04", "publish expire")).toMatchObject({
    "Held calls": "Expire · order 2",
    "Without check": "code-1",
    "With check": "code-1",
  })
  expect(inspect("expiry04", "publish expire deliver")).toMatchObject({
    "Without check": "Empty",
    "With check": "Empty",
  })
  expect(inspect("expiry04", "publish expire publish deliver")).toMatchObject({
    "Last call": "Expire · order 2",
    "Without check": "Empty",
    "With check": "code-1",
  })
  // The new code still expires when its own call arrives.
  expect(inspect("expiry04", "publish expire publish expire deliver deliver")).toMatchObject({
    "Last call": "Expire · order 4",
    "Without check": "Empty",
    "With check": "Empty",
  })
})
it("links each lesson that teaches settle to the section on late calls", () => {
  const target = "capacity-and-settlement/expiration-and-acknowledgement"
  const pages = [resources, ...wave2dLessons]
  const linked = pages.filter(({ lesson }) =>
    lesson.applications?.some(({ href }) => href === "/docs/" + target + "#settlement-order"),
  )
  expect(linked.map(({ lesson }) => lesson.id)).toEqual([
    "resource-boundaries/scoped-acquisition-and-release",
    "resource-boundaries/durable-publication-with-resource-output",
    "capacity-and-settlement/resource-settlement-and-retention",
  ])
  const { lesson } = pages.find((p) => p.lesson.id === target)!
  expect(lesson.proseSections.map(({ id }) => id)).toContain("settlement-order")
})

function inMemory<E>(effect: Effect.Effect<void, E, StatechartEngine.StatechartEngine>) {
  return Effect.runPromise(
    effect.pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds")),
  )
}
function waitFor(
  engine: StatechartEngine.StatechartEngine["Service"],
  name: string,
  ready: (frame: Frame) => boolean,
  id = "live",
) {
  return engine.changes(name, id).pipe(
    Stream.filter((change) => ready(change.snapshot)),
    Stream.runHead,
    Effect.map((row) => Option.getOrThrow(row).snapshot),
  )
}

it("reads the sentinel through a live provider without disclosing it in a frame or timeline", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      let seen = ""
      yield* draft.chart
        .register({
          activities: {
            CountWords: ({ input }) =>
              Effect.sync(() => {
                seen = input.document.text
                return draft.count(input.document)
              }),
          },
        })
        .pipe(Effect.provide(draft.provider))
      yield* engine.start(draft.chart.name, "live")
      const done = yield* waitFor(engine, draft.chart.name, (f) => !f.activities.length)
      expect(seen).toContain(draft.sentinel)
      const publicValue = Option.getOrThrow(Selection.option(draft.projection, done))
      expect(publicValue.words).toBe(5)
      const history = yield* engine.timeline(draft.chart.name, "live")
      expect(serialize(done) + JSON.stringify([publicValue, history])).not.toContain(draft.sentinel)
    }),
  )
})

it("acquires one live document for two nested aliases", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      let acquired = 0
      const seen: unknown[] = []
      yield* docs.chart
        .register({
          activities: {
            IndexDocuments: ({ input }) =>
              Effect.sync(() => {
                seen.push(...input.documents.map((d) => d.source))
                return input.documents.length
              }),
          },
        })
        .pipe(
          Effect.provide(
            docs.SourceDocument.toLayer({
              ...docs.hooks,
              acquire: () =>
                Effect.sync(() => {
                  acquired++
                  return docs.sample
                }),
            }),
          ),
        )
      const client = (yield* docs.chart.client)(Statechart.id("live"))
      yield* client.start(1)
      yield* waitFor(engine, docs.chart.name, (f) => !f.activities.length)
      expect(acquired).toBe(1)
      expect(seen).toEqual([docs.sample, docs.sample])
    }),
  )
})

it("keeps a live modeled error behind both equal-key publication confirmations", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const entered = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const store = evidence.store([])
      const paths: string[] = []
      const provider = evidence.TokenEvidence.toLayer({
        ...store.hooks,
        settle: (op) =>
          Effect.gen(function* () {
            paths.push(op.path.join("."))
            if (paths.length === 2) {
              yield* Deferred.succeed(entered, undefined)
              yield* Deferred.await(resume)
            }
            yield* store.hooks.settle(op)
          }),
      })
      yield* evidence.chart
        .register({
          activities: {
            IssueToken: () =>
              Effect.fail({ rejection: { rawToken: "sample" }, audit: { rawToken: "sample" } }),
          },
        })
        .pipe(Effect.provide(provider))
      const client = (yield* evidence.chart.client)(Statechart.id("live"))
      yield* client.start()
      yield* Deferred.await(entered)
      const pending = yield* client.snapshot
      expect(pending.activities[0]?.status).toBe("Publishing")
      expect(Option.getOrThrow(pending.at(evidence.Issuing)).result).toBeUndefined()
      yield* Deferred.succeed(resume, undefined)
      const done = yield* waitFor(engine, evidence.chart.name, (f) => !f.activities.length)
      expect(Option.getOrThrow(done.at(evidence.Issuing)).result).toBe("Error · evidence-1")
      expect(paths.sort()).toEqual(["cause.0.audit", "cause.0.rejection"])
      expect(store.visible.size).toBe(2)
    }),
  )
})

it("fails an open root and checks the requesting descendant against a live foreign pool", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* leaf.chart.register({ activities: { CompletePrompt: () => Effect.never } })
      expect((yield* Effect.flip(engine.start(leaf.chart.name, "open")))._tag).toBe(
        "ResourceRequirementsNotClosed",
      )
      yield* pool.registerPool
      yield* pool.sandboxChart.register(pool.bindings)
      yield* pool.registerJob
      yield* engine.start(pool.PoolChart.name, "pool")
      const job = (yield* pool.jobChart.client)(Statechart.id("live"))
      yield* job.start()
      const sandbox = yield* job.child(pool.sandboxChart)
      const done = yield* waitFor(engine, pool.jobChart.name, (f) => !f.activities.length)
      const refused = yield* waitFor(
        engine,
        pool.sandboxChart.name,
        (f) => !f.activities.length,
        sandbox.id,
      )
      expect(Option.getOrThrow(done.at(pool.Job)).result).toBe("ready")
      expect(Option.getOrThrow(refused.at(pool.Sandbox)).result).toBe("Unauthorized")
    }),
  )
})

it("never calls a blocked live handler and withdraws its ungranted waiter", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      let calls = 0
      const handler = () =>
        Effect.sync(() => {
          calls++
        })
      const hooks = fast.RenderPool.toLayer({
        acquire: () => Effect.succeed("gpu"),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
      })
      yield* fast.chart
        .register({ activities: { Hold: () => Effect.never, FailFast: handler, Wait: handler } })
        .pipe(Effect.provide(hooks))
      const c = (yield* fast.chart.client)(Statechart.id("live"))
      yield* c.start(1)
      yield* c.send.Pause()
      yield* c.send.Try()
      yield* waitFor(engine, fast.chart.name, (f) => Option.getOrThrow(f.at(fast.Studio)).reason === "Busy")
      yield* c.send.Queue()
      expect((yield* c.snapshot).activities.map((m) => m.status)).toEqual(["Running", "Waiting"])
      yield* c.send.Cancel()
      expect((yield* c.snapshot).activities.map((m) => m.status)).toEqual(["Running"])
      expect(calls).toBe(0)
    }),
  )
})

it("commits consumption alongside a live receipt and withholds Done until settlement", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const wallet = redeem.wallet()
      const entered = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const receipts = redeem.Receipt.toLayer({
        prepare: () => Effect.succeed("receipt-1"),
        abandon: () => Effect.void,
        settle: () => Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(resume)),
      })
      yield* redeem.chart
        .register({
          activities: { Redeem: ({ input }) => Effect.succeed({ ...input.voucher, receipt: "proof" }) },
        })
        .pipe(Effect.provide(Layer.merge(receipts, redeem.Voucher.toLayer(wallet.hooks))))
      const c = (yield* redeem.chart.client)(Statechart.id("live"))
      yield* c.start()
      yield* Deferred.await(entered)
      const blocked = yield* c.snapshot
      expect(blocked.activities[0]?.status).toBe("Publishing")
      expect(Option.getOrThrow(blocked.at(redeem.Redeeming)).credit).toBeUndefined()
      expect(wallet.credits.size).toBe(0)
      yield* Deferred.succeed(resume, undefined)
      const done = yield* waitFor(engine, redeem.chart.name, (f) => !f.activities.length)
      expect(Option.getOrThrow(done.at(redeem.Redeeming)).credit).toBe(25)
      expect(wallet.calls).toEqual(["release", "Succeeded", expect.stringContaining("Settlement/v1")])
    }),
  )
})

it("opens only the allowed document through two live delegations", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const acquired: string[] = []
      const storage = limited.DocumentStore.toLayer({
        acquire: ({ key }) =>
          Effect.sync(() => {
            acquired.push(key)
            return "handbook"
          }),
        release: () => Effect.void,
        releaseGrant: () => Effect.void,
      })
      yield* limited.reader.register({
        activities: { Read: ({ input }) => Effect.succeed(input.document) },
      })
      yield* limited.middle.register()
      yield* limited.chart.register().pipe(Effect.provide(storage))
      const client = yield* limited.chart.client
      for (const [id, path] of [
        ["public", limited.handbook.path],
        ["private", "acme/payroll.md"],
      ] as const) {
        const owner = client(Statechart.id(id))
        yield* owner.start({ ...limited.handbook, path })
        const middle = yield* owner.child(limited.middle)
        const reader = yield* middle.child(limited.reader)
        const done = yield* waitFor(engine, limited.reader.name, (f) => !f.activities.length, reader.id)
        expect(Option.getOrThrow(done.at(limited.Reader)).result).toBe(
          id === "public" ? "handbook" : "Unauthorized",
        )
      }
      expect(acquired).toEqual([limited.handbook.path])
    }),
  )
})

it("cancels a live acknowledged alarm and expires only the replacement after interruption", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const events: string[] = []
      const storage = codes.AccessCode.toLayer({
        prepare: () => Effect.succeed("code-1"),
        abandon: () => Effect.void,
        settle: ({ _tag }) =>
          Effect.sync(() => {
            events.push(_tag)
          }),
      })
      yield* codes.chart
        .register({
          activities: { Issue: () => Effect.succeed({ code: "private" }) },
          timers: { Retention: () => 100 },
        })
        .pipe(Effect.provide(storage))
      const client = (yield* codes.chart.client)(Statechart.id("live"))
      yield* client.start()
      const first = yield* waitFor(engine, codes.chart.name, (f) => f.configuration.includes("Open.Ready"))
      yield* TestClock.adjust(40)
      yield* client.send.CodeAdmitted({ key: "code-1", evidence: { gate: "A" } })
      yield* client.send.Again()
      yield* waitFor(
        engine,
        codes.chart.name,
        (f) => f.seq > first.seq + 1 && f.configuration.includes("Open.Ready"),
      )
      yield* client.interrupt
      yield* TestClock.adjust(60)
      expect(events).toEqual(["Publish", "Acknowledge", "Publish"])
      yield* TestClock.adjust(40)
      expect(events).toEqual(["Publish", "Acknowledge", "Publish", "Expire"])
    }).pipe(
      Effect.provide(StatechartEngine.layerMemory.pipe(Layer.provideMerge(TestClock.layer()))),
      Effect.timeout("5 seconds"),
    ),
  )
})

for (const { example, beat } of programs) {
  it("boots " + example.id + " in the Playground sandbox with its intended root", () => {
    const { outputText } = ts.transpileModule(example.sourceCode, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    })
    const state = createSandboxSession()({ type: "load", javascript: outputText })
    expect(state.error).toBeUndefined()
    expect(state.chartName).toBe(beat.chart!.name)
    expect(state.status).toBe("Running")
    expect(structuredClone(state)).toEqual(state)
  })
}

it("varies width, permits and authority independently at both depth limits", () => {
  expect(inspect("tree01", "width")).toMatchObject({ Workers: "3", Waiting: "0", Denied: "1" })
  expect(inspect("tree01", "width scope")).toMatchObject({ Workers: "3", Waiting: "1", Denied: "0" })
  expect(inspect("tree01", "width scope capacity")).toMatchObject({
    Workers: "3",
    Waiting: "0",
    Denied: "0",
  })
  expect(inspect("tree01", "width depth")).toMatchObject({ Workers: "7", Waiting: "1", Denied: "2" })
  expect(inspect("tree01", "width depth capacity scope")).toMatchObject({
    Workers: "7",
    Waiting: "2",
    Denied: "0",
  })
})
it("checks the early handle and prevents mismatched or repeated closure", () => {
  expect(inspect("contract01", "close")).toMatchObject({
    "Before closure": "as, batch, each, events, depth",
    "After closure": "client, register, at, paths",
  })
  expect(inspect("contract02", "name").Closure).toBe("ContractRootNameMustMatch")
  expect(inspect("contract02", "output").Closure).toBe("ContractOutputMustMatchClosure")
  expect(inspect("contract02", "twice").Closure).toBe("ContractMayCloseOnce")
  const r = inspect("contract04", paths.contract04)
  expect(r["Returned to root"]).toEqual(r["Leaf ancestry"])
  expect(JSON.parse(r["Returned to root"]!)).toHaveLength(4)
})
it("runs the fixed point in memory and delivers the leaf lineage through all three parents", async () => {
  await inMemory(
    Effect.gen(function* () {
      yield* lineage.chart.register()
      const root = (yield* lineage.chart.client)(Statechart.id("live"))
      yield* root.start()
      yield* root.send.Begin()
      const frame = yield* root.awaitTerminal
      expect(frame._tag).toBe("Done")
      const ancestry = yield* Schema.decodeUnknownEffect(lineage.Ancestry)(frame.value)
      expect(ancestry.map((a) => a.chartName)).toEqual(Array(4).fill("WorkNode"))
      expect(new Set(ancestry.map((a) => a.instanceId)).size).toBe(4)
      expect(ancestry[0]!.instanceId).toBe("live")
    }),
  )
})
it("counts a wrapper in ancestry while strict and optional group queries disagree outside", async () => {
  expect(inspect("depth01")).toMatchObject({
    "Optional depth": "None",
    "Strict depth": "ContractDepthRequiresRecursiveGroup",
  })
  await inMemory(
    Effect.gen(function* () {
      yield* wrapper.worker.register()
      yield* wrapper.chart.register()
      const root = (yield* wrapper.chart.client)(Statechart.id("live"))
      yield* root.start()
      const outside = Query.snapshotArgs(wrapper.chart, yield* root.snapshot)
      expect(Query.evaluateSnapshot(wrapper.optional, outside)).toEqual(Option.none())
      expect(() => Query.evaluateSnapshot(wrapper.Self.depth, outside)).toThrow(
        "ContractDepthRequiresRecursiveGroup",
      )
      const worker = yield* root.child(wrapper.worker)
      const inside = Query.snapshotArgs(wrapper.worker, yield* worker.snapshot)
      expect(Query.evaluateSnapshot(wrapper.optional, inside)).toEqual(Option.some(0))
      expect(Query.evaluateSnapshot(Query.ancestryDepth, inside)).toBe(1)
    }),
  )
})
it("allocates a refused batch row but never creates a fourth descendant or its client", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* fence.chart.register()
      const root = (yield* fence.chart.client)(Statechart.id("live"))
      yield* root.start()
      const first = yield* root.child(fence.Children, "depth-1")
      const second = yield* first.child(fence.Children, "depth-2")
      const parent = yield* second.child(fence.Children, "depth-3")
      const frame = yield* parent.snapshot
      const refused = frame.children[0]!
      const reason = { _tag: "RecursiveDepthExceeded", chart: "WorkNode", maximumDepth: 3, depth: 4 }
      expect(frame.facets.depth).toBe(3)
      expect(refused).toMatchObject({
        key: "depth-4",
        ref: expect.any(String),
        revision: 1,
        microstep: expect.any(Number),
        ordinal: expect.any(Number),
        attempt: 1,
        status: "Settled",
        refusal: reason,
        exit: Exit.die(reason),
      })
      expect(Option.getOrThrow(frame.at(fence.WorkNode))).toMatchObject({ fault: reason })
      expect(Option.getOrThrow(frame.at(fence.WorkNode)).aggregate).toBeUndefined()
      expect(yield* parent.childOption(fence.Children, "depth-4")).toEqual(Option.none())
      expect((yield* parent.children(fence.Children)).size).toBe(0)
      expect((yield* Effect.flip(engine.snapshot(fence.chart.name, Identity.child(refused))))._tag).toBe(
        "InstanceNotStarted",
      )
    }),
  )
})
it("decodes cold wire images with no new birth and resumes child mail at the retained prefix", () => {
  const saved = retain(jobs.chart)
  const a = resume(jobs.chart, saved)
  const b = resume(jobs.chart, structuredClone(saved))
  expect(a.parent).not.toBe(b.parent)
  expect(a.child).not.toBe(b.child)
  expect(a.parent.children).toEqual(b.parent.children)
  expect(b.child.instanceId).toBe(Identity.child(b.parent.children[0]!))
  expect([b.parent.seq, b.child.seq]).toEqual([2, 1])
  expect(
    Kernel.step(b.parent.program, b.parent, {
      ...b.parent.children[0]!,
      _tag: "ChildEmit",
      address: "Ready",
      n: 1,
      event: jobs.Ready.make({}),
    }),
  ).toMatchObject({ committed: false, outcome: "Duplicate", plan: [] })
  expect(
    start("restart03")
      .dispatch("retry")
      .trace.map((t) => t.trigger),
  ).toEqual(["ChildRetry", "Retry", "ChildEmit"])
  const original = inspect("restart03")
  const recovered = inspect("restart03", "recover")
  expect(recovered).toMatchObject({
    Reference: original.Reference,
    Generation: original.Generation,
    Attempt: "1",
    "Child ID": original["Child ID"],
    childThrough: "1",
    "Old delivery": "Duplicate",
  })
  const retried = inspect("restart03", "retry")
  expect(retried).toMatchObject({
    Reference: original.Reference,
    Generation: original.Generation,
    Attempt: "2",
    childThrough: "0",
    "Old delivery": "Stale",
  })
  expect(retried["Child ID"]).not.toBe(original["Child ID"])
  const replaced = inspect("restart03", "replace")
  expect(replaced).toMatchObject({ Attempt: "1", childThrough: "0", "Old delivery": "Stale" })
  for (const key of ["Generation", "Reference", "Child ID"]) expect(replaced[key]).not.toBe(original[key])
})
it("retries a failing child in memory and then replaces its entire generation", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* jobs.chart.register(jobs.policy)
      const root = (yield* jobs.chart.client)(Statechart.id("live"))
      yield* root.start()
      const first = (yield* waitFor(engine, jobs.chart.name, (f) => f.children[0]?.childThrough === 1))
        .children[0]!
      const child = yield* root.child(jobs.Jobs, "alpha")
      yield* child.send.Fail()
      const second = (yield* waitFor(
        engine,
        jobs.chart.name,
        (f) => f.children[0]?.attempt === 2 && f.children[0].childThrough === 1,
      )).children[0]!
      expect(second).toMatchObject({
        revision: first.revision,
        microstep: first.microstep,
        ordinal: first.ordinal,
        ref: first.ref,
        attempt: 2,
        input: first.input,
      })
      const retry = yield* root.child(jobs.Jobs, "alpha")
      expect(retry.id).toBe(Identity.child(second))
      expect(retry.id).not.toBe(child.id)
      yield* root.send.Remove()
      expect((yield* root.snapshot).children).toHaveLength(0)
      yield* root.send.Add()
      const replacement = (yield* root.snapshot).children[0]!
      expect(replacement.revision).toBeGreaterThan(second.revision)
      expect(replacement.ref).not.toBe(second.ref)
      expect(replacement.attempt).toBe(1)
      expect([retry.id, child.id]).not.toContain((yield* root.child(jobs.Jobs, "alpha")).id)
      Snapshot.validate(compile(jobs.chart), yield* root.snapshot)
    }),
  )
})
it("requires every group member and counts only consecutive edges across both registrations", async () => {
  for (const [id, tag] of Object.entries({
    empty: "RecursiveGroupNeedsMembers",
    omit: "ContractGroupMustCloseEveryMember",
    swap: "ContractGroupMustCloseOwnMember",
    negative: "RecursiveDepthMustBeNatural",
  }))
    expect(inspect("mutual01", id)["Group check"]).toBe(tag)
  expect(inspect("mutual02", "direct")).toMatchObject({ "Group depth": "1", "Ancestry depth": "1" })
  expect(inspect("mutual02", "wrap")).toMatchObject({ "Group depth": "0", "Ancestry depth": "2" })
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* mutual.group.Planner.register()
      yield* mutual.group.Executor.register()
      const root = (yield* mutual.chart.client)(Statechart.id("live"))
      yield* root.start()
      const planner = yield* root.snapshot
      const executor = yield* engine.snapshot("Executor", Identity.child(planner.children[0]!))
      const next = yield* engine.snapshot("Planner", Identity.child(executor.children[0]!))
      expect(next.ancestry.map((a) => a.chartName)).toEqual(["Planner", "Executor", "Planner"])
      expect([planner, executor, next].map((f) => f.facets.depth)).toEqual([0, 1, 2])
      expect(next.children).toHaveLength(0)
    }),
  )
})

it("checks exact resource closure and every forwarding edge before admitting either leaf", () => {
  expect(inspect("propagate01", "free").Closure).toBe("ContractResourcesMustMatchClosure")
  expect(inspect("propagate01", "slot").Closure).toBe("ContractSlotsMustMatchClosure")
  expect(inspect("propagate02", "drop")["Leaf boot"]).toBe("ResourceRequirementsNotClosed")
  expect(inspect("propagate02", "drop bind")).toMatchObject({
    "Leaf boot": "Accepted",
    Scope: '"" → "public" → "public/"',
  })
  expect(inspect("propagate03").Leaves).toBe("Running · Waiting")
  expect(inspect("propagate03", "prepare abandon")).toMatchObject({
    "Provider calls": "prepare public/a → abandon report",
    Published: "None",
  })
  expect(inspect("propagate03", "prepare publish")).toMatchObject({
    Leaves: "Published · Running",
    Published: "report/public/a",
  })
  expect(inspect("propagate03", paths.propagate03)["Provider calls"]).toBe(
    "prepare public/a → settle report/public/a → prepare public/b → settle report/public/b",
  )
})
it("shares one live permit across two recursive leaves and confirms both delegated publications", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const gate = yield* Deferred.make<void>()
      const opened = yield* Deferred.make<void>()
      const keys: string[] = []
      const calls: string[] = []
      const providers = Layer.merge(
        shared.Report.toLayer(shared.store(calls)),
        shared.Pool.toLayer({
          acquire: ({ key }) =>
            Effect.sync(() => {
              keys.push(key)
              return key
            }),
          release: () => Effect.void,
          releaseGrant: () => Effect.void,
        }),
      )
      yield* shared.worker.register({
        activities: {
          UsePool: ({ input }) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(opened, undefined)
              yield* Deferred.await(gate)
              return { report: input.lease }
            }),
        },
      })
      yield* shared.chart.register().pipe(Effect.provide(providers))
      const root = (yield* shared.chart.client)(Statechart.id("live"))
      yield* root.start()
      yield* Deferred.await(opened)
      const top = yield* root.child(shared.worker)
      const relay = yield* top.child(shared.Descendants, "relay")
      const left = yield* relay.child(shared.Descendants, "left")
      const right = yield* relay.child(shared.Descendants, "right")
      const a = yield* left.snapshot
      const b = yield* right.snapshot
      expect([a.facets.depth, b.facets.depth]).toEqual([2, 2])
      expect([a.activities[0]!.status, b.activities[0]!.status].sort()).toEqual(["Running", "Waiting"])
      expect(keys).toHaveLength(1)
      const pool = a.activities[0]!.claims![0]!.provider
      expect(b.activities[0]!.claims![0]!.provider).toBe(pool)
      expect((yield* root.snapshot).facets.providers[pool]?.resource).toBe(shared.Pool.source)
      for (const frame of [a, b])
        expect(Object.values(frame.facets.delegations).find((d) => d.provider === pool)?.scope).toBe(
          "public/",
        )
      yield* Deferred.succeed(gate, undefined)
      for (const [id, key] of [
        [left.id, "public/a"],
        [right.id, "public/b"],
      ] as const) {
        const done = yield* waitFor(engine, shared.worker.name, (f) => !f.activities.length, id)
        expect(done.states.at(-1)).toMatchObject({ result: "report/" + key })
      }
      expect(keys.sort()).toEqual(["public/a", "public/b"])
      expect(calls.sort()).toEqual([
        "prepare public/a",
        "prepare public/b",
        "settle report/public/a",
        "settle report/public/b",
      ])
    }),
  )
})
it("contrasts one shared macrostep with two mailboxes in memory", async () => {
  expect(inspect("playback02", "toggle")).toMatchObject({
    "One instance": "Player.Playing · #2",
    "Two instances": "RemoteApp #2 → Track.Paused #1",
  })
  expect(inspect("playback02", "toggle deliver")["Two instances"]).toContain("Track.Playing #2")
  expect(inspect("playback03", "shadow")["Host rule"]).toBe("HostArmMustNotShadowDefinitionArm")
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* player.chart.register()
      yield* player.remote.register()
      yield* player.transport.register()
      const c = (yield* player.chart.client)(Statechart.id("live"))
      const remote = (yield* player.remote.client)(Statechart.id("live"))
      yield* c.start()
      yield* remote.start()
      yield* c.send.Toggle()
      const single = yield* c.snapshot
      expect(single.children).toHaveLength(0)
      expect(single.configuration).toEqual(["", "Player", "Player.Playing"])
      expect(single.seq).toBe(2)
      const child = yield* remote.child(player.transport)
      expect(child.id).not.toBe(remote.id)
      yield* remote.send.Toggle()
      const separate = yield* waitFor(engine, player.transport.name, (f) => f.seq === 2, child.id)
      expect(separate.configuration).toContain("Track.Playing")
      expect((yield* remote.snapshot).configuration).toEqual([""])
    }),
  )
})
it("targets each placed timer and fences inactive and superseded injections", () => {
  expect(inspect("indicator03", "bare")["Last delivery"]).toBe("AmbiguousInjection")
  for (const id of ["fireLeft", "fireRight"]) {
    const sim = start("indicator03")
    expect(sim.dispatch(id).activePaths).toEqual([
      "",
      "Left",
      id === "fireLeft" ? "Left.Lit" : "Left.Waiting",
      "Right",
      id === "fireRight" ? "Right.Lit" : "Right.Waiting",
    ])
    expect(inspect("indicator03", id + " " + id)["Last delivery"]).toBe("Stale · NotArmed")
  }
  const stale = inspect("indicator03", "fireLeft left old")
  expect(stale["Last delivery"]).toBe("Stale · Superseded")
  expect(stale["Original ref"]).not.toBe(stale["Left ref"])
  expect(inspect("indicator03", "tick").Armed).toBe("0")
})
it("routes local and shared pings with two distinct live Pulse occurrences", async () => {
  await inMemory(
    Effect.gen(function* () {
      yield* dashboard.chart.register({ timers: { Pulse: () => 5000 } })
      const c = (yield* dashboard.chart.client)(Statechart.id("live"))
      yield* c.start()
      yield* c.send.Left.Ping()
      yield* c.send.Global.Ping()
      const frame = yield* c.snapshot
      expect(Option.getOrThrow(frame.at(dashboard.Left)).count).toBe(2)
      expect(Option.getOrThrow(frame.at(dashboard.Right)).count).toBe(1)
      expect(new Set(frame.timers.map((m) => m.ref)).size).toBe(2)
      expect(frame.timers.map((m) => m.mount)).toEqual(
        [dashboard.Left.Waiting.timers.Pulse, dashboard.Right.Waiting.timers.Pulse].map((timer) =>
          frame.program.locate(timer),
        ),
      )
    }),
  )
})
it("decodes modes before assembly, preserving only the escalated variant’s extra state", () => {
  const switched = start("factory02").dispatch("escalated")
  const variant = destinationOf(switched.trace.at(-1))!
  expect([...variant.paths.values()]).toContain("OrderApproval.Escalated")
  const Standard = factory.approval("standard")
  const Escalated = factory.approval("escalated")
  class First extends Standard.as<First>()("First") {}
  class Second extends Escalated.as<Second>()("Second") {}
  expectTypeOf<"Escalated" extends keyof typeof First ? true : false>().toEqualTypeOf<false>()
  expectTypeOf<"Escalated" extends keyof typeof Second ? true : false>().toEqualTypeOf<true>()
  expect("Escalated" in First).toBe(false)
  expect(Second.Escalated).toBeDefined()
  expect(() => factory.assemble("urgent")).toThrow(Schema.SchemaError)
  expect(inspect("factory02", "escalated approve").State).toBe("Escalated")
  expect(inspect("factory02", "escalated approve confirm").State).toBe("Approved")
  expect(inspect("factory03", "Ada").Topology).toEqual(inspect("factory03", "Grace").Topology)
})
it("assigns runtime reviewers without changing the live release representation", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* reviewers.chart.register()
      yield* engine.start(reviewers.chart.name, "live")
      const snapshot = () => engine.snapshot(reviewers.chart.name, "live")
      const before = Migration.canonical((yield* snapshot()).program.manifest)
      for (const reviewer of ["Ada", "Grace"]) {
        yield* engine.send(reviewers.chart.name, "live", reviewers.Assign.make({ reviewer }))
        const current = yield* snapshot()
        expect(current.states[1]).toMatchObject({ reviewer })
        expect(Migration.canonical(current.program.manifest)).toBe(before)
      }
    }),
  )
})
it("compares canonical manifests and declared message compatibility independently", () => {
  const fresh = versions.assemble("standard")
  expect(fresh.root).not.toBe(versions.chart.root)
  expect(Migration.canonical(compile(fresh).manifest)).toBe(versions.representation)
  expect(Migration.canonical(versions.next)).not.toBe(versions.representation)
  expect(versions.next.states.map((s) => s.path)).toContain("OrderApproval.Escalated")
  expect(versions.next.lineage).toMatchObject({ release: "2", build: "review" })
  expect(Migration.readsMessages(versions.next, { release: "1", build: "standard" })).toBe(false)
})
it("accepts qualified repeats and separate definitions and repairs each real conflict", () => {
  for (const kind of ["reuse", "fresh"] as const) {
    const chart = collision.pair(kind)
    expect(issues(chart)).toEqual([])
    expect([...chart.paths.values()]).toEqual(expect.arrayContaining(["Left.Pending", "Right.Pending"]))
  }
  for (const [id, tag] of Object.entries({
    sibling: "SiblingTagsMustBeDistinct",
    mount: "StateMountsAtMostOnce",
    event: "EventAddressConflict",
    activity: "ConflictingDefinition",
    shadow: "HostArmMustNotShadowDefinitionArm",
  })) {
    expect(inspect("identity04", id + " repair")).toMatchObject({ Probe: tag, Repair: "Accepted" })
  }
})

it("continues an encoded parent and child after the original memory engine scope closes", async () => {
  const saved = await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* jobs.chart.register(jobs.policy)
      const client = (yield* jobs.chart.client)(Statechart.id("live"))
      yield* client.start()
      const parent = yield* waitFor(engine, jobs.chart.name, (f) => f.children[0]?.childThrough === 1)
      const child = yield* (yield* client.child(jobs.Jobs, "alpha")).snapshot
      return {
        parent: { id: parent.instanceId, wire: yield* Protocol.encodeWireSnapshot(parent) },
        child: { id: child.instanceId, wire: yield* Protocol.encodeWireSnapshot(child) },
      }
    }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds")),
  )
  const { parent, child } = resume(reloaded.chart, structuredClone(saved))
  expect(child.seq).toBe(1)
  expect(child.instanceId).toBe(Identity.child(parent.children[0]!))
  const continued = Kernel.step(child.program, child, { _tag: "Event", event: reloaded.Fail.make({}) })
  expect(continued.snapshot._tag).toBe("Error")
  expect(continued.snapshot.seq).toBe(2)
  expect(continued.plan.filter((p) => p._tag === "Start" || p._tag === "Emit")).toEqual([])
})
