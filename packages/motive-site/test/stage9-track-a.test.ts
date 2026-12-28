// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished, vi } from "vitest"
import { lessonTokens } from "../src/components/InteractiveLesson.js"
import { callAction } from "../src/components/TactileCall.js"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { call } from "../src/lessons/call.js"
import { SiteApp } from "../src/pages/SiteApp.js"

async function mount(path: string) {
  const props = { catalog: createSiteCatalog(), initialRoute: Option.getOrThrow(SiteRoute.parse(path)) }
  const view = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  expect(view.failures).toEqual([])
  const host = document.createElement("div")
  host.innerHTML = view.html
  document.body.append(host)
  const scope = await Effect.runPromise(Scope.make())
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
    vi.restoreAllMocks()
  })
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, view.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  function get(selector: string) {
    const el = host.querySelector<HTMLElement>(selector)
    if (!el) throw new Error("Missing " + selector)
    return el
  }
  return { host, get, click: (selector: string) => get(selector).click() }
}

it("selects only legal call actions, including inherited HangUp", () => {
  for (const index of [2, 3, 4, 5, 6, 7]) {
    const beat = call.lesson.beats[index]!
    const run = beat.createRuntime!()
    expect(callAction(beat, run.snapshot(), "Idle")).toBe("Connect")
    const live = run.dispatch("Connect")
    expect(callAction(beat, live, "Live")).toBe(index === 2 ? undefined : index === 3 ? "HangUp" : "Mute")
    if (index < 4) continue
    const muted = run.dispatch("Mute")
    expect(callAction(beat, muted, "Muted")).toBe(index === 4 ? undefined : "HangUp")
  }
})

it("keeps source and preview rules tied to the declaring state's edge across wrapping and consolidation", async () => {
  const { host, get, click } = await mount("/docs/start/getting-started")
  for (const [beat, mode, owners] of [
    [6, "duplicate", ["Live", "Muted"]],
    [7, "wrapped", ["Connected.Live", "Connected.Muted"]],
    [8, "consolidated", ["Connected"]],
  ] as const) {
    click('[data-select-beat="beat-' + beat + '"]')
    await expect
      .poll(() => host.querySelector("[data-morph-state]")?.getAttribute("data-morph-state"))
      .toBe(mode)
    const frame = call.lesson.beats[beat - 1]!
    const lines = lessonTokens(frame)
    expect(lines.map(({ items }) => items.map((t) => t.text).join("")).join("\n")).toBe(frame.sourceCode)
    for (const tab of ["Topology", "Source"]) {
      if (tab === "Source") click(".ms-lesson-preview button")
      await expect.poll(() => get(".ms-lesson-panel").dataset.panel).toBe(tab)
      const rules = Array.from(host.querySelectorAll("[data-morph-rule]"))
      expect(rules.map((rule) => rule.textContent)).toEqual(owners.map(() => "on(HangUp, Idle)"))
      for (const owner of owners) {
        const id = "transition:" + owner + "#0"
        const token = get('[data-morph-rule] [data-brush-target="' + id + '"]')
        expect(token.tabIndex).toBe(0)
        token.focus()
        await expect.poll(() => token.hasAttribute("data-brushed")).toBe(true)
        expect(token.closest(".ms-code-line")?.hasAttribute("data-brushed")).toBe(true)
        token.blur()
        await expect.poll(() => token.hasAttribute("data-brushed")).toBe(false)
        token.dispatchEvent(new PointerEvent("pointerenter"))
        await expect.poll(() => token.hasAttribute("data-brushed")).toBe(true)
        token.dispatchEvent(new PointerEvent("pointerleave"))
      }
    }
    click(".ms-lesson-tabs button:first-child")
    await expect.poll(() => get(".ms-lesson-panel").dataset.panel).toBe("Topology")
  }
  for (const level of ["Live", "Muted", "Idle"]) {
    click(".ms-call-action")
    await expect.poll(() => get(".ms-call").dataset.level).toBe(level)
  }
})
