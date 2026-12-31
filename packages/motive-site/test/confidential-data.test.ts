// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Exit, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { requirements, runCounter, text, unmounted, type Report } from "../src/demos/confidential/engine.js"
import { failureLab, sentinelLab } from "../src/demos/confidential/labs.js"
import { sentinel } from "../src/lessons/wave2d/charts/private03.js"
import { confidentialData } from "../src/lessons/wave2d/confidentialData.js"

const matches = (report: Report) => Object.fromEntries(report.scans.map((row) => [row.label, row.matches]))

it("keeps the original fragments and browser files independently of the labs", () => {
  const { lesson, examples } = confidentialData
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "private-boundary",
    "requirement-closure",
    "acquisition-and-cleanup",
    "where-protection-stops",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Subheading")).toHaveLength(0)
  expect(blocks.filter((b) => b._tag === "Table")).toHaveLength(1)
  expect(lesson.proseSections.flatMap((s) => s.headingAlias ?? [])).toEqual(["beat-1", "beat-2", "beat-3"])
  expect(blocks.filter((b) => b._tag === "Explorable")).toEqual([sentinelLab, failureLab])
  expect(examples).toHaveLength(3)
  expect(new Set(examples.map((example) => example.summary)).size).toBe(3)
  for (const [i, example] of examples.entries()) {
    const n = "0" + (i + 1)
    expect(example).toMatchObject({
      id: "confidential-and-external-data-" + n,
      mode: "browser",
      lessonId: lesson.id,
      filename: "confidential-and-external-data.ts",
    })
    expect(example.summary).toMatch(/resolve/i)
    expect(example.summary).not.toBe(lesson.summary)
    expect(example.beatId).toBeUndefined()
    expect(example.sourceCode).toBe(
      readFileSync(join(import.meta.dirname, "../src/lessons/wave2d/charts/private" + n + ".ts"), "utf8"),
    )
  }
  for (const file of ["engine.ts", "labs.ts", "styles.ts"]) {
    const source = readFileSync(join(import.meta.dirname, "../src/demos/confidential", file), "utf8")
    expect(source).not.toContain("node:")
    expect(analyzeChartStyleSource(file, source)).toEqual([])
  }
})

it("rejects the open root before the first commit", async () => {
  expect(requirements(false)).toBe(1)
  expect(requirements(true)).toBe(0)
  expect(await Effect.runPromise(unmounted)).toEqual({
    error: "ResourceRequirementsNotClosed",
    seq: 0,
    entries: [],
  })
})

it("counts the live input through both hooks and distinguishes the saved copy", async () => {
  const clean = await Effect.runPromise(runCounter("clean"))
  expect(clean.start).toBe("Started")
  expect(clean.seq).toBe(2)
  expect(clean.trace).toEqual([
    ["acquire", "draft.md"],
    ["CountWords", text],
    ["release", "value.text · 5 words · Success"],
    ["Commit #2", "words: 5"],
    ["releaseGrant", "Succeeded · commit #2 · value absent"],
  ])
  expect(clean.scans.every((s) => s.matches === 0)).toBe(true)
  expect(clean.logs.matches).toBe(0)
  expect(JSON.parse(clean.scans.find((s) => s.label === "Activity input")!.data)).toEqual({
    document: { key: "draft.md", permits: 1, contention: "FailFast" },
  })
  const unsafe = await Effect.runPromise(runCounter("field"))
  expect(unsafe.trace).toEqual([["init", "unsafeText: " + text], ...clean.trace])
  expect(matches(unsafe)).toEqual({
    "Snapshot at admission": 1,
    "Activity input": 0,
    "Admitted claims": 0,
    "Provider ledger": 0,
    "Outcome snapshot": 1,
    "Committed state": 1,
    "Public Selection": 1,
    "Timeline row #2": 1,
    "Timeline event": 0,
  })
})

it("distinguishes a key leak at admission from a preview returned on Done", async () => {
  const key = await Effect.runPromise(runCounter("key"))
  const copy = await Effect.runPromise(runCounter("copy"))
  expect(matches(key)).toMatchObject({
    "Activity input": 1,
    "Admitted claims": 2,
    "Provider ledger": 2,
    "Committed state": 0,
  })
  expect(matches(copy)).toMatchObject({
    "Snapshot at admission": 0,
    "Committed state": 1,
    "Public Selection": 1,
    "Timeline row #2": 1,
  })
})

it.each(["parse", "acquire"] as const)(
  "retains the %s failure in the retry journal and error patch",
  async (mode) => {
    const report = await Effect.runPromise(runCounter(mode))
    expect(report.outcome).toBe(mode === "parse" ? "ParseError" : "Unreadable")
    expect(report.trace.filter(([step]) => step === "CountWords")).toHaveLength(mode === "parse" ? 2 : 0)
    expect(matches(report)).toMatchObject({
      "Retry journal": 2,
      "Outcome snapshot": 1,
      "Timeline row #4": 1,
      "Timeline event": 0,
    })
    expect(JSON.parse(report.scans.find((row) => row.label === "Timeline event")!.data)).toEqual({
      _tag: "Outcome",
    })
  },
)

it("compares the native defect with redacted evidence and captures both host reports", async () => {
  const caught = await Effect.runPromise(runCounter("caught"))
  expect(caught.native.map((r) => r.matches)).toEqual([1, 1, 0])
  expect(JSON.parse(caught.native[2]!.data)).toEqual([{ kind: "Die", index: 0 }])
  expect(caught.logs.matches).toBe(1)
  const parked = await Effect.runPromise(runCounter("park"))
  expect(parked.seq).toBe(1)
  expect(matches(parked)).toMatchObject({ "Stored incident": 0, "Timeline row #1": 0 })
  expect(matches(parked)).not.toHaveProperty("Outcome snapshot")
  expect(parked.logs.matches).toBe(1)
  const logged = await Effect.runPromise(runCounter("log"))
  expect(logged.trace).toContainEqual(["Effect.log", sentinel])
  expect(logged.logs.matches).toBe(1)
  expect(logged.scans.every((s) => s.matches === 0)).toBe(true)
})

it("hydrates independent scans and resets the selected configuration", async () => {
  const app = Html.component({ name: "DraftTest", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: () => null,
    view: (h) => h.div(sentinelLab.render(h, "scan"), failureLab.render(h, "probe")),
  })
  const host = document.createElement("div")
  const scope = await Effect.runPromise(Scope.make())
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  const page = await Effect.runPromise(HtmlServer.renderToHtml(app, {}))
  host.innerHTML = page.html
  document.body.append(host)
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(app, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  const scan = host.querySelector('[data-explorable="draft-scan"]')!
  const probe = host.querySelector('[data-explorable="draft-probe"]')!
  const click = (lab: Element, id: string) =>
    lab.querySelector<HTMLButtonElement>('[data-command="' + id + '"]')!.click()
  const status = (lab: Element) => lab.querySelector('[role="status"]')?.textContent
  await expect.poll(() => status(scan)).toContain("Public Selection")
  await expect.poll(() => status(probe)).toContain("Committed state")
  expect(probe.querySelector('[data-command="copy"]')?.getAttribute("aria-pressed")).toBe("true")
  expect(probe.textContent).not.toContain("The logger here")
  for (const row of host.querySelectorAll<HTMLElement>("[data-surface]")) {
    const data = row.querySelector("code")!.textContent
    expect(data).toBe(JSON.stringify(JSON.parse(data), null, 2))
    const marks = [...row.querySelectorAll("mark")].map((m) => m.textContent)
    expect(marks).toEqual(Array(Number(row.dataset.matches)).fill(sentinel))
  }
  click(scan, "clean")
  await expect.poll(() => status(scan)).toContain("No matches")
  expect(scan.querySelector("mark")).toBeNull()
  click(scan, "open")
  await expect.poll(() => status(scan)).toContain("ResourceRequirementsNotClosed")
  click(probe, "log")
  await expect.poll(() => status(probe)).toContain("Host Effect logger")
  expect(probe.textContent).toContain("The logger here")
  click(scan, "mount")
  await expect.poll(() => status(scan)).toContain("No matches")
  click(scan, "reset")
  await expect.poll(() => status(scan)).toContain("Public Selection")
  expect(status(probe)).toContain("Host Effect logger")
})
