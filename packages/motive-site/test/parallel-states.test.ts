// @vitest-environment happy-dom
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const props = {
  catalog: createSiteCatalog(),
  initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/state-modeling/parallel-states")),
}

it("runs a live Release on the page through every command, and starts it again", async () => {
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
  const plate = host.querySelector('[data-explorable="release-gate"]')!
  const chips = () => [...plate.querySelectorAll<HTMLElement>("[data-command]")]
  const shown = () => ({
    readout: [...plate.querySelectorAll('[role="status"] > span')].map((part) => part.textContent),
    chips: chips().map((chip) => chip.dataset.command),
    accepts: chips()
      .filter((chip) => chip.getAttribute("aria-disabled") !== "true")
      .map((chip) => chip.dataset.command),
    marbles: [...plate.querySelectorAll<HTMLElement>(".iso-ball")]
      .filter((ball) => ball.dataset.live !== "false")
      .map((ball) => ball.dataset.rest),
    fields: [...plate.querySelectorAll<HTMLElement>('[data-in="true"]')].map((part) => part.dataset.field),
  })
  const press = (label: string) =>
    chips()
      .find((chip) => chip.dataset.command === label)!
      .click()
  const commands = ["PassScan", "FailScan", "SignAudit", "Abort"]
  const ended = { chips: [...commands, "Reset"], accepts: ["Reset"] }
  const opening = {
    readout: ["#1 · Gate [ScanPending, AuditPending]", "join waiting (0/2 settled)"],
    chips: commands,
    accepts: commands,
    marbles: ["ScanPending", "AuditPending"],
    fields: ["version"],
  }
  expect(shown()).toEqual(opening)

  // Neither drawing may say more than its brief allows.
  const words = (selector: string) =>
    [...new Set([...host.querySelectorAll(selector + " text")].map((text) => text.textContent))].sort()
  const allowed = (names: string, ...quoted: readonly string[]) => [...names.split(", "), ...quoted].sort()
  expect(words('[data-explorable="release-gate"] svg')).toEqual(
    allowed(
      "Release, Gate, Shipped, Blocked, Cancelled, Security, Compliance, ScanPending, ScanPassed, ScanFailed, AuditPending, AuditSigned, version, reason, done",
      '"2.4.0"',
      '"superseded"',
    ),
  )
  for (const drawing of [".ps-wide", ".ps-stacked"])
    expect(words(drawing)).toEqual(
      allowed(
        "Simultaneous, Conflict, Exit join, Freeze, Security, Compliance, 1 step, Pause, ScanPending, Gate, Held, ScanFailed, AuditSigned, done, Failure, Success",
      ),
    )
  expect(host.querySelectorAll('[data-explorable="dispatch-cutaway"] :is(button, a, input)')).toHaveLength(
    0,
  )
  expect(host.querySelector("article")!.textContent).not.toContain("\u2014")

  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  await expect.poll(() => app.model()?.mounted).toBe(true)

  press("PassScan")
  await expect.poll(shown).toEqual({
    ...opening,
    readout: ["#2 · Gate [ScanPassed, AuditPending]", "join Security: Success · Compliance: running"],
    accepts: ["SignAudit", "Abort"],
    marbles: ["ScanPassed", "AuditPending"],
  })
  // Security has settled, so its chips are disabled and do nothing.
  press("FailScan")
  press("SignAudit")
  await expect.poll(shown).toEqual({
    ...ended,
    readout: ["#3 · Shipped", "join { Security: Success, Compliance: Success }"],
    marbles: ["Shipped"],
    fields: ["version"],
  })
  press("Reset")
  await expect.poll(shown).toEqual(opening)

  press("FailScan")
  await expect.poll(shown).toEqual({
    ...opening,
    readout: ["#2 · Gate [ScanFailed, AuditPending]", "join Security: Failure · Compliance: running"],
    accepts: ["SignAudit", "Abort"],
    marbles: ["ScanFailed", "AuditPending"],
  })
  press("SignAudit")
  await expect.poll(shown).toEqual({
    ...ended,
    readout: ["#3 · Blocked", "join { Security: Failure, Compliance: Success }"],
    marbles: ["Blocked"],
    fields: ["version"],
  })
  press("Reset")
  await expect.poll(shown).toEqual(opening)

  press("SignAudit")
  await expect.poll(shown).toEqual({
    ...opening,
    readout: ["#2 · Gate [ScanPending, AuditSigned]", "join Security: running · Compliance: Success"],
    accepts: ["PassScan", "FailScan", "Abort"],
    marbles: ["ScanPending", "AuditSigned"],
  })
  press("PassScan")
  await expect.poll(() => shown().readout[0]).toBe("#3 · Shipped")
  press("Reset")
  await expect.poll(shown).toEqual(opening)

  // The second click reaches a Release that has already left Gate. Its reply belongs to the old run.
  press("Abort")
  press("PassScan")
  await expect.poll(shown).toEqual({
    ...ended,
    readout: ["#2 · Cancelled", "join Gate exited (both regions cleared)"],
    marbles: ["Cancelled"],
    fields: ["version", "reason"],
  })
  press("Reset")
  await expect.poll(shown).toEqual(opening)
  press("SignAudit")
  await expect.poll(() => shown().readout[0]).toBe("#2 · Gate [ScanPending, AuditSigned]")
})
