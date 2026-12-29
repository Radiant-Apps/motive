import { Simulator } from "@radiantops/motive"
import { Option } from "effect"
import { defineLesson, demonstration } from "../authoring.js"
import { action, readout, valueOf } from "../runtime.js"
import { apiReferenceData as data } from "./apiReferenceData.js"
import { chart, ImportPath, Inspect } from "./charts/imports.js"
import { SwitchChart } from "./charts/switch.js"
import { ConceptsLiveChart } from "./concepts.js"
import { simulation } from "./lab.js"
import { sources } from "./sources.js"

interface Entry {
  readonly specifier: string
  readonly stability: string
  readonly environment: string
  readonly symbols: readonly { readonly name: string; readonly kind: string }[]
}
const paths = data.packages.flatMap<Entry>((pkg) => pkg.subpaths)
const byName = new Map(paths.map((path) => [path.specifier, path]))
const choices = [
  "@radiantops/motive",
  "@radiantops/motive/driver",
  "@radiantops/motive/experimental",
  "@radiantops/motive-alchemy/client",
  "@radiantops/motive-alchemy/node",
]
const explore = simulation(
  Simulator.make(chart),
  (run) =>
    choices.map((name) =>
      action(name, name, "preset", name !== Option.getOrThrow(run.snapshot.at(ImportPath)).specifier),
    ),
  (run, specifier) => run.send(Inspect.make({ specifier })),
  (run) => {
    const entry = byName.get(Option.getOrThrow(run.snapshot.at(ImportPath)).specifier)!
    return [
      readout("Import", entry.specifier),
      readout("Environment", entry.environment),
      readout("Surface", entry.stability),
      readout("Exports", entry.symbols.length),
      readout(
        "First names",
        entry.symbols
          .slice(0, 4)
          .map((s) => s.name)
          .join(", "),
      ),
    ]
  },
)

function exportsFor(entry: Entry) {
  const groups = new Map<string, string[]>()
  for (const symbol of entry.symbols) {
    const names = groups.get(symbol.kind) ?? []
    names.push(symbol.name)
    groups.set(symbol.kind, names)
  }
  return Array.from(groups, ([kind, names]) => [entry.specifier, kind, names.join(", ")])
}

const packageDescriptions: Readonly<Record<string, string>> = {
  "@radiantops/motive-ui": "Renderer-neutral diagram read-model, layout, and Workbench contracts.",
  "@radiantops/motive-workbench":
    "Interactive state machine diagram, timeline scrubber, inspector, and simulation fork components.",
  "@radiantops/motive-lint":
    "Style checks and optional diagnostics for state machines, with Oxlint presets and a CLI.",
  "@radiantops/motive-alchemy":
    "Effect Layer deployment adapters and turnkey durable Node host built on Alchemy.",
}

export const reference = defineLesson({
  id: "reference/overview",
  title: "Reference",
  examplePrefix: "reference",
  deck: "Look up exported symbols, check browser vs. server compatibility, and pick the right subpath import.",
  summary:
    data.packageCount +
    " packages, " +
    data.subpathCount +
    " entry points (including driver and experimental subpaths), and " +
    data.symbolCount +
    " named exports.",
  keywords: ["API", "exports", "environment", "entry points"],
  symbols: [...new Set(paths.flatMap((entry) => [entry.specifier, ...entry.symbols.map((s) => s.name)]))],
  diagnostics: [],
  applicationsHeading: "API quick links",
  applications: [
    {
      eyebrow: "@radiantops/motive · core",
      title: "Statechart.make",
      body: "Compile one chart definition for multiple independent instances.",
      href: "/docs/state-modeling/chart-and-instance",
    },
    {
      eyebrow: "@radiantops/motive · queries",
      title: "Query.option",
      body: "Read fields from a state that may be inactive.",
      href: "/docs/data-and-queries/query-option",
    },
    {
      eyebrow: "@radiantops/motive · ports",
      title: "Port.make",
      body: "Group related Activities and outbound emits under one binding.",
      href: "/docs/child-charts/ports",
    },
    {
      eyebrow: "@radiantops/motive · views",
      title: "View.make",
      body: "Expose authorized projections and confirm writes with causal reads.",
      href: "/docs/views-and-rpc/overview",
    },
    {
      eyebrow: "@radiantops/motive · testing",
      title: "Simulator.make",
      body: "Run one path with virtual time and no handlers.",
      href: "/docs/run-and-observe/simulation-and-trace",
    },
    {
      eyebrow: "@radiantops/motive · testing",
      title: "ModelCheck.explore",
      body: "Explore reachable states within your inputs and search limits and return a replayable counterexample.",
      href: "/docs/run-and-observe/model-checking",
    },
    {
      eyebrow: "@radiantops/motive-ui-effect",
      title: "ChartUI",
      body: "Bind Motive selections and commands into Effect UI components.",
      href: "/docs/effect-ui/overview",
    },
    {
      eyebrow: "@radiantops/motive-alchemy",
      title: "Alchemy.make",
      body: "Wire storage, HTTP/WebSocket serving, and deployment targets.",
      href: "/docs/deployment/overview",
    },
  ],
  beats: [
    {
      ...demonstration(SwitchChart, ConceptsLiveChart),
      source: sources.switch,
      focus: ["const lit", "View.make"],
      title: "From package imports to a running View",
      body: "Import `Statechart`, `Query`, and `View` from `@radiantops/motive`. Click `Toggle` to send a command through `View` and inspect `View · lit` alongside the active state.",
    },
    {
      ...demonstration(chart, explore),
      source: sources.imports,
      focus: ["on(Inspect)"],
      title: "Inspect entry points by runtime environment",
      body: "Switch between `@radiantops/motive-alchemy/client`, `@radiantops/motive-alchemy/node`, `/driver`, and `/experimental` to check browser compatibility, stability surface, and exported symbols.",
    },
  ],
  proseSections: [
    {
      id: "entry-points",
      heading: "Imports by environment and stability",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Import application APIs from `@radiantops/motive`. Engine implementers use `/driver`, opt-in experimental APIs live under `/experimental`, and browser bundles should import `@radiantops/motive-alchemy/client` rather than server host entry points.",
        },
        {
          _tag: "Table",
          headers: ["Import", "Environment", "Surface", "Exports"],
          rows: paths.map((p) => [p.specifier, p.environment, p.stability, String(p.symbols.length)]),
        },
        {
          _tag: "Paragraph",
          text: "Each count lists direct TypeScript exports (values, types, and re-exports), counting namespace exports once (e.g. `Statechart` includes `Statechart.make`). CLI binaries declare zero library exports.",
        },
      ],
    },
    ...data.packages.map((pkg) => ({
      id: pkg.name.slice("@radiantops/".length),
      heading: pkg.name + " · " + pkg.version,
      blocks: [
        { _tag: "Paragraph" as const, text: packageDescriptions[pkg.name] ?? pkg.description },
        {
          _tag: "Table" as const,
          headers: ["Import", "Kind", "Exported names"],
          rows: pkg.subpaths.flatMap(exportsFor),
        },
      ],
    })),
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Toggle` to send a command through the `View`.",
      expected: "`View · lit` is `true` and `On` is active.",
      check: (s) => s.activePaths.includes("On") && valueOf(s, "View · lit") === "true",
    },
    {
      beatId: "beat-2",
      prompt: "Select the browser-safe Alchemy entry point.",
      expected: "`Import` is `@radiantops/motive-alchemy/client`.",
      check: (s) => valueOf(s, "Import") === "@radiantops/motive-alchemy/client",
    },
  ],
})
