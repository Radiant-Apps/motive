import type { Simulator, Statechart } from "@radiantops/motive"
import type { ReadModel } from "@radiantops/motive-ui"
import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import { Schema } from "effect"
import { Route, type View } from "effect/ui"
import type { SiteView } from "./components/Html.js"
import { curriculum } from "./lessons/curriculum.js"

export const ScenarioId = Schema.Literals(["ticket", "send", "desk", "migration"])
export type ScenarioId = typeof ScenarioId.Type

export const WorkbenchScenarioId = Schema.Literals(["incident", "ticket", "desk", "send"])
export type WorkbenchScenarioId = typeof WorkbenchScenarioId.Type

export const sectionIdSchema = Schema.Literals(curriculum.map(({ id }) => id))
export type SectionId = typeof sectionIdSchema.Type

export const walkthroughs: Route.Redirect = {
  _tag: "Redirect",
  path: "/walkthroughs",
  to: () => SiteRoute.DocsLesson({ params: { section: "recipes", slug: "build-a-machine" } }),
}

export const SiteRoute = Route.union(
  {
    Home: Route.make("/"),
    DocsIndex: Route.make("/docs"),
    DocsSection: Route.make("/docs/:section", { params: { section: sectionIdSchema } }),
    DocsLesson: Route.make("/docs/:section/:slug", {
      params: { section: sectionIdSchema, slug: Schema.String },
    }),
    Playground: Route.make("/playground", {
      search: { example: Schema.optionalKey(Schema.String) },
    }),
    Workbench: Route.make("/workbench", {
      search: { scenario: Schema.optionalKey(WorkbenchScenarioId) },
    }),
    NotFound: Route.make("/*"),
  },
  walkthroughs,
)
export type SiteRoute = typeof SiteRoute.Type

export interface SourceHighlightRange {
  readonly startLine: number
  readonly endLine: number
  readonly label: string
}

export interface TelemetryEntry {
  readonly label: string
  readonly value: string
  readonly tone: "neutral" | "active" | "ok" | "warn" | "error"
}

/** An inline experiment can drive the same cursor and exercise checks as the main bench. */
export interface LessonControls<Msg> {
  readonly runtime: LessonBeatRuntime
  readonly send: (id: string) => Msg
  readonly reset: Msg
}

export interface Explorable {
  readonly _tag: "Explorable"
  readonly title: string
  readonly outcome: string
  readonly render: <Msg>(
    view: SiteView<Msg>,
    key: string,
    controls?: LessonControls<Msg>,
  ) => View.Content<Msg>
}

export type DocBlock =
  | Explorable
  | {
      readonly _tag: "Subheading"
      readonly id?: string
      readonly headingAlias?: string
      readonly text: string
    }
  | { readonly _tag: "Paragraph"; readonly id?: string; readonly text: string }
  | {
      readonly _tag: "Code"
      readonly expand?: boolean
      readonly foldLabel?: string
      readonly excerpt?: string
      readonly revealLine?: number
      readonly filename?: string
      readonly language: "ts" | "bash" | "sql"
      readonly code: string
      readonly caption?: string
    }
  | {
      readonly _tag: "Callout"
      readonly tone: "note" | "guarantee" | "warning"
      readonly title: string
      readonly text: string
    }
  | {
      readonly _tag: "Table"
      readonly foldLabel?: string
      readonly renderCode?: <Msg>(h: SiteView<Msg>, code: string) => View.Content<Msg>
      readonly caption?: string
      readonly headers: ReadonlyArray<string>
      readonly rows: ReadonlyArray<ReadonlyArray<string>>
    }
  | {
      readonly _tag: "List"
      readonly ordered?: boolean
      readonly items: ReadonlyArray<{
        readonly lead?: string
        readonly detail: string
        readonly points?: readonly string[]
      }>
    }

export interface DocSection {
  readonly headingAlias?: string
  readonly id: string
  readonly heading: string
  readonly blocks: ReadonlyArray<DocBlock>
}

export type CurriculumGroupId = "core" | "composition" | "runtime" | "platform"

export interface CurriculumPageRef {
  readonly id: string
  readonly slug: string
  readonly title: string
}

export interface CurriculumSectionMeta {
  readonly id: SectionId
  readonly group: CurriculumGroupId
  readonly title: string
  readonly landing: string
  readonly pages: ReadonlyArray<CurriculumPageRef>
}

export interface TerminologyEntry {
  readonly term: string
  readonly definition: string
}

export interface ApplicationCard {
  readonly eyebrow?: string
  readonly title: string
  readonly body: string
  readonly href?: string
}

export interface BoundaryColumn {
  readonly title: string
  readonly items: ReadonlyArray<string>
}

export interface BoundaryDiagram {
  readonly title: string
  readonly columns: ReadonlyArray<BoundaryColumn>
  readonly caption?: string
}

export interface LessonBeatReadout {
  readonly primary?: boolean
  readonly label: string
  readonly value: string
  readonly tone?: TelemetryEntry["tone"]
}

export interface LessonBeatAction {
  readonly active?: boolean
  readonly group?: string
  readonly id: string
  readonly label: string
  readonly kind: "send" | "advance" | "resolve" | "reject" | "preset"
  readonly enabled: boolean
  readonly hint?: string
}

export interface LessonBeatTraceEntry {
  readonly transitions?: ReadonlyArray<ReadModel.ExecutedTransition>
  readonly enteredPaths?: ReadonlyArray<string>
  readonly exitedPaths?: ReadonlyArray<string>
  readonly seq: number
  readonly trigger: string
  readonly outcome: Simulator.TraceEntry["outcome"] | "Handled" | "Refused"
  readonly summary: string
  readonly activePaths: ReadonlyArray<string>
}

export interface LessonLogEntry {
  readonly timestamp: string
  readonly level: string
  readonly fiberId: number
  readonly message: readonly unknown[]
}

export interface LessonBeatSnapshot {
  readonly logs?: readonly LessonLogEntry[]
  /** A complete replacement for the authored source, with 1-based line ranges. */
  readonly sourceCode?: string
  readonly highlightLines?: ReadonlyArray<SourceHighlightRange>
  /** For an example owned by another lesson, include its full program in sourceCode. */
  readonly playgroundExampleId?: string
  /** By chart name or zero-based relatedCharts index. An empty array means inactive. */
  readonly relatedActivePaths?: Readonly<Record<string, ReadonlyArray<string>>>
  readonly seq: number
  readonly activePaths: ReadonlyArray<string>
  readonly actions: ReadonlyArray<LessonBeatAction>
  readonly readouts: ReadonlyArray<LessonBeatReadout>
  readonly trace: ReadonlyArray<LessonBeatTraceEntry>
}

/** One execution per mounted beat. Selecting a lesson beat is independent of dispatch. */
export interface LessonBeatRuntime {
  readonly snapshot: () => LessonBeatSnapshot
  readonly dispatch: (actionId: string) => LessonBeatSnapshot
  readonly reset: () => LessonBeatSnapshot
  readonly dispose?: () => void
}

export interface LessonBeat {
  /** Readout labels to keep visible on Topology alongside runtime nominations. */
  readonly primaryReadouts?: ReadonlyArray<string>
  /** Beats with the same key share one cursor within this lesson. */
  readonly runtimeKey?: string
  /** Display names for opaque predicates, keyed by the compiler's transition trace ID. */
  readonly guardLabels?: Readonly<Record<string, string>>
  /** Additional declarations shown alongside the primary chart. */
  readonly relatedCharts?: ReadonlyArray<Statechart.AnyStatechart>
  readonly id: string
  readonly eyebrow: string
  readonly title: string
  readonly body: string
  readonly note?: string | ((snapshot: LessonBeatSnapshot) => string)
  readonly chart?: Statechart.AnyStatechart
  readonly createRuntime?: () => LessonBeatRuntime
  readonly presets?: ReadonlyArray<LessonBeatAction>
  readonly playgroundExampleId: string
  readonly sourceCode: string
  readonly highlightLines: ReadonlyArray<SourceHighlightRange>
  readonly changedLines: ReadonlyArray<number>
}

export interface LessonExercise {
  readonly hideExpectedUntilSolved?: boolean
  readonly prompt: string
  readonly expected: string
  readonly beatId?: string
  readonly check?: (snapshot: LessonBeatSnapshot) => boolean
}

export interface LessonDefinition extends CurriculumPageRef {
  readonly bench?: {
    readonly initial: string
    readonly labels: readonly string[]
    readonly render: <Msg>(
      h: SiteView<Msg>,
      beat: LessonBeat,
      controls: LessonControls<Msg>,
    ) => View.Content<Msg>
  }
  readonly opening?: readonly string[]
  readonly pageLayout?: "story" | "hub" | "explorer" | "reference"
  readonly sectionId: SectionId
  readonly deck: string
  readonly summary: string
  readonly keywords: ReadonlyArray<string>
  readonly symbols: ReadonlyArray<string>
  readonly diagnostics: ReadonlyArray<string>
  readonly terminology?: ReadonlyArray<TerminologyEntry>
  readonly applicationsHeading?: string
  readonly applications?: ReadonlyArray<ApplicationCard>
  readonly boundaryCards?: ReadonlyArray<BoundaryDiagram>
  readonly beats: ReadonlyArray<LessonBeat>
  readonly exercises: ReadonlyArray<LessonExercise>
  readonly proseSections: ReadonlyArray<DocSection>
  readonly companionScenario?: ScenarioId
}

export interface PlaygroundExample {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly filename: string
  readonly sourceCode: string
  readonly mode: "browser" | "host"
  readonly chart?: Statechart.AnyStatechart
  readonly lessonId?: string
  readonly beatId?: string
}

export interface SiteCatalog {
  /** Available alongside a loaded lesson, before rendering or hydration. */
  readonly lessonView: typeof import("./components/InteractiveLesson.js")
  readonly sourceIdentities: Readonly<Record<string, string>>
  readonly curriculum: ReadonlyArray<CurriculumSectionMeta>
  readonly lessons: ReadonlyArray<LessonDefinition>
  readonly getLesson: (id: string) => LessonDefinition | undefined
  readonly playgroundExamples: ReadonlyArray<PlaygroundExample>
  readonly getPlaygroundExample: (id: string) => PlaygroundExample | undefined
}

export interface WorkbenchSlotProps {
  readonly scenario: WorkbenchScenarioId
  readonly polarity: ResolvedPolarity
  readonly onScenarioChange: (next: WorkbenchScenarioId) => void
}

export type WorkbenchSlotRenderer = (props: WorkbenchSlotProps) => View.Content<never>
