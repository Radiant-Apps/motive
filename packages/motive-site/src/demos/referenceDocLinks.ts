import { curriculum } from "../lessons/curriculum.js"

const chart = "state-modeling/chart-and-instance"
const engines = "run-and-observe/engines"
const explorer = "observability/explorer"
const migrations = "versioning-and-migrations/migrations"
const inspection = "observability/committed-inspection-and-provenance"
const resources = "resource-boundaries/overview"
const settlement = "capacity-and-settlement/expiration-and-acknowledgement#settlement-order"
const retention = "capacity-and-settlement/resource-settlement-and-retention"
const capacity = "capacity-and-settlement/contention-and-weighted-capacity"
const placement = "components/component-definitions-and-placements"
const children = "child-charts/child-charts-and-spawn"
const views = "views-and-rpc/overview"

const packages: Record<string, string> = {
  motive: chart,
  "motive/driver": "understand/determinism-canonical-ir-and-identity",
  "motive/experimental": "events-and-transitions/event-schemas",
  "motive-storage": "run-and-observe/persistence-and-recovery",
  "motive-cluster": engines,
  "motive-rpc": views,
  "motive-browser": engines,
  "motive-ui": explorer,
  "motive-ui-effect": "effect-ui/overview",
  "motive-layout-elkjs": explorer,
  "motive-workbench": explorer,
  "motive-lint": "lint/overview",
  "motive-alchemy": "deployment/overview",
}

const core: Record<string, string> = {
  State: chart,
  States: chart,
  Statechart: chart,
  "Statechart.contract": "recursive-systems/statechart-contract",
  Rules: "events-and-transitions/on",
  Guard: "events-and-transitions/guards",
  Query: "data-and-queries/queries",
  "Query.option": "data-and-queries/query-option",
  "Query.gen": "data-and-queries/query-gen",
  "Query.fn": "data-and-queries/query-fn",
  Selection: "data-and-queries/queries",
  HistoryDefault: "completion-and-history/deep-history",
  Activity: "side-effects/activities-and-invoke",
  Timer: "time/timers-and-arm",
  Retry: "supervision/retry-policies-and-exhaustion",
  Child: children,
  Send: children,
  Port: "child-charts/ports",
  Component: placement,
  Namespace: placement,
  View: views,
  Migration: migrations,
  Simulator: "run-and-observe/simulation-and-trace",
  ModelCheck: "run-and-observe/model-checking",
  StatechartEngine: engines,
  StatechartClient: engines,
  Snapshot: engines,
  Provenance: "observability/provenance-causation-and-tracing",
  Incident: "operations/incidents-and-parking",
  Resource: resources,
  ResourceLedger: resources,
  "Resource.orderedSettlement": settlement,
  "Resource.SettlementCell": settlement,
  "Resource.eraseOnAcknowledged": settlement,
  "Resource.expires": settlement,
  "Resource.retain": retention,
  "Resource.consumeOnSuccess": retention,
  "Resource.Capacity": capacity,
  "Resource.Discipline": capacity,
  "Resource.ServiceClass": capacity,
  "Resource.wait": capacity,
}
const storage: Record<string, string> = {
  Inspection: inspection,
  StatechartInspect: inspection,
  StatechartMigration: migrations,
}

export const referenceDocLinks = new Map(
  [...Object.values(packages), ...Object.values(core), ...Object.values(storage)].map((target) => {
    const [id] = target.split("#")
    const section = curriculum.find((section) => id?.startsWith(section.id + "/"))
    const page = section?.pages.find((page) => page.id === id)
    if (!section || !page) throw new Error("Unknown reference destination " + target)
    const label = page.id === "events-and-transitions/on" ? section.title : page.title
    return [target, { title: page.title, label, href: "/docs/" + target }]
  }),
)

export function docLinkFor(packageName: string, specifier: string, symbol = "", member?: string) {
  const key = specifier.slice("@radiantops/".length)
  const topics = key === "motive" ? core : key === "motive-storage" ? storage : undefined
  const target =
    (member && topics?.[symbol + "." + member]) ||
    topics?.[symbol] ||
    packages[key] ||
    packages[packageName.slice("@radiantops/".length)]!
  return referenceDocLinks.get(target)!
}

export const keywords: Record<string, string> = {
  "Resource.orderedSettlement": "tombstone out-of-order watermark settle",
  "Resource.SettlementCell": "tombstone watermark",
  connect: "websocket browser client rpc",
  SqlStatechartStorage: "sqlite postgres postgresql sql",
  IndexedDbStorage: "sharedworker offline tab",
  StatechartInspect: "outbox parked inspection",
  OpsRpc: "parked outbox",
  ChartUI: "hydration ssr",
  LayoutElkjs: "elk layout",
  analyzeChart: "oxlint",
}
