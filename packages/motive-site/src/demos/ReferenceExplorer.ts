import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { CopyButton } from "../components/CodeFrame.js"
import { renderInline, type SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { apiReferenceData as data } from "../lessons/wave2f/apiReferenceData.js"
import { docLinkFor, keywords } from "./referenceDocLinks.js"
import { styles } from "./referenceExplorerStyles.js"

const runtimes = ["All", "Universal", "Browser", "Node / Cluster", "Tooling"] as const
const kinds = ["All exports", "Values & namespaces", "Namespace members", "Types & interfaces"] as const
const lookups = [
  "Statechart.make",
  "SqlStatechartStorage",
  "Resource.orderedSettlement",
  "@radiantops/motive-alchemy/client",
]

export interface ExportName {
  readonly deprecated?: string
  readonly availableAfter?: string
  readonly name: string
  readonly kind: string
}
export interface Entry {
  readonly specifier: string
  readonly runtime: Exclude<(typeof runtimes)[number], "All">
  readonly browserSafe: boolean
  readonly stability: string
  readonly environment: string
  readonly symbols: readonly (ExportName & { readonly members?: readonly ExportName[] })[]
}

export const referencePackages: readonly {
  readonly name: string
  readonly version: string
  readonly subpaths: readonly Entry[]
}[] = data.packages

const entries = referencePackages
  .flatMap(({ name, subpaths }) =>
    subpaths.map((path) => ({
      ...path,
      packageName: name,
      anchor: "#" + name.slice("@radiantops/".length),
    })),
  )
  .sort((a, b) => Number(a.specifier !== a.packageName) - Number(b.specifier !== b.packageName))
type Path = (typeof entries)[number]
const Filters = Schema.Struct({
  query: Schema.String,
  runtime: Schema.Literals(runtimes),
  packageName: Schema.String,
  specifier: Schema.String,
  kind: Schema.Literals(kinds),
  browserSafe: Schema.Boolean,
  includeAdapters: Schema.Boolean,
})
type Filters = typeof Filters.Type
const initial: Filters = {
  query: "",
  runtime: "All",
  packageName: "",
  specifier: "",
  kind: "All exports",
  browserSafe: false,
  includeAdapters: true,
}

export function filterReferenceEntries(filters: Partial<Filters> = {}) {
  const { runtime, packageName, specifier, browserSafe, includeAdapters } = { ...initial, ...filters }
  return entries.filter(
    (entry) =>
      (runtime === "All" || entry.runtime === runtime) &&
      (!packageName || packageName === entry.packageName) &&
      (!specifier || specifier === entry.specifier) &&
      (!browserSafe || entry.browserSafe) &&
      (includeAdapters || entry.stability === "public"),
  )
}

const typeOnly = (kind: string) => kind === "type" || kind === "interface"
const starters: Record<string, string> = {
  motive: "Statechart",
  "motive/driver": "Engine",
  "motive-storage": "SqlStatechartStorage",
  "motive-cluster": "ClusterStatechartEngine",
  "motive-browser": "BrowserStatechartClient",
  "motive-rpc": "ViewRpc",
  "motive-ui": "ReadModel",
  "motive-ui-effect": "ChartUI",
  "motive-workbench": "Workbench",
  "motive-lint": "recommended",
  "motive-alchemy": "make",
  "motive-alchemy/client": "connect",
}

function starter(entry: Entry) {
  const name = starters[entry.specifier.slice("@radiantops/".length)]
  return (
    entry.symbols.find((s) => s.name === name) ??
    entry.symbols.find((s) => !typeOnly(s.kind)) ??
    entry.symbols[0]
  )
}

export function importLineFor(entry: Entry, symbol = starter(entry), member?: ExportName) {
  if (!symbol || symbol.kind === "CLI") return "pnpm exec motive-lint src"
  if (symbol.name === "default") return 'import motiveLint from "' + entry.specifier + '"'
  const prefix = typeOnly((member ?? symbol).kind) ? "import type" : "import"
  const comment = symbol.availableAfter ? "// Available after " + symbol.availableAfter + "\n" : ""
  return comment + prefix + " { " + symbol.name + ' } from "' + entry.specifier + '"'
}

// Compile the names once. Only the visible rows need a view or a clipboard command.
function matchFor(entry: Path, symbol: ExportName, member?: ExportName) {
  const { kind, name } = member ?? symbol
  const qualified = member ? symbol.name + "." + name : name
  return {
    entry,
    symbol,
    member,
    name: qualified,
    deprecated: member?.deprecated ?? symbol.deprecated,
    kind,
    bare: name.toLowerCase(),
    qualified: qualified.toLowerCase(),
    synonyms: keywords[qualified] ?? "",
    link: docLinkFor(entry.packageName, entry.specifier, symbol.name, member?.name),
  }
}
const index = entries.map((entry) => {
  const rows = entry.symbols.flatMap((symbol) => [
    matchFor(entry, symbol),
    ...(symbol.members ?? []).map((member) => matchFor(entry, symbol, member)),
  ])
  if (!rows.length) rows.push(matchFor(entry, { name: "motive-lint", kind: "CLI" }))
  const first = starter(entry)
  if (first)
    rows.sort((a, b) => Number(b.symbol === first && !b.member) - Number(a.symbol === first && !a.member))
  return { entry, specifier: entry.specifier.toLowerCase(), rows }
})
type Match = ReturnType<typeof matchFor>

function rankFor(row: Match, raw: string, term: string, pathRank: number) {
  // A case-sensitive hit wins over a homonymous type (Statechart.make vs Statechart.Make).
  if (!term || row.name === raw || row.member?.name === raw) return 0
  if (row.bare === term || row.qualified === term) return 1
  if (row.bare.startsWith(term) || row.qualified.startsWith(term)) return 2
  if (pathRank === 3 || pathRank === 4) return pathRank
  if (row.qualified.includes(term)) return 5
  if (row.synonyms.includes(term)) return 6
  return pathRank
}

export function searchReferenceSymbols(query: string, filters: Partial<Filters> = {}) {
  const raw = query.trim()
  const term = raw.toLowerCase()
  const { kind } = filters
  const paths = new Set(filterReferenceEntries(filters))
  // Keep exact matches together, with active APIs first within each relevance tier.
  const ranks: Match[][] = Array.from({ length: 16 }, () => [])
  for (const { entry, specifier, rows } of index) {
    if (!paths.has(entry)) continue
    const pathRank =
      specifier === term ? 3 : specifier.startsWith(term) ? 4 : specifier.includes(term) ? 7 : -1
    for (const row of rows) {
      if (kind === "Namespace members" && !row.member) continue
      if (kind === "Types & interfaces" && !typeOnly(row.kind)) continue
      if (kind === "Values & namespaces" && (typeOnly(row.kind) || row.kind === "CLI")) continue
      const rank = rankFor(row, raw, term, pathRank)
      if (rank >= 0) ranks[rank * 2 + Number(row.deprecated !== undefined)]!.push(row)
    }
  }
  return ranks.flat()
}

const Change = Schema.Union([
  Schema.TaggedStruct("Query", { value: Schema.String }),
  Schema.TaggedStruct("Runtime", { value: Schema.Literals(runtimes) }),
  Schema.TaggedStruct("Package", { value: Schema.String }),
  Schema.TaggedStruct("Kind", { value: Schema.String }),
  Schema.TaggedStruct("Inspect", { specifier: Schema.String, packageName: Schema.String }),
  Schema.Literals(["Safe", "Adapters", "Reset", "Show", "Filters"]),
])
type UI = SiteView<typeof Change.Type>
const previewSize = 5

function controls(h: UI, filters: Filters, expanded: boolean, counts: Map<string, number>) {
  const { query, runtime, packageName, specifier, kind, browserSafe, includeAdapters } = filters
  const active = [packageName, kind !== "All exports", browserSafe, !includeAdapters].filter(Boolean).length
  const toggle = (label: string, pressed: boolean, message: "Safe" | "Adapters") =>
    h.button
      .class("ref-toggle")
      .attrs({ type: "button", "aria-pressed": pressed ? "true" : "false" })
      .on("click", message)
      .children(h.span.attr("aria-hidden", "true").children(pressed ? "✓" : ""), label)
  const selected = (value: string) => ({ _tag: "Query" as const, value })
  return h.div.class("ref-controls").children(
    h.div.class("ref-search").children(
      h.svg
        .attrs({
          viewBox: "0 0 20 20",
          width: "20",
          height: "20",
          stroke: "currentColor",
          "stroke-width": "1.6",
          fill: "none",
          "aria-hidden": "true",
        })
        .children(h.circle.attrs({ cx: "8", cy: "8", r: "6" }), h.path.attr("d", "M12.5 12.5 18 18")),
      h.input
        .attrs({
          type: "search",
          autocomplete: "off",
          spellcheck: "false",
          "aria-label": "Search Motive symbols, members, and subpaths",
          placeholder: "Search symbols, members, or subpaths",
        })
        .value(query)
        .on("input", ({ value }) => selected(value)),
      query &&
        h.button
          .attrs({ type: "button", "aria-label": "Clear search" })
          .on("click", selected(""))
          .children("×"),
    ),
    h.div.class("ref-lookups").children(
      lookups.map((name) =>
        h.button
          .attrs({ type: "button", "aria-pressed": query === name ? "true" : "false" })
          .on("click", selected(name))
          .children(h.code(breakPath(h, name))),
      ),
    ),
    h.div
      .class("ref-runtimes")
      .attrs({ role: "group", "aria-label": "Filter by runtime environment" })
      .children(
        runtimes.map((value) =>
          h.button
            .attrs({ type: "button", "aria-pressed": runtime === value ? "true" : "false" })
            .attr("data-empty", String(!counts.get(value)))
            .on("click", { _tag: "Runtime", value })
            .children(value, h.span(String(counts.get(value) ?? 0))),
        ),
      ),
    h.button
      .class("ref-disclosure")
      .attrs({ type: "button", "aria-expanded": expanded ? "true" : "false" })
      .on("click", "Filters")
      .children(
        active ? "Filters (" + active + ")" : "Filters",
        h.span.attr("aria-hidden", "true").children(expanded ? "−" : "+"),
      ),
    h.div.class("ref-filters").children(
      h.select
        .attr("aria-label", "Filter by package")
        .value(packageName)
        .on("change", ({ value }) => ({ _tag: "Package", value }))
        .children(
          h.option.attr("value", "").children("All packages (" + data.packageCount + ")"),
          referencePackages.map((pkg) =>
            h.option.attr("value", pkg.name).children(pkg.name + " (" + pkg.subpaths.length + ")"),
          ),
        ),
      h.select
        .attr("aria-label", "Filter by symbol kind")
        .value(kind)
        .on("change", ({ value }) => ({ _tag: "Kind", value }))
        .children(kinds.map((value) => h.option.attr("value", value).children(value))),
      toggle("Browser-safe only", browserSafe, "Safe"),
      toggle("Include /driver & /experimental", includeAdapters, "Adapters"),
    ),
    specifier &&
      h.button
        .class("ref-scope")
        .attr("type", "button")
        .on("click", { _tag: "Package", value: "" })
        .children(h.code(breakPath(h, specifier)), "×"),
  )
}

function breakPath<Msg>(h: SiteView<Msg>, text: string) {
  return text.split(/(?<=\/)(?!\/| )/u).flatMap((part, index) => (index ? [h.el("wbr"), part] : [part]))
}

export function safetyLabel({ browserSafe, runtime, environment }: Entry) {
  return browserSafe
    ? "Browser-safe"
    : runtime === "Tooling" && environment !== "Node tooling"
      ? environment
      : "Node-only"
}

export function referenceCode<Msg>(h: SiteView<Msg>, text: string) {
  if (text === "Deprecated" || text === "Next")
    return h.span
      .class("ref-status")
      .attr("data-deprecated", String(text === "Deprecated"))
      .children(text)
  if (["Browser-safe", "Node-only", "Test host", "Configuration data"].includes(text))
    return h.span
      .class("ref-safety")
      .attr("data-safe", String(text === "Browser-safe"))
      .children(text)
  return h.code.class("ms-inline-code").children(text.includes("/") ? breakPath(h, text) : text)
}

function badges(h: UI, entry: Entry) {
  const { runtime, stability } = entry
  return h.div
    .class("ref-badges")
    .children(
      h.span(runtime),
      (runtime === "Universal" || runtime === "Tooling") && referenceCode(h, safetyLabel(entry)),
      stability !== "public" && h.span(stability),
    )
}

function directoryRow(h: UI, entry: Path) {
  const { specifier, packageName, symbols, anchor } = entry
  const next = symbols.filter((s) => s.availableAfter).length
  return h.div
    .key(specifier)
    .class("ref-row")
    .children(
      h.div.class("ref-line").children(
        h.a
          .class("ref-path")
          .attr("href", anchor)
          .children(h.code(breakPath(h, specifier))),
        badges(h, entry),
      ),
      h.div.class("ref-line").children(
        h.span
          .class("ref-info")
          .children(
            entry.environment,
            " · ",
            symbols.length - next + (symbols.length === 1 ? " export" : " exports"),
            next > 0 && " + " + next + " unreleased",
          ),
        h.div.class("ref-actions").children(
          symbols.length > 0 &&
            h.button
              .attr("type", "button")
              .on("click", { _tag: "Inspect", specifier, packageName })
              .children("Inspect symbols"),
          CopyButton(h, {
            key: specifier,
            props: {
              code: importLineFor(entry),
              label: symbols.length ? "Copy import" : "Copy command",
            },
          }),
          h.a.attr("href", docLinkFor(packageName, specifier).href).children("Guide →"),
        ),
      ),
    )
}

function symbolRow(h: UI, { entry, symbol, member, name, kind, link, deprecated }: Match) {
  const key = entry.specifier + ":" + name
  const code = importLineFor(entry, symbol, member)
  return h.div
    .key(key)
    .class("ref-row", "ref-symbol")
    .children(
      h.div
        .class("ref-line")
        .children(
          h.div
            .class("ref-name")
            .children(h.code(name), h.span(kind), symbol.availableAfter && referenceCode(h, "Next")),
          badges(h, entry),
        ),
      deprecated !== undefined &&
        h.div.class("ref-note").children(referenceCode(h, "Deprecated"), " ", renderInline(h, deprecated)),
      h.div
        .class("ref-snippet")
        .children(h.code(breakPath(h, code)), CopyButton(h, { key, props: { code, label: "Copy" } })),
      h.div
        .class("ref-line")
        .children(
          h.a.class("ref-jump").attr("href", entry.anchor).children("Jump to exports →"),
          h.a
            .attr("href", link.href)
            .children(link.label === "Statechart.contract" ? h.code(link.label) : link.label, " →"),
        ),
    )
}

const ReferenceExplorer = Html.component({
  name: "ReferenceExplorer",
  props: Schema.Struct({}),
  model: Schema.Struct({ filters: Filters, showAll: Schema.Boolean, expanded: Schema.Boolean }),
  message: Change,
  restore: false,
}).make({
  init: () => ({ filters: initial, showAll: false, expanded: false }),
  update: ({ model }, action) => {
    const { filters } = model
    function change(patch: Partial<Filters>) {
      return { ...model, filters: { ...filters, ...patch }, showAll: false }
    }
    if (action === "Reset") return change(initial)
    if (action === "Filters") return { ...model, expanded: !model.expanded }
    if (action === "Show") return { ...model, showAll: !model.showAll }
    if (action === "Safe") return change({ browserSafe: !filters.browserSafe })
    if (action === "Adapters") return change({ includeAdapters: !filters.includeAdapters })
    switch (action._tag) {
      case "Inspect":
        return change({ specifier: action.specifier, packageName: action.packageName })
      case "Query":
        return change({ query: action.value })
      case "Runtime":
        return change({ runtime: action.value })
      case "Package":
        return change({ packageName: action.value, specifier: "" })
      case "Kind":
        return change({ kind: kinds.find((value) => value === action.value) ?? "All exports" })
    }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { filters, showAll, expanded }) {
    const query = filters.query.trim()
    const directory = !query && !filters.packageName && filters.kind === "All exports"
    // Count the same unit as the result list, before applying the selected runtime.
    const scope = { ...filters, runtime: "All" as const }
    const rows = directory ? filterReferenceEntries(scope) : searchReferenceSymbols(query, scope)
    const counts = new Map<string, number>([["All", rows.length]])
    const results = []
    for (const row of rows) {
      const { runtime } = "entry" in row ? row.entry : row
      counts.set(runtime, (counts.get(runtime) ?? 0) + 1)
      if (filters.runtime === "All" || runtime === filters.runtime) results.push(row)
    }
    const count = results.length
    const visible = showAll ? results : results.slice(0, previewSize)
    const unit = directory
      ? count === 1
        ? "entry point"
        : "entry points"
      : count === 1
        ? "match"
        : "matches"
    const hasMore = count > previewSize
    const reset =
      !filters.query &&
      !filters.packageName &&
      filters.kind === "All exports" &&
      filters.runtime === "All" &&
      !filters.browserSafe &&
      filters.includeAdapters
    return h.div
      .class("ref-explorer")
      .attrs({
        role: "group",
        "aria-label": "Symbol & Package Explorer",
        "data-explorable": "reference-symbol-explorer",
      })
      .children(
        controls(h, filters, expanded, counts),
        h.div.class("ref-summary").children(
          h.span
            .attr("role", "status")
            .children(
              "Showing " + (visible.length < count ? visible.length + " of " : "") + count + " " + unit,
              query && [" for ", h.code(query)],
            ),
          hasMore &&
            h.button
              .class("ref-more")
              .attrs({ type: "button", "aria-expanded": showAll ? "true" : "false" })
              .on("click", "Show")
              .children(showAll ? "Show less" : "Show all " + count),
          h.button.attr("type", "button").disabled(reset).on("click", "Reset").children("Reset"),
        ),
        h.div
          .key(JSON.stringify(filters))
          .class("ref-results")
          .attrs({ role: "region", "aria-label": directory ? "Entry points" : "Symbol and member matches" })
          .children(visible.map((row) => ("entry" in row ? symbolRow(h, row) : directoryRow(h, row)))),
      )
  },
})

export const referenceExplorer: Explorable = {
  _tag: "Explorable",
  title: "Symbol & Package Explorer",
  outcome:
    "Filter all 11 Motive packages, 51 public entry points, direct exports, and namespace members (including `Resource.orderedSettlement` and `@radiantops/motive-alchemy/client`) by runtime environment (`Universal`, `Browser`, `Node / Cluster`, `Tooling`), browser safety, package, and keyword, with copyable import lines and deep doc links.",
  render: (h, key) => ReferenceExplorer(h, { key, props: {} }),
}
