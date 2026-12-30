import type { CurriculumGroupId } from "../contracts.js"

function section<const Id extends string>(
  group: CurriculumGroupId,
  id: Id,
  title: string,
  entries: ReadonlyArray<readonly [string, string, string?]>,
) {
  const pages = entries.map(([key, name, slug = key]) => ({ id: id + "/" + key, slug, title: name }))
  return { group, id, title, pages, landing: pages[0]!.id }
}

// Keep the standalone PackingList, checkout and timer programs in their original curriculum position in both pickers.
export const inLessonOrder = (example: { readonly lessonId?: string; readonly beatId?: string }) =>
  !!example.beatId ||
  example.lessonId === "data-and-queries/data-and-facets" ||
  example.lessonId === "actions/raise" ||
  example.lessonId === "time/timers-and-arm"

export const curriculum = [
  section("core", "start", "Start", [
    ["getting-started", "Getting Started"],
    ["crash-course", "Crash Course"],
  ]),
  section("core", "state-modeling", "State Modeling", [
    ["chart-and-instance", "State Machines & Instances"],
    ["atomic-states", "Atomic States"],
    ["compound-states", "Compound States"],
    ["parallel-states", "Parallel States"],
  ]),
  section("core", "data-and-queries", "Data & Queries", [
    ["data-and-facets", "Data & Facets"],
    ["queries", "Queries"],
    ["query-gen", "Query.gen"],
    ["query-option", "Typestate Queries"],
    ["query-fn", "Query.fn"],
    ["composing-queries", "Composing Queries"],
  ]),
  section("core", "completion-and-history", "Completion & History", [
    ["done", "Done"],
    ["error", "Error"],
    ["shallow-history", "Shallow History"],
    ["deep-history", "Deep History"],
  ]),
  section("core", "events-and-transitions", "Events & Transitions", [
    ["event-schemas", "Event Schemas"],
    ["on", "on"],
    ["guards", "Guards"],
    ["match", "match"],
    ["targetless-on", "Targetless on"],
    ["always", "always"],
    ["internal-descendant-transitions", "Internal Descendant Transitions"],
    ["reenter", ".reenter"],
  ]),
  section("core", "actions", "Actions", [
    ["entry", "entry"],
    ["exit", "exit"],
    ["update", ".update"],
    ["raise", ".raise"],
  ]),
  section("core", "side-effects", "Side Effects", [
    ["emit", ".emit"],
    ["activities-and-invoke", "Activities & invoke"],
    ["activity-done", "Activity.Done"],
    ["activity-error", "Activity.Error"],
  ]),
  section("core", "time", "Time", [
    ["timers-and-arm", "Timers and arm"],
    ["timer-inputs", "Timer inputs"],
    ["timer-done", "Timer.Done"],
    ["named-timer-occurrences", "Named Timer occurrences"],
    ["restart-and-cancel", ".restart and .cancel"],
  ]),
  section("composition", "child-charts", "Child Charts", [
    ["child-charts-and-spawn", "Child charts and spawn"],
    ["child-inputs-and-lifecycle", "Child inputs and lifecycle"],
    ["child-done", "Child.Done"],
    ["child-error", "Child.Error"],
    ["child-mail-and-send", "Child mail and .send()"],
    ["child-emissions", "Child emissions"],
    ["ports", "Ports"],
  ]),
  section("composition", "supervision", "Supervision", [
    ["modeled-error-and-defect", "Modeled Error and Defect"],
    ["activity-defect", "Activity.Defect"],
    ["child-defect", "Child.Defect"],
    ["causes-and-defect-channels", "Causes and Defect Channels"],
    ["retry-policies-and-exhaustion", "Retry Policies and Exhaustion"],
    ["required-and-optional-defect-dispositions", "Required Outcomes and Optional Supervision"],
  ]),
  section("composition", "multiplicity", "Multiplicity", [
    ["named-occurrences", "Named Occurrences with .as"],
    ["fixed-families", "Fixed Families with .batch"],
    ["dynamic-families", "Dynamic Families with .each"],
    ["keys-and-incarnation-identity", "Keys and Incarnation Identity"],
    ["membership-epochs", "Membership Epochs"],
    ["member-outcomes-and-aggregate-barriers", "Member Outcomes and Aggregate Barriers"],
    ["dynamic-family-views", "Dynamic Family Views"],
  ]),
  section("composition", "resource-boundaries", "Resource Boundaries", [
    ["overview", "Resource Boundaries"],
    ["confidential-and-external-data", "Confidential & External Data"],
    ["durable-keys-and-resource-input", "Durable Keys and Resource.Input"],
    ["scoped-acquisition-and-release", "Scoped Acquisition & Release"],
    ["durable-publication-with-resource-output", "Durable Publication with Resource.Output"],
    ["providers-and-requirement-closure", "Providers and Requirement Closure"],
    ["delegating-resource-authority-with-attenuation", "Delegating Resource Authority with Attenuation"],
  ]),
  section("composition", "capacity-and-settlement", "Capacity & Settlement", [
    ["contention-and-weighted-capacity", "Contention and Weighted Capacity"],
    ["resource-settlement-and-retention", "Resource Settlement and Retention"],
    ["expiration-and-acknowledgement", "Expiration and Acknowledgement"],
  ]),
  section("composition", "recursive-systems", "Recursive Systems", [
    ["overview", "Recursive Systems"],
    ["statechart-contract", "Statechart.contract"],
    ["depth-and-recursion-queries", "Depth & Recursion Queries"],
    ["child-lifecycle-and-restart", "Child Lifecycle & Restart"],
    ["mutually-recursive-groups", "Mutually Recursive Groups"],
    ["recursive-resource-propagation", "Recursive Resource Propagation"],
  ]),
  section("composition", "components", "Components", [
    ["component-definitions-and-placements", "Component Definitions and Placements"],
    ["repeated-placements-and-occurrence-identity", "Repeated Placements and Occurrence Identity"],
    ["parameterized-component-factories", "Parameterized Component Factories"],
    ["parameterization-safety-and-identity", "Parameterization Safety and Identity"],
  ]),
  section("runtime", "run-and-observe", "Run & Observe", [
    ["overview", "Run & Observe"],
    ["engines", "Engines"],
    ["choose-an-engine", "Choose an Engine"],
    ["persistence-and-recovery", "Persistence & Recovery"],
    ["client-reads-and-timeline", "Client Reads & Timeline"],
    ["selections-and-perspectives", "Selections & Perspectives"],
    ["simulation-and-trace", "Simulation & Trace"],
    ["virtual-time", "Virtual Time"],
    ["activity-and-child-outcomes", "Activity & Child Outcomes"],
    ["model-checking", "Model Checking"],
  ]),
  section("runtime", "observability", "Observability", [
    ["overview", "Observability"],
    ["committed-inspection-and-provenance", "Committed Inspection & Provenance"],
    ["inspect-an-instance", "Inspect an Instance"],
    ["provenance-causation-and-tracing", "Provenance, Causation & Tracing"],
    ["explorer", "Explorer"],
  ]),
  section("runtime", "operations", "Operations", [
    ["overview", "Operations"],
    ["incidents-and-parking", "Incidents & Parking"],
  ]),
  section("runtime", "versioning-and-migrations", "Versioning & Migrations", [
    ["overview", "Versioning & Migrations"],
    ["migrations", "Migrations"],
  ]),
  section("runtime", "understand", "Understand", [
    ["concepts", "Core Concepts", "core-concepts"],
    ["introduction", "Introduction"],
    ["honest-comparison", "Comparing Motive, Effect & XState"],
    ["macrostep", "Macrosteps and Microsteps"],
    ["macrosteps-and-atomic-publication", "Atomic Publication and Rollback"],
    ["events-selection-and-refusal", "Events, Selection, and Refusal"],
    ["state-topology-and-history", "State Topology and History"],
    ["completion-and-terminal-lifecycle", "Completion and Terminal Lifecycle"],
    ["determinism-canonical-ir-and-identity", "Determinism, Canonical Form, and Identity"],
    ["testing-simulation-and-conformance", "Testing, Simulation, and Conformance"],
    ["laws", "Diagnostics"],
    ["scxml-conformance", "SCXML Conformance"],
  ]),
  section("runtime", "recipes", "Recipes", [
    ["overview", "Recipes"],
    ["build-a-machine", "Example Gallery"],
    ["nested-routing", "Nested Routing"],
  ]),
  section("runtime", "reference", "Reference", [["overview", "Reference"]]),
  section("platform", "views-and-rpc", "Views & RPC", [["overview", "Views & RPC"]]),
  section("platform", "effect-ui", "Effect UI & ChartUI", [["overview", "Effect UI & ChartUI"]]),
  section("platform", "deployment", "Infrastructure as Effects", [
    ["overview", "Infrastructure as Effects"],
  ]),
  section("platform", "lint", "Chart Style & Linting", [["overview", "Chart Style & Linting"]]),
]

// Stable publication IDs also serve as aliases for renamed lesson slugs.
export function lessonId({ section, slug }: { readonly section: string; readonly slug: string }) {
  if (section === "events-and-transitions" && slug === "raise") return "actions/raise"
  return (
    curriculum.find((s) => s.id === section)?.pages.find((p) => p.slug === slug)?.id ?? section + "/" + slug
  )
}
