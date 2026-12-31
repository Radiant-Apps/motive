// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { Leaf } from "../src/demos/compound-states/reading.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const props = {
  catalog: createSiteCatalog(),
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/state-modeling/compound-states")),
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
  const plate = host.querySelector<HTMLElement>('[data-explorable="session-plate"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const click = (command: string) =>
    chips()
      .find((chip) => chip.dataset.command === command)!
      .click()
  const shown = () => ({
    readout: [...plate.querySelector('[role="status"]')!.children].map((part) => part.textContent),
    accepts: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command),
    // A block that has just left keeps its last value, and only data-in says that it is gone.
    fields: Object.fromEntries(
      [...plate.querySelectorAll<HTMLElement>('[data-field][data-in="true"]')].map((part) => [
        part.dataset.field,
        JSON.parse(part.querySelector(".cs-value")!.textContent),
      ]),
    ),
    zones: [...plate.querySelectorAll(".cs-score[data-on]")].length,
    armed: plate.querySelector("[data-armed]") !== null,
  })
  const opening = shown()
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  return { host, plate, click, shown, opening }
}

const online = (lease: string, child: string) => `online Some({ lease: "${lease}", child: "${child}" })`

it("runs one live Session through every command, and seats a new lease on each Reconnect", async () => {
  const { click, shown, opening } = await open()
  const standby = {
    readout: ["#1 · Session.Online.Channel.Standby", online("L-17", "Channel")],
    accepts: ["Subscribe", "Disconnect"],
    fields: { sessionId: "s-409", leaseId: "L-17" },
    zones: 2,
    armed: true,
  }
  expect(opening).toEqual(standby)
  expect(shown()).toEqual(opening)
  click("Subscribe")
  await expect.poll(shown).toEqual({
    readout: ["#2 · Session.Online.Channel.Streaming", online("L-17", "Channel")],
    accepts: ["Drain", "Reset", "Disconnect"],
    fields: { ...standby.fields, topic: "events" },
    zones: 2,
    armed: true,
  })
  click("Drain")
  await expect.poll(shown).toEqual({
    readout: ["#3 · Session.Online.Draining", online("L-17", "Draining")],
    accepts: ["Reset", "Disconnect"],
    fields: { ...standby.fields, pending: 4 },
    zones: 1,
    armed: true,
  })
  click("Reset")
  await expect.poll(shown).toEqual({
    ...standby,
    readout: ["#4 · Session.Online.Channel.Standby", online("L-17", "Channel")],
  })
  // Standby takes neither of these, so both clicks do nothing.
  click("Reset")
  click("Drain")
  for (const [seq, lease] of [
    [5, "L-18"],
    [7, "L-19"],
  ] as const) {
    click("Disconnect")
    await expect.poll(shown).toEqual({
      readout: [`#${seq} · Session.Offline`, "online None"],
      accepts: ["Reconnect"],
      fields: { sessionId: "s-409", reason: "idle" },
      zones: 0,
      armed: false,
    })
    click("Reconnect")
    await expect.poll(shown).toEqual({
      ...standby,
      readout: [`#${seq + 1} · Session.Online.Channel.Standby`, online(lease, "Channel")],
      fields: { sessionId: "s-409", leaseId: lease },
    })
  }
})

it("labels both drawings with the chart's own names and nothing else", async () => {
  const { host, plate } = await open()
  const names = (root: Element) => [...root.querySelectorAll("svg text")].map((text) => text.textContent)
  const fields = ["sessionId", "leaseId", "topic", "pending", "reason"]
  const states = ["Session", "Online", "Channel", ...Leaf.literals]
  expect(new Set(names(plate))).toEqual(new Set([...states, ...fields, "Heartbeat", '"s-409"', '"L-17"']))
  const cutaway = host.querySelector('[data-explorable="compound-cutaway"]')!
  expect(cutaway.getAttribute("role")).toBe("img")
  expect(cutaway.getAttribute("aria-label")).toMatch(/^Two static cutaways of Online\. [^`]+$/u)
  expect(cutaway.querySelector("button")).toBeNull()
  const drawings = [...cutaway.querySelectorAll("svg")]
  expect(drawings).toHaveLength(2)
  const path = ["Online", "Channel", "Probing", "Standby", "Draining", "initial", "Disconnect", "stop"]
  const domain = ["leaseId", "Heartbeat", "Reset", "Renew", ".reenter()"]
  for (const drawing of drawings) expect(new Set(names(drawing))).toEqual(new Set([...path, ...domain]))
  const words = [...host.querySelectorAll("[data-explorable]")].flatMap((part) => [
    part.getAttribute("aria-label"),
    part.textContent,
  ])
  expect(words.join(" ")).not.toContain("—")
})
