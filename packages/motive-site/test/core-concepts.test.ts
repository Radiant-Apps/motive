// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const props = {
  catalog: createSiteCatalog(),
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/understand/concepts")),
}

it("runs a live Ticket on the page through every command, and starts it again", async () => {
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
  const plate = host.querySelector('[data-explorable="ticket-plate"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const shown = () => ({
    readout: plate.querySelector('[role="status"]')!.textContent,
    accepts: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command),
    fields: [...plate.querySelectorAll<HTMLElement>('[data-in="true"]')].map((part) => part.dataset.field),
    armed: plate.querySelector("[data-armed]") !== null,
    remembered: plate.querySelector("[data-saved]") !== null,
  })
  const press = (label: string) =>
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()
  const opening = {
    readout: "#1 · Ticket.Working.Unassignedbanner None",
    accepts: ["Assign", "Pause"],
    fields: ["ticketId"],
    armed: false,
    remembered: false,
  }
  expect(shown()).toEqual(opening)
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)

  const assigned = {
    accepts: ["Pause", "Resolve"],
    fields: ["ticketId", "assignee"],
    armed: true,
  }
  press("Assign")
  await expect.poll(shown).toEqual({
    ...assigned,
    readout: '#2 · Ticket.Working.Assignedbanner Some({ id: "42", who: "Sam" })',
    remembered: false,
  })
  press("Assign")
  press("Pause")
  await expect.poll(shown).toEqual({
    readout: "#3 · Ticket.Pausedbanner None",
    accepts: ["Resume"],
    fields: ["ticketId", "reason"],
    armed: false,
    remembered: true,
  })
  press("Resume")
  await expect.poll(shown).toEqual({
    ...assigned,
    readout: '#4 · Ticket.Working.Assignedbanner Some({ id: "42", who: "Sam" })',
    remembered: true,
  })
  press("Resolve")
  await expect.poll(shown).toEqual({
    readout: "#5 · Ticket.Resolvedbanner None",
    accepts: ["Reset"],
    fields: ["ticketId"],
    armed: false,
    remembered: true,
  })
  press("Reset")
  await expect.poll(shown).toEqual(opening)
  press("Pause")
  await expect.poll(shown).toMatchObject({ readout: "#2 · Ticket.Pausedbanner None", remembered: false })
})
