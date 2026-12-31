// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Statechart } from "@radiantops/motive"
import { Effect, Exit, Option, Schema, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { connect } from "../src/demos/introduction/reading.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const catalog = createSiteCatalog()
const props = {
  catalog,
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/understand/introduction")),
}
async function rendered() {
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  onTestFinished(() => host.remove())
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  return { host, page }
}

it("runs web and api apart on one engine, and starts both again", async () => {
  const { host, page } = await rendered()
  const scope = Scope.makeUnsafe()
  onTestFinished(() => Effect.runPromise(Scope.close(scope, Exit.void)))
  const plate = host.querySelector('[data-explorable="rollout-twin"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  /** What stands in each bay: its active state, its fields and its stamp. */
  const bay = (name: string) => {
    const stamps = [...plate.querySelectorAll(".in-stamp")].map((stamp) => stamp.textContent)
    const fields = [...plate.querySelectorAll<HTMLElement>(`[data-in="true"][data-field^="${name}-"]`)]
    return {
      stamp: stamps[name === "web" ? 0 : 1],
      fields: fields.map((field) => field.querySelector(".in-value")!.textContent),
    }
  }
  const shown = () => ({
    readout: [...plate.querySelectorAll('[role="status"] > span')].map((part) => part.textContent),
    open: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command),
    raised: [...plate.querySelectorAll<HTMLElement>(".in-pad[data-on]")].map((pad) => pad.dataset.state),
    web: bay("web"),
    api: bay("api"),
  })
  const press = (label: string) =>
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()
  const opening = {
    readout: ["web #1 · Active", "api #1 · Active"],
    open: ["web: 50%", "web: Promote", "api: 25%", "api: Halt"],
    raised: ["Active", "Active"],
    web: { stamp: "#1 · Running", fields: ["v2.4.0", "10%"] },
    api: { stamp: "#1 · Running", fields: ["v1.9.2", "10%"] },
  }
  expect(shown()).toEqual(opening)
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  expect(shown()).toEqual(opening)

  press("web: 50%")
  const shifted = {
    ...opening,
    readout: ["web #2 · Active", "api #1 · Active"],
    open: ["web: Promote", "api: 25%", "api: Halt", "Reset"],
    web: { stamp: "#2 · Running", fields: ["v2.4.0", "50%"] },
  }
  await expect.poll(shown).toEqual(shifted)
  // The second press is on a chip that is no longer open.
  press("web: 50%")
  press("web: Promote")
  const promoted = {
    ...shifted,
    readout: ["web #3 · Promoted", "api #1 · Active"],
    open: ["api: 25%", "api: Halt", "Reset"],
    raised: ["Promoted", "Active"],
    web: { stamp: "#3 · Done", fields: ["v2.4.0"] },
  }
  await expect.poll(shown).toEqual(promoted)
  press("api: 25%")
  await expect.poll(shown).toEqual({
    ...promoted,
    readout: ["web #3 · Promoted", "api #2 · Active"],
    open: ["api: Halt", "Reset"],
    api: { stamp: "#2 · Running", fields: ["v1.9.2", "25%"] },
  })
  press("api: Halt")
  await expect.poll(shown).toEqual({
    ...promoted,
    readout: ["web #3 · Promoted", "api #3 · Halted"],
    open: ["Reset"],
    raised: ["Promoted", "Halted"],
    api: { stamp: "#3 · Error", fields: ['"5xx spike"'] },
  })
  press("Reset")
  await expect.poll(shown).toEqual(opening)
  press("api: Halt")
  await expect.poll(shown).toMatchObject({
    readout: ["web #1 · Active", "api #2 · Halted"],
    web: opening.web,
  })
})

it("draws the position plate from a run that refused twice", async () => {
  const { host } = await rendered()
  const plate = host.querySelector('[data-explorable="position"]')!
  for (const view of plate.querySelectorAll("svg")) {
    const words = [...view.querySelectorAll("text")].map((text) => text.textContent)
    expect(words.filter((word) => /^#\d$/u.test(word))).toEqual(["#1", "#2", "#3"])
    expect(words.filter((word) => word === "Handled")).toHaveLength(2)
    expect(words).toEqual(
      expect.arrayContaining(["10%", "50%", "v2.4.0", "25%", "Refused", "150%", "MalformedEvent"]),
    )
    expect(
      new Set([...view.querySelectorAll("[data-status]")].map((part) => part.getAttribute("data-status"))),
    ).toEqual(new Set(["Running", "Done", "Error", "Escalated", "Interrupted", "Cancelled"]))
  }
  expect(plate.querySelectorAll("svg")).toHaveLength(2)
})

it("quotes the chart that its plates run", () => {
  const blocks = catalog.getLesson("understand/introduction")!.proseSections.flatMap(({ blocks }) => blocks)
  const quoted = blocks.flatMap((block) =>
    block._tag === "Code" && block.filename === "rollout.ts" ? [block.code] : [],
  )
  const file = readFileSync(join(import.meta.dirname, "../src/demos/introduction/rollout.ts"), "utf8")
  const bare = (code: string) => code.replaceAll(/^(?:import .*|export )/gmu, "").replaceAll(/\s/gu, "")
  expect(quoted.map(bare)).toEqual([bare(file)])
})

it("answers births and late commands as the page says", async () => {
  const answers = Effect.gen(function* () {
    const { web } = yield* connect
    return {
      early: yield* web.send.SetTraffic({ percent: 25 }),
      discarded: (yield* Effect.flip(web.send.SetTraffic({ percent: 25 }, { discard: true })))._tag,
      first: yield* web.start({ version: "2.4.0" }),
      retry: yield* web.start({ version: "2.4.0" }),
      conflict: yield* Effect.flip(web.start({ version: "2.5.0" })),
      ended: yield* Effect.andThen(web.send.Promote(), Effect.flip(web.send.SetTraffic({ percent: 50 }))),
      seq: (yield* web.snapshot).seq,
    }
  })
  const position = { chart: "Rollout", instance: "web", seq: 1 }
  expect(await Effect.runPromise(Effect.scoped(answers))).toMatchObject({
    early: { _tag: "NotStarted", outcome: "NotStarted" },
    discarded: "InstanceNotStarted",
    first: { outcome: "Started", position },
    retry: { outcome: "AlreadyStarted", position },
    conflict: { _tag: "InputMismatch", chartName: "Rollout", instanceId: "web" },
    ended: { _tag: "InstanceEnded" },
    seq: 2,
  })
  const isRoot = Schema.is(Statechart.RootInstanceId)
  expect(["web", "", "a\0b", "child-1"].map((id) => isRoot(id))).toEqual([true, false, false, false])
})
