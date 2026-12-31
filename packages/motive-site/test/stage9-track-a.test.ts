// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished, vi } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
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

it("keeps source and preview rules tied to the declaring state's edge when a rule moves to the parent", async () => {
  const { host, get, click } = await mount("/docs/events-and-transitions/internal-descendant-transitions")
  for (const [beat, id] of [
    ["beat-1", "transition:Workspace.Overview#0"],
    ["beat-2", "transition:Workspace#4"],
  ] as const) {
    click('[data-select-beat="' + beat + '"]')
    await expect.poll(() => get(".ms-lesson").dataset.beat).toBe(beat)
    for (const tab of ["Topology", "Source"]) {
      if (tab === "Source") click(".ms-lesson-preview button")
      await expect.poll(() => get(".ms-lesson-panel").dataset.panel).toBe(tab)
      const rules = Array.from(host.querySelectorAll(".ms-source-rows [data-brush-target]")).filter(
        (node) =>
          node.textContent === "SelectProfile" &&
          node.parentElement?.textContent?.includes("on(SelectProfile, Profile)"),
      )
      expect(rules.map((rule) => rule.getAttribute("data-brush-target"))).toEqual([id])
      const token = rules[0] as HTMLElement
      expect(token.tabIndex).toBe(0)
      token.focus()
      await expect.poll(() => token.hasAttribute("data-brushed")).toBe(true)
      expect(token.closest("[data-line]")?.hasAttribute("data-brushed")).toBe(true)
      token.blur()
      await expect.poll(() => token.hasAttribute("data-brushed")).toBe(false)
      token.dispatchEvent(new PointerEvent("pointerenter"))
      await expect.poll(() => token.hasAttribute("data-brushed")).toBe(true)
      token.dispatchEvent(new PointerEvent("pointerleave"))
    }
    click(".ms-lesson-tabs button:first-child")
    await expect.poll(() => get(".ms-lesson-panel").dataset.panel).toBe("Topology")
  }
})
