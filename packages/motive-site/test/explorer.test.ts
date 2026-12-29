// @vitest-environment happy-dom
import { Effect, Exit, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { evaluateExplorer, initialExplorer, updateExplorer } from "../src/demos/explorer/explorerModel.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { DocsPage } from "../src/pages/DocsPage.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"
const catalog = createSiteCatalog()
const id = "observability/explorer"
const lesson = catalog.getLesson(id)!
const blocks = lesson.proseSections.flatMap((section) => section.blocks)
const Page = Html.component({
  name: "ExplorerTest",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view(h) {
    return DocsPage(h, {
      catalog,
      lesson,
      polarity: "dark",
      section: catalog.curriculum.find((s) => s.id === lesson.sectionId)!,
      sidebar: h.nav(),
      mobileSidebar: h.nav(),
    })
  },
})
async function render() {
  const page = await Effect.runPromise(HtmlServer.renderToHtml(Page, {}))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  host.innerHTML = page.html
  return { host, page }
}

it("projects one deterministic sequence and isolates a fork from subsequent live commits", () => {
  const start = evaluateExplorer(initialExplorer)
  expect(start).toMatchObject({ badge: "LIVE", selectedSeq: 4, liveHeadSeq: 4, state: { tab: "State" } })
  expect(start.liveFrame.configuration).toEqual(["", "Working", "Working.Assigned"])
  expect(start.inspection.views.now.snapshot.facets["Working.Assigned"]).toMatchObject({
    assignee: "Sam Rivera",
  })
  expect(start.rows.map((r) => r.occurredAt)).toEqual(
    [0, 1, 2, 3].map((i) => Date.parse("2026-01-15T10:00:00Z") + 1000 * i),
  )
  expect(start.signals.unresolved).toEqual([])
  expect(start.signals.executed).toHaveLength(1)
  const pin = evaluateExplorer(updateExplorer(start, "#2"))
  expect(pin).toMatchObject({ badge: "2 steps back", selectedSeq: 2, state: { tab: "Diff" } })
  expect(pin.inspection.views.step.result).toMatchObject({
    predecessorAvailable: true,
    dataChanges: [{ name: "Assigned.assignee", kind: "Added", after: "Sam Rivera" }],
  })
  expect(pin.inspection.views.step.result.dataChanges[0]!.before).toBeUndefined()
  const live = evaluateExplorer(updateExplorer(pin, "reassign"))
  expect(live).toMatchObject({ badge: "3 steps back", selectedSeq: 2, liveHeadSeq: 5 })
  expect(live.inspection.views.json.value).toEqual(pin.inspection.views.json.value)
  expect(live.liveFrame.states.at(-1)).toMatchObject({ assignee: "Ada Lin" })
  const cut = evaluateExplorer(updateExplorer(live, "withhold"))
  for (const view of [cut, evaluateExplorer(updateExplorer(cut, "#1"))])
    expect(view.inspection.views.step.result).toMatchObject({
      predecessorAvailable: false,
      dataChanges: [],
    })
  const fork = evaluateExplorer(updateExplorer(cut, "fork"))
  const done = evaluateExplorer(updateExplorer(fork, "fork-resolve"))
  expect(done.fork?.comparison).toMatchObject({
    statusChanged: true,
    live: { seq: 5, status: "Running" },
    fork: { seq: 3, status: "Done", activeStates: ["", "Resolved"] },
  })
  expect(done.fork?.session.snapshot).toMatchObject({
    value: { summary: "Fixed on fork", assignee: "Sam Rivera" },
  })
  expect(done.fork?.accepted.size).toBe(0)
  const back = evaluateExplorer(updateExplorer(done, "live"))
  expect(back).toMatchObject({ badge: "LIVE", selectedSeq: 5, state: { withholdPredecessor: false } })
  expect(back.inspection.views.step.result.predecessorAvailable).toBe(true)
})

it("withholds the diff at the real retention boundary and releases a pruned pin", () => {
  const pin = { ...initialExplorer, pinnedSeq: 2, liveCommands: Array<"reassign">(97).fill("reassign") }
  const edge = evaluateExplorer(pin)
  expect(edge).toMatchObject({ retainedStartSeq: 2, selectedSeq: 2, liveHeadSeq: 101 })
  expect(edge.inspection.views.step.result.predecessorAvailable).toBe(false)
  expect(edge.hasPredecessor).toBe(false)
  expect(updateExplorer(edge, "withhold")).toBe(edge.state)
  const withheld = evaluateExplorer({ ...pin, withholdPredecessor: true })
  expect(withheld.state.withholdPredecessor).toBe(false)
  const pruned = evaluateExplorer(updateExplorer(edge, "pause"))
  expect(pruned).toMatchObject({
    retainedStartSeq: 3,
    truncated: true,
    badge: "LIVE",
    selectedSeq: 102,
    state: { pinnedSeq: null },
  })
})

it("resumes a paused fork and assigns a new ticket without advancing live", () => {
  const send = (view: ReturnType<typeof evaluateExplorer>, command: string) =>
    evaluateExplorer(updateExplorer(view, command))
  const start = evaluateExplorer(initialExplorer)
  const paused = send(send(start, "#3"), "fork")
  expect([...paused.fork!.accepted]).toEqual(["Resume"])
  const restored = send(paused, "fork-resume")
  expect(restored.fork?.session.snapshot.states.at(-1)).toMatchObject({ assignee: "Sam Rivera" })
  expect(send(send(restored, "fork-pause"), "fork-resume").fork?.comparison.fork.activeStates).toEqual([
    "",
    "Working",
    "Working.Assigned",
  ])
  const birth = send(start, "#1")
  expect(birth.hasPredecessor).toBe(false)
  const assigned = send(send(birth, "fork"), "fork-assign")
  expect(assigned.fork?.comparison.facetDiffs).toMatchObject([
    { owner: "Working.Assigned", live: { assignee: "Sam Rivera" }, fork: { assignee: "Ada Lin" } },
  ])
  expect(assigned.liveHeadSeq).toBe(4)
})

it("indexes the outcome, links to the full Workbench and loads without a beat", async () => {
  const { host } = await render()
  expect(lesson).toMatchObject({ pageLayout: "hub", companionScenario: "ticket", beats: [], exercises: [] })
  expect(host.querySelector(".ms-eyebrow,.ms-lesson-stage,.ms-exercises")).toBeNull()
  expect(host.querySelectorAll("[data-explorable]")).toHaveLength(1)
  for (const name of [
    "ReadModel.projectInspection",
    "views.step.result.predecessorAvailable",
    "ReadModelProjectionError",
    "Scrubber.createForkSession",
    "ReadModel.exportStatechart",
  ]) {
    const code = Array.from(host.querySelectorAll(".ms-inline-code")).find(
      (element) => element.textContent === name,
    )!
    expect(code.querySelectorAll("wbr").length).toBeGreaterThanOrEqual(2)
  }
  expect(host.querySelector('a[href="/workbench?scenario=ticket"]')).not.toBeNull()
  for (const link of host.querySelectorAll('a[href^="/docs/"]'))
    expect(catalog.getLesson(link.getAttribute("href")!.slice(6))).toBeDefined()
  const block = blocks.find((b) => b._tag === "Explorable")!
  const index = buildSearchIndex(catalog)
  expect(index.records.find((r) => r.href === "/docs/" + id + "#pin-inspect-fork")?.body).toContain(
    plainText(block.outcome),
  )
  const { summary, full } = generateLlmsTxt(catalog)
  for (const text of [summary, full]) expect(text).toContain(block.outcome)
  const browser = createBrowserCatalog()
  await browser.loader(SiteRoute.DocsLesson({ params: { section: "observability", slug: "explorer" } }))?.()
  expect(browser.catalog.getLesson(id)).toBe(lesson)
})

it("hydrates in place and keeps navigation, live commands and fork controls independent", async () => {
  const { host, page } = await render()
  document.body.append(host)
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  const ticket = host.querySelector<HTMLElement>('[data-explorable="workbench-explorer"]')!
  expect(ticket.textContent).toContain("Sam Rivera")
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(Page, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  expect(host.querySelector("[data-explorable]")).toBe(ticket)
  const button = (label: string) =>
    Array.from(ticket.querySelectorAll("button")).find((b) => b.textContent === label)!
  const click = async (label: string, expected: string) => {
    button(label).click()
    await expect.poll(() => ticket.textContent).toContain(expected)
  }
  expect(ticket.querySelectorAll(".ex-node")).toHaveLength(7)
  expect(ticket.querySelector(".ex-rule")?.textContent).toBe("Resume · Paused → LastWorking")
  expect(ticket.querySelector('[data-kind="History"]')?.textContent).toBe("H*LastWorking")
  await click("#3Pause", "1 step back")
  expect(ticket.querySelector("[data-entered]")?.textContent).toContain("Paused")
  await click("Fork at #3", "FORK @ #3")
  const forkButton = (label: string) =>
    Array.from(ticket.querySelectorAll<HTMLButtonElement>(".ex-fork button")).find(
      (b) => b.textContent === label,
    )!
  forkButton("Resume").click()
  await expect.poll(() => ticket.querySelector(".ex-fork")?.textContent).toContain("0 facet changes")
  await click("Close fork", "Fork at #3")
  await click("#1Start", "3 steps back")
  expect(button("Withhold predecessor from diff").disabled).toBe(true)
  expect(ticket.querySelector(".ex-warning")?.textContent).toContain("Exact predecessor unavailable.")
  await click("#2Assign", "2 steps back")
  expect(button("Diff").getAttribute("aria-selected")).toBe("true")
  expect(ticket.textContent).toContain('absent → "Sam Rivera"')
  await click("Assign (Ada)", "3 steps back")
  expect(ticket.querySelector("[aria-current=step]")?.textContent).toBe("#2Assign")
  await click("Withhold predecessor from diff", "Predecessor withheld. Facet changes cannot be determined.")
  expect(button("#1Start").disabled).toBe(false)
  await click("Fork at #2", "FORK @ #2")
  forkButton("Resolve").click()
  await expect.poll(() => ticket.textContent).toContain("Done · Resolved")
  expect(ticket.textContent).toContain("Done. This fork is terminal.")
  expect(ticket.querySelector(".ex-fork")?.textContent).toContain('assignee = "Ada Lin"')
  expect(ticket.querySelector(".ex-fork")?.textContent).toContain('assignee = "Sam Rivera"')
  expect(forkButton("Resume").disabled).toBe(true)
  expect(ticket.textContent).toContain("LIVE @ #5")
  await click("Pause", "4 steps back")
  expect(button("Resume").disabled).toBe(false)
  expect(button("Resolve").disabled).toBe(true)
  expect(ticket.textContent).toContain("Done · Resolved")
  button("Diff").dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
  )
  await expect.poll(() => ticket.querySelector("pre")?.textContent).toContain("Sam Rivera")
  expect(document.activeElement).toBe(button("JSON"))
  expect(JSON.parse(ticket.querySelector("pre")!.textContent!).seq).toBe(2)
  await click("Close fork", "Fork at #2")
  await click("Return to live", "#6 / #6")
  expect(button("Withhold predecessor from diff").getAttribute("aria-pressed")).toBe("false")
  await click("State", "Waiting on customer")
  await click("Resume", "Ada Lin")
  await click("Resolve", "Shipped fix")
  expect(button("Fork at #8").disabled).toBe(true)
  await click("Reset", "#4 / #4")
  expect(ticket.textContent).toContain("Sam Rivera")
})
