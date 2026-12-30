// @vitest-environment happy-dom
import { createRequire } from "node:module"
import { join } from "node:path"
import { locks } from "node:worker_threads"
import { Effect, Exit, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished, vi } from "vitest"
import type { Explorable } from "../src/contracts.js"
import { signalExplorable } from "../src/demos/AtomicStatesExplorable.js"
import { effectUiExplorables } from "../src/demos/EffectUiExplorables.js"
import { DualOccurrenceLab } from "../src/demos/NamedOccurrencesExplorables.js"
import { nestedRoutingExplorables } from "../src/demos/NestedRoutingExplorables.js"
import { notesUrl } from "../src/demos/nestedRouting/model.js"
import { commitBench, workerLab } from "../src/demos/engines/instruments.js"

async function mount(panel: Pick<Explorable, "render">) {
  const Lab = Html.component({ name: "QueuedActions", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: () => null,
    view: (h) => panel.render(h, "lab"),
  })
  const scope = Scope.makeUnsafe()
  const host = document.createElement("div")
  document.body.append(host)
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  const page = await Effect.runPromise(HtmlServer.renderToHtml(Lab, {}))
  host.innerHTML = page.html
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(Lab, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  const idle = () => host.querySelector('[aria-busy="false"]')?.textContent
  await expect.poll(idle).toBeDefined()
  const click = (...actions: string[]) => {
    // Synchronous clicks all see the same buttons before the next draw.
    for (const action of actions) {
      const control = host.querySelector<HTMLButtonElement>('[data-command="' + action + '"]')
      expect(control?.disabled).toBe(false)
      control!.click()
    }
  }
  return { click, idle, host }
}

it("drains repeated drops and restores without poisoning the next subscription", async () => {
  const { click, idle } = await mount(effectUiExplorables.viewsAndSsr)
  click("drop", "drop", "drop", "revoke")
  await expect.poll(idle).toContain("0s / 30s offline")
  click("offline", "offline")
  await expect.poll(idle).toContain("Server handled Assign #2")
  click("restore", "restore", "30")
  await expect.poll(idle).toContain("Ada · present · waiting: false")
  click("audit")
  await expect.poll(idle).toContain("Last readAfter: seq #3")
  click("revoke", "audit", "drop")
  await expect.poll(idle).toContain("Session revoked")
})

it("ignores live commands queued behind the switch to hydration", async () => {
  const { click, idle } = await mount(effectUiExplorables.viewsAndSsr)
  click("server", "drop")
  await expect.poll(idle).toContain("DOM button: adopted")
  click("live")
  await expect.poll(idle).toContain("Connected")
})

it("does not send queued commands to the fresh Memory scope after close", async () => {
  const { click, idle } = await mount(commitBench)
  click("birth", "birth")
  await expect.poll(idle).toContain("Started #1")
  click("close", "publish")
  await expect.poll(idle).toContain("Fresh Memory scope")
  click("birth")
  await expect.poll(idle).toContain("Started #1")
  click("publish", "publish")
  await expect.poll(idle).toContain("Published #2")
  click("close", "replay", "conflict", "hold")
  await expect.poll(idle).toContain("Interrupted")
})

it("keeps StoreLost recovery available when Publish was queued before Clear finished", async () => {
  const browserRequire = createRequire(join(import.meta.dirname, "../../motive-browser/package.json"))
  const { IDBFactory } = browserRequire("fake-indexeddb") as { IDBFactory: new () => IDBFactory }
  vi.stubGlobal("indexedDB", new IDBFactory())
  vi.stubGlobal("isSecureContext", true)
  vi.stubGlobal("navigator", { locks })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })

  const { click, idle, host } = await mount(workerLab)
  click("connect")
  await expect.poll(idle, { timeout: 5000 }).toContain("Draft #1")
  click("clear", "keyed", "reload", "inspect", "clear")
  await expect.poll(idle, { timeout: 5000 }).toContain("GenerationProtocolFailure · StoreLost")
  expect(host.querySelector('[role="alert"]')).toBeNull()
  click("rebuild")
  await expect.poll(idle, { timeout: 5000 }).toContain("Draft #1")
  click("interrupt", "keyed", "clear")
  await expect.poll(idle, { timeout: 5000 }).toContain("GenerationOutcomeUnknown")
  click("inspect")
  await expect.poll(idle, { timeout: 5000 }).toContain("interrupted #2")
})

it("keeps ticket actions and the summary on the ticket that supplied the buttons", async () => {
  const { click, idle, host } = await mount(nestedRoutingExplorables.lifetimes)
  const summary = () => host.querySelector('[role="status"]')?.textContent
  click(notesUrl("99"), "assign", "filter")
  await expect.poll(idle).toContain("NotesView(99)")
  expect(idle()).toContain("No commands yet")
  expect(summary()).toContain("Opened " + notesUrl("99"))
  click("/tickets", "assign")
  await expect.poll(idle).toContain("dropped on Inbox")
  expect(summary()).toContain("Opened /tickets ·")
  click("back")
  await expect.poll(idle).toContain("NotesView(99)")
  click("pause", "assign")
  await expect.poll(idle).toContain("Handled #2 · banner #2 None")
  expect(summary()).toBe("Ticket #99 paused.")
  click("resume")
  await expect.poll(idle).toContain("Ticket #99 resumed")
  click("assign", "assign")
  await expect.poll(idle).toContain("Ticket #99 assigned to Sam.")
  expect(idle()).toContain("Handled #4 · banner #4")
})

it("ignores signal commands from the retired variant without logging a new call", async () => {
  const { click, idle, host } = await mount(signalExplorable)
  click("Decommissioned", "HoldSignal")
  await expect.poll(() => idle() && host.querySelector('[data-command="Decommission"]')).toBeTruthy()
  expect(idle()).toContain('["", "Stop"]')
  expect(host.querySelectorAll("[data-result]")).toHaveLength(1)
  click("Decommission")
  await expect.poll(idle).toContain("Done · #2")
  click("SignalFault", "StopSignal", "ClearSignal")
  await expect.poll(idle).toContain("TripFault")
  expect(host.querySelectorAll("[data-result]")).toHaveLength(1)
  click("TripFault")
  await expect.poll(idle).toContain("Error · #2")
  click("ManualHold", "SignalFault", "ClearSignal")
  await expect.poll(idle).toContain("Running · #1")
  expect(host.querySelectorAll("[data-result]")).toHaveLength(1)
})

it("cannot settle a replacement render or a retry with an earlier attempt’s buttons", async () => {
  const { click, idle, host } = await mount(DualOccurrenceLab)
  const hero = () => host.querySelector('[data-site="Hero"]')?.getAttribute("data-status")
  click("Reenter", "Resolve:Hero")
  await expect.poll(idle).toContain("4 invocations")
  expect(hero()).toBe("Running")
  click("Fail:Hero", "Resolve:Hero", "Resolve:Thumbnail")
  await expect.poll(idle).toContain("thumbnail-320.webp")
  expect(hero()).toBe("Retrying")
  click("Resolve:Hero")
  await expect.poll(idle).toContain("Ready")
})
