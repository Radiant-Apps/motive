/** Shared layout schemas and service for diagram renderers and layout providers. */
import type { Effect } from "effect"
import * as Context from "effect/Context"
import * as Schema from "effect/Schema"

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const PositiveFinite = Schema.Finite.check(Schema.isGreaterThan(0))
const NonNegativeFinite = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/** Stable application-owned semantic identity. */
export class SemanticId extends Schema.Class<SemanticId, { readonly brand: unique symbol }>(
  "Layout/SemanticId",
)({
  value: Schema.String,
}) {}

/** Monotone request generation used for stale-result fencing. */
export class LayoutGeneration extends Schema.Class<LayoutGeneration, { readonly brand: unique symbol }>(
  "Layout/LayoutGeneration",
)({
  value: NonNegativeInt,
}) {}

/** Explicit measured width and height in CSS pixels. */
export class Size extends Schema.Class<Size, { readonly brand: unique symbol }>("Layout/Size")({
  width: PositiveFinite,
  height: PositiveFinite,
}) {}

/** Application geometry point. */
export class Point extends Schema.Class<Point, { readonly brand: unique symbol }>("Layout/Point")({
  x: Schema.Finite,
  y: Schema.Finite,
}) {}

/** Positioned application geometry bounds. */
export class Bounds extends Schema.Class<Bounds, { readonly brand: unique symbol }>("Layout/Bounds")({
  x: Schema.Finite,
  y: Schema.Finite,
  width: PositiveFinite,
  height: PositiveFinite,
}) {}

/** Application-owned attachment identity; placement is owned by the layout provider. */
export class LayoutPort extends Schema.Class<LayoutPort, { readonly brand: unique symbol }>(
  "Layout/LayoutPort",
)({
  id: SemanticId,
  ownerId: SemanticId,
  size: Size,
}) {}

/** Measured label owned by one semantic object. */
export class MeasuredLabel extends Schema.Class<MeasuredLabel, { readonly brand: unique symbol }>(
  "Layout/MeasuredLabel",
)({
  id: SemanticId,
  ownerId: SemanticId,
  size: Size,
}) {}

/** Semantic containment role, never a layout-engine node kind. */
export const ContainmentRole = Schema.Literals(["State", "Region", "Initial", "TransitionAnchor"])
export type ContainmentRole = typeof ContainmentRole.Type

/** Encoded recursive shape for `LayoutNode`. */
export interface LayoutNodeEncoded {
  readonly id: typeof SemanticId.Encoded
  readonly parentId?: typeof SemanticId.Encoded
  readonly role: typeof ContainmentRole.Encoded
  readonly documentOrder: number
  readonly size: typeof Size.Encoded
  readonly labels: ReadonlyArray<typeof MeasuredLabel.Encoded>
  readonly ports: ReadonlyArray<typeof LayoutPort.Encoded>
  readonly children: ReadonlyArray<LayoutNodeEncoded>
}

/** Recursive measured state/region/pseudostate/transition-anchor inclusion tree. */
export class LayoutNode extends Schema.Class<LayoutNode, { readonly brand: unique symbol }>(
  "Layout/LayoutNode",
)({
  id: SemanticId,
  parentId: Schema.optionalKey(SemanticId),
  role: ContainmentRole,
  documentOrder: NonNegativeInt,
  size: Size,
  labels: Schema.Array(MeasuredLabel),
  ports: Schema.Array(LayoutPort),
  children: Schema.Array(Schema.suspend((): Schema.Codec<LayoutNode, LayoutNodeEncoded> => LayoutNode)),
}) {}

/** One authored branch of one semantic transition. */
export class TransitionBranch extends Schema.Class<TransitionBranch, { readonly brand: unique symbol }>(
  "Layout/TransitionBranch",
)({
  id: SemanticId,
  sourcePortId: SemanticId,
  targetPortId: SemanticId,
  documentOrder: NonNegativeInt,
}) {}

/**
 * Semantic routing mode selected before provider geometry exists.
 * `Direct` routes from authored source to target; `Reentering` requires one
 * provider-owned exit and re-entry loop through the distinct `reentryPortId`.
 */
export const TransitionRouting = Schema.Union([
  Schema.TaggedStruct("Direct", {}),
  Schema.TaggedStruct("Reentering", { reentryPortId: SemanticId }),
])
export type TransitionRouting = typeof TransitionRouting.Type

/** One semantic transition, including all authored target branches. */
export class LayoutTransition extends Schema.Class<LayoutTransition, { readonly brand: unique symbol }>(
  "Layout/LayoutTransition",
)({
  id: SemanticId,
  ownerNodeId: SemanticId,
  routing: TransitionRouting,
  label: MeasuredLabel,
  documentOrder: NonNegativeInt,
  branches: Schema.Array(TransitionBranch),
}) {}

/** Candidate strategies considered by the hierarchical layout provider. */
export const LayoutCandidate = Schema.Literals(["right", "down"])
export type LayoutCandidate = typeof LayoutCandidate.Type

/** First tournament tier that distinguished the selected direction. */
export const LayoutDecisionTier = Schema.Literals([
  "admission",
  "nonOrthogonal",
  "crossings",
  "materialFit",
  "grossRoutes",
  "fit",
  "bends",
  "routeExcess",
  "downTieBreak",
])
export type LayoutDecisionTier = typeof LayoutDecisionTier.Type

/** One total-order tournament decision. */
export class LayoutDecision extends Schema.Class<LayoutDecision, { readonly brand: unique symbol }>(
  "Layout/LayoutDecision",
)({
  direction: LayoutCandidate,
  tier: LayoutDecisionTier,
}) {}

/** Diagram stage content box in CSS pixels. */
export class ViewportConstraint extends Schema.Class<ViewportConstraint, { readonly brand: unique symbol }>(
  "Layout/ViewportConstraint",
)({
  width: PositiveFinite,
  height: PositiveFinite,
  padding: NonNegativeFinite,
}) {}

/** Complete Schema-owned layout request; cache identity is anatomySignature + viewport. */
export class LayoutRequest extends Schema.Class<LayoutRequest, { readonly brand: unique symbol }>(
  "Layout/LayoutRequest",
)({
  generation: LayoutGeneration,
  anatomySignature: Schema.String,
  viewport: ViewportConstraint,
  roots: Schema.Array(LayoutNode),
  transitions: Schema.Array(LayoutTransition),
}) {}

/** Positioned semantic node/region. */
export class PositionedNode extends Schema.Class<PositionedNode, { readonly brand: unique symbol }>(
  "Layout/PositionedNode",
)({
  id: SemanticId,
  bounds: Bounds,
}) {}

/** Positioned semantic port. */
export class PositionedPort extends Schema.Class<PositionedPort, { readonly brand: unique symbol }>(
  "Layout/PositionedPort",
)({
  id: SemanticId,
  point: Point,
}) {}

/** Positioned transition label. */
export class PositionedLabel extends Schema.Class<PositionedLabel, { readonly brand: unique symbol }>(
  "Layout/PositionedLabel",
)({
  id: SemanticId,
  bounds: Bounds,
}) {}

/** One routed section for one semantic branch. */
export class RoutedSection extends Schema.Class<RoutedSection, { readonly brand: unique symbol }>(
  "Layout/RoutedSection",
)({
  id: SemanticId,
  branchId: SemanticId,
  order: NonNegativeInt,
  terminal: Schema.Boolean,
  start: Point,
  bends: Schema.Array(Point),
  end: Point,
}) {}

/** Stable application route junction (geometry only, never a focus target). */
export class RoutedJunction extends Schema.Class<RoutedJunction, { readonly brand: unique symbol }>(
  "Layout/RoutedJunction",
)({
  id: SemanticId,
  transitionId: SemanticId,
  point: Point,
}) {}

/** All routed branches grouped under one authored transition. */
export class RoutedTransition extends Schema.Class<RoutedTransition, { readonly brand: unique symbol }>(
  "Layout/RoutedTransition",
)({
  transitionId: SemanticId,
  sections: Schema.Array(RoutedSection),
  junctions: Schema.Array(RoutedJunction),
}) {}

/** Complete coherent application geometry result. */
export class LayoutResult extends Schema.Class<LayoutResult, { readonly brand: unique symbol }>(
  "Layout/LayoutResult",
)({
  generation: LayoutGeneration,
  anatomySignature: Schema.String,
  decision: LayoutDecision,
  contentSize: Size,
  nodes: Schema.Array(PositionedNode),
  ports: Schema.Array(PositionedPort),
  labels: Schema.Array(PositionedLabel),
  transitions: Schema.Array(RoutedTransition),
}) {}

/** Geometry consumed by a pure renderer after layout has been accepted. */
export interface AcceptedGeometry {
  readonly decision: LayoutDecision
  readonly contentSize: Size
  readonly nodes: ReadonlyArray<PositionedNode>
  readonly ports: ReadonlyArray<PositionedPort>
  readonly labels: ReadonlyArray<PositionedLabel>
  readonly transitions: ReadonlyArray<RoutedTransition>
}

/** Request violates the application geometry contract. */
export class InvalidLayoutInput extends Schema.TaggedError<
  InvalidLayoutInput,
  { readonly brand: unique symbol }
>()("InvalidLayoutInput", {
  generation: LayoutGeneration,
  reason: Schema.String,
}) {}

/** Selected provider cannot currently perform layout. */
export class LayoutUnavailable extends Schema.TaggedError<
  LayoutUnavailable,
  { readonly brand: unique symbol }
>()("LayoutUnavailable", {
  generation: LayoutGeneration,
  reason: Schema.String,
}) {}

/** Provider failed without exposing provider-specific error data. */
export class LayoutFailed extends Schema.TaggedError<LayoutFailed, { readonly brand: unique symbol }>()(
  "LayoutFailed",
  {
    generation: LayoutGeneration,
    reason: Schema.String,
  },
) {}

/** Closed layout failure union. */
export type LayoutFailure = InvalidLayoutInput | LayoutUnavailable | LayoutFailed

/** Acknowledges complete provider disposal. */
export class LayoutDisposed extends Schema.TaggedClass<LayoutDisposed, { readonly brand: unique symbol }>()(
  "LayoutDisposed",
  {},
) {}

/** Provider disposal did not complete cleanly. */
export class LayoutDisposalFailed extends Schema.TaggedError<
  LayoutDisposalFailed,
  { readonly brand: unique symbol }
>()("LayoutDisposalFailed", {
  reason: Schema.String,
}) {}

/** One scoped, swappable layout-provider service contract. */
export interface Service {
  readonly layout: (request: LayoutRequest) => Effect.Effect<LayoutResult, LayoutFailure>
  readonly dispose: Effect.Effect<LayoutDisposed, LayoutDisposalFailed>
}

/** Context key for the swappable layout provider. */
export class Layout extends Context.Service<Layout, Service>()("@radiantops/motive-ui/Layout") {}
