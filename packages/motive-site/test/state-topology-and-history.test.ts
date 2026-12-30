// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  advance,
  edit,
  editAndPause,
  evidence,
  fields,
  open,
  regions,
  resume,
  startDesk,
  startDraft,
} from "../src/demos/topology/runtime.js"
import { SiteApp } from "../src/pages/SiteApp.js"

it("runs the fallback producer and history emit only while the bookmark is empty", () => {
  const start = startDraft()
  expect(evidence(start.trace).saved).toBe(false)
  expect(evidence(open(start, "Shallow").trace).entries).toEqual(["Workspace", "Editing", "Outline"])
  const first = open(start, "Deep")
  expect(evidence(first.trace)).toMatchObject({
    entries: ["Workspace", "Editing", "Body"],
    emit: { address: "FallbackUsed", phase: "history" },
  })
  expect(fields(first.snapshot)).toMatchObject({
    paragraph: "First-visit fallback",
    fallbackRuns: 1,
    editingEntries: 1,
  })
  const second = open(edit(first, "Pause"), "Deep")
  expect(evidence(second.trace).emit).toBeUndefined()
  expect(fields(second.snapshot)).toMatchObject({
    paragraph: "First-visit fallback",
    fallbackRuns: 1,
    editingEntries: 2,
  })
  expect(fields(start.snapshot).fallbackRuns).toBe(0)
})

it("forks the saved frame without reviving the timer or mutating other branches", () => {
  const paused = editAndPause()
  const retired = paused.trace.at(-2)!.step!.snapshot.timers[0]!.ref
  expect(evidence(paused.trace)).toMatchObject({
    exits: ["Body", "Editing", "Workspace"],
    saved: true,
    stopped: retired,
  })
  for (const [route, leaf, title, paragraph] of [
    ["Ordinary", "Overview", undefined, undefined],
    ["Shallow", "Outline", "Topology guide", undefined],
    ["Deep", "Body", "Topology guide", "Saved before pause"],
  ] as const) {
    const fork = open(paused, route)
    expect(evidence(fork.trace).entries.at(-1)).toBe(leaf)
    const current = fields(fork.snapshot)
    expect(current).toMatchObject({
      branch: title ? "release-notes" : "main",
      title,
      paragraph,
      editingEntries: title ? 2 : 1,
      fallbackRuns: 0,
    })
    expect(current.timer?.ref).not.toBe(retired)
    expect(current.timer?.deadline).toBe(title ? 30000 : undefined)
  }
  expect(paused.snapshot.configuration).toEqual(["", "Standby"])
  expect(paused.snapshot.timers).toEqual([])
})

it("fills unnamed regions, then preserves the direct regions or the complete active paths", () => {
  const start = startDesk("Default")
  const shallow = resume(start, "Shallow")
  const deep = resume(start, "Deep")
  expect(evidence(shallow.trace).entries).toEqual([
    "Reviewing",
    "Legal",
    "LegalReview",
    "Security",
    "SecurityQueue",
  ])
  expect(evidence(deep.trace).entries).toEqual([
    "Reviewing",
    "Legal",
    "LegalQueue",
    "Security",
    "SecurityAudit",
  ])
  expect(evidence(startDesk("Single").trace).entries.slice(1)).toEqual(evidence(shallow.trace).entries)
  const ordinary = resume(start, "Ordinary")
  const legal = advance(ordinary, "AdvanceLegal")
  expect(evidence(legal.trace).exits).toEqual(["LegalQueue"])
  const advanced = advance(legal, "AdvanceSecurity")
  expect(evidence(startDesk("Both").trace).entries.slice(1)).toEqual(
    evidence(advanced.trace).active.slice(1),
  )
  const paused = advance(advanced, "Pause")
  expect(evidence(paused.trace).exits).toEqual([
    "SecurityAudit",
    "Security",
    "LegalReview",
    "Legal",
    "Reviewing",
  ])
  expect(regions(resume(paused, "Ordinary").snapshot)).toEqual(regions(ordinary.snapshot))
  expect(regions(resume(paused, "Shallow").snapshot)).toMatchObject([
    { leaf: "LegalQueue", value: "Ada", detail: undefined },
    { leaf: "SecurityQueue", value: "strict", detail: undefined },
  ])
  expect(regions(resume(paused, "Deep").snapshot)).toMatchObject([
    { leaf: "LegalReview", value: "Ada", detail: "NDA checked" },
    { leaf: "SecurityAudit", value: "strict", detail: "SEC-14" },
  ])
})

it("hydrates both labs at the original anchors and resets them independently", async () => {
  const catalog = createSiteCatalog()
  const id = "understand/state-topology-and-history"
  const props = { catalog, initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/" + id)) }
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  const draft = host.querySelector("#returns #beat-1 + [data-explorable=draft-session]")!
  const desk = host.querySelector("#parallel-and-initial #beat-2 + [data-explorable=release-desk]")!
  expect(host.querySelector("#first-entry")).toBeTruthy()
  expect(host.querySelectorAll("article details.ms-source-fold:not([open])")).toHaveLength(2)
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  async function click(lab: Element, action: string, text: string) {
    lab.querySelector<HTMLButtonElement>('[data-command="' + action + '"]')!.click()
    await expect.poll(() => lab.querySelector("[role=status]")?.textContent).toContain(text)
  }
  const states = (status: string) =>
    Array.from(draft.querySelectorAll(`[data-status=${status}]`), (el) => el.getAttribute("data-state"))
  const preset = () => draft.querySelector(".th-scenarios [aria-pressed=true]")?.textContent
  expect(preset()).toBe("Edit & pause")
  expect(states("active")).toEqual([])
  expect(states("saved")).toEqual(["Workspace", "Editing", "Body"])
  expect(draft.querySelector(".th-path")?.textContent).toContain("Standby")
  expect(desk.querySelector(".th-tracks")?.textContent).toContain("SecurityQueue")
  await click(draft, "Shallow", "Editor → Workspace → Editing → Outline")
  expect(states("saved")).toEqual([])
  expect(states("active")).toEqual(["Workspace", "Editing", "Outline"])
  expect(draft.querySelector(".th-tree")?.textContent).toContain("Topology guide")
  expect(draft.querySelector(".th-tree")?.textContent).not.toContain("Saved before pause")
  await click(draft, "Ordinary", "Editor → Workspace → Overview")
  expect(states("active")).toEqual(["Workspace", "Overview"])
  await click(draft, "FirstVisit", "Standby")
  expect(preset()).toBe("No bookmark yet")
  expect(states("active")).toEqual([])
  await click(draft, "Deep", "phase: history")
  await click(draft, "Pause", "Before pause")
  expect(preset()).toBeUndefined()
  await click(draft, "EditPause", "Topology guide")
  await click(draft, "Shallow", "Editor → Workspace → Editing → Outline")
  await click(draft, "Deep", "Saved before pause")
  await click(desk, "Both", "SEC-00")
  await click(draft, "Reset", "Standby")
  expect(desk.querySelector("[aria-pressed=true]")?.textContent).toContain("Orthogonal initial")
  expect(desk.querySelectorAll(".th-options button:disabled")).toHaveLength(3)
  await click(desk, "Pause", "Suspended")
  expect(desk.querySelector(".th-parallel")?.getAttribute("data-status")).toBe("saved")
  await click(desk, "Shallow", "SecurityQueue")
  expect(desk.querySelector(".th-parallel")?.getAttribute("data-status")).toBe("active")
  await click(desk, "Default", "ReleaseDesk → Reviewing")
  expect(desk.querySelector("[data-command=Ordinary]")?.getAttribute("aria-pressed")).toBe("true")
})
