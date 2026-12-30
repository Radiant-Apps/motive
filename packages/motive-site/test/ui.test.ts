// @vitest-environment happy-dom
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { Effect, Exit, Layer, Option, Scope } from "effect"
import { BrowserRouter, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished, vi } from "vitest"
import { tokenizeBash, tokenizeSql, tokenizeTypeScript } from "../src/components/CodeFrame.js"
import { deployStyles } from "../src/components/DeployInstrument.js"
import { hostLayer } from "../src/components/HostBeat.js"
import { typeChecks, underlined } from "../src/data/typeChecks.js"
import {
  SiteRoute,
  type LessonDefinition,
  type SiteCatalog,
  type WorkbenchSlotProps,
} from "../src/contracts.js"
import { repositoryUrl } from "../src/components/Header.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { deployTargetIds, deployTargets, serverCode } from "../src/data/deployTargets.js"
import { generations, pulsarTiles } from "../src/machine/pulsar.js"
import { SiteApp, siteStyles, type SiteAppProps } from "../src/pages/SiteApp.js"
import { buildSearchIndex } from "../src/search/index.js"
import { siteThemeColor, siteTokens, verifySiteThemeContrast } from "../src/theme/index.js"

const catalog = createSiteCatalog()
const lessons = catalog.lessons.map((lesson): LessonDefinition => ({
  ...lesson,
  proseSections: [
    {
      id: "perspective",
      heading: "Choose a perspective",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A ticket can be unassigned. Start the selection at Assigned and its assignee becomes a string you can read directly.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "Ticket.ts",
          caption: "The perspective supplies the proof.",
          code: "const owner = chart.at(Assigned).select(\n  Query.gen(function* () {\n    return (yield* Assigned).assignee\n  }),\n)",
        },
        {
          _tag: "Callout",
          tone: "guarantee",
          title: "The outer Option",
          text: "Selection.option returns None while the ticket is paused.",
        },
      ],
    },
    {
      id: "reads",
      heading: "Compare the reads",
      blocks: [
        {
          _tag: "Table",
          headers: ["State", "Owner"],
          rows: [
            ["Unassigned", "None"],
            ["Assigned", 'Some("Sam")'],
          ],
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            { lead: "Assign.", detail: "Read the new name." },
            { lead: "Pause.", detail: "Read the selection again." },
          ],
        },
        { _tag: "Callout", tone: "note", title: "A bookmark", text: "History retains the name." },
      ],
    },
    {
      id: "commands",
      heading: "Try the example",
      blocks: [
        { _tag: "Code", language: "bash", code: "pnpm run build" },
        { _tag: "Code", language: "sql", code: "SELECT 1 AS sample" },
        { _tag: "Code", language: "bash", code: "pnpm run build" },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Untrusted input",
          text: "Render markup such as <script>alert(1)</script> as text.",
        },
        { _tag: "List", items: [{ lead: "Resume.", detail: "Read the restored name." }] },
      ],
    },
  ],
}))

const fixture: SiteCatalog = {
  ...catalog,
  lessons,
  getLesson: (id) => lessons.find((lesson) => lesson.id === id),
}

const route = (url: string) => Option.getOrThrow(SiteRoute.parse(url))
const render = (props: SiteAppProps) => Effect.runPromise(HtmlServer.renderToHtml(SiteApp, props))

const pages = [
  ["/", "Your TypeScript is the spec.", "Motive · Durable TypeScript state machines for Effect"],
  ["/workbench?scenario=send", "Workbench", "Workbench · Motive"],
  ["/docs/start/getting-started", "Getting Started", "Getting Started · Motive Docs"],
  ["/docs/data-and-queries/query-option", "Typestate Queries", "Typestate Queries · Motive Docs"],
  ["/missing-page", "Page not found", "Not Found · Motive"],
] as const

it.each(pages)("renders %s in full before adoption", async (url, heading, title) => {
  const page = await render({ catalog: fixture, initialRoute: route(url), initialPolarity: "dark" })
  expect(page.failures).toEqual([])
  const head = document.createElement("head")
  head.innerHTML = page.head
  expect(head.querySelector("title")?.textContent).toBe(title)
  expect(page.head).toContain('name="description"')
  expect(page.head).toContain(siteThemeColor("dark"))
  expect(page.htmlAttributes).toContain('lang="en"')
  expect(page.htmlAttributes).toContain('data-polarity="dark"')
  expect(page.html).toContain('data-polarity="dark"')
  expect(page.html).not.toContain("<script>")
  const dom = document.createElement("div")
  dom.innerHTML = page.html
  expect(dom.querySelector("h1")?.textContent).toBe(heading)
  expect(dom.querySelector("main")?.textContent?.length).toBeGreaterThan(heading.length)
  // The homepage has no chart, but its machine quotes real declarations.
  expect(page.html.includes("&lt;")).toBe(url === "/" || url.startsWith("/docs/"))
  expect(page.html.includes("&lt;script&gt;")).toBe(url.startsWith("/docs/"))
  expect(Boolean(dom.querySelector(".ms-workbench-frame")?.textContent?.includes("Lost Reply"))).toBe(
    url.startsWith("/workbench"),
  )
  expect(Boolean(dom.querySelector("main code")?.textContent === "/missing-page")).toBe(
    url === "/missing-page",
  )
  const repository = dom.querySelector(".ms-header .ms-github")
  expect(repository?.getAttribute("aria-label")).toBe("Motive on GitHub")
  const links = dom.querySelectorAll('a[href="' + repositoryUrl + '"]')
  // The Workbench fills its page, so it has no footer to repeat the link in.
  expect(links).toHaveLength(url.startsWith("/workbench") ? 1 : 2)
  for (const link of links) {
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
  }
  expect(page.html).not.toContain("/walkthroughs")
})

it("draws a pulsar while the homepage's machine loads", async () => {
  const page = await render({ catalog: fixture, initialRoute: route("/") })
  const dom = document.createElement("div")
  dom.innerHTML = page.html
  const loader = dom.querySelector('.ms-window[data-window="0"] > .ms-loader')
  expect(loader?.getAttribute("aria-hidden")).toBe("true")
  expect(loader?.querySelector(".ms-loader-plate")?.textContent).toBe("Loading machine")
  const tiles = [...dom.querySelectorAll(".ms-loader i[data-lives]")]
  expect(tiles).toHaveLength(pulsarTiles().length)
  expect(new Set(tiles.map((tile) => tile.getAttribute("style"))).size).toBe(tiles.length)
  expect(page.html + page.head).not.toContain("poster")
})

it("plays a pulsar that returns to its first generation as the loader stops", () => {
  const tiles = pulsarTiles()
  const key = (x: number, z: number) => x + "," + z
  const lived = new Map<string, number>()
  const start = new Set(tiles.filter((tile) => tile.rest).map(({ x, z }) => key(x, z)))
  let live = start
  // Conway's rules on an open board, independent of the module's own.
  for (let generation = 0; generation < 3; generation++) {
    for (const cell of live) lived.set(cell, (lived.get(cell) ?? 0) + 1)
    const near = new Map<string, number>()
    for (const cell of live) {
      const [x = 0, z = 0] = cell.split(",").map(Number)
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          if (i || j) near.set(key(x + i, z + j), (near.get(key(x + i, z + j)) ?? 0) + 1)
    }
    const born = [...near].filter(([cell, count]) => count === 3 || (count === 2 && live.has(cell)))
    live = new Set(born.map(([cell]) => cell))
  }
  expect(live).toEqual(start)
  expect(Object.fromEntries(lived)).toEqual(
    Object.fromEntries(tiles.map(({ x, z, lives }) => [key(x, z), lives])),
  )
  expect(generations % 3).toBe(0)
})

it("keeps the entire browser source tree free of Node built-ins", () => {
  const dir = join(import.meta.dirname, "../src")
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  expect(files.map((file) => file.name)).toContain("SiteApp.ts")
  for (const file of files) {
    const path = join(file.parentPath, file.name)
    expect(readFileSync(path, "utf8")).not.toMatch(/["']node:|`node:(?!\*`)/u)
  }
  expect(siteStyles).not.toMatch(/transition\s*:\s*all\b/u)
  expect(deployStyles).not.toMatch(/transition\s*:\s*all\b/u)
})

it.each(["light", "dark"] as const)(
  "meets text and graphics contrast in %s and detects broken pigments",
  (polarity) => {
    const result = verifySiteThemeContrast(polarity)
    expect(result.failures).toEqual([])
    expect(result.workbench.passed).toBe(true)
    expect(result.passed).toBe(true)
    for (const vision of ["standard", "protanopia", "deuteranopia", "tritanopia"]) {
      const checks = result.checks.filter((item) => item.vision === vision)
      expect(new Set(checks.map((item) => item.minimum))).toEqual(new Set([3, 4.5]))
      expect(checks.every((item) => item.ratio >= item.minimum)).toBe(true)
    }
    const bad = verifySiteThemeContrast(polarity, {
      ink: siteTokens[polarity].canvas,
      "code-bg": siteTokens[polarity]["syn-keyword"],
      border: siteTokens[polarity].surface,
    })
    expect(bad.passed).toBe(false)
    for (const pigment of ["ink", "syn-keyword", "border"])
      expect(bad.failures.some((check) => check.foreground === pigment && check.ratio === 1)).toBe(true)
  },
)

it.each([
  [
    "TypeScript",
    tokenizeTypeScript,
    'const a: string = "<script>" // safe\nconst b = `n = ${a + 42}`',
    ["keyword", "type", "string", "comment", "number"],
  ],
  [
    "Bash",
    tokenizeBash,
    'pnpm run build && echo "$HOME" # <script>\ncat $file',
    ["fn", "keyword", "operator", "string", "comment", "type"],
  ],
  [
    "SQL",
    tokenizeSql,
    "SELECT 1, 'a''b', '<img>' -- note\nFROM checks WHERE ok = TRUE",
    ["keyword", "number", "operator", "string", "comment"],
  ],
] as const)("tokenizes %s losslessly", (_, tokenize, text, kinds) => {
  const lines = tokenize(text)
  expect(lines.map((tokens) => tokens.map((token) => token.text).join("")).join("\n")).toBe(text)
  expect(lines.flat().map((token) => token.kind)).toEqual(expect.arrayContaining([...kinds]))
})

it("escapes HTML as literal source in every tokenizer", async () => {
  const catalog = fixture
  const lesson = catalog.getLesson("start/getting-started")!
  const snippet = '"<img src=x onerror=alert(1)>"'
  const examples: readonly LessonDefinition[] = [
    {
      ...lesson,
      proseSections: [
        {
          id: "escape",
          heading: "Literal",
          blocks: (["ts", "sql", "bash"] as const).map((language) => ({
            _tag: "Code",
            language,
            code: snippet,
          })),
        },
      ],
    },
  ]
  const page = await render({
    catalog: { ...catalog, lessons: examples, getLesson: () => examples[0]! },
    initialRoute: route("/docs/start/getting-started"),
  })
  expect(page.failures).toEqual([])
  const dom = document.createElement("div")
  dom.innerHTML = page.html
  expect(dom.querySelector("img")).toBeNull()
  expect(Array.from(dom.querySelectorAll("#escape .ms-source"), (line) => line.textContent)).toEqual([
    snippet,
    snippet,
    snippet,
  ])
})

async function mount(path: string, props: Partial<SiteAppProps> = {}, router = false) {
  const input = { catalog: fixture, initialRoute: route(path), ...props }
  const page = await render(input)
  expect(page.failures).toEqual([])
  // These mounts have no HTTP origin. Serve the same asset as the static build.
  const searchAsset = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (url !== "/assets/search-index.json") throw new Error("Unexpected asset request")
    return Response.json(buildSearchIndex(input.catalog))
  })
  onTestFinished(() => searchAsset.mockRestore())
  const host = document.createElement("div")
  host.innerHTML = page.html
  document.body.append(host)
  const header = host.querySelector(".ms-header")
  const scope = await Effect.runPromise(Scope.make())
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void))
  onTestFinished(async () => {
    await close()
    host.remove()
    localStorage.removeItem("motive-site:theme")
    document.documentElement.style.colorScheme = ""
    if (router) history.replaceState(null, "", "/")
  })
  const hydrate = HtmlHydrate.hydrateEffect(SiteApp, input, host, page.state).pipe(Scope.provide(scope))
  const root = await Effect.runPromise(
    router
      ? Effect.provideContext(
          hydrate,
          await Effect.runPromise(
            Layer.buildWithScope(
              BrowserRouter.layer({ routes: SiteRoute, focus: false, scroll: false }),
              scope,
            ),
          ),
        )
      : hydrate,
  )
  await Effect.runPromise(root.adopted)
  expect(host.querySelector(".ms-header")).toBe(header)
  const get = (selector: string) => {
    const node = host.querySelector<HTMLElement>(selector)
    if (!node) throw Error("Missing " + selector)
    return node
  }
  const click = (selector: string) => get(selector).click()
  const text = (selector: string) => get(selector).textContent
  const key = (key: string, options: KeyboardEventInit = {}, el: EventTarget = document) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }))
  const search = async (value: string, meta = false, count = 1) => {
    key("k", { ctrlKey: !meta, metaKey: meta })
    await expect.poll(() => get(".ms-palette").hasAttribute("open")).toBe(true)
    const input = get(".ms-palette input")
    if (!(input instanceof HTMLInputElement)) throw Error("Missing palette input")
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await expect.poll(() => host.querySelectorAll('[role="option"]').length).toBe(count)
    return input
  }
  await expect.poll(() => root.model()?.mounted).toBe(true)
  return { host, root, get, click, text, key, search, close }
}

it.each([
  ["/docs/start/getting-started", []],
  ["/docs/data-and-queries/query-option", ["ticket"]],
  ["/docs/resource-boundaries/scoped-acquisition-and-release", ["send"]],
  ["/docs/run-and-observe/persistence-and-recovery", ["send"]],
  ["/docs/versioning-and-migrations/migrations", []],
  ["/docs/deployment/overview", ["desk"]],
  ["/404", [""]],
] as const)("pre-renders precise Workbench destinations on %s", async (path, destinations) => {
  const page = await render({ initialRoute: route(path), catalog: createSiteCatalog() })
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  host.innerHTML = page.html
  const links = [...host.querySelectorAll('main a[href^="/workbench"]')]
  expect(links.map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-label")])).toEqual(
    destinations.map((id) => [
      id === "desk" ? "Open Desk in Workbench →" : "Open Workbench →",
      id ? "/workbench?scenario=" + id : "/workbench",
      id ? "Open " + id.charAt(0).toUpperCase() + id.slice(1) + " in Workbench" : null,
    ]),
  )
})

it("switches compiled plans without changing server.ts in the deployment guide", async () => {
  const { host, click, get, key, text } = await mount("/docs/deployment/overview", {
    catalog: createSiteCatalog(),
  })
  const tab = (id: string) => '[data-iae-tab="' + id + '"]'
  const selected = () => get('.ms-iae [aria-selected="true"]').dataset.iaeTab
  const code = (pane: string) =>
    [...host.querySelectorAll(pane + " .ms-source")].map((line) => line.textContent).join("\n")
  const invariant = get("[data-iae-invariant]")
  expect(selected()).toBe("docker")
  expect(code("[data-iae-target]")).toBe(deployTargets.docker.code)
  expect(text(".ms-iae-resources code.ms-iae-badge")).toBe("RemovalPolicy.protect()")
  expect(text(".ms-iae-resources")).not.toContain("/var/lib/postgresql")
  expect(text(".ms-iae-guarantees")).toContain("PG 18.4 · /var/lib/postgresql")
  expect(text(".ms-iae-resources")).toContain("Redacted")
  expect(text(".ms-code-head .ms-iae-fixed")).toBe("0 lines changed in server.ts")
  expect(host.querySelectorAll('.ms-iae [role="tab"]')).toHaveLength(7)
  expect(host.querySelectorAll(".ms-iae .ms-copy")).toHaveLength(2)
  const highlights = new Map<string, string>()
  for (const id of deployTargetIds) {
    click(tab(id))
    await expect.poll(selected).toBe(id)
    expect(get("[data-iae-invariant]")).toBe(invariant)
    expect(code("[data-iae-invariant]")).toBe(serverCode)
    expect(get("[data-iae-target]").dataset.iaeTarget).toBe(id)
    expect(code("[data-iae-target]")).toBe(deployTargets[id].code)
    expect(code("[data-iae-target]")).not.toContain("Effect.orDie")
    const highlighted = code("[data-iae-target] [data-highlight]")
    expect(highlighted).toContain("@radiantops/motive-alchemy/" + id)
    expect(highlighted).toContain("providers: Motive.providers(")
    expect(highlighted).toContain("const host = ")
    expect(highlighted).not.toMatch(
      /\bstate\b|DeskLive|Alchemy\.Stack|@radiantops\/motive-alchemy\/platform/u,
    )
    expect(code("[data-iae-target]")).toContain("DeskLive.pipe(Layer.provide(host))")
    expect(code("[data-iae-target]")).toContain("yield* Desk.resource")
    expect(host.querySelectorAll(".ms-iae-resources li").length).toBeLessThanOrEqual(6)
    expect(host.querySelectorAll(".ms-iae-guarantees dt")).toHaveLength(7)
    const live = id === "docker" || id === "local"
    expect(text(live ? '[data-proof="live"]' : '[data-proof="preview"]')).toBe(
      live ? "Verified live" : "Preview",
    )
    expect(text(".ms-iae-head code")).toBe(deployTargets[id].subpaths.join(" · "))
    expect(text(".ms-iae-head")).not.toContain(deployTargets[id].label)
    expect(text(".ms-iae-guarantees")).toContain(deployTargets[id].secretBoundary)
    highlights.set(id, highlighted)
    expect(get('.ms-iae [role="tabpanel"]').getAttribute("aria-labelledby")).toBe(get(tab(id)).id)
    expect(host.querySelectorAll('.ms-iae [role="tab"][tabindex="0"]')).toHaveLength(1)
    expect(get(tab(id)).tabIndex).toBe(0)
    expect(text(".ms-iae-resources")).toContain(deployTargets[id].resources[0]![0])
    expect(text(".ms-iae-guarantees")).toContain(deployTargets[id].guarantees.Storage)
  }
  expect(text(".ms-iae")).not.toContain("Stays in Your Infrastructure")
  expect(text("#target-operations-matrix")).toContain("Your infra owns")
  expect(highlights.get("local")).toContain("Motive.providers(Command.providers())")
  expect(highlights.get("local")).toContain("Database.sqlite(")
  expect(highlights.get("docker")).toContain("Docker.postgres(")
  expect(highlights.get("aws")).toContain("Aws.rds(")
  expect(highlights.get("fly")).toContain("Fly.postgres(")
  expect(highlights.get("neon")).toContain("Fly.service(")
  expect(highlights.get("sandbox")).toContain("Sandbox.ephemeralSqlite()")
  expect(highlights.get("neon")).toContain('branchName: "production"')
  expect(highlights.get("cloudflare")).toContain("Edge.gateway(")
  expect(highlights.get("cloudflare")).toContain("Aws.fargate(")
  expect(highlights.get("cloudflare")).toContain("Aws.rds(")
  expect(highlights.get("cloudflare")).toContain("MOTIVE_GATEWAY_SECRET")
  for (const [stroke, id] of [
    ["ArrowRight", "local"],
    ["ArrowLeft", "cloudflare"],
    ["Home", "local"],
    ["End", "cloudflare"],
    ["ArrowLeft", "sandbox"],
  ] as const) {
    key(stroke, {}, get(tab(selected()!)))
    await expect.poll(selected).toBe(id)
    expect(document.activeElement).toBe(get(tab(id)))
  }
  click(".ms-theme-toggle")
  await expect.poll(() => get("[data-motive-site]").dataset.polarity).toBe("dark")
  expect(selected()).toBe("sandbox")
})

it("shows each browser session boundary", async () => {
  const { host, click, text } = await mount("/docs/deployment/overview", { catalog: createSiteCatalog() })
  const tracer = '[data-explorable="gateway-boundary"]'
  expect(text(tracer)).not.toContain("Offline simulation")
  expect(host.querySelectorAll(tracer + " button")).toHaveLength(5)
  expect(text(tracer)).not.toContain("Local loopback")
  expect(text(tracer + ' [data-hop="3"]')).toContain("Edge.gateway")
  expect(text(tracer + ' [data-hop="3"]')).toContain("Verify x-motive-gateway-token")
  expect(text(tracer + ' [data-hop="4"]')).toContain("Motive.expose")
  expect(text(tracer + ' [data-hop="4"]')).not.toContain("gateway")
  const trace = () => text(tracer + " .dp-output")
  for (const [index, expected] of [
    "101 Switching Protocols",
    "403 Forbidden",
    "x-motive-gateway-token: [forged]",
    "401 Unauthorized",
    "RequestTooLarge",
  ].entries()) {
    click(tracer + " button:nth-child(" + (index + 1) + ")")
    await expect.poll(trace).toContain(expected)
    expect(text(tracer + ' [data-hop="1"] code')).toBe("Browser.connect")
    expect(text(tracer + ' [data-hop="1"] > div:first-of-type')).toBe(
      index === 4 ? "5 MiB RPC send on open socket" : "Host: app.example.com",
    )
    const headers = index === 2 ? ["Authorization: [forged]", "x-motive-gateway-token: [forged]"] : []
    for (const selector of ['[data-hop="1"] .dp-forged span', '[data-hop="2"] s']) {
      expect([...host.querySelectorAll(tracer + " " + selector)].map((el) => el.textContent)).toEqual(
        headers,
      )
    }
    expect(host.querySelector(tracer + ' [data-hop="3"]')?.textContent).not.toContain("[forged]")
    const reached = [4, 2, 4, 2, 1][index]!
    expect(text(tracer + ' [data-hop="4"]').includes("Authorization: Bearer [verified member]")).toBe(
      reached === 4,
    )
    expect(host.querySelectorAll(tracer + ' [data-reached="true"]')).toHaveLength(reached)
    expect(
      [...host.querySelectorAll(tracer + " [data-stop]")].map((el) => el.getAttribute("data-hop")),
    ).toEqual(reached === 4 ? [] : [String(reached + 1)])
  }
})

it("shows each type error on the homepage, then the lines that repair it", async () => {
  const { host, click, get, key, text } = await mount("/")
  const tab = (id: string) => '.ms-types [data-tab="' + id + '"]'
  const lines = () => text(".ms-types pre").trimEnd().split("\n")
  const marked = (kind: string) =>
    [...host.querySelectorAll('.ms-types [data-line="' + kind + '"]')].map((row) => row.textContent)
  const drawing = () => get(".ms-types svg").dataset
  const fields = () =>
    [...host.querySelectorAll(".ms-types .iso-part[data-in]")].map((part) => part.textContent)
  expect(fields()).toContain("room")
  for (const [id, underline, fresh] of [
    ["read", "room", 1],
    ["enter", "Connected", 4],
    ["finish", "Call", 1],
  ] as const) {
    if (id !== "read") click(tab(id))
    await expect.poll(() => drawing().check).toBe(id)
    const { broken, fixed, code, law } = typeChecks[id]
    expect(drawing().fixed).toBe("false")
    expect(lines()).toEqual(underlined(broken).code.split("\n"))
    expect([...host.querySelectorAll(".ms-types u")].map((node) => node.textContent)).toEqual([underline])
    expect(marked("wrong")).toHaveLength(1)
    expect(marked("fresh")).toEqual([])
    expect(text(".ms-types-count")).toBe("1 error" + code)
    expect(text(".ms-types-law")).toBe(law)

    click(".ms-types .ms-chip")
    await expect.poll(() => drawing().fixed).toBe("true")
    expect(lines()).toEqual(fixed.split("\n"))
    expect(host.querySelectorAll(".ms-types :is(u, .ms-types-law)")).toHaveLength(0)
    expect(marked("fresh")).toHaveLength(fresh)
    expect(text(".ms-types [role=status]")).toMatch(/^0 errors/u)
    expect(text(".ms-types .ms-chip")).toBe("Break it again")
    const panel = get('.ms-types [role="tabpanel"]')
    expect(panel.getAttribute("aria-labelledby")).toBe(get(tab(id)).id)
    expect(get(tab(id)).getAttribute("aria-controls")).toBe(panel.id)
    expect(host.querySelectorAll('.ms-types [role="tab"][tabindex="0"]')).toHaveLength(1)
  }
  // Every mistake is there to be made again, however the last one was left.
  key("ArrowRight", {}, get(tab("finish")))
  await expect.poll(() => drawing().check).toBe("read")
  expect(drawing().fixed).toBe("false")
  expect(document.activeElement).toBe(get(tab("read")))
  expect(get(".ms-types .ms-beat-foot a").getAttribute("href")).toBe("/docs/data-and-queries/query-option")
})

it("answers the homepage's Check button before the checker takes the page's time", async () => {
  const { get, click, text } = await mount("/")
  const phase = () => get(".ms-check").dataset.phase
  // A computer with slow graphics takes much longer than usual to draw the next frame.
  const frames: FrameRequestCallback[] = []
  const slow = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((draw) => frames.push(draw))
  onTestFinished(() => slow.mockRestore())
  click(".ms-check .ms-chip")
  await expect.poll(() => text(".ms-check .ms-chip")).toBe("Checking")
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(phase()).toBe("Checking")
  for (const draw of frames.splice(0)) draw(performance.now())
  await expect.poll(phase).toBe("Stuck")
})

it("finds the homepage's stranded order, then proves the refund frees it", async () => {
  const { host, click, get, text } = await mount("/")
  const button = ".ms-check .ms-chip"
  const phase = () => get(".ms-check").dataset.phase
  const status = () => text(".ms-check-count strong")
  const lit = () => [...host.querySelectorAll<SVGElement>(".ms-check [data-found]")]
  const stuck = () => lit().filter(({ dataset }) => dataset.stuck !== undefined)
  expect([phase(), status(), text(button), lit().length]).toEqual([
    "Ready",
    "Not checked yet",
    "Check every order",
    0,
  ])
  click(button)
  await expect.poll(phase).toBe("Stuck")
  expect([status(), text(".ms-check-count span"), text(button)]).toEqual([
    "Violated",
    "7 states · 10 transitions",
    "Add the refund",
  ])
  expect([...host.querySelectorAll(".ms-check-report li")].map((step) => step.textContent)).toEqual([
    "resolve Charge",
    'reject Reserve "SoldOut"',
  ])
  expect(text(".ms-check-report")).toContain("Nothing can happen next.")
  expect(lit()).toHaveLength(17)
  expect(stuck().map(({ dataset }) => dataset.found)).toEqual(["Paid+SoldOut"])
  expect(get(".ms-check .iso-part").dataset.in).toBe("false")

  click(button)
  await expect.poll(phase).toBe("Checking")
  expect(get(button).getAttribute("aria-disabled")).toBe("true")
  // A second press while it runs changes nothing.
  click(button)
  await expect.poll(phase).toBe("Passed")
  expect([status(), text(".ms-check-count span"), text(button)]).toEqual([
    "Passed (exhaustive)",
    "7 states · 11 transitions",
    "Take it out again",
  ])
  expect([lit().length, stuck().length, get(".ms-check .iso-part").dataset.in]).toEqual([18, 0, "true"])

  click(button)
  await expect.poll(phase).toBe("Ready")
  expect([lit().length, get(".ms-check .iso-part").dataset.in]).toEqual([0, "false"])
  expect(
    [...host.querySelectorAll(".ms-check .ms-beat-foot a")].map((link) => link.getAttribute("href")),
  ).toEqual(["/docs/run-and-observe/model-checking", "/playground?example=stuck-order"])
})

it("opens a token beside the homepage's checkpoint, never in it", async () => {
  const { click, get, text } = await mount("/")
  const button = ".ms-boundary .ms-chip"
  const phase = () => get(".ms-boundary").dataset.phase
  const saved = () => text(".ms-boundary-ledger p:first-child code")
  const held = () => text(".ms-boundary-ledger p:nth-child(2) code")
  const token = () => get(".ms-boundary .iso-part").dataset.in
  expect([phase(), saved(), held(), token()]).toEqual([
    "Waiting",
    '{ key: "stripe-prod" }',
    "nothing yet",
    "false",
  ])
  click(button)
  await expect.poll(phase).toBe("Running")
  expect([saved(), held(), token()]).toEqual(['{ key: "stripe-prod" }', "token open", "true"])
  expect(get(button).getAttribute("aria-disabled")).toBe("true")
  // A second press while it runs changes nothing.
  click(button)
  await expect.poll(phase, { timeout: 5000 }).toBe("Released")
  expect([saved(), held(), token()]).toEqual(['{ key: "stripe-prod" }', "token closed", "false"])
  expect(text('.ms-boundary [role="status"]')).toBe("The Activity ended and the provider closed the token.")
  expect(text(button)).toBe("Run it again")
  expect(get(".ms-boundary .ms-beat-foot a").getAttribute("href")).toBe(
    "/docs/resource-boundaries/overview",
  )
})

it("swaps the homepage's host Layer under an app that is never redrawn", async () => {
  const { host, click, get, key, text } = await mount("/")
  const ids = ["local", "docker", "fly", "aws"] as const
  const tab = (id: string) => '.ms-host [data-tab="' + id + '"]'
  const selected = () => get('.ms-host [aria-selected="true"]').dataset.tab
  const lines = () => text(".ms-host .ms-excerpt pre").trim().split("\n")
  const app = get(".ms-host-app")
  expect(selected()).toBe("local")
  expect(get(".ms-host-swap").dataset.moved).toBeUndefined()
  expect([...host.querySelectorAll('.ms-host [role="tab"]')].map((node) => node.textContent)).toEqual([
    "Local SQLite",
    "Docker + Postgres",
    "Fly.io",
    "AWS ECS + RDS",
  ])
  for (const id of [...ids].reverse()) {
    click(tab(id))
    await expect.poll(selected).toBe(id)
    // The excerpt is cut from the deploy file the guide compiles, so it cannot drift from it.
    const layer = hostLayer(id)
    expect(lines()).toEqual([...layer.host.split("\n"), layer.live])
    expect(deployTargets[id].code).toContain(layer.host)
    expect(layer.host).toMatch(/^const host = /u)
    expect(layer.live).toBe("const live = DeskLive.pipe(Layer.provide(host))")
    expect(lines().length).toBeGreaterThanOrEqual(4)
    expect(lines().length).toBeLessThanOrEqual(7)
    expect(get(".ms-host-swap").dataset.hostTarget).toBe(id)
    expect(get(".ms-host-swap").dataset.moved).toBe("")
    expect(get(".ms-host-app")).toBe(app)
    expect([...host.querySelectorAll(".ms-host .ms-outcomes dt")].map((term) => term.textContent)).toEqual([
      "Compute",
      "Storage",
      id === "local" ? "If it stops" : "If one stops",
    ])
    const panel = get('.ms-host [role="tabpanel"]')
    expect(panel.getAttribute("aria-labelledby")).toBe(get(tab(id)).id)
    expect(get(tab(id)).getAttribute("aria-controls")).toBe(panel.id)
    expect(host.querySelectorAll('.ms-host [role="tab"][tabindex="0"]')).toHaveLength(1)
    expect(get(tab(id)).tabIndex).toBe(0)
  }
  for (const [stroke, id] of [
    ["ArrowLeft", "aws"],
    ["ArrowRight", "local"],
    ["End", "aws"],
    ["ArrowLeft", "fly"],
    ["Home", "local"],
  ] as const) {
    key(stroke, {}, get(tab(selected()!)))
    await expect.poll(selected).toBe(id)
    expect(document.activeElement).toBe(get(tab(id)))
  }
  expect(get(".ms-host .ms-beat-foot a").getAttribute("href")).toBe(
    "/docs/deployment/overview#infrastructure-as-effects",
  )
})

it("stops every process on the homepage and shows what each engine kept", async () => {
  const { host, click, get, text } = await mount("/")
  const button = ".ms-engine-switch button"
  const phase = () => get(".ms-engines").dataset.phase
  const states = () => [...host.querySelectorAll(".ms-engine-state strong")].map((node) => node.textContent)
  expect(states()).toEqual(["Assigned", "Assigned", "Assigned"])
  expect(text(button)).toBe("Stop every process")
  click(button)
  await expect.poll(phase).toBe("Stopped")
  expect(states()).toEqual(["Stopped", "Stopped", "Stopped"])
  expect(get(button).getAttribute("aria-disabled")).toBe("true")
  // A second press while it restarts changes nothing.
  click(button)
  await expect.poll(phase, { timeout: 5000 }).toBe("Restarted")
  expect(states()).toEqual(["Unassigned", "Assigned", "Assigned"])
  expect(host.querySelectorAll("[data-lost]")).toHaveLength(1)
  expect(get(button).getAttribute("aria-disabled")).toBeNull()
  expect(text('.ms-engines [role="status"]')).toBe(
    "In memory: Unassigned, starts over. Browser worker: Assigned, picks up from IndexedDB. Durable cluster: Assigned, runner 2 takes over.",
  )
  expect(text(button)).toBe("Run it again")
  click(button)
  await expect.poll(phase).toBe("Running")
  expect(states()).toEqual(["Assigned", "Assigned", "Assigned"])
  expect(text('.ms-engines [role="status"]')).toBe("")
})

it("invites the homepage's visitors into the Workbench twice, once at a live ticket", async () => {
  const { host } = await mount("/")
  const links = [...host.querySelectorAll('main a[href^="/workbench"]')]
  expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
    ["Try the Workbench →", "/workbench?scenario=ticket"],
    ["Live WorkbenchInspect a running machine, step by step.→", "/workbench"],
  ])
})

it("navigates published lessons with matching desktop and mobile outlines and live examples", async () => {
  const { click, host, text, get } = await mount("/docs/start/getting-started")
  for (const lesson of lessons) {
    const href = "/docs/" + lesson.sectionId + "/" + lesson.slug
    click('.ms-doc-nav [href="' + href + '"]')
    await expect.poll(() => text("h1")).toBe(lesson.title)
    for (const nav of [".ms-doc-nav", ".ms-doc-index"]) {
      expect(get(nav + " [aria-current]").getAttribute("href")).toBe(href)
      expect(get(nav + ' .ms-outline a[href="#reads"]').textContent).toBe("Compare the reads")
    }
    expect(host.querySelector(".ms-lesson-intro .ms-eyebrow")).toBeNull()
    expect(text("#perspective p")).toContain("unassigned")
    expect(text(".ms-prose figure figcaption")).toContain("perspective")
    expect(host.querySelectorAll(".ms-prose .ms-copy")).toHaveLength(4)
    expect(host.querySelectorAll(".ms-callout[data-tone]")).toHaveLength(3)
    expect(host.querySelectorAll("thead th[scope=col]")).toHaveLength(2)
    expect(host.querySelectorAll("tbody tr")).toHaveLength(2)
    expect(text(".ms-prose ol strong")).toBe("Assign.")
    expect(text(".ms-prose ul strong")).toBe("Resume.")
    expect(Boolean(host.querySelector(".ms-lesson"))).toBe(lesson.beats.length > 0)
    const first = lesson.bench
      ? lesson.beats.find((item) => item.id === lesson.bench?.initial)
      : lesson.beats[0]
    expect(Boolean(host.querySelector(".ms-lesson-stage"))).toBe(Boolean(first))
    expect(Boolean(host.querySelector(".ms-lesson-playground"))).toBe(Boolean(first))
    expect(host.querySelector<HTMLElement>(".ms-lesson")?.dataset.beat).toBe(first?.id)
    expect(host.querySelector(".ms-lesson-playground")?.getAttribute("href")).toBe(
      first && "/playground?example=" + first.playgroundExampleId,
    )
    const topology = lesson.bench
      ? ".ms-lesson-stage [data-explorable]"
      : ".ms-lesson-topology [data-motive-chart]"
    expect(Boolean(host.querySelector(topology))).toBe(Boolean(first))
    expect(Boolean(host.querySelector(".ms-doc-actions .ms-fork"))).toBe(Boolean(lesson.companionScenario))
  }
  click('.ms-pagination [rel="prev"]')
  await expect.poll(() => text("h1")).toBe("Infrastructure as Effects")
  expect(get('.ms-pagination [rel="next"]').getAttribute("href")).toBe("/docs/lint/overview")
})

it("hydrates all three live comparisons and discards their traces on reset", async () => {
  const { click, text, host } = await mount("/docs/understand/honest-comparison", { catalog })
  expect(host.querySelectorAll("[data-explorable]")).toHaveLength(3)
  const drive = async (panel: string, command: string, answer: string) => {
    const selector = '[data-explorable="' + panel + '"]'
    click(selector + ' [data-command="' + command + '"]')
    await expect.poll(() => text(selector + '[aria-busy="false"]')).toContain(answer)
  }
  await drive("growth", "Assign", '"Ada"')
  await drive("growth", "CodePlain Effect", "Hide live code")
  expect(host.querySelector(".hc-pane .ms-code-frame")).toBeNull()
  expect(text(".hc-pane + .hc-drawer .ms-file")).toContain("flat.ts")
  await drive("growth", "CodeMotive", "flatChart.ts")
  expect(text(".hc-drawer + .hc-pane + .hc-drawer .ms-file")).toContain("flatChart.ts")
  click('[data-explorable="growth"] [data-command="CodeMotive"]')
  await expect.poll(() => host.querySelectorAll(".hc-drawer")).toHaveLength(1)
  click('[data-explorable="growth"] [data-command="CodePlain Effect"]')
  await expect.poll(() => host.querySelector(".hc-drawer")).toBeNull()
  await drive("growth", "Rung2", "manualTimers")
  await drive("growth", "Assign", "5m 00s remaining")
  await drive("growth", "Advance5", "Fired")
  await drive("growth", "Pause", "Paused")
  expect(text('[data-explorable="growth"] .hc-pane:last-child')).toContain("Fired")
  await drive("procedure", "Fail", "Refund charge-42")
  expect(text('[data-explorable="procedure"]')).toContain("ReserveInventory · failed")
  await drive("procedure", "Replay", "Continued active handler at #2 Reserving")
  expect(text('[data-explorable="procedure"]')).toContain("Live wait (memory engine)")
  expect(text('[data-explorable="procedure"]')).toContain("Order · Run 2")
  await drive("procedure", "Reset", "Charge → Reserve → Notify")
  await drive("procedure", "Ticket", "ticket-cmd-1")
  await drive("procedure", "Ada", "Assign · seq 2")
  await drive("procedure", "Pause", "Pause · seq 3")
  await drive("procedure", "Illegal", "Resolve · seq 3")
  expect(text('[data-explorable="procedure"]')).toContain("Refused")
  await drive("procedure", "Linear", "Run Workflow / Machine")
  const proof = () => text('[role="region"][aria-label="Live assignee read proof"]')
  expect(proof()).toContain("TicketChart.at(Unassigned)")
  expect(proof()).toContain("StrictReadMustBeProvablyActive")
  expect(host.querySelector('[data-command="Assigned"],[data-command="Paused"]')).toBeNull()
  await drive("context", "Pause", "TicketChart.at(Paused)")
  expect(text(".hc-proof-lead")).toBe(
    "Live query proof for Paused. Click Resume above to restore Unassigned from DeepHistory, or toggle the XState context style.",
  )
  await drive("context", "Resume", "TicketChart.at(Unassigned)")
  await drive("context", "Assign", "(yield* Assigned).assignee → string")
  expect(proof()).toContain('Some("Ada")')
  await drive("context", "Pause", "TicketChart.at(Paused)")
  expect(text(".hc-proof-lead")).toBe(
    "Live query proof for Paused. Click Resume above to restore Assigned from DeepHistory, or toggle the XState context style.",
  )
  expect(proof()).toContain("still populated while Paused")
  expect(proof()).toContain("StrictReadMustBeProvablyActive")
  await drive("context", "manual", '"savedAssignee": "Ada"')
  expect(proof()).not.toContain("still populated")
  await drive("context", "Resume", "TicketChart.at(Assigned)")
  await drive("context", "Advance", "Fired (1×)")
  await drive("context", "Resolve", "TicketChart.at(Resolved)")
  expect(proof()).toContain("still populated after Resolved")
  await drive("growth", "Reset", "Unassigned")
  await drive("context", "Reset", "TicketChart.at(Unassigned)")
  expect(proof()).toContain("TicketChart.at(Unassigned)")
  expect(text("article")).not.toMatch(/Refund charge-42|savedAssignee/u)
})

it("opens, filters, dismisses and follows palette destinations", async () => {
  const { get, click, key, search, text } = await mount("/missing-page")
  expect(get('main a[href="/"]')).toBeTruthy()
  const escape = await search("workbench ticket", true)
  key("Escape", {}, escape)
  await expect.poll(() => get(".ms-palette").hasAttribute("open")).toBe(false)
  expect(text("h1")).toBe("Page not found")
  await search("docs deployment", false, 4)
  expect(get('[role="option"][data-href^="/docs/data-and-queries/data-and-facets"]')).toBeTruthy()
  click('[role="option"]')
  await expect.poll(() => text("h1")).toBe("Infrastructure as Effects")
  expect(document.title).toBe("Infrastructure as Effects · Motive Docs")
  key("Enter", {}, await search("workbench lost reply"))
  await expect.poll(() => text(".ms-workbench-frame")).toContain("Lost Reply")
  click('.ms-workbench-bar [data-scenario="desk"]')
  await expect.poll(() => text(".ms-workbench-frame")).toContain("Parallel Desk")
})

it("hydrates the deterministic theme, adopts a saved preference and persists toggles", async () => {
  localStorage.setItem("motive-site:theme", "dark")
  const { get, click } = await mount("/docs/start/getting-started")
  const root = document.documentElement
  await expect.poll(() => get("[data-motive-site]").dataset.polarity).toBe("dark")
  expect(root.style.colorScheme).toBe("dark")
  for (const theme of ["light", "dark"]) {
    click(".ms-theme-toggle")
    await expect.poll(() => root.dataset.polarity).toBe(theme)
    expect(get("[data-motive-site]").dataset.polarity).toBe(theme)
    expect(root.style.colorScheme).toBe(theme)
    expect(localStorage.getItem("motive-site:theme")).toBe(theme)
    expect(get("[data-motive-theme]").getAttribute("data-motive-theme")).toBe(theme)
  }
})

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

function systemTheme() {
  const match = window.matchMedia.bind(window)
  const scheme = "(prefers-color-scheme: dark)"
  const media = match(scheme)
  let dark = false
  Object.defineProperty(media, "matches", { get: () => dark, configurable: true })
  const matchMedia = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) => (query === scheme ? media : match(query)))
  onTestFinished(() => matchMedia.mockRestore())
  return {
    media,
    change: (value: "light" | "dark") => {
      dark = value === "dark"
      media.dispatchEvent(new Event("change"))
    },
  }
}

it("follows storage and system changes until a visitor makes an explicit choice", async () => {
  const { media, change } = systemTheme()
  const listen = vi.spyOn(media, "addEventListener")
  const remove = vi.spyOn(media, "removeEventListener")
  const stop = vi.spyOn(window, "removeEventListener")
  onTestFinished(() => {
    listen.mockRestore()
    remove.mockRestore()
    stop.mockRestore()
  })
  const { get, click, close } = await mount("/")
  const current = () => get("[data-motive-site]").dataset.polarity
  const key = "motive-site:theme"
  const store = (value: string) => {
    localStorage.setItem(key, value)
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }))
  }
  expect(current()).toBe("light")
  change("dark")
  await expect.poll(current).toBe("dark")
  expect(localStorage.getItem(key)).toBeNull()

  store("light")
  await expect.poll(current).toBe("light")
  change("light")
  change("dark")
  await nextFrame()
  expect(current()).toBe("light")
  expect(localStorage.getItem(key)).toBe("light")

  localStorage.removeItem(key)
  window.dispatchEvent(new StorageEvent("storage", { key: null }))
  await expect.poll(current).toBe("dark")
  change("light")
  await expect.poll(current).toBe("light")
  click(".ms-theme-toggle")
  await expect.poll(current).toBe("dark")
  change("dark")
  change("light")
  await nextFrame()
  expect(current()).toBe("dark")

  localStorage.removeItem(key)
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: null }))
  await expect.poll(current).toBe("light")
  const changes = listen.mock.calls.filter(([name]) => name === "change")
  expect(changes).toHaveLength(1)
  await close()
  expect(remove).toHaveBeenCalledWith("change", changes[0]![1])
  expect(stop).toHaveBeenCalledWith("storage", expect.any(Function))
})

it("ignores the obsolete polarity key at startup and on storage events", async () => {
  const obsolete = "motive-site-polarity"
  localStorage.setItem(obsolete, "dark")
  onTestFinished(() => localStorage.removeItem(obsolete))
  const { get } = await mount("/")
  expect(get("[data-motive-site]").dataset.polarity).toBe("light")
  window.dispatchEvent(new StorageEvent("storage", { key: obsolete, newValue: "dark" }))
  await nextFrame()
  expect(get("[data-motive-site]").dataset.polarity).toBe("light")
  expect(localStorage.getItem("motive-site:theme")).toBeNull()
})

it("lets BrowserRouter alone write palette, switcher and anchor history, including Back", async () => {
  const { key, search, get, text, click } = await mount("/", {}, true)
  const start = history.length
  key("Enter", {}, await search("workbench ticket"))
  await expect.poll(() => location.pathname + location.search).toBe("/workbench?scenario=ticket")
  await expect.poll(() => text(".ms-workbench-frame")).toContain("Ticket")
  click('.ms-workbench-bar [data-scenario="send"]')
  await expect.poll(() => location.search).toBe("?scenario=send")
  await expect.poll(() => get(".ms-workbench").dataset.workbenchScenario).toBe("send")
  click('.ms-nav a[href="/docs"]')
  await expect.poll(() => text("h1")).toBe("Motive Docs")
  expect(history.length).toBe(start + 3)
  history.back()
  await expect.poll(() => text(".ms-workbench-frame")).toContain("Lost Reply")
  expect(location.search).toBe("?scenario=send")
})

it("selects same-page outline beats and follows Back without discarding a run", async () => {
  const { click, get } = await mount("/", { catalog: createSiteCatalog() }, true)
  click('.ms-nav a[href="/docs"]')
  await expect.poll(() => location.pathname).toBe("/docs")
  click('.ms-guide-list a[href="/docs/start/getting-started"]')
  const selected = () => get(".ms-lesson").dataset.beat
  await expect.poll(selected).toBe("beat-1")
  click('.ms-doc-nav .ms-outline a[href="#beat-3"]')
  await expect.poll(() => location.hash).toBe("#beat-3")
  await expect.poll(selected).toBe("beat-3")
  click('[data-action="Connect"]')
  await expect.poll(() => get(".ms-lesson-seq").textContent).toBe("#2")
  click('.ms-doc-nav .ms-outline a[href="#beat-6"]')
  await expect.poll(selected).toBe("beat-6")
  history.back()
  await expect.poll(selected).toBe("beat-3")
  expect(get(".ms-lesson-seq").textContent).toBe("#2")
})

it("drops a buffered scroll on same-path Back and accepts the next visit’s scroll", async () => {
  const media = window.matchMedia.bind(window)
  const wide = media("(min-width: 1024px)")
  Object.defineProperty(wide, "matches", { value: true, configurable: true })
  const match = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) => (query === "(min-width: 1024px)" ? wide : media(query)))
  onTestFinished(() => match.mockRestore())
  const { click, get } = await mount("/", { catalog: createSiteCatalog() }, true)
  click('.ms-nav a[href="/docs"]')
  await expect.poll(() => location.pathname).toBe("/docs")
  click('.ms-guide-list a[href="/docs/start/getting-started"]')
  const selected = () => get(".ms-lesson").dataset.beat
  await expect.poll(selected).toBe("beat-1")
  click('.ms-doc-nav .ms-outline a[href="#beat-3"]')
  await expect.poll(selected).toBe("beat-3")
  click('.ms-doc-nav .ms-outline a[href="#beat-6"]')
  await expect.poll(selected).toBe("beat-6")
  await nextFrame()
  let reading = 4
  const sections = get(".ms-lesson-beats").querySelectorAll("section")
  for (const [index, section] of sections.entries())
    vi.spyOn(section, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, (index + 1 - reading) * 700, 300, 700),
    )
  const scroll = () => window.dispatchEvent(new Event("scroll"))
  scroll()
  await expect.poll(selected, { interval: 5 }).toBe("beat-4")
  expect(location.hash).toBe("#beat-6")
  history.back()
  await expect.poll(selected, { interval: 5 }).toBe("beat-3")
  await new Promise((done) => setTimeout(done, 220))
  expect(location.hash).toBe("#beat-3")
  expect(selected()).toBe("beat-3")
  reading = 5
  scroll()
  await expect.poll(() => location.hash).toBe("#beat-5")
})

it("routes an embedded Workbench selection through the same writer and propagates polarity", async () => {
  let current: WorkbenchSlotProps | undefined
  const { click, text, get } = await mount(
    "/",
    {
      renderWorkbench: (slot) => {
        current = slot
        return { _tag: "Text", text: slot.scenario + " in " + slot.polarity }
      },
    },
    true,
  )
  const start = history.length
  click('.ms-start a[href="/workbench"]')
  await expect.poll(() => text(".ms-workbench-frame")).toBe("incident in light")
  expect(current).toBeDefined()
  current!.onScenarioChange("send")
  await expect.poll(() => location.search).toBe("?scenario=send")
  await expect.poll(() => text(".ms-workbench-frame")).toBe("send in light")
  click(".ms-theme-toggle")
  await expect.poll(() => text(".ms-workbench-frame")).toBe("send in dark")
  expect(get(".ms-workbench-bar [aria-pressed=true]").dataset.scenario).toBe("send")
  expect(history.length).toBe(start + 2)
  history.back()
  await expect.poll(() => text(".ms-workbench-frame")).toBe("incident in dark")
})

it("keeps the visit interactive when localStorage is unavailable", async () => {
  const denied = () => {
    throw new DOMException("Storage unavailable", "SecurityError")
  }
  const { change } = systemTheme()
  const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(denied)
  try {
    const { get, click } = await mount("/")
    expect(storage).toHaveBeenCalled()
    storage.mockClear()
    expect(get("[data-motive-site]").dataset.polarity).toBe("light")
    click(".ms-theme-toggle")
    await expect.poll(() => document.documentElement.style.colorScheme).toBe("dark")
    expect(storage).toHaveBeenCalled()
    change("dark")
    change("light")
    await nextFrame()
    expect(document.documentElement.dataset.polarity).toBe("dark")
  } finally {
    storage.mockRestore()
  }
})

it("hydrates the crash workbench, replays a live preparation and keeps cancellation separate", async () => {
  const { get, click, text, key, host } = await mount("/docs/resource-boundaries/overview", { catalog })
  const control = (name: string) => '.cs [data-action="' + name + '"]'
  const run = get(".cs")
  const power = control("power")
  expect(run.dataset.phase).toBe("3")
  expect(host.querySelector(".ms-lesson, .ms-exercises, .cs-worker .cs-calls")).toBeNull()
  expect(get("#three-shapes figcaption a").getAttribute("href")).toBe(
    "/playground?example=resource-boundaries-01",
  )
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
  click("#three-shapes .ms-copy")
  await expect
    .poll(() => write.mock.lastCall?.[0])
    .toBe(catalog.getPlaygroundExample("resource-boundaries-01")!.sourceCode)
  expect(text(".cs-store")).toContain('Stored ("Meet at 5pm")')
  expect(text(".cs-store")).toContain("Queued")
  expect(text(".cs-calls")).toContain("P1")
  click(control("json"))
  await expect.poll(() => text(".cs-json")).toContain("sub-a")
  expect(get(".cs-world .cs-checkpoint .cs-scan + .cs-json")).toBe(get(".cs-json"))
  expect(get(".cs-world .cs-store")).toBe(get(".cs-store"))
  expect(get(".cs-world .cs-outbox")).toBe(get(".cs-outbox"))
  const saved = text(".cs-json")
  expect(saved).not.toContain("rev-42")
  expect(saved).not.toContain("Meet at 5pm")
  click(power)
  await expect.poll(() => text(power)).toContain("Boot Process #2")
  expect(text(".cs-memory")).toContain("Memory cleared")
  expect(text(".cs-calls")).toContain("Process #1 SIGKILL")
  expect(text(".cs-json")).toBe(saved)
  key("k", {}, get(power))
  await expect.poll(() => text(".cs-calls")).toContain("rev-42 · reused")
  expect(text(".cs-calls")).toContain("P2")
  expect(text(".cs-calls")).not.toContain("abandon")
  click(control("cancel"))
  await expect.poll(() => text(".cs-calls")).toContain("abandon")
  expect(text(".cs-checkpoint")).toContain("Idle")
  expect(text(".cs-store")).toContain("Stored")
  expect(get(power).hasAttribute("disabled")).toBe(true)
  click(control("4"))
  await expect.poll(() => text(".cs-outbox")).toContain("Publish")
  expect(text(".cs-json")).toContain("rev-42")
  expect(text(".cs-outbox")).toContain("Transcript · Publish rev-42 · order 1")
  click(control("cancel"))
  await expect.poll(() => text(".cs-status")).toContain("Published · Stale")
  expect(text(".cs-status")).toContain("AppendMessage.Done was suppressed as stale")
  expect(text(control("4"))).toContain("Exited")
  expect(text(".cs-checkpoint")).not.toContain("Stale")
  expect(text(".cs-checkpoint")).toContain("Unset")
  expect(text(".cs-checkpoint")).toContain("sub-a · Released · order 1")
  expect(text(".cs-memory")).toContain("Effect scope closed")
  expect(text(".cs-calls")).toContain("Publish")
  expect(text(".cs-calls")).not.toMatch(/Acknowledge|abandon/u)
  expect(text(".cs-store")).toContain("Visible")
  expect(get(power).hasAttribute("disabled")).toBe(true)
  click(control("Producer"))
  await expect.poll(() => text(".cs-types")).toContain("Submission.acquire(state.submission)")
  expect(text(".cs-types")).not.toContain("Submission.source")
  click(control("Handler"))
  await expect.poll(() => run.dataset.lens).toBe("Handler")
  expect(text(".cs-types")).toContain("encryptedBlob")
  key("m", {}, get(control("Handler")))
  await expect.poll(() => run.dataset.mode).toBe("Service")
  expect(text(".cs-store")).toContain("Erased")
  expect(text(".cs-store")).toContain("Queued")
  const unsafe = () =>
    Array.from(run.querySelectorAll(".cs-store [data-unsafe] code"), (el) => el.textContent)
  expect(unsafe()).toEqual(["sub-a", "rev-42"])
  click(control("2"))
  await expect.poll(() => text(".cs-store")).toContain("Locked")
  expect(unsafe()).toEqual(["sub-a"])
  click(control("4"))
  await expect.poll(() => text(".cs-store")).toContain("Erased")
  click(power)
  await expect.poll(() => run.dataset.killed).toBe("true")
  click(power)
  await expect.poll(() => text(".cs-memory")).toContain("Blocked")
  expect(text('.cs-rail [data-blocked="true"]')).toContain("Erased")
  expect(get(power).hasAttribute("disabled")).toBe(true)
  key("k", {}, get(control("Service")))
  await nextFrame()
  expect(run.dataset.killed).toBe("false")
})
