// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const props = {
  catalog: createSiteCatalog(),
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/understand/honest-comparison")),
}

it("pauses and resumes one live Ticket beside its shared context, and keeps the page still", async () => {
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
  const plate = host.querySelector('[data-explorable="lifetime-comparison"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const shown = () => ({
    readout: plate.querySelector('[role="status"]')!.textContent,
    accepts: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command),
    context: Object.fromEntries(
      [...plate.querySelectorAll<HTMLElement>("[data-slot]")].map((slot) => [
        slot.dataset.slot,
        [slot.querySelector(".cc-value")!.textContent, slot.dataset.hold],
      ]),
    ),
    seated: [...plate.querySelectorAll<HTMLElement>('[data-state][data-in="true"]')].map((state) => [
      state.dataset.state,
      ...[...state.querySelectorAll(".cc-value")].map((value) => value.textContent),
    ]),
    armed: plate.querySelector("[data-armed]") !== null,
    bookmark: plate.querySelector("[data-saved] .hc-page")?.textContent ?? null,
    waiting: plate.querySelector("[data-waiting]") !== null,
  })
  // Everything that gives the plate its size. A command may repaint it, and never resize it.
  const size = () => ({
    drawings: [...plate.querySelectorAll("svg")].map((drawing) => [
      drawing.getAttribute("viewBox"),
      drawing.getAttribute("style"),
    ]),
    shape: plate.querySelector(".hc-islands")!.getAttribute("style"),
    parts: [...plate.children].map((part) => part.className),
    chips: chips().map((chip) => chip.textContent),
    lines: plate.querySelector('[role="status"]')!.children.length,
  })
  const press = (label: string) =>
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()

  const assigned = {
    accepts: ["Pause"],
    context: {
      status: ['"assigned"', "current"],
      "assignee?": ['"Sam"', "current"],
      "reason?": ["undefined", "empty"],
      "timer?": ["active", "current"],
    },
    seated: [["Assigned", '"Sam"']],
    armed: true,
    waiting: false,
  }
  const paused = {
    accepts: ["Resume"],
    context: {
      status: ['"paused"', "current"],
      "assignee?": ['"Sam"', "leftover"],
      "reason?": ['"waiting"', "current"],
      "timer?": ["cleared?", "empty"],
    },
    seated: [["Paused", '"waiting"']],
    armed: false,
    bookmark: '"Sam"',
    waiting: true,
  }
  const still = size()
  expect(still.chips).toEqual(["Pause", "Resume"])
  expect(still.lines).toBe(0)
  expect(shown()).toEqual({ ...assigned, bookmark: null, readout: "#2 · Ticket.Working.Assigned" })
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  expect(size()).toEqual(still)

  press("Pause")
  press("Pause")
  await expect.poll(shown).toEqual({ ...paused, readout: "#3 · Ticket.Paused" })
  expect(size()).toEqual(still)
  press("Pause")
  press("Resume")
  await expect
    .poll(shown)
    .toEqual({ ...assigned, bookmark: '"Sam"', readout: "#4 · Ticket.Working.Assigned" })
  expect(size()).toEqual(still)
  press("Pause")
  await expect.poll(shown).toEqual({ ...paused, readout: "#5 · Ticket.Paused" })
  expect(size()).toEqual(still)
})
