import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Statechart, StatechartEngine } from "@radiantops/motive"
import { DiagramModel, ReadModel } from "@radiantops/motive-ui"
import { eventForm, validateDraft } from "@radiantops/motive-workbench/Controls"
import { makeForkBridge } from "@radiantops/motive-workbench/Scrubber"
import { Effect, Layer, Option, Result, Schema } from "effect"
import { Html, HtmlServer } from "effect/ui/html"
import { describe, expect, it } from "vitest"
import { bundleBrowser } from "../scripts/build-site.ts"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { SiteApp, siteStyles } from "../src/pages/SiteApp.js"
import { renderSiteDocument, getStaticRoutes } from "../src/server/render.js"
import { makeWorkbenchSlotRenderer } from "../src/workbench/LiveWorkbench.js"
import { type WorkbenchScenario, WORKBENCH_SCENARIOS } from "../src/workbench/models.js"

const catalog = createSiteCatalog()
const paths = getStaticRoutes(catalog)
const renderWorkbench = makeWorkbenchSlotRenderer()

function render(path: string, polarity: "light" | "dark" = "light") {
  const route = Option.getOrThrow(SiteRoute.parse(path))
  return renderSiteDocument({
    app: SiteApp,
    props: {
      catalog,
      initialRoute: route,
      initialPolarity: polarity,
      renderWorkbench,
      workbenchOwnsBar: true,
    },
    route,
    polarity,
    assetBase: "/assets",
    files: { "site.js": "site-01234567.js", "workbench-worker.js": "workbench-worker-89abcdef.js" },
    extraCss: siteStyles,
  })
}

describe("static routes", () => {
  it("renders both engine experiments before hydration, with simulated storage labeled", async () => {
    const html = await render("/docs/run-and-observe/choose-an-engine")
    expect(html).toContain('data-explorable="split-the-app"')
    expect(html).toContain("The network, stores, runners and index are simulated.")
    expect(html).toContain('data-explorable="cut-the-wire"')
    expect(html).toContain("Connection dropped. Outcome unknown.")
    expect(html).toContain("Published #2")
    expect(html).toContain("BrowserStatechartClient.<wbr>layerResident")
    expect(html).toContain("ClusterStatechartEngine.<wbr>layerSingle")
    expect(html).not.toContain("Run clock")
    expect(html).toContain("Format menu: Closed")
    expect(html).toContain("Thread · Empty #1")
    expect(html).toContain('data-column="Worker + IndexedDB"')
    expect(html).toContain('data-column="Cluster + SQLite"')
    expect(html).toContain('data-column="Cluster + Postgres"')
    expect(html).toContain('href="/playground?example=choose-an-engine-01"')
    expect(html).not.toContain('class="ms-lesson-stage"')
    expect(html).not.toContain('data-command="fenced"')
    expect(html).not.toContain("Select the engine and failure mode")
  })

  it("tells every page the names of its own build's files", async () => {
    const html = await render("/")
    const files = /<html[^>]* data-files="([^"]*)"/u.exec(html)?.[1]?.replaceAll("&quot;", '"')
    expect(JSON.parse(files!)).toEqual({
      "site.js": "site-01234567.js",
      "workbench-worker.js": "workbench-worker-89abcdef.js",
    })
    expect(html).toContain('<script type="module" src="/assets/site-01234567.js"></script>')
  })

  it("round-trips the canonical pages, qualified workbench links and unknown paths", () => {
    expect(paths).toEqual(
      expect.arrayContaining([
        "/",
        "/docs",
        "/docs/start",
        "/docs/start/getting-started",
        "/docs/start/crash-course",
        "/docs/deployment/overview",
        "/playground",
        "/workbench",
        "/404",
      ]),
    )
    expect(new Set(paths).size).toBe(paths.length)
    expect(paths.filter((path) => path.startsWith("/walkthroughs"))).toEqual([])
    for (const path of paths) {
      const route = Option.getOrThrow(SiteRoute.resolve(path))
      expect(SiteRoute.print(route.route)).toBe(path)
      expect(route.notFound).toBe(path === "/404")
    }
    expect(Option.getOrThrow(SiteRoute.parse("/workbench?scenario=desk"))).toEqual(
      SiteRoute.Workbench({ search: { scenario: "desk" } }),
    )
    for (const id of Object.keys(WORKBENCH_SCENARIOS)) {
      const url = "/workbench?scenario=" + id
      expect(SiteRoute.print(Option.getOrThrow(SiteRoute.parse(url)))).toBe(url)
    }
    for (const path of [
      "/no/such/path",
      "/docs/unknown",
      "/docs/unknown/getting-started",
      "/docs/getting-started",
      "/docs/typestate-queries",
      "/docs/resources",
      "/docs/durability",
      "/docs/migrations",
      "/walkthroughs/ticket",
    ]) {
      const route = Option.getOrThrow(SiteRoute.parse(path))
      expect(route).toEqual(SiteRoute.NotFound({ params: { "*": path.slice(1) } }))
      expect(SiteRoute.print(route)).toBe(path)
    }
  })

  it.each(paths)("renders semantic HTML and static adoption state for %s", async (path) => {
    const html = await render(path)
    expect(html).toMatch(/^<!doctype html>/)
    expect(html).toContain('data-motive-theme="light"')
    expect(html).toContain('<script type="module" src="/assets/site-01234567.js">')
    expect(html.indexOf('localStorage.getItem("motive-site:theme")')).toBeGreaterThan(0)
    expect(html.indexOf("prefers-color-scheme")).toBeLessThan(html.indexOf("<body"))
    expect(html).toMatch(/<title[^>]*>[^<]+<\/title>/)
    expect(html).toContain('name="description"')
    expect(/<title[^>]*>Not Found · Motive<\/title>/u.test(html)).toBe(path === "/404")
    expect(html).toContain('property="og:site_name" content="Motive"')
    expect(html).toContain('property="og:image" content="https://motive.radiantops.com/assets/og-card.png"')
    expect(html).toContain('property="og:image:width" content="1200"')
    expect(html).toContain('property="og:image:height" content="630"')
    expect(html).toContain('name="twitter:card" content="summary_large_image"')
    expect(html).toContain('rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png"')
    expect(html.includes('name="robots" content="noindex"')).toBe(path === "/404")
    expect(html.includes(`rel="canonical" href="https://motive.radiantops.com${path}"`)).toBe(
      path !== "/404",
    )
    expect(html.includes(`property="og:url" content="https://motive.radiantops.com${path}"`)).toBe(
      path !== "/404",
    )
    expect(html).toMatch(/<nav\b[^>]*>.*<a /s)
    expect(html).toMatch(/<main[^>]*>.+<\/main>/s)
    expect(html).toContain('"~static":true')
    const heading = path === "/workbench" ? /data-document-tree/ : /<h1[^>]*>[^<]+<\/h1>/
    expect(html).toMatch(
      path === "/" ? '<h1>Your TypeScript <em class="ms-display-serif">is</em> the spec.</h1>' : heading,
    )
  })

  it("distinguishes a section landing from an unknown lesson even before hydration", async () => {
    expect(await render("/docs/start")).toContain('data-lesson="start/getting-started"')
    expect(await render("/docs/time")).toContain('data-lesson="time/timers-and-arm"')
    expect(await render("/docs/time/timers-and-arm")).toContain('data-lesson="time/timers-and-arm"')
    for (const section of catalog.curriculum) {
      const html = await render("/docs/" + section.id)
      expect(html).toContain('data-lesson="' + section.pages[0]!.id + '"')
    }
    for (const path of ["/docs/start/missing", "/docs/start/guards", "/docs/observability/unknown"]) {
      const html = await render(path)
      expect(html).toContain("Page not found")
      expect(html).toContain("Not Found · Motive")
      expect(html).not.toContain('data-lesson="')
    }
  })

  it("renders the actual Playground, its head styles and the chosen program without starting Monaco", async () => {
    const html = await render("/playground?example=call-06", "dark")
    expect(html).toContain('data-playground="call-06"')
    expect(html).toContain("on(Mute, Muted)")
    expect(html).toContain(".pg-workspace")
    expect(html).not.toContain('src="/assets/playground-editor.js"')
    expect(html).toContain("/docs/start/getting-started#beat-6")
  })

  it("has a readable workbench before the connection starts", async () => {
    const html = await render("/workbench")
    expect(html).toContain("Connecting SharedWorker + IndexedDB…")
    expect(html).toContain('data-state-path="Active.Work.Monitoring"')
    expect(html).toContain('data-state-path="Active.SLA"')
    expect(html).toContain("Review.Done")
    expect(html).toContain("data-document-tree")
    expect(html).not.toContain("<svg data-motive-diagram")
    for (const id of Object.keys(WORKBENCH_SCENARIOS))
      expect(html).toContain('data-scenario-id="' + id + '"')
  })

  it("ships the Docker plan in frame zero of the deployment guide", async () => {
    const markup = (await render("/docs/deployment/overview")).split(
      '<script type="application/json" id="state">',
    )[0]!
    expect(markup).toContain('data-iae-target="docker"')
    expect(markup).toContain("0 lines changed in server.ts")
    expect(markup).toContain("postgres:18.4")
    expect(markup).toContain("@radiantops/motive-alchemy/platform")
    expect(markup).toContain("DeskLive")
    expect(markup).toContain("providers")
    expect(markup).toContain("DockerApi")
    expect(markup).toContain("DeskImage")
    expect(markup).toContain("/var/lib/postgresql")
    expect(markup).toContain("RemovalPolicy.protect()")
    expect(markup).toContain("Redacted")
  })

  it("ships a finished homepage with its host, engines and numbers in frame zero", async () => {
    const html = await render("/")
    const markup = html.slice(
      html.indexOf("<body"),
      html.indexOf('<script type="application/json" id="state">'),
    )
    expect(markup).toContain('data-phase="Running"')
    expect(markup).toContain('data-host-target="local"')
    // Nothing slides in until the first choice.
    expect(markup).not.toContain("data-moved")
    expect(markup).toContain("0 lines changed")
    // The first mistake is already refused, and no token is open.
    expect(markup).toContain('data-check="read" data-fixed="false"')
    expect(markup).toContain("TS2345")
    expect(markup).toContain('data-phase="Waiting"')
    expect(markup).not.toMatch(/data-iae|data-hero-runtime-bar|data-motive-diagram/u)
  })

  it("pre-renders the requested deep link without a browser or any worker", async () => {
    const html = await render("/workbench?scenario=desk", "dark")
    expect(html).toContain('data-motive-theme="dark"')
    expect(html).toContain('data-scenario="desk"')
    expect(html).toContain('data-state-path="Reviewing.Legal.Approved"')
    expect(html).toContain('data-state-path="Reviewing.Editorial.Waiting"')
    expect(html).not.toContain('data-state-path="Active.SLA"')
  })

  it("round-trips hostile serialized data without ending the state script or opening a comment", async () => {
    const value = "</script><script>throw 1</script><!-- -->\u2028\u2029"
    const escaped = HtmlServer.serializeState({ value })
    expect(JSON.parse(escaped)).toEqual({ value })
    expect(escaped).not.toMatch(/<\/script|<!--|[\u2028\u2029]/)
    // Effect escapes '<' and the separators. The document additionally
    // escapes '>' so even a standalone closing comment is inert.
    const App = Html.component({ name: "Escaping", model: Schema.String, message: Schema.Never }).make({
      init: () => value,
      update: ($) => $.model,
      view: (h, m) => h.p(m),
    })
    const html = await renderSiteDocument({
      app: App,
      props: {},
      route: "/",
      title: value,
      description: value,
    })
    const state = html.split('id="state">')[1]!.split("</script>")[0]!
    expect(state).not.toMatch(/<\/script|<!--|-->|[\u2028\u2029]/)
    expect(JSON.parse(state)["/Escaping"]).toBe(value)
    expect(html).not.toContain("<script>throw")
  })
})

describe("durable workbench models", () => {
  const seeded = Effect.fnUntraced(function* (scenario: WorkbenchScenario) {
    const subject = yield* scenario.connect(Statechart.id(scenario.baseId))
    const start = yield* subject.start
    const birth = yield* subject.snapshot
    const frames = [birth]
    const outcomes = []
    for (const request of scenario.seed) {
      outcomes.push((yield* subject.dispatch(request)).outcome)
      frames.push(yield* subject.snapshot)
    }
    const current = yield* subject.snapshot
    const fork = yield* makeForkBridge({
      chart: scenario.chart,
      timers: scenario.timers,
      live: () => current,
      snapshotAt: (seq) => frames[seq - 1],
    })
    return { current, frames, subject, fork, scenario, start, birth, outcomes }
  })

  it.each(Object.values(WORKBENCH_SCENARIOS))("commits and projects every seed step for $id", ({ id }) =>
    run(
      id,
      Effect.fnUntraced(function* ({ scenario, subject, start, birth, frames, outcomes, current, fork }) {
        const model = ReadModel.projectStatechart(scenario.chart)
        expect(model.chartName).toBe(scenario.chart.name)
        expect(Result.isSuccess(DiagramModel.buildSemanticIndex(model))).toBe(true)
        expect(Object.keys(scenario.schemas)).toHaveLength(scenario.events.length)
        expect(start.outcome).toBe("Started")
        expect(birth.seq).toBe(1)
        expect(outcomes).toEqual(scenario.seed.map(() => "Handled"))
        expect(current.seq).toBe(scenario.seed.length + 1)
        const timeline = yield* subject.timeline({ fromSeq: 1 })
        expect(timeline.entries.map((row) => row.seq)).toEqual(frames.map((frame) => frame.seq))
        expect(timeline.entries.map((row) => row.snapshot.configuration)).toEqual(
          frames.map((frame) => frame.configuration),
        )
        yield* fork.open(1)
        expect((yield* fork.current)?.activeStates).toEqual(birth.configuration)
      }),
    ),
  )

  function run<E>(
    id: keyof typeof WORKBENCH_SCENARIOS,
    check: (fixture: Effect.Success<ReturnType<typeof seeded>>) => Effect.Effect<void, E>,
  ) {
    const scenario = WORKBENCH_SCENARIOS[id]
    return Effect.runPromise(
      seeded(scenario).pipe(
        Effect.flatMap(check),
        Effect.provide(scenario.registration.pipe(Layer.provideMerge(StatechartEngine.layerMemory))),
      ),
    )
  }

  it("keeps the review deadline through Pause and isolates a simulated cancellation", () =>
    run(
      "incident",
      Effect.fnUntraced(function* ({ current, subject, frames, fork }) {
        expect(current.seq).toBe(5)
        expect(current.configuration).toEqual([
          "",
          "Active",
          "Active.Work",
          "Active.Work.Monitoring",
          "Active.SLA",
        ])
        expect(current.timers[0]?.deadline).toBe(frames[1]!.timers[0]?.deadline)
        expect(current.timers[0]?.revision).toBe(2)
        yield* fork.open(2)
        const branch = yield* fork.current
        const result = yield* fork.send(branch!.branchId, { tag: "Cancel", fields: {} })
        expect(result.session.status).toBe("Done")
        expect((yield* subject.snapshot).seq).toBe(5)
        expect(yield* Effect.isFailure(subject.dispatch({ tag: "Annotate", fields: { note: "" } }))).toBe(
          true,
        )
        expect(
          yield* Effect.isFailure(subject.dispatch({ tag: "Annotate", fields: { note: "a", extra: 3 } })),
        ).toBe(true)
        expect((yield* subject.dispatch({ tag: "Annotate", fields: { note: "Checked" } })).outcome).toBe(
          "Handled",
        )
        expect((yield* subject.snapshot).seq).toBe(6)
      }),
    ))

  it("resumes the saved assignee and resolves with that name", () =>
    run(
      "ticket",
      Effect.fnUntraced(function* ({ current, frames, subject }) {
        expect(frames[2]?.configuration).toEqual(["", "Paused"])
        expect(current.states.at(-1)).toMatchObject({ _tag: "Assigned", assignee: "Sam Rivera" })
        yield* subject.dispatch({ tag: "Resolve", fields: { summary: "Restored" } })
        expect((yield* subject.snapshot).value).toEqual({ assignee: "Sam Rivera", summary: "Restored" })
      }),
    ))

  it("routes an approval to its exact placement in the simulator and the live chart", () =>
    run(
      "desk",
      Effect.fnUntraced(function* ({ current, subject, fork, scenario }) {
        expect(current.configuration).toContain("Reviewing.Legal.Approved")
        expect(current.configuration).toContain("Reviewing.Editorial.Waiting")
        expect(yield* Effect.isFailure(subject.dispatch({ tag: "Approve", fields: {} }))).toBe(true)
        expect(
          yield* Effect.isFailure(subject.dispatch({ tag: "Legal/Approve", fields: { extra: true } })),
        ).toBe(true)
        const form = eventForm("Editorial/Approve", scenario.schemas["Editorial/Approve"])
        const request = Result.getOrThrow(validateDraft(form, {}))
        yield* fork.open(4)
        const branch = yield* fork.current
        expect((yield* fork.send(branch!.branchId, request)).session.status).toBe("Done")
        expect((yield* subject.snapshot)._tag).toBe("Running")
        yield* subject.dispatch(request)
        expect((yield* subject.snapshot).configuration).toEqual(["", "Published"])
      }),
    ))

  it("replays a keyed receipt and refuses different content or the wrong acknowledgement", () =>
    run(
      "send",
      Effect.fnUntraced(function* ({ scenario, current, subject }) {
        const send = scenario.seed[1]!
        expect(current.states.at(-1)).toMatchObject({ _tag: "Submitting", ...send.fields, attempt: 2 })
        // Reusing the original key yields the original position. It
        // cannot apply another submit, or accept different content.
        expect(yield* subject.dispatch(send)).toMatchObject({ outcome: "Handled", position: { seq: 3 } })
        const conflict = yield* Effect.flip(
          subject.dispatch({ ...send, fields: { ...send.fields, text: "Changed" } }),
        )
        expect(conflict._tag).toBe("Conflict")
        expect((yield* subject.dispatch({ tag: "Confirm", fields: { key: "draft-B" } })).outcome).toBe(
          "Refused",
        )
        expect((yield* subject.snapshot).seq).toBe(5)
        yield* subject.dispatch({ tag: "Confirm", fields: { key: "draft-A" } })
        expect((yield* subject.snapshot).value).toMatchObject({ key: "draft-A", attempt: 2 })
      }),
    ))
})

it("refuses builtins and unresolved imports in real browser bundle graphs", async () => {
  const folder = await mkdtemp(join(tmpdir(), "motive-bundle-"))
  const path = join(folder, "entry.mjs")
  try {
    await writeFile(path, 'export const value = "browser"')
    expect((await bundleBrowser({ probe: path })).has("probe.js")).toBe(true)
    for (const id of ["node:fs", "path"]) {
      await writeFile(path, 'import "' + id + '"')
      await expect(bundleBrowser({ probe: path })).rejects.toThrow(
        "Node dependency in browser bundle: " + id,
      )
    }
    for (const id of ["typescript", "typescript-ts6", "monaco-editor", "oxc-parser"]) {
      await writeFile(path, 'export const lazy = () => import("' + id + '")')
      await expect(bundleBrowser({ probe: path })).rejects.toThrow(
        "Editor dependency in eager browser bundle: " + id,
      )
    }
    await writeFile(path, 'import "motive-missing-dependency"')
    await expect(bundleBrowser({ probe: path })).rejects.toThrow(/motive-missing-dependency/)
  } finally {
    await rm(folder, { force: true, recursive: true })
  }
})
