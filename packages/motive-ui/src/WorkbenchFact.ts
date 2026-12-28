/** Facts observed by the Workbench application's durable read-model loop. */
import * as Schema from "effect/Schema"
import * as Layout from "./Layout.js"

export const Seq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export const WidthPercent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
export const ResolveWindowInput = Schema.Struct({ pendingSeq: Seq })
export const ResolveWindowSuccess = Schema.Struct({ fromSeq: Seq, toSeq: Seq })

/** The row-resolution failure carried by the Workbench's window activities. */
export class RowResolutionError extends Schema.TaggedError<
  RowResolutionError,
  { readonly brand: unique symbol }
>()("RowResolutionError", { seq: Seq, reason: Schema.Literals(["resolution", "truncation"]) }) {}

/** Reports a coherently resolved durable head. */
export class CoherentHeadResolved extends Schema.TaggedClass<
  CoherentHeadResolved,
  { readonly brand: unique symbol }
>()("CoherentHeadResolved", { seq: Seq, retainedStartSeq: Seq }) {}

/** Reports that a durable row could not be resolved. */
export class RowResolutionFailed extends Schema.TaggedClass<
  RowResolutionFailed,
  { readonly brand: unique symbol }
>()("RowResolutionFailed", { cause: Schema.Cause(RowResolutionError, Schema.Defect()) }) {}

/** Reports that the durable owner disconnected. */
export class OwnerDisconnected extends Schema.TaggedClass<
  OwnerDisconnected,
  { readonly brand: unique symbol }
>()("OwnerDisconnected", {}) {}

/** Reports that reconnection to the durable owner completed. */
export class ReconnectCompleted extends Schema.TaggedClass<
  ReconnectCompleted,
  { readonly brand: unique symbol }
>()("ReconnectCompleted", {}) {}

/** Reports that the durable owner was deposed. */
export class OwnerDeposed extends Schema.TaggedClass<OwnerDeposed, { readonly brand: unique symbol }>()(
  "OwnerDeposed",
  {},
) {}

/** Reports newly computed diagram geometry. */
export class GeometryComputed extends Schema.TaggedClass<
  GeometryComputed,
  { readonly brand: unique symbol }
>()("GeometryComputed", {
  geometry: Layout.LayoutResult,
  generation: Schema.Int,
}) {}

/** Reports that diagram geometry could not be computed. */
export class GeometryFailed extends Schema.TaggedClass<GeometryFailed, { readonly brand: unique symbol }>()(
  "GeometryFailed",
  {},
) {}

/** External observations accepted by the Workbench chart. */
export const WorkbenchFact = Schema.Union([
  CoherentHeadResolved,
  OwnerDisconnected,
  ReconnectCompleted,
  OwnerDeposed,
  GeometryComputed,
  GeometryFailed,
])
export type WorkbenchFact = typeof WorkbenchFact.Type
