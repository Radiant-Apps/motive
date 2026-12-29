import { readFileSync } from "node:fs"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Exit, Fiber, Option, Result } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { liveReaders } from "../src/demos/inspectInstance/liveReaders.js"
import { parkedFence } from "../src/demos/inspectInstance/parkedFence.js"
import { inspectInstance } from "../src/lessons/wave2e/inspect-an-instance.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp, siteStyles } from "../src/pages/SiteApp.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"
import { renderSiteDocument } from "../src/server/render.js"
import { makeWorkbenchSlotRenderer } from "../src/workbench/LiveWorkbench.js"

it("keeps absence, nested options and terminal reads separate as retention advances", async () => {
  const ticket = liveReaders()
  onTestFinished(ticket.close)
  const unborn = ticket.display()
  for (const result of [unborn.head, unborn.owner, unborn.note, unborn.closedBy])
    expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "InstanceNotStarted" } })
  expect(unborn.streamError).toBe("InstanceNotStarted")
  expect(unborn.timeline.entries).toEqual([])
  expect(ticket.dispatch("Resolve").seq).toBe(0)
  const first = ticket.dispatch("Start")
  expect(first.observed).toMatchObject({ position: { seq: 1 }, value: Option.none() })
  expect(first.closed).toBe(false)
  expect(Result.getOrThrow(first.note)).toEqual(Option.none())
  expect(first.timeline.entries.map((row) => row.seq)).toEqual([1])
  expect(ticket.dispatch("Fork").branch).toMatchObject({ outcome: "Unhandled", snapshot: { seq: 1 } })
  const assigned = ticket.dispatch("Assign")
  expect(Result.getOrThrow(assigned.note)).toEqual(Option.some(Option.none()))
  expect(assigned.observed).toMatchObject({ position: { seq: 2 }, value: Option.some("Mina") })
  expect(assigned.emitted).toBe(true)
  expect(assigned.timeline.entries.map((row) => row.seq)).toEqual([2])
  expect(ticket.dispatch("Resume").replay).toMatchObject({ cursor: { seq: 2 }, snapshot: { seq: 2 } })
  expect(ticket.display().enabled.Recover).toBe(false)
  const forked = ticket.dispatch("Fork")
  expect(forked.branch?.snapshot).toMatchObject({ _tag: "Done", seq: 3, value: "Mina" })
  expect(Result.getOrThrow(forked.head)).toMatchObject({ _tag: "Running", seq: 2 })
  const noted = ticket.dispatch("AddNote")
  expect(Result.getOrThrow(noted.note)).toEqual(Option.some(Option.some("Call after lunch")))
  expect(Result.getOrThrow(noted.owner)).toMatchObject({ value: Option.some("Mina"), position: { seq: 3 } })
  expect(noted.observed).toBe(assigned.observed)
  expect(noted.closed).toBe(false)
  expect(noted.emitted).toBe(false)
  expect(noted.timeline.entries.map((row) => row.seq)).toEqual([3])
  expect(ticket.dispatch("Resume").replay).toMatchObject({
    _tag: "ChangesHistoryGap",
    expected: 2,
    observed: 3,
  })
  const recovery = ticket.dispatch("Recover").recovery!
  expect(recovery.head.seq).toBe(3)
  expect(recovery.next.pollUnsafe()).toBeUndefined()
  const done = ticket.dispatch("Resolve")
  const next = Option.getOrThrow(await Effect.runPromise(Fiber.join(recovery.next)))
  expect(next).toMatchObject({ cursor: { seq: 4 }, snapshot: { _tag: "Done", seq: 4, value: "Mina" } })
  expect(done.observed).toMatchObject({ position: { seq: 4 }, value: Option.none() })
  expect(done.closed).toBe(true)
  expect(done.emitted).toBe(true)
  expect(Result.getOrThrow(done.owner).value).toEqual(Option.none())
  expect(Result.getOrThrow(done.note)).toEqual(Option.none())
  expect(Option.getOrThrow(Result.getOrThrow(done.closedBy)).value).toBe("Mina")
  expect(done.timeline.entries.map((row) => row.seq)).toEqual([4])
  expect(ticket.dispatch("Resume").replay).toMatchObject({
    _tag: "ChangesHistoryGap",
    expected: 2,
    observed: 4,
  })
  const terminal = ticket.dispatch("Recover").recovery!
  expect(terminal.head.seq).toBe(4)
  expect(await Effect.runPromise(Fiber.join(terminal.next))).toEqual(Option.none())
})

it("releases waiting readers on a new probe and on scope close", () => {
  const ticket = liveReaders()
  for (const command of ["Start", "Assign", "AddNote", "Resume"]) ticket.dispatch(command)
  const first = ticket.dispatch("Recover").recovery!
  ticket.dispatch("Resume")
  expect(Exit.isFailure(first.next.pollUnsafe()!)).toBe(true)
  const replacement = ticket.dispatch("Recover").recovery!
  ticket.close()
  expect(Exit.isFailure(replacement.next.pollUnsafe()!)).toBe(true)
})

it("fences ordinary reads, keeps the diary and records only the matching repair", () => {
  const dispatch = parkedFence()
  const other = parkedFence()
  onTestFinished(dispatch.close)
  onTestFinished(other.close)
  expect(Result.getOrThrow(dispatch.display().owner)).toEqual(Option.some("Mina"))
  const { incidentId } = dispatch.dispatch("Park")
  expect(incidentId).toMatch(/^incident-/u)
  const fenced = dispatch.dispatch("Read")
  for (const result of [fenced.head, fenced.owner])
    expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "InstanceParked", incidentId } })
  expect(dispatch.dispatch("Timeline").timeline.entries.map((row) => row.seq)).toEqual([1, 2])
  const { evidence } = dispatch.dispatch("Ops")
  expect(evidence.parked).toMatchObject([{ incidentId }])
  expect(evidence.incident).toMatchObject({ incidentId, seq: 2, cause: [{ kind: "Fail", index: 0 }] })
  expect(evidence.disposition).toBeUndefined()
  const stale = dispatch.dispatch("Stale")
  expect(stale.conflict).toMatchObject({
    _tag: "ParkIncidentConflict",
    expected: "incident-stale",
    current: incidentId,
  })
  expect(stale.evidence.disposition).toBeUndefined()
  expect(stale.incidentId).toBe(incidentId)
  const repaired = dispatch.dispatch("Repair")
  expect(repaired.receipt).toMatchObject({
    incidentId,
    requestId: "repair-1",
    outcome: "Interrupted",
    seq: 3,
    pending: [],
  })
  expect(repaired.evidence.disposition).toEqual(repaired.receipt)
  expect(repaired.evidence.parked).toEqual([])
  expect(dispatch.dispatch("Ops").evidence.disposition).toEqual(repaired.receipt)
  expect(Result.getOrThrow(dispatch.dispatch("Read").head)).toMatchObject({ _tag: "Interrupted", seq: 3 })
  expect(dispatch.dispatch("Timeline").timeline.entries.map((row) => row.seq)).toEqual([1, 2, 3])
  expect(other.dispatch("Park").incidentId).toMatch(/^incident-/u)
})

it("keeps the faulting chart within the application style rules", () => {
  const source = new URL("../src/demos/inspectInstance/parkedFence.ts", import.meta.url)
  expect(analyzeChartStyleSource(source.pathname, readFileSync(source, "utf8"))).toEqual([])
})

it("publishes both readers and their results without a legacy lesson stage", async () => {
  const { lesson } = inspectInstance
  const href = "/docs/" + lesson.id
  const route = Option.getOrThrow(SiteRoute.parse(href))
  const browser = createBrowserCatalog()
  await browser.loader(route)!()
  expect(browser.catalog.getLesson(lesson.id)).toBe(lesson)
  expect(browser.catalog.sourceIdentities).toEqual({})
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const catalog = createSiteCatalog()
  const html = await renderSiteDocument({
    app: SiteApp,
    props: {
      catalog,
      initialRoute: route,
      initialPolarity: "dark",
      renderWorkbench: makeWorkbenchSlotRenderer(),
      workbenchOwnsBar: true,
    },
    route,
    polarity: "dark",
    assetBase: "/assets",
    files: { "site.js": "site.js" },
    extraCss: siteStyles,
  })
  const article = html.slice(html.indexOf("<article"), html.indexOf("</article>"))
  expect(article).toContain('data-explorable="live-readers"')
  expect(article).toContain('data-explorable="parked-fence"')
  expect(article).toContain("InstanceNotStarted")
  expect(article).toContain("Working")
  expect(article).toContain("not forked")
  expect(article).toContain("not run")
  expect(article).toContain("none yet")
  const prose = article.replace(/<(pre|code)\b[^>]*>.*?<\/\1>/gsu, "")
  expect(prose).not.toMatch(/\bStatechart\b/iu)
  expect(article).not.toMatch(
    /ms-lesson-stage|ms-exercises|ms-eyebrow|inspect-an-instance-01|\u2014|the guides/iu,
  )
  const records = buildSearchIndex(catalog).records
  const { summary, full } = generateLlmsTxt(catalog)
  const outcomes = lesson.proseSections.flatMap((section) =>
    section.blocks.flatMap((block) =>
      block._tag === "Explorable" ? [{ outcome: block.outcome, id: section.id }] : [],
    ),
  )
  expect(outcomes).toHaveLength(2)
  for (const { outcome, id } of outcomes) {
    expect(records.find((record) => record.href === href + "#" + id)?.body).toContain(plainText(outcome))
    expect(summary).toContain(outcome)
    expect(full).toContain(outcome)
  }
})
