import {
  referenceExplorer,
  referencePackages,
  type Entry,
  type ExportName,
  referenceCode,
  safetyLabel,
} from "../../demos/ReferenceExplorer.js"
import { defineLesson } from "../authoring.js"
import { apiReferenceData as data } from "./apiReferenceData.js"

const paths = referencePackages.flatMap((pkg) => pkg.subpaths)
const code = (value: string) => "`" + value + "`"

const version = referencePackages[0]!.version
const nextCount = paths.flatMap((entry) => entry.symbols).filter((symbol) => symbol.availableAfter).length
const published = data.symbolCount - nextCount
const totals = nextCount
  ? published + " direct exports in " + version + ", " + nextCount + " unreleased"
  : published + " direct exports"
const kindOrder = ["namespace", "function", "class", "value", "enum", "interface", "type"]

function exportsFor(entry: Entry) {
  const rows: string[][] = []
  function group(kind: string, symbols: readonly ExportName[]) {
    const current = symbols.filter((symbol) => !symbol.availableAfter && symbol.deprecated === undefined)
    if (current.length) rows.push([kind, current.map((s) => code(s.name)).join(", ")])
    for (const symbol of symbols) {
      if (symbol.availableAfter) rows.push([kind, code(symbol.name) + " " + code("Next")])
      if (symbol.deprecated !== undefined)
        rows.push([kind, [code(symbol.name), code("Deprecated"), symbol.deprecated].join(" ")])
    }
  }
  for (const kind of kindOrder)
    group(
      kind,
      entry.symbols.filter((symbol) => symbol.kind === kind),
    )
  // Include the whole namespace index in the static page and in llms-full.txt.
  for (const symbol of entry.symbols)
    if (symbol.members?.length) group(code(symbol.name) + " members", symbol.members)
  if (!entry.symbols.length) rows.push(["CLI", code("pnpm exec motive-lint src")])
  return {
    _tag: "Table" as const,
    caption: code(entry.specifier) + " " + entry.runtime + " " + code(safetyLabel(entry)),
    renderCode: referenceCode,
    headers: ["Kind", "Exported names"],
    rows,
  }
}

const packageDescriptions: Readonly<Record<string, string>> = {
  "@radiantops/motive":
    "Core state machine definitions, typestate queries, Resources (including `Resource.orderedSettlement`), Views, migrations, deterministic simulation, model checking, and the in-memory engine. Browser-safe across all three subpaths. See [State Machines & Instances](/docs/state-modeling/chart-and-instance), [Typestate Queries](/docs/data-and-queries/query-option), [Resource Boundaries](/docs/resource-boundaries/overview), [Expiration and Acknowledgement](/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order), and [Simulation & Trace](/docs/run-and-observe/simulation-and-trace).",
  "@radiantops/motive-storage":
    "Durable SQLite and PostgreSQL 18.4 storage (`SqlStatechartStorage`), read-only inspection (`StatechartInspect`), provider fencing (`ProviderFence`, `CurrentGrant`), tree migrations (`StatechartMigration`), and purging (`Purge`). Node-only. See [Persistence & Recovery](/docs/run-and-observe/persistence-and-recovery), [Committed Inspection & Provenance](/docs/observability/committed-inspection-and-provenance), and [Migrations](/docs/versioning-and-migrations/migrations).",
  "@radiantops/motive-cluster":
    "Durable Effect Cluster engine (`ClusterStatechartEngine`), timely SQL deadline wakeup (`TimelySqlMessageStorage`), startup readiness (`RecoveryReadiness`), and clustered migrations (`ClusterMigration`). Node and Cluster only. See [Engines](/docs/run-and-observe/engines) and [Incidents & Parking](/docs/operations/incidents-and-parking).",
  "@radiantops/motive-rpc":
    "Effect RPC groups (`ViewRpc`, `InspectRpc`, `OpsRpc`), the `AccessDenied` tagged error class for authorization refusals, and optional unary JSON HTTP routes (`@radiantops/motive-rpc/http`). Zero `node:*` imports; shared by clients and servers. See [Views & RPC](/docs/views-and-rpc/overview).",
  "@radiantops/motive-browser":
    "Resident SharedWorker engine (`BrowserStatechartEngine`, `runResident`), IndexedDB storage (`IndexedDbStorage`, `IndexedDbStore`), multi-tab client bridge (`BrowserStatechartClient`, `layerResident`), browser inspection, and migrations. Browser-safe; requires SharedWorker, Web Locks, and IndexedDB. See [Engines](/docs/run-and-observe/engines) and [Committed Inspection & Provenance](/docs/observability/committed-inspection-and-provenance).",
  "@radiantops/motive-ui":
    "Renderer-neutral read models (`ReadModel`), semantic diagram indexing (`DiagramModel`), layout contracts (`Layout`), transition label formatting (`TransitionLabel`), and the Workbench state machine (`WorkbenchChart`, `Command`, `WorkbenchFact`). Browser-safe and SSR-safe. See [Explorer](/docs/observability/explorer).",
  "@radiantops/motive-ui-effect":
    "Effect UI bindings (`ChartUI`, `fromClient`, `fromView`) for live selections, commands, and SSR hydration, plus a Vitest/happy-dom test bridge under `@radiantops/motive-ui-effect/testing` (`TestHost`, `Scene`, `Play`, `Story`, `Locator`, `expectSend`). Root entry is browser-safe and SSR-safe; `/testing` is for test runs. See [Effect UI & ChartUI](/docs/effect-ui/overview).",
  "@radiantops/motive-layout-elkjs":
    "ELK graph layout provider (`LayoutElkjs.layer`, `LayoutElkjs.layerWith`) running inside a browser module worker for `@radiantops/motive-ui/Layout`. Browser-safe. See [Explorer](/docs/observability/explorer).",
  "@radiantops/motive-workbench":
    "Interactive Effect UI components for state machine diagrams (`Diagram`), timeline scrubbing and simulation forks (`Scrubber`), step and snapshot inspection (`Inspector`), event controls (`Controls`), OKLCH theming (`Theme`), and the full `Workbench` shell. Browser-safe and SSR-safe. See [Explorer](/docs/observability/explorer).",
  "@radiantops/motive-lint":
    "Chart style analyzer, Oxlint presets (`recommended`, `application`, `migration`), Oxlint JS plugin (`/oxlint`), safe codemods (`/fix`), and the `motive-lint` CLI (`/cli`). Import `@radiantops/motive-lint/graph` (`analyzeChart`) for browser-safe graph advisories; keep all other subpaths in Node tooling. See [Chart Style & Linting](/docs/lint/overview).",
  "@radiantops/motive-alchemy":
    "Portable deployment descriptors (`make`, `expose`), a typed browser client, a turnkey Node host, and Alchemy v2 infrastructure layers for local, Docker, cloud, database, and sandbox targets. Keep browser imports to the root entry, `/contracts`, and `/client`; all host and provider subpaths below are server-only. See [Infrastructure as Effects](/docs/deployment/overview).",
}

export const reference = defineLesson({
  id: "reference/overview",
  title: "Reference",
  examplePrefix: "reference",
  pageLayout: "hub",
  deck: "Look up any Motive package, subpath import, runtime boundary, or exported symbol, and jump straight to its topic guide.",
  summary: `${data.packageCount} published packages, ${data.subpathCount} public entry points, ${totals}, and ${data.memberCount} indexed namespace members across Universal, Browser, Node / Cluster, and Tooling runtimes.`,
  keywords: [
    "API",
    "exports",
    "imports",
    "subpaths",
    "browser-safe",
    "runtime",
    "packages",
    "orderedSettlement",
  ],
  symbols: [
    ...new Set([
      ...paths.flatMap((entry) => [entry.specifier, ...entry.symbols.map((s) => s.name)]),
      "Resource.orderedSettlement",
      "Resource.SettlementCell",
      "Statechart.make",
      "Statechart.contract",
      "Query.option",
      "View.make",
      "Simulator.make",
      "Simulator.fromSnapshot",
      "ModelCheck.explore",
      "ChartUI.view",
      "ChartUI.mounted",
    ]),
  ],
  diagnostics: [],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "explorer",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: `${data.packageCount} packages · ${data.subpathCount} entry points · ${nextCount ? totals : version + " · " + totals}`,
        },
        referenceExplorer,
      ],
    },
    {
      id: "runtime-boundaries",
      heading: "Browser-safe vs. Node-only boundaries",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Browser-safe packages and subpaths ship with zero `node:*` built-ins, Node core modules, or server deployment imports. Split imports along these boundaries so browser bundles never pull in SQL drivers, Effect Cluster runners, test harnesses, or cloud deployment tooling.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`@radiantops/motive-ui-effect`",
              detail: "Use the root entry in browsers and SSR. Reserve `/testing` for Vitest.",
            },
            {
              lead: "`@radiantops/motive-alchemy`",
              detail:
                "Browsers can import the root, `/contracts`, and `/client`. Keep all other subpaths on the server.",
            },
            {
              lead: "`@radiantops/motive-lint`",
              detail: "Only `/graph` is browser-safe. Use the root and other subpaths in Node tooling.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["Runtime", "Browser-safe", "Packages & subpaths", "Owning topic"],
          rows: [
            [
              "`Universal`",
              "Yes",
              "`@radiantops/motive` (`.`, `/driver`, `/experimental`), `@radiantops/motive-rpc` (`.`, `/http`), `@radiantops/motive-ui` (all subpaths), `@radiantops/motive-ui-effect` (`.`), `@radiantops/motive-workbench` (all subpaths), `@radiantops/motive-lint/graph`, `@radiantops/motive-alchemy` (`.`, `/contracts`, `/client`)",
              "[Choose an Engine](/docs/run-and-observe/choose-an-engine)",
            ],
            [
              "`Browser`",
              "Yes",
              "`@radiantops/motive-browser`, `@radiantops/motive-layout-elkjs` (`.`, `/LayoutElkjs`)",
              "[Engines](/docs/run-and-observe/engines)",
            ],
            [
              "`Node / Cluster`",
              "No (Node-only)",
              "`@radiantops/motive-storage`, `@radiantops/motive-cluster`, `@radiantops/motive-alchemy` (`/node`, `/platform`, `/database`, `/workbench`, `/local`, `/docker`, `/aws`, `/fly`, `/neon`, `/sandbox`, `/cloudflare`)",
              "[Infrastructure as Effects](/docs/deployment/overview)",
            ],
            [
              "`Tooling`",
              "No (Node CLI & test host)",
              "`@radiantops/motive-lint` (`.`, `/cli`, `/config`, `/fix`, `/oxlint`, `/style`), `@radiantops/motive-ui-effect/testing`",
              "[Chart Style & Linting](/docs/lint/overview)",
            ],
          ],
        },
      ],
    },
    {
      id: "core-subpaths",
      heading: "Core subpaths, stability, and namespace exports",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Application code imports from `@radiantops/motive`. That single root entry exposes state definitions (`State`, `States`, `Rules`, `Statechart`, `HistoryDefault`), typestate reads (`Query`, `Guard`, `Selection`), scoped work and external boundaries (`Activity`, `Timer`, `Retry`, `Resource`, `ResourceLedger`, `Port`, `Child`, `Send`, `Component`), projections (`View`), upgrades (`Migration`), verification (`Simulator`, `ModelCheck`), and the in-memory runtime (`StatechartEngine`, `StatechartClient`).",
        },
        {
          _tag: "Paragraph",
          text: "Two non-default subpaths on `@radiantops/motive` carry narrower stability promises. `@radiantops/motive/driver` exports low-level engine and storage contracts (`Engine`, `Kernel`, `Checkpoint`, `Deadline`, `Delivery`, `Publication`, `ResourceProtocol`, `ResourceScheduling`, `RetryJournal`, `Inspection`, `SemanticComparison`, `compile`, `makeMemory`) for runtime implementers. `@radiantops/motive/experimental` exports opt-in syntax helpers (`event`, `infer`, `internal`). Private `./internal` subpaths on runtime packages exist only for cross-package wiring and are excluded from the public API.",
        },
        {
          _tag: "Paragraph",
          text: 'Most core helpers live on namespace exports rather than flat top-level functions. For example, `import { Resource } from "@radiantops/motive"` provides `Resource.make`, `Resource.wait`, `Resource.retain`, `Resource.consumeOnSuccess`, `Resource.eraseOnAcknowledged`, `Resource.expires`, and `Resource.orderedSettlement`. When an external store handles out-of-order `settle` calls, pass your persisted `Resource.SettlementCell` and incoming settlement to `Resource.orderedSettlement(current, operation, publish)` inside a transaction so replays return the existing cell unchanged and `Deleted` tombstones prevent stale `Publish` calls from resurrecting removed keys; see [Expiration and Acknowledgement](/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order) for the full SQL and transactional pattern.',
        },
        {
          _tag: "Paragraph",
          text: "The same namespace layout holds across `Statechart` (`make`, `contract`, `named`, `id`), `Query` (`gen`, `fn`, `option`, `substate`, `substates`, `each`, `event`), `View` (`make`), `Simulator` (`make`, `fromSnapshot`), `ModelCheck` (`explore`), and `ChartUI` (`view`, `mounted`). Typing either the qualified name (`Resource.orderedSettlement`) or the bare member name (`orderedSettlement`) in the explorer above resolves directly to the parent namespace import.",
        },
      ],
    },
    ...referencePackages.map((pkg) => ({
      id: pkg.name.slice("@radiantops/".length),
      heading: pkg.name + " (" + pkg.version + ")",
      blocks: [
        { _tag: "Paragraph" as const, text: packageDescriptions[pkg.name]! },
        ...pkg.subpaths.map(exportsFor),
      ],
    })),
  ],
})
