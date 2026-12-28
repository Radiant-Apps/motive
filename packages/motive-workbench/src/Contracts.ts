/** Browser-safe contracts shared by the diagram, workbench and host. */
import type * as Command from "@radiantops/motive-ui/Command"
import type * as DiagramModel from "@radiantops/motive-ui/DiagramModel"
import type * as Layout from "@radiantops/motive-ui/Layout"
import type * as ReadModel from "@radiantops/motive-ui/ReadModel"
import * as Schema from "effect/Schema"

/** Color polarity for Motive visual surfaces. */
export const ThemePolarity = Schema.Literals(["light", "dark", "system"])
export type ThemePolarity = typeof ThemePolarity.Type

/** Resolved concrete polarity for token selection. */
export const ResolvedPolarity = Schema.Literals(["light", "dark"])
export type ResolvedPolarity = typeof ResolvedPolarity.Type

/** Motion preference honoring prefers-reduced-motion. */
export const MotionPreference = Schema.Literals(["full", "reduced"])
export type MotionPreference = typeof MotionPreference.Type

/** Layout transition continuity when a live diagram's chart topology changes. */
export const DiagramContinuity = Schema.Literals(["none", "authored"])
export type DiagramContinuity = typeof DiagramContinuity.Type

/** Diagram camera state in world coordinates + viewport scale. */
export interface DiagramCameraState {
  readonly cx: number
  readonly cy: number
  readonly zoom: number
  readonly dpr: number
}

/** The host can provide a pan-and-zoom viewport, a fitted overview or an inline diagram. */
export type DiagramViewportMode = "viewport" | "overview" | "inline"

/** Paint possible paths from the model or recorded executions from the diary. */
export type DiagramPaintMode = "model" | "observed"

/** Diagram rendering mode: interactive live client vs static document SSR. */
export type DiagramPresentation = "live" | "document"

/**
 * Shared brushing & linking highlight state across Diagram, Inspector,
 * MacrostepList, and Website source frames.
 */
export interface BrushHighlight {
  readonly hoveredStateId?: string
  readonly hoveredTransitionId?: string
  readonly hoveredStepSeq?: number
  readonly hoveredSourceRange?: { readonly start: number; readonly end: number }
}

/** Semantic level-of-detail tier derived from camera zoom with hysteresis. */
export type SemanticLodTier = "macro" | "mid" | "focus"

/** Public props contract for the Spatial StatechartDiagram component. */
export interface DiagramProps {
  readonly model: ReadModel.StatechartReadModel
  readonly layout: Layout.LayoutResult | null
  readonly signals?: DiagramModel.SelectedDiagramSignals | null
  readonly temporalIndex?: ReadModel.TemporalReadModel | null
  readonly paintMode?: DiagramPaintMode
  readonly viewportMode?: DiagramViewportMode
  readonly presentation?: DiagramPresentation
  readonly continuity?: DiagramContinuity
  readonly polarity?: ResolvedPolarity
  readonly motion?: MotionPreference
  readonly focusedId?: string | null
  readonly brush?: BrushHighlight
  readonly onFocus?: (semanticId: string | null) => void
  readonly onOpenAnatomy?: (semanticId: string) => void
  readonly onBrushChange?: (next: BrushHighlight) => void
  readonly onCameraChange?: (camera: DiagramCameraState) => void
  readonly className?: string
  readonly ariaLabel?: string
}

/** State of an interactive counterfactual fork launched from a scrubbed step. */
export interface ForkBranchState {
  readonly branchId: string
  readonly baseSeq: number
  readonly label: string
  readonly forkSeq: number
  readonly activeStates: ReadonlyArray<string>
  readonly status: string
  readonly lastEventTag?: string
  readonly lastOutcome?: "Handled" | "Refused" | "NotStarted" | "Error"
}

/** Lightweight lint diagnostic item for the in-browser Workbench lint panel. */
export interface WorkbenchLintDiagnostic {
  readonly ruleId: string
  readonly severity: "error" | "warning"
  readonly message: string
  readonly filePath?: string
  readonly line?: number
  readonly column?: number
}

/** Durable outbox entry surfaced inside the Workbench inspector/controls. */
export interface WorkbenchOutboxItem {
  readonly id: string
  readonly kind: string
  readonly destination: string
  readonly status: "pending" | "delivering" | "delivered" | "exhausted" | "refused"
  readonly attempts: number
  readonly seq: number
  readonly lastError?: string
}

/** Summary row rendered in the virtualized MacrostepList. */
export interface MacrostepSummaryRow {
  readonly seq: number
  readonly occurredAtMs: number
  readonly causeKind: string
  readonly triggerLabel: string
  readonly moved: boolean
  readonly activeStateCount: number
  readonly summaryText: string
}

/** Manual send payload emitted by EventControls toward the live head. */
export interface ManualSendRequest {
  readonly tag: string
  readonly fields: Readonly<Record<string, unknown>>
}

/** The host supplies a renderer for the current diagram and selection. */
export type DiagramRenderer<Out = unknown> = (props: DiagramProps) => Out

/** Public props contract for the full Workbench shell. */
export interface WorkbenchProps<DiagramOut = unknown> {
  readonly model: ReadModel.StatechartReadModel
  readonly layout: Layout.LayoutResult | null
  readonly signals?: DiagramModel.SelectedDiagramSignals | null
  readonly inspection: ReadModel.Inspection | null
  /** A bad step has no inspection. A failed history refresh can retain the last checked view. */
  readonly unavailable?: "Step" | "History"
  readonly historyError?: string
  readonly temporalIndex?: ReadModel.TemporalReadModel | null
  readonly rows: ReadonlyArray<MacrostepSummaryRow>
  readonly totalRetainedCount: number
  readonly retainedStartSeq: number
  readonly liveHeadSeq: number
  readonly selectedSeq: number
  readonly pinned: boolean
  readonly availability: DiagramModel.WorkbenchAvailability
  readonly paintMode: DiagramPaintMode
  readonly inspectorMode: Command.InspectorMode
  readonly focusedId: string | null
  readonly anatomyId: string | null
  readonly polarity?: ResolvedPolarity
  readonly motion?: MotionPreference
  readonly brush?: BrushHighlight
  readonly acceptedEvents?: ReadonlyArray<ReadModel.AcceptedEventFact>
  readonly outbox?: ReadonlyArray<WorkbenchOutboxItem>
  readonly lintDiagnostics?: ReadonlyArray<WorkbenchLintDiagnostic>
  readonly activeFork?: ForkBranchState | null
  /** Return false when the command could not be queued. */
  readonly onCommand:
    | ((command: Command.WorkbenchCommand) => boolean)
    | ((command: Command.WorkbenchCommand) => void)
  readonly onBrushChange?: (next: BrushHighlight) => void
  readonly onSend?: (request: ManualSendRequest) => void
  readonly onForkAtStep?: (seq: number) => void
  readonly onForkSend?: (branchId: string, request: ManualSendRequest) => void
  readonly onCloseFork?: (branchId: string) => void
  readonly renderDiagram?: DiagramRenderer<DiagramOut>
  readonly className?: string
}
