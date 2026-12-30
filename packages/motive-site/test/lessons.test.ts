// @vitest-environment happy-dom
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { Simulator, Statechart } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { ReadModel } from "@radiantops/motive-ui"
import { anatomyFor } from "@radiantops/motive-workbench/Diagram"
import { contrastRatio, visions } from "@radiantops/motive-workbench/Theme"
import { Effect, Exit, Option, Result, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished, vi } from "vitest"
import {
  SiteRoute,
  type LessonBeat,
  type LessonBeatSnapshot,
  type LessonDefinition,
  type SiteCatalog,
} from "../src/contracts.js"
import {
  inventory,
  proofs,
  syllabus,
  paths,
  resourceSyllabus,
  wave2dPaths,
  wave2ePaths,
  wave2fPaths,
} from "./exercisePaths.js"
import * as gates from "../src/demos/deployGate/runtime.js"
import { DoorChart, live, startDoors } from "../src/lessons/wave2a/charts/door.js"
import { InboxChart, Select } from "../src/lessons/wave2f/charts/cohort.js"
import { sources } from "../src/lessons/wave2f/sources.js"
import { SwitchChart } from "../src/lessons/wave2f/charts/switch.js"
import { lessonId } from "../src/lessons/curriculum.js"
import { extraExamples } from "../src/lessons/registry.js"
import { account, prepare, Ledger } from "../src/lessons/charts/account.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { DocsSidebar, lessonHref } from "../src/components/DocsSidebar.js"
import { lessonSource } from "../src/components/InteractiveLesson.js"
import { lessonSignals } from "../src/components/LessonDiagram.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { DocsPage } from "../src/pages/DocsPage.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import * as draft from "../src/lessons/charts/draft.js"
import { siteTokens } from "../src/theme/index.js"

const root = join(import.meta.dirname, "../src/lessons")
const catalog = createSiteCatalog()

function literal(value: string) {
  const escaped = value.replaceAll("\\", "\\\\").replaceAll("`", "\\`").replaceAll("${", "\\${")
  return "`" + escaped + "`"
}

it("derives every browser source exhibit directly from the compiled TypeScript modules", async () => {
  const charts = join(root, "charts")
  const entries = readdirSync(charts)
    .filter((file) => file.endsWith(".ts"))
    .sort()
  const owners = new Set<string>()
  for (const file of readdirSync(join(root, "sources"))) {
    const author = readFileSync(join(root, file), "utf8")
    const text =
      "// Generated from lessons/charts. Refresh with lessons.test.ts --update.\n" +
      "export const sources = {\n" +
      entries
        .filter((entry) => author.includes("sources." + entry.slice(0, -3)))
        .map((entry) => {
          owners.add(entry)
          const code = readFileSync(join(charts, entry), "utf8").trimEnd()
          return "  " + entry.slice(0, -3) + ": " + literal(code) + ",\n"
        })
        .join("") +
      "}\n"
    await expect(text).toMatchFileSnapshot("../src/lessons/sources/" + file)
  }
  expect([...owners].sort()).toEqual(entries)
})

it("prints the example store that the Cluster tests run", () => {
  const blocks = catalog.lessons.flatMap((l) => l.proseSections.flatMap((s) => s.blocks))
  const shown = blocks.find((b) => b._tag === "Code" && b.filename === "settle-code.ts")
  const tested = readFileSync(
    join(import.meta.dirname, "../../motive-cluster/test/settle-code.ts"),
    "utf8",
  ).trimEnd()
  expect(shown).toMatchObject({ code: tested })
})

it("keeps the browser outline in sync without bundling programs or prose", async () => {
  const outline = catalog.lessons.map(({ id, title, sectionId, slug, proseSections, beats }) => ({
    id,
    title,
    sectionId,
    slug,
    sections: proseSections.map(({ id, heading }) => [id, heading]),
    examples: beats.map((beat) => {
      const example = catalog.getPlaygroundExample(beat.playgroundExampleId)!
      return [example.id, beat.title, example.filename, example.mode]
    }),
  }))
  const extras = extraExamples.map(({ id, lessonId, title, filename, mode }) => ({
    id,
    lessonId,
    title,
    filename,
    mode,
  }))
  const text =
    "// Generated from the published lessons. Refresh with lessons.test.ts --update.\n// oxfmt-ignore\nexport const outline = [\n" +
    outline.map((item) => "  " + JSON.stringify(item) + ",\n").join("") +
    "] as const\n// oxfmt-ignore\nexport const extraPrograms = " +
    JSON.stringify(extras) +
    " as const\n"
  await expect(text).toMatchFileSnapshot("../src/lessons/outline.ts")
})

it("keeps authored lessons browser safe and follows every Motive chart rule", () => {
  const files = readdirSync(root, { withFileTypes: true, recursive: true }).filter((entry) =>
    entry.isFile(),
  )
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    const text = readFileSync(join(file.parentPath, file.name), "utf8")
    expect(text).not.toMatch(
      /["']node:|`node:(?!\*`)|Transitions\.make|static\s+transitions|Motive\.machine|@motive\/|@effect\/schema/u,
    )
    expect(analyzeChartStyleSource(file.name, text)).toEqual([])
  }
})

function lesson(id: string): LessonDefinition {
  const value = catalog.getLesson(id)
  if (!value) throw new Error("Missing lesson " + id)
  return value
}

function beat(value: LessonDefinition, number: number): LessonBeat {
  const item = value.beats[number - 1]
  if (!item) throw new Error("Missing beat " + number)
  return item
}

function runtime(value: LessonDefinition, number: number) {
  const item = beat(value, number)
  if (!item.createRuntime) throw new Error("No simulator for " + item.playgroundExampleId)
  return item.createRuntime()
}

function read(snapshot: LessonBeatSnapshot, label: string) {
  const field = snapshot.readouts.find((row) => row.label === label)
  if (!field) throw new Error("No readout for " + label)
  return field.value
}

const call = lesson("start/getting-started")
const checkout = lesson("start/crash-course")
const atomic = lesson("state-modeling/atomic-states")
const guards = lesson("events-and-transitions/guards")
const activities = lesson("side-effects/activities-and-invoke")
const resources = lesson("resource-boundaries/scoped-acquisition-and-release")
const persistence = lesson("run-and-observe/persistence-and-recovery")
const migrations = lesson("versioning-and-migrations/migrations")
const queries = lesson("data-and-queries/query-option")
const deployment = lesson("deployment/overview")

it("retains all original page references plus the comparison slot, four platform tracks and 116 published lessons in reading order", () => {
  const { curriculum, lessons } = catalog
  expect(curriculum.slice(0, 22).flatMap((section) => section.pages)).toHaveLength(112)
  expect(new Set(curriculum.flatMap(({ pages }) => pages.map(({ id }) => id))).size).toBe(116)
  expect(new Set(curriculum.map((section) => section.group))).toEqual(
    new Set(["core", "composition", "runtime", "platform"]),
  )
  for (const section of curriculum) {
    expect(section.landing).toBe(section.pages[0]!.id)
    for (const page of section.pages)
      expect(lessonId({ section: section.id, slug: page.slug })).toBe(page.id)
  }
  expect(lessons).toHaveLength(116)
  expect(lessons.map((item) => item.id)).toEqual(
    curriculum.flatMap(({ pages }) => pages.map(({ id }) => id)),
  )
  const original = [
    call,
    checkout,
    atomic,
    queries,
    guards,
    activities,
    resources,
    persistence,
    migrations,
    deployment,
  ]
  expect(lessons.filter((item) => original.includes(item))).toEqual(original)
})

it("maps canonical routes to their published lesson IDs and rejects unknown names", () => {
  for (const item of catalog.lessons) {
    const url = "/docs/" + item.sectionId + "/" + item.slug
    for (const path of [url, url + "/", url + "/?source=docs#beat-2"]) {
      const route = Option.getOrThrow(SiteRoute.parse(path))
      expect(route._tag).toBe("DocsLesson")
      expect(SiteRoute.printPath(route)).toBe(url)
    }
    expect(catalog.getLesson(item.id)).toBe(item)
  }
  for (const path of ["/missing", "/docs/typo", "/docs/start/crash-course/extra"]) {
    expect(Option.getOrThrow(SiteRoute.parse(path))._tag).toBe("NotFound")
  }
  expect(catalog.getLesson("not-a-lesson")).toBeUndefined()
  expect(catalog.getPlaygroundExample("not-an-example")).toBeUndefined()
})

it("connects every beat to exactly one checked chart, Playground program and search result", () => {
  const { lessons, playgroundExamples } = catalog
  const searchRecords = buildSearchIndex(catalog).records
  const beats = lessons.flatMap((item) => item.beats)
  expect(playgroundExamples.filter((example) => example.beatId)).toHaveLength(beats.length)
  expect(new Set(playgroundExamples.map((example) => example.id)).size).toBe(playgroundExamples.length)
  expect(new Set(searchRecords.map((record) => record.id)).size).toBe(searchRecords.length)
  expect(new Set(searchRecords.map((record) => record.kind))).toEqual(
    new Set(["lesson", "beat", "heading", "playground", "workbench"]),
  )
  const hosts = [
    "alchemy-host",
    "call-12",
    "engines-02",
    "engines-03",
    "recovery-readiness-01",
    "migration-commit-01",
  ]
  expect(
    playgroundExamples
      .filter((e) => e.mode === "host")
      .map((e) => e.id)
      .sort(),
  ).toEqual(hosts.sort())
  for (const item of lessons) {
    expect(item.exercises.length > 0).toBe(item.beats.length > 0)
    expect(
      item.beats.length > 0 ||
        item.proseSections
          .flatMap((section) => section.blocks)
          .some((block) => block._tag === "Explorable"),
    ).toBe(true)
    for (const exercise of item.exercises) {
      expect(item.beats.map((entry) => entry.id)).toContain(exercise.beatId)
      expect(exercise.check).toBeTypeOf("function")
    }
    for (const [index, frame] of item.beats.entries()) {
      expect(frame.id).toBe("beat-" + (index + 1))
      const example = catalog.getPlaygroundExample(frame.playgroundExampleId)
      if (!frame.chart || !example) throw new Error("Missing live program for " + frame.title)
      expect(Statechart.isStatechart(frame.chart)).toBe(true)
      expect(example.sourceCode).not.toMatch(
        /import\s*\{[^}]*\b(?:check|issues)\b[^}]*\}\s*from\s*["']@radiantops\/motive["']/u,
      )
      expect(example.chart).toBe(frame.chart)
      expect(example.lessonId).toBe(item.id)
      expect(example.beatId).toBe(frame.id)
      expect(example.mode).toBe(hosts.includes(example.id) ? "host" : "browser")
      expect(analyzeChartStyleSource(example.filename, example.sourceCode)).toEqual([])
      expect(frame.highlightLines.length).toBeGreaterThan(0)
      for (const n of [...frame.changedLines, ...frame.highlightLines.map((span) => span.startLine)]) {
        expect(n).toBeGreaterThan(0)
        expect(n).toBeLessThanOrEqual(frame.sourceCode.split("\n").length)
      }
      expect(
        searchRecords.find(
          (record) =>
            record.kind === "beat" &&
            record.href === lessonHref(item.sectionId, item.slug) + "#" + frame.id,
        )?.title,
      ).toBe(frame.title)
      expect(
        searchRecords.find(
          (record) => record.kind === "playground" && record.href === "/playground?example=" + example.id,
        )?.title,
      ).toBe(example.title)
      const run = runtime(item, index + 1)
      const initial = run.snapshot()
      expect(initial.trace.length).toBeGreaterThan(0)
      expect(run.dispatch("undeclared")).toBe(initial)
      for (const command of initial.actions.filter((item) => !item.enabled)) {
        expect(run.dispatch(command.id)).toBe(initial)
      }
      for (const command of initial.actions.filter((item) => item.enabled)) {
        expect(run.dispatch(command.id).activePaths).toContain("")
        run.reset()
      }
    }
  }
  expect(searchRecords.filter((record) => record.kind === "workbench")).toHaveLength(4)
  const symbols = new Set(searchRecords.flatMap((record) => [...record.symbols, ...record.diagnostics]))
  for (const name of [
    "Query.option",
    "Rules.of",
    "WorkOutcomeNeedsHandler",
    "StrictReadMustBeProvablyActive",
    "Migration.prepare",
    "ProviderFence",
  ]) {
    expect(symbols.has(name)).toBe(true)
  }
})

it("grows the voice call from six lines to twelve focused excerpts with a runnable host boundary", () => {
  expect(call.terminology?.map((entry) => entry.term)).toEqual([
    "State machine",
    "Instance",
    "State",
    "Configuration",
    "Event",
    "Transition",
  ])
  expect(call.applications).toHaveLength(8)
  expect(call.beats).toHaveLength(12)
  expect(beat(call, 1).sourceCode.split("\n")).toHaveLength(6)
  expect(call.beats.every((step) => step.sourceCode.split("\n").length <= 40)).toBe(true)
  expect(runtime(call, 1).snapshot().activePaths).toEqual([""])
  expect(runtime(call, 2).snapshot().activePaths).toEqual(["", "Idle"])
  expect(beat(call, 4).sourceCode).toContain("Schema.TaggedUnion")
  const cycle = runtime(call, 4)
  expect(cycle.dispatch("Connect").activePaths).toEqual(["", "Live"])
  expect(cycle.dispatch("HangUp").activePaths).toEqual(["", "Idle"])
  const muted = runtime(call, 5)
  muted.dispatch("Connect")
  expect(muted.dispatch("Mute").activePaths).toEqual(["", "Muted"])
  expect(muted.dispatch("HangUp").trace.at(-1)?.outcome).toBe("Refused")
  expect(beat(call, 6).sourceCode.match(/on\(HangUp, Idle\)/gu)).toHaveLength(2)
  expect(beat(call, 8).sourceCode.match(/on\(HangUp, Idle\)/gu)).toHaveLength(1)
  for (const n of [7, 8, 9, 10, 11, 12]) {
    const run = runtime(call, n)
    expect(run.dispatch("Connect").activePaths).toEqual(["", "Connected", "Connected.Live"])
    expect(run.dispatch("Mute").activePaths).toEqual(["", "Connected", "Connected.Muted"])
    expect(run.dispatch("HangUp").activePaths).toEqual(["", "Idle"])
    run.dispatch("Connect")
    run.dispatch("Mute")
    expect(run.dispatch("Unmute").activePaths).toEqual(["", "Connected", "Connected.Live"])
    expect(run.dispatch("HangUp").activePaths).toEqual(["", "Idle"])
  }
  expect(beat(call, 9).sourceCode).toContain("CallChart.toLayer()")
  expect(beat(call, 10).sourceCode).toContain('Statechart.id("standup-call")')
  expect(beat(call, 11).sourceCode).toContain("yield* call.start()")
  expect(beat(call, 12).sourceCode).toContain("Layer.provideMerge(StatechartEngine.layerMemory)")
  expect(beat(call, 12).sourceCode).toContain("NodeRuntime.runMain")
})

it("runs a fresh scoped call and keeps the Effect log while simulating subsequent events", () => {
  const run = runtime(call, 12)
  const preview = run.snapshot()
  expect(preview.logs).toEqual([])
  const live = run.dispatch("run")
  expect(live.logs).toEqual([
    {
      level: "INFO",
      timestamp: expect.stringMatching(/^\d{4}-.*Z$/u),
      fiberId: expect.any(Number),
      message: [["", "Idle"], "Handled", ["", "Connected", "Connected.Live"]],
    },
  ])
  expect(live.trace).toMatchObject([
    { seq: 1, activePaths: ["", "Idle"] },
    { seq: 2, trigger: "Connect", outcome: "Handled", activePaths: ["", "Connected", "Connected.Live"] },
  ])
  expect(run.dispatch("Mute")).toMatchObject({
    seq: 3,
    logs: live.logs,
    activePaths: ["", "Connected", "Connected.Muted"],
  })
  const next = run.dispatch("run")
  expect(next.trace).toEqual(live.trace)
  expect(next.logs?.[0]?.fiberId).not.toEqual(live.logs?.[0]?.fiberId)
  expect(run.reset()).toEqual(preview)
})

it("lists the voice call dependencies once on the first line of the full program", () => {
  const program = catalog.getPlaygroundExample("call-12")!.sourceCode
  const install = "// pnpm add @radiantops/motive@0.1.3 effect@4.2.1 @effect/platform-node@4.2.1"
  expect(program.split("\n")[0]).toBe(install)
  expect(program.match(/\/\/ pnpm add /gu)).toHaveLength(1)
})

it("adapts Connect guidance from the real trace and never commits a refusal or shares an instance", () => {
  const run = runtime(call, 3)
  const other = runtime(call, 3)
  const { note } = beat(call, 3)
  if (typeof note !== "function") throw new Error("Expected adaptive guidance")
  const before = run.snapshot()
  expect(note(before)).toContain("Send `Connect`")
  const live = run.dispatch("Connect")
  expect(live.trace.at(-1)).toMatchObject({ trigger: "Connect", outcome: "Handled", seq: before.seq + 1 })
  expect(read(live, "snapshot.at(Live)")).toBe("Some")
  expect(note(live)).toContain("once more")
  expect(call.exercises[0]?.check?.(live)).toBe(false)
  const refused = run.dispatch("Connect")
  expect(refused.trace.at(-1)).toMatchObject({ trigger: "Connect", outcome: "Refused", seq: live.seq })
  expect(refused.seq).toBe(live.seq)
  expect(refused.activePaths).toEqual(live.activePaths)
  expect(note(refused)).toContain("refused")
  expect(call.exercises[0]?.check?.(refused)).toBe(true)
  expect(other.snapshot()).toEqual(before)
  expect(run.reset()).toEqual(before)
})

function diagramFor(item: Pick<LessonBeat, "chart">) {
  const anatomy = anatomyFor(ReadModel.projectStatechart(item.chart!))
  return (snapshot?: LessonBeatSnapshot) => {
    const { entered, exited, executed } = lessonSignals(anatomy, snapshot)
    return {
      entered: entered.map((id) => id.value),
      exited: exited.map((id) => id.value),
      executed: executed.map(({ id }) => id.value),
    }
  }
}

it("lights the initial arrow only on descent into Connected", () => {
  const run = runtime(call, 7)
  const signals = diagramFor(beat(call, 7))
  const resting = { entered: [], exited: [], executed: [] }
  expect(signals()).toEqual(resting)
  expect(signals(run.snapshot())).toEqual({
    entered: ["state:", "state:Idle"],
    exited: [],
    executed: ["start:"],
  })
  expect(signals(run.dispatch("Connect"))).toEqual({
    entered: ["state:Connected", "state:Connected.Live"],
    exited: ["state:Idle"],
    executed: ["transition:Idle#0", "start:Connected"],
  })
  expect(signals(run.dispatch("Connect"))).toEqual(resting)
  run.dispatch("Mute")
  expect(signals(run.dispatch("Unmute"))).toEqual({
    entered: ["state:Connected.Live"],
    exited: ["state:Connected.Muted"],
    executed: ["transition:Connected.Muted#1"],
  })
})

it("keeps both sides of a same-configuration reentry and transient microstep visits", () => {
  const page = lesson("events-and-transitions/reenter")
  const run = runtime(page, 2)
  const first = run.dispatch("SelectProfile")
  const again = run.dispatch("SelectProfile")
  expect(again.activePaths).toEqual(first.activePaths)
  expect(again.trace.at(-1)).toMatchObject({
    enteredPaths: ["Workspace", "Workspace.Profile"],
    exitedPaths: ["Workspace.Profile", "Workspace"],
  })
  const signals = diagramFor(beat(page, 2))(again)
  expect(signals.entered).toEqual(["state:Workspace", "state:Workspace.Profile"])
  expect(signals.exited).toEqual(signals.entered)
  expect(signals.executed).not.toContain("start:Workspace")

  const settled = runtime(checkout, 3).dispatch("42")
  const result = diagramFor(beat(checkout, 3))(settled)
  expect(result.entered).toContain("state:Checkout.Authorized")
  expect(result.exited).toContain("state:Checkout.Authorized")
})

it("distinguishes shallow initial descent from deep restoration of the same editor tab", () => {
  const page = lesson("completion-and-history/deep-history")
  function resume(number: number) {
    const run = runtime(page, number)
    const signals = diagramFor(beat(page, number))
    run.dispatch("Resume")
    run.dispatch("BeginEditing")
    run.dispatch("Pause")
    return signals(run.dispatch("Resume"))
  }
  const shallow = resume(1)
  const deep = resume(2)
  expect(shallow.entered).toContain("state:Workspace.Editing.Title")
  expect(deep.entered).toEqual(shallow.entered)
  expect(shallow.executed).toContain("start:Workspace.Editing")
  expect(deep.executed).not.toContain("start:Workspace.Editing")
})

it("diffs custom door frames without treating a lone retained frame as a start", () => {
  const signals = diagramFor({ chart: DoorChart })
  const [started, unlocked, locked] = Effect.runSync(
    Effect.gen(function* () {
      const { frontDoor } = yield* startDoors
      const trace: LessonBeatSnapshot["trace"][number][] = []
      function frame(trigger: string) {
        return Effect.map(frontDoor.snapshot, ({ seq, configuration: activePaths }) => {
          trace.push({
            seq,
            activePaths,
            trigger,
            outcome: trigger === "Start" ? "Step" : "Handled",
            summary: trigger,
          })
          return { seq, activePaths, trace: [...trace], actions: [], readouts: [] }
        })
      }
      const first = yield* frame("Start")
      yield* frontDoor.send.UnlockDoor()
      const second = yield* frame("UnlockDoor")
      yield* frontDoor.send.LockDoor()
      return [first, second, yield* frame("LockDoor")] as const
    }).pipe(Effect.provide(live)),
  )
  expect(signals(started).executed).toEqual(["start:", "start:Closed"])
  expect(signals(unlocked)).toEqual({
    entered: ["state:Closed.Unlocked"],
    exited: ["state:Closed.Locked"],
    executed: [],
  })
  expect(signals({ ...unlocked, trace: unlocked.trace.slice(-1) }).entered).toEqual([])
  expect(signals(locked).executed).toEqual([])
})

it("uses the registered Checkout payment logic and compares retained data with root reentry", () => {
  expect(checkout.beats).toHaveLength(5)
  const run = runtime(checkout, 3)
  const declinedAtGuard = run.dispatch("0")
  expect(declinedAtGuard.activePaths).toEqual(["", "Draft"])
  expect(declinedAtGuard.trace.at(-1)?.outcome).toBe("Refused")
  expect(declinedAtGuard.seq).toBe(1)
  for (const amount of ["42", "500"]) {
    const fulfilled = run.dispatch(amount)
    expect(fulfilled.activePaths).toContain("Fulfilled")
    expect(read(fulfilled, "Receipt")).toBe("receipt-" + amount)
    expect(read(fulfilled, "Order.total")).toBe(amount)
  }
  const failure = run.dispatch("501")
  expect(failure.activePaths).toContain("Declined")
  expect(failure.trace.at(-1)?.trigger).toBe("AuthorizePayment.Error")
  expect(read(failure, "event.error")).toBe("manual review required")
  expect(read(failure, "Receipt")).toBe("None")
  const restarted = run.dispatch("reenter")
  expect(read(restarted, "Order.total")).toBe("0")
  expect(read(restarted, "Receipt")).toBe("receipt-42")
  run.reset()
  const pending = run.dispatch("submit")
  expect(pending.activePaths).toContain("Checkout.Authorizing")
  expect(read(pending, "AuthorizePayment.input")).toBe('{"total":42}')
  expect(run.dispatch("settle").activePaths).toContain("Fulfilled")
})

it("shows the difference between an atomic leaf and a terminal outcome", () => {
  expect(atomic).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(atomic.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Explorable")).toHaveLength(
    2,
  )
})

it("pairs the Guards reference with its two labs and the independent Keypad Playground program", async () => {
  expect(guards).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const { host } = await render(guards)
  expect(host.querySelectorAll("[data-explorable]")).toHaveLength(2)
  expect(host.querySelector("#when-a-guard-fails [data-explorable=guard-fallback]")).toBeTruthy()
  expect(host.querySelector("#put-the-guard-first")).toBeTruthy()
  expect(host.querySelector("#structural-guards-and-proofs [data-explorable=guard-proof]")).toBeTruthy()
  expect(host.querySelector("article")?.textContent).not.toContain("—")
  expect(catalog.getPlaygroundExample("keypad-guard")?.lessonId).toBe(guards.id)
})

it("keeps the payment experiments and their Playground source together without a second workbench", async () => {
  const { host } = await render(activities)
  expect(activities.beats).toEqual([])
  expect(activities.exercises).toEqual([])
  expect(host.querySelector(".ms-lesson-panel, .ms-exercises, .ms-source-fold")).toBeNull()
  expect(host.querySelectorAll("[data-explorable]")).toHaveLength(3)
  expect(host.querySelector("article")?.textContent).not.toMatch(/statechart|review(01|02)?\.ts/u)
  const link = element(host, '[data-explorable="flight"] a')
  expect(link.getAttribute("href")).toBe("/playground?example=review-01")
  const program = catalog.getPlaygroundExample("review-01")!
  expect(program.filename).toBe("orderChart.ts")
  expect(activities.proseSections[0]!.blocks).toContainEqual(
    expect.objectContaining({ filename: program.filename, code: program.sourceCode, expand: true }),
  )
})

it("runs both release hooks, skips local release when acquire fails and publishes both output channels", () => {
  expect(resources.boundaryCards?.[0]?.columns).toHaveLength(2)
  const run = runtime(resources, 2)
  expect(read(run.snapshot(), "DraftFile key")).toBe("draft-42")
  expect(read(run.snapshot(), "chart.resourceRequirements")).toBe("0")
  const initial = run.snapshot()
  expect(run.dispatch("cancel")).toBe(initial)
  expect(run.dispatch("resolve")).toBe(initial)
  const acquired = run.dispatch("start")
  expect(acquired.seq).toBe(initial.seq)
  expect(acquired.activePaths).toContain("Reading")
  expect(read(acquired, "Provider calls")).toBe("acquire")
  expect(read(acquired, "Local handle")).toBe("Acquired")
  expect(read(acquired, "Durable grant")).toBe("Open")
  expect(read(acquired, "Local releases")).toBe("0")
  expect(read(acquired, "Grant commit")).toBe("Pending")
  expect(run.dispatch("missing")).toBe(acquired)
  expect(run.dispatch("start")).toBe(acquired)
  const success = run.dispatch("resolve")
  expect(read(success, "Release exit")).toBe("Success")
  expect(read(success, "Grant commit")).toBe("#2 · Succeeded")
  expect(read(success, "Provider calls")).toBe(
    "acquire → release (15 characters) → releaseGrant (Succeeded)",
  )
  expect(read(success, "snapshot.at(Counted)")).toBe("15")
  run.reset()
  expect(run.dispatch("start")).toEqual(acquired)
  const interrupted = run.dispatch("cancel")
  expect(interrupted.activePaths).toContain("Closed")
  expect(read(interrupted, "Local handle")).toBe("Released")
  expect(read(interrupted, "Release exit")).toBe("Interrupted")
  expect(read(interrupted, "Durable grant")).toBe("Closed")
  expect(read(interrupted, "Grant commit")).toBe("#2 · Cancelled")
  expect(run.dispatch("resolve")).toBe(interrupted)
  expect(read(interrupted, "Local releases")).toBe("1")
  expect(read(interrupted, "releaseGrant disposition")).toBe("Cancelled")
  expect(read(interrupted, "Provider calls")).toBe(
    "acquire → release (15 characters) → releaseGrant (Cancelled)",
  )
  run.reset()
  run.dispatch("start")
  expect(run.reset()).toEqual(initial)
  const missing = run.dispatch("missing")
  expect(read(missing, "Release exit")).toBe("None")
  expect(read(missing, "Grant commit")).toBe("#2 · Failed")
  expect(read(missing, "Provider calls")).toBe("acquire → releaseGrant (Failed)")
  expect(read(missing, "Local releases")).toBe("0")
  for (const [outcome, key] of [
    ["success", "revision-1"],
    ["error", "refusal-1"],
  ] as const) {
    const published = runtime(resources, 3).dispatch(outcome)
    expect(read(published, "Revision.key")).toBe(key)
    expect(read(published, "Publication confirmations")).toBe("1")
  }
})

it("forks the surviving approval checkpoint on each side of the commit", () => {
  expect(persistence.boundaryCards?.[0]?.columns).toHaveLength(3)
  const run = runtime(persistence, 1)
  const before = run.dispatch("before")
  const after = run.dispatch("after")
  expect(read(before, "Proposed head")).toBe(read(after, "Recovered head"))
  expect(before.activePaths).toContain("Pending")
  expect(after.activePaths).toContain("Approved")
  expect(after.seq).toBe(before.seq + 1)
  expect(read(before, "Outbox")).toBe("Empty")
  expect(read(after, "Outbox")).toBe("ReceiptRequested")
  expect(Number(read(after, "Surviving diary rows"))).toBe(Number(read(before, "Surviving diary rows")) + 1)
  expect(after.trace.at(-1)?.trigger).toBe("Approve")
})

it("prepares an Account v2 restoration with a retained timer and no entry replay", () => {
  const before = Effect.runSync(account)
  const result = Effect.runSync(prepare(before))
  expect(Option.getOrThrow(result.snapshot.at(Ledger))).toMatchObject({
    availableBalance: 125,
    currency: "USD",
    entries: 0,
  })
  expect(result.snapshot.timers[0]).toMatchObject({
    deadline: Date.parse("2026-09-08T10:30:00Z"),
    ref: before.snapshot.timers[0]!.ref,
  })
  expect(result.retained).toHaveLength(1)
  expect(result.snapshot.seq).toBe(before.snapshot.seq + 1)
})

it("hydrates the typestate lab and switches snapshots without losing the query", async () => {
  expect(queries).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(queries.diagnostics).toEqual(
    expect.arrayContaining([
      "StrictReadMustBeProvablyActive",
      "InvalidQuerySubject",
      "StrictEachReadRequiresMountedSite",
    ]),
  )
  expect(queries.proseSections[0]!.blocks[1]?._tag).toBe("Explorable")
  const { host, click, get } = await mount(queries)
  expect(host.querySelector(".ms-lesson-stage, .ms-eyebrow, .ms-exercises")).toBeNull()
  const lab = '[data-explorable="absence-lab"] '
  const select = (id: string) => click(lab + '[data-command="' + id + '"]')
  const value = () => get(lab + '[role="status"] code').textContent
  expect(get(".qo-lab").getAttribute("aria-label")).toBe("Strict and optional reads on TicketChart")
  expect(value()).toBe("Some(None)")
  select("Resolve")
  await expect.poll(value).toBe("None")
  expect(get(lab + '[data-status="Done"]').textContent).toBe("Done")
  expect(get(lab + ".qo-tree").textContent).toContain('{ assignee: "Sam", summary: "done" }')
  select("workingHeader")
  select("Assign")
  await expect.poll(value).toBe('Some({ id: "42", assignee: Some("Sam") })')
  expect(host.querySelectorAll(lab + ".qo-cases small")).toHaveLength(3)
  select("rejected")
  await expect.poll(value).toBe('StrictReadMustBeProvablyActive<"Paused", "perspective">')
  expect(get(lab + 'button[data-command="rejected"]').getAttribute("aria-pressed")).toBe("true")
  for (const key of ["optionalAssignee", "assignedBanner", "workingHeader"]) {
    const row = lab + 'button[data-read="' + key + '"]'
    click(row)
    await expect.poll(value).toBe(get(row + " code").textContent)
    expect(get(row).getAttribute("aria-pressed")).toBe("true")
    expect(get(lab + '[data-command="' + key + '"]').getAttribute("aria-pressed")).toBe("true")
  }
  select("Reset")
  await expect.poll(value).toBe("Some(None)")
  expect(host.querySelectorAll(lab + ".qo-cases small")).toHaveLength(1)
})

it("publishes the deployment plan and browser session trace without simulated Desk commands", () => {
  expect(deployment.pageLayout).toBe("hub")
  expect(deployment.beats).toEqual([])
  expect(deployment.exercises).toEqual([])
  const blocks = deployment.proseSections.flatMap((section) => section.blocks)
  expect(blocks.flatMap((block) => (block._tag === "Explorable" ? [block.title] : []))).toEqual([
    "Deployment Plan Explorer",
    "Browser session trace",
  ])
  expect(JSON.stringify(blocks)).not.toContain("\u2014")
})

it("puts the plan first and folds the supporting Desk and Ticket modules", () => {
  const sections = deployment.proseSections
  expect(sections[0]!.blocks.slice(0, 2).map((block) => block._tag)).toEqual(["Paragraph", "Explorable"])
  const expanded = (index: number) =>
    sections[index]!.blocks.flatMap((block) =>
      block._tag === "Code" && (block.expand ?? block.code.split("\n").length <= 20)
        ? [block.filename]
        : [],
    )
  expect(expanded(1)).toEqual(["standalone-node.ts"])
  expect(expanded(3)).toEqual(["ticket-desk.live.ts", "api.ts"])
})

it("requires evidence for every exercise and clears it on reset", () => {
  const solutions = new Map<LessonDefinition, readonly (readonly string[])[]>([
    [
      call,
      [
        ["Connect", "Connect"],
        ["Connect", "Mute", "HangUp"],
      ],
    ],
    [checkout, [["reenter"], ["501"]]],
    [resources, [["start", "cancel"], ["error"]]],
    [persistence, [["before"], ["after"]]],
    [
      lesson("run-and-observe/model-checking"),
      [["Check"], ["Replay", "Check"], ["Check"], ["Check", "Refund.Error"], ["Glance", "Check"]],
    ],
  ])
  for (const [, id, , , steps] of inventory) solutions.set(lesson(id), steps)
  for (const [id, base, count] of syllabus)
    solutions.set(
      lesson(id),
      Array.from({ length: count }, (_, i) =>
        paths[(base + String(i + 1).padStart(2, "0")) as keyof typeof paths].split(" "),
      ),
    )
  for (const [id, base, count] of resourceSyllabus)
    solutions.set(
      lesson(id),
      Array.from({ length: count }, (_, i) =>
        wave2dPaths[(base + String(i + 1).padStart(2, "0")) as keyof typeof wave2dPaths].split(" "),
      ),
    )
  for (const item of catalog.lessons) {
    const track = wave2fPaths[item.slug === "overview" ? item.sectionId : item.slug]
    if (track) solutions.set(item, track)
    if (item.beats[0] && wave2ePaths[item.beats[0].playgroundExampleId])
      solutions.set(
        item,
        item.beats.map((b) => wave2ePaths[b.playgroundExampleId]!),
      )
    const steps = proofs[item.slug]
    if (steps)
      solutions.set(
        item,
        item.exercises.map(() => steps),
      )
    for (const [index, exercise] of item.exercises.entries()) {
      const owner = item.beats.find((frame) => frame.id === exercise.beatId)
      const actions = solutions.get(item)?.[index]
      if (!actions || !owner?.createRuntime || !exercise.check) throw new Error("Missing exercise proof")
      const run = owner.createRuntime()
      expect(exercise.check(run.snapshot())).toBe(false)
      for (const id of actions) run.dispatch(id)
      expect(exercise.check(run.snapshot())).toBe(true)
      expect(exercise.check(run.reset())).toBe(false)
    }
  }
})

// Exercise the public page slot directly. The site host owns URL dispatch.
const Page = Html.component({
  name: "LessonPageFixture",
  props: Schema.Struct({
    item: Schema.declare<LessonDefinition>(
      (value): value is LessonDefinition => typeof value === "object" && value !== null && "beats" in value,
    ),
    custom: Schema.Boolean,
    catalog: Schema.declare<SiteCatalog>(
      (value): value is SiteCatalog =>
        typeof value === "object" && value !== null && "getPlaygroundExample" in value,
    ),
  }),
  model: Schema.Null,
  message: Schema.Literal("Ignore"),
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view(h) {
    const { item, custom, catalog } = h.props
    const nav = { catalog, activePath: lessonHref(item.sectionId, item.slug) }
    return h.div.attr("data-motive-site", "").children(
      DocsPage(h, {
        catalog,
        lesson: item,
        section: catalog.curriculum.find(({ id }) => id === item.sectionId)!,
        polarity: "light",
        sidebar: custom
          ? h.nav.attr("aria-label", "Injected navigation").children("Custom index")
          : DocsSidebar(h, nav),
        mobileSidebar: DocsSidebar(h, { ...nav, variant: "mobile" }),
      }),
    )
  },
})

function element(host: ParentNode, selector: string) {
  const value = host.querySelector<HTMLElement>(selector)
  if (!value) throw new Error("Missing element " + selector)
  return value
}

async function render(item: LessonDefinition, custom = false) {
  const props = { item, custom, catalog }
  const result = await Effect.runPromise(HtmlServer.renderToHtml(Page, props))
  expect(result.failures).toEqual([])
  const host = document.createElement("div")
  host.innerHTML = result.html
  return { host, props, result }
}

async function mount(item: LessonDefinition, browserCatalog = catalog) {
  const { host, props, result } = await render(item, true)
  document.body.append(host)
  const selector = item.beats.length ? ".ms-lesson-stage" : ".ms-lesson-prose"
  const stage = element(host, selector)
  const instrument = host.querySelector("[data-explorable]")
  const scope = await Effect.runPromise(Scope.make())
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void))
  onTestFinished(async () => {
    await close()
    host.remove()
    vi.restoreAllMocks()
    window.history.replaceState(null, "", "/")
  })
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(Page, { ...props, catalog: browserCatalog }, host, result.state).pipe(
      Scope.provide(scope),
    ),
  )
  await Effect.runPromise(root.adopted)
  expect(element(host, selector)).toBe(stage)
  expect(host.querySelector("[data-explorable]")).toBe(instrument)
  const get = (selector: string) => element(host, selector)
  const click = (selector: string) => get(selector).click()
  const key = (selector: string, key: string) =>
    get(selector).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
  const selected = () => get(".ms-lesson").dataset.beat
  const panel = () => get(".ms-lesson-panel").dataset.panel
  const outcome = () => get(".ms-lesson-status [data-outcome]").dataset.outcome
  const seq = () => get(".ms-lesson-seq").dataset.seq
  return { host, get, click, key, selected, panel, outcome, seq, close }
}

it("hydrates the Introduction, reports real receipts and closes the active engine on unmount", async () => {
  const item = lesson("understand/introduction")
  expect(item).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const dispose = vi.spyOn(gates, "disposeGateLab")
  const { host, get, click, close } = await mount(item)
  expect(host.querySelector("article :is(.ms-eyebrow,.ms-lesson,.ms-exercises)")).toBeNull()
  expect(get("article").textContent).not.toMatch(/\u2014|Bikeshed|\*\*/u)
  const links = Array.from(host.querySelectorAll('article .ms-prose a[href^="/docs/"]'), (a) =>
    a.getAttribute("href"),
  )
  expect(links).toHaveLength(5)
  const paths = catalog.lessons.map(({ sectionId, slug }) => lessonHref(sectionId, slug))
  for (const href of host.querySelectorAll('article a[href^="/docs/"]'))
    expect(paths).toContain(href.getAttribute("href"))
  expect(host.querySelectorAll("article details.ms-source-fold:not([open])")).toHaveLength(2)
  const panel = '[data-explorable="deployGate"]'
  const status = () => get(panel + ' [role="status"]').textContent
  const freeze = '[data-command="billing:frozen"]'
  expect(get(freeze).textContent).toBe("Freeze (#412)")
  expect(get(freeze).dataset.suggested).toBe("true")
  expect(get('[data-gate="saved"] .dg-cue').textContent).toBe("yield* billing.snapshot")
  expect(host.querySelectorAll(".dg-summary-item")).toHaveLength(3)
  const pin = '[data-command="billing:pin"]'
  expect(get(pin).hasAttribute("disabled")).toBe(true)
  expect(get(panel).textContent?.match(/snapshot\.at\(DeployGate\) → Some/gu)).toHaveLength(3)
  expect(get('[data-gate="billing"] .dg-ack').textContent).toBe("StartAck: Started")
  const start = '[data-command="billing:start"]'
  click(start)
  await expect.poll(status).toContain("AlreadyStarted")
  expect(status()).toContain('"seq": 1')
  expect(get(".dg-check").textContent).toBe("saved === billingNow → true")
  click(freeze)
  await expect.poll(status).toContain("Saved #1 (open) · Billing #2 (frozen) · Search #1 (open)")
  expect(status()).toContain('billing.send.SetMode({ mode: "frozen", reason: "Incident #412" })')
  expect(status()).toContain(
    '{ "outcome": "Handled", "position": { "chart": "DeployGate", "instance": "billing", "seq": 2}}',
  )
  expect(status()).not.toContain("_tag")
  expect(get(freeze).dataset.suggested).toBeUndefined()
  expect(get(".dg-check").textContent).toBe("saved === billingNow → false")
  expect(get(pin).hasAttribute("disabled")).toBe(false)
  click(start)
  await expect.poll(status).toContain("AlreadyStarted")
  expect(status()).toContain('"seq": 2')
  expect(get('[data-gate="billing"] .dg-read').textContent).toContain("Incident #412")
  click('[data-command="search:canary"]')
  await expect.poll(status).toContain("Saved #1 (open) · Billing #2 (frozen) · Search #2 (canary)")
  click(pin)
  await expect.poll(status).toContain("Saved #2 (frozen)")
  expect(get(pin).hasAttribute("disabled")).toBe(true)
  click('[data-command="billing:open"]')
  await expect.poll(status).toContain("Saved #2 (frozen) · Billing #3 (open) · Search #2 (canary)")
  expect(get(freeze).dataset.suggested).toBe("true")
  click('[data-command="billing:canary"]')
  await expect.poll(status).toContain("Billing #4 (canary)")
  expect(get(freeze).dataset.suggested).toBeUndefined()
  click('[data-command="reset"]')
  await expect.poll(status).toContain("Saved #1 (open) · Billing #1 (open) · Search #1 (open)")
  dispose.mockClear()
  await close()
  expect(dispose).toHaveBeenCalledTimes(1)
  expect(dispose.mock.calls[0]![0].scope.state._tag).toBe("Closed")
})

it("closes an acquired draft once on reset or lesson unmount, never on beat navigation", async () => {
  const { click, selected, get, close } = await mount(resources)
  const calls: draft.DraftCall[] = []
  const hooks = draft.draftHooks
  vi.spyOn(draft, "draftHooks").mockImplementation((files, record) =>
    hooks(files, (call) => {
      calls.push(call)
      record(call)
    }),
  )
  const start = '[data-action="start"]'
  const pending = () => get(".ms-lesson-readouts").textContent?.includes("Acquired")
  for (const end of ["reset", "unmount"]) {
    click(start)
    await expect.poll(pending).toBe(true)
    click("[data-next]")
    await expect.poll(selected).toBe("beat-2")
    click("[data-prev]")
    await expect.poll(pending).toBe(true)
    expect(calls).toEqual([{ _tag: "acquire" }])
    if (end === "reset") click(".ms-lesson .ms-reset")
    else await close()
    await expect.poll(() => calls.length).toBe(3)
    expect(calls).toMatchObject([
      { _tag: "acquire" },
      { _tag: "release", exit: "Interrupted" },
      { _tag: "releaseGrant", disposition: "Cancelled", commit: { seq: 2 } },
    ])
    calls.length = 0
  }
})

it("publishes the Effect UI guide with four listings and three scoped instruments", () => {
  const guide = lesson("effect-ui/overview")
  expect(guide.pageLayout).toBe("hub")
  expect(guide.beats).toEqual([])
  expect(guide.exercises).toEqual([])
  const blocks = guide.proseSections.flatMap((section) => section.blocks)
  expect(blocks.filter((block) => block._tag === "Explorable")).toHaveLength(3)
  expect(blocks.filter((block) => block._tag === "Code").map((block) => block.expand)).toEqual([
    true,
    false,
    true,
    true,
  ])
})

it("server-renders every lesson, canonical pagination and curriculum slots", async () => {
  for (const [index, item] of catalog.lessons.entries()) {
    const { host } = await render(item)
    expect(element(host, "h1").textContent).toBe(item.title)
    expect(host.querySelectorAll(".ms-lesson-sidebar .ms-doc-section")).toHaveLength(26)
    expect(host.querySelectorAll(".ms-lesson-drawer .ms-sidebar-link")).toHaveLength(catalog.lessons.length)
    expect(host.querySelectorAll(".ms-lesson-beats section")).toHaveLength(item.beats.length)
    expect(host.querySelectorAll(".ms-lesson-progress")).toHaveLength(item.beats.length > 1 ? 1 : 0)
    expect(host.querySelectorAll(".ms-exercises li")).toHaveLength(item.exercises.length)
    expect(host.querySelectorAll(".ms-boundary-columns section")).toHaveLength(
      item.boundaryCards?.[0]?.columns.length ?? 0,
    )
    const previous = catalog.lessons[index - 1]
    const next = catalog.lessons[index + 1]
    expect(host.querySelector('[rel="prev"]')?.getAttribute("href")).toBe(
      previous && lessonHref(previous.sectionId, previous.slug),
    )
    expect(host.querySelector('[rel="next"]')?.getAttribute("href")).toBe(
      next && lessonHref(next.sectionId, next.slug),
    )
    expect(Boolean(host.querySelector(".ms-doc-actions .ms-fork"))).toBe(Boolean(item.companionScenario))
    expect(host.querySelectorAll("[data-iae-tab]")).toHaveLength(item === deployment ? 7 : 0)
    expect(host.querySelectorAll(".ms-terminology details dt")).toHaveLength(item.terminology?.length ?? 0)
    expect(host.querySelectorAll(".ms-applications h3")).toHaveLength(item.applications?.length ?? 0)
  }
  const { host } = await render(call, true)
  expect(element(host, ".ms-lesson-sidebar").textContent).toBe("Custom index")
})

it("draws hierarchy, initial entry, parallel regions, actual terminal kinds and activity edges on the server", async () => {
  const { host } = await render(checkout)
  const diagram = element(host, "[data-document-tree]")
  expect(element(diagram, '[data-state-path=""]').dataset.active).toBe("true")
  expect(element(diagram, '[data-state-path="Draft"]').dataset.active).toBe("true")
  expect(diagram.textContent).toContain("Fulfilled, Done")
  expect(diagram.textContent).toContain("Declined, Error")
  expect(diagram.textContent).toContain("SubmitOrder, to Checkout")
  expect(diagram.textContent).toContain("AuthorizePayment.Error")
  expect(diagram.textContent?.match(/Checkout.Done, /gu)).toHaveLength(2)
  expect(element(host, ".ms-lesson-facts").textContent).toContain("invoke AuthorizePayment")
  expect(element(host, ".ms-lesson-facts").textContent).toContain("SubmitOrder [hasPositiveTotal]")
  expect(element(host, ".ms-lesson-facts").textContent).toContain("Checkout.Done [state.restart] ↻")
  const desk = await render(deployment)
  expect(desk.host.querySelectorAll(".ms-lesson-article [data-explorable]")).toHaveLength(2)
  expect(desk.host.querySelector(".ms-lesson-article .ms-eyebrow")).toBeNull()
  for (const id of ["browser-sessions", "standalone-starters", "task-role-binding", "worker-caller"])
    expect(desk.host.querySelector("h3#" + id)).not.toBeNull()
})

it("separates lesson navigation from live dispatch, refusal, retained cursors and reset after adoption", async () => {
  const { get, click, selected, outcome, seq, host } = await mount(call)
  expect(selected()).toBe("beat-1")
  expect(host.querySelector(".ms-lesson-controls")).toBeNull()
  click('[data-select-beat="beat-3"]')
  await expect.poll(selected).toBe("beat-3")
  expect(get(".ms-lesson-playground").getAttribute("href")).toBe("/playground?example=call-03")
  expect(get('[data-state-path="Idle"]').dataset.active).toBe("true")
  expect(get("#beat-3 .ms-lesson-note").textContent).toContain("Send Connect")
  expect(seq()).toBe("1")
  click('[data-action="Connect"]')
  await expect.poll(outcome).toBe("Handled")
  expect(selected()).toBe("beat-3")
  expect(seq()).toBe("2")
  expect(get('[data-state-path="Live"]').dataset.active).toBe("true")
  expect(get('[data-state-path="Idle"]').dataset.active).toBe("false")
  expect(get('[data-semantic-id="transition:Idle#0"]').textContent).toContain("Executed")
  expect(get(".ms-call").dataset.level).toBe("Live")
  expect(get("#beat-3 .ms-lesson-note").textContent).toContain("once more")
  expect(get('[data-exercise-beat="beat-3"]').dataset.passed).toBe("false")
  click('[data-action="Connect"]')
  await expect.poll(outcome).toBe("Refused")
  expect(seq()).toBe("2")
  expect(get("#beat-3 .ms-lesson-note").textContent).toContain("refused")
  expect(get('[data-exercise-beat="beat-3"]').dataset.passed).toBe("true")
  expect(host.querySelectorAll('[data-state-path][data-active="true"]')).toHaveLength(2)
  click("[data-next]")
  await expect.poll(selected).toBe("beat-4")
  expect(get('[data-exercise-beat="beat-3"]').dataset.passed).toBe("true")
  expect(seq()).toBe("1")
  click("[data-prev]")
  await expect.poll(selected).toBe("beat-3")
  expect(outcome()).toBe("Refused")
  click(".ms-lesson .ms-reset")
  await expect.poll(seq).toBe("1")
  expect(get('[data-exercise-beat="beat-3"]').dataset.passed).toBe("false")
  click('[data-jump="beat-8"]')
  await expect.poll(selected).toBe("beat-8")
  expect(get(".ms-lesson-playground").getAttribute("href")).toBe("/playground?example=call-08")
})

it("uses separate arrow keys for steps and roving tabs, copies the displayed diff and preserves the trace", async () => {
  const { click, key, host, get, selected, panel, outcome } = await mount(call)
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
  key('[data-select-beat="beat-1"]', "ArrowRight")
  await expect.poll(selected).toBe("beat-2")
  key("[data-next]", "ArrowRight")
  await expect.poll(selected).toBe("beat-3")
  click('[data-action="Connect"]')
  await expect.poll(outcome).toBe("Handled")
  click('[data-action="Connect"]')
  await expect.poll(outcome).toBe("Refused")
  const currentTab = '.ms-lesson-tabs [aria-selected="true"]'
  key(currentTab, "ArrowRight")
  await expect.poll(panel).toBe("Source")
  expect(selected()).toBe("beat-3")
  expect(get(currentTab).textContent).toBe("Source")
  expect(host.querySelectorAll('.ms-lesson-tabs [tabindex="0"]')).toHaveLength(1)
  expect(get(currentTab).getAttribute("aria-controls")).toBe(get(".ms-lesson-panel").id)
  const source = beat(call, 3)
  expect(host.querySelectorAll(".ms-lesson-source [data-changed]")).toHaveLength(source.changedLines.length)
  expect(get(".ms-lesson-source [data-changed] .ms-line-number").textContent).toContain("+")
  expect(host.querySelectorAll(".ms-lesson-source [data-highlight]").length).toBeGreaterThan(0)
  expect(get(".ms-lesson-source [data-token=keyword]").textContent).toBe("import")
  const lines = [...host.querySelectorAll(".ms-lesson-source .ms-source")].map((span) => span.textContent)
  expect(lines.join("\n")).toBe(source.sourceCode)
  click(".ms-lesson .ms-copy")
  await expect.poll(() => write.mock.calls.length).toBe(1)
  expect(write).toHaveBeenCalledWith(source.sourceCode)
  key(currentTab, "End")
  await expect.poll(panel).toBe("Evidence")
  expect(
    [...host.querySelectorAll(".ms-lesson-trace li")].map((li) => li.getAttribute("data-outcome")),
  ).toEqual(["Step", "Handled", "Refused"])
  expect(get(".ms-lesson-readouts").textContent).toContain("snapshot.at(Live)")
  expect(get(".ms-lesson-trace li:last-child").textContent).toContain("#2")
  key(currentTab, "Home")
  await expect.poll(panel).toBe("Topology")
  expect(get('[data-state-path="Live"]').dataset.active).toBe("true")
  key("[data-prev]", "ArrowLeft")
  await expect.poll(selected).toBe("beat-2")
})

async function expandImports(host: ParentNode) {
  for (const button of host.querySelectorAll<HTMLButtonElement>('.ms-import-fold[aria-expanded="false"]')) {
    button.click()
    await expect.poll(() => button.getAttribute("aria-expanded")).toBe("true")
  }
}

it("adopts the fixed family lab before the folded source and reports the real barrier", async () => {
  const { host, get, click } = await mount(lesson("multiplicity/fixed-families"))
  expect(host.querySelector(".ms-eyebrow, .ms-lesson, .ms-exercises")).toBeNull()
  expect(host.querySelectorAll("[data-explorable]")).toHaveLength(1)
  expect(get("#declare-and-run-batch > p + [data-explorable]").dataset.explorable).toBe("batchBarrierLab")
  expect(get(".ms-source-fold").hasAttribute("open")).toBe(false)
  expect(get("article").textContent).not.toMatch(/\*\*|\u2014/u)
  const primary = () =>
    host.querySelector<HTMLElement>('.ff-bar [data-emphasis="primary"]')?.dataset.command
  expect(primary()).toBeUndefined()
  click('[data-command="Toggle"]')
  await expect.poll(primary).toBe("Rearm")
  click('[data-command="Toggle"]')
  await expect.poll(primary).toBeUndefined()
  click('[data-command="Fail:billing"]')
  await expect.poll(() => get(".ff-badge").textContent).toContain("1/3 settled")
  click('[data-command="Done:auth"]')
  await expect.poll(() => get(".ff-badge").textContent).toContain("2/3 settled")
  click('[data-command="Die:search"]')
  await expect.poll(() => get(".ff-badge").textContent).toBe("Reviewed")
  expect(get(".ff-result").textContent).toContain('search: Exit.die("crash")')
  expect(get(".ff-trace").textContent).toContain("Checks.MemberDefect → Checks.Done → Reviewed")
  expect(primary()).toBe("Rearm")
  click('[data-command="Empty"]')
  await expect.poll(primary).toBe("Reset")
})

it("adopts both dynamic families labs without a stepper and copies every inline example", async () => {
  const item = lesson("multiplicity/dynamic-families")
  const { host, get, click } = await mount(item)
  expect(host.querySelector(".ms-lesson, .ms-exercises")).toBeNull()
  expect(host.querySelectorAll("[data-explorable]")).toHaveLength(2)
  expect(get(".df-count").textContent).toBe("Mounted 2 · Running 2 · Settled 0")
  expect(get(".df-armed").dataset.key).toBe("r-0@12000")
  const gamma = '[data-command="ToggleKey:gamma"]'
  expect(get(gamma).getAttribute("role")).toBe("switch")
  expect(get(gamma).getAttribute("aria-checked")).toBe("false")
  expect(get(".df-receipt").textContent).toContain("12s left (t = 12s)")
  click(gamma)
  await expect.poll(() => get(".df-count").textContent).toBe("Mounted 3 · Running 3 · Settled 0")
  expect(get(gamma).getAttribute("aria-checked")).toBe("true")
  expect(get(".df-read:last-child pre").textContent).toBe("Option.some(3 members)")
  click('[data-command="AddUrgent"]')
  await expect.poll(() => get(".df-armed").dataset.key).toBe("urgent-1@4000")
  expect(get(".df-count").textContent).toBe("Mounted 3 · Running 3 · Settled 0")
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
  const code = item.proseSections.flatMap(({ blocks }) => blocks.filter((block) => block._tag === "Code"))
  for (const [i, block] of code.entries()) {
    host.querySelectorAll<HTMLButtonElement>(".ms-prose .ms-copy")[i]!.click()
    await expect.poll(() => write.mock.calls.length).toBe(i + 1)
    expect(write).toHaveBeenLastCalledWith(block.code)
  }
})

it.each(catalog.lessons.filter((item) => item.beats.length))(
  "shows and copies each complete $title program with its excerpt markings",
  async (item) => {
    const { click, host, selected, panel } = await mount(item)
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
    click(item.bench ? ".ms-lesson-tabs button:nth-child(2)" : ".ms-lesson-preview button")
    await expect.poll(panel).toBe("Source")
    for (const [index, frame] of item.beats.entries()) {
      if (item.bench) click('[data-select-beat="' + frame.id + '"]')
      else if (index) click("[data-next]")
      await expect.poll(selected).toBe(frame.id)
      const program = catalog.getPlaygroundExample(frame.playgroundExampleId)!.sourceCode
      await expandImports(host)
      const lines = [...host.querySelectorAll(".ms-lesson-panel[data-panel=Source] .ms-code-line")]
      const source = (line: Element) => element(line, ".ms-source").textContent
      expect(lines.map(source).join("\n")).toBe(program)
      const excerpt = frame.sourceCode.split("\n")
      for (const [attr, numbers] of [
        ["data-highlight", frame.highlightLines.map((span) => span.startLine)],
        ["data-changed", frame.changedLines],
      ] as const) {
        const expected = excerpt.filter((_, i) => numbers.includes(i + 1))
        expect(lines.filter((line) => line.hasAttribute(attr)).map(source)).toEqual(expected)
      }
      click(".ms-lesson .ms-copy")
      await expect.poll(() => write.mock.calls.length).toBe(index + 1)
      expect(write).toHaveBeenLastCalledWith(program)
    }
  },
)

it("keeps a hub with no beats in the lesson layout without mounting a stage", async () => {
  const { host } = await render(lesson("run-and-observe/choose-an-engine"))
  expect(host.querySelectorAll(".ms-lesson-body > .ms-lesson-prose [data-explorable]")).toHaveLength(2)
  expect(host.querySelector(".ms-lesson-stage")).toBeNull()
  expect(element(host, "#idempotency a[href*='playground']").getAttribute("href")).toBe(
    "/playground?example=choose-an-engine-01",
  )
})

it("returns from a source-only beat to the next chart's topology", async () => {
  const { chart, createRuntime, ...source } = beat(call, 1)
  expect(chart && createRuntime).toBeDefined()
  const { panel, click } = await mount({ ...call, beats: [source, beat(call, 2)] })
  expect(panel()).toBe("Source")
  click("[data-next]")
  await expect.poll(panel).toBe("Topology")
})

it("adopts explicit beat fragments without advancing the simulator on scroll", async () => {
  window.history.replaceState(null, "", "/docs/start/getting-started#beat-3")
  const { selected, seq, click } = await mount(call)
  await expect.poll(selected).toBe("beat-3")
  click('[data-action="Connect"]')
  await expect.poll(seq).toBe("2")
  window.dispatchEvent(new Event("scroll"))
  expect(selected()).toBe("beat-3")
  window.history.replaceState(null, "", "#beat-6")
  window.dispatchEvent(new Event("hashchange"))
  await expect.poll(selected).toBe("beat-6")
  expect(seq()).toBe("1")
})

it("opens the standalone Ticket from the hub without a lesson beat or source token map", async () => {
  const browser = createBrowserCatalog()
  await browser.loader(
    SiteRoute.DocsLesson({ params: { section: "understand", slug: "core-concepts" } }),
  )?.()
  const item = browser.catalog.getLesson("understand/concepts")!
  expect(item).toBe(lesson("understand/concepts"))
  expect(browser.catalog.sourceIdentities).toEqual({})
  expect(browser.catalog.getPlaygroundExample("ticket")?.sourceCode).toContain("class Working")
  const { host } = await render(item)
  expect(host.querySelector(".ms-lesson")).toBeNull()
  expect(element(host, "#runtimes p:last-child a").getAttribute("href")).toBe("/playground?example=ticket")
})

it("hydrates supervision and switches from a parked root to another outcome without reset", async () => {
  const slug = "required-and-optional-defect-dispositions"
  const browser = createBrowserCatalog()
  await browser.loader(SiteRoute.DocsLesson({ params: { section: "supervision", slug } }))?.()
  const item = browser.catalog.getLesson("supervision/" + slug)!
  expect(item).toBe(lesson("supervision/" + slug))
  const { host, click, get } = await mount(item, browser.catalog)
  expect(host.querySelector(".ms-lesson-stage, .ms-exercises, .ms-eyebrow")).toBeNull()
  const panel = '[data-explorable="defect-dispositions"] '
  const choose = (key: string) => click(panel + '[data-command="' + key + '"]')
  const status = () => get(panel + '[role="status"]').textContent
  await expect.poll(status).toContain("Running · Publishing")
  choose("unhandled")
  choose("index")
  await expect.poll(status).toContain("InstanceParked")
  expect(get(panel + "a").getAttribute("href")).toBe("/docs/operations/incidents-and-parking")
  choose("fail")
  await expect.poll(status).toContain("Running · Blocked")
  choose("parallel")
  choose("publish")
  await expect.poll(status).toContain("exactHits: 1 · scopeHits: 0")
  choose("reset")
  await expect.poll(status).toContain("exactHits: 0 · scopeHits: 0")
  expect(get(panel + '[aria-pressed="true"]').getAttribute("data-command")).toBe("parallel")
})

it("hydrates the Activity.Done comparison in place and preserves the selected simulator", async () => {
  const browser = createBrowserCatalog()
  await browser.loader(
    SiteRoute.DocsLesson({ params: { section: "side-effects", slug: "activity-done" } }),
  )?.()
  const item = browser.catalog.getLesson("side-effects/activity-done")!
  expect(item).toBe(lesson("side-effects/activity-done"))
  const { host, click, get } = await mount(item, browser.catalog)
  expect(host.querySelector(".ms-lesson-stage, .ms-exercises")).toBeNull()
  const links = Array.from(host.querySelectorAll<HTMLAnchorElement>(".ms-prose a"), (link) => link.pathname)
  expect(links).toHaveLength(4)
  expect(links).toContain("/docs/side-effects/activities-and-invoke")
  expect(host.querySelectorAll(".ms-source-fold:not([open])")).toHaveLength(2)
  const paths = catalog.lessons.map(({ sectionId, slug }) => "/docs/" + sectionId + "/" + slug)
  for (const link of links) expect(paths).toContain(link)
  const panel = '[data-explorable="activity-done-modes"] '
  const button = (id: string) => panel + '[data-command="' + id + '"]'
  const status = () => get(panel + '[role="status"]').textContent
  expect(get(button("recheck")).textContent).toBe("Send Recheck")
  expect(get(panel + "pre").textContent).toContain("on(Recheck, Checking).reenter()")
  expect(get(button("replay")).hasAttribute("disabled")).toBe(true)
  click(button("resolve"))
  await expect.poll(status).toContain("Cleared without re-entry")
  expect(status()).toContain("ReviewOrder.Done · seq 1 → 2")
  expect(get(button("resolve")).textContent).toBe("Resolve current")
  expect(get(panel + ".ad-mount").textContent).toContain("Cleared · 0 mounted")
  expect(get(button("resolve")).hasAttribute("disabled")).toBe(true)
  click(button("replay"))
  await expect.poll(status).toContain("Stale · NotArmed")
  click(button("transition"))
  click(button("recheck"))
  await expect.poll(status).toContain("Recheck · seq 1 → 2")
  expect(status()).toContain("via Recheck")
  click(button("resolve"))
  await expect.poll(status).toContain("Exited Checking")
  expect(get(panel + ".ad-mount").textContent).toContain("Exited")
  click(button("reenter"))
  await expect.poll(() => get(button("reenter")).getAttribute("aria-pressed")).toBe("true")
  click(button("resolve"))
  await expect.poll(status).toContain("armed fresh ref")
  click(button("replay"))
  await expect.poll(status).toContain("Stale · Superseded")
  click(button("targetless"))
  await expect.poll(status).toContain("Stale · NotArmed")
})

it("compares send outcomes and switches Receiver states without a reset", async () => {
  const item = lesson("understand/events-selection-and-refusal")
  expect(item).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const { click, get, host } = await mount(item)
  const scope = '[data-explorable="events-selection"] '
  const button = (id: string) => scope + '[data-command="' + id + '"]'
  const status = () => get(scope + '[role="status"]').textContent
  const act = async (id: string, expected: string) => {
    click(button(id))
    await expect.poll(status).toContain(expected)
  }
  expect(host.querySelector(".ms-lesson-stage, .ms-exercises, .ms-source-fold[open]")).toBeNull()
  expect(get(button("Listening")).getAttribute("aria-pressed")).toBe("true")
  await act("Return", "EventRefused")
  expect(get(scope + ".cc-body h3").textContent).toBe("Candidate walk · Return")
  expect(status()).toContain("#1 unchanged")
  expect(status()).toContain("Unhandled")
  await act("Probe", "Microstep 2 · InternalAudit")
  click(button("local"))
  await expect.poll(() => get(button("local")).getAttribute("aria-pressed")).toBe("false")
  await act("Probe", "Listening → Routed")
  await act("Return", "Routed → Listening")
  click(button("fallback"))
  await act("Probe", "No winner")
  await act("Bad", 'field: "note"')
  expect(get(scope + ".cc-body h3").textContent).toBe("Admission stop · Probe")
  await act("InternalAudit", "Gate 1")
  expect(get(scope + ".cc-body h3").textContent).toBe("Admission stop · InternalAudit")
  expect(get(scope + ".cc-body:last-child h3").textContent).toBe("Caller results · raw engine.send")
  expect(get(scope + ".es-caption").textContent).toBe("TypeScript rejects this tag on typed handles.")
  for (const list of [".es-walk", ".es-results"]) {
    expect(get(scope + list).textContent).toContain("EventTagMustBelongToChartAlphabet")
    expect(get(scope + list + " wbr")).toBeTruthy()
  }
  await act("Bogus", "Bogus")
  await act("Close", "Listening → Closed")
  expect(host.querySelector(scope + ".es-caption")).toBeNull()
  await act("Return", "AlreadyTerminal")
  expect(get(scope + ".cc-body h3").textContent).toBe("Admission stop · Return")
  expect(status()).toContain("InstanceEnded")
  await act("Routed", "Listening → Routed")
  await act("Reset", "Ready")
  expect(get(scope + ".cc-status").textContent).toContain("Snapshot #1")
  for (const id of ["local", "fallback", "Listening"])
    expect(get(button(id)).getAttribute("aria-pressed")).toBe("true")
})

it("hydrates Query.fn on the initial shipment and keeps arguments separate from the sealed record", async () => {
  const { host, click, get } = await mount(lesson("data-and-queries/query-fn"))
  expect(host.querySelector(".ms-eyebrow, .ms-lesson")).toBeNull()
  expect(host.querySelectorAll("[data-explorable]")).toHaveLength(1)
  const command = (id: string) => click('.qf-instrument [data-command="' + id + '"]')
  const read = () => get(".qf-live").textContent
  const status = () => get(".qf-status").textContent
  function edit(type: string, value: string) {
    const input = get(".qf-params input[type=" + type + "]") as HTMLInputElement
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  expect(read()).toContain('buildSealRecord("Air Express")')
  expect(host.querySelectorAll(".ms-source-fold")).toHaveLength(1)
  expect(host.querySelectorAll(".ms-prose section > figure")).toHaveLength(2)
  expect(get("#live-explorable > figure + .qf-instrument")).toBeTruthy()
  expect(get(".qf-presets button").getAttribute("aria-pressed")).toBe("true")
  expect(get("[data-command=Seal]").textContent).toContain("≤ 10 kg")
  edit("text", "   ")
  await expect.poll(() => get("[data-command=Seal]").hasAttribute("disabled")).toBe(true)
  edit("text", "Pacific")
  await expect.poll(read).toContain('buildSealRecord("Pacific")')
  expect(get(".qf-presets button").getAttribute("aria-pressed")).toBe("false")
  expect(status()).toBe("Snapshot #1Initial")
  command("AddItem")
  await expect.poll(status).toBe("Snapshot #2Handled")
  command("AddItem")
  await expect.poll(read).toContain("Option.some(false)")
  command("Seal")
  await expect.poll(status).toBe("Snapshot #3Refused: fitsCarrierLimit returned false")
  edit("range", "15")
  await expect.poll(read).toContain("fitsCarrierLimit(15)Option.some(true)")
  command("Seal")
  await expect.poll(status).toBe("Snapshot #4Handled")
  expect(read()).toContain("Option.none()")
  command("optional")
  await expect.poll(read).toContain("grossKg: Option.none()")
  click(".qf-presets button:last-child")
  await expect.poll(read).toContain('warehouseHeadroom("Ground", 25)')
  expect(get(".qf-states").textContent).toContain("Pacific (4 items, 11.5 kg)")
  command("invalid")
  await expect.poll(read).toContain('StrictReadMustBeProvablyActive<"Packing", "perspective">')
  expect(read()).toContain("Not evaluated")
  expect(read()).toContain("ShipmentChart.at(Warehouse).select(...) · Compile-time error")
  expect(read()).not.toContain("Selection.option")
  expect(get(".qf-presets button:last-child").getAttribute("aria-pressed")).toBe("true")
  command("Dispatch")
  await expect.poll(status).toBe("Snapshot #5Handled")
  command("optional")
  await expect.poll(read).toContain('warehouseHeadroom("Ground", 25)Option.none()')
  command("strict")
  await expect.poll(read).toContain('buildSealRecord("Ground")Option.none()')
  command("Reset")
  await expect.poll(status).toBe("Snapshot #1Initial")
  expect(read()).toContain('buildSealRecord("Air Express")')
})

it("hydrates one invoice and changes query anchors without resetting the live draft", async () => {
  const { click, get, host } = await mount(lesson("data-and-queries/query-gen"))
  expect(host.querySelector(".ms-eyebrow")).toBeNull()
  expect(host.querySelectorAll(".ms-source-fold")).toHaveLength(1)
  expect(get(".ms-source-fold").hasAttribute("open")).toBe(false)
  expect(get(".ms-source-fold summary").textContent).toContain("invoice-query-gen.ts")
  expect(get('[data-query="canApprove"]').textContent).toBe("canApprove guard + selection")
  expect(get(".qg-channels dd code").textContent).toBe("Invoice | Drafting")
  expect(get(".qg-verdict [aria-hidden=true]").textContent).toBe("✓")
  const witness = get('#inactive-sibling-reads [data-line="11"] [data-token="comment"]')
  expect(witness.querySelector("wbr")).not.toBeNull()
  expect(witness.textContent).toBe(
    "// export const illegal = InvoiceChart.at(Drafting).select(blockedReason)",
  )
  const command = (id: string) => click('.qg-bar [data-command="' + id + '"]')
  const status = () => get(".qg-status").textContent
  const read = () => get(".qg-verdict").textContent
  expect(read()).toContain("Option.some(true)")
  command("AddLine")
  await expect.poll(status).toContain("Snapshot #2")
  command("AddLine")
  await expect.poll(read).toContain("Option.some(false)")
  command("Approve")
  await expect.poll(status).toContain("Snapshot #3 Refused: canApprove returned false")
  click('[data-query="blockedReason"]')
  await expect.poll(read).toContain('StrictReadMustBeProvablyActive<"Blocked", "perspective">')
  click('[data-anchor="Blocked"]')
  await expect.poll(read).toContain("Option.none()")
  command("Hold")
  await expect.poll(read).toContain('Option.some("Missing PO")')
  click('[data-query="nextDraftTotals"]')
  await expect.poll(read).toContain("Resume Drafting (or Reset) and click AddLine")
  expect(get(".qg-verdict [aria-hidden=true]").textContent).toBe("✕")
  click('[data-query="reviewStatus"]')
  await expect.poll(read).toContain("Blocked branch ran")
  click('[data-anchor="Reviewing"]')
  await expect.poll(read).toContain("at(Reviewing)")
  command("Resume")
  await expect.poll(read).toContain("Drafting branch ran")
  command("Approve")
  await expect.poll(status).toContain("Snapshot #6 Handled")
  expect(get(".qg-tree").textContent).toContain("INV-204 (Maya): $450 across 2 lines")
  click('[data-query="nextDraftTotals"]')
  await expect.poll(read).toContain("QueryEventMustMatchTrigger")
  expect(read()).toContain("Reset and click AddLine")
  command("Reset")
  await expect.poll(status).toContain("Snapshot #1 Initial")
  expect(read()).toContain("Option.some(true)")
})

it("keeps the type check and live read separate as the ticket and query change", async () => {
  const { click, get } = await mount(lesson("understand/concepts"))
  const scope = '[data-explorable="typestate"] '
  const command = (id: string) => click(scope + '[data-command="' + id + '"]')
  const status = () => get(scope + ".cc-body:last-child .cc-status").textContent
  expect(status()).toContain("Live snapshot #1Option.none()")
  command("optional")
  await expect.poll(status).toContain('Live snapshot #1Option.some({ id: "42", who: Option.none() })')
  command("Assign")
  await expect.poll(status).toContain('Live snapshot #2Option.some({ id: "42", who: Option.some("Sam") })')
  command("rejected")
  await expect
    .poll(status)
    .toContain('StrictReadMustBeProvablyActive<"Paused", "perspective">Live snapshot #2Not evaluated')
  command("strict")
  await expect.poll(status).toContain('Live snapshot #2Option.some({ id: "42", who: "Sam" })')
  command("Pause")
  await expect.poll(status).toContain("Live snapshot #3Option.none()")
  command("optional")
  await expect.poll(status).toContain("Live snapshot #3Option.none()")
  command("Resume")
  await expect.poll(status).toContain('Live snapshot #4Option.some({ id: "42", who: Option.some("Sam") })')
  command("Resolve")
  await expect.poll(status).toContain("Live snapshot #5Option.none()")
  command("Reset")
  await expect.poll(status).toContain("Live snapshot #1Option.none()")
})

it("starts with a complete Submit and keeps the failed attempt separate from the observer snapshot", async () => {
  const { click, get, host } = await mount(lesson("understand/concepts"))
  const scope = '[data-explorable="macrostep"] '
  const submit = scope + '[data-command="Submit"]'
  const output = () => get(scope + ".cc-status").textContent
  expect(get(submit).hasAttribute("disabled")).toBe(true)
  expect(output()).toContain("Snapshot #2 (Queued)")
  expect(host.querySelectorAll(scope + ".cc-microsteps button")).toHaveLength(3)
  click(scope + '[data-command="inject"]')
  await expect.poll(output).toBe("Snapshot #1 (Draft)0 new snapshots")
  expect(host.querySelectorAll(scope + "[data-rollback=undone]")).toHaveLength(2)
  expect(get(scope + "[data-rollback=guard]").textContent).toContain("× Guard threw")
  click(scope + '[data-command="Reset"]')
  await expect.poll(output).toBe("Snapshot #1 (Draft)")
  expect(get(submit).hasAttribute("disabled")).toBe(false)
  click(submit)
  await expect.poll(output).toContain("Snapshot #2 (Queued)")
})

it("opens with live work and only advances the clock for an armed reminder", async () => {
  const { click, get } = await mount(lesson("understand/concepts"))
  const scope = '[data-explorable="work-and-resources"] '
  const command = (id: string) => click(scope + '[data-command="' + id + '"]')
  const disabled = () =>
    ["Advance +2s", "Advance +3s"].map((id) =>
      get(scope + '[data-command="' + id + '"]').hasAttribute("disabled"),
    )
  const work = () => get(scope + ".cc-work").textContent
  expect(work()).toContain("Running")
  expect(work()).toContain("Armed · 5.0s left")
  expect(disabled()).toEqual([false, false])
  command("Advance +2s")
  await expect.poll(work).toContain("Armed · 3.0s left")
  command("Pause")
  await expect.poll(disabled).toEqual([true, true])
  command("Ticket")
  await expect.poll(disabled).toEqual([false, false])
  command("Advance +3s")
  await expect.poll(work).toContain("Reminder.Done")
  expect(disabled()).toEqual([true, true])
})

it("links the versioning hub directly to the runnable migration example", async () => {
  const { host } = await render(lesson("versioning-and-migrations/overview"))
  expect(host.querySelector(".ms-lesson-stage")).toBeNull()
  expect(host.querySelectorAll('article a[href="/playground?example=migration-commit-01"]')).toHaveLength(1)
  expect(host.querySelectorAll("article [data-explorable]")).toHaveLength(2)
})

it("loads only the requested lesson for section, lesson and example links", async () => {
  const browser = createBrowserCatalog()
  expect(browser.catalog.lessons.every((item) => !item.beats[0]?.chart)).toBe(true)
  const route = SiteRoute.DocsSection({ params: { section: "start" } })
  await browser.loader(route)?.()
  expect(browser.loader(route)).toBeUndefined()
  expect(browser.catalog.lessons.filter((item) => item.beats[0]?.chart)).toEqual([call])
  await browser.loader(SiteRoute.Playground({ search: { example: "strict-read" } }))?.()
  expect(browser.catalog.getPlaygroundExample("strict-read")?.sourceCode).toContain("Query.option")
  await browser.loader(SiteRoute.Playground({ search: { example: "resource-boundaries-01" } }))?.()
  expect(browser.catalog.getPlaygroundExample("resource-boundaries-01")?.sourceCode).toContain(
    "ThreadChart",
  )
  await browser.loader(SiteRoute.Playground({ search: { example: "choose-an-engine-01" } }))?.()
  expect(browser.catalog.getPlaygroundExample("choose-an-engine-01")?.sourceCode).toContain("ThreadChart")
  for (const item of catalog.lessons) {
    await browser.loader(SiteRoute.DocsLesson({ params: { section: item.sectionId, slug: item.slug } }))?.()
    expect(browser.catalog.getLesson(item.id)).toBe(item)
  }
  for (const example of ["recovery-readiness-01", "migration-commit-01"]) {
    await browser.loader(SiteRoute.Playground({ search: { example } }))?.()
    expect(browser.catalog.getPlaygroundExample(example)).toEqual(catalog.getPlaygroundExample(example))
  }
  expect(browser.catalog.playgroundExamples).toEqual(catalog.playgroundExamples)
})

it.each([[checkout, "submit", "Authorizing"]] as const)(
  "shares the running instance across readings of the same chart in $0.title",
  async (item, action, state) => {
    const { get, click, selected } = await mount(item)
    click('[data-action="' + action + '"]')
    const paths = () => get(".ms-lesson-configuration .ms-lesson-paths").textContent
    await expect.poll(paths).toContain(state)
    click('[data-select-beat="beat-' + item.beats.length + '"]')
    await expect.poll(selected).toBe("beat-" + item.beats.length)
    expect(paths()).toContain(state)
    click(".ms-lesson .ms-reset")
    await expect.poll(paths).not.toContain(state)
  },
)

it.each([[checkout, "reenter", "501"]] as const)(
  "retains mutually exclusive exercise results until reset in $0.title",
  async (item, first, second) => {
    const { host, click, selected } = await mount(item)
    const passes = () => host.querySelectorAll('.ms-exercises [data-passed="true"]').length
    click('[data-action="' + first + '"]')
    await expect.poll(passes).toBe(1)
    click("[data-next]")
    await expect.poll(selected).toBe("beat-2")
    click('[data-action="' + second + '"]')
    await expect.poll(passes).toBe(2)
    click(".ms-lesson .ms-reset")
    await expect.poll(passes).toBe(0)
  },
)

it("keeps every syntax pigment legible on inserted source lines in both polarities", () => {
  for (const colors of Object.values(siteTokens)) {
    const syntax = Object.entries(colors).filter(([name]) => name.startsWith("syn-"))
    expect(syntax.length).toBeGreaterThan(0)
    for (const [, pigment] of syntax) {
      for (const vision of visions)
        expect(contrastRatio(pigment, colors["ok-soft"], vision)).toBeGreaterThanOrEqual(4.5)
    }
  }
})

it("follows the machine with its data, its stuck order, its secrets, two decisions, four measurements and the starting points", async () => {
  const page = await Effect.runPromise(
    HtmlServer.renderToHtml(SiteApp, { catalog, initialRoute: SiteRoute.Home() }),
  )
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  host.innerHTML = page.html
  expect(element(host, ".ms-hero h1").textContent).toBe("Your TypeScript is the spec.")
  expect(element(host, '.ms-primary[href="/docs/start/getting-started"]').textContent).toBe(
    "Start Tutorial →",
  )
  expect(element(host, ".ms-install code").textContent).toBe("pnpm add effect @radiantops/motive")
  // Beside each install command, the same offer for a reader whose agent does the reading.
  for (const place of [".ms-hero-actions", ".ms-start"])
    expect([...host.querySelectorAll(place + " .ms-install")].map((button) => button.textContent)).toEqual([
      "pnpm add effect @radiantops/motive",
      "Copy instructions for your agent",
    ])
  expect(host.querySelectorAll("motive-machine .ms-floor")).toHaveLength(4)
  expect([...host.querySelectorAll(".ms-floor h2")].map((title) => title.textContent)).toEqual([
    "Composable state machines, checked by TypeScript.",
    "Timers, activities, and fair resource scheduling.",
    "Atomic commits and crash recovery.",
  ])
  expect([...host.querySelectorAll(".ms-beat h2")].map((title) => title.textContent)).toEqual([
    "Data lives on the state that owns it.",
    "Every outcome handled. Still stuck.",
    "Save the key, not the secret.",
    "Same machine. You choose what it survives.",
    "Fast in memory. Delta writes in Postgres.",
    "Swap one Layer. Your app stays put.",
    "Start building.",
  ])
  expect([...host.querySelectorAll(".ms-metric-value")].map((value) => value.textContent)).toEqual([
    "11.3 µs",
    "708 B",
    "10,000",
    "4",
  ])
  expect([...host.querySelectorAll(".ms-engine-list code")].map((name) => name.textContent)).toEqual([
    "StatechartEngine.layerMemory",
    "BrowserStatechartEngine.layer",
    'ClusterStatechartEngine.layerSingle({ runnerStorage: "sql", shardingConfig })',
  ])
  const home = element(host, ".ms-home").textContent!
  expect(home).toContain("78,000 transitions a second on one thread, measured on a two-state counter")
  expect(home).toContain("raised the limit from 4,096 to 20,000")
  expect(home).toContain("four SQL writes to add, restart, or finish one activity at every size")
  expect(element(host, ".ms-speed a").getAttribute("href")).toBe(
    "https://github.com/Radiant-Apps/motive/blob/main/packages/motive-cluster/proof/Scale.ts",
  )
  expect(element(host, '[data-floor="3"]').textContent).toContain(
    "Committed activity outcomes never re-run; work whose outcome was lost before commit retries under a stable idempotency key so external writes stay safe to deduplicate.",
  )
  expect(home).toContain(
    "With shared PostgreSQL, another runner takes over automatically when the shard lease expires",
  )
  expect(element(host, '.ms-engine-list [data-engine="cluster"] a').getAttribute("href")).toBe(
    "/docs/deployment/overview#single-sqlclient-architecture",
  )
  expect(home).toContain("a browser worker, a SQLite file, or a live Postgres cluster")
  expect(home).toContain(
    "surfacing broken invariants and opt-in deadlock or liveness failures before production",
  )
  expect(home).toContain("explore bounded interleavings of your events, timers, and outcomes")
  expect(home).toContain("When you need Docker, Fly.io, or AWS ECS + RDS, swap one")
  expect(home).not.toMatch(/[\u2013\u2014]|statecharts?\b/u)
  // The press runs on without the visitor, and never asks them to leave.
  expect(host.textContent).not.toMatch(/close this tab|come back/iu)
  expect(
    [...host.querySelectorAll('[data-floor="3"] .ms-readout dt')].map((name) => name.textContent),
  ).toEqual(["Worker", "Stamp", "Effect count", "IndexedDB"])
  // Every control the machine binds is in the server's HTML, so nothing shifts when it mounts.
  expect(
    [...host.querySelectorAll<HTMLElement>("motive-machine [data-do]")].map((node) => node.dataset.do),
  ).toEqual(["source", "drop", "drop5", "flip", "snap", "recurse", "turn", "supply", "power"])
  expect(
    [...host.querySelectorAll("[data-policy]")].map((node) => node.getAttribute("aria-pressed")),
  ).toEqual(["true", "false", "false", "false"])
  expect([...host.querySelectorAll("[data-policy]")].map((node) => node.textContent)).toEqual([
    "FIFO",
    "Priority",
    "Bounded",
    "WFQ",
  ])
  // Each instruction stands in its floor's layer, which the page's scrolling never moves.
  expect(
    [...host.querySelectorAll<HTMLElement>("[data-cues]")].map((layer) =>
      [...layer.querySelectorAll<HTMLElement>("[data-cue]")].map((node) => node.dataset.cue),
    ),
  ).toEqual([["drop", "flip"], ["socket", "well"], ["dial", "supply"], ["power"]])
  expect(host.querySelector(".ms-side :is([data-do], [data-policy])")).toBeNull()
  const live = element(host, ".ms-hero-actions .ms-live")
  expect(element(live, ".ms-invite").textContent).toBe("Watch live TypeScript")
  expect(live.querySelector(".ms-latest")).toBeNull()
  for (const excerpt of host.querySelectorAll(".ms-excerpt pre"))
    expect(excerpt.getAttribute("tabindex")).toBe("0")
  expect(element(host, "#" + live.getAttribute("aria-describedby")).textContent).toBe("Loading machine")
  expect(live.getAttribute("aria-expanded")).toBe("false")
  expect(element(host, ".ms-header .ms-wordmark").textContent).toBe("Motive by RadiantOps")
  // The page is static files. It asks for no cluster host and draws no chart.
  expect(host.querySelector(".ms-instrument, [data-hero-runtime-bar], [data-iae]")).toBeNull()
  expect([...host.querySelectorAll(".ms-start a")].map((a) => a.getAttribute("href"))).toEqual([
    "/docs/start/getting-started",
    "/docs/start/crash-course",
    "/playground",
    "/workbench",
  ])
  expect(element(host, '.ms-hero a[href="/playground"]').textContent).toBe("Playground")
})

it("keeps parallel-region wire data in Evidence and separates Reset from Reset demo", async () => {
  const { get, click, selected, panel } = await mount(lesson("state-modeling/parallel-states"))
  click('[data-select-beat="beat-3"]')
  await expect.poll(selected).toBe("beat-3")
  expect(get(".ms-lesson-readouts dd").textContent).toBe("{ Door, Payment }")
  expect(get('[data-action="Reset"]').textContent).toBe("Reset")
  expect(get(".ms-lesson-status .ms-reset").textContent).toBe("Reset demo")
  click(".ms-lesson-tabs button:last-child")
  await expect.poll(panel).toBe("Evidence")
  expect(get(".ms-lesson-readouts dd").textContent).toBe(
    '{"Door":{"_tag":"Door"},"Payment":{"_tag":"Payment"}}',
  )
})

it("matches every static Reset row against the live parallel locker", async () => {
  const { get, click, selected, seq, host } = await mount(lesson("state-modeling/parallel-states"))
  expect(selected()).toBe("beat-3")
  expect(host.querySelector(".ps-channel [role=switch]")).toBeNull()
  expect(host.querySelectorAll('[data-action="Reset"]')).toHaveLength(1)
  const rows = host.querySelectorAll("#test-the-topology tbody tr")
  expect(rows).toHaveLength(4)
  const checked = () => host.querySelectorAll(".ms-exercises [data-passed=true]").length
  const reset = '[data-action="Reset"]'
  for (const [i, [position, events, exits, winners, entries]] of (
    [
      [
        "Open / Paid",
        ["OpenDoor", "Pay"],
        "Payment.Paid, Door.Open",
        "Door.Open, Payment.Paid",
        "Door.Closed, Payment.Unpaid",
      ],
      ["Open / Unpaid", ["OpenDoor"], "Door.Open", "Door.Open", "Door.Closed"],
      ["Closed / Paid", ["Pay"], "Payment.Paid", "Payment.Paid", "Payment.Unpaid"],
      ["Closed / Unpaid", [], "None", "None", "None"],
    ] as const
  ).entries()) {
    for (const event of events) {
      const before = Number(seq())
      click('[data-action="' + event + '"]')
      await expect.poll(seq).toBe(String(before + 1))
    }
    const before = Number(seq())
    const outcome = events.length ? "Handled" : "Refused"
    expect(get(reset).dataset.refused).toBe(String(!events.length))
    click(reset)
    await expect.poll(() => get(".ps-commit [data-outcome]").dataset.outcome).toBe(outcome)
    expect(Number(seq())).toBe(before + Number(events.length > 0))
    expect(get(reset).dataset.refused).toBe("true")
    expect([...host.querySelectorAll(".ps-phases dd")].map((node) => node.textContent)).toEqual([
      exits,
      winners,
      entries,
    ])
    expect([...rows[i]!.querySelectorAll("td")].map((node) => node.textContent)).toEqual([
      position,
      winners,
      exits,
      outcome + " · seq +" + (Number(seq()) - before),
    ])
    const current = seq()
    click(".ms-lesson-tabs button:last-child")
    await expect
      .poll(() => get(".ms-lesson-trace-head").textContent)
      .toBe("#" + current + "Reset" + outcome)
    click(".ms-lesson-tabs button:first-child")
    await expect.poll(seq).toBe(current)
  }
  expect(checked()).toBe(2)
  click(".ms-lesson-status .ms-reset")
  await expect.poll(checked).toBe(0)
  expect(seq()).toBe("1")
})

it("highlights the actual flat rule and compares a third switch", async () => {
  const { get, click, selected } = await mount(lesson("state-modeling/parallel-states"))
  click("#beat-1")
  await expect.poll(selected).toBe("beat-1")
  expect(get("[data-action=CloseDoor]").hasAttribute("disabled")).toBe(true)
  expect(get("[data-action=Refund]").hasAttribute("disabled")).toBe(true)
  for (const [event, source] of [
    ["OpenDoor", "ClosedUnpaid"],
    ["Pay", "OpenUnpaid"],
    ["CloseDoor", "OpenPaid"],
    ["OpenDoor", "ClosedPaid"],
  ]) {
    click('[data-action="' + event + '"]')
    await expect.poll(() => get(".ps-copies [data-won=true] span").textContent).toBe(source)
  }
  expect(get("[data-action=OpenDoor]").hasAttribute("disabled")).toBe(true)
  expect(get("[data-action=Pay]").hasAttribute("disabled")).toBe(true)
  expect(get(".ps-counts").textContent).toBe("Flat4 leaves, 8 rulesParallel4 leaves, 4 rules")
  click("[data-command=Latch]")
  await expect
    .poll(() => get(".ps-counts").textContent)
    .toBe("Flat8 leaves, 24 rulesParallel6 leaves, 6 rules")
  expect(get(".ps-multiplier strong").textContent).toBe("Door × Payment × Latch")
  expect(get("[data-command=Latch]").textContent).toBe("✓ Latch (Unlocked / Locked)")
  click("[data-command=Latch]")
  await expect.poll(() => get(".ps-multiplier strong").textContent).toBe("Door × Payment")
  expect(get("[data-command=Latch]").textContent).toBe("+ Latch (Unlocked / Locked)")
})

it.each(["Settle", "Decline"] as const)(
  "waits for both regional Exits with %s in either order",
  async (payment) => {
    const { get, click } = await mount(lesson("state-modeling/parallel-states"))
    const read = () => get(".ps-results").textContent
    for (const [first, last] of [
      ["Collect", payment],
      [payment, "Collect"],
    ]) {
      click("[data-command=" + first + "]")
      await expect.poll(read).toContain("seq 2 · Fulfilling · Running")
      click("[data-command=" + last + "]")
      await expect
        .poll(read)
        .toContain(
          "seq 3 · State.done(Fulfilling) → " + (payment === "Settle" ? "Completed" : "NeedsReview"),
        )
      expect(read()).toContain("Door: Exit.succeed(undefined)")
      expect(read()).toContain(
        payment === "Settle" ? "Payment: Exit.succeed(undefined)" : 'Payment: Exit.fail("card_declined")',
      )
      expect(get("[data-explorable=settlement] .ps-leaf").textContent).toBe("Collected")
      click("[data-explorable=settlement] [data-command=restart]")
      await expect.poll(read).toContain("seq 1")
    }
  },
)

it("shows the timer generation in Topology and keeps the complete occurrence in Evidence", async () => {
  const { get, click, selected, panel, seq } = await mount(lesson("completion-and-history/deep-history"))
  click("[data-next]")
  await expect.poll(selected).toBe("beat-2")
  for (const action of ["Resume", "EditWorkspace", "BeginEditing"]) {
    const last = seq()
    click('[data-action="' + action + '"]')
    await expect.poll(seq).not.toBe(last)
  }
  expect(get(".ms-lesson-readouts").textContent).toContain("Autosave · gen 4")
  click(".ms-lesson-tabs button:last-child")
  await expect.poll(panel).toBe("Evidence")
  expect(get(".ms-lesson-readouts").textContent).toContain('["Ref/v1","Editor"')
})

it("labels complete checkout runs separately from individual sends and names timer occurrences", async () => {
  const { host } = await render(checkout)
  const labels = Array.from(host.querySelectorAll(".ms-lesson-actions button"), (b) => b.textContent)
  expect(labels).toContain("Run $42")
  expect(labels).toContain("Submit $42")
  expect(labels).not.toContain("$42")
  const timers = await render(lesson("time/restart-and-cancel"))
  expect(element(timers.host, ".ms-prose").textContent).toContain(
    ".restart(Reminder) or .cancel(Expiration)",
  )
})

it.each(["story", "hub", "reference", "explorer"] as const)(
  "adopts the %s layout with one stage, prose in reading order and intact pagination",
  async (pageLayout) => {
    const item = lesson("run-and-observe/simulation-and-trace")
    const { host, get, panel } = await mount({ ...item, pageLayout })
    expect(get("main").dataset.pageLayout).toBe(pageLayout)
    expect(host.querySelectorAll("article > .ms-lesson-body .ms-lesson-stage")).toHaveLength(1)
    const order = [...get(".ms-lesson-body").children].map((child) => child.className)
    const proseFirst = pageLayout === "hub" || pageLayout === "reference"
    expect(order.slice(0, 2)).toEqual(
      proseFirst ? ["ms-lesson-prose", "ms-lesson"] : ["ms-lesson", "ms-lesson-prose"],
    )
    expect(get(".ms-lesson-prose").firstElementChild?.className).toBe(
      pageLayout === "reference" ? "ms-prose" : "ms-applications",
    )
    expect(get(".ms-applications a").getAttribute("href")).toBe(item.applications![0]!.href)
    expect(host.querySelectorAll('nav[aria-label="More lessons"] a')).toHaveLength(2)
    const source = get('.ms-lesson-tabs [role="tab"]:nth-child(2)')
    expect(source.textContent).toBe("Source")
    source.click()
    await expect.poll(panel).toBe("Source")
  },
)

it("escapes link text and code and rejects unsafe destinations", async () => {
  const { host } = await render({
    ...checkout,
    proseSections: [
      {
        id: "lookup",
        heading: "Lookup",
        blocks: [
          {
            _tag: "Paragraph",
            text: "[<b>label</b>](/docs?a=1&b=2#top) `[literal](/ignore)` [site](https://example.com/a?b=c#d)",
          },
          {
            _tag: "Paragraph",
            text: "[js](javascript:alert(1)) [data](data:text/html,x) [host](//example.com) [slash](/\\example.com) [bad](https://?) [http](http://example.com) [user](https://a@b.test) <script>no</script>",
          },
          {
            _tag: "Table",
            headers: ["Where"],
            rows: [["[First](/docs) and `T<A>` [Next](/docs/start#overview)"]],
          },
        ],
      },
    ],
  })
  expect(element(host, "main").dataset.pageLayout).toBe("story")
  const section = element(host, "#lookup")
  expect([...section.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
    "/docs?a=1&b=2#top",
    "https://example.com/a?b=c#d",
    "/docs",
    "/docs/start#overview",
  ])
  expect(element(section, "a").textContent).toBe("<b>label</b>")
  expect(element(section, 'a[href^="https"]').getAttribute("rel")).toBe("noopener noreferrer")
  expect(section.querySelector("script,b")).toBeNull()
  expect(section.textContent).toContain("[js](javascript:alert(1))")
  expect(element(section, "p code").textContent).toBe("[literal](/ignore)")
  expect(element(section, "td code").textContent).toBe("T<A>")
})

it("keeps the complete strict sibling read compiler witness open only when requested", async () => {
  // docs-compile.test.ts checks this exact program for StrictReadMustBeProvablyActive.
  const item = lesson("data-and-queries/query-option")
  const sibling = item.proseSections
    .flatMap((section) => section.blocks)
    .find((block) => block._tag === "Code" && block.filename === "proof-error.ts")
  if (sibling?._tag !== "Code") throw new Error("Missing strict sibling read")
  const code = sibling.code
  expect(code.split("\n").length).toBeGreaterThan(20)
  const { host } = await render({
    ...item,
    proseSections: [
      {
        id: "witness",
        heading: "Strict sibling read",
        blocks: [
          { ...sibling, code, expand: true },
          { ...sibling, code, filename: "fold.ts" },
        ],
      },
    ],
  })
  const section = element(host, "#witness")
  const open = element(section, ":scope > figure")
  expect(open.textContent).toContain("proof-error.ts")
  expect(open.textContent).toContain("TicketChart.at(Assigned).select(")
  expect(open.textContent).toContain("(yield* Paused).reason")
  expect([...open.querySelectorAll(".ms-source")].map((line) => line.textContent).join("\n")).toBe(code)
  expect(section.querySelectorAll("details.ms-source-fold")).toHaveLength(1)
  expect(element(section, "summary").textContent).toContain("fold.ts")
})

it("keeps nominated reads and child paths live, reveals solved exercises and copies only the selected variant", async () => {
  const original = beat(checkout, 1)
  const child = SwitchChart
  const alternate = beat(checkout, 2)
  const code = "const version = 2\nconst enabled = true"
  const createRuntime = () => {
    let active = false
    const initial = original.createRuntime!().snapshot()
    const snapshot = (): LessonBeatSnapshot => ({
      ...initial,
      actions: [{ id: "switch", label: "Switch", kind: "preset", enabled: true }],
      readouts: Array.from({ length: 9 }, (_, i) => ({
        label: "Read " + i,
        value: String(i),
        primary: i >= 3,
      })),
      relatedActivePaths: active ? { 0: ["", "Off"] } : { [child.name]: ["", "On"] },
      ...(active && {
        sourceCode: code,
        playgroundExampleId: alternate.playgroundExampleId,
        highlightLines: [{ startLine: 2, endLine: 2, label: "Enabled" }],
      }),
    })
    return {
      snapshot,
      dispatch: () => {
        active = true
        return snapshot()
      },
      reset: () => {
        active = false
        return snapshot()
      },
    }
  }
  const item: LessonDefinition = {
    ...checkout,
    pageLayout: "explorer",
    beats: [{ ...original, primaryReadouts: ["Read 1"], relatedCharts: [child], createRuntime }, alternate],
    exercises: [
      {
        prompt: "Choose a version",
        expected: "Version two",
        hideExpectedUntilSolved: true,
        beatId: original.id,
        check: (s) => s.sourceCode === code,
      },
    ],
  }
  const { host, get, click, key, panel, selected } = await mount(item)
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
  const tab = '.ms-lesson-tabs [aria-selected="true"]'
  const childOn = () => get('[data-state-path="On"]').dataset.active
  const reads = () => [...host.querySelectorAll(".ms-lesson-readouts dt")].map((el) => el.textContent)
  expect(reads()).toEqual([1, 3, 4, 5, 6, 7, 8].map((i) => "Read " + i))
  expect(childOn()).toBe("true")
  expect(get(".ms-exercises details").hasAttribute("open")).toBe(false)
  expect(get(".ms-exercises summary").textContent).toBe("Show expected result")
  expect(get(".ms-more-reads").textContent).toContain("+2")
  click(".ms-more-reads")
  await expect.poll(panel).toBe("Evidence")
  expect(reads()).toHaveLength(9)
  key(tab, "Home")
  await expect.poll(panel).toBe("Topology")
  click('[data-action="switch"]')
  await expect.poll(childOn).toBe("false")
  expect(get('[data-state-path="Off"]').dataset.active).toBe("true")
  expect(get(".ms-lesson-playground").getAttribute("href")).toBe(
    "/playground?example=" + alternate.playgroundExampleId,
  )
  expect(get(".ms-lesson-preview [data-highlight] .ms-source").textContent).toBe("const enabled = true")
  expect(get(".ms-exercises [data-passed=true] p").textContent).toBe("Version two")
  expect(host.querySelector(".ms-exercises details")).toBeNull()
  key(tab, "ArrowRight")
  await expect.poll(panel).toBe("Source")
  expect(get(".ms-lesson-source [data-highlight]").dataset.line).toBe("2")
  click(".ms-lesson .ms-copy")
  await expect.poll(() => write.mock.calls[0]?.[0]).toBe(code)
  click(".ms-lesson .ms-reset")
  await expect
    .poll(() => get(".ms-lesson-playground").getAttribute("href"))
    .toBe("/playground?example=" + original.playgroundExampleId)
  expect(get(".ms-exercises details").hasAttribute("open")).toBe(false)
  click(".ms-lesson .ms-copy")
  await expect
    .poll(() => write.mock.calls[1]?.[0])
    .toBe(catalog.getPlaygroundExample(original.playgroundExampleId)!.sourceCode)
  click("[data-next]")
  await expect.poll(selected).toBe(alternate.id)
  window.dispatchEvent(new Event("scroll"))
  await new Promise(requestAnimationFrame)
  expect(selected()).toBe(alternate.id)
})

it("lets a runtime replace the animated call excerpt without changing its Playground link", async () => {
  const original = beat(call, 7)
  const initial = original.createRuntime!().snapshot()
  const sourceCode = "const alternate = true\nconst answer = 42\nexport { answer }"
  const snapshot = () => ({
    ...initial,
    sourceCode,
    highlightLines: [{ startLine: 2, endLine: 2, label: "Result" }],
  })
  const createRuntime = () => ({ snapshot, dispatch: snapshot, reset: snapshot })
  const { host } = await render({ ...call, beats: [{ ...original, createRuntime }] })
  expect(host.querySelector("[data-morph-state]")).toBeNull()
  expect(
    [...host.querySelectorAll(".ms-lesson-preview [data-token=keyword]")].map((el) => el.textContent),
  ).toEqual(["const", "true", "const", "export"])
  expect(element(host, ".ms-lesson-preview [data-highlight] .ms-source").textContent).toBe(
    "const answer = 42",
  )
  expect(element(host, ".ms-lesson-playground").getAttribute("href")).toBe("/playground?example=call-07")
})

it("keeps Advance live after reset and compares a crash and a fork from one reservation", async () => {
  const { host, get, click } = await mount(lesson("time/timers-and-arm"))
  expect(host.querySelector(".ms-lesson, .ms-eyebrow, .ms-exercises")).toBeNull()
  const act = async (id: string, command: string, expected: string) => {
    const panel = '[data-explorable="' + id + '"]'
    const selector = panel + ' [data-command="' + command + '"]'
    expect(get(selector).hasAttribute("disabled")).toBe(false)
    click(selector)
    await expect.poll(() => get(panel + ' [role="status"]').textContent).toContain(expected)
  }
  const holdControls = host.querySelectorAll('[data-explorable="hold-lifetime"] button')
  expect([...holdControls].map((button) => button.textContent)).toEqual(
    expect.arrayContaining(["Reset", "Reserve seat", "Advance +15 min", "Fire retired ref"]),
  )
  const seat = (command: string, expected: string) => act("hold-lifetime", command, expected)
  const race = (command: string, expected: string) => act("cutoff-race", command, expected)
  expect(host.querySelector(".ht-outcome")).toBeNull()
  await seat("reserve", "Held (ord-402)")
  await seat("reset", "Available")
  expect(host.querySelector(".ht-outcome")).toBeNull()
  expect(get("#checkout #beat-1").textContent).toContain("setTimeout")
  expect(get("#state-lifetime #beat-2").textContent).toContain("arm(HoldExpiry)")
  expect(get("#state-lifetime #beat-3").textContent).toContain("arm HoldExpiry")
  await seat("15", "Noop")
  expect(get(".ht-hint").textContent).toContain("no timer armed")
  expect(host.querySelector(".ht-source")).toBeNull()
  await seat("reserve", "Deadline 18:30:00Z (15m left)")
  expect(get(".ht-outcome").textContent).toBe("Step")
  expect(get(".ht-trace").textContent).toContain("armed HoldExpiry")
  await seat("5", "10m left")
  expect(get(".ht-node[aria-current]").textContent).toContain("10m left")
  expect(get(".ht-outcome").textContent).toBe("Noop")
  expect(host.querySelector(".ht-source")).toBeNull()
  await seat("reset", "Available")
  await seat("reserve", "Held (ord-402)")
  expect(get(".ht-source").textContent).toContain("arm(HoldExpiry)")
  for (const rule of host.querySelectorAll<HTMLElement>("[data-rule]")) {
    const source = get('#state-lifetime [data-line="' + rule.dataset.rule + '"] .ms-source')
    expect(rule.textContent).toContain(source.textContent!.trim())
  }
  await seat("release", "Available")
  await seat("reserve", "Held (ord-403)")
  await seat("fire", "Stale · Superseded")
  expect(get(".ht-outcome").textContent).toBe("Stale · Superseded")
  expect(get(".ht-hint").textContent).toContain("ord-403 still has the seat")
  expect(host.querySelector(".ht-source")).toBeNull()
  expect(get(".ht-status").textContent).toContain("seq 4")
  expect([...host.querySelectorAll(".ht-fields dt")].map((el) => el.textContent)).toEqual([
    "Live ref",
    "Retired ref",
  ])
  await seat("early", "Stale · NotArmed")
  expect(get(".ht-hint").textContent).toContain("Confirmed")
  expect(host.querySelector(".ht-source")).toBeNull()
  await seat("expiry", "Expired (ord-402)")
  expect(get(".ht-source").textContent).toContain("{ lastOrderId: state.orderId }")
  const ready = () => {
    const panel = get('[data-explorable="cutoff-race"]')
    expect(panel.querySelector(".ht-status strong")?.textContent).toBe("Held")
    expect(panel.querySelector(".ht-status code")?.textContent).toBe("18:55:00Z")
    expect(panel.querySelector(".ht-table")?.textContent).toContain("19:05:00Z")
    expect(panel.querySelector(".ht-table")?.textContent).toContain("19:00:00Z")
    for (const command of ["crash", "fork"]) {
      const button = panel.querySelector<HTMLButtonElement>('[data-command="' + command + '"]')
      expect(button?.disabled).toBe(false)
    }
  }
  ready()
  await race("fork", "19:10:00Z")
  await race("crash", "19:05:00Z")
  await race("next", "window-cutoff")
  expect(get('[data-explorable="cutoff-race"] .ht-status').textContent).toContain("Timers: 0")
  await race("reset", "18:55:00Z")
  ready()
})

it("defaults to six reads and retains the rest in Evidence", async () => {
  const item = lesson("time/restart-and-cancel")
  const { host } = await render({ ...item, beats: [beat(item, 2)] })
  expect(host.querySelectorAll(".ms-lesson-readouts dt")).toHaveLength(6)
  expect(element(host, ".ms-more-reads").textContent).toContain("+1 more read")
})

it.each(["cold", "visited"])(
  "hydrates and switches a cross-lesson variant with a %s catalog",
  async (visit) => {
    const browser = createBrowserCatalog()
    const foreign = catalog.getPlaygroundExample("parallel-states-03")!
    if (visit === "visited")
      await browser.loader(SiteRoute.Playground({ search: { example: foreign.id } }))?.()
    await browser.loader(Option.getOrThrow(SiteRoute.parse("/docs/" + checkout.id)))?.()
    expect(browser.catalog.getPlaygroundExample(foreign.id)?.sourceCode).toBe(
      visit === "cold" ? "" : foreign.sourceCode,
    )
    const original = beat(checkout, 1)
    const local = catalog.getPlaygroundExample(beat(checkout, 2).playgroundExampleId)!
    const base = runtime(checkout, 1).snapshot()
    const missing = { ...base, playgroundExampleId: foreign.id }
    for (const view of [catalog, browser.catalog]) {
      expect(() => lessonSource({ lesson: checkout, catalog: view }, original, missing)).toThrow(
        /complete sourceCode for parallel-states-03/u,
      )
    }
    expect(() =>
      lessonSource({ lesson: checkout, catalog }, original, { ...missing, sourceCode: "incomplete" }),
    ).toThrow(/complete sourceCode/u)
    const createRuntime = () => {
      let crossLesson = true
      const snapshot = (): LessonBeatSnapshot => ({
        ...base,
        actions: [{ id: "switch", label: "Switch", kind: "preset", enabled: true }],
        ...(crossLesson
          ? { sourceCode: foreign.sourceCode, playgroundExampleId: foreign.id }
          : { playgroundExampleId: local.id }),
      })
      return {
        snapshot,
        dispatch: () => {
          crossLesson = !crossLesson
          return snapshot()
        },
        reset: () => {
          crossLesson = true
          return snapshot()
        },
      }
    }
    const item = { ...checkout, beats: [{ ...original, createRuntime }] }
    const ssr = await render(item)
    const preview = (host: ParentNode) => element(host, ".ms-lesson-preview").textContent
    expect(preview(ssr.host)).toContain(foreign.filename)
    expect(preview(ssr.host)).toContain("OrderEvent")
    const { host, get, click, panel } = await mount(item, browser.catalog)
    expect(preview(host)).toBe(preview(ssr.host))
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
    click('.ms-lesson-tabs [role="tab"]:nth-child(2)')
    await expect.poll(panel).toBe("Source")
    for (const [index, example] of [foreign, local, foreign].entries()) {
      if (index) click('[data-action="switch"]')
      await expect
        .poll(() => get(".ms-lesson-playground").getAttribute("href"))
        .toBe("/playground?example=" + example.id)
      expect(get(".ms-lesson-stage-head .ms-file").textContent).toContain(example.filename)
      await expandImports(host)
      expect(
        [...host.querySelectorAll(".ms-lesson-source .ms-source")]
          .map((line) => line.textContent)
          .join("\n"),
      ).toBe(example.sourceCode)
      click(".ms-lesson .ms-copy")
      await expect.poll(() => write.mock.calls[index]?.[0]).toBe(example.sourceCode)
    }
  },
)

it("opens the standalone Recipes program directly and links each job to a published destination", async () => {
  const browser = createBrowserCatalog()
  const route = Option.getOrThrow(SiteRoute.parse("/playground?example=recipes-01"))
  await browser.loader(route)?.()
  const program = browser.catalog.getPlaygroundExample("recipes-01")!
  expect(program).toBe(catalog.getPlaygroundExample("recipes-01"))
  expect(extraExamples).toContain(program)
  expect(program.beatId).toBeUndefined()
  expect(program.chart).toBe(InboxChart)
  expect(program.sourceCode).toBe(sources.cohort)
  const item = browser.catalog.getLesson("recipes/overview")!
  expect(item).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  const { host } = await render(item)
  const article = element(host, "article")
  expect(article.querySelector(".ms-eyebrow, .ms-lesson, .ms-lesson-progress, .ms-exercises")).toBeNull()
  expect(article.textContent).not.toContain("—")
  expect(article.querySelectorAll("[data-explorable]")).toHaveLength(1)
  expect(article.querySelectorAll("#jobs tbody tr")).toHaveLength(7)
  expect(article.querySelectorAll("#jobs tbody td:first-child strong")).toHaveLength(7)
  expect(article.querySelector("#jobs tbody td:first-child a")).toBeNull()
  expect(article.querySelectorAll("#jobs tbody td:last-child a")).toHaveLength(22)
  for (const cell of article.querySelectorAll("#jobs tbody td:last-child")) {
    const links = Array.from(cell.querySelectorAll("a"), (link) => link.getAttribute("href"))
    expect(new Set(links).size).toBe(links.length)
    expect(cell.textContent).not.toContain(",")
  }
  const starters = article.querySelectorAll('#jobs a[href^="https://github.com/"]')
  expect(Array.from(starters, (link) => link.textContent)).toEqual([
    "Starter source (GitHub)",
    "Starter source (GitHub)",
  ])
  const source = element(article, "#dynamic-watchers [data-explorable] + figure")
  expect(source.textContent).toContain("recipe-dynamic-watchers.ts")
  expect(Array.from(source.querySelectorAll(".ms-source"), (line) => line.textContent).join("\n")).toBe(
    program.sourceCode,
  )
  expect(article.querySelectorAll(".ms-source-fold:not([open])")).toHaveLength(3)
  const destinations = new Set([
    ...catalog.lessons.flatMap((target) => {
      const path = lessonHref(target.sectionId, target.slug)
      return [
        path,
        ...target.proseSections.flatMap(({ id, blocks }) => [
          path + "#" + id,
          ...blocks.flatMap((block) =>
            block._tag === "Subheading" && block.id ? [path + "#" + block.id] : [],
          ),
        ]),
      ]
    }),
    ...catalog.playgroundExamples
      .filter((example) => example.sourceCode)
      .map(({ id }) => "/playground?example=" + id),
    "/workbench?scenario=ticket",
  ])
  for (const link of article.querySelectorAll("a[href^='/']")) {
    const href = link.getAttribute("href")!
    const path = href.split("#")[0]!
    expect(SiteRoute.print(Option.getOrThrow(SiteRoute.parse(path)))).toBe(path)
    expect(destinations).toContain(href)
  }
})

it("keeps the live b incarnation and rejects old a without advancing the watcher snapshot", async () => {
  const { get, click } = await mount(lesson("recipes/overview"))
  const panel = get('#dynamic-watchers [data-explorable="dynamic-watchers"]')
  const readings = () => Array.from(panel.querySelectorAll("dd"), (row) => row.textContent)
  const refs = () =>
    Array.from(panel.querySelectorAll("[data-key]"), (slot) =>
      slot.querySelector("[data-ref]")?.getAttribute("data-ref"),
    )
  const states = () =>
    Array.from(panel.querySelectorAll("[data-key]"), (slot) => slot.getAttribute("data-state"))
  const trace = () => Array.from(panel.querySelectorAll(".rw-trace > div"), (row) => row.textContent)
  const command = (id: string) => click('#dynamic-watchers [data-command="' + id + '"]')
  const primary = () => panel.querySelector('[data-variant="primary"]')?.getAttribute("data-command")
  const initial = Effect.runSync(Simulator.make(InboxChart))
  const [a, b] = initial.snapshot.activities
  expect(readings()).toEqual(["a, b", "active (#2)", "Init"])
  expect(primary()).toBe("change")
  expect(get('[data-key="b"] > span').textContent).toBe("Running")
  expect(refs()).toEqual([a!.ref, b!.ref, undefined])
  expect(states()).toEqual(["Running", "Running", "Not mounted"])
  expect(get('[data-command="late"]').hasAttribute("disabled")).toBe(true)
  command("change")
  await expect.poll(readings).toEqual(["b, c", "retained", "Handled"])
  const changed = Result.getOrThrow(initial.send(Select.make({ keys: ["b", "c"] })))
  const c = changed.snapshot.activities.find((member) => member.key === "c")!
  expect(refs()).toEqual([undefined, b!.ref, c.ref])
  expect(states()).toEqual(["Cancelled", "Retained", "Started"])
  expect(primary()).toBe("late")
  expect(get('[data-key="b"] > span').textContent).toBe("Retained · original ref")
  expect(panel.textContent).not.toContain("Verified")
  command("late")
  await expect.poll(readings).toEqual(["b, c", "retained", "Stale"])
  expect(refs()).toEqual([undefined, b!.ref, c.ref])
  expect(states()).toEqual(["Cancelled", "Retained", "Started"])
  expect(get('[data-key="a"] > span').textContent).toBe("Cancelled · late #1 stale")
  expect(primary()).toBeUndefined()
  expect(trace()).toEqual(["#1 Init", '#2 Select(["b", "c"]) · Handled', "#2 Deliver old a · Stale"])
  expect(panel.textContent).toContain("Verified: b retained, late a rejected as Stale")
  command("clear")
  await expect.poll(readings).toEqual(["empty", "retired", "Handled"])
  expect(refs()).toEqual([undefined, undefined, undefined])
  expect(trace()).toHaveLength(3)
  expect(trace().at(-1)).toBe("#3 Select([]) · Handled")
  command("change")
  await expect.poll(readings).toEqual(["b, c", "retired", "Handled"])
  expect(refs()[1]).not.toBe(b!.ref)
  command("late")
  await expect.poll(readings).toEqual(["b, c", "retired", "Stale"])
  expect(panel.textContent).not.toContain("Verified")
  command("reset")
  await expect.poll(readings).toEqual(["a, b", "active (#2)", "Init"])
  expect(primary()).toBe("change")
  expect(get('[data-key="a"] > span').textContent).toBe("Running")
  expect(refs()).toEqual([a!.ref, b!.ref, undefined])
  expect(trace()).toEqual(["#1 Init"])
  expect(panel.textContent).not.toContain("Verified")
})

it("mounts both nested routing instruments without a beat stage", async () => {
  const { get, click } = await mount(lesson("recipes/nested-routing"))
  const panel = get('[data-explorable="routing-lifetimes"]')
  await expect.poll(() => panel.querySelector('[aria-busy="false"]')).not.toBeNull()
  click('[data-command="type"]')
  await expect.poll(() => panel.textContent).toContain("Dirty")
  click('[data-command="back"]')
  await expect.poll(() => panel.textContent).toContain("DetailView(42)")
  expect(panel.textContent).toContain("Dirty")
  const handoff = get('[data-explorable="routing-hydration"]')
  await expect.poll(() => handoff.textContent).toContain("Serialized View floor")
  click('[data-command="advance"]')
  await expect.poll(() => handoff.textContent).toContain("Sam → Ada")
})

it.each([
  ["child-done", "render", "Rendered", "Published"],
  ["child-error", "translate", "RenderFailed", "NeedsRevision"],
])("tracks the %s diagram through settlement and retirement", async (slug, action, terminal, target) => {
  const { get, click, selected, seq } = await mount(lesson("child-charts/" + slug))
  const active = (path: string) => get('[data-state-path="' + path + '"]').dataset.active === "true"
  const child = () => [active("Rendering"), active(terminal)]
  for (const retire of [false, true]) {
    if (retire) click("[data-next]")
    await expect.poll(selected).toBe(retire ? "beat-2" : "beat-1")
    expect(child()).toEqual([true, false])
    click('[data-action="' + action + '"]')
    await expect.poll(child).toEqual([false, true])
    expect(active("Preparing")).toBe(true)
    const before = seq()
    click('[data-action="deliver"]')
    await expect.poll(seq).not.toBe(before)
    expect(active(retire ? target : "Preparing")).toBe(true)
    expect(child()).toEqual([false, !retire])
  }
})

it("clears the retired export worker before the next birth", () => {
  const run = runtime(lesson("child-charts/child-inputs-and-lifecycle"), 2)
  expect(run.snapshot().relatedActivePaths?.[0]).toEqual([])
  expect(run.dispatch("begin").relatedActivePaths?.[0]).toContain("Uploading")
  expect(run.dispatch("cancel").relatedActivePaths?.[0]).toEqual([])
  expect(run.dispatch("begin").relatedActivePaths?.[0]).toContain("Uploading")
})

it("indexes each retry lab and its outcome at the section that hosts it", () => {
  const item = lesson("supervision/retry-policies-and-exhaustion")
  const { records } = buildSearchIndex(catalog)
  const { summary, full } = generateLlmsTxt(catalog)
  const labs = item.proseSections.flatMap((section) =>
    section.blocks.flatMap((block) =>
      block._tag === "Explorable" ? [{ block, href: "/docs/" + item.id + "#" + section.id }] : [],
    ),
  )
  expect(labs).toHaveLength(2)
  expect(labs[1]!.block.outcome).toContain("on attempt 2 (first retry)")
  for (const { block, href } of labs) {
    const record = records.find((r) => r.href === href)
    expect(record?.body).toContain(plainText(block.title + " " + block.outcome))
    const link = "[" + block.title + "](" + href + ")"
    expect(summary).toContain(link)
    expect(full).toContain("**" + link + "**")
  }
})

it("adopts the Activity.Error reference and holds the error until the retry runs", async () => {
  const browser = createBrowserCatalog()
  const item = lesson("side-effects/activity-error")
  await browser.loader(
    SiteRoute.DocsLesson({ params: { section: "side-effects", slug: "activity-error" } }),
  )!()
  expect(browser.catalog.getLesson(item.id)).toBe(item)
  expect(browser.catalog.sourceIdentities).toEqual({})
  const { host, get, click } = await mount(item, browser.catalog)
  expect(host.querySelector(".ms-lesson-stage, .ms-exercises, .ms-eyebrow")).toBeNull()
  const prose = get(".ms-lesson-prose")
  expect(prose.textContent).not.toMatch(/\*\*|\u2014/u)
  expect([...prose.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
    "/docs/events-and-transitions/match",
    "/docs/supervision/retry-policies-and-exhaustion",
    "/docs/supervision/activity-defect",
  ])
  const lab = '[data-explorable="activityError"]'
  const status = () => get(lab + ' [role="status"]').textContent
  const button = (id: string) => lab + ' [data-command="' + id + '"]'
  expect(status()).toContain("Payment → Charging")
  expect(host.querySelector(button("retry"))).toBeNull()
  expect(status()).toContain("Retry off")
  click(button("on"))
  await expect.poll(() => get(button("on")).getAttribute("aria-pressed")).toBe("true")
  expect(get(button("retry")).hasAttribute("disabled")).toBe(true)
  click(button("multi-fail"))
  await expect.poll(status).toContain("Not delivered yet (held by ChargeRetry)")
  expect(status()).toContain("Waiting for attempt 2 (attempt 1: RateLimited + CardDeclined)")
  expect(status()).toContain("1 (scheduled attempt 2)")
  expect(get(button("retry")).hasAttribute("disabled")).toBe(false)
  click(button("retry"))
  await expect.poll(status).toContain("Cooldown.reasonCount: 2")
  expect(status()).toContain('.tag("RateLimited") → Cooldown')
  expect(status()).toContain("1: Fail(CardDeclined")
  expect(status()).toContain("1 (budget exhausted)")
  expect(get(button("multi-fail")).getAttribute("aria-current")).toBe("true")
  click(button("mixed"))
  await expect.poll(status).toContain("0 (bypassed on Die)")
  expect(get(button("mixed")).getAttribute("aria-current")).toBe("true")
  expect(get(button("multi-fail")).hasAttribute("aria-current")).toBe(false)
  click(button("resource-unavailable"))
  await expect.poll(status).toContain("Escalated (terminal)")
  expect(status()).toContain("1 (while returned false)")
  click(button("Reset"))
  await expect.poll(status).toContain("Payment → Charging")
  expect(get(button("on")).getAttribute("aria-pressed")).toBe("true")
})

it("adopts the retry hub with two independent live cursors and no source identities", async () => {
  const id = "supervision/retry-policies-and-exhaustion"
  const browser = createBrowserCatalog()
  await browser.loader(
    SiteRoute.DocsLesson({ params: { section: "supervision", slug: "retry-policies-and-exhaustion" } }),
  )!()
  expect(browser.catalog.sourceIdentities).toEqual({})
  const item = browser.catalog.getLesson(id)!
  expect(item).toBe(lesson(id))
  expect(item).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  const { host, click, get } = await mount(item, browser.catalog)
  expect(host.querySelector(".ms-lesson")).toBeNull()
  const p = '#durable-journal-and-crashes [data-explorable="paymentRetry"]'
  const c = '#child-retry-budgets [data-explorable="childBudget"]'
  const fire = (lab: string, name: string) => click(lab + ' [data-command="' + name + '"]')
  const text = (lab: string) => get(lab).textContent!
  const keyChanges = () => [...host.querySelectorAll(p + " .rp-key span")].map((el) => el.textContent)
  expect(text(p)).toContain("Payment → Charging")
  expect(text(p)).toContain("1s × 2ⁿ")
  expect(keyChanges()).toEqual(["new"])
  expect(host.querySelector(".rp-ticks")).toBeNull()
  expect(text(c)).toContain("Order → Fulfilling")
  fire(p, "RateLimited")
  await expect.poll(() => text(p)).toContain("WaitRetry +1.0s")
  fire(p, "Crash")
  await expect.poll(() => text(p)).toContain("schedule cache wiped")
  fire(p, "Deploy")
  await expect.poll(() => get(p + ' [data-command="Deploy"]').getAttribute("aria-pressed")).toBe("true")
  fire(p, "Jump")
  await expect.poll(() => text(p)).toContain("Snapshot #3")
  fire(p, "RateLimited")
  await expect.poll(() => text(p)).toContain("WaitRetry +8.0s")
  expect(text(p)).toContain("4s × 2ⁿ")
  expect(keyChanges()).toEqual(["new", "same"])
  expect(host.querySelector(".rp-ticks")).not.toBeNull()
  fire(c, "Die")
  await expect.poll(() => text(c)).toContain("Defect bypassed the parent retry")
  expect(text(c)).not.toContain("bypassed both retries")
  fire(c, "On")
  await expect.poll(() => text(c)).toContain("0 / 4")
  fire(c, "Fail")
  await expect.poll(() => text(c)).toContain("1 / 4")
  fire(c, "Advance")
  await expect.poll(() => text(c)).toContain("CurrentAttempt: 2")
  fire(c, "Die")
  await expect.poll(() => text(c)).toContain("Order → Halted")
  expect(text(c)).toContain("bypassed both retries")
  expect(text(p)).toContain("WaitRetry +8.0s")
  fire(p, "On")
  await expect.poll(() => text(p)).toContain("Snapshot #1")
  fire(p, "RateLimited")
  await expect.poll(() => text(p)).toContain("WaitRetry +1.0s")
  fire(p, "Advance")
  await expect.poll(() => text(p)).toContain("t = 0.5s")
  fire(p, "CancelOrder")
  await expect.poll(() => text(p)).toContain("Attempt 1 failed (RateLimited); pending retry wait cancelled")
  expect(text(p)).toContain("discarded (Stale)")
  fire(p, "Reset")
  await expect.poll(() => text(p)).toContain("Snapshot #1")
  fire(p, "RateLimited")
  await expect.poll(() => text(p)).toContain("WaitRetry +1.0s")
  fire(p, "Jump")
  await expect.poll(keyChanges).toEqual(["new", "rotated"])
  fire(p, "Succeed")
  await expect.poll(() => text(p)).toContain("Payment → Paid")
  expect(host.querySelectorAll(".rp-policy button:disabled")).toHaveLength(2)
  expect(get(".ms-prose").textContent).not.toMatch(/—|the guides|\*\*/iu)
  const prose = get(".ms-prose").cloneNode(true) as HTMLElement
  for (const node of prose.querySelectorAll("pre,code")) node.remove()
  expect(prose.textContent).not.toContain("Statechart")
})

it("adopts both incident instruments and replaces only the engine being reset", async () => {
  const item = catalog.getLesson("operations/incidents-and-parking")!
  const { host, click, get } = await mount(item)
  expect(host.querySelectorAll("[data-explorable]")).toHaveLength(2)
  expect(host.querySelector(".ms-lesson-stage, .ms-exercises")).toBeNull()
  await expect.poll(() => get('[data-explorable="recovery"]').getAttribute("aria-busy")).toBe("false")
  const before = get(".ip-summary .ip-id").textContent
  expect(before).toMatch(/^incident-[0-9a-f-]{36}$/u)
  expect(get('[data-command="current"] .ip-id').textContent).toBe(before)
  expect(get(".ip-summary").textContent).toMatch(
    /origin: Activity.*seq\s#1.*Die.*Payload-free Evidence.*duties/su,
  )
  const parked = () => get(".ip-readout").textContent
  const result = () => get(".ip-probes .ip-result").textContent
  click('[data-command="omits"]')
  await expect.poll(() => get('[data-command="omits"]').getAttribute("aria-pressed")).toBe("true")
  await expect.poll(() => get('[data-explorable="supervision"]').getAttribute("aria-busy")).toBe("false")
  click('[data-command="die"]')
  await expect.poll(parked).toContain('origin: "Child"')
  click('[data-command="snapshot"]')
  await expect.poll(result).toContain("InstanceParked")
  expect(get(".ip-inspect .ip-id").title).toBe(before)
  click('[data-explorable="supervision"] [data-command="Reset"]')
  await expect.poll(parked).toContain("Labeling")
  expect(result()).toContain("InstanceParked")
  click('[data-command="redrive"]')
  await expect.poll(() => get(".ip-actions .ip-result").textContent).toContain("StillParked")
  expect(get(".ip-inspect .ip-id").title).not.toBe(before)
  click('[data-explorable="recovery"] [data-command="Reset"]')
  await expect.poll(() => get(".ip-held").textContent).toContain("[]")
  expect(get(".ip-timeline").children).toHaveLength(1)
})

it("mounts independent match instruments and replays the last outcome in the new order", async () => {
  const { get, click } = await mount(lesson("events-and-transitions/match"))
  const publisher = '[data-explorable="match-error-arms"] '
  const gate = '[data-explorable="match-parallel-join"] '
  const send = (panel: string, action: string) => click(panel + '[data-command="' + action + '"]')
  const outcome = (panel: string) => get(panel + ".match-outcome").textContent
  send(publisher, "RateLimited 10s")
  await expect.poll(() => outcome(publisher)).toContain("ManualReview")
  send(publisher, "guarded")
  await expect.poll(() => outcome(publisher)).toContain("RetryReady")
  expect(get(publisher + ".match-arm:last-child .match-label").textContent).toBe("Catches")
  send(publisher, "RateLimited 120s")
  await expect.poll(() => outcome(publisher)).toContain("ManualReview")
  expect(outcome(publisher)).toContain("Snapshot #5")
  send(publisher, "lock")
  await expect.poll(() => outcome(publisher)).toContain("Idle")
  send(publisher, "Begin")
  await expect.poll(() => outcome(publisher)).toContain("Busy")
  expect(get(publisher + '[data-command="Begin"]').hasAttribute("disabled")).toBe(false)
  send(gate, "Legal.Reject")
  await expect.poll(() => get(gate + ".match-barrier").textContent).toContain("1 / 2 settled")
  send(gate, "Editorial.Reject")
  await expect.poll(() => outcome(gate)).toContain("LegalHold")
  send(gate, "editorial-first")
  await expect.poll(() => outcome(gate)).toContain("EditorialRework")
  send(publisher, "Reset")
  await expect.poll(() => outcome(publisher)).toContain("Publishing")
  expect(outcome(gate)).toContain("EditorialRework")
  send(gate, "Editorial.Approve")
  await expect.poll(() => outcome(gate)).toContain("LegalHold")
  send(gate, "Legal.Approve")
  await expect.poll(() => outcome(gate)).toContain("Ship")
  expect(outcome(gate)).toContain('"editorial": "ready"')
})

it("reruns Child.Defect in one click and compares the prior policy across fresh engines", async () => {
  const { host, click, get } = await mount(lesson("supervision/child-defect"))
  const tree = '[data-explorable="escalation"]'
  const lab = '[data-explorable="precedence"]'
  const fire = (action: string) => click(tree + ' [data-command="' + action + '"]')
  const read = () => get(tree + " .cd-report").textContent
  const current = () => get(tree + " .cd-record .cd-mono").textContent
  const last = () => get(tree + " .cd-previous .cd-id").title
  await expect.poll(() => get(tree).getAttribute("aria-busy")).toBe("false")
  fire("die")
  await expect.poll(read).toContain("Missing glyph table")
  const first = current()
  fire("mixed")
  await expect.poll(read).toContain("FontMissing")
  expect(last()).toBe(first)
  expect(read()).toContain("Last run (Catch at Root)")
  const second = current()
  expect(second).not.toBe(first)
  fire("nobody")
  await expect.poll(read).toContain("Ready")
  fire("die")
  await expect.poll(read).toContain("InstanceParked")
  expect(last()).toBe(second)
  expect(read()).toContain("Last run (Catch at Root)")
  expect(get(tree + " .cd-result").dataset.parked).toBe("true")
  const parked = current()
  fire("die")
  await expect
    .poll(() => host.querySelector<HTMLElement>(tree + " .cd-previous .cd-id")?.title)
    .toBe(parked)
  expect(current()).not.toBe(parked)
  expect(read()).toContain("Last run (Nobody catches (park Root))")
  fire("reset")
  await expect.poll(read).toContain("Ready")
  click(lab + ' [data-command="die"]')
  await expect.poll(() => get(lab + " .cd-report").textContent).toContain("Pipeline → CaughtExact")
  expect(get(lab + ' [data-rule="winner"] .cd-owner').textContent).toBe("Compiling")
  expect(get(lab + " .cd-hierarchy").textContent).toMatch(/Active.*Build.*Compiling.*Caught here.*Audit/su)
})

it("hydrates the descended recursive tree, publishes both reports and probes both missing bindings", async () => {
  const browser = createBrowserCatalog()
  const id = "recursive-systems/recursive-resource-propagation"
  await browser.loader(
    SiteRoute.DocsLesson({
      params: { section: "recursive-systems", slug: "recursive-resource-propagation" },
    }),
  )!()
  const item = browser.catalog.getLesson(id)!
  expect(item).toBe(lesson(id))
  expect(item).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const initial = (await render(item)).host
  expect(initial.querySelector(".ms-lesson-intro .ms-eyebrow, .ms-lesson-stage, .ms-exercises")).toBeNull()
  expect(initial.querySelectorAll(".ms-source-fold:not([open])")).toHaveLength(2)
  expect(initial.querySelector(".ms-prose > section:first-child .rr-instrument")?.textContent).toContain(
    "Granted",
  )
  expect(Array.from(initial.querySelectorAll(".rr-route code"), (code) => code.textContent)).toEqual([
    'scope ""',
    'scope "public"',
    'scope "public/"',
  ])
  const providers = initial.querySelectorAll(".rr-line code")
  expect(providers).toHaveLength(2)
  for (const id of providers) expect(id.textContent).toMatch(/^Owner · provider [a-f0-9]{8}$/)
  const { click, get } = await mount(item, browser.catalog)
  const status = () => get(".rr-status").textContent
  const act = (command: string) => click('.rr-instrument [data-command="' + command + '"]')
  expect(status()).toContain("left running")
  act("reset")
  await expect.poll(status).toContain("Ready to descend")
  act("descend")
  await expect.poll(status).toContain("left running")
  act("left")
  await expect.poll(status).toContain("right running")
  expect(get(".rr-lanes").textContent).toContain("report/public/a")
  act("right")
  await expect.poll(status).toContain("2 of 2 published")
  expect(get(".rr-lanes").textContent).toContain("report/public/b")
  act("omit")
  await expect.poll(() => get(".rr-result").textContent).toContain("ChildResourceSlotMustBeBound")
  act("boot")
  await expect.poll(() => get(".rr-result").textContent).toContain("ResourceRequirementsNotClosed")
  const requirements = get(".rr-result").querySelectorAll(".rr-need")
  expect(requirements).toHaveLength(2)
  for (const row of requirements) {
    expect(row.textContent).toContain("Pool.Input (PoolSlot) · Report.Output (unnamed)")
  }
  expect(status()).toContain("2 of 2 published")
})

it("hydrates Timer.Done with an armed timer and keeps each mode independent", async () => {
  const browser = createBrowserCatalog()
  await browser.loader(SiteRoute.DocsLesson({ params: { section: "time", slug: "timer-done" } }))!()
  const { host, get, click } = await mount(browser.catalog.getLesson("time/timer-done")!, browser.catalog)
  expect(host.querySelector(".ms-lesson-intro .ms-eyebrow, .ms-lesson-stage, .ms-exercises")).toBeNull()
  const panel = "#event-contract .td-panel"
  const press = (command: string) => click(panel + ' [data-command="' + command + '"]')
  const evidence = () => get(panel + " .td-evidence").textContent
  const primary = () => get(panel + ' [data-primary="true"]').getAttribute("data-command")
  const state = () => get(panel + ' [aria-current="step"]').textContent
  const armed = () => get(panel + " .td-armed").textContent
  expect(state()).toBe("Waiting")
  expect(primary()).toBe("Advance")
  expect(armed()).toContain("gen 1")
  expect(armed()).toContain("armed · 1000 ms")
  expect(get(panel + ' [data-command="Replay"]').hasAttribute("disabled")).toBe(true)
  press("Advance")
  await expect.poll(state).toBe("Expired")
  expect(primary()).toBe("Replay")
  expect(evidence()).toContain("{ value: undefined }")
  expect(evidence()).not.toMatch(/Waiting entries|Fired at/u)
  press("heartbeat")
  await expect.poll(armed).toContain("gen 1")
  expect(state()).toBe("Waiting ↺")
  press("Advance")
  await expect.poll(armed).toContain("gen 2")
  expect(armed()).toContain("armed · 2000 ms")
  expect(primary()).toBe("Advance")
  press("Replay")
  await expect.poll(evidence).toContain("Stale · Superseded")
  expect(get(panel + " .td-retired").textContent).toContain("Fenced")
  expect(armed()).toContain("armed · 2000 ms")
  press("silent")
  await expect.poll(evidence).toContain("Boot")
  press("Advance")
  await expect.poll(evidence).toContain("None (no callback)")
  expect(primary()).toBe("Replay")
  expect(evidence()).toContain("1 (no re-entry)")
  press("Advance")
  await expect.poll(evidence).toContain("Noop")
  expect(evidence()).toContain("Fired at1000 ms")
  press("Reset")
  await expect.poll(evidence).toContain("Boot")
  expect(primary()).toBe("Advance")
  press("transition")
  await expect.poll(state).toBe("Expired")
  press("Replay")
  await expect.poll(evidence).toContain("Stale · NotArmed")
  expect(primary()).toBe("Replay")
  press("heartbeat")
  await expect.poll(evidence).toContain("Stale · Superseded")
  expect(armed()).toContain("gen 2")
  expect(primary()).toBe("Advance")
})

it("hydrates the recursive overview and steps a refusal and both replies without a fourth birth", async () => {
  const browser = createBrowserCatalog()
  const id = "recursive-systems/overview"
  await browser.loader(
    SiteRoute.DocsLesson({ params: { section: "recursive-systems", slug: "overview" } }),
  )!()
  const item = browser.catalog.getLesson(id)!
  expect(item).toBe(lesson(id))
  expect(item).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  const initial = (await render(item)).host
  expect(initial.querySelector(".ms-eyebrow, .ms-lesson-stage, .ms-exercises")).toBeNull()
  expect(initial.querySelectorAll(".ro-node")).toHaveLength(3)
  expect(initial.querySelector(".ro-status")?.textContent).toContain("capped: false")
  expect(initial.querySelectorAll("#choose-the-boundary tbody tr")).toHaveLength(5)
  const links = initial.querySelectorAll("#where-to-go-next table a")
  expect(links).toHaveLength(5)
  for (const link of links) expect(link.textContent).not.toMatch(/[`*]/u)
  const { host, click, get } = await mount(item, browser.catalog)
  const status = () => get(".ro-status").textContent
  const act = (command: string) => click('.ro-instrument [data-command="' + command + '"]')
  const count = () => host.querySelectorAll(".ro-node").length
  const progress = () => get(".ro-progress").textContent
  expect(progress()).toBe("Step 5 / 5 · Complete")
  expect(get(".ro-controls").querySelectorAll("button")).toHaveLength(1)
  expect(get('[data-command="step"]').textContent).toBe("Step from start")
  expect(get(".ms-source-fold").hasAttribute("open")).toBe(false)
  expect(get('.ro-state[data-state="Finished"] code').textContent).toBe("Returns TaskSummary")
  act("cap-caught")
  await expect.poll(status).toContain("capped: true")
  expect(get(".ro-refusal").textContent).toContain("Scheduled births: 0")
  expect(get('[data-depth="2"] .ro-line span').textContent).toBe("Finished (caught Defect)")
  expect(get('[data-depth="1"] .ro-line span').textContent).toBe("Finished")
  act("step")
  await expect.poll(count).toBe(1)
  expect(progress()).toBe("Step 1 / 5 · Next: spawn at depth 1")
  expect(status()).toContain("Running")
  expect(get('.ro-state[aria-current="true"]').dataset.state).toBe("Delegating")
  act("next")
  await expect.poll(count).toBe(2)
  expect(progress()).toBe("Step 2 / 5 · Next: spawn at depth 2")
  act("next")
  await expect.poll(count).toBe(3)
  expect(progress()).toBe("Step 3 / 5 · Next: Subtask.Done")
  expect(get(".ro-refusal").textContent).toContain("childOption: None")
  act("next")
  await expect.poll(status).toContain("1 / 3")
  expect(progress()).toBe("Step 4 / 5 · Next: Subtask.Done")
  act("run")
  await expect.poll(status).toContain("refused:TaskNode@3/2")
  expect(progress()).toBe("Step 5 / 5 · Complete")
  expect(host.querySelector('.ro-controls [data-command="run"]')).toBeNull()
  act("base")
  await expect.poll(status).toContain("capped: false")
  expect(host.querySelector(".ro-refusal")).toBeNull()
  act("cap-unhandled")
  await expect.poll(status).toContain("Escalated · RecursiveDepthExceeded")
  expect(count()).toBe(3)
  expect(get('[data-depth="2"] .ro-line span').textContent).toBe("Escalated")
  act("reset")
  await expect.poll(status).toContain("capped: false")
  expect(get('.ro-scenarios [aria-pressed="true"]').textContent).toBe("Base case (stop at 2)")
})

it("hydrates the SCXML reference and runs all four conflict cases without a lesson beat", async () => {
  const browser = createBrowserCatalog()
  await browser.loader(
    SiteRoute.DocsLesson({ params: { section: "understand", slug: "scxml-conformance" } }),
  )?.()
  const item = browser.catalog.getLesson("understand/scxml-conformance")!
  expect(item).toBe(lesson(item.id))
  const { host: server } = await render(item)
  expect(server.querySelector(".ms-eyebrow, .ms-lesson")).toBeNull()
  expect(
    element(server, '[data-page-layout="reference"] [data-explorable="parallel-conflict-lab"]').textContent,
  ).toContain("Snapshot #1")
  expect(element(server, "#crosswalk a").textContent).toBe("selectTransitions")
  expect(element(server, ".cc-rules").textContent).toMatch(/Left → Sent.*Right → Archived/u)
  expect(element(server, ".cc-legend").textContent).toContain("○ Inactive")

  const { get, click } = await mount(item, browser.catalog)
  const selector = (id: string) => '[data-explorable="parallel-conflict-lab"] [data-command="' + id + '"]'
  const command = async (id: string, text: string) => {
    expect(get(selector(id)).hasAttribute("disabled")).toBe(false)
    click(selector(id))
    await expect.poll(() => get(".cc-readout").textContent).toContain(text)
  }
  const settled = () => get(".cc-instrument").dataset.settled
  expect(settled()).toBe("false")
  await command("Advance", "Cold → Draft")
  expect(settled()).toBe("false")
  expect(get(".cc-readout").textContent).toContain("Ready → Warm")
  for (const id of ["Advance", "Pin"]) expect(get(selector(id)).hasAttribute("disabled")).toBe(true)
  await command("Reset", "Initial entry")
  await command("Leave", "Left · domain = Desk")
  expect(settled()).toBe("true")
  expect(get('[data-state="Sent"]').dataset.entered).toBe("true")
  await command("Reset", "Initial entry")
  await command("Escalate", "Cold · domain = Right")
  expect(get('[data-state="Cold"]').dataset.exited).toBe("true")
  await command("Escalate", "Pair · domain = Desk")
  expect(get('[data-state="Archived"]').dataset.active).toBe("true")
  await command("Reset", "Initial entry")
  await command("Pin", "Emit Pinned from Pair.Right.Cold (transition)")
  expect(settled()).toBe("true")
  expect(get(".cc-readout").textContent).toContain("Draft\u00A0→\u00A0Sent")
  expect(get(".cc-metrics").textContent).toContain("Desk.notes: 1")
  for (const id of ["Advance", "Leave", "Escalate", "Pin"])
    expect(get(selector(id)).hasAttribute("disabled")).toBe(true)
  await command("Reset", "Initial entry")
  expect(settled()).toBe("false")
  expect(get(".cc-metrics").textContent).toContain("Desk.notes: 0")
})

it("hydrates one packing simulator and keeps the selected query and anchor across reset", async () => {
  const { host, click, get } = await mount(lesson("data-and-queries/composing-queries"))
  expect(host.querySelector(".ms-eyebrow")).toBeNull()
  const command = (name: string) => click('.cq [data-command="' + name + '"]')
  const output = () => get(".cq-verdict").textContent
  expect(output()).toContain("itemCount: 2")
  command("flatMap")
  command("Empty")
  await expect.poll(output).toContain('Option.some("Empty")')
  expect(get('.cq [data-command="Empty"]').getAttribute("aria-pressed")).toBe("true")
  command("Packing")
  await expect.poll(output).toContain('StrictReadMustBeProvablyActive<"Collecting", "perspective">')
  command("zipWith-mixed")
  command("FinishPacking")
  await expect.poll(output).toContain('Option.some("West (ready)")')
  expect(get('.cq [data-command="Empty"]').hasAttribute("disabled")).toBe(true)
  command("ReopenPacking")
  await expect.poll(output).toContain('Option.some("West (2 items)")')
  command("FinishPacking")
  await expect.poll(output).toContain("West (ready)")
  command("Ship")
  await expect.poll(output).toContain("Option.none()")
  command("PackingList")
  command("all-empty")
  await expect.poll(output).toContain("Option.some({})")
  expect(output()).toContain("Option.some([])")
  command("Reset")
  await expect.poll(() => get(".cq-path").textContent).toContain("Snapshot #1")
  expect(output()).toContain("Option.some({})")
  expect(get('.cq [data-command="PackingList"]').getAttribute("aria-pressed")).toBe("true")
})

it("loads the testing reference with two live labs, the six proof boundaries and valid article links", async () => {
  const browser = createBrowserCatalog()
  const slug = "testing-simulation-and-conformance"
  await browser.loader(SiteRoute.DocsLesson({ params: { section: "understand", slug } }))?.()
  const item = browser.catalog.getLesson("understand/" + slug)!
  expect(item).toBe(lesson(item.id))
  expect(item).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const { host, get } = await mount(item, browser.catalog)
  const article = get("article")
  expect(article.querySelector(".ms-eyebrow, .ms-lesson-stage, .ms-exercises, .ms-applications")).toBeNull()
  expect(article.textContent).not.toContain("\u2014")
  expect(
    article.querySelectorAll("[data-explorable][role=group] [role=status][aria-atomic=true]"),
  ).toHaveLength(2)
  expect(get(".ms-source-fold summary code").textContent).toBe("deadline.ts")
  expect(get(".ms-source-fold").hasAttribute("open")).toBe(false)
  expect(article.querySelectorAll("#test-layers tbody tr")).toHaveLength(6)
  expect(get("#test-layers th:last-child").textContent).toBe("What it does not prove")
  const prose = article.cloneNode(true) as HTMLElement
  for (const el of prose.querySelectorAll("code,pre")) el.remove()
  expect(prose.textContent).not.toMatch(/statechart/iu)
  const links = Array.from(host.querySelectorAll("article a[href]"), (a) => a.getAttribute("href")!)
  expect(links).toContain("/docs/run-and-observe/simulation-and-trace")
  expect(links).toContain("/docs/run-and-observe/model-checking")
  for (const link of links) {
    expect(Option.getOrThrow(SiteRoute.parse(link))._tag).toBe("DocsLesson")
    expect(catalog.getLesson(link.slice("/docs/".length))).toBeDefined()
  }
})

it("runs either timeout order from one pinned baseline and repeats both controls in one click", async () => {
  const { get } = await mount(lesson("understand/testing-simulation-and-conformance"))
  const lab = get('[data-explorable="timeout-race-lab"]')
  const lane = (side: string) => element(lab, '[data-lane="' + side + '"]')
  const status = () => element(lab, "[role=status]").textContent
  const act = async (command: string, proof: string) => {
    const action = element(lab, '[data-command="' + command + '"]')
    expect(action.hasAttribute("disabled")).toBe(false)
    action.click()
    await expect.poll(status).toContain(proof)
  }
  const baseline = element(lab, ".ts-saved").textContent
  expect(baseline).toContain("Waiting\u00A0#1\u00A0· clock 0\u00A0ms\u00A0· Deadline 1000\u00A0ms")
  const original = lane("right").textContent
  await act("left:resolve", "Found\u00A0#2")
  expect(lane("left").textContent).toContain('Found { name: "Ada" }\u00A0#2')
  expect(lane("left").textContent).toContain("Deadline canceled")
  await act("left:advance", "Noop")
  const quiet = element(lane("left"), "li:last-child")
  expect(quiet.textContent).toMatch(/#2.*advance\u00A0· Noop.*0 → 1000\u00A0ms/u)
  expect(lane("right").textContent).toBe(original)
  await act("right:advance", "Expired\u00A0#2")
  expect(lane("right").textContent).toContain("Deadline fired")
  await act("right:resolve", "Stale (NotArmed)")
  const late = element(lane("right"), "li:last-child")
  expect(late.textContent).toMatch(/#2.*resolve\u00A0· Stale \(NotArmed\)/u)
  const complete = element(lab, ".ts-pair").textContent
  await act("reset", "Both branches")
  expect(lane("right").textContent).toBe(original)
  await act("left:advance", "Expired\u00A0#2")
  await act("right:resolve", "Found\u00A0#2")
  await act("preset:both", "Stale (NotArmed)")
  expect(status()).toContain("Noop")
  expect(element(lab, ".ts-pair").textContent).toBe(complete)
  expect(element(lab, ".ts-saved").textContent).toBe(baseline)
})

it("compares preserved and restarted deadlines, stale delivery and the post-crash Begin step", async () => {
  const { get } = await mount(lesson("understand/testing-simulation-and-conformance"))
  const lab = get('[data-explorable="fork-vs-crash-lab"]')
  const left = () => element(lab, '[data-lane="left"]')
  const right = () => element(lab, '[data-lane="right"]')
  const act = async (command: string, proof: string) => {
    element(lab, '[data-command="' + command + '"]').click()
    await expect.poll(() => element(lab, "[role=status]").textContent).toContain(proof)
  }
  expect(Array.from(lab.querySelectorAll("button"), (button) => button.textContent)).toEqual([
    "Advance both +400\u00A0ms",
    "Resolve Lookup on both",
    "Reset to 600\u00A0ms",
  ])
  const initial = lab.textContent
  expect(left().textContent).toContain("1000\u00A0ms (400\u00A0ms left)")
  expect(left().querySelectorAll("li")).toHaveLength(3)
  expect(left().textContent).toContain("crash\u00A0· Noop")
  expect(right().textContent).toContain("1600\u00A0ms (1000\u00A0ms left)")
  expect(right().textContent).toContain("0 entries (cleared)")
  expect(right().querySelectorAll("li")).toHaveLength(0)
  await act("advance:400", "Waiting\u00A0#1 with 600\u00A0ms left")
  expect(left().textContent).toContain("Expired\u00A0#2")
  expect(element(left(), ".ts-timer").textContent).toBe("Committed deadline: Fired")
  expect(right().textContent).toContain("advance\u00A0· Noop")
  await act("resolve:both", "Stale (NotArmed)")
  expect(left().textContent).toContain("Expired\u00A0#2")
  expect(right().textContent).toContain('Found { name: "Ada" }\u00A0#2')
  expect(element(right(), ".ts-timer").textContent).toBe("Restarted deadline: Canceled")
  await act("reset", "400\u00A0ms left")
  expect(lab.textContent).toBe(initial)
  await act("resolve:both", "Begin\u00A0#2")
  expect(left().textContent).toContain('Found { name: "Ada" }\u00A0#3')
  expect(left().textContent).toMatch(/#2Begin\u00A0· Step.*#3resolve\u00A0· Step/u)
  expect(right().textContent).not.toContain("Begin")
  expect(right().textContent).toContain('Found { name: "Ada" }\u00A0#2')
  await act("reset", "400\u00A0ms left")
  await act("advance:400", "600\u00A0ms left")
  await act("advance:400", "200\u00A0ms left")
  await act("advance:400", "At 1800\u00A0ms")
  expect(element(left(), "li:last-child").textContent).toContain("advance\u00A0· Noop")
  expect(right().textContent).toContain("Expired\u00A0#2")
  expect(element(right(), "li:last-child").textContent).toContain("1400 → 1600\u00A0ms")
})
