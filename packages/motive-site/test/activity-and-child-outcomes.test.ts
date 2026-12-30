// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Simulator } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Exit, Option, Result, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import * as W from "../src/demos/outcomes/score-workers.js"
import * as P from "../src/demos/outcomes/publish-revision.js"
import * as C from "../src/lessons/wave2e/charts/coordinator.js"
import { activityAndChildOutcomes } from "../src/lessons/wave2e/activityAndChildOutcomes.js"
import { DocsPage } from "../src/pages/DocsPage.js"

const { lesson, examples } = activityAndChildOutcomes
const catalog = createSiteCatalog()

it("keeps a stale delivery and a failed injection distinct without mutating the saved branch", () => {
  const initial = Effect.runSync(C.start)
  const { activities, children } = initial.snapshot
  expect(initial.trace[0]!.step!.plan.filter((i) => i._tag === "Start")).toHaveLength(2)
  expect(children[0]).toMatchObject({ status: "Running", childThrough: 0 })
  const ref = activities[0]!.ref
  const replaced = Result.getOrThrow(initial.send(C.Replace.make({})))
  const stale = Result.getOrThrow(replaced.resolve(C.FetchRecord, "old", { ref }))
  expect(stale.snapshot).toBe(replaced.snapshot)
  expect(stale.trace.at(-1)).toMatchObject({ op: "resolve", outcome: "Stale", reason: "Superseded" })
  expect(stale.snapshot.activities[0]!.ref).not.toBe(ref)
  expect(stale.snapshot.children).toEqual(children)
  expect(stale.trace.length).toBe(replaced.trace.length + 1)
  const live = Result.getOrThrow(stale.resolve(C.FetchRecord, "current"))
  expect(live.snapshot.activities).toEqual([])
  const late = Result.getOrThrow(live.resolve(C.FetchRecord, "late"))
  expect(late.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "NotArmed" })
  expect(late.snapshot).toBe(live.snapshot)
  const indexed = Result.getOrThrow(initial.resolveChild(C.IndexerSite, "indexed"))
  expect(indexed.snapshot.activities).toEqual(activities)
  expect(indexed.snapshot.children).toEqual([])
  expect(initial.trace).toHaveLength(1)
})

it("fences before decoding and chooses the only remaining running key", () => {
  const { ambiguous, invalid, stale, scored, beta } = Effect.runSync(W.compare)
  expect(ambiguous).toMatchObject({
    _tag: "Failure",
    failure: { _tag: "AmbiguousInjection", context: ["alpha", "beta"] },
  })
  expect(invalid).toMatchObject({ _tag: "Failure", failure: { _tag: "InvalidWorkOutcome" } })
  const next = Result.getOrThrow(stale)
  expect(next.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "Superseded" })
  expect(next.snapshot).toBe(next.trace.at(-2)!.step!.snapshot)
  const original = Effect.runSync(W.start)
  const sibling = original.snapshot.activities.find((m) => m.key === "beta")!
  expect(scored.snapshot.activities.find((m) => m.key === "beta")).toEqual(sibling)
  expect(scored.snapshot.activities.find((m) => m.key === "alpha")).toMatchObject({
    status: "Settled",
    exit: Exit.succeed(42),
  })
  const restarted = Result.getOrThrow(scored.send(W.RestartAlpha.make({})))
  const fresh = restarted.snapshot.activities.find((m) => m.key === "alpha")!
  expect(fresh.status).toBe("Running")
  expect(fresh.exit).toBeUndefined()
  expect(fresh.ref).not.toBe(scored.snapshot.activities.find((m) => m.key === "alpha")!.ref)
  expect(restarted.snapshot.activities.find((m) => m.key === "beta")).toEqual(sibling)
  expect(Option.getOrThrow(Result.getOrThrow(beta).snapshot.at(W.Board)).scores).toEqual({
    alpha: 42,
    beta: 10,
  })
})

it("keeps the publication through a crash and only delivers Done to the original writer", () => {
  const { saved, late } = Effect.runSync(P.compare)
  const done = Result.getOrThrow(saved)
  const replaced = Result.getOrThrow(late)
  expect(Option.getOrThrow(done.snapshot.at(P.Saved)).head).toBe(7)
  expect(replaced.snapshot.activities[0]?.status).toBe("Running")
  expect(replaced.trace.at(-1)).toMatchObject({ op: "Published", outcome: "Stale", reason: "Superseded" })
  expect(replaced.pendingPublications).toEqual([])
  const running = Effect.runSync(P.start)
  const recovered = Result.getOrThrow(running.crash())
  expect(recovered.snapshot).toBe(running.snapshot)
  expect(recovered.now).toEqual(running.now)
  const waiting = Result.getOrThrow(recovered.resolve(P.Write, { head: 7 }))
  expect(waiting.trace.map((row) => row.op)).toEqual(["make", "crash", "Begin", "resolve"])
  expect(waiting.pendingPublications).toMatchObject([{ path: ["head"], key: 7 }])
  const automatic = Effect.runSync(Simulator.make(P.DocumentChart))
  expect(Result.getOrThrow(automatic.resolve(P.Write, { head: 7 })).snapshot.configuration).toContain(
    "Saved",
  )
})

it("quotes the exact runnable examples", async () => {
  const listings = lesson.proseSections
    .flatMap((section) => section.blocks)
    .filter((block) => block._tag === "Code")
  expect(listings.map((b) => b.filename)).toEqual([
    "coordinator.ts",
    "score-workers.ts",
    "publish-revision.ts",
  ])
  expect(listings[0]!.code).toBe(
    readFileSync(join(import.meta.dirname, "../src/lessons/wave2e/charts/coordinator.ts"), "utf8"),
  )
  let generated = "// Generated by activity-and-child-outcomes.test.ts --update.\n"
  for (const [i, name] of ["workersSource", "publicationSource"].entries()) {
    const filename = listings[i + 1]!.filename!
    const source = readFileSync(
      join(import.meta.dirname, "../src/demos/outcomes", filename),
      "utf8",
    ).trimEnd()
    expect(analyzeChartStyleSource(filename, source)).toEqual([])
    generated +=
      "export const " + name + " = `" + source.replaceAll("`", "\\`").replaceAll("${", "\\${") + "`\n"
  }
  await expect(generated).toMatchFileSnapshot("../src/lessons/wave2e/outcomeSources.ts")
})

it.each([1, 2, 3])("loads bookmarked example %i with its original return fragment", async (n) => {
  const browser = createBrowserCatalog()
  const example = "activity-and-child-outcomes-0" + n
  await browser.loader(SiteRoute.Playground({ search: { example } }))!()
  const program = browser.catalog.getPlaygroundExample(example)
  expect(program).toEqual(examples[n - 1])
  expect(program).toMatchObject({
    filename: example + ".ts",
    lessonAnchor: "beat-" + n,
    mode: "browser",
    chart: C.CoordinatorChart,
    relatedCharts: [C.IndexerChart],
  })
})

const Page = Html.component({
  name: "OutcomesTest",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view(h) {
    return DocsPage(h, {
      catalog,
      lesson,
      polarity: "dark",
      section: catalog.curriculum.find((s) => s.id === lesson.sectionId)!,
      sidebar: h.nav(),
      mobileSidebar: h.nav(),
    })
  },
})

it("hydrates all labs and resets each independently", async () => {
  const page = await Effect.runPromise(HtmlServer.renderToHtml(Page, {}))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  host.innerHTML = page.html
  document.body.append(host)
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  for (const id of ["pending", "beat-1", "beat-2", "beat-3", "coordinates", "publication"])
    expect(host.querySelectorAll("#" + id)).toHaveLength(1)
  expect(host.querySelectorAll(".ao-lab")).toHaveLength(3)
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(Page, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  function panel(id: string) {
    const el = host.querySelector<HTMLElement>('[data-explorable="outcome-' + id + '"]')!
    return async (command: string, expected: string) => {
      const button = el.querySelector<HTMLButtonElement>('[data-command="' + command + '"]')!
      expect(button.disabled).toBe(false)
      button.click()
      await expect.poll(() => el.textContent).toContain(expected)
    }
  }
  const lanes = panel("lanes"),
    workers = panel("workers"),
    publication = panel("publication")
  await lanes("replace", "Retired ref · rev")
  await lanes("retired", "Stale · Superseded")
  await lanes("reject", "Unavailable · timeout")
  await lanes("late", "Stale · NotArmed")
  await lanes("child", "Indexed · indexed")
  await lanes("reset", "childThrough · 0")
  await lanes("offline", "Blocked · offline")
  await lanes("resolve", "Fetched · record 42")
  for (const [command, tag] of [
    ["omit", "AmbiguousInjection"],
    ["invalid", "InvalidWorkOutcome"],
  ] as const) {
    await workers(command, tag)
    expect(host.querySelector("[data-explorable=outcome-workers] .ao-counts")!.textContent).toContain(
      "trace 1 (+0)",
    )
  }
  await workers("restart", "Retired ref · rev")
  await workers("old", "Stale · Superseded")
  await workers("score", "Score · 42")
  const probes = host.querySelector("[data-explorable=outcome-workers] .ao-probes")!
  expect(probes.querySelectorAll("button")).toHaveLength(5)
  const disabled = () =>
    Array.from(probes.querySelectorAll<HTMLButtonElement>("button:disabled"), (b) => b.dataset.command)
  expect(disabled()).toEqual(["invalid", "old", "score"])
  await workers("omit", "Score · 10")
  await workers("restart", "Retired ref · rev 2")
  expect(host.textContent).toContain("Board.scores.alpha · 42")
  expect(disabled()).toEqual([])
  await workers("old", "Stale · Superseded")
  await workers("invalid", "InvalidWorkOutcome")
  await workers("score", "resolve · Step")
  await publication("publish", "Publishing")
  await publication("crash", "epoch 2")
  await publication("rewrite", "Live ref · rev 3")
  const publications = host.querySelector("[data-explorable=outcome-publication] .ao-lane:last-child")!
  expect(publications.querySelector("summary")!.textContent).toContain("head · key 7 · rev 1 · attempt 1")
  await publication("publish", "confirmPublication() · rev 1")
  expect(publications.querySelectorAll("summary")).toHaveLength(2)
  await publication("confirm", "Stale · Superseded")
  expect(publications.querySelectorAll("summary")).toHaveLength(1)
  expect(publications.querySelector("summary")!.textContent).toContain("rev 3 · attempt 1")
  await publication("confirm", "Saved · head 7")
  await publication("reset", "epoch 1")
  await publication("publish", "Publishing")
  await publication("confirm", "Saved · head 7")
  expect(host.textContent).toContain("Fetched · record 42")
  expect(host.textContent).toContain("Score · 42")
})
