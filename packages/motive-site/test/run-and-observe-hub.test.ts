// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Exit, Option, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { evaluate, initialTicketLifecycle } from "../src/demos/runAndObserve/ticketLifecycle.js"
import { outline } from "../src/lessons/outline.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { DocsPage } from "../src/pages/DocsPage.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"

const initial = initialTicketLifecycle()
const noted = { ...initial, commands: [...initial.commands, "AddNote"] as const }

it("keeps addressing, birth, refusal and termination distinct", () => {
  expect(evaluate({ ...initial, commands: ["Assign"] })).toEqual({ outcome: "NotStarted", live: undefined })
  const started = evaluate({ ...initial, commands: ["Start"] })
  expect(started.outcome).toBe("Started")
  expect(started.live?.frame).toMatchObject({ seq: 1, configuration: ["", "Unassigned"] })
  const refused = evaluate({ ...initial, commands: ["Start", "Resolve"] })
  expect(refused.outcome).toBe("Refused")
  expect(refused.live?.frame.seq).toBe(1)
  expect(refused.live?.timeline.entries).toHaveLength(1)
  expect(refused.live?.duties).toEqual([])
  const done = [...noted.commands, "Resolve"] as const
  expect(evaluate({ ...initial, commands: done }).live?.frame).toMatchObject({
    _tag: "Done",
    seq: 4,
    value: "Mina",
    configuration: ["", "Resolved"],
  })
  const ended = evaluate({ ...initial, commands: [...done, "Resolve"] })
  expect(ended.outcome).toBe("InstanceEnded")
  expect(ended.live?.frame.seq).toBe(4)
  expect(ended.live?.trusted).toEqual(Option.none())
  expect(ended.live?.publicOwner.value).toEqual(Option.none())
})

it("shows the committed head and its planned notification, including after a refusal", () => {
  for (const commands of [initial.commands, [...initial.commands, "Assign"] as const]) {
    const { live, outcome } = evaluate({ ...initial, commands })
    expect(outcome).toBe(commands.length === 2 ? "Handled" : "Refused")
    expect(live?.frame).toMatchObject({ seq: 2, configuration: ["", "Assigned"] })
    expect(live?.timeline.entries.at(-1)?.snapshot).toMatchObject({
      seq: 2,
      facets: { Assigned: { assignee: "Mina", note: { _tag: "None" } } },
    })
    expect(live?.duties).toEqual([
      {
        _tag: "Emit",
        address: "AssignedNotice",
        event: { _tag: "AssignedNotice", assignee: "Mina" },
        origin: { microstep: 1, statePath: "Unassigned" },
      },
    ])
    expect(Option.getOrThrow(live!.trusted)).toMatchObject({ assignee: "Mina", note: Option.none() })
  }
})

it("confirms a private edit at the new position without projecting it", () => {
  const { live } = evaluate(noted)
  expect(live?.timeline.entries.map(({ seq }) => seq)).toEqual([1, 2, 3])
  expect(live?.duties).toEqual([])
  expect(Option.getOrThrow(live!.trusted).note).toEqual(Option.some("Call after lunch"))
  expect(live?.after).toEqual({ chart: "Ticket", instance: "42", seq: 3 })
  expect(live?.publicOwner).toEqual({ position: live?.after, value: Option.some("Mina") })
  expect(live?.publicOwner.value).toEqual(evaluate(initial).live?.publicOwner.value)
  const longRun = evaluate({
    ...noted,
    commands: [...noted.commands, ...Array<"AddNote">(20).fill("AddNote")],
  })
  expect(longRun.live?.timeline.entries.at(-1)?.snapshot.seq).toBe(23)
})

it("forks the current frame with an empty trace and leaves Ticket/42 untouched", () => {
  expect(evaluate(noted).live?.fork.trace).toEqual([])
  const { live } = evaluate({ ...noted, forkCommands: ["Assign", "Resolve"] })
  expect(live?.fork.trace.map(({ outcome, step }) => [outcome, step?.committed])).toEqual([
    ["Unhandled", false],
    ["Step", true],
  ])
  expect(live?.fork.snapshot).toMatchObject({
    _tag: "Done",
    seq: 4,
    configuration: ["", "Resolved"],
    value: "Mina",
  })
  expect(live?.frame).toMatchObject({ _tag: "Running", seq: 3, configuration: ["", "Assigned"] })
  expect(live?.timeline.entries).toHaveLength(3)
})

const catalog = createSiteCatalog()
const id = "run-and-observe/overview"
const lesson = catalog.getLesson(id)!
const blocks = lesson.proseSections.flatMap((section) => section.blocks)
const Page = Html.component({
  name: "RunAndObserveTest",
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

it("publishes one explorable, its indexed outcome and a road map of 17 canonical destinations", async () => {
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  const { host } = await render()
  expect(host.querySelectorAll('[data-explorable="ticket-lifecycle"]')).toHaveLength(1)
  expect(host.querySelector(".ms-lesson-stage, .ms-exercises, .ms-lesson-beats, .ms-eyebrow")).toBeNull()
  expect(host.querySelector("#roadmap h2")?.textContent).toBe("Lifecycle and operations roadmap")
  const links = Array.from(host.querySelectorAll("#roadmap a"), (a) => a.getAttribute("href"))
  expect(new Set(links).size).toBe(17)
  const routes = outline.map(({ sectionId, slug }) => "/docs/" + sectionId + "/" + slug)
  for (const link of links) expect(routes).toContain(link)
  expect(links).toEqual(
    [
      "run-and-observe/engines",
      "run-and-observe/choose-an-engine",
      "run-and-observe/persistence-and-recovery",
      "versioning-and-migrations/overview",
      "deployment/overview",
      "run-and-observe/client-reads-and-timeline",
      "run-and-observe/selections-and-perspectives",
      "views-and-rpc/overview",
      "effect-ui/overview",
      "run-and-observe/simulation-and-trace",
      "run-and-observe/virtual-time",
      "run-and-observe/activity-and-child-outcomes",
      "run-and-observe/model-checking",
      "observability/overview",
      "observability/inspect-an-instance",
      "observability/explorer",
      "operations/overview",
    ].map((path) => "/docs/" + path),
  )
  const recovery = outline.find((item) => item.id === "run-and-observe/persistence-and-recovery")!
  expect(recovery.examples).toHaveLength(0)
  expect(recovery.sections.map(([id]) => id)).toEqual(
    expect.arrayContaining(["beat-1", "beat-2", "receiver-fences"]),
  )
  const block = blocks.find((b) => b._tag === "Explorable")!
  const record = buildSearchIndex(catalog).records.find(
    (r) => r.href === "/docs/" + id + "#from-value-to-live",
  )
  expect(record?.body).toContain(plainText(block.outcome))
  const { summary, full } = generateLlmsTxt(catalog)
  for (const text of [summary, full]) expect(text).toContain(block.outcome)
  const browser = createBrowserCatalog()
  await browser.loader(
    SiteRoute.DocsLesson({ params: { section: "run-and-observe", slug: "overview" } }),
  )?.()
  expect(browser.catalog.getLesson(id)).toBe(lesson)
  expect(browser.catalog.sourceIdentities).toEqual({})
})

it("keeps the live chart and standalone lifecycle source browser-safe and style clean", () => {
  const file = join(import.meta.dirname, "../src/demos/runAndObserve/ticketLifecycle.ts")
  const snippet = blocks.find((b) => b._tag === "Code")!
  expect(snippet.filename).toBe("run-and-observe-lifecycle.ts")
  for (const source of [readFileSync(file, "utf8"), snippet.code]) {
    expect(analyzeChartStyleSource(file, source)).toEqual([])
    expect(source).not.toContain("node:")
  }
})

it("adopts the SSR ticket and keeps the live, scoped and forked reads in sync across tabs", async () => {
  const { host, page } = await render()
  document.body.append(host)
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  const ticket = host.querySelector<HTMLElement>("[data-explorable]")!
  const text = () => ticket.textContent
  expect(text()).toContain("Running · #2 Assigned")
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(Page, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  expect(host.querySelector("[data-explorable]")).toBe(ticket)
  const button = (label: string) =>
    Array.from(ticket.querySelectorAll("button")).find((b) => b.textContent!.includes(label))!
  const click = async (label: string, expected: string) => {
    button(label).click()
    await expect.poll(text).toContain(expected)
  }
  expect(button("Start").disabled).toBe(true)
  const tab = button("1. Run")
  tab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }))
  await expect.poll(text).toContain("Emit AssignedNotice")
  expect(document.activeElement).toBe(button("2. Persist"))
  expect(text()).toContain("Planned emit")
  expect(JSON.parse(ticket.querySelector("pre")!.textContent!).seq).toBe(2)
  await click("Add private note", "Encoded timeline snapshot (#3)")
  await click("3. Read", "Call after lunch")
  expect(text()).toContain('position: #3 · value: Option.some("Mina")')
  await click("4. Rehearse", "Simulator fork (from #3)")
  await click("Fork: Try Assign", "Unhandled · Refused · committed: false")
  await click("Fork: Resolve", "Done · #4 Resolved")
  expect(text()).toContain("Running · #3 Assigned")
  await click("Reset fork", "Fork trace entries0")
  await click("Reset unborn", "Unborn")
  await click("1. Run", "Active path")
  await click("Assign Mina", "Last command resultNotStarted")
  await click("Start", "Running · #1 Unassigned")
  await click("Resolve", "Refused (seq unchanged)")
  await click("Reset assigned", "Running · #2 Assigned")
  await click("Resolve", "Done · #3 Resolved")
  await click("Resolve", "InstanceEnded")
})
