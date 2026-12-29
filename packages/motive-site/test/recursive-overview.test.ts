import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Rules, Simulator, State, Statechart, StatechartEngine, States } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Cause, Effect, Logger, Option, Schema } from "effect"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  createExpansionRun,
  DepthExceeded,
  makeTaskChart,
  framesOf,
  runLiveMemoryTree,
  runToEnd,
  stepExpansion,
} from "../src/demos/recursiveOverview/taskTree.js"
import { recursiveOverview } from "../src/lessons/wave2d/recursiveOverview.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex } from "../src/search/index.js"

const { lesson } = recursiveOverview
const hit = { _tag: "RecursiveDepthExceeded", chart: "TaskNode", maximumDepth: 2, depth: 3 }
const trail = ["root@0", "root/sub@1", "root/sub/sub@2"]
it.each(["base", "cap-caught", "cap-unhandled"] as const)(
  "follows each real birth and reply in %s",
  async (mode) => {
    const unhandled = mode === "cap-unhandled"
    const caught = mode === "cap-caught"
    const terminal = unhandled ? "Escalated" : "Done"
    const root = createExpansionRun(mode)
    const branch = stepExpansion(root)
    const leaf = stepExpansion(branch)
    const reply = stepExpansion(leaf)
    const end = stepExpansion(reply)
    expect([root, branch, leaf, reply, end].map((run) => framesOf(run).map((f) => f.status))).toEqual([
      ["Running"],
      ["Running", "Running"],
      ["Running", "Running", terminal],
      ["Running", terminal, terminal],
      [terminal, terminal, terminal],
    ])
    expect(stepExpansion(end)).toBe(end)
    const frames = framesOf(end)
    expect(frames.map((frame) => frame.depth)).toEqual([0, 1, 2])
    expect(frames.map((frame) => frame.label)).toEqual(["root", "root/sub", "root/sub/sub"])
    expect(frames.map((frame) => frame.remaining)).toEqual(mode === "base" ? [2, 1, 0] : [3, 2, 1])
    expect(new Set(frames.map((frame) => frame.id)).size).toBe(3)
    expect(frames.map((frame) => frame.defect)).toEqual(
      unhandled ? [hit, hit, hit] : [undefined, undefined, caught ? hit : undefined],
    )
    expect(frames[0]!.summary).toEqual(
      unhandled
        ? undefined
        : { trail: caught ? [...trail, "refused:TaskNode@3/2"] : trail, capped: caught },
    )
    expect(
      end.runs.map((node) => node.trace[0]!.step!.plan.filter((intent) => intent._tag === "Start").length),
    ).toEqual([1, 1, 0])

    const memory = await Effect.runPromise(
      runLiveMemoryTree(mode).pipe(Effect.provideService(Logger.CurrentLoggers, new Set())),
    )
    expect(memory.childAbsent).toBe(true)
    expect(memory.history).toEqual(
      end.runs.map((node, index) => ({
        id: node.snapshot.instanceId,
        // A root defect parks before the final decision can commit. Both children do commit Escalated.
        statuses: (unhandled && index === 0 ? node.trace.slice(0, -1) : node.trace).map(
          (entry) => entry.step!.snapshot._tag,
        ),
      })),
    )
    expect(memory.frames).toEqual(unhandled ? frames.slice(1) : frames)
    const incident = expect.objectContaining({
      target: { chartName: "TaskNode", instanceId: "job-1" },
      seq: 1,
      origin: "Child",
      stimulus: "ChildOutcome",
      cause: [{ kind: "Die", index: 0 }],
      duties: expect.arrayContaining([
        expect.objectContaining({
          owner: { chartName: "TaskNode", instanceId: frames[1]!.id },
          kind: "ChildOutcome",
          destination: "parent",
        }),
      ]),
    })
    expect(memory.parked).toEqual(unhandled ? incident : undefined)
  },
)

// Hosting the same recursive group under a non-member lets memory commit
// the depth-zero escalation and deliver it to a supervisor. A standalone
// engine root instead parks, as checked above.
it("commits the simulator's exact depth-zero escalation under a supervisor", async () => {
  const { chart, Subtask } = makeTaskChart({ guardDepth: false, catchDepthDefect: false })
  const input = { label: "root", remaining: 3 }
  const rules = Rules.of<typeof Supervisor>()
  class Supervisor extends State.Compound<Supervisor>()("Supervisor") {
    static states = States.make(() => [Waiting, Reported, Unexpected])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ spawn, on }) => [
      spawn(Subtask, () => input),
      on(Subtask.Defect, Reported, ({ event }) => Schema.decodeUnknownSync(DepthExceeded)(event.defect)),
      on(Subtask.Done, Unexpected),
    ])
  }
  class Reported extends State.Done<Reported>()("Reported", DepthExceeded) {}
  class Unexpected extends State.Done<Unexpected>()("Unexpected") {}
  const host = Statechart.make(Supervisor)
  const id = Statechart.id("supervisor")
  const birth = Effect.runSync(Simulator.make(host, { name: id })).snapshot
  const simulated = framesOf(runToEnd(createExpansionRun("cap-unhandled")))[0]!
  const { report, task } = await Effect.runPromise(
    Effect.gen(function* () {
      yield* chart.register()
      yield* host.register()
      const supervisor = (yield* host.client)(id)
      yield* supervisor.start()
      const report = yield* supervisor.awaitTerminal
      const task = yield* (yield* chart.client)(Identity.child(birth.children[0]!)).snapshot
      return { report, task }
    }).pipe(Effect.timeout("4 seconds"), Effect.provide(StatechartEngine.layerMemory)),
  )
  expect(task.facets.depth).toBe(simulated.depth)
  expect(task._tag).toBe(simulated.status)
  expect(task.configuration.at(-1)).toBe(simulated.state)
  expect(Cause.squash(task.cause!)).toEqual(simulated.defect)
  expect(report.value).toEqual(hit)
})

it("stops at the guard with work left and stops early when there is no work", () => {
  const run = (remaining: number) =>
    framesOf(runToEnd(createExpansionRun("base", { label: "root", remaining })))
  expect(run(3)[0]!.summary).toEqual({ trail, capped: false })
  expect(run(0).map((f) => f.summary)).toEqual([{ trail: ["root@0"], capped: false }])
})

it("links all five published guides and indexes the boundary, contract and refusal", () => {
  const catalog = createSiteCatalog()
  const prose = JSON.stringify(
    lesson.proseSections.flatMap((s) => s.blocks.filter((b) => b._tag !== "Code")),
  )
  expect(prose).not.toMatch(/inside out|before any child identity|and `Defect` rule against/u)
  expect(prose).toContain("before scheduling a child birth or creating a child instance")
  expect(prose).not.toMatch(/\u2014|\bStatechart\b(?!\.)|\[[^[\]]*[`*][^[\]]*\]\(\/docs\//u)
  const links = Array.from(prose.matchAll(/\]\((\/docs\/[^)]+)\)/gu), (m) => m[1]!)
  for (const link of links) {
    const route = Option.getOrThrow(SiteRoute.parse(link))
    expect(route._tag).toBe("DocsLesson")
    expect(catalog.getLesson(link.slice(6))?.id).toBe(link.slice(6))
  }
  expect(links.filter((link) => link.startsWith("/docs/recursive-systems/"))).toEqual(
    catalog.lessons
      .filter((item) => item.sectionId === lesson.sectionId && item.id !== lesson.id)
      .map((item) => "/docs/" + item.id),
  )
  const page = { ...catalog, lessons: [lesson], playgroundExamples: [] }
  const index = buildSearchIndex(page)
    .records.filter((r) => r.href.startsWith("/docs/" + lesson.id))
    .map((r) => r.body)
    .join(" ")
  const { full, summary } = generateLlmsTxt(page)
  for (const term of ["RecursiveDepthExceeded", "Statechart.contract", "Component.make"]) {
    expect(index).toContain(term)
    expect(full).toContain(term)
  }
  expect(summary).toContain("RecursiveDepthExceeded")
})

it("keeps the browser and printed examples within the chart style rules", () => {
  for (const file of ["taskTree.ts", "RecursiveOverviewExplorable.ts", "styles.ts"]) {
    const source = readFileSync(join(import.meta.dirname, "../src/demos/recursiveOverview", file), "utf8")
    expect(source).not.toMatch(/["'`]node:|\u2014/u)
    expect(analyzeChartStyleSource(file, source)).toEqual([])
  }
  const code = lesson.proseSections.flatMap((s) => s.blocks).find((b) => b._tag === "Code")!
  expect(code).toMatchObject({ filename: "task-node.ts", expand: false })
  expect(analyzeChartStyleSource("task-node.ts", code.code)).toEqual([])
})
