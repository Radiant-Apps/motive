/** Renderer-neutral commands emitted by statechart UI components. */
import * as Schema from "effect/Schema"
import * as Layout from "./Layout.js"

import { Seq, WidthPercent } from "./WorkbenchFact.js"

/** Inspector presentation modes. */
export const InspectorMode = Schema.Literals(["State", "JSON", "Diff"])
/** The decoded inspector presentation mode. */
export type InspectorMode = typeof InspectorMode.Type

/** Focuses the diagram element with the given semantic identifier. */
export class Focus extends Schema.TaggedClass<Focus, { readonly brand: unique symbol }>()("Focus", {
  id: Layout.SemanticId,
}) {}
/** Clears the current diagram focus. */
export class ClearFocus extends Schema.TaggedClass<ClearFocus, { readonly brand: unique symbol }>()(
  "ClearFocus",
  {},
) {}
/** Selects the authored model as the diagram paint source. */
export class ShowModelPaint extends Schema.TaggedClass<ShowModelPaint, { readonly brand: unique symbol }>()(
  "ShowModelPaint",
  {},
) {}
/** Selects observed runtime state as the diagram paint source. */
export class ShowObservedPaint extends Schema.TaggedClass<
  ShowObservedPaint,
  { readonly brand: unique symbol }
>()("ShowObservedPaint", {}) {}
/** Opens the anatomy inspector for a semantic element. */
export class OpenAnatomy extends Schema.TaggedClass<OpenAnatomy, { readonly brand: unique symbol }>()(
  "OpenAnatomy",
  {
    id: Layout.SemanticId,
  },
) {}
/** Closes the anatomy inspector. */
export class CloseAnatomy extends Schema.TaggedClass<CloseAnatomy, { readonly brand: unique symbol }>()(
  "CloseAnatomy",
  {},
) {}
/** Selects a retained macrostep by sequence number. */
export class SelectMacrostep extends Schema.TaggedClass<
  SelectMacrostep,
  { readonly brand: unique symbol }
>()("SelectMacrostep", {
  seq: Seq,
}) {}
/** Selects the macrostep preceding the current timeline selection. */
export class SelectPreviousMacrostep extends Schema.TaggedClass<
  SelectPreviousMacrostep,
  { readonly brand: unique symbol }
>()("SelectPreviousMacrostep", {}) {}
/** Selects the macrostep following the current timeline selection. */
export class SelectNextMacrostep extends Schema.TaggedClass<
  SelectNextMacrostep,
  { readonly brand: unique symbol }
>()("SelectNextMacrostep", {}) {}
/** Selects the first retained macrostep. */
export class SelectRetainedStart extends Schema.TaggedClass<
  SelectRetainedStart,
  { readonly brand: unique symbol }
>()("SelectRetainedStart", {}) {}
/** Returns the timeline selection to the live head. */
export class ReturnToLive extends Schema.TaggedClass<ReturnToLive, { readonly brand: unique symbol }>()(
  "ReturnToLive",
  {},
) {}
/** Temporarily previews a retained macrostep. */
export class PreviewMacrostep extends Schema.TaggedClass<
  PreviewMacrostep,
  { readonly brand: unique symbol }
>()("PreviewMacrostep", {
  seq: Seq,
}) {}
/** Releases a retained macrostep preview. */
export class ReleaseMacrostep extends Schema.TaggedClass<
  ReleaseMacrostep,
  { readonly brand: unique symbol }
>()("ReleaseMacrostep", {
  seq: Seq,
}) {}
/** Starts timeline playback. */
export class PlayTimeline extends Schema.TaggedClass<PlayTimeline, { readonly brand: unique symbol }>()(
  "PlayTimeline",
  {},
) {}
/** Pauses timeline playback. */
export class PauseTimeline extends Schema.TaggedClass<PauseTimeline, { readonly brand: unique symbol }>()(
  "PauseTimeline",
  {},
) {}
/** Restarts timeline playback from the retained beginning. */
export class ReplayTimeline extends Schema.TaggedClass<ReplayTimeline, { readonly brand: unique symbol }>()(
  "ReplayTimeline",
  {},
) {}
/** Requests a retained macrostep window. */
export class RequestWindow extends Schema.TaggedClass<RequestWindow, { readonly brand: unique symbol }>()(
  "RequestWindow",
  {
    fromSeq: Seq,
    toSeq: Seq,
  },
) {}
/** Selects an inspector presentation mode. */
export class SelectMode extends Schema.TaggedClass<SelectMode, { readonly brand: unique symbol }>()(
  "SelectMode",
  {
    mode: InspectorMode,
  },
) {}
/** Resizes the inspector to a percentage of the workbench width. */
export class ResizeInspector extends Schema.TaggedClass<
  ResizeInspector,
  { readonly brand: unique symbol }
>()("ResizeInspector", {
  widthPercent: WidthPercent,
}) {}

/** Commands emitted by a statechart diagram. */
export const DiagramCommand = Schema.Union([
  Focus,
  ClearFocus,
  OpenAnatomy,
  CloseAnatomy,
  ShowModelPaint,
  ShowObservedPaint,
])
/** The decoded diagram command alphabet. */
export type DiagramCommand = typeof DiagramCommand.Type

/** Commands emitted by the retained macrostep list. */
export const MacrostepListCommand = Schema.Union([
  SelectMacrostep,
  SelectPreviousMacrostep,
  SelectNextMacrostep,
  SelectRetainedStart,
  ReturnToLive,
  PreviewMacrostep,
  ReleaseMacrostep,
  PlayTimeline,
  PauseTimeline,
  ReplayTimeline,
  RequestWindow,
])
/** The decoded retained-macrostep-list command alphabet. */
export type MacrostepListCommand = typeof MacrostepListCommand.Type

/** Commands emitted by the persistent status region. */
export const StatusBarCommand = Schema.Union([ReturnToLive])
/** The decoded persistent-status-region command alphabet. */
export type StatusBarCommand = typeof StatusBarCommand.Type

/** Commands emitted by the macrostep inspector. */
export const MacrostepInspectorCommand = Schema.Union([SelectMode])
/** The decoded macrostep-inspector command alphabet. */
export type MacrostepInspectorCommand = typeof MacrostepInspectorCommand.Type

/** Flat command alphabet emitted by a complete workbench. */
export const WorkbenchCommand = Schema.Union([
  Focus,
  ClearFocus,
  OpenAnatomy,
  CloseAnatomy,
  SelectMacrostep,
  SelectPreviousMacrostep,
  SelectNextMacrostep,
  SelectRetainedStart,
  ReturnToLive,
  PreviewMacrostep,
  ReleaseMacrostep,
  PlayTimeline,
  PauseTimeline,
  ReplayTimeline,
  RequestWindow,
  SelectMode,
  ResizeInspector,
  ShowModelPaint,
  ShowObservedPaint,
])
/** The decoded workbench command alphabet. */
export type WorkbenchCommand = typeof WorkbenchCommand.Type
