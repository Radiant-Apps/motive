import { expect, it } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  filterReferenceEntries,
  importLineFor,
  referencePackages,
  searchReferenceSymbols,
} from "../src/demos/ReferenceExplorer.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex } from "../src/search/index.js"

const core = "@radiantops/motive"
const client = core + "-alchemy/client"
const settlement = "/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order"

it.each([
  ["orderedSettlement", "Resource.orderedSettlement", "Resource", settlement],
  ["Resource.orderedSettlement", "Resource.orderedSettlement", "Resource", settlement],
  ["Query.option", "Query.option", "Query", "/docs/data-and-queries/query-option"],
  ["Statechart.make", "Statechart.make", "Statechart", "/docs/state-modeling/chart-and-instance"],
  [
    "Simulator.fromSnapshot",
    "Simulator.fromSnapshot",
    "Simulator",
    "/docs/run-and-observe/simulation-and-trace",
  ],
] as const)("finds %s and imports the owning namespace", (query, name, parent, href) => {
  const row = searchReferenceSymbols(query)[0]!
  expect(row.name).toBe(name)
  expect(row.link.href).toBe(href)
  expect(row.entry).toMatchObject({
    specifier: core,
    runtime: "Universal",
    browserSafe: true,
    anchor: "#motive",
  })
  expect(importLineFor(row.entry, row.symbol, row.member)).toBe(
    "import { " + parent + ' } from "@radiantops/motive"',
  )
})

it("ranks the client entry's starter first and keeps the Node host out of browser results", () => {
  const paths = filterReferenceEntries({ browserSafe: true }).map((entry) => entry.specifier)
  expect(paths).toHaveLength(31)
  expect(paths).toContain(client)
  expect(paths).toContain(core + "-lint/graph")
  for (const suffix of ["-storage", "-cluster", "-alchemy/node", "-lint/config", "-ui-effect/testing"])
    expect(paths).not.toContain(core + suffix)
  for (const query of [client, "connect"]) {
    const row = searchReferenceSymbols(query)[0]!
    expect(row.name).toBe("connect")
    expect(row.entry.specifier).toBe(client)
    expect(row.link.href).toBe("/docs/deployment/overview")
    expect(importLineFor(row.entry, row.symbol)).toBe(
      'import { connect } from "@radiantops/motive-alchemy/client"',
    )
  }
})

it("combines runtime, stability, package, subpath and kind filters", () => {
  expect(filterReferenceEntries({ runtime: "Browser" }).map((e) => e.specifier)).toEqual([
    core + "-browser",
    core + "-layout-elkjs",
    core + "-layout-elkjs/LayoutElkjs",
  ])
  expect(filterReferenceEntries({ runtime: "Node / Cluster" })).toHaveLength(13)
  expect(filterReferenceEntries({ runtime: "Universal" })).toHaveLength(28)
  expect(filterReferenceEntries({ runtime: "Tooling" })).toHaveLength(7)
  expect(filterReferenceEntries({ runtime: "Node / Cluster", browserSafe: true })).toEqual([])
  expect(filterReferenceEntries({ includeAdapters: false, packageName: core })).toHaveLength(1)
  const members = searchReferenceSymbols("", { specifier: core, kind: "Namespace members" })
  expect(members.length).toBeGreaterThan(40)
  expect(members.every((row) => row.member && row.entry.specifier === core)).toBe(true)
  expect(searchReferenceSymbols("Query.option", { runtime: "Browser" })).toHaveLength(0)
  expect(searchReferenceSymbols("storage", { kind: "Types & interfaces" })[0]?.kind).toBe("interface")
  expect(searchReferenceSymbols("orderedSettlement", { kind: "Values & namespaces" })[0]?.kind).toBe(
    "function",
  )
  expect(searchReferenceSymbols("websocket").some((row) => row.name === "connect")).toBe(true)
  expect(searchReferenceSymbols("tombstone").some((row) => row.name === "Resource.orderedSettlement")).toBe(
    true,
  )
  expect(
    searchReferenceSymbols("sqlite", { runtime: "Node / Cluster" }).some(
      (row) => row.name === "SqlStatechartStorage",
    ),
  ).toBe(true)
})

it.each([
  ["Resource.SettlementCell", 'import type { Resource } from "@radiantops/motive"'],
  ["Statechart.Make", 'import type { Statechart } from "@radiantops/motive"'],
  ["Storage", 'import type { Storage } from "@radiantops/motive-storage"'],
  ["SqlStatechartStorage", 'import { SqlStatechartStorage } from "@radiantops/motive-storage"'],
  ["ChartUI.mounted", 'import { ChartUI } from "@radiantops/motive-ui-effect"'],
  [core + "-lint/oxlint", 'import motiveLint from "@radiantops/motive-lint/oxlint"'],
  [core + "-lint/cli", "pnpm exec motive-lint src"],
])("generates the copy action for %s", (query, line) => {
  const row = searchReferenceSymbols(query)[0]!
  expect(importLineFor(row.entry, row.symbol, row.member)).toBe(line)
})

it("publishes qualified names to the palette and the static explorer outcome to both LLM documents", () => {
  const catalog = createSiteCatalog()
  const record = buildSearchIndex(catalog).records.find(
    (record) => record.href === "/docs/reference/overview",
  )!
  for (const name of [
    "Resource.orderedSettlement",
    "Query.option",
    "Statechart.make",
    "Simulator.fromSnapshot",
    client,
  ])
    expect(record.symbols).toContain(name)
  const { summary, full } = generateLlmsTxt(catalog)
  for (const text of [summary, full])
    expect(text).toContain("[Symbol & Package Explorer](/docs/reference/overview#explorer)")
})

it("shows the primary roots before subpaths without dropping any entries", () => {
  const entries = filterReferenceEntries()
  expect(entries).toHaveLength(51)
  expect(entries.slice(0, 5).map((entry) => entry.specifier)).toEqual(
    ["", "-storage", "-cluster", "-rpc", "-browser"].map((suffix) => core + suffix),
  )
  expect(entries.slice(0, 11).every((entry) => entry.specifier === entry.packageName)).toBe(true)
})

it("qualifies copies only for aliases missing from the 0.1.2 root barrel", () => {
  const next = ["ResourceDefinition", "ResourceHandle", "ResourceSite"]
  const aliases = filterReferenceEntries().flatMap((entry) =>
    entry.symbols.filter((s) => s.availableAfter).map((symbol) => [entry.specifier, symbol.name]),
  )
  const pending = referencePackages[0]!.version === "0.1.2"
  expect(aliases).toEqual(pending ? next.map((name) => [core, name]) : [])
  for (const name of next) {
    const row = searchReferenceSymbols(name)[0]!
    expect(importLineFor(row.entry, row.symbol)).toBe(
      (pending ? "// Available after 0.1.2\n" : "") +
        "import type { " +
        name +
        ' } from "@radiantops/motive"',
    )
  }
})

it("ranks active exact matches first and preserves declaration-specific guidance", () => {
  const checks = searchReferenceSymbols("check")
  expect(checks[0]!.name).toBe("Story.check")
  expect(checks[0]!.deprecated).toBeUndefined()
  expect(checks.find((row) => row.name === "Rules.Check")?.link).toEqual({
    title: "on",
    label: "Events & Transitions",
    href: "/docs/events-and-transitions/on",
  })
  for (const name of ["check", "issues"]) {
    const rows = searchReferenceSymbols(name).filter((row) => row.name === name)
    expect(rows.map((row) => row.entry.specifier)).toEqual([core, core + "/driver"])
    for (const row of rows)
      expect(row.deprecated).toContain(name === "check" ? "@radiantops/motive-lint" : "analyzeChart")
  }
  expect(searchReferenceSymbols("Statechart.ListenerMustHaveSource")[0]!.deprecated).toContain(
    "optional unsourced listener rule",
  )
})
