import { Statechart, issues } from "@radiantops/motive"
import { Option } from "effect"
import { expect, it } from "vitest"
import { searchSite } from "../src/components/CommandPalette.js"
import { SiteRoute, type SiteCatalog } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex, type SearchEntry } from "../src/search/index.js"
import { querySearchIndex } from "../src/search/query.js"
import { getStaticRoutes } from "../src/server/render.js"

// An independent release inventory. A missing publication must fail even if
// every menu, generated file and compiled program still agrees with the registry.
const sections = [
  "start",
  "state-modeling",
  "data-and-queries",
  "completion-and-history",
  "events-and-transitions",
  "actions",
  "side-effects",
  "time",
  "child-charts",
  "supervision",
  "multiplicity",
  "resource-boundaries",
  "capacity-and-settlement",
  "recursive-systems",
  "components",
  "run-and-observe",
  "observability",
  "operations",
  "versioning-and-migrations",
  "understand",
  "recipes",
  "reference",
  "views-and-rpc",
  "effect-ui",
  "deployment",
  "lint",
]
// The Playground prefix defaults to the lesson slug.
const published: readonly (readonly [string, number, string?])[] = [
  ["start/getting-started", 12, "call"],
  ["start/crash-course", 5, "checkout"],
  ["state-modeling/chart-and-instance", 0],
  ["state-modeling/atomic-states", 0],
  ["state-modeling/compound-states", 3],
  ["state-modeling/parallel-states", 3],
  ["data-and-queries/data-and-facets", 0],
  ["data-and-queries/queries", 0],
  ["data-and-queries/query-gen", 0],
  ["data-and-queries/query-option", 0],
  ["data-and-queries/query-fn", 0],
  ["data-and-queries/composing-queries", 0],
  ["completion-and-history/done", 3],
  ["completion-and-history/error", 0],
  ["completion-and-history/shallow-history", 2],
  ["completion-and-history/deep-history", 2],
  ["events-and-transitions/event-schemas", 0],
  ["events-and-transitions/on", 0],
  ["events-and-transitions/guards", 0],
  ["events-and-transitions/match", 0],
  ["events-and-transitions/targetless-on", 2],
  ["events-and-transitions/always", 3],
  ["events-and-transitions/internal-descendant-transitions", 0],
  ["events-and-transitions/reenter", 2],
  ["actions/entry", 0],
  ["actions/exit", 0],
  ["actions/update", 0],
  ["actions/raise", 3],
  ["side-effects/emit", 0],
  ["side-effects/activities-and-invoke", 0],
  ["side-effects/activity-done", 0],
  ["side-effects/activity-error", 0],
  ["time/timers-and-arm", 0],
  ["time/timer-inputs", 2],
  ["time/timer-done", 0],
  ["time/named-timer-occurrences", 0],
  ["time/restart-and-cancel", 2],
  ["child-charts/child-charts-and-spawn", 0],
  ["child-charts/child-inputs-and-lifecycle", 2],
  ["child-charts/child-done", 2],
  ["child-charts/child-error", 2],
  ["child-charts/child-mail-and-send", 0],
  ["child-charts/child-emissions", 0],
  ["child-charts/ports", 0],
  ["supervision/modeled-error-and-defect", 0],
  ["supervision/activity-defect", 2],
  ["supervision/child-defect", 0],
  ["supervision/causes-and-defect-channels", 0],
  ["supervision/retry-policies-and-exhaustion", 0],
  ["supervision/required-and-optional-defect-dispositions", 0],
  ["multiplicity/named-occurrences", 0],
  ["multiplicity/fixed-families", 0],
  ["multiplicity/dynamic-families", 0],
  ["multiplicity/keys-and-incarnation-identity", 3],
  ["multiplicity/membership-epochs", 2],
  ["multiplicity/member-outcomes-and-aggregate-barriers", 3],
  ["multiplicity/dynamic-family-views", 2],
  ["resource-boundaries/overview", 0],
  ["resource-boundaries/confidential-and-external-data", 0],
  ["resource-boundaries/durable-keys-and-resource-input", 0],
  ["resource-boundaries/scoped-acquisition-and-release", 0],
  ["resource-boundaries/durable-publication-with-resource-output", 3],
  ["resource-boundaries/providers-and-requirement-closure", 0],
  ["resource-boundaries/delegating-resource-authority-with-attenuation", 0],
  ["capacity-and-settlement/contention-and-weighted-capacity", 0],
  ["capacity-and-settlement/resource-settlement-and-retention", 0],
  ["capacity-and-settlement/expiration-and-acknowledgement", 4],
  ["recursive-systems/overview", 0],
  ["recursive-systems/statechart-contract", 0],
  ["recursive-systems/depth-and-recursion-queries", 0],
  ["recursive-systems/child-lifecycle-and-restart", 3],
  ["recursive-systems/mutually-recursive-groups", 0],
  ["recursive-systems/recursive-resource-propagation", 0],
  ["components/component-definitions-and-placements", 3],
  ["components/repeated-placements-and-occurrence-identity", 3],
  ["components/parameterized-component-factories", 0],
  ["components/parameterization-safety-and-identity", 0],
  ["run-and-observe/overview", 0],
  ["run-and-observe/engines", 0],
  ["run-and-observe/choose-an-engine", 0],
  ["run-and-observe/persistence-and-recovery", 0],
  ["run-and-observe/client-reads-and-timeline", 0],
  ["run-and-observe/selections-and-perspectives", 3],
  ["run-and-observe/simulation-and-trace", 0],
  ["run-and-observe/virtual-time", 3],
  ["run-and-observe/activity-and-child-outcomes", 0],
  ["run-and-observe/model-checking", 5],
  ["observability/overview", 0],
  ["observability/committed-inspection-and-provenance", 0],
  ["observability/inspect-an-instance", 0],
  ["observability/provenance-causation-and-tracing", 0],
  ["observability/explorer", 0],
  ["operations/overview", 0],
  ["operations/incidents-and-parking", 0],
  ["versioning-and-migrations/overview", 0],
  ["versioning-and-migrations/migrations", 0],
  ["understand/concepts", 0],
  ["understand/introduction", 0],
  ["understand/honest-comparison", 0],
  ["understand/macrostep", 2],
  ["understand/macrosteps-and-atomic-publication", 3],
  ["understand/events-selection-and-refusal", 0],
  ["understand/state-topology-and-history", 0],
  ["understand/completion-and-terminal-lifecycle", 0],
  ["understand/determinism-canonical-ir-and-identity", 0],
  ["understand/testing-simulation-and-conformance", 0],
  ["understand/laws", 0],
  ["understand/scxml-conformance", 0],
  ["recipes/overview", 0],
  ["recipes/build-a-machine", 0],
  ["recipes/nested-routing", 0],
  ["reference/overview", 0],
  ["views-and-rpc/overview", 0],
  ["effect-ui/overview", 0],
  ["deployment/overview", 0],
  ["lint/overview", 0],
]
const builtins = [
  "call",
  "checkout",
  "keypad-guard",
  "ticket",
  "strict-read",
  "stuck-order",
  "alchemy-host",
]
const programIds = [
  ...builtins,
  "recovery-readiness-01",
  "migration-commit-01",
  "review-01",
  "review-02",
  "error-01",
  "error-02",
  "error-03",
  "event-schemas-01",
  "event-schemas-02",
  "keypad-01",
  "keypad-02",
  "keypad-03",
  "exit-01",
  "exit-02",
  "update-01",
  "update-02",
  "update-03",
  "emit-01",
  "emit-02",
  "named-timer-occurrences-01",
  "named-timer-occurrences-02",
  "child-mail-and-send-01",
  "child-mail-and-send-02",
  "child-mail-and-send-03",
  "child-emissions-01",
  "child-emissions-02",
  "ports-03",
  "causes-and-defect-channels-01",
  "causes-and-defect-channels-02",
  "resource-boundaries-01",
  "confidential-and-external-data-01",
  "confidential-and-external-data-02",
  "confidential-and-external-data-03",
  "durable-keys-and-resource-input-01",
  "durable-keys-and-resource-input-02",
  "draft-01",
  "draft-02",
  "draft-03",
  "providers-and-requirement-closure-01",
  "providers-and-requirement-closure-02",
  "providers-and-requirement-closure-03",
  "delegating-resource-authority-with-attenuation-01",
  "delegating-resource-authority-with-attenuation-02",
  "delegating-resource-authority-with-attenuation-03",
  "resource-settlement-and-retention-01",
  "resource-settlement-and-retention-02",
  "resource-settlement-and-retention-03",
  "parameterization-safety-and-identity-01",
  "parameterization-safety-and-identity-02",
  "parameterization-safety-and-identity-03",
  "parameterization-safety-and-identity-04",
  "engines-01",
  "engines-02",
  "engines-03",
  "choose-an-engine-01",
  "approval-01",
  "approval-02",
  "client-reads-and-timeline-01",
  "client-reads-and-timeline-02",
  "client-reads-and-timeline-03",
  "simulation-and-trace-01",
  "simulation-and-trace-02",
  "simulation-and-trace-03",
  "activity-and-child-outcomes-01",
  "activity-and-child-outcomes-02",
  "activity-and-child-outcomes-03",
  "provenance-causation-and-tracing-01",
  "provenance-causation-and-tracing-02",
  "provenance-causation-and-tracing-03",
  "account-01",
  "account-02",
  "account-03",
  "state-topology-and-history-01",
  "state-topology-and-history-02",
  "completion-and-terminal-lifecycle-01",
  "completion-and-terminal-lifecycle-02",
  "completion-and-terminal-lifecycle-03",
  "completion-and-terminal-lifecycle-04",
  "recipes-01",
  ...published.flatMap(([id, count, prefix = id.split("/")[1]]) =>
    Array.from(
      { length: id === "data-and-queries/data-and-facets" || id === "time/timers-and-arm" ? 3 : count },
      (_, i) => prefix + "-" + String(i + 1).padStart(2, "0"),
    ),
  ),
]
const catalog = createSiteCatalog()
const routes = getStaticRoutes(catalog)
function canonical(id: string) {
  const lesson = catalog.getLesson(id)!
  return "/docs/" + lesson.sectionId + "/" + lesson.slug
}
const index = buildSearchIndex(catalog)

function coverage(site: SiteCatalog) {
  for (const section of sections)
    if (!site.curriculum.some(({ id }) => id === section)) throw new Error("Missing section " + section)
  for (const [id, count] of published) {
    const lesson = site.lessons.find((entry) => entry.id === id)
    if (!lesson || lesson.beats.length !== count) throw new Error("Incomplete lesson " + id)
    for (const beat of lesson.beats) {
      const program = site.getPlaygroundExample(beat.playgroundExampleId)
      if (
        !program ||
        program.lessonId !== id ||
        program.beatId !== beat.id ||
        !beat.sourceCode.trim() ||
        !program.sourceCode.includes(beat.sourceCode)
      )
        throw new Error("Detached program " + beat.playgroundExampleId)
    }
  }
}

it("publishes the section inventory exactly once and reserves lesson URLs for real programs", () => {
  coverage(catalog)
  expect(published).toHaveLength(116)
  expect(catalog.lessons.map(({ id }) => id)).toEqual(published.map(([id]) => id))
  expect(programIds).toHaveLength(186)
  expect(catalog.playgroundExamples.map(({ id }) => id)).toEqual(programIds)
  expect(createBrowserCatalog().catalog.playgroundExamples.map(({ id }) => id)).toEqual(programIds)
  expect(catalog.curriculum.filter(({ landing }) => catalog.getLesson(landing))).toHaveLength(26)
  for (const id of programIds) {
    const href = "/playground?example=" + id
    expect(
      querySearchIndex(index, "playground " + id, { dedupeByPage: false }).some((hit) => hit.href === href),
    ).toBe(true)
  }
  expect(catalog.curriculum.map(({ id }) => id)).toEqual(sections)
  expect(new Set(routes).size).toBe(routes.length)
  expect(new Set(index.records.map(({ href }) => href)).size).toBe(index.records.length)
  for (const id of sections) {
    const path = "/docs/" + id
    expect(routes).toContain(path)
    expect(Option.getOrThrow(SiteRoute.parse(path))).toMatchObject({
      _tag: "DocsSection",
      params: { section: id },
    })
  }
  for (const section of catalog.curriculum) {
    for (const { id } of section.pages)
      expect(routes.includes("/docs/" + id)).toBe(catalog.getLesson(id) !== undefined)
  }
})

it.each(published.map(([id, count]) => [id, count] as const))(
  "runs the complete %s lesson and its %i authored beats",
  (id, count) => {
    const path = canonical(id)
    const route = Option.getOrThrow(SiteRoute.parse(path))
    expect(route._tag).toBe("DocsLesson")
    expect(SiteRoute.print(route)).toBe(path)
    expect(routes).toContain(path)
    const lesson = catalog.getLesson(id)!
    expect(lesson.beats).toHaveLength(count)
    expect(
      querySearchIndex(index, "docs " + lesson.title, { dedupeByPage: false }).some(
        (hit) => hit.href === path,
      ),
    ).toBe(true)
    for (const beat of lesson.beats) {
      if (!Statechart.isStatechart(beat.chart) || !beat.createRuntime)
        throw new Error("No executable chart for " + beat.id)
      expect(issues(beat.chart)).toEqual([])
      expect(beat.createRuntime().snapshot().trace.length).toBeGreaterThan(0)
      const program = catalog.getPlaygroundExample(beat.playgroundExampleId)!
      expect(catalog.playgroundExamples).toContain(program)
      expect(program.chart).toBe(beat.chart)
      expect(index.records.some(({ href }) => href === path + "#" + beat.id)).toBe(true)
    }
    expect(lesson.exercises.length > 0).toBe(count > 0)
    for (const exercise of lesson.exercises) {
      expect(exercise.prompt.trim()).toBeTruthy()
      expect(exercise.expected.trim()).toBeTruthy()
      expect(exercise.check).toBeTypeOf("function")
      expect(lesson.beats.some((beat) => beat.id === exercise.beatId)).toBe(true)
    }
  },
)

it("indexes the Resource overview workbench and standalone program without a phantom step", () => {
  const id = "resource-boundaries/overview"
  const lesson = catalog.getLesson(id)!
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.proseSections.flatMap((s) => s.blocks).some((b) => b._tag === "Explorable")).toBe(true)
  expect(catalog.getPlaygroundExample("resource-boundaries-01")?.lessonId).toBe(id)
  const links = index.records.map(({ href }) => href)
  expect(links).toContain("/docs/" + id + "#overview-boundary")
  expect(links).not.toContain("/docs/" + id + "#beat-1")
})

function bodyHits(records: readonly SearchEntry[], term: string) {
  const passages = records.map(({ id, kind, body, href }) => ({
    id,
    kind,
    body,
    href,
    title: "",
    keywords: [],
    symbols: [],
    diagnostics: [],
  }))
  return querySearchIndex({ version: 1, records: passages }, term, { dedupeByPage: false }).map(
    ({ href }) => href,
  )
}

it.each([
  ["Query.option", "/docs/data-and-queries/query-option#strict-vs-optional"],
  ["WorkOutcomeNeedsHandler", "/docs/side-effects/activities-and-invoke#where-work-runs"],
  ["releaseGrant", "/docs/resource-boundaries/scoped-acquisition-and-release#beat-2"],
  ["Rules.of", "/docs/start/getting-started#beat-3"],
])("finds %s in the passage alone and highlights the anchored result", (term, url) => {
  expect(bodyHits(index.records, term)).toContain(url)
  const passage = index.records.find(({ href }) => href === url)!
  expect(bodyHits([{ ...passage, body: "" }], term)).toEqual([])
  const hit = searchSite(catalog, term)[0]!
  expect(hit.href).toBe(url)
  expect(hit.excerpt.some((part) => part.match && part.text === term)).toBe(true)
  expect(passage.body).toContain(
    hit.excerpt
      .map((part) => part.text)
      .join("")
      .replace(/^…|…$/gu, ""),
  )
})

function documentation(text: string) {
  for (const token of [
    "Motive 0.1.3",
    "Rules.of",
    "accepts:",
    "Query.option",
    "View.make",
    "ViewRpc",
    "@radiantops/motive-alchemy",
  ])
    if (!text.includes(token)) throw new Error("Missing " + token)
  if (/Transitions\.make|StatechartProxy/u.test(text)) throw new Error("Obsolete API")
}

it("keeps both LLM documents on the published 0.1.3 API and canonical lesson paths", () => {
  const { summary, full } = generateLlmsTxt(catalog)
  for (const id of programIds) expect(full).toContain("](/playground?example=" + id + ")")
  for (const lesson of catalog.lessons)
    for (const beat of lesson.beats)
      expect(full).toContain("](" + canonical(lesson.id) + "#" + beat.id + ")")
  for (const text of [summary, full]) {
    documentation(text)
    for (const [id] of published) expect(text).toContain("](" + canonical(id) + ")")
    for (const api of ["Transitions.make", "StatechartProxy"])
      expect(() => documentation(text + "\nUse " + api)).toThrow("Obsolete API")
  }
})

it("detects dropped sections, shortened lessons and missing Playground programs", () => {
  expect(() => coverage({ ...catalog, curriculum: catalog.curriculum.slice(1) })).toThrow(
    "Missing section start",
  )
  const lessons = catalog.lessons.map((lesson) => ({ ...lesson, beats: lesson.beats.slice(1) }))
  expect(() => coverage({ ...catalog, lessons })).toThrow("Incomplete lesson start/getting-started")
  expect(() => coverage({ ...catalog, getPlaygroundExample: () => undefined })).toThrow(
    "Detached program call-01",
  )
})
