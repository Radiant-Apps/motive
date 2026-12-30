import { spawnSync } from "node:child_process"
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { issues, Query, Selection, Statechart, StatechartEngine, type Frame } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Deferred, Effect, Exit, Option, Stream } from "effect"
import ts from "typescript-ts6"
import { expect, it, onTestFinished } from "vitest"
import { syllabus, paths, standalonePrograms } from "./exercisePaths.js"
import { previewRange } from "../src/lessons/authoring.js"
import { valueOf } from "../src/lessons/runtime.js"
import { modeledErrorAndDefect } from "../src/lessons/supervision/modeledErrorAndDefect.js"
import { childDefect } from "../src/lessons/supervision/childDefect.js"
import { fixedFamilies } from "../src/lessons/wave2c/fixedFamilies.js"
import { Handoff, editions } from "../src/demos/childDone/model.js"
import { inspect } from "../src/demos/childDone/shapes.js"
import { wave2cLessons } from "../src/lessons/wave2c/index.js"
import { sources } from "../src/lessons/wave2c/sources.js"
import * as done01 from "../src/lessons/wave2c/charts/done01.js"
import * as done02 from "../src/lessons/wave2c/charts/done02.js"
import * as gateway from "../src/lessons/wave2c/charts/ports03.js"
import * as retained from "./fixtures/spawn02.js"
import * as retired from "./fixtures/spawn03.js"
import { namedOccurrences } from "../src/lessons/wave2c/namedOccurrences.js"
import * as identity from "../src/lessons/wave2c/charts/identity03.js"
import * as queue from "../src/lessons/wave2c/charts/epochs02.js"
import * as rollout from "../src/lessons/wave2c/charts/regions03.js"
import * as views from "../src/lessons/wave2c/charts/views02.js"

const root = join(import.meta.dirname, "../src/lessons/wave2c")
const workspace = join(import.meta.dirname, "../../..")
const programs = wave2cLessons.flatMap(({ lesson, examples }, i) => {
  const [id, base] = syllabus[i]!
  return lesson.beats.map((beat, index) => {
    const number = String(index + 1).padStart(2, "0")
    const key = (base + number) as keyof typeof paths
    return { lesson, beat, example: examples[index]!, key, id, exampleId: id.split("/")[1] + "-" + number }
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
  const keys = [...programs.map((p) => p.key), ...standalonePrograms]
  expect(files).toEqual(keys.map((key) => key + ".ts").sort())
  const generated =
    "// Generated from charts by wave2c.test.ts --update.\nexport const sources = {\n" +
    files
      .map((f) => "  " + f.slice(0, -3) + ": " + literal(readFileSync(join(folder, f), "utf8")) + ",\n")
      .join("") +
    "}\n"
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2c/sources.ts")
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
      /node:|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema|StatechartProxy/u,
    )
    expect(analyzeChartStyleSource(filename, sourceCode)).toEqual([])
  }
})
it("publishes the composition lessons and their browser programs in reading order", () => {
  expect(wave2cLessons.map((p) => p.lesson.id)).toEqual(syllabus.map(([id]) => id))
  expect(programs).toHaveLength(18)
  for (const [i, { lesson, examples }] of wave2cLessons.entries()) {
    expect(lesson.beats).toHaveLength(syllabus[i]![2])
    expect(examples.filter((e) => e.beatId)).toHaveLength(lesson.beats.length)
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
    expect(beat.relatedCharts?.length ?? 0).toBe(beat.sourceCode.match(/spawn\(/gu)?.length ?? 0)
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
  })
}

it.each(["typescript-ts6", "typescript"])(
  "checks each standalone program and prose snippet with %s",
  (compiler) => {
    const dir = mkdtempSync(join(import.meta.dirname, "../.wave2c-"))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const files = new Map(
      wave2cLessons.flatMap(({ examples }) =>
        examples.map((example) => [example.id + ".ts", example.sourceCode] as const),
      ),
    )
    // The incremental Ports excerpts compile together in docs-compile.test.ts.
    for (const { lesson } of [
      ...wave2cLessons.filter(({ lesson }) => lesson.id !== "child-charts/ports"),
      modeledErrorAndDefect,
      childDefect,
      fixedFamilies,
      namedOccurrences,
    ])
      for (const { blocks } of lesson.proseSections)
        for (const block of blocks) {
          if (block._tag !== "Code" || block.language !== "ts") continue
          expect(block.filename).toMatch(/^(?!w2[a-f]-)[\w.-]+\.ts$/u)
          expect(files.has(block.filename!)).toBe(false)
          files.set(block.filename!, block.code)
        }
    expect(files.size).toBeGreaterThan(programs.length)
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
it.each(["stay", "publish", "reenter"] as const)(
  "holds the complete child output until delivery with %s",
  (mode) => {
    const run = new Handoff(mode)
    const first = run.child.frame.instanceId
    run.finish()
    expect(run.child.frame).toMatchObject({ seq: 2, _tag: "Done", value: editions.guide })
    expect(run.parent.frame.seq).toBe(1)
    expect(run.slot?.status).toBe("Running")
    expect(run.pending?.packet).toMatchObject({ through: 0, exit: Exit.succeed(editions.guide) })
    expect(run.saved).toBeUndefined()
    run.deliver()
    const after = run.parent.frame
    expect(after.seq).toBe(2)
    expect(run.saved).toEqual(editions.guide)
    expect(run.parent.state).toBe(mode === "publish" ? "Published" : "Preparing")
    expect(run.slot?.status ?? "Retired").toBe(
      { stay: "Settled", publish: "Retired", reenter: "Running" }[mode],
    )
    expect(run.delivered?.child.frame.instanceId).toBe(first)
    expect(run.act("replay").replay).toBe("Stale")
    expect(run.parent.frame).toBe(after)
    expect(run.child.frame.instanceId === first).toBe(mode !== "reenter")
    if (mode !== "reenter") return
    expect(run.child.frame.instanceId).toBe(Identity.child(run.slot!))
    expect(run.child.frame.seq).toBe(1)
    run.act("notes").finish()
    const next = run.pending
    run.act("replay")
    expect(run.pending).toBe(next)
    expect(run.parent.frame).toBe(after)
    run.deliver()
    expect(run.saved).toEqual(editions.notes)
    expect(run.parent.frame.seq).toBe(3)
  },
)

it.each([
  ["stay", done01],
  ["publish", done02],
] as const)(
  "matches the %s simulation against childOption and the terminal child on the memory engine",
  async (mode, m) => {
    const run = new Handoff(mode)
    run.finish()
    run.deliver()
    await Effect.runPromise(
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>()
        yield* m.RenderJobChart.register({
          activities: { RenderEdition: () => Effect.as(Deferred.await(release), editions.guide) },
        })
        yield* mode === "stay" ? done01.PublicationChart.register() : done02.PublicationChart.register()
        const parent = (yield* m.PublicationChart.client)(Statechart.id("publication"))
        yield* parent.start()
        const first = (yield* parent.snapshot).children[0]!
        const handle = (yield* m.RenderJobChart.client)(Identity.child(first))
        yield* Deferred.succeed(release, undefined)
        const frame = yield* parent.changes.pipe(
          Stream.filter((f) => f.seq === 2),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        )
        const site = frame.program.mounts[0]!.site
        if (site.kind !== "Child") throw new Error("Expected Renderer")
        const child = yield* parent.childOption(site)
        expect(Option.isSome(child)).toBe(!!run.slot)
        expect(frame.configuration).toEqual(run.parent.frame.configuration)
        expect(frame.children[0]?.exit).toEqual(run.slot?.exit)
        expect(yield* handle.snapshot).toMatchObject({ _tag: "Done", seq: 2, value: run.saved })
      }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("4 seconds")),
    )
  },
)

it("inspects completion on the child site, including a parallel root with an open region", () => {
  expect(inspect("direct")).toMatchObject({ present: true, output: "RenderResult" })
  expect(inspect("parallel")).toMatchObject({ present: true, output: "{ Left: Exit, Right: Exit }" })
  for (const key of ["nested", "open", "contract"] as const)
    expect(inspect(key)).toMatchObject({ present: false, output: "Schema.Never" })
})
it("separates public validation, child construction and fenced old outcomes", () => {
  const run = start("inputs02")
  expect(valueOf(run.dispatch("invalid"), "Result")).toBe("SchemaError")
  expect(valueOf(run.dispatch("zero"), "Result")).toBe("ChildArmingDefect")
  expect(run.snapshot().seq).toBe(1)
  const worker = valueOf(run.dispatch("begin"), "Worker")
  expect(valueOf(run.dispatch("cancel"), "Result")).toBe("Cancelled")
  const next = run.dispatch("begin")
  expect(valueOf(next, "Worker")).not.toBe(worker)
  expect(valueOf(next, "Previous worker")).toBe(worker)
  expect(run.dispatch("late").seq).toBe(next.seq)
  expect(run.snapshot().trace.at(-1)?.outcome).toBe("Stale")
})
it("saves only reasons that crossed the terminal boundary", () => {
  const run = start("error02")
  run.dispatch("translate")
  expect(valueOf(run.dispatch("deliver"), "Saved reasons")).toBe("1")
  run.reset()
  run.dispatch("escalate")
  expect(valueOf(run.dispatch("deliver"), "Saved reasons")).toBe("2")
})
it("distinguishes an inactive Activity slot, an unexpected interruption and cancellation", () => {
  const rendering = start("activity01")
  rendering.dispatch("die")
  const refreshed = rendering.dispatch("refresh")
  expect(valueOf(refreshed, "State")).toBe("Rendering")
  expect(valueOf(refreshed, "Render")).toBe("Retired")
  const run = start("causes02")
  expect(valueOf(run.dispatch("interrupt"), "Defect")).toBe("ActivityInterruptedWithoutCancellation")
  expect(valueOf(run.snapshot(), "Evidence")).toBe("0 Interrupt")
  run.reset()
  expect(valueOf(run.dispatch("cancel"), "Channel")).toBe("—")
  run.reset()
  expect(valueOf(run.dispatch("reverse"), "Evidence")).toBe("0 Die · 1 Fail")
  expect(valueOf(run.snapshot(), "State")).toBe("Halted")
})

for (const kind of ["fixed", "instance"] as const) {
  it("delivers both aliases and both audit sources with the " + kind + " Gateway Layer", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const receipts: string[] = []
        const ready = yield* Deferred.make<void>()
        const record = (receipt: string) => {
          receipts.push(receipt)
          if (receipts.length === 4) Deferred.doneUnsafe(ready, Effect.void)
        }
        const layer = kind === "fixed" ? gateway.fixedGateway(record) : gateway.perOrderGateway(record)
        yield* gateway.OrderChart.register().pipe(Effect.provide(layer))
        const order = (yield* gateway.OrderChart.client)(Statechart.id("order-42"))
        yield* order.start()
        yield* Deferred.await(ready)
        const prefix = kind === "fixed" ? "demo" : "order-42"
        expect(receipts.sort()).toEqual(
          ["Deposit", "Balance"]
            .flatMap((part) => ["issued ", "accepted "].map((phase) => phase + prefix + "-" + part))
            .sort(),
        )
      }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("4 seconds")),
    )
  })
}

for (const [m, status] of [
  [retained, "Settled"],
  [retired, "Retired"],
] as const) {
  it("runs a live identity check with its parent slot " + status, async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* m.IdentityCheckChart.register()
        yield* status === "Settled"
          ? retained.OnboardingChart.register()
          : retired.OnboardingChart.register()
        const engine = yield* StatechartEngine.StatechartEngine
        yield* engine.start("Onboarding", "applicant")
        const initial = yield* engine.snapshot("Onboarding", "applicant")
        const member = initial.children[0]!
        const child = (yield* m.IdentityCheckChart.client)(Identity.child(member))
        expect((yield* child.snapshot).seq).toBe(1)
        yield* child.send.Verify({ record: "Ada" })
        const after = yield* engine.changes("Onboarding", "applicant").pipe(
          Stream.filter((c) => c.snapshot.seq > initial.seq),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        )
        expect(after.snapshot.children[0]?.status ?? "Retired").toBe(status)
        expect(after.snapshot.configuration).toContain(status === "Settled" ? "Verifying" : "Approved")
        expect(after.snapshot.children[0]?.exit).toEqual(
          status === "Settled" ? Exit.succeed("Ada") : undefined,
        )
      }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("4 seconds")),
    )
  })
}

it("fences the retired guide by its generation while keeping the logical key", () => {
  const run = start("identity03")
  const first = run.snapshot()
  for (const field of ["revision", "microstep", "ordinal", "attempt"])
    expect(valueOf(first, field)).toMatch(/^\d+$/u)
  const edited = run.dispatch("edit")
  expect(valueOf(edited, "ref")).toBe(valueOf(first, "ref"))
  expect(valueOf(edited, "Admitted input")).toBe("guide-v1.md")
  const restarted = run.dispatch("restart")
  expect(valueOf(restarted, "ref")).not.toBe(valueOf(first, "ref"))
  expect(valueOf(restarted, "Admitted input")).toBe("guide-v1.md")
  run.dispatch("remove")
  const reopened = run.dispatch("add")
  expect(valueOf(reopened, "ref")).not.toBe(valueOf(restarted, "ref"))
  expect(valueOf(reopened, "Old ref")).toBe(valueOf(restarted, "ref"))
  expect(valueOf(reopened, "Admitted input")).toBe("guide-v2.md")
  const stale = run.dispatch("late")
  expect(stale.trace.at(-1)?.outcome).toBe("Stale")
  expect(stale.seq).toBe(reopened.seq)
  expect(valueOf(stale, "Exit")).toBe("Pending")
})

it("applies a changed capture width and appended job only at subsequent barriers", () => {
  const run = start("epochs02")
  run.dispatch("resize")
  run.dispatch("enqueue")
  const first = run.dispatch("index")
  expect(valueOf(first, "Captured")).toBe("A · B")
  expect(valueOf(first, "Queue")).toBe("B · C · D · E · F")
  for (const key of ["C", "D", "E", "F"]) expect(valueOf(run.dispatch("index"), "Captured")).toBe(key)
  const end = run.dispatch("index")
  expect(valueOf(end, "Epoch sizes")).toBe("2 → 1 → 1 → 1 → 1")
  expect(valueOf(end, "State")).toBe("Drained")
})

it("consumes a mixed Exit record only while the final member leaves its owner active", () => {
  const run = start("regions03")
  for (const halt of [false, true]) {
    run.reset()
    run.dispatch("finish-us-east")
    run.dispatch("reject-eu-west")
    if (halt) run.dispatch("stop")
    const last = run.dispatch("die-ap-south")
    expect(valueOf(last, "State")).toBe(halt ? "Halted" : "Reviewed")
    expect(valueOf(last, "Mounted")).toBe("0")
    expect(valueOf(last, "Regions.Done")).toBe(
      halt ? "Retired" : "ap-south Defect · eu-west Failure · us-east Success",
    )
  }
})

it("shows recorded outcomes, missing keys, replacement drift and both levels of absence", () => {
  const run = start("views02")
  const success = run.dispatch("finish-guide")
  const replacement = run.dispatch("replace")
  expect(valueOf(replacement, "guide ref")).not.toBe(valueOf(success, "guide ref"))
  expect(valueOf(replacement, "Counted events")).toBe("1")
  expect(valueOf(replacement, "Settled now")).toBe("0")
  expect(valueOf(run.dispatch("fail-spec"), "spec")).toBe("Some(Failure)")
  expect(valueOf(run.dispatch("remove"), "guide")).toBe("Missing")
  expect(valueOf(run.dispatch("clear"), "Site")).toBe("Some({})")
  const paused = run.dispatch("pause")
  expect(valueOf(paused, "Watching selection")).toBe("None")
  expect(valueOf(paused, "Site")).toBe("None")
  expect(valueOf(run.dispatch("resume"), "Site")).toBe("Some({})")
})

function inMemory<E>(effect: Effect.Effect<void, E, StatechartEngine.StatechartEngine>) {
  return Effect.runPromise(
    effect.pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("4 seconds")),
  )
}
function waitFor(
  engine: StatechartEngine.StatechartEngine["Service"],
  name: string,
  ready: (frame: Frame) => boolean,
) {
  return engine.changes(name, "live").pipe(
    Stream.filter((change) => ready(change.snapshot)),
    Stream.runHead,
    Effect.map((row) => Option.getOrThrow(row).snapshot),
  )
}

it("controls a live keyed watcher without replacing its admitted input", async () => {
  await inMemory(
    Effect.gen(function* () {
      yield* identity.WorkspaceChart.register({ activities: { WatchDocument: () => Effect.never } })
      const client = (yield* identity.WorkspaceChart.client)(Statechart.id("live"))
      yield* client.start()
      const first = (yield* client.snapshot).activities[0]!
      yield* client.send.Edit({ path: "guide-v2.md" })
      expect((yield* client.snapshot).activities[0]!.ref).toBe(first.ref)
      yield* client.send.Restart({ key: "guide" })
      const restarted = (yield* client.snapshot).activities[0]!
      expect(restarted.ref).not.toBe(first.ref)
      expect(restarted.input).toBe("guide-v1.md")
      yield* client.send.Cancel({ key: "guide" })
      expect((yield* client.snapshot).activities[0]!.exit).toEqual(Exit.interrupt())
      yield* client.send.SetOpen({ open: false })
      expect((yield* client.snapshot).activities).toHaveLength(0)
      yield* client.send.SetOpen({ open: true })
      const fresh = (yield* client.snapshot).activities[0]!
      expect(fresh.ref).not.toBe(restarted.ref)
      expect(fresh.input).toBe("guide-v2.md")
    }),
  )
})

it("drains all five jobs through successive live batches", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const indexed: string[] = []
      yield* queue.QueueChart.register({
        activities: {
          IndexJob: ({ input }) =>
            Effect.sync(() => {
              indexed.push(input)
            }),
        },
      })
      yield* engine.start("JobQueue", "live")
      const last = yield* waitFor(engine, "JobQueue", (frame) => frame.configuration.includes("Drained"))
      expect(indexed.sort()).toEqual(["A", "B", "C", "D", "E"])
      expect(Option.getOrThrow(last.at(queue.JobQueue)).queue).toEqual([])
    }),
  )
})

it("routes keyed child mail and preserves a locally handled failure at the live barrier", async () => {
  await inMemory(
    Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      yield* rollout.RegionChart.register()
      yield* rollout.RolloutChart.register()
      const client = (yield* rollout.RolloutChart.client)(Statechart.id("live"))
      yield* client.start()
      yield* client.send.FinishRegion({ key: "us-east" })
      yield* client.send.RejectRegion({ key: "eu-west" })
      yield* client.send.FinishRegion({ key: "ap-south" })
      const last = yield* waitFor(engine, "Rollout", (frame) => frame.configuration.includes("Reviewed"))
      expect(Option.getOrThrow(last.at(rollout.Reviewed)).results).toEqual({
        "us-east": Exit.succeed("deployed"),
        "eu-west": Exit.fail("quota"),
        "ap-south": Exit.succeed("deployed"),
      })
      expect(last.children).toHaveLength(0)
    }),
  )
})

it("projects live Query.each and both optional forms from the same frame", async () => {
  await inMemory(
    Effect.gen(function* () {
      yield* views.WorkspaceChart.register({ activities: { WatchDocument: () => Effect.never } })
      const client = (yield* views.WorkspaceChart.client)(Statechart.id("live"))
      const strict = views.WorkspaceChart.at(views.Watching).select(Query.each(views.Watchers))
      // @ts-expect-error Watching can be inactive here. Also exercise the dynamic read below.
      const unsafe = views.WorkspaceChart.at(views.Workspace).select(Query.each(views.Watchers))
      yield* client.start()
      const initial = yield* client.snapshot
      const rows = Option.getOrThrow(Selection.option(strict, initial))
      expect(rows.guide?.exit).toEqual(Option.none())
      expect(Selection.option(views.watcherView, initial)).toEqual(Option.some(rows))
      expect(Selection.option(views.workspaceView, initial)).toEqual(Option.some(Option.some(rows)))
      yield* client.send.Pause()
      const paused = yield* client.snapshot
      expect(Selection.option(strict, paused)).toEqual(Option.none())
      expect(() => Selection.option(unsafe, paused)).toThrow("StrictEachReadRequiresMountedSite")
      yield* client.send.Resume()
      const empty = yield* client.snapshot
      for (const view of [views.workspaceView, views.optionalView]) {
        expect(Selection.option(view, paused)).toEqual(Option.some(Option.none()))
        expect(Selection.option(view, empty)).toEqual(Option.some(Option.some({})))
      }
    }),
  )
})

it("requires a successful guide settlement before replacement and a subsequent pause and resume", () => {
  const lesson = wave2cLessons.find((p) => p.lesson.slug === "dynamic-family-views")!.lesson
  const exercise = lesson.exercises[1]!
  for (const commands of [
    "finish-spec replace pause resume",
    "replace finish-guide pause resume",
    "fail-guide replace pause resume",
    "finish-guide pause resume open replace pause resume",
    "finish-guide replace pause resume",
  ]) {
    const run = lesson.beats[1]!.createRuntime!()
    for (const command of commands.split(" ")) run.dispatch(command)
    expect(exercise.check!(run.snapshot())).toBe(commands === "finish-guide replace pause resume")
  }
})
