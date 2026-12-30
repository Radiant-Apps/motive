import { createHash } from "node:crypto"
import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { issues, Migration, Selection, Statechart, StatechartEngine, type Frame } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"
import ts from "typescript-ts6"
import { expect, expectTypeOf, it, onTestFinished, vi } from "vitest"
import { previewRange } from "../src/lessons/authoring.js"
import { createSandboxSession } from "../src/playground/sandboxWorker.js"
import { resourceOverview } from "../src/lessons/wave2d/resourceOverview.js"
import { recursiveOverview } from "../src/lessons/wave2d/recursiveOverview.js"
import { mutuallyRecursiveGroups } from "../src/lessons/wave2d/mutuallyRecursiveGroups.js"
import { parameterizedComponentFactories } from "../src/lessons/wave2d/parameterizedComponentFactories.js"
import { recursiveResourcePropagation } from "../src/lessons/wave2d/recursiveResourcePropagation.js"
import { durableKeys } from "../src/lessons/wave2d/durableKeys.js"
import { input01, input02 } from "../src/lessons/wave2d/inputSources.js"
import { overview01 } from "../src/lessons/wave2d/overviewSource.js"
import { wave2dLessons as rest } from "../src/lessons/wave2d/index.js"
import { settlement } from "../src/lessons/wave2d/settlement.js"
import { sources as otherSources } from "../src/lessons/wave2d/sources.js"
import { resources } from "../src/lessons/resources.js"
import * as draft from "../src/lessons/wave2d/charts/private03.js"
import * as evidence from "../src/lessons/wave2d/charts/output03.js"
import { TestClock } from "effect/testing"
import * as limited from "../src/lessons/wave2d/charts/scope03.js"
import * as codes from "../src/lessons/wave2d/charts/expiry03.js"
import { CheckoutChart, Receipt } from "../src/demos/settlement/checkout.js"
import { Voucher } from "../src/demos/settlement/voucher.js"
import { wallet as makeWallet } from "../src/demos/settlement/wallet.js"
import { serialize } from "../src/lessons/wave2d/inputs.js"
import { curriculum } from "../src/lessons/curriculum.js"
import { Protocol } from "@radiantops/motive-browser/internal"
import { compile, Identity, Kernel, Snapshot } from "@radiantops/motive/driver"
import { compare, probe, replay, tamper } from "../src/demos/childLifecycle/engine.js"
import { childLifecycleAndRestart } from "../src/lessons/wave2d/childLifecycleAndRestart.js"
import * as reloaded from "../src/lessons/wave2d/charts/restart02.js"
import * as jobs from "../src/lessons/wave2d/charts/restart03.js"
import { resume, retain } from "../src/lessons/wave2d/restart.js"
import * as player from "../src/lessons/wave2d/charts/playback02.js"
import * as dashboard from "../src/lessons/wave2d/charts/indicator03.js"
import { Comparison, OrderRun, manifestDigest } from "../src/demos/approval/orders.js"
import * as factory from "../src/demos/approval/approval-factory.js"
import * as reviewers from "../src/demos/approval/approval-runtime-data.js"

import { resourceSyllabus as syllabus, wave2dPaths as paths } from "./exercisePaths.js"

const sources = { overview01, input01, input02, ...otherSources }
const wave2dLessons = [resourceOverview, ...rest.slice(0, 2), resources, ...rest.slice(2)]
const standalone = [settlement, childLifecycleAndRestart].flatMap(({ examples }, i) =>
  examples.map((example, index) => ({ example, key: (i ? "restart0" : "voucher0") + (index + 1) })),
)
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
  expect(files).toEqual(
    [
      "overview01.ts",
      "input01.ts",
      "input02.ts",
      "provider01.ts",
      "provider02.ts",
      "provider03.ts",
      ...[...programs, ...standalone].map((p) => p.key + ".ts"),
      "identity01.ts",
      "identity02.ts",
      "identity03.ts",
      "identity04.ts",
    ].sort(),
  )
  const header = "// Generated from charts by wave2d.test.ts --update.\n"
  const overview =
    header +
    "export const overview01 = " +
    literal(readFileSync(join(folder, "overview01.ts"), "utf8").trimEnd()) +
    "\n"
  await expect(overview).toMatchFileSnapshot("../src/lessons/wave2d/overviewSource.ts")
  const inputs =
    header +
    ["input01", "input02"]
      .map(
        (key) =>
          "export const " + key + " = " + literal(readFileSync(join(folder, key + ".ts"), "utf8")) + "\n",
      )
      .join("")
  await expect(inputs).toMatchFileSnapshot("../src/lessons/wave2d/inputSources.ts")
  expect(durableKeys.examples.map((e) => e.sourceCode)).toEqual([input01, input02])
  const generated =
    "// Generated from charts by wave2d.test.ts --update.\nexport const sources = {\n" +
    files
      .filter((f) => f !== "overview01.ts" && !f.startsWith("input"))
      .map((f) => "  " + f.slice(0, -3) + ": " + literal(readFileSync(join(folder, f), "utf8")) + ",\n")
      .join("") +
    "}\n"
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2d/sources.ts")
  expect(Object.keys(sources).sort()).toEqual(files.map((f) => f.slice(0, -3)))
  for (const { key, example } of standalone) {
    expect(example.sourceCode).toBe(readFileSync(join(folder, key + ".ts"), "utf8"))
    expect(issues(example.chart!)).toEqual([])
  }
  for (const { key, example, beat } of programs) {
    expect(example.sourceCode).toBe(readFileSync(join(folder, key + ".ts"), "utf8"))
    expect(beat.sourceCode).toBe(example.sourceCode)
  }
})
it("displays both live approval modules verbatim, expanded and free of chart-style violations", async () => {
  const { lesson } = parameterizedComponentFactories
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const snippets = blocks.filter((b) => b._tag === "Code")
  const examples = [
    ["factorySource", "approval-factory.ts"],
    ["runtimeSource", "approval-runtime-data.ts"],
  ] as const
  expect(snippets.map((b) => b.filename)).toEqual(examples.map(([, file]) => file))
  let generated = "// Generated from demos/approval by wave2d.test.ts --update.\n"
  for (const [variable, filename] of examples) {
    const code = readFileSync(join(root, "../../demos/approval", filename), "utf8").trimEnd()
    generated += "export const " + variable + " = " + literal(code) + "\n"
    expect(analyzeChartStyleSource(filename, code)).toEqual([])
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2d/approvalSources.ts")
  for (const snippet of snippets) {
    expect(snippet.expand).toBe(true)
    expect(snippet.code).toBe(
      readFileSync(join(root, "../../demos/approval", snippet.filename!), "utf8").trimEnd(),
    )
  }
})

it("keeps every browser file and every copied program within the current authoring rules", () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => ({ filename: f.name, sourceCode: readFileSync(join(f.parentPath, f.name), "utf8") }))
  for (const { filename, sourceCode } of [
    ...files,
    ...[...programs, ...standalone].map((p) => p.example),
  ]) {
    expect(sourceCode).not.toMatch(
      /node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema|StatechartProxy|Instance\.Ancestry|ComponentNamesMustBeChartUnique|StatechartError\.RecursiveDepthExceeded|CapacityCount|chart\.definition\.resourceRequirements/u,
    )
    expect(analyzeChartStyleSource(filename, sourceCode)).toEqual([])
  }
})
it("publishes the canonical lessons and browser programs in reading order", () => {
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
    "draft-01",
    "draft-02",
    "draft-03",
    "durable-publication-with-resource-output-01",
    "durable-publication-with-resource-output-02",
    "durable-publication-with-resource-output-03",
    "providers-and-requirement-closure-01",
    "providers-and-requirement-closure-02",
    "providers-and-requirement-closure-03",
    "delegating-resource-authority-with-attenuation-01",
    "delegating-resource-authority-with-attenuation-02",
    "delegating-resource-authority-with-attenuation-03",
    "resource-settlement-and-retention-01",
    "resource-settlement-and-retention-02",
    "resource-settlement-and-retention-03",
    "expiration-and-acknowledgement-01",
    "expiration-and-acknowledgement-02",
    "expiration-and-acknowledgement-03",
    "expiration-and-acknowledgement-04",
    "child-lifecycle-and-restart-01",
    "child-lifecycle-and-restart-02",
    "child-lifecycle-and-restart-03",
    "component-definitions-and-placements-01",
    "component-definitions-and-placements-02",
    "component-definitions-and-placements-03",
    "repeated-placements-and-occurrence-identity-01",
    "repeated-placements-and-occurrence-identity-02",
    "repeated-placements-and-occurrence-identity-03",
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
    const files = new Map(
      wave2dLessons.flatMap(({ examples }) => examples.map((e) => [e.id + ".ts", e.sourceCode] as const)),
    )
    for (const { lesson } of [
      ...wave2dLessons,
      recursiveOverview,
      mutuallyRecursiveGroups,
      recursiveResourcePropagation,
      parameterizedComponentFactories,
    ])
      for (const { blocks } of lesson.proseSections)
        for (const block of blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          // docs-compile verifies the unnamed excerpts against their complete modules.
          if (!block.filename && lesson === durableKeys.lesson) continue
          expect(block.filename).toMatch(/^(?!w2[a-f]-)[\w.-]+\.ts$/u)
          expect(files.has(block.filename!)).toBe(false)
          files.set(block.filename!, block.code)
        }
    expect([...files.keys()]).toEqual(expect.arrayContaining(["audit-boundary.ts", "dependency-audit.ts"]))
    expect(files.size).toBeGreaterThanOrEqual(58)
    for (const [name, text] of files) writeFileSync(join(dir, name), text)
    // Execute the same files once to catch ordering errors that types cannot detect.
    if (compiler === "typescript") {
      for (const name of [
        "provider-service.ts",
        "prompt-worker.ts",
        "provider-relay.ts",
        "pool-access.ts",
      ]) {
        execFileSync(process.execPath, [name], { cwd: dir, timeout: 10000 })
      }
    }
    // Also check the calls linking the independent examples in the article.
    writeFileSync(
      join(dir, "use-gates.ts"),
      `import { rollout } from "./rollout.js"
import { activities } from "./bind-signoff.js"
import { assembleDeployment, standardManifest } from "./release-gate-factory.js"
import { compareRebuild } from "./deterministic-rebuild.js"
import { stampReleases } from "./release-lineage.js"
import { compile } from "@radiantops/motive/driver"

rollout.toLayer({ activities })
compareRebuild(assembleDeployment)
stampReleases(standardManifest, compile(assembleDeployment("escalated")).manifest)
`,
    )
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
  const pages = wave2dLessons
  const url = "/docs/" + target + "#settlement-order"
  const linked = pages.filter(
    ({ lesson }) =>
      lesson.applications?.some(({ href }) => href === url) ||
      lesson.proseSections.some(({ blocks }) =>
        blocks.some((b) => b._tag === "Paragraph" && b.text.includes("](" + url + ")")),
      ),
  )
  expect(linked.map(({ lesson }) => lesson.id)).toEqual([
    "resource-boundaries/overview",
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

it("commits consumption alongside a live receipt and withholds Done until settlement", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const wallet = makeWallet()
      const entered = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const receipts = Receipt.toLayer({
        prepare: () => Effect.succeed("receipt-1"),
        abandon: () => Effect.void,
        settle: () => Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(resume)),
      })
      yield* CheckoutChart.register({
        activities: { Redeem: ({ input }) => Effect.succeed({ ...input.voucher, receipt: "proof" }) },
      }).pipe(Effect.provide(Layer.merge(receipts, Voucher.toLayer(wallet.hooks))))
      const c = (yield* CheckoutChart.client)(Statechart.id("live"))
      yield* c.start()
      yield* Deferred.await(entered)
      const blocked = yield* c.snapshot
      expect(blocked.activities[0]?.status).toBe("Publishing")
      expect(blocked.configuration).toContain("Redeeming")
      expect(wallet.credits.size).toBe(0)
      yield* Deferred.succeed(resume, undefined)
      const done = yield* waitFor(engine, CheckoutChart.name, (f) => !f.activities.length)
      expect(done.value).toEqual({ credit: 25, receiptKey: "receipt-1" })
      expect(wallet.calls).toEqual({ releases: 1, grants: ["Succeeded"], callbacks: 1, mutations: 1 })
    }),
  )
})

it.each(["Failed", "Cancelled"] as const)(
  "closes the voucher locally before preparation ends with %s",
  (disposition) =>
    inMemory(
      Effect.gen(function* () {
        const wallet = makeWallet()
        const preparing = yield* Deferred.make<void>()
        const outcome = yield* Deferred.make<never, { readonly _tag: "ReceiptUnavailable" }>()
        const released = yield* Deferred.make<string>()
        const abandoned = yield* Deferred.make<void>()
        const local: string[] = []
        const vouchers = Voucher.toLayer({
          ...wallet.hooks,
          release: ({ exit }) =>
            Effect.sync(() => {
              local.push(exit._tag)
            }),
          releaseGrant: ({ disposition }) => Deferred.succeed(released, disposition).pipe(Effect.asVoid),
        })
        const receipts = Receipt.toLayer({
          prepare: () => Effect.andThen(Deferred.succeed(preparing, undefined), Deferred.await(outcome)),
          abandon: () => Deferred.succeed(abandoned, undefined).pipe(Effect.asVoid),
          settle: () => Effect.die("No receipt to publish"),
        })
        yield* CheckoutChart.register({
          activities: { Redeem: ({ input }) => Effect.succeed({ ...input.voucher, receipt: "proof" }) },
        }).pipe(Effect.provide(Layer.merge(receipts, vouchers)))
        const client = (yield* CheckoutChart.client)(Statechart.id("live"))
        yield* client.start()
        yield* Deferred.await(preparing)
        expect(local).toEqual(["Success"])
        expect((yield* client.snapshot).activities[0]?.status).toBe("Running")
        if (disposition === "Cancelled") yield* client.send.Cancel()
        else yield* Deferred.fail(outcome, { _tag: "ReceiptUnavailable" } as const)
        expect(yield* Deferred.await(released)).toBe(disposition)
        yield* Deferred.await(abandoned)
        const frame = yield* client.snapshot
        expect(frame.configuration).toContain(disposition)
        expect(wallet.credits.get("voucher-1")).toBe(25)
        expect(wallet.calls.callbacks).toBe(0)
      }),
    ),
)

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

for (const example of wave2dLessons.flatMap(({ examples }) => examples)) {
  it("boots " + example.id + " in the Playground sandbox with its intended root", () => {
    const { outputText } = ts.transpileModule(example.sourceCode, {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    })
    const state = createSandboxSession()({ type: "load", javascript: outputText })
    expect(state.error).toBeUndefined()
    expect(state.chartName).toBe(example.chart!.name)
    expect(state.status).toBe("Running")
    expect(structuredClone(state)).toEqual(state)
  })
}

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
  expect(Kernel.step(b.parent.program, b.parent, { ...saved.packet, n: 3 })).toMatchObject({
    outcome: "Gap",
    committed: false,
  })
})

it("shows the exact JobRunner module used by the ledger", () => {
  const block = childLifecycleAndRestart.lesson.proseSections
    .flatMap((s) => s.blocks)
    .find((b) => b._tag === "Code" && b.filename === "job-runner.ts")
  expect(block).toMatchObject({
    code: readFileSync(join(root, "../../demos/childLifecycle/job-runner.ts"), "utf8").trimEnd(),
  })
})
it.each(["recover", "retry", "replace"] as const)(
  "checks %s against cold frames and an independent Memory client",
  async (branch) => {
    const comparison = compare(branch)
    const { before, after, steps, captured } = comparison
    const first = before.parent.children[0]!
    const current = after.parent.children[0]!
    expect([before.parent.seq, before.child.seq, first.childThrough]).toEqual([2, 1, 1])
    expect(after.child.instanceId).toBe(Identity.child(current))
    expect(after.child.ancestry[0]?.instanceId).toBe(after.parent.instanceId)
    expect(after.parent.seq).toBe(branch === "recover" ? 2 : 4)
    expect(current.ref === first.ref).toBe(branch !== "replace")
    expect(current.input).toEqual({ file: branch === "replace" ? "b.csv" : "a.csv" })
    expect(current.attempt).toBe(branch === "retry" ? 2 : 1)
    expect(current.childThrough).toBe(branch === "recover" ? 1 : 0)
    expect(after.child.instanceId === before.child.instanceId).toBe(branch === "recover")
    expect(replay(comparison)).toMatchObject({
      outcome: branch === "recover" ? "Duplicate" : "Stale",
      committed: false,
      plan: [],
    })
    expect(steps.map((s) => s.label)).toEqual(
      branch === "retry" ? ["ChildRetry", "Retry"] : branch === "replace" ? ["Remove", "Add"] : [],
    )
    expect(Boolean(current.retryJournal)).toBe(branch === "retry")
    const result = await Effect.runPromise(probe(branch))
    expect(result).toMatchObject({
      original: before.child.instanceId,
      current: after.child.instanceId,
      status: branch === "replace" ? "Cancelled" : "Error",
      seq: 2,
      fresh: "Running",
      outcome: branch === "recover" ? "Handled" : "InstanceEnded",
    })
    expect(captured._tag).toBe(branch === "recover" ? "Running" : result.status)
    for (const [damage, law] of [
      ["seq", "InvalidSequence"],
      ["ordinal", "InvalidOccurrenceRef"],
      ["through", "InvalidMemberPhase"],
    ] as const) {
      const { fault, law: actual } = tamper(after.parent, damage)
      expect(fault).toMatchObject({
        _tag: "CheckpointIncompatible",
        artifact: "Snapshot",
        phase: "Read",
        seq: damage === "seq" ? 0 : after.parent.seq,
      })
      expect(actual).toContain(law)
    }
    Snapshot.validate(after.parent.program, after.parent)
  },
)
it("retains the backoff journal when the deadline issues a fresh child", () => {
  const { after, steps } = compare("retry")
  const waiting = steps[0]!.decision.snapshot.children[0]!
  expect(waiting).toMatchObject({ status: "Retrying", deadline: 3 })
  expect(after.parent.children[0]!.retryJournal).toEqual(waiting.retryJournal)
  expect(tamper(after.parent, "journal").law).toContain("MissingRetryJournal")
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
  const Standard = factory.approval("standard")
  const Escalated = factory.approval("escalated")
  class First extends Standard.as<First>()("First") {}
  class Second extends Escalated.as<Second>()("Second") {}
  expectTypeOf<"Escalated" extends keyof typeof First ? true : false>().toEqualTypeOf<false>()
  expectTypeOf<"Escalated" extends keyof typeof Second ? true : false>().toEqualTypeOf<true>()
  expect("Escalated" in First).toBe(false)
  expect(Second.Escalated).toBeDefined()
  expect(() => factory.assembleOrder("urgent")).toThrow(Schema.SchemaError)
})
it("rejects urgent before assembly and preserves both running branches", () => {
  const make = vi.spyOn(Statechart, "make")
  onTestFinished(() => {
    make.mockRestore()
  })
  const pair = new Comparison()
  expect(make).toHaveBeenCalledTimes(2)
  expect(pair.standard.sim.snapshot.program.manifest.accepts).toEqual(["Approve"])
  expect(pair.escalated.sim.snapshot.program.manifest.accepts).toEqual(["Approve", "Confirm"])
  pair.dispatch("standard-approve")
  pair.dispatch("escalated-approve")
  const a = pair.standard.sim.snapshot
  const b = pair.escalated.sim.snapshot
  expect(a).toMatchObject({ _tag: "Done", seq: 2, configuration: ["", "Fulfilled"] })
  expect(b).toMatchObject({
    _tag: "Running",
    seq: 2,
    configuration: ["", "OrderApproval", "OrderApproval.Escalated"],
  })
  pair.dispatch("urgent")
  expect(pair.error).toContain('Expected "standard" | "escalated"')
  expect(make).toHaveBeenCalledTimes(2)
  expect(pair.standard.sim.snapshot).toBe(a)
  expect(pair.escalated.sim.snapshot).toBe(b)
  pair.dispatch("escalated-confirm")
  expect(pair.error).toBeUndefined()
  expect(pair.escalated.sim.snapshot).toMatchObject({ _tag: "Done", seq: 3 })
  for (const run of [pair.standard, pair.escalated])
    expect(run.lastStep).toContain("OrderApproval.Approved → State.done(OrderApproval) → Fulfilled")
  const original = pair.standard.chart
  pair.dispatch("urgent")
  pair.dispatch("standard-reset")
  expect(pair.error).toBeUndefined()
  expect(pair.standard.chart).toBe(original)
  const rebuilt = factory.assembleOrder("standard")
  expect(rebuilt.root).not.toBe(original.root)
  expect(Migration.canonical(compile(rebuilt).manifest)).toBe(
    Migration.canonical(compile(original).manifest),
  )
  expect(make).toHaveBeenCalledTimes(3)
  expect(pair.standard.sim.snapshot.seq).toBe(1)
  expect(pair.escalated.sim.snapshot.seq).toBe(3)
})

it("runs independent reviewers on one manifest and preserves the receipt after a terminal send", () => {
  const { escalatedOrder } = reviewers
  const first = new OrderRun(escalatedOrder, "PO-1042")
  const second = new OrderRun(escalatedOrder, "PO-1043")
  const manifest = Migration.canonical(compile(escalatedOrder).manifest)
  expect(manifestDigest).toBe(createHash("sha256").update(manifest).digest("hex"))
  expect(first.sim.snapshot.program).toBe(second.sim.snapshot.program)
  expect(first.reviewer).toBeUndefined()
  second.dispatch("Ada")
  const pending = second.sim.snapshot
  first.dispatch("Ada")
  expect(first.sim.trace.at(-1)?.step?.trace).toMatchObject([{ entries: [], exits: [] }])
  first.dispatch("approve")
  expect(first.reviewer).toBe("Ada")
  first.dispatch("Grace")
  expect(first.sim.snapshot.configuration.at(-1)).toBe("OrderApproval.Escalated")
  expect(first.reviewer).toBe("Grace")
  first.dispatch("confirm")
  const settled = first.sim.snapshot
  expect(settled).toMatchObject({
    instanceId: "PO-1042",
    seq: 5,
    _tag: "Done",
    value: { reviewer: "Grace" },
  })
  first.dispatch("Ada")
  expect(first.sim.trace.at(-1)).toMatchObject({ outcome: "AlreadyTerminal", step: { committed: false } })
  expect(first.sim.snapshot).toBe(settled)
  expect(second.sim.snapshot).toBe(pending)
  expect(second.reviewer).toBe("Ada")
  for (const run of [first, second]) {
    expect(run.unchanged).toBe(true)
    for (const row of run.sim.trace)
      expect(Migration.canonical(row.step!.snapshot.program.manifest)).toBe(manifest)
  }
  first.dispatch("reset")
  first.dispatch("approve")
  first.dispatch("confirm")
  expect(first.sim.snapshot.value).toStrictEqual({})
})
it("assigns runtime reviewers without changing the live release representation", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const chart = reviewers.escalatedOrder
      yield* chart.register()
      yield* engine.start(chart.name, "live")
      const snapshot = () => engine.snapshot(chart.name, "live")
      const before = Migration.canonical((yield* snapshot()).program.manifest)
      for (const reviewer of ["Ada", "Grace"]) {
        yield* engine.send(chart.name, "live", reviewers.Assign.make({ reviewer }))
        const current = yield* snapshot()
        expect(current.states[1]).toMatchObject({ reviewer })
        expect(Migration.canonical(current.program.manifest)).toBe(before)
      }
      yield* engine.send(chart.name, "live", reviewers.Approve.make({}))
      yield* engine.send(chart.name, "live", reviewers.Confirm.make({}))
      expect((yield* snapshot()).value).toEqual({ reviewer: "Grace" })
      const ended = yield* Effect.flip(
        engine.send(chart.name, "live", reviewers.Assign.make({ reviewer: "Ada" })),
      )
      expect(ended._tag).toBe("InstanceEnded")
    }),
  )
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
