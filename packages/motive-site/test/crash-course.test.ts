// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Simulator } from "@radiantops/motive"
import { Effect, Exit, Option, Result, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import * as order from "../src/demos/crash-course/order.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { declarations } from "./quotedOrder.js"

const catalog = createSiteCatalog()
const lesson = catalog.getLesson("start/crash-course")!
const blocks = lesson.proseSections.flatMap((section) => section.blocks)
const excerpts = new Map(
  blocks.flatMap((block) => (block._tag === "Code" ? [[block.filename, block.code] as const] : [])),
)
const props = {
  catalog,
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/start/crash-course")),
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
  const plate = host.querySelector<HTMLElement>('[data-explorable="order-lifecycle"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const shown = () => ({
    readout: [...plate.querySelector('[role="status"]')!.children].map((part) => part.textContent),
    accepts: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command),
    // A block that has just left keeps its last value, and only data-in says that it is gone.
    fields: Object.fromEntries(
      [...plate.querySelectorAll<HTMLElement>('[data-field][data-in="true"]')].map((part) => [
        part.dataset.field,
        JSON.parse(part.querySelector(".cr-value:not(.cr-last)")!.textContent),
      ]),
    ),
    armed: plate.querySelector("[data-armed]") !== null,
  })
  const opening = shown()
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  const press = async (...labels: string[]) => {
    for (const label of labels) {
      const before = plate.querySelector<HTMLElement>("svg")!.dataset.move
      chips()
        .find((chip) => chip.dataset.command === label)!
        .click()
      await expect.poll(() => plate.querySelector<HTMLElement>("svg")!.dataset.move).not.toBe(before)
    }
  }
  const move = () => plate.querySelector<HTMLElement>("svg")!.dataset.move
  return { host, plate, chips, shown, opening, press, move }
}

const cart = ["AddItem", "Submit", "Cancel"]
const charging = ["SwitchCard", "ChargeCard.Done", "ChargeCard.Error", "Cancel"]

it("opens on an empty cart, where the guard refuses Submit without a new sequence number", async () => {
  const { shown, opening, press, move } = await open()
  expect(opening).toEqual({
    readout: ["#1 · Order.Open", "totalCents 0"],
    accepts: cart,
    fields: { orderId: "ord-42", totalCents: 0, itemCount: 0 },
    armed: false,
  })
  expect(shown()).toEqual(opening)
  expect(move()).toBeUndefined()
  await press("Submit")
  expect(shown()).toEqual({ ...opening, readout: ["#1 · Order.Open", "Submit Refused"] })
  const refused = move()
  // A second refusal is a new move, so the marble tries the gate again.
  await press("Submit")
  expect(move()).not.toBe(refused)
  expect(shown().readout).toEqual(["#1 · Order.Open", "Submit Refused"])
})

it("fills the cart in place, charges it, and starts a fresh charge for another card", async () => {
  const { shown, press, chips } = await open()
  await press("AddItem")
  expect(shown()).toEqual({
    readout: ["#2 · Order.Open", "totalCents 2500"],
    accepts: cart,
    fields: { orderId: "ord-42", totalCents: 2500, itemCount: 1 },
    armed: false,
  })
  await press("AddItem")
  expect(shown().fields).toEqual({ orderId: "ord-42", totalCents: 5000, itemCount: 2 })
  await press("Submit")
  const visa = {
    readout: ["#4 · Order.Charging", "totalCents 5000"],
    accepts: charging,
    fields: { orderId: "ord-42", totalCents: 5000, paymentMethodId: "pm_visa" },
    armed: true,
  }
  expect(shown()).toEqual(visa)
  const amex = {
    ...visa,
    readout: ["#5 · Order.Charging", "totalCents 5000"],
    fields: { ...visa.fields, paymentMethodId: "pm_amex" },
  }
  await press("SwitchCard")
  expect(shown()).toEqual(amex)
  // Open is not active, so its commands do nothing.
  for (const label of ["AddItem", "Submit"])
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()
  await press("SwitchCard")
  expect(shown()).toEqual({ ...visa, readout: ["#6 · Order.Charging", "totalCents 5000"] })
})

it.each([
  [["AddItem", "Submit", "ChargeCard.Done"], "#4 · Order.Paid", 'Done "rcpt_99"', { receiptId: "rcpt_99" }],
  [
    ["AddItem", "Submit", "ChargeCard.Error"],
    "#4 · Order.Failed",
    "Error PaymentDeclined",
    { PaymentDeclined: "card_declined" },
  ],
  [
    ["AddItem", "Submit", "Cancel"],
    "#4 · Order.Cancelled",
    'Done "user_cancelled"',
    { reason: "user_cancelled" },
  ],
  [["Cancel"], "#2 · Order.Cancelled", 'Done "user_cancelled"', { reason: "user_cancelled" }],
])("settles %j, and Reset opens a new Order", async (commands, position, result, field) => {
  const { shown, press, opening } = await open()
  await press(...commands)
  expect(shown()).toEqual({
    readout: [position, result],
    accepts: ["Reset"],
    fields: { orderId: "ord-42", ...field },
    armed: false,
  })
  await press("Reset")
  expect(shown()).toEqual(opening)
})

it("starts a new ChargeCard attempt when SwitchCard re-enters Charging", () => {
  let sim = Effect.runSync(Simulator.make(order.OrderChart, { input: { orderId: "ord-42" } }))
  sim = Result.getOrThrow(sim.send(order.AddItem.make({ amountCents: 2500 })))
  sim = Result.getOrThrow(sim.send(order.Submit.make({ paymentMethodId: "pm_visa" })))
  const [first] = sim.snapshot.activities
  sim = Result.getOrThrow(sim.send(order.SwitchCard.make({ paymentMethodId: "pm_amex" })))
  const [second] = sim.snapshot.activities
  expect(sim.snapshot.activities).toHaveLength(1)
  expect(second!.ref).not.toEqual(first!.ref)
  expect(second!.input).toEqual({ orderId: "ord-42", totalCents: 2500, paymentMethodId: "pm_amex" })
  // The first charge was interrupted. Its late answer settles nothing.
  const late = Result.getOrThrow(
    sim.resolve(order.ChargeCard, { receiptId: "rcpt_1" }, { ref: first!.ref }),
  )
  expect(late.trace.at(-1)?.outcome).toBe("Stale")
  expect(late.snapshot).toEqual(sim.snapshot)
})

it("quotes the chart that the page runs", () => {
  // The page prints PaymentDeclined without the brand that this repository's type checker asks for.
  const spaceless = (text: string) =>
    text.replaceAll(/^export |\s+|,(?=\s*[)\]}>])|,\s*\{ readonly brand: unique symbol \}/gu, "")
  const source = readFileSync(join(import.meta.dirname, "../src/demos/crash-course/order.ts"), "utf8")
  const running = new Map(declarations(source).map(([name, text]) => [name, spaceless(text)]))
  running.delete("imports")
  const quoted = ["order-shape.ts", "guards-and-reentry.ts", "charge-activity.ts", "charging-state.ts"]
    .map((name) => excerpts.get(name)!.split("// Inside Charging.rules")[0]!)
    .concat(excerpts.get("outcomes.ts")!.split("const terminal = ")[0]!)
    .flatMap(declarations)
    .filter(([name]) => name !== "imports")
  for (const [name, text] of quoted) expect(spaceless(text)).toBe(running.get(name))
  expect(new Set(quoted.map(([name]) => name))).toEqual(new Set(running.keys()))
  const rule = excerpts.get("guards-and-reentry.ts")!.split(/^\/\/ Inside Charging\.rules.*\n/mu)[1]!
  expect(running.get("Charging")).toContain(spaceless(rule))
})

it("draws the fork that the printed test takes", async () => {
  const { host } = await open()
  const fork = host.querySelector('[data-explorable="simulator-fork"]')!
  expect(fork.getAttribute("role")).toBe("img")
  const drawings = [...fork.querySelectorAll("svg")].map((svg) =>
    [...svg.querySelectorAll("text")].map((text) => text.textContent),
  )
  expect(drawings).toHaveLength(2)
  for (const labels of drawings)
    for (const label of [
      "#3 · Running",
      "#4 · Done",
      "#4 · Error",
      "Order.Charging",
      "ChargeCard",
      "Layer",
    ])
      expect(labels).toContain(label)
  const words = [...host.querySelectorAll("[data-explorable]")]
    .flatMap((plate) => [plate.getAttribute("aria-label"), plate.textContent])
    .join(" ")
  expect(words).not.toContain("—")
})
