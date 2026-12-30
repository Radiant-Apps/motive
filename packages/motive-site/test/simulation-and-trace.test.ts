// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Simulator } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { DateTime, Effect, Exit, Option, Result, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { opened, manualClose, timedClose } from "../src/demos/simulation/branch-door.js"
import { mid, fork, recovered } from "../src/demos/simulation/fork-door.js"
import { act } from "../src/demos/simulation/labs.js"
import { DoorChart, Open } from "../src/demos/simulation/simulation-door.js"
import { boot, timers } from "../src/demos/simulation/start-door.js"
import { winningRules } from "../src/demos/simulation/trace-rules.js"
import { FetchRecord, start } from "../src/lessons/wave2e/charts/coordinator.js"
import { simulationAndTrace } from "../src/lessons/wave2e/simulation-and-trace.js"
import { SiteApp } from "../src/pages/SiteApp.js"

const { lesson, examples } = simulationAndTrace
const at = (seconds: number) => DateTime.toEpochMillis(boot.now) + seconds * 1000
it("distinguishes manual and timed closes at the same committed state", () => {
  expect(boot.snapshot.instanceId).toBe("lab-door")
  expect(opened.trace.map((e) => [e.op, e.outcome])).toEqual([
    ["make", "Step"],
    ["send", "Step"],
  ])
  expect(opened.snapshot.seq).toBe(2)
  expect(Option.getOrThrow(opened.snapshot.at(Open)).badge).toBe("B-12")
  expect(opened.snapshot.timers[0]?.deadline).toBe(at(10))
  expect(opened.pendingPublications).toEqual([])
  for (const sim of [manualClose, timedClose]) {
    expect(sim.snapshot.configuration).toEqual(["", "Closed"])
    expect(sim.snapshot.seq).toBe(3)
    expect(sim.trace[1]).toBe(opened.trace[1])
    expect(sim.trace[2]?.step?.committed).toBe(true)
  }
  expect(winningRules(manualClose.trace[2]!)).toEqual(["Open#0"])
  expect(winningRules(timedClose.trace[2]!)).toEqual(["Open#1"])
  expect(manualClose.trace[2]).toMatchObject({ from: at(0), to: at(0), step: { plan: [{ _tag: "Stop" }] } })
  expect(timedClose.trace[2]).toMatchObject({
    from: at(0),
    to: at(10),
    step: { plan: [{ _tag: "Emit", event: { _tag: "AutoLocked", badge: "B-12" } }, { _tag: "Stop" }] },
  })
})

it("records refusal, terminal and stale decisions but preserves the whole run on a failed call", () => {
  const closed = { sim: manualClose }
  const again = act(closed, "close")
  expect(again.sim.snapshot).toBe(manualClose.snapshot)
  expect(again.sim.trace.at(-1)).toMatchObject({
    outcome: "Unhandled",
    event: { _tag: "Close" },
    step: { committed: false, outcome: "Refused", microsteps: 0, meta: { seq: 4 }, snapshot: { seq: 3 } },
  })
  const sealed = act(closed, "seal")
  const terminal = act(sealed, "unlock")
  expect(terminal.sim.snapshot).toBe(sealed.sim.snapshot)
  expect(terminal.sim.snapshot).toMatchObject({ _tag: "Done", seq: 4, value: "audit" })
  expect(terminal.sim.trace.at(-1)).toMatchObject({
    outcome: "AlreadyTerminal",
    step: { committed: false, meta: { seq: 5 } },
  })
  for (const [before, reason] of [
    [closed, "NotArmed"],
    [act(closed, "unlock"), "Superseded"],
  ] as const) {
    const stale = act(before, "fire")
    expect(stale.sim.snapshot).toBe(before.sim.snapshot)
    expect(stale.sim.trace.at(-1)).toMatchObject({ outcome: "Stale", reason })
  }
  for (const [id, tag] of [
    ["bad", "SimulatorDefect · Error: Schema validation failed"],
    ["rewind", "CannotReverseClock"],
  ] as const) {
    const failed = act(again, id)
    expect(failed.error).toBe(tag)
    expect(failed.sim).toBe(again.sim)
  }
})

it("restarts relative time only on a fresh fork and reclaims active deliveries after a crash", () => {
  expect(mid.trace[2]).toEqual({ op: "advance", outcome: "Noop", from: at(0), to: at(6) })
  expect(recovered.snapshot).toBe(mid.snapshot)
  expect(recovered.now).toEqual(mid.now)
  expect(recovered.trace).toEqual([...mid.trace, { op: "crash", outcome: "Noop", from: at(6), to: at(6) }])
  expect(recovered.snapshot.timers[0]?.deadline).toBe(at(10))
  expect(fork.snapshot.timers[0]?.deadline).toBe(at(16))
  expect(fork.trace).toEqual([])
  expect(fork.snapshot.seq).toBe(2)
  const epoch = Effect.runSync(Simulator.fromSnapshot(DoorChart, mid.snapshot, { timers }))
  expect(DateTime.toEpochMillis(epoch.now)).toBe(0)
  expect(epoch.snapshot.timers[0]?.deadline).toBe(10000)
  expect(act(act({ sim: recovered }, "four"), "close").sim.trace.at(-1)?.outcome).toBe("Unhandled")
  const quiet = act({ sim: fork }, "four")
  expect(quiet.sim.snapshot).toBe(fork.snapshot)
  expect(quiet.sim.trace[0]?.outcome).toBe("Noop")
  expect(act(quiet, "close").sim.trace.at(-1)?.outcome).toBe("Step")
  expect(act(quiet, "six").sim.trace.at(-1)?.to).toBe(at(16))

  const fetching = Effect.runSync(start)
  const restart = Result.getOrThrow(fetching.crash())
  const resolved = Result.getOrThrow(restart.resolve(FetchRecord, "record"))
  const begin = resolved.trace.at(-2)!
  expect(begin.op).toBe("Begin")
  expect(begin.step?.snapshot.activities[0]?.delivery?.epoch).toBe(
    fetching.snapshot.activities[0]!.delivery!.epoch + 1,
  )
})

it("quotes each lab module verbatim and cold-loads the original Door programs with return anchors", async () => {
  const blocks = lesson.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Code")
  expect(blocks).toHaveLength(5)
  let generated = "// Generated by simulation-and-trace.test.ts --update.\n"
  for (const [i, name] of ["door", "start", "branch", "inspect", "fork"].entries()) {
    const { filename, code } = blocks[i]!
    const source = readFileSync(
      join(import.meta.dirname, "../src/demos/simulation", filename!),
      "utf8",
    ).trimEnd()
    expect(analyzeChartStyleSource(filename!, source)).toEqual([])
    expect(code).toBe(source)
    generated += "export const " + name + " = `" + source + "`\n"
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2e/simulationSources.ts")
  const original = readFileSync(join(import.meta.dirname, "../src/lessons/wave2e/charts/door.ts"), "utf8")
  expect(examples).toHaveLength(3)
  for (const [i, { id }] of examples.entries()) {
    const browser = createBrowserCatalog()
    await browser.loader(SiteRoute.Playground({ search: { example: id } }))!()
    expect(browser.catalog.getPlaygroundExample(id)).toMatchObject({
      filename: id + ".ts",
      lessonAnchor: "beat-" + (i + 1),
      sourceCode: original,
    })
  }
})

it("hydrates both comparisons in place with independent controls and fixed baselines", async () => {
  const props = {
    catalog: createSiteCatalog(),
    initialRoute: Option.getOrThrow(SiteRoute.parse("/docs/" + lesson.id)),
  }
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  host.innerHTML = page.html
  document.body.append(host)
  const scope = await Effect.runPromise(Scope.make())
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  const get = (selector: string) => host.querySelector<HTMLElement>(selector)!
  expect(get("main").dataset.pageLayout).toBe("reference")
  expect(get("article").textContent).not.toContain("\u2014")
  expect(get(".ms-exercises,.ms-lesson-stage")).toBeNull()
  expect(get("#entries h2").textContent).toBe("Reading Simulator.TraceEntry")
  for (const id of ["beat-1", "beat-2", "beat-3"]) expect(get("h2#" + id)).toBeTruthy()
  const first = get("#branch-outcomes .st-lab")
  const second = get("#fork-vs-crash .st-lab")
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  expect(get("#branch-outcomes .st-lab")).toBe(first)
  expect(get("#fork-vs-crash .st-lab")).toBe(second)
  await expect.poll(() => host.querySelectorAll('.st-lab [aria-busy="false"]').length).toBe(2)
  const saved = get(".st-saved").textContent
  const click = (id: string) => get('[data-command="' + id + '"]').click()
  expect(first.textContent).toContain("Open#0")
  expect(first.textContent).toContain("Open#1")
  click("refusals")
  await expect.poll(() => first.textContent).toContain("CannotReverseClock")
  expect(first.textContent).toContain("AlreadyTerminal")
  expect(first.textContent).toContain("Refused")
  click("A-bad")
  await expect.poll(() => first.textContent).toContain("Schema validation failed")
  expect(first.textContent).toContain("CannotReverseClock")
  click("four")
  await expect.poll(() => second.textContent).toContain("6s / 10s left")
  expect(second.textContent).toContain("Closed #3")
  expect(get(".st-saved").textContent).toBe(saved)
})
