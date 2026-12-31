// @vitest-environment happy-dom
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Exit, Layer, Option, Scope } from "effect"
import { BrowserRouter, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest"
import { buildSite } from "../scripts/build-site.ts"
import { searchSite } from "../src/components/CommandPalette.js"
import {
  SiteRoute,
  type CurriculumGroupId,
  type CurriculumSectionMeta,
  type SectionId,
  type LessonBeatSnapshot,
  type LessonDefinition,
  type SiteCatalog,
} from "../src/contracts.js"
import { encodeSource } from "../scripts/source-identities.ts"
import { createSiteCatalog } from "../src/data/catalog.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp, type SiteAppProps } from "../src/pages/SiteApp.js"
import { buildExcerpt } from "../src/search/excerpt.js"
import { buildSearchIndex, type SearchIndex, type SearchEntry } from "../src/search/index.js"
import { querySearchIndex } from "../src/search/query.js"
import { getStaticRoutes } from "../src/server/render.js"

const groups: ReadonlyArray<readonly [CurriculumGroupId, readonly SectionId[]]> = [
  [
    "core",
    [
      "start",
      "state-modeling",
      "data-and-queries",
      "completion-and-history",
      "events-and-transitions",
      "actions",
      "side-effects",
      "time",
    ],
  ],
  [
    "composition",
    [
      "child-charts",
      "supervision",
      "multiplicity",
      "resource-boundaries",
      "capacity-and-settlement",
      "recursive-systems",
      "components",
    ],
  ],
  [
    "runtime",
    [
      "run-and-observe",
      "observability",
      "operations",
      "versioning-and-migrations",
      "understand",
      "recipes",
      "reference",
    ],
  ],
  ["platform", ["views-and-rpc", "effect-ui", "deployment", "lint"]],
]

const path = "/docs/data-and-queries/query-option"
const lesson: LessonDefinition = {
  id: "data-and-queries/query-option",
  sectionId: "data-and-queries",
  slug: "query-option",
  title: "Reading an optional state",
  deck: "Use `Query.option` at a choice.",
  summary: "The active branch determines which reads are present.",
  keywords: ["presence", "typestate"],
  symbols: ["Query.option", "Rules.of"],
  diagnostics: ["WorkOutcomeNeedsHandler"],
  beats: [
    {
      id: "owner",
      eyebrow: "Choice",
      title: "Prove the owner exists",
      body: "Observe a dormant branch before assigning the case.",
      note: "An unanswered request still has an owner.",
      playgroundExampleId: "read-owner",
      sourceCode: "const surface = View.make(chart)",
      highlightLines: [],
      changedLines: [],
    },
    {
      id: "absence",
      eyebrow: "Presence",
      title: "Optional owner",
      body: "Observe another dormant branch.",
      playgroundExampleId: "read-owner",
      sourceCode: 'import * as App from "@radiantops/motive-alchemy"',
      highlightLines: [],
      changedLines: [],
    },
  ],
  terminology: [{ term: "Perspective", definition: "Facts available at a state." }],
  applications: [{ title: "Customer service", body: "Track an unresolved case." }],
  boundaryCards: [
    {
      title: "Separate two kinds of evidence",
      columns: [
        { title: "Decision", items: ["Accepted input", "Position"] },
        { title: "Read", items: ["Projected selection"] },
      ],
      caption: "Check the commit before displaying the result.",
    },
  ],
  exercises: [{ prompt: "Pause the request.", expected: "The selection is absent." }],
  proseSections: [
    {
      id: "proof",
      heading: "Evidence after a pause",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A **quiescent** mailbox keeps the original [receipt](/docs). <img src=x onerror=bad()> Reopen safely.",
        },
        {
          _tag: "Callout",
          title: "Scope",
          tone: "note",
          text: "Inspect causal provenance before retrying.",
        },
        { _tag: "Table", headers: ["State", "Result"], rows: [["Paused", "Awaiting confirmation"]] },
        {
          _tag: "List",
          ordered: true,
          items: [{ lead: "Resume", detail: "Compare the immutable ledger." }],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "diagnostic.ts",
          code: "// StrictReadMustBeProvablyActive",
          caption: "Fix the perspective.",
        },
      ],
    },
  ],
}

const curriculum: readonly CurriculumSectionMeta[] = groups.flatMap(([group, ids]) =>
  ids.map((id) => ({
    id,
    group,
    title: id === lesson.sectionId ? "Data & Queries" : id.replaceAll("-", " "),
    landing: id === lesson.sectionId ? lesson.id : "",
    pages: id === lesson.sectionId ? [lesson] : [],
  })),
)

const example = {
  id: "read-owner",
  title: "Read the owner",
  summary: "Inspect a selected owner.",
  filename: "owner.ts",
  mode: "browser",
  sourceCode: [...lesson.beats.map((beat) => beat.sourceCode), "const query = Query.option(Assigned)"].join(
    "\n",
  ),
} as const

function rich(): SiteCatalog {
  return {
    ...createSiteCatalog(),
    sourceIdentities: { [example.id]: encodeSource(example.sourceCode, new Map()) },
    curriculum,
    lessons: [lesson],
    getLesson: (id) => (id === lesson.id ? lesson : undefined),
    playgroundExamples: [example],
    getPlaygroundExample: (id) => (id === example.id ? example : undefined),
  }
}
function record(id: string, fields: Partial<SearchEntry> = {}): SearchEntry {
  return {
    id,
    kind: "lesson",
    title: "Guide " + id,
    body: "",
    href: "/docs/reference/" + id,
    keywords: [],
    symbols: [],
    diagnostics: [],
    ...fields,
  }
}

describe("catalog search", () => {
  it("builds reproducible JSON without executing a beat", () => {
    const createRuntime = vi.fn<() => never>(() => {
      throw Error("unexpected execution")
    })
    const catalog = {
      ...rich(),
      lessons: [{ ...lesson, beats: lesson.beats.map((beat) => ({ ...beat, createRuntime })) }],
    }
    const index = buildSearchIndex(catalog)
    const json = JSON.stringify(index)
    expect(JSON.stringify(buildSearchIndex(catalog))).toBe(json)
    expect(JSON.parse(json)).toEqual(index)
    expect(json).not.toContain("**quiescent**")
    expect(json).not.toContain("[receipt]")
    expect(json).not.toContain("sourceCode")
    for (const [term, url] of [
      ["View.make", path + "#owner"],
      ["@radiantops/motive-alchemy", path + "#absence"],
      ["StrictReadMustBeProvablyActive", path + "#proof"],
      ["quiescent mailbox", path + "#proof"],
      ["causal provenance", path + "#proof"],
      ["awaiting confirmation", path + "#proof"],
      ["immutable ledger", path + "#proof"],
      ["evidence after", path + "#proof"],
      ["prove the owner", path + "#owner"],
      ["work outcome needs", path],
      ["WorkOutcomeNe", path],
      ["query-option", path],
      ["playground read-owner", "/playground?example=read-owner"],
    ] as const)
      expect(searchSite(catalog, term)[0]?.href).toBe(url)
    expect(querySearchIndex(index, "dormant branch")).toHaveLength(1)
    expect(querySearchIndex(index, "dormant branch", { dedupeByPage: false })).toHaveLength(2)
    expect(createRuntime).not.toHaveBeenCalled()
  })

  it("shows the explaining passage once and keeps Playground searches addressable", () => {
    const catalog = createSiteCatalog()
    const hits = searchSite(catalog, "Query.option")
    expect(hits[0]).toMatchObject({
      group: "Docs",
      detail: "Typestate Queries · Docs",
      href: path + "#beat-2",
    })
    const excerpt = hits[0]!.excerpt.map(({ text }) => text).join("")
    expect(excerpt).toContain("Query.option(Collecting)")
    expect(excerpt).toMatch(/^Step 02 · Move the anchor up to Packing/u)
    expect(hits.filter((item) => item.group === "Playground").map((item) => item.href)).toEqual([
      "/playground?example=strict-read",
    ])
    expect(searchSite(catalog, "playground Query.option")[0]?.href).toBe("/playground?example=packing-02")
    expect(searchSite(catalog, "call").some((item) => item.href === "/playground?example=call")).toBe(true)
    expect(searchSite(catalog, "Anchor at the parent and read the child optionally")[0]?.href).toBe(
      path + "#beat-2",
    )
    const call = searchSite(catalog, "playground call")
    expect(call.filter(({ href }) => href.includes("example=call"))).toHaveLength(1)
    expect(searchSite(catalog, "playground signal-02")[0]?.href).toBe("/playground?example=signal-02")
  })

  it("indexes every section and surfaces lesson groups by name", () => {
    const catalog = createSiteCatalog()
    const index = buildSearchIndex(catalog)
    const paths = new Set(index.records.map(({ href }) => href))
    expect(catalog.curriculum).toHaveLength(26)
    for (const section of catalog.curriculum) expect(paths.has("/docs/" + section.id)).toBe(true)
    for (const title of ["Supervision", "Child Charts", "Multiplicity", "Observability"])
      expect(querySearchIndex(index, title)[0]?.href).toBe(
        "/docs/" + title.toLowerCase().replaceAll(" ", "-"),
      )
  })

  it("keeps empty searches bounded and reserves per-beat examples for explicit searches", () => {
    const catalog = createSiteCatalog()
    const index = buildSearchIndex(catalog)
    const hits = querySearchIndex(index, "  ")
    expect(hits.length).toBeLessThanOrEqual(10)
    expect(hits.map(({ href }) => href)).toEqual(
      expect.arrayContaining([
        "/docs/start/getting-started",
        "/playground?example=call",
        "/workbench?scenario=incident",
      ]),
    )
    expect(hits.some(({ href }) => /example=.*-\d+$/u.test(href))).toBe(false)
  })

  it.each(["workbench parallel desk", "workbench lost reply", "workbench ticket"])(
    "returns one precise destination for %s",
    (term) => {
      expect(searchSite(createSiteCatalog(), term)).toHaveLength(1)
    },
  )

  it("ranks the deployment section ahead of related articles", () => {
    expect(searchSite(createSiteCatalog(), "docs deployment")[0]?.href).toBe("/docs/deployment")
  })

  it("rejects a second authoring of the same destination", () => {
    expect(() => buildSearchIndex({ ...rich(), lessons: [lesson, { ...lesson, id: "second" }] })).toThrow(
      "Duplicate search record",
    )
  })

  it.each(["WorkOutcomeNeedsHandler", "Query.option", "Rules.of"])(
    "strictly ranks exact identifiers above titles, headings and passages for %s",
    (term) => {
      const index: SearchIndex = {
        version: 1,
        records: [
          record("body", { body: (term + " ").repeat(60) }),
          record("heading", { kind: "heading", title: term, href: "/docs/reference/heading#example" }),
          record("beat", { kind: "beat", title: term, href: "/docs/reference/beat#example" }),
          record("title", { title: "Understanding " + term }),
          record("definition", {
            ...(term.includes(".") ? { symbols: [term] } : { diagnostics: [term] }),
            body: "unrelated ".repeat(250),
          }),
        ],
      }
      const hits = querySearchIndex(index, term)
      expect(hits.map(({ id }) => id)).toEqual(["definition", "title", "heading", "beat", "body"])
      expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score)
      expect(hits[1]!.score).toBeGreaterThan(hits[2]!.score)
      expect(hits[3]!.score).toBeGreaterThan(hits[4]!.score)
    },
  )

  it("uses document length, term frequency and prefixes to order passages", () => {
    const index: SearchIndex = {
      version: 1,
      records: [
        record("long", { body: "retry " + "noise ".repeat(100) }),
        record("once", { body: "retry once" }),
        record("twice", { body: "retry retry" }),
      ],
    }
    for (const term of ["retry", "retr"]) {
      expect(querySearchIndex(index, term).map(({ id }) => id)).toEqual(["twice", "once", "long"])
    }
  })

  it("centers literal marks on the richest passage and preserves untrusted text", () => {
    const source =
      "Read Query.option elsewhere. " +
      "Earlier context. ".repeat(10) +
      "Check Query.option with [a+b]? before publishing. " +
      "Later context. ".repeat(10)
    const parts = buildExcerpt(source, "Query.option [a+b]?", 65)
    const text = parts.map((part) => part.text).join("")
    expect(text.length).toBeLessThanOrEqual(65)
    expect(text).toMatch(/^….*Check Query\.option with \[a\+b\]\? before.*…$/u)
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(["Query.option", "[a+b]?"])
    const unsafe = '<script>alert("bad")</script> (.*)'
    expect(
      buildExcerpt(unsafe, "(.*)")
        .map((part) => part.text)
        .join(""),
    ).toBe(unsafe)
    expect(buildExcerpt(unsafe, "(.*)").filter((part) => part.match)).toEqual([
      { text: "(.*)", match: true },
    ])
    expect(buildExcerpt("", "")).toEqual([])
  })
})

function render(url: string, overrides: Partial<SiteAppProps> = {}) {
  const props: SiteAppProps = {
    catalog: rich(),
    initialRoute: Option.getOrThrow(SiteRoute.parse(url)),
    ...overrides,
  }
  return Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props)).then((page) => {
    expect(page.failures).toEqual([])
    const dom = new DOMParser().parseFromString(
      "<html><head>" + page.head + "</head><body>" + page.html + "</body></html>",
      "text/html",
    )
    return { page, props, dom }
  })
}

describe("documentation and shell", () => {
  it.each([
    ["/", "Motive by RadiantOps"],
    ["/docs", "Docs"],
    ["/docs/start", "Docs"],
    [path, "Docs"],
    ["/playground?example=read-owner", "Playground"],
    ["/workbench", "Workbench"],
  ])("identifies the current primary destination for %s", async (url, current) => {
    const { dom } = await render(url)
    const label = (node: Element | null) => node?.getAttribute("aria-label") ?? node?.textContent
    expect(dom.querySelector(".ms-nav-compact")).toBeNull()
    expect([...dom.querySelectorAll(".ms-nav a")].map((a) => [label(a), a.getAttribute("href")])).toEqual([
      ["Docs", "/docs"],
      ["Playground", "/playground"],
      ["Workbench", "/workbench"],
    ])
    const selector = '.ms-header [aria-current="page"], .ms-footer [aria-current="page"]'
    expect(dom.querySelectorAll(selector)).toHaveLength(1)
    const active = dom.querySelector(selector)
    expect(Boolean(dom.querySelector(".ms-footer"))).toBe(current !== "Workbench")
    expect(label(active)).toBe(current)
    expect(dom.querySelector(".ms-search-trigger")?.textContent).toContain("⌘K")
    expect(dom.querySelector(".ms-theme-toggle")?.getAttribute("aria-pressed")).toBe("false")
  })

  it("gives every section a linked heading and omits outlines on short lessons", async () => {
    const { dom } = await render(path)
    expect(dom.title).toBe("Reading an optional state · Motive Docs")
    expect(dom.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
      "Use Query.option at a choice.",
    )
    for (const selector of [".ms-lesson-sidebar > nav.ms-doc-nav", "main > details.ms-doc-index > nav"]) {
      const sidebar = dom.querySelector(selector)!
      expect(sidebar.querySelector(".ms-doc-group-title")).toBeNull()
      expect(
        [...sidebar.querySelectorAll("h2.ms-doc-section-title > a")].map((a) => a.getAttribute("href")),
      ).toEqual(expect.arrayContaining(curriculum.map(({ id }) => "/docs/" + id)))
      expect(sidebar.querySelectorAll("h2.ms-doc-section-title > a")).toHaveLength(curriculum.length)
      expect(sidebar.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
      expect(sidebar.querySelector('[aria-current="page"]')?.getAttribute("href")).toBe(path)
      expect(sidebar.querySelector(".ms-on-page")).toBeNull()
    }
    expect(dom.querySelector(".ms-doc-index > summary")?.textContent).toBe("Documentation")
    expect(dom.querySelector("main #proof")?.textContent).toContain("quiescent")
    expect(dom.querySelector("main img")).toBeNull()
    const { dom: index } = await render("/docs")
    expect(index.querySelector('nav[aria-label="Guides"] a[href="' + path + '"]')).not.toBeNull()
    expect(index.querySelector('nav[aria-label="Guides"] a[href="/docs/deployment"]')).not.toBeNull()
    const { dom: landing } = await render("/docs/data-and-queries/")
    expect(landing.querySelector("h1")?.textContent).toBe(lesson.title)
  })

  it("emits only section landings and published lessons and keeps a real 404", async () => {
    const catalog = createSiteCatalog()
    const routes = getStaticRoutes(catalog)
    expect(new Set(routes).size).toBe(routes.length)
    expect(routes).toEqual(
      expect.arrayContaining([
        "/",
        "/docs",
        "/docs/start",
        "/docs/start/getting-started",
        "/docs/data-and-queries",
        "/docs/data-and-queries/query-gen",
        path,
        "/docs/start/crash-course",
        "/docs/deployment/overview",
        "/docs/observability/overview",
        "/playground",
        "/workbench",
        "/404",
      ]),
    )
    for (const missing of [
      "/docs/not-a-section",
      "/docs/start/checkout",
      "/docs/observability/missing",
      "/walkthroughs/ticket",
    ]) {
      expect(routes).not.toContain(missing)
    }
    for (const url of routes) {
      const resolved = Option.getOrThrow(SiteRoute.resolve(url))
      expect(SiteRoute.print(resolved.route)).toBe(url)
      expect(resolved.notFound).toBe(url === "/404")
    }
    const { dom } = await render("/docs/reference/missing")
    expect(dom.title).toBe("Not Found · Motive")
  })

  it("passes the selected example and pre-adoption polarity to the Playground slot", async () => {
    const slot = vi.fn<NonNullable<SiteAppProps["renderPlayground"]>>(({ exampleId }) => ({
      _tag: "Text",
      text: "Slot " + exampleId,
    }))
    const { dom } = await render("/playground?example=read-owner", {
      renderPlayground: slot,
      initialPolarity: "dark",
    })
    expect(slot).toHaveBeenCalledWith({ exampleId: "read-owner", polarity: "dark", mounted: false })
    expect(dom.title).toBe("Read the owner · Motive Playground")
    expect(dom.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(example.summary)
    expect(dom.body.textContent).toContain("Slot read-owner")
    const { dom: fallback } = await render("/playground")
    expect(fallback.querySelector("h1")?.textContent).toBe("Playground")
    expect(fallback.querySelector("[data-pg-mount]")).not.toBeNull()
    expect(fallback.querySelector("pre code")?.textContent).toBe(example.sourceCode)
  })
})

describe("machine-readable documentation", () => {
  it("preserves TypeScript type arguments inside fenced programs and inline code", () => {
    const { full } = generateLlmsTxt(createSiteCatalog())
    const programs = Array.from(full.matchAll(/^(`{3,})ts\n([\s\S]*?)\n\1$/gmu), (match) => match[2]!)
    expect(programs.some((source) => source.includes('Playback.as<Track>()("Track")'))).toBe(true)
    expect(programs.join("\n")).not.toMatch(/&(?:lt|gt);/u)
    expect(full).not.toContain("alchemy-server.ts")
    expect(full).toContain('import { app } from "./server.ts"')

    const inline = "`read<Input>()` and ``pick<Map, Select, Option>(`key`)``"
    const source = 'const marker = "```"\nconst input = read<Input>()\nconst tag = `<track>`'
    const result = generateLlmsTxt({
      ...rich(),
      lessons: [{ ...lesson, deck: "Use<div>" + inline + "</div> <track> `" }],
      playgroundExamples: [{ ...example, sourceCode: source }],
    })
    expect(result.full).toContain("Use&lt;div&gt;" + inline + "&lt;/div&gt; &lt;track&gt;")
    expect(result.full).toContain("````ts\n" + source + "\n````")
  })

  it("prints each source once, links repeat programs and projects the initial adaptive note", () => {
    const catalog = createSiteCatalog()
    const { full } = generateLlmsTxt(catalog)
    const source = catalog.getPlaygroundExample("virtual-time-01")!.sourceCode.trimEnd()
    expect(full.split(source)).toHaveLength(2)
    expect(full).toContain(
      "Source in [Virtual deadlines across a fork](/docs/run-and-observe/virtual-time#beat-1)",
    )
    const programs = Array.from(full.matchAll(/^```ts\n([\s\S]*?)\n```$/gmu), (match) => match[1])
    expect(new Set(programs).size).toBe(programs.length)
    expect(generateLlmsTxt(catalog).full).toBe(full)

    const always = catalog.getLesson("events-and-transitions/always")!
    const note = ({ seq }: LessonBeatSnapshot) => (seq === 1 ? "Still in Idle." : "Already in Ready.")
    const adaptive = generateLlmsTxt({
      ...catalog,
      lessons: [{ ...always, beats: always.beats.map((beat) => ({ ...beat, note })) }],
    }).full
    expect(adaptive).toContain("Still in Idle.")
    expect(adaptive).not.toContain("Already in Ready.")
  })

  it("covers the public packages, boundaries, current APIs and complete authored corpus", () => {
    const { summary, full } = generateLlmsTxt(rich())
    expect(generateLlmsTxt(rich())).toEqual({ summary, full })
    expect(summary.startsWith("# Motive 0.1.3")).toBe(true)
    for (const name of [
      "motive",
      "motive-storage",
      "motive-cluster",
      "motive-rpc",
      "motive-browser",
      "motive-ui",
      "motive-ui-effect",
      "motive-layout-elkjs",
      "motive-workbench",
      "motive-lint",
      "motive-alchemy",
    ]) {
      expect(summary).toContain("`@radiantops/" + name + "`")
    }
    expect(summary).not.toContain("@radiantops/motive-site")
    for (const term of [
      "Rules.of<typeof Root>()",
      "static rules",
      "View.make",
      "ViewRpc",
      "InspectRpc",
      "OpsRpc",
      "Statechart.make",
      "snapshot.at(State)",
      "Selection",
      "effect/ui",
      "accepts: [...]",
      "starters/ticket-alchemy",
      "starters/browser-workbench",
      path,
      "/llms-full.txt",
    ]) {
      expect(summary).toContain(term)
    }
    for (const term of [
      "The active branch",
      "Perspective",
      "Track an unresolved case",
      "Separate two kinds of evidence",
      "| Decision | Read |",
      "Projected selection",
      "Check the commit",
      "Prove the owner exists",
      "An unanswered request",
      "const surface = View.make(chart)",
      "Evidence after a pause",
      "| Paused | Awaiting confirmation |",
      "Inspect causal provenance",
      "Compare the immutable ledger",
      "Pause the request",
      "The selection is absent",
      "const query = Query.option(Assigned)",
      "/playground?example=read-owner",
      "```ts",
    ]) {
      expect(full).toContain(term)
    }
    expect(full).not.toMatch(
      /Transitions\.make|StatechartProxy|static transitions|Motive\.machine|@motive\/|@effect\/schema/u,
    )
    expect(full).not.toMatch(
      /<\/?(?:html|body|nav|button|img|script|section|div|span|article|pre|code)\b[^>]*>/iu,
    )
  })
})

describe("repeat site build", () => {
  let outDir: string
  let manifest: Awaited<ReturnType<typeof buildSite>>["manifest"]

  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), "motive-repeat-"))
    for (const path of ["docs/getting-started", "_lookdev/marble-machine"]) {
      await mkdir(join(outDir, path), { recursive: true })
      await writeFile(join(outDir, path, "index.html"), "Retired")
    }
    await writeFile(join(outDir, "_lookdev/notes.txt"), "Private")
    await mkdir(join(outDir, "assets"))
    await writeFile(join(outDir, "assets/marble-lookdev-obsolete.js"), "Retired")
    await writeFile(join(outDir, ".keep"), "preserved")
    vi.stubEnv("MOTIVE_SITE_LOOKDEV", undefined)
    vi.stubEnv("MOTIVE_SITE_ORIGIN", undefined)
    manifest = (await buildSite({ outDir })).manifest
  }, 60_000)

  afterAll(async () => {
    vi.unstubAllEnvs()
    await rm(outDir, { recursive: true, force: true })
  })

  it("publishes a crawl policy and a sitemap of every canonical page", async () => {
    const origin = "https://motive.radiantops.com"
    expect(await readFile(join(outDir, "robots.txt"), "utf8")).toBe(
      "User-agent: *\nAllow: /\n\nSitemap: " + origin + "/sitemap.xml\n",
    )
    const xml = await readFile(join(outDir, "sitemap.xml"), "utf8")
    const sitemap = new DOMParser().parseFromString(xml, "application/xml")
    expect(sitemap.querySelector("parsererror")).toBeNull()
    expect(sitemap.querySelector("urlset")?.getAttribute("xmlns")).toBe(
      "http://www.sitemaps.org/schemas/sitemap/0.9",
    )
    const catalog = createSiteCatalog()
    const expectedCanonical = [
      ...new Set(
        getStaticRoutes(catalog)
          .filter((path) => path !== "/404")
          .map((path) => {
            const parsed = SiteRoute.parse(path)
            if (Option.isSome(parsed) && parsed.value._tag === "DocsSection") {
              const sectionId = parsed.value.params.section
              const landing = catalog.getLesson(
                catalog.curriculum.find(({ id }) => id === sectionId)?.landing ?? "",
              )
              if (landing)
                return SiteRoute.DocsLesson.href({
                  params: { section: landing.sectionId, slug: landing.slug },
                })
            }
            return path
          }),
      ),
    ]
    const locs = Array.from(sitemap.querySelectorAll("urlset > url > loc"), (loc) => loc.textContent)
    expect(locs).toEqual(expectedCanonical.map((path) => origin + path))
    expect(locs).not.toContain(origin + "/docs/start")
    expect(locs).toContain(origin + "/docs/start/getting-started")
    expect(manifest.assets.map(({ file }) => file)).toEqual(
      expect.arrayContaining(["robots.txt", "sitemap.xml"]),
    )
    const gallery = await readFile(join(outDir, "walkthroughs/index.html"), "utf8")
    expect(gallery).toContain(`<link rel="canonical" href="${origin}/docs/recipes/build-a-machine">`)
    expect(gallery).toContain('data-lesson="recipes/build-a-machine"')
    const sectionHtml = await readFile(join(outDir, "docs/start/index.html"), "utf8")
    expect(sectionHtml).toContain(`<link rel="canonical" href="${origin}/docs/start/getting-started">`)
    expect(sectionHtml).toContain(`<meta property="og:url" content="${origin}/docs/start/getting-started">`)
  })

  it("links the Back exercise directly to the interactive Nested Routing step", async () => {
    const html = await readFile(join(outDir, "docs/recipes/overview/index.html"), "utf8")
    const page = new DOMParser().parseFromString(html, "text/html")
    const row = Array.from(page.querySelectorAll("#jobs tr")).find((tr) => tr.textContent.includes("Back"))
    expect(row?.querySelector("a")?.getAttribute("href")).toBe("/docs/recipes/nested-routing#beat-1")
    expect(row?.textContent).not.toContain("Playground")
  })

  it("omits the marble lookdev page, script and asset mapping by default", async () => {
    await expect(stat(join(outDir, "_lookdev"))).rejects.toMatchObject({ code: "ENOENT" })
    expect(Object.keys(manifest.files)).not.toContain("marble-lookdev.js")
    const html = await readFile(join(outDir, "index.html"), "utf8")
    const files = /<html[^>]* data-files="([^"]*)"/u.exec(html)?.[1]
    expect(files).toContain("site.js")
    expect(files).not.toContain("marble-lookdev")
    const assets = await readdir(join(outDir, "assets"), { recursive: true })
    expect(assets.some((file) => file.includes("marble-lookdev"))).toBe(false)
  })

  it("prunes obsolete routes without bundling the index builder", async () => {
    await expect(stat(join(outDir, "docs/getting-started"))).rejects.toMatchObject({ code: "ENOENT" })
    expect(await readFile(join(outDir, ".keep"), "utf8")).toBe("preserved")
    expect(await readFile(join(outDir, "docs/start/getting-started/index.html"), "utf8")).toContain(
      "Getting Started",
    )
    const scripts = manifest.assets.filter(
      ({ file }) => file.startsWith("assets/site-") || file.startsWith("assets/chunks/"),
    )
    expect(scripts.length).toBeGreaterThan(0)
    for (const { file } of scripts)
      expect(await readFile(join(outDir, file), "utf8")).not.toContain("Duplicate search record")
  })
})

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

function pendingResponse() {
  let resolve!: (result: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  async function deliver(record: SearchEntry) {
    const response = Response.json({ version: 1, records: [record] })
    const read = vi.spyOn(response, "json")
    resolve(response)
    await expect.poll(() => read.mock.calls.length).toBe(1)
    await read.mock.results[0]!.value
    await nextFrame()
  }
  return { promise, deliver }
}

async function mount(load: typeof fetch, overrides: Partial<SiteAppProps> = {}, router = false) {
  const request = vi.fn<typeof fetch>(load)
  vi.stubGlobal("fetch", request)
  const host = document.createElement("div")
  const scope = await Effect.runPromise(Scope.make())
  const previous = location.href
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
    localStorage.removeItem("motive-site:theme")
    document.documentElement.style.colorScheme = ""
    vi.unstubAllGlobals()
    if (router) history.replaceState(null, "", previous)
  })
  if (router) history.replaceState(null, "", "/docs")
  const { page, props } = await render("/docs", overrides)
  expect(request).not.toHaveBeenCalled()
  host.append(document.createRange().createContextualFragment(page.html))
  document.body.append(host)
  const hydrate = HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope))
  const root = await Effect.runPromise(
    router
      ? Effect.provideContext(
          hydrate,
          await Effect.runPromise(
            Layer.buildWithScope(BrowserRouter.layer({ routes: SiteRoute, restore: false }), scope),
          ),
        )
      : hydrate,
  )
  await Effect.runPromise(root.adopted)
  await expect.poll(() => root.model()?.mounted).toBe(true)
  expect(request).not.toHaveBeenCalled()
  const input = host.querySelector<HTMLInputElement>('[role="combobox"]')!
  const dialog = host.querySelector<HTMLDialogElement>("dialog.ms-palette")!
  const open = async () => {
    host.querySelector<HTMLButtonElement>(".ms-search-trigger")!.click()
    await expect.poll(() => dialog.open).toBe(true)
  }
  const options = () => [...dialog.querySelectorAll<HTMLElement>('[role="option"]')]
  const selected = () => dialog.querySelector<HTMLElement>('[aria-selected="true"]')
  const query = (value: string) => {
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const key = (key: string, isComposing = false) =>
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key,
        isComposing,
      }),
    )
  return { request, host, dialog, input, open, options, selected, query, key }
}

describe("command palette", () => {
  it("fetches on open, browses by group, handles IME and toggles the active theme", async () => {
    const { request, host, dialog, input, open, selected, options, query, key } = await mount(
      async () => new Response("<!doctype html>"),
      { initialPolarity: "light" },
    )
    expect(input.getAttribute("aria-expanded")).toBe("false")
    await open()
    await expect.poll(() => request.mock.calls.length).toBe(1)
    expect(request.mock.calls[0]?.[0]).toBe("/assets/search-index.json")
    expect(input.getAttribute("aria-expanded")).toBe("true")
    expect(input.getAttribute("aria-autocomplete")).toBe("list")
    expect(input.getAttribute("aria-controls")).toBe(dialog.querySelector('[role="listbox"]')?.id)
    expect(input.getAttribute("aria-activedescendant")).toBe(selected()?.id)
    expect(
      [...dialog.querySelectorAll('[role="group"]')].map((node) => node.getAttribute("aria-label")),
    ).toEqual(["Docs", "Playground", "Workbench", "Actions"])
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe(options().length + " results")
    key("ArrowDown")
    await expect.poll(() => selected()).toBe(options()[1])
    expect(input.getAttribute("aria-activedescendant")).toBe(selected()?.id)
    key("End")
    await expect.poll(() => selected()?.textContent).toContain("Switch to dark theme")
    key("Enter", true)
    await nextFrame()
    expect(dialog.open).toBe(true)
    expect(host.querySelector<HTMLElement>("[data-motive-site]")?.dataset.polarity).toBe("light")
    query("workbench ticket")
    await expect.poll(() => options().length).toBe(1)
    expect(selected()?.textContent).not.toContain("Switch to dark theme")
    for (const term of ["dark", "light", "appearance", "toggle theme"]) {
      query(term)
      await expect.poll(() => selected()?.textContent).toContain("Switch to dark theme")
    }
    key("Enter")
    await expect.poll(() => dialog.open).toBe(false)
    expect(host.querySelector<HTMLElement>("[data-motive-site]")?.dataset.polarity).toBe("dark")
    expect(localStorage.getItem("motive-site:theme")).toBe("dark")
    await open()
    query("zzzzmissing")
    await expect.poll(() => options().length).toBe(0)
    expect(input.hasAttribute("aria-activedescendant")).toBe(false)
    expect(dialog.querySelector('[role="status"]')?.textContent).toContain("No results")
    key("Escape")
    await expect.poll(() => dialog.open).toBe(false)
    await open()
    dialog.click()
    await expect.poll(() => dialog.open).toBe(false)
  })

  it("uses a validated asset from a custom base and reuses it on subsequent opens", async () => {
    const index: SearchIndex = {
      version: 1,
      records: [record("fetched", { title: "Fetched handbook" })],
    }
    const { request, dialog, options, open, key, query, selected } = await mount(
      async () => Response.json(index),
      { assetBase: "/versioned/assets/" },
    )
    await open()
    query("fetched")
    await expect
      .poll(() => options().some((item) => item.textContent?.includes("Fetched handbook")))
      .toBe(true)
    expect(request.mock.calls[0]?.[0]).toBe("/versioned/assets/search-index.json")
    key("Escape")
    await expect.poll(() => dialog.open).toBe(false)
    await open()
    query("fetched")
    await expect.poll(() => selected()?.textContent).toContain("Fetched handbook")
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("fences earlier opens and applies a pending full index to the current query", async () => {
    const first = pendingResponse()
    const second = pendingResponse()
    const responses = [first.promise, second.promise]
    const { request, dialog, input, open, key, query, selected, options } = await mount(() =>
      responses.shift()!,
    )
    await open()
    await expect.poll(() => request.mock.calls.length).toBe(1)
    key("Escape")
    await expect.poll(() => dialog.open).toBe(false)
    await open()
    await expect.poll(() => request.mock.calls.length).toBe(2)
    query("obsolete")
    await first.deliver(record("obsolete"))
    expect(options().some((option) => option.textContent?.includes("obsolete"))).toBe(false)
    query("quiescent")
    await expect.poll(() => options().length).toBe(0)
    await second.deliver(buildSearchIndex(rich()).records.find((item) => item.href === path + "#proof")!)
    await expect.poll(() => selected()?.dataset.href).toBe(path + "#proof")
    expect(selected()?.querySelector(".ms-palette-detail")?.textContent).toBe(
      "Reading an optional state · Docs",
    )
    expect(selected()?.querySelector("mark")?.textContent).toBe("quiescent")
    expect(selected()?.textContent).toContain("<img src=x onerror=bad()>")
    expect(dialog.querySelector("img")).toBeNull()
    expect(input.value).toBe("quiescent")
    expect(selected()?.dataset.href).toBe(path + "#proof")
    expect(options()).toHaveLength(1)
  })

  it("closes the mobile drawer when following a long lesson outline", async () => {
    const { host } = await mount(async () => Response.error(), { catalog: createSiteCatalog() }, true)
    host.querySelector<HTMLAnchorElement>('.ms-doc-nav a[href="/docs/deployment/overview"]')!.click()
    await expect.poll(() => host.querySelector("main h1")?.textContent).toBe("Infrastructure as Effects")
    const drawer = host.querySelector<HTMLDetailsElement>(".ms-lesson-drawer")!
    drawer.open = true
    drawer.querySelector<HTMLAnchorElement>('.ms-outline a[href="#beat-3"]')!.click()
    expect(drawer.open).toBe(false)
    await expect.poll(() => location.hash).toBe("#beat-3")
  })

  it("lets BrowserRouter perform one history write and scroll to the winning heading", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView")
    onTestFinished(() => scroll.mockRestore())
    const { host, open, query, selected, key } = await mount(
      async () => Response.json(buildSearchIndex(rich())),
      {},
      true,
    )
    const start = history.length
    await open()
    query("immutable ledger")
    await expect.poll(() => selected()?.dataset.href).toBe(path + "#proof")
    key("Enter")
    await expect.poll(() => location.pathname + location.hash).toBe(path + "#proof")
    await expect.poll(() => host.querySelector("main h1")?.textContent).toBe(lesson.title)
    const current = host.querySelector('.ms-doc-nav [aria-current="page"]')!
    expect(current.getAttribute("href")).toBe(path)
    // Only the winning heading may scroll the document. The sidebar scrolls its own rail.
    expect(scroll.mock.contexts).not.toContain(current)
    const target = host.querySelector("#proof")
    expect(target).not.toBeNull()
    await expect.poll(() => scroll.mock.contexts.includes(target!)).toBe(true)
    expect(history.length).toBe(start + 1)
    history.back()
    await expect.poll(() => host.querySelector("main h1")?.textContent).toBe("Motive Docs")
  })
})
