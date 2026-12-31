// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import * as harness from "../src/demos/model-checking/harness.js"
import * as witness from "../src/demos/model-checking/witness.js"
import { SiteApp } from "../src/pages/SiteApp.js"

it("replays the witness the checker found, on both Escrows", () => {
  expect([witness.verdict(false), witness.verdict(true)]).toEqual(["Violated", "Passed"])
  expect([witness.lastStep(false), witness.lastStep(true)]).toEqual([2, 3])
  const path = (exit: boolean) =>
    Array.from({ length: witness.lastStep(exit) + 1 }, (_, step) => witness.replay(exit, step))
  const start = [
    { status: "Running", leaf: "Funded", commits: 0 },
    { status: "Running", leaf: "Disputed", commits: 1 },
    { status: "Running", leaf: "Frozen", commits: 2 },
  ]
  expect(path(false)).toEqual(start)
  expect(path(true)).toEqual([...start, { status: "Done", leaf: "Refunded", commits: 3 }])
})

it("passes the hopeful harness and the closed Worker, and strands the honest harness", () => {
  expect(harness.verdicts).toEqual({ hopeful: "Passed", honest: "Violated", inside: "Passed" })
  expect(harness.replay(false)).toEqual({ status: "Running", leaf: "Running", steps: [] })
  expect(harness.replay(true)).toEqual({
    status: "Running",
    leaf: "NeedsAttention",
    steps: ['rejectChild Worker "Busy"'],
  })
})

async function open(name: string) {
  const props = {
    catalog: createSiteCatalog(),
    initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/run-and-observe/model-checking")),
  }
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
  const plate = host.querySelector(`[data-explorable="${name}"]`)!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const labels = () => [...new Set([...plate.querySelectorAll("svg text")].map((text) => text.textContent))]
  const shown = () => ({
    says: plate.querySelector('[role="status"]')!.textContent,
    ready: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.textContent),
    lit: plate.querySelectorAll(".mc-lamp[data-on]").length,
  })
  // A press may repaint the plate, and never resize it or add words of its own.
  const still = () => ({
    drawings: [...plate.querySelectorAll("svg")].map((svg) => svg.getAttribute("viewBox")),
    parts: [...plate.children].map((part) => part.className),
    chips: chips().length,
    caption: plate.querySelector("figcaption")!.textContent,
  })
  const opening = shown()
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  expect(shown()).toEqual(opening)
  expect(plate.outerHTML).not.toContain("\u2014")
  const size = still()
  const press = async (command: string, expected: ReturnType<typeof shown>) => {
    chips()
      .find((chip) => chip.dataset.command === command)!
      .click()
    await expect.poll(shown).toEqual(expected)
    expect(still()).toEqual(size)
  }
  return { plate, opening, labels, press }
}

it("traps the escrow, opens the exit, and settles it", async () => {
  const { plate, opening, labels, press } = await open("escrow-explorer")
  const leaf = () => plate.querySelector("svg")!.dataset.leaf
  const stamps = () => plate.querySelectorAll(".iso-stamp-dot").length
  const words = ["Funded", "Disputed", "Frozen", "Released", "Refunded"]
  const events = ["Release", "OpenDispute", "Freeze", "AwardRefund"]
  const labelled = (verdict: string) => [...words, ...events, verdict].toSorted()
  const chips = (exit: string) => ["Step witness", exit, "Reset"]
  const start = {
    says: "Step 0: Running Funded, verdict Violated",
    ready: ["Step witness", "Add Frozen exit"],
    lit: 1,
  }
  expect(opening).toEqual(start)
  expect(labels().toSorted()).toEqual(labelled("Violated"))
  const disputed = {
    says: "Step 1: Running Disputed, verdict Violated",
    ready: chips("Add Frozen exit"),
    lit: 1,
  }
  await press("Step", disputed)
  const trapped = {
    says: "Step 2: Running Frozen, verdict Violated",
    ready: ["Add Frozen exit", "Reset"],
    lit: 2,
  }
  await press("Step", trapped)
  expect([leaf(), stamps()]).toEqual(["Frozen", 2])
  await press("Step", trapped)
  await press("Reset", start)

  await press("Toggle", {
    says: "Step 0: Running Funded, verdict Passed",
    ready: ["Step witness", "Remove Frozen exit"],
    lit: 1,
  })
  expect(labels().toSorted()).toEqual(labelled("Passed"))
  const exits = chips("Remove Frozen exit")
  await press("Step", { says: "Step 1: Running Disputed, verdict Passed", ready: exits, lit: 1 })
  await press("Step", { says: "Step 2: Running Frozen, verdict Passed", ready: exits, lit: 1 })
  await press("Step", {
    says: "Step 3: Done Refunded, verdict Passed",
    ready: ["Remove Frozen exit", "Reset"],
    lit: 1,
  })
  expect([leaf(), stamps()]).toEqual(["Refunded", 3])
  await press("Toggle", start)
})

it("injects the failing child into the open harness alone", async () => {
  const { plate, opening, labels, press } = await open("open-slot-witness")
  const panel = (side: string) => plate.querySelector(`[data-panel="${side}"]`)!
  const hopeful = panel("hopeful").outerHTML
  const boot = { says: "Coordinator in Running, verdict Violated", ready: ["Inject Exit.fail"], lit: 1 }
  expect(opening).toEqual(boot)
  const named = ["Coordinator", "Running", "Complete", "NeedsAttention", "Exit.succeed"]
  const all = [
    ...named,
    "Pool",
    "Worker",
    "Passed",
    "Violated",
    "WorkerModel",
    "LocalPool",
    "Blocked",
    "Exit.fail",
  ]
  expect(labels().toSorted()).toEqual(all.toSorted())
  const heard = () => panel("honest").getAttribute("aria-label")
  expect(heard()).toContain("Coordinator in Running, verdict Violated")
  const injected = {
    says: 'Replayed rejectChild Worker "Busy": Running NeedsAttention, verdict Violated',
    ready: ["Reset"],
    lit: 2,
  }
  await press("Inject", injected)
  expect(labels().toSorted()).toEqual(all.toSorted())
  expect(heard()).toContain("Coordinator at Running NeedsAttention, verdict Violated")
  expect(panel("hopeful").outerHTML).toBe(hopeful)
  await press("Inject", injected)
  await press("Reset", boot)
})
