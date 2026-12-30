import { load } from "../lessons/identities/load.js"
import type {
  LessonDefinition,
  PlaygroundExample,
  SectionId,
  SiteCatalog,
  SiteRoute,
} from "../contracts.js"
import type { PublishedLesson } from "../lessons/authoring.js"
import { curriculum, inLessonOrder, lessonId } from "../lessons/curriculum.js"
import { outline, extraPrograms } from "../lessons/outline.js"
import { builtInPlaygroundExamples } from "../playground/PlaygroundExamples.js"

type LessonId = (typeof outline)[number]["id"]
const identityLoaders: Partial<Record<SectionId, () => Promise<{ default: Record<string, string> }>>> = load
function group(load: () => Promise<readonly PublishedLesson[]>) {
  return async (id: LessonId) => {
    const publication = (await load()).find(({ lesson }) => lesson.id === id)
    if (!publication) throw new Error("Missing lesson " + id)
    return publication
  }
}
const composition = group(async () => (await import("../lessons/wave2c/index.js")).wave2cLessons)
const resources = group(async () => (await import("../lessons/wave2d/index.js")).wave2dLessons)
const runtime = group(async () => (await import("../lessons/wave2e/index.js")).runtimeLessons)
const platform = group(async () => (await import("../lessons/wave2f/platform.js")).platformLessons())

const loaders: Record<LessonId, (id: LessonId) => Promise<PublishedLesson>> = {
  "start/getting-started": async () => (await import("../lessons/call.js")).call,
  "start/crash-course": async () => (await import("../lessons/checkout.js")).checkout,
  "state-modeling/chart-and-instance": async () =>
    (await import("../lessons/wave2a/chart-and-instance.js")).chartAndInstance,
  "state-modeling/atomic-states": async () => (await import("../lessons/atomic.js")).atomic,
  "state-modeling/compound-states": async () =>
    (await import("../lessons/wave2a/compound-states.js")).compoundStates,
  "state-modeling/parallel-states": async () =>
    (await import("../lessons/wave2a/parallel-states.js")).parallelStates,
  "data-and-queries/data-and-facets": async () =>
    (await import("../lessons/wave2a/data-and-facets.js")).dataAndFacets,
  "data-and-queries/queries": async () => (await import("../lessons/wave2a/queries.js")).queries,
  "data-and-queries/query-gen": async () => (await import("../lessons/wave2a/query-gen.js")).queryGen,
  "data-and-queries/query-option": async () => (await import("../lessons/queries.js")).queries,
  "data-and-queries/query-fn": async () => (await import("../lessons/wave2a/query-fn.js")).queryFn,
  "data-and-queries/composing-queries": async () =>
    (await import("../lessons/wave2a/composing-queries.js")).composingQueries,
  "completion-and-history/done": async () => (await import("../lessons/wave2a/done.js")).doneLesson,
  "completion-and-history/error": async () => (await import("../lessons/wave2a/error.js")).errorLesson,
  "completion-and-history/shallow-history": async () =>
    (await import("../lessons/wave2a/shallow-history.js")).shallowHistory,
  "completion-and-history/deep-history": async () =>
    (await import("../lessons/wave2a/deep-history.js")).deepHistory,
  "events-and-transitions/event-schemas": async () =>
    (await import("../lessons/wave2b/eventSchemas.js")).eventSchemas,
  "events-and-transitions/on": async () => (await import("../lessons/wave2b/on.js")).on,
  "events-and-transitions/guards": async () => (await import("../lessons/guards.js")).guards,
  "events-and-transitions/match": async () => (await import("../lessons/wave2b/match.js")).match,
  "events-and-transitions/targetless-on": async () =>
    (await import("../lessons/wave2b/targetlessOn.js")).targetlessOn,
  "events-and-transitions/always": async () => (await import("../lessons/wave2b/always.js")).always,
  "events-and-transitions/internal-descendant-transitions": async () =>
    (await import("../lessons/wave2b/internalDescendantTransitions.js")).internalDescendantTransitions,
  "events-and-transitions/reenter": async () => (await import("../lessons/wave2b/workspace.js")).reenter,
  "actions/entry": async () => (await import("../lessons/wave2b/entry.js")).entry,
  "actions/exit": async () => (await import("../lessons/wave2b/museum.js")).exit,
  "actions/update": async () => (await import("../lessons/wave2b/update.js")).update,
  "actions/raise": async () => (await import("../lessons/wave2b/raise.js")).raise,
  "side-effects/emit": async () => (await import("../lessons/wave2b/emit.js")).emit,
  "side-effects/activities-and-invoke": async () => (await import("../lessons/activities.js")).activities,
  "side-effects/activity-done": async () => (await import("../lessons/wave2b/review.js")).activityDone,
  "side-effects/activity-error": async () =>
    (await import("../lessons/wave2b/activityError.js")).activityError,
  "time/timers-and-arm": async () => (await import("../lessons/wave2b/timersAndArm.js")).timersAndArm,
  "time/timer-inputs": async () => (await import("../lessons/wave2b/timerInputs.js")).timerInputs,
  "time/timer-done": async () => (await import("../lessons/wave2b/timerDone.js")).timerDone,
  "time/named-timer-occurrences": async () =>
    (await import("../lessons/wave2b/namedTimerOccurrences.js")).namedTimerOccurrences,
  "time/restart-and-cancel": async () =>
    (await import("../lessons/wave2b/restartAndCancel.js")).restartAndCancel,
  "child-charts/child-charts-and-spawn": async () =>
    (await import("../lessons/wave2c/childChartsAndSpawn.js")).childChartsAndSpawn,
  "child-charts/child-inputs-and-lifecycle": composition,
  "child-charts/child-done": composition,
  "child-charts/child-error": composition,
  "child-charts/child-mail-and-send": async () =>
    (await import("../lessons/wave2c/childMailAndSend.js")).childMailAndSend,
  "child-charts/child-emissions": async () =>
    (await import("../lessons/wave2c/childEmissions.js")).childEmissions,
  "child-charts/ports": composition,
  "supervision/modeled-error-and-defect": async () =>
    (await import("../lessons/supervision/modeledErrorAndDefect.js")).modeledErrorAndDefect,
  "supervision/activity-defect": composition,
  "supervision/child-defect": async () =>
    (await import("../lessons/supervision/childDefect.js")).childDefect,
  "supervision/causes-and-defect-channels": composition,
  "supervision/retry-policies-and-exhaustion": async () =>
    (await import("../lessons/supervision/retryPolicies.js")).retryPolicies,
  "supervision/required-and-optional-defect-dispositions": async () =>
    (await import("../lessons/supervision/defectDispositions.js")).defectDispositions,
  "multiplicity/named-occurrences": async () =>
    (await import("../lessons/wave2c/namedOccurrences.js")).namedOccurrences,
  "multiplicity/fixed-families": async () =>
    (await import("../lessons/wave2c/fixedFamilies.js")).fixedFamilies,
  "multiplicity/dynamic-families": async () =>
    (await import("../lessons/wave2c/dynamicFamilies.js")).dynamicFamilies,
  "multiplicity/keys-and-incarnation-identity": composition,
  "multiplicity/membership-epochs": composition,
  "multiplicity/member-outcomes-and-aggregate-barriers": composition,
  "multiplicity/dynamic-family-views": composition,
  "resource-boundaries/scoped-acquisition-and-release": async () =>
    (await import("../lessons/resources.js")).resources,
  "run-and-observe/persistence-and-recovery": async () =>
    (await import("../lessons/persistence.js")).persistence,
  "versioning-and-migrations/migrations": async () => (await import("../lessons/migrations.js")).migrations,
  "resource-boundaries/overview": async () =>
    (await import("../lessons/wave2d/resourceOverview.js")).resourceOverview,
  "resource-boundaries/confidential-and-external-data": resources,
  "resource-boundaries/durable-keys-and-resource-input": async () =>
    (await import("../lessons/wave2d/durableKeys.js")).durableKeys,
  "resource-boundaries/durable-publication-with-resource-output": resources,
  "resource-boundaries/providers-and-requirement-closure": resources,
  "resource-boundaries/delegating-resource-authority-with-attenuation": resources,
  "capacity-and-settlement/contention-and-weighted-capacity": async () =>
    (await import("../lessons/wave2d/contention.js")).contention,
  "capacity-and-settlement/resource-settlement-and-retention": resources,
  "capacity-and-settlement/expiration-and-acknowledgement": resources,
  "recursive-systems/overview": async () =>
    (await import("../lessons/wave2d/recursiveOverview.js")).recursiveOverview,
  "recursive-systems/statechart-contract": async () =>
    (await import("../lessons/wave2d/statechartContract.js")).statechartContract,
  "recursive-systems/depth-and-recursion-queries": async () =>
    (await import("../lessons/wave2d/depthAndRecursionQueries.js")).depthAndRecursionQueries,
  "recursive-systems/child-lifecycle-and-restart": async () =>
    (await import("../lessons/wave2d/childLifecycleAndRestart.js")).childLifecycleAndRestart,
  "recursive-systems/mutually-recursive-groups": async () =>
    (await import("../lessons/wave2d/mutuallyRecursiveGroups.js")).mutuallyRecursiveGroups,
  "recursive-systems/recursive-resource-propagation": async () =>
    (await import("../lessons/wave2d/recursiveResourcePropagation.js")).recursiveResourcePropagation,
  "components/component-definitions-and-placements": resources,
  "components/repeated-placements-and-occurrence-identity": resources,
  "components/parameterized-component-factories": async () =>
    (await import("../lessons/wave2d/parameterizedComponentFactories.js")).parameterizedComponentFactories,
  "components/parameterization-safety-and-identity": resources,
  "run-and-observe/overview": runtime,
  "run-and-observe/engines": runtime,
  "run-and-observe/choose-an-engine": async () =>
    (await import("../lessons/chooseAnEngine.js")).chooseAnEngine,
  "run-and-observe/client-reads-and-timeline": runtime,
  "run-and-observe/selections-and-perspectives": runtime,
  "run-and-observe/simulation-and-trace": runtime,
  "run-and-observe/virtual-time": runtime,
  "run-and-observe/activity-and-child-outcomes": runtime,
  "run-and-observe/model-checking": async () => (await import("../lessons/modelChecking.js")).modelChecking,
  "observability/overview": runtime,
  "observability/committed-inspection-and-provenance": async () =>
    (await import("../lessons/wave2e/committed-inspection.js")).committedInspection,
  "observability/inspect-an-instance": async () =>
    (await import("../lessons/wave2e/inspect-an-instance.js")).inspectInstance,
  "observability/provenance-causation-and-tracing": runtime,
  "observability/explorer": async () => (await import("../lessons/wave2e/explorer.js")).explorer,
  "operations/overview": async () => (await import("../lessons/operations/overview.js")).operationsOverview,
  "operations/incidents-and-parking": async () =>
    (await import("../lessons/operations/incidentsAndParking.js")).incidentsAndParking,
  "versioning-and-migrations/overview": async () =>
    (await import("../lessons/versioningOverview.js")).versioningOverview,
  "understand/concepts": async () => (await import("../lessons/wave2f/concepts.js")).concepts,
  "understand/introduction": platform,
  "understand/honest-comparison": async () =>
    (await import("../lessons/wave2f/honest-comparison.js")).honestComparison,
  "understand/macrostep": platform,
  "understand/macrosteps-and-atomic-publication": platform,
  "understand/events-selection-and-refusal": async () =>
    (await import("../lessons/wave2f/events-selection-and-refusal.js")).events,
  "understand/state-topology-and-history": platform,
  "understand/completion-and-terminal-lifecycle": platform,
  "understand/determinism-canonical-ir-and-identity": async () =>
    (await import("../lessons/wave2f/determinism-canonical-ir-and-identity.js")).identity,
  "understand/testing-simulation-and-conformance": async () =>
    (await import("../lessons/wave2f/testing-simulation-and-conformance.js")).testing,
  "understand/laws": async () => (await import("../lessons/wave2f/laws.js")).laws,
  "understand/scxml-conformance": async () =>
    (await import("../lessons/wave2f/scxml-conformance.js")).scxml,
  "recipes/overview": async () => (await import("../lessons/wave2f/overview.js")).recipes,
  "recipes/build-a-machine": async () => (await import("../lessons/wave2f/build-a-machine.js")).gallery,
  "recipes/nested-routing": async () => (await import("../lessons/wave2f/nested-routing.js")).routing,
  "reference/overview": platform,
  "views-and-rpc/overview": async () => (await import("../lessons/wave2f/views-and-rpc.js")).viewsAndRpc,
  "effect-ui/overview": async () => (await import("../lessons/wave2f/effect-ui.js")).effectUi,
  "lint/overview": async () => (await import("../lessons/wave2f/lint.js")).lint,
  "deployment/overview": async () => (await import("../lessons/deployment.js")).deployment,
}

// Navigation and the Playground picker need titles, never executable programs.
// Replace just the selected publication before mounting its page. The static
// renderer, full search index and llms.txt use the complete catalog instead.
export function createBrowserCatalog() {
  const examples = new Map<string, PlaygroundExample>(
    builtInPlaygroundExamples.map((item) => [item.id, item]),
  )
  const standalone = extraPrograms.filter(inLessonOrder)
  for (const item of extraPrograms)
    if (!inLessonOrder(item)) examples.set(item.id, { ...item, sourceCode: "", summary: "" })
  const sourceIdentities: Record<string, string> = {}
  let lessonView: SiteCatalog["lessonView"]
  const lessons = new Map<string, LessonDefinition>()
  const pending = new Map<string, () => Promise<void>>()
  for (const { id, title, sectionId, slug, sections, examples: menu } of outline) {
    for (const item of standalone)
      if (item.lessonId === id) examples.set(item.id, { ...item, sourceCode: "", summary: "" })
    lessons.set(id, {
      id,
      title,
      sectionId,
      slug,
      deck: "",
      summary: "",
      keywords: [],
      symbols: [],
      diagnostics: [],
      exercises: [],
      proseSections: sections.map(([id, heading]) => ({ id, heading, blocks: [] })),
      beats: menu.map(([exampleId, name, filename, mode], i) => {
        const beatId = "beat-" + (i + 1)
        examples.set(exampleId, {
          id: exampleId,
          title: title + " · " + name,
          filename,
          mode,
          lessonId: id,
          beatId,
          summary: "",
          sourceCode: "",
        })
        return {
          id: beatId,
          title: name,
          playgroundExampleId: exampleId,
          eyebrow: "",
          body: "",
          sourceCode: "",
          highlightLines: [],
          changedLines: [],
        }
      }),
    })
    pending.set(id, async () => {
      const [publication, view, data] = await Promise.all([
        loaders[id](id),
        import("../components/InteractiveLesson.js"),
        menu.length || extraPrograms.some((item) => item.lessonId === id && "lessonAnchor" in item)
          ? identityLoaders[sectionId]?.()
          : undefined,
      ])
      lessonView = view
      if (data) Object.assign(sourceIdentities, data.default)
      if (publication.lesson.id !== id) throw new Error("Lesson manifest mismatch for " + id)
      lessons.set(id, publication.lesson)
      for (const example of publication.examples) examples.set(example.id, example)
      if (extraPrograms.some((item) => item.lessonId === id && !examples.get(item.id)?.sourceCode)) {
        const programs =
          id === "side-effects/activities-and-invoke"
            ? (await import("../lessons/activities.js")).activityExamples
            : (await import("../lessons/wave2e/index.js")).wave2eExtraExamples
        for (const example of programs) examples.set(example.id, example)
      }
      pending.delete(id)
    })
  }
  const catalog: SiteCatalog = {
    get lessonView() {
      return lessonView
    },
    sourceIdentities,
    curriculum,
    get lessons() {
      return Array.from(lessons.values())
    },
    getLesson: (id) => lessons.get(id),
    get playgroundExamples() {
      return Array.from(examples.values())
    },
    getPlaygroundExample: (id) => examples.get(id),
  }
  function loader(route: SiteRoute) {
    switch (route._tag) {
      case "DocsLesson":
        return pending.get(lessonId(route.params))
      case "DocsSection":
        return pending.get(curriculum.find((section) => section.id === route.params.section)?.landing ?? "")
      case "Playground":
        return pending.get(examples.get(route.search.example ?? "")?.lessonId ?? "")
      default:
        return undefined
    }
  }
  return { catalog, loader }
}
