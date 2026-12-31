// @vitest-environment happy-dom
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { quotedCall } from "./quotedTicket.js"

const props = {
  catalog: createSiteCatalog(),
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/start/getting-started")),
}

async function mount() {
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
  const plate = host.querySelector('[data-explorable="call-plate"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const named = (picked: (chip: HTMLElement) => boolean) =>
    chips()
      .filter(picked)
      .map((chip) => chip.dataset.command)
  const shown = () => ({
    readout: [...plate.querySelectorAll('[role="status"] > span')].map((line) => line.textContent),
    enabled: named((chip) => chip.getAttribute("aria-disabled") !== "true"),
    accepts: named((chip) => chip.hasAttribute("data-accepted")),
    refused: named((chip) => chip.hasAttribute("data-refused")),
    active: [...plate.querySelectorAll<HTMLElement>("[data-state][data-on]")].map(
      (state) => state.dataset.state,
    ),
    marble: plate.querySelector("svg")!.getAttribute("data-leaf"),
    rolled: plate.querySelector("[data-roll]")?.getAttribute("data-roll"),
  })
  const press = (label: string) =>
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()
  const server = shown()
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)
  return { host, chips, shown, press, server }
}

const commands = ["Dial", "Answer", "Mute", "Unmute", "HangUp"]
const everything = [...commands, "Reset"]
const opening = {
  readout: ["Call.Idle", "Running"],
  enabled: commands,
  accepts: ["Dial"],
  refused: [],
  active: ["Call", "Idle"],
  marble: "Idle",
  rolled: undefined,
}
const ringing = {
  readout: ["Call.Ringing", "Running"],
  enabled: everything,
  accepts: ["Answer"],
  refused: [],
  active: ["Call", "Ringing"],
  marble: "Ringing",
  rolled: "Idle-Ringing",
}
const live = {
  readout: ["Call.Connected.Live", "Running"],
  enabled: everything,
  accepts: ["Mute", "HangUp"],
  refused: [],
  active: ["Call", "Connected", "Live"],
  marble: "Live",
  rolled: "Ringing-Live",
}
const muted = {
  readout: ["Call.Connected.Muted", "Running"],
  enabled: everything,
  accepts: ["Unmute", "HangUp"],
  refused: [],
  active: ["Call", "Connected", "Muted"],
  marble: "Muted",
  rolled: "Live-Muted",
}
const ended = {
  readout: ["Call.Ended", "Done"],
  enabled: ["Reset"],
  accepts: ["Reset"],
  refused: [],
  active: ["Call", "Ended"],
  marble: "Ended",
}

it("runs a live Call through every command, ends it from either child and starts it again", async () => {
  const { shown, press, server, chips } = await mount()
  expect(server).toEqual(opening)
  expect(shown()).toEqual(opening)
  expect(chips().map((chip) => chip.textContent)).toEqual(everything)
  press("Dial")
  await expect.poll(shown).toEqual(ringing)
  press("Answer")
  await expect.poll(shown).toEqual(live)
  press("Mute")
  await expect.poll(shown).toEqual(muted)
  press("Unmute")
  await expect.poll(shown).toEqual({ ...live, rolled: "Muted-Live" })
  press("HangUp")
  await expect.poll(shown).toEqual({ ...ended, rolled: "Live-Ended" })
  // A finished call takes nothing more, and its chips say so.
  for (const command of commands) press(command)
  press("Reset")
  await expect.poll(shown).toEqual(opening)
  for (const command of ["Dial", "Answer", "Mute", "HangUp"]) press(command)
  await expect.poll(shown).toEqual({ ...ended, rolled: "Muted-Ended" })
})

it("shows each refusal, keeps the call where it was and clears the notice on the next step", async () => {
  const { shown, press, chips } = await mount()
  const shake = (command: string) =>
    chips().find((chip) => chip.dataset.command === command)!.dataset.refused
  press("Dial")
  await expect.poll(shown).toEqual(ringing)
  press("Mute")
  const refusal = { ...ringing, readout: ["Call.Ringing", "Mute Refused"], refused: ["Mute"] }
  await expect.poll(shown).toEqual(refusal)
  const first = shake("Mute")
  press("Mute")
  // The same command again still has something to show.
  await expect.poll(() => shake("Mute")).not.toBe(first)
  expect(shown()).toEqual(refusal)
  press("HangUp")
  await expect
    .poll(shown)
    .toEqual({ ...ringing, readout: ["Call.Ringing", "HangUp Refused"], refused: ["HangUp"] })
  press("Answer")
  await expect.poll(shown).toEqual(live)
})

it("sets one shared HangUp beside a copy on every leaf that remembered it", async () => {
  const { host } = await mount()
  const drawings = [...host.querySelectorAll('[data-explorable="hierarchy-plate"] svg')]
  expect(host.querySelector('[data-explorable="hierarchy-plate"]')!.getAttribute("role")).toBe("img")
  expect(
    drawings.map((drawing) => [...drawing.querySelectorAll("text")].map((text) => text.textContent)),
  ).toEqual([
    expect.arrayContaining(["Live", "Muted", "OnHold", "Ended", "HangUp", "HangUp?"]),
    expect.arrayContaining(["Connected", "Live", "Muted", "OnHold", "Ended", "HangUp"]),
  ])
  const exits = drawings.map(
    (drawing) =>
      [...drawing.querySelectorAll("text")].filter((text) => text.textContent === "HangUp").length,
  )
  expect(exits).toEqual([2, 1])
})

it("quotes charts that already pass the style rules the page recommends", () => {
  const blocks = props.catalog
    .getLesson("start/getting-started")!
    .proseSections.flatMap((section) => section.blocks)
  const code = (filename: string) => {
    const block = blocks.find((item) => item._tag === "Code" && item.filename === filename)
    if (block?._tag !== "Code") throw new Error("Missing " + filename)
    return block.code
  }
  expect(analyzeChartStyleSource("flat-call.ts", code("flat-call.ts"))).toEqual([])
  expect(analyzeChartStyleSource("call.ts", quotedCall(code("call.ts")))).toEqual([])
})
