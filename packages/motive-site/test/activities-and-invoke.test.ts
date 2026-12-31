// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Simulator } from "@radiantops/motive"
import { Effect, Exit, Option, Result, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  Cancel,
  CodeScanChart,
  FileChecked,
  RunScan,
  Start,
} from "../src/demos/activities-and-invoke/code-scan.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const catalog = createSiteCatalog()
const lesson = catalog.getLesson("side-effects/activities-and-invoke")!
const excerpts = new Map(
  lesson.proseSections
    .flatMap((section) => section.blocks)
    .flatMap((block) => (block._tag === "Code" ? [[block.filename!, block.code] as const] : [])),
)
const props = {
  catalog,
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/side-effects/activities-and-invoke")),
}

async function open() {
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
  const plate = host.querySelector<HTMLElement>('[data-explorable="code-scan-plate"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const pod = () => plate.querySelector<HTMLElement>(".sc-pod")!.dataset
  const shown = () => ({
    readout: [...plate.querySelector('[role="status"]')!.children].map((part) => part.textContent),
    accepts: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command),
    // A block that has just left keeps its last value, and only data-in says that it is gone.
    fields: Object.fromEntries(
      [...plate.querySelectorAll<HTMLElement>('[data-field][data-in="true"]')].map((part) => [
        part.dataset.field,
        part.querySelector(".sc-value")!.textContent,
      ]),
    ),
    armed: pod().armed !== undefined,
    retired: pod().retired !== undefined,
  })
  const opening = shown()
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  const press = (label: string) =>
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()
  return { host, plate, chips, pod, shown, opening, press }
}

const prId = '"#418"'
const queued = {
  readout: ["#1 · CodeScan.Queued", "RunScan idle"],
  accepts: ["Start"],
  fields: { prId },
  armed: false,
  retired: false,
}
const scanning = (seq: number, run: number, checked: number, late = false) => ({
  readout: [`#${seq} · CodeScan.Scanning`, `RunScan armed (run #${run} · checked ${checked})`],
  accepts: ["FileChecked", "Done", "Error", "Cancel", ...(late ? ["Late Done"] : [])],
  fields: { prId, checked: `"${checked}"` },
  armed: true,
  retired: false,
})

it("streams progress from the live run, finishes it, and Reset opens a new CodeScan", async () => {
  const { shown, opening, press, chips, pod } = await open()
  expect(opening).toEqual(queued)
  expect(shown()).toEqual(queued)
  expect(chips().map((chip) => chip.textContent)).toEqual([
    "Start",
    "FileChecked",
    "Done",
    "Error",
    "Cancel",
    "Late Done",
  ])
  press("Start")
  await expect.poll(shown).toEqual(scanning(2, 1, 0))
  expect(pod().tick).toBeUndefined()
  press("FileChecked")
  await expect.poll(shown).toEqual(scanning(3, 1, 1))
  const tick = pod().tick
  press("FileChecked")
  await expect.poll(shown).toEqual(scanning(4, 1, 2))
  // Each report plays its pulse again.
  expect(pod().tick).not.toBe(tick)
  press("Done")
  await expect.poll(shown).toEqual({
    ...queued,
    readout: ["#5 · CodeScan.Reviewed", "RunScan Done · findings 0"],
    accepts: ["Reset"],
    fields: { prId, findings: '"0"' },
  })
  press("Reset")
  await expect.poll(shown).toEqual(queued)
  press("Start")
  await expect.poll(shown).toEqual(scanning(2, 1, 0))
})

it("refuses a cancelled run's late Done, both unarmed and after a new run has started", async () => {
  const { shown, press, pod } = await open()
  press("Start")
  await expect.poll(shown).toEqual(scanning(2, 1, 0))
  press("Cancel")
  const cancelled = {
    ...queued,
    readout: ["#3 · CodeScan.Queued", "RunScan interrupted (run #1 retired)"],
    accepts: ["Start", "Late Done"],
    retired: true,
  }
  await expect.poll(shown).toEqual(cancelled)
  press("Late Done")
  const refused = {
    ...cancelled,
    readout: ["#3 · CodeScan.Queued", "Late Done refused · Stale (NotArmed)"],
  }
  await expect.poll(shown).toEqual(refused)
  const flash = pod().stale
  press("Late Done")
  await expect.poll(() => pod().stale).not.toBe(flash)
  expect(shown()).toEqual(refused)

  press("Start")
  await expect.poll(shown).toEqual(scanning(4, 2, 0, true))
  press("FileChecked")
  await expect.poll(shown).toEqual(scanning(5, 2, 1, true))
  press("Late Done")
  await expect.poll(shown).toEqual({
    ...scanning(5, 2, 1, true),
    readout: ["#5 · CodeScan.Scanning", "Late Done refused · Stale (Superseded)"],
  })
  // The refusal left the second run alone, so it can still report and fail.
  press("FileChecked")
  await expect.poll(shown).toEqual(scanning(6, 2, 2, true))
  press("Error")
  await expect.poll(shown).toEqual({
    ...queued,
    readout: ["#7 · CodeScan.Failed", 'RunScan Error · "429 quota"'],
    accepts: ["Start", "Late Done"],
    fields: { prId, reason: '"429 quota"' },
    retired: true,
  })
  press("Start")
  await expect.poll(shown).toEqual(scanning(8, 3, 0, true))
})

it("draws only the words that belong on each plate", async () => {
  const { host, plate, press, shown } = await open()
  const words = (svg: Element) =>
    new Set(
      [...svg.querySelectorAll("text")].map((text) => text.textContent).filter((text) => text !== '""'),
    )
  const engraved = ["CodeScan", "Queued", "Scanning", "Failed", "Reviewed", "RunScan"]
  const names = ["prId", "checked", "reason", "findings"]
  expect(words(plate.querySelector("svg")!)).toEqual(new Set([...engraved, ...names, prId]))
  press("Start")
  await expect.poll(shown).toEqual(scanning(2, 1, 0))
  expect(words(plate.querySelector("svg")!)).toEqual(new Set([...engraved, ...names, prId, '"0"']))

  const cutaway = host.querySelector('[data-explorable="activity-boundary-cutaway"]')!
  expect(cutaway.getAttribute("role")).toBe("img")
  expect(cutaway.querySelector("button, a")).toBeNull()
  const drawings = [...cutaway.querySelectorAll("svg")]
  expect(drawings).toHaveLength(2)
  for (const svg of drawings)
    expect(words(svg)).toEqual(
      new Set([
        "Snapshot",
        "Effect Layer",
        "RunScan",
        "prId",
        "sha",
        prId,
        '"a1b2c3"',
        "#2 Scanning",
        "idempotencyKey",
        "send",
        "Done",
        "Error",
        "Defect",
      ]),
    )
  for (const drawing of host.querySelectorAll("[data-explorable]"))
    expect(drawing.getAttribute("aria-label") + drawing.textContent!).not.toContain("—")
})

it("quotes the chart that the page runs", () => {
  const spaceless = (text: string) => text.replaceAll(/^export |\s+|,(?=\s*[)\]}])/gmu, "")
  const source = readFileSync(
    join(import.meta.dirname, "../src/demos/activities-and-invoke/code-scan.ts"),
    "utf8",
  )
  expect(spaceless(source)).toBe(spaceless(excerpts.get("code-scan.ts")!))
})

it("keeps one run through FileChecked and fences it once Cancel retires it", () => {
  let sim = Effect.runSync(Simulator.make(CodeScanChart, { input: { prId: "#418" } }))
  sim = Result.getOrThrow(sim.send(Start.make({ sha: "a1b2c3" })))
  const [first] = sim.snapshot.activities
  expect(first!.input).toEqual({ prId: "#418", sha: "a1b2c3" })
  // FileChecked is private to the run, so a caller cannot forge it.
  expect(CodeScanChart.accepts).not.toContain(FileChecked)
  sim = Result.getOrThrow(sim.send(Cancel.make({})))
  expect(sim.snapshot.activities).toEqual([])
  sim = Result.getOrThrow(sim.send(Start.make({ sha: "a1b2c3" })))
  expect(sim.snapshot.activities[0]!.ref).not.toBe(first!.ref)
  const late = Result.getOrThrow(sim.resolve(RunScan, { findings: 0 }, { ref: first!.ref }))
  expect(late.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "Superseded" })
  expect(late.snapshot).toEqual(sim.snapshot)
})
