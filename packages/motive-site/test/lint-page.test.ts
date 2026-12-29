// @vitest-environment happy-dom
import { join } from "node:path"
import {
  analyzeChartStyleSource,
  fixChartStyle,
  migrationFixAuthority,
  sourceFixAuthority,
} from "@radiantops/motive-lint"
import { application, migration, recommended } from "@radiantops/motive-lint/config"
import { Effect, Exit, Option, Scope } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { bundleBrowser } from "../scripts/build-site.ts"
import { SiteRoute } from "../src/contracts.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { exhibits } from "../src/demos/lint/exhibits.js"
import { rules } from "../src/demos/lint/presets.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { buildSearchIndex } from "../src/search/index.js"

const catalog = createSiteCatalog()
const href = "/docs/lint/overview"
const files = new Map(Object.entries(exhibits.sources))

it("pins both files and every reported span to the native analyzer", () => {
  const findings = [...files].flatMap(([path, source]) => analyzeChartStyleSource(path, source))
  expect(exhibits.diagnostics).toStrictEqual(findings)
  expect(new Set(findings.map((d) => d.rule))).toEqual(new Set(Object.keys(rules)))
})

it.each([
  ["source", sourceFixAuthority],
  ["api", { publicApi: "change", durableIdentity: "preserve" }],
  ["identity", { publicApi: "preserve", durableIdentity: "change" }],
  ["migration", migrationFixAuthority],
] as const)("matches every file, refusal and manifest entry with %s authority", (key, authority) => {
  const result = fixChartStyle(files, [], authority)
  expect(exhibits.runs[key]).toStrictEqual({ ...result, files: Object.fromEntries(result.files) })
})

it("bundles the standalone lesson without Node, the native parser or editor dependencies", async () => {
  const bundle = await bundleBrowser({ lint: join(import.meta.dirname, "../src/lessons/wave2f/lint.ts") })
  expect(bundle.get("lint.js")).toContain("lint-analyzer")
}, 30000)

it("publishes a single searchable inspector without legacy beats or exercises", () => {
  const lesson = catalog.getLesson("lint/overview")!
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  expect(blocks.slice(0, 3).map((block) => block._tag)).toEqual(["Paragraph", "Explorable", "Table"])
  const commands = blocks.filter((block) => block._tag === "Code").map((block) => block.code)
  expect(commands.join("\n")).toContain(
    "--allow-api-changes --allow-identity-changes src/charts/invoice.ts e2e/billing.ts",
  )
  const labs = blocks.filter((b) => b._tag === "Explorable")
  expect(labs).toHaveLength(1)
  const { outcome } = labs[0]!
  const record = buildSearchIndex(catalog).records.find((r) => r.href === href + "#analyzer-explorable")
  expect(record?.body).toContain(outcome)
  const { summary, full } = generateLlmsTxt(catalog)
  for (const text of [summary, full]) expect(text).toContain(outcome)
})

it("hydrates live preset severities, reveals a diagnostic and rewrites the consumer only with permission", async () => {
  const props = { catalog, initialRoute: Option.getOrThrow(SiteRoute.parse(href)) }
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
  const article = host.querySelector(".ms-lesson-article")!
  expect(article.querySelector(".ms-eyebrow")).toBeNull()
  for (const link of article.querySelectorAll<HTMLAnchorElement>('a[href^="/docs/"]')) {
    expect(catalog.getLesson(link.pathname.slice("/docs/".length))).toBeDefined()
    expect(link.textContent).not.toMatch(/`|\*\*/u)
  }
  const app = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(SiteApp, props, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(app.adopted)
  const lab = host.querySelector('[data-explorable="lint-analyzer"]')!
  const button = (name: string) =>
    Array.from(lab.querySelectorAll("button")).find((b) => b.textContent === name)!
  const click = (name: string) => button(name).click()
  const command = () => lab.querySelector(".lint-command code")?.textContent
  const preserveName = 'Statechart.named(newInvoice, "InvoiceRoot")'
  expect(article.querySelector("#fix-authority")?.textContent).toContain(preserveName)
  expect(button("Reset").disabled).toBe(true)
  for (const [name, preset] of Object.entries({ recommended, migration, application })) {
    click(name)
    const levels = exhibits.diagnostics.map((d) => preset.rules[rules[d.rule]] ?? "off")
    await expect
      .poll(() => Array.from(lab.querySelectorAll<HTMLElement>(".lint-finding"), (b) => b.dataset.severity))
      .toEqual(levels)
    expect(command()).toBe("oxlint invoice.ts billing.ts")
    const preview = lab.querySelector(".lint-command")?.textContent
    expect(preview).toContain("Oxlint preset preview · " + name)
    expect(preview).toContain(
      name === "migration"
        ? "9 warnings · exit 0"
        : name === "recommended"
          ? "4 errors · exit 1"
          : "9 errors · exit 1",
    )
  }
  click("billing.ts")
  await expect.poll(() => lab.textContent).toContain("billing.ts · 0 findings (consumer file)")
  expect(lab.querySelector(".lint-finding")).toBeNull()
  expect(button("Reset").disabled).toBe(false)
  click("Reset")
  await expect.poll(() => button("Reset").disabled).toBe(true)
  lab.querySelectorAll<HTMLButtonElement>(".lint-finding")[2]!.click()
  await expect
    .poll(() => lab.querySelector("[data-current]")?.textContent)
    .toContain("static readonly states")
  click("--fix")
  await expect.poll(() => lab.textContent).toContain("sourceFixAuthority")
  click("--allow-identity-changes")
  await expect.poll(() => lab.textContent).toContain("StateTag 'PaidRegion' -> 'Paid'")
  click("billing.ts")
  await expect.poll(() => lab.textContent).toContain("Unchanged")
  click("--allow-api-changes")
  await expect.poll(() => lab.textContent).toContain("migrationFixAuthority")
  expect(lab.textContent).toContain("Stored checkpoints rewritten: 0")
  expect(lab.querySelector(".lint-checkpoints")?.textContent).toContain(preserveName)
  expect(command()).toBe(
    "motive-lint --fix --allow-api-changes --allow-identity-changes invoice.ts billing.ts",
  )
  expect(button("billing.ts").getAttribute("aria-label")).toBe("billing.ts (changed)")
  const code = Array.from(
    lab.querySelectorAll('.lint-line:not([data-mark="-"]) code'),
    (line) => line.textContent,
  ).join("\n")
  expect(code).toBe(exhibits.runs.migration.files["billing.ts"].trimEnd())
  click("Reset")
  await expect.poll(() => lab.textContent).toContain("sourceFixAuthority")
  expect(button("Reset").disabled).toBe(true)
  expect(command()).toBe("motive-lint --fix invoice.ts billing.ts")
}, 20000)
