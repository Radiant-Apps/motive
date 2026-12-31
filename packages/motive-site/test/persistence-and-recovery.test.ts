// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { type Command, play } from "../src/demos/persistence-and-recovery/run.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const props = {
  catalog: createSiteCatalog(),
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/run-and-observe/persistence-and-recovery")),
}

async function open() {
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  onTestFinished(() => host.remove())
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  return { host, page, plate: host.querySelector('[data-explorable="crash-boundary"]')! }
}
const labels = (root: Element) =>
  [...new Set([...root.querySelectorAll("text")].map((text) => text.textContent).filter(Boolean))].sort()

it("commits, crashes and recovers one live payment, and starts it again", async () => {
  const { host, page, plate } = await open()
  const scope = Scope.makeUnsafe()
  onTestFinished(() => Effect.runPromise(Scope.close(scope, Exit.void)))
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const shown = () => ({
    readout: [...plate.querySelector('[role="status"]')!.children].map((line) => line.textContent),
    accepts: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command),
    parts: [...plate.querySelectorAll<HTMLElement>('[data-in="true"]')].map((part) => part.dataset.part),
    armed: plate.querySelector(".pr-deadline[data-on]") !== null,
    blocked: plate.querySelector(".pr-stale[data-on]") !== null,
  })
  const press = (label: string) =>
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()
  const pending = {
    readout: ["#1 · Pending · epoch 1", "commit waiting for Approve"],
    accepts: ["Approve"],
    parts: ["Runner A", "#1"],
    armed: false,
    blocked: false,
  }
  const charging = {
    readout: ["#2 · Charging · epoch 1", "outbox pay-42-a1 · deadline 14:10"],
    accepts: ["Crash before delivery", "Crash before outcome", "Commit outcome", "Reset"],
    parts: ["Runner A", "#1", "#2", "amount", "outbox"],
    armed: true,
    blocked: false,
  }
  const resumed = { ...charging, accepts: ["Commit outcome", "Reset"] }
  const taken = ["Runner B", "#1", "#2", "amount", "outbox"]
  expect(chips().map((chip) => chip.textContent)).toEqual([
    "Approve",
    "Crash before delivery",
    "Crash before outcome",
    "Commit outcome",
    "Reset",
  ])
  expect(shown()).toEqual(pending)
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)

  // A chip that isn't ready stays in place and does nothing.
  press("Commit outcome")
  press("Approve")
  await expect.poll(shown).toEqual(charging)
  press("Commit outcome")
  await expect.poll(shown).toEqual({
    readout: ["#3 · Settled · epoch 1", "settled pay-42-a1 committed on epoch 1"],
    accepts: ["Reset"],
    parts: ["Runner A", "ledger", "#1", "#2", "#3"],
    armed: false,
    blocked: false,
  })
  press("Reset")
  await expect.poll(shown).toEqual(pending)

  for (const [crash, detail, blocked] of [
    ["Crash before delivery", "recovered pay-42-a1 · deadline 14:10", false],
    ["Crash before outcome", "fenced epoch 1 blocked · resumed pay-42-a1", true],
  ] as const) {
    press("Approve")
    await expect.poll(shown).toEqual(charging)
    press(crash)
    await expect
      .poll(shown)
      .toEqual({ ...resumed, readout: ["#2 · Charging · epoch 2", detail], parts: taken, blocked })
    // The new owner commits its own delivery of Charge first, so this payment settles one step later.
    press("Commit outcome")
    await expect.poll(shown).toEqual({
      readout: ["#4 · Settled · epoch 2", "settled pay-42-a1 committed on epoch 2"],
      accepts: ["Reset"],
      parts: ["Runner B", "ledger", "#1", "#2", "#3", "#4"],
      armed: false,
      blocked: false,
    })
    press("Reset")
    await expect.poll(shown).toEqual(pending)
  }
})

it("keeps the committed deadline and key through a takeover, and fences the first runner", () => {
  const after = (...commands: Command[]) => play(commands).now
  const committed = after("Approve")
  expect(committed).toMatchObject({ seq: 2, epoch: 1, fence: 1, deadline: "14:10", outbox: "pay-42-a1" })
  for (const crash of ["Crash before delivery", "Crash before outcome"] as const)
    expect(after("Approve", crash)).toMatchObject({
      ...committed,
      epoch: 2,
      fence: 2,
      crash: crash === "Crash before delivery" ? "delivery" : "outcome",
      blocked: crash === "Crash before outcome",
      accepts: ["Commit outcome"],
      ledger: null,
    })
  expect(after("Approve", "Crash before outcome", "Commit outcome")).toMatchObject({
    leaf: "Settled",
    ledger: "pay-42-a1",
    deadline: null,
    outbox: null,
  })
})

it("draws only the plates' own words, and nothing that moves by itself", async () => {
  const { host, plate } = await open()
  const crash = ["$420", "14:10", "pay-42-a1", "epoch 1 blocked"]
  const always = [
    "#1",
    "#2",
    "#3",
    "#4",
    "Charging",
    "Pending",
    "Provider",
    "ProviderFence",
    "Runner A",
    "Runner B",
    "Settled",
    "Storage",
    "epoch 1",
    "epoch 2",
  ]
  for (const label of labels(plate)) expect([...always, ...crash]).toContain(label)
  expect(labels(plate)).toEqual(expect.arrayContaining(always))
  const runtimes = host.querySelector('[data-explorable="three-runtimes"]')!
  expect(runtimes.getAttribute("role")).toBe("img")
  const drawings = [...runtimes.querySelectorAll("svg")]
  expect(drawings).toHaveLength(2)
  for (const drawing of drawings)
    expect(labels(drawing)).toEqual(
      [
        "#2",
        "IndexedDB",
        "Memory",
        "Runner 1",
        "Runner 2",
        "SQLite / PG 18.4",
        "SharedWorker",
        "Statechart",
        "Tab 1",
        "Tab 2",
        "ViewRpc",
        "Web Lock",
        "after: #2",
        "in-process",
      ].sort(),
    )
  for (const figure of [plate, runtimes]) expect(figure.outerHTML).not.toMatch(/—|infinite/u)
})
