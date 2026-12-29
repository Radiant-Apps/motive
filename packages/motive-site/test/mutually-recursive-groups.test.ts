import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Query, Rules, State, Statechart, StatechartEngine as Engine, States } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Layer, Logger, Option, Schedule } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { detour, probe } from "../src/demos/mutuallyRecursive/boundaries.js"
import { taskMachines } from "../src/demos/mutuallyRecursive/taskMachines.js"
import { refusalOf, TaskStack } from "../src/demos/mutuallyRecursive/stack.js"
import {
  PlannerEntry,
  runPlan,
  TaskGroupLayer,
  WorkReport,
} from "../src/demos/mutuallyRecursive/taskGroupExports.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp, siteStyles } from "../src/pages/SiteApp.js"
import { buildSearchIndex } from "../src/search/index.js"
import { renderSiteDocument } from "../src/server/render.js"
import { makeWorkbenchSlotRenderer } from "../src/workbench/LiveWorkbench.js"
import { verifySiteThemeContrast } from "../src/theme/index.js"

const catalog = createSiteCatalog()
const lesson = catalog.getLesson("recursive-systems/mutually-recursive-groups")!
const examples = lesson.proseSections.flatMap((section) =>
  section.blocks.filter((block) => block._tag === "Code"),
)
const hit = { _tag: "RecursiveDepthExceeded", chart: "Planner", maximumDepth: 3, depth: 4 }
const task = "release"
const clean = {
  task,
  steps: ["plan@0:release", "exec@1:release", "plan@2:release/sub-1", "exec@3:release/sub-1"],
}

it("advances one real birth or return per step and never starts the refused Planner", () => {
  const run = new TaskStack(2, "catch")
  for (const expected of ["Planner", "Executor", "Planner", "Executor"]) {
    expect(run.frames.at(-1)!.snapshot.chartName).toBe(expected)
    if (run.runs.length < 4) run.next()
  }
  const leaf = run.runs.at(-1)!
  expect(leaf.snapshot.configuration).toEqual(["", "ExecDone"])
  expect(leaf.snapshot.children).toEqual([])
  expect(leaf.trace[0]!.step!.plan.filter((intent) => intent._tag === "Start")).toEqual([])
  expect(refusalOf(leaf.snapshot)).toEqual(hit)
  for (const pending of [3, 2, 1]) {
    expect(run.frames.filter((f) => f.snapshot._tag === "Running")).toHaveLength(pending)
    run.next()
  }
  expect(run.step).toBe(6)
  expect(run.root.value).toEqual({
    task,
    steps: [
      "plan@0:release",
      "exec@1:release",
      "plan@2:release/sub-2",
      "exec@3:release/sub-2",
      "stopped:Planner@4/3",
    ],
    cappedAtDepth: 4,
  })
})

it.each([
  [0, "catch"],
  [1, "catch"],
  [2, "guard"],
  [2, "catch"],
  [2, "escalate"],
] as const)("matches memory with %i sub-tasks and strategy %s", async (subtasks, strategy) => {
  const run = new TaskStack(subtasks, strategy).finish()
  const { Planner, Executor } = run.machines
  const parked = strategy === "escalate"
  expect(run.frames.map((f) => f.depth)).toEqual(subtasks === 0 ? [0, 1] : [0, 1, 2, 3])
  expect(refusalOf(run.frames.at(-1)!.snapshot)).toEqual(
    subtasks === 2 && strategy !== "guard" ? hit : undefined,
  )
  expect(run.root._tag).toBe(parked ? "Escalated" : "Done")
  await Effect.runPromise(
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      yield* Planner.register()
      yield* Executor.register()
      yield* engine.start(
        "Planner",
        run.root.instanceId,
        Engine.StartInput.make({ input: { task, subtasksRemaining: subtasks } }),
      )
      if (parked) {
        yield* Effect.repeat(ops.listParked("Planner"), {
          until: (rows) => rows.length > 0,
          schedule: Schedule.spaced("1 millis"),
        })
      } else {
        yield* engine.awaitTerminal("Planner", run.root.instanceId)
      }
      const incidents = yield* ops.listParked("Planner")
      expect(incidents).toMatchObject(parked ? [{ origin: "Child", seq: 1, stimulus: "ChildOutcome" }] : [])
      const timeline = yield* engine.timeline("Planner", run.root.instanceId)
      expect(timeline.entries.map((row) => row.snapshot._tag)).toEqual(
        parked ? ["Running"] : ["Running", "Done"],
      )
      for (const { snapshot, depth, ancestryDepth } of run.frames) {
        if (parked && depth === 0) continue
        const actual = yield* engine.snapshot(snapshot.chartName, snapshot.instanceId)
        const read = Query.snapshotArgs(actual.program.chart, actual)
        expect(Query.evaluateSnapshot(Executor.depth, read)).toBe(depth)
        expect(Query.evaluateSnapshot(Query.ancestryDepth, read)).toBe(ancestryDepth)
        expect(actual._tag).toBe(snapshot._tag)
        expect(actual.value).toEqual(snapshot.value)
        expect(refusalOf(actual)).toEqual(refusalOf(snapshot))
      }
    }).pipe(
      Effect.timeout("4 seconds"),
      Effect.provide(Engine.layerMemory),
      Effect.provideService(Logger.CurrentLoggers, new Set()),
    ),
  )
})

it("needs Executor during Planner's start and runs through the exported Layer", async () => {
  const { Planner } = taskMachines("catch")
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      yield* Planner.register()
      const engine = yield* Engine.StatechartEngine
      return yield* Effect.result(
        engine.start(
          "Planner",
          "missing",
          Engine.StartInput.make({ input: { task, subtasksRemaining: 1 } }),
        ),
      )
    }).pipe(Effect.provide(Engine.layerMemory)),
  )
  expect(result).toMatchObject({
    _tag: "Failure",
    failure: { _tag: "ChartNotRegistered", chartName: "Executor" },
  })
  expect(
    await Effect.runPromise(
      runPlan(Statechart.id("test"), { task, subtasksRemaining: 1 }).pipe(
        Effect.provide(TaskGroupLayer.pipe(Layer.provideMerge(Engine.layerMemory))),
      ),
    ),
  ).toEqual(clean)
})

it("runs the published example and matches the initial capped report", async () => {
  const initial = new TaskStack(2, "catch").finish()
  expect(initial.frames.map((frame) => frame.task)).toEqual([
    "release",
    "release",
    "release/sub-2",
    "release/sub-2",
  ])
  const report = await Effect.runPromise(
    runPlan(Statechart.id("release-1"), { task, subtasksRemaining: 2 }).pipe(
      Effect.provide(TaskGroupLayer.pipe(Layer.provideMerge(Engine.layerMemory))),
      Effect.timeout("4 seconds"),
    ),
  )
  expect(report).toEqual(initial.root.value)
  expect(examples[0]!.code).not.toMatch(/strategy|refusal/u)
})

it("stops normally at the guard, even with work left", () => {
  const run = new TaskStack(2, "guard").finish()
  expect(run.root.value).toMatchObject({ cappedAtDepth: 3 })
  expect(run.frames.map(({ snapshot }) => refusalOf(snapshot))).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ])
})

it("lets an external parent spawn Planner through its exported contract", async () => {
  const rules = Rules.of<typeof Release>()
  class Release extends State.Compound<Release>()("Release") {
    static states = States.make(() => [Preparing, Ready])
  }
  class Preparing extends State.Atomic<Preparing>()("Preparing") {
    static rules = rules(this, ({ spawn, on }) => [
      spawn(PlannerEntry, () => ({ task, subtasksRemaining: 1 })),
      on(PlannerEntry.Done, Ready, ({ event }) => event.value),
    ])
  }
  class Ready extends State.Done<Ready>()("Ready", WorkReport) {}
  const release = Statechart.make(Release)
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      yield* release.register()
      const client = (yield* release.client)(Statechart.id("external"))
      yield* client.start()
      return yield* client.awaitTerminal
    }).pipe(
      Effect.timeout("4 seconds"),
      Effect.provide(TaskGroupLayer.pipe(Layer.provideMerge(Engine.layerMemory))),
    ),
  )
  expect(result.value).toEqual(clean)
})

it("reads the same group from either peer, with a gap at Wrapper", () => {
  expect(detour(false).frames).toEqual([
    { name: "Planner", depth: 0, ancestryDepth: 0 },
    { name: "Executor", depth: 1, ancestryDepth: 1 },
  ])
  expect(detour(true)).toEqual({
    frames: [
      { name: "Planner", depth: 0, ancestryDepth: 0 },
      { name: "Wrapper", depth: "None", ancestryDepth: 1 },
      { name: "Executor", depth: 0, ancestryDepth: 2 },
    ],
    strict: "ContractDepthRequiresRecursiveGroup",
  })
})
it.each([
  ["empty", "RecursiveGroupNeedsMembers"],
  ["omit", "ContractGroupMustCloseEveryMember"],
  ["swap", "ContractGroupMustCloseOwnMember"],
  ["negative", "RecursiveDepthMustBeNatural"],
  ["rename", "NamedRecursiveChartRequiresGroupRebinding"],
] as const)("runs %s through the public checks", (id, diagnostic) => expect(probe(id)).toBe(diagnostic))

it("ships the tested modules verbatim and checks every source with motive-lint", async () => {
  const folder = join(import.meta.dirname, "../src/demos/mutuallyRecursive")
  const source = (file: string) => readFileSync(join(folder, file), "utf8")
  for (const file of [
    ...readdirSync(folder),
    "../MutuallyRecursiveExplorables.ts",
    "../../lessons/wave2d/mutuallyRecursiveGroups.ts",
  ]) {
    const text = source(file)
    expect(text).not.toMatch(/node:|let peers|output: Schema\.Never/u)
    expect(analyzeChartStyleSource(file, text)).toEqual([])
  }
  let generated = "// Generated by mutually-recursive-groups.test.ts --update.\n"
  for (const name of ["plannerExecutor", "taskGroupExports"]) {
    const text = source(name + ".ts")
      .trimEnd()
      .replace("./plannerExecutor.js", "./planner-executor.js")
    generated +=
      "export const " + name + " = `" + text.replaceAll("`", "\\`").replaceAll("${", "\\${") + "`\n"
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2d/mutualSources.ts")
  for (const block of examples) expect(analyzeChartStyleSource(block.filename!, block.code)).toEqual([])
})

it("emits both published files with typed exports and rejects exposing the local group", () => {
  const dir = mkdtempSync(join(import.meta.dirname, "../.task-group-"))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  expect(examples.map((x) => x.filename)).toEqual(["planner-executor.ts", "task-group-exports.ts"])
  for (const block of examples) writeFileSync(join(dir, block.filename!), block.code)
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: "../../../tsconfig.base.json",
      compilerOptions: { declaration: true, emitDeclarationOnly: true, skipLibCheck: true },
      include: ["*.ts"],
    }),
  )
  function compile() {
    const result = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "../../../node_modules/typescript/bin/tsc"),
        "-p",
        dir,
        "--pretty",
        "false",
      ],
      { encoding: "utf8", timeout: 30000 },
    )
    if (result.error) throw result.error
    return { status: result.status, diagnostics: result.stdout + result.stderr }
  }
  expect(compile()).toEqual({ status: 0, diagnostics: "" })
  const declaration = readFileSync(join(dir, "task-group-exports.d.ts"), "utf8")
  for (const name of ["TaskGroupLayer", "runPlan", "PlannerEntry"])
    expect(declaration).toContain("export declare const " + name)
  expect(declaration).not.toMatch(/typeof (Planner|Executor)\b|\bany\b/u)
  writeFileSync(
    join(dir, "planner-executor.ts"),
    examples[0]!.code.replace("const group =", "export const group ="),
  )
  expect(compile().diagnostics).toContain("TS4023")
}, 60000)

it("publishes both instruments at their section anchors in HTML, search and llms.txt", async () => {
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  const href = "/docs/" + lesson.id
  const route = Option.getOrThrow(SiteRoute.parse(href))
  const html = await renderSiteDocument({
    app: SiteApp,
    props: {
      catalog,
      initialRoute: route,
      initialPolarity: "light",
      renderWorkbench: makeWorkbenchSlotRenderer(),
      workbenchOwnsBar: true,
    },
    route,
    polarity: "light",
    assetBase: "/assets",
    files: { "site.js": "site-01234567.js", "workbench-worker.js": "workbench-worker-89abcdef.js" },
    extraCss: siteStyles,
  })
  expect(html).toContain('data-explorable="mutual-stack"')
  expect(html).toContain('data-explorable="mutual-boundaries"')
  expect(html).toContain("exec@3:release/sub-2")
  expect(html).toContain("stopped:Planner@4/3")
  expect(html).toContain("Replay step by step")
  expect(html).toContain("Spawn refused")
  expect(html).toContain("Outside group")
  expect(html).not.toContain("No child mounted")
  const index = buildSearchIndex(catalog)
  const { summary, full } = generateLlmsTxt(catalog)
  const labs = lesson.proseSections.flatMap((section) =>
    section.blocks.flatMap((block) => (block._tag === "Explorable" ? [{ block, id: section.id }] : [])),
  )
  expect(labs.map((l) => l.id)).toEqual(["return-results-and-depth", "detours-and-closure"])
  for (const { block, id } of labs) {
    const body = index.records.find((r) => r.href === href + "#" + id)!.body
    for (const text of [body, summary, full]) {
      expect(text).toContain(block.title)
      expect(text).toContain(block.outcome)
    }
  }
  expect(
    JSON.stringify(lesson.proseSections.map((s) => s.blocks.filter((b) => b._tag !== "Code"))),
  ).not.toMatch(/—|\bStatechart\b(?!\.)/u)
  for (const theme of ["light", "dark"] as const)
    expect(verifySiteThemeContrast(theme).failures).toEqual([])
})
