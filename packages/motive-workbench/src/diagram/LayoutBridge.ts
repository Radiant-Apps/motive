import * as Layout from "@radiantops/motive-ui/Layout"
import type { StatechartReadModel } from "@radiantops/motive-ui/ReadModel"
import { Effect, Result, Schema } from "effect"
import { projectScene, type DiagramScene } from "./Geometry.js"
import { layoutCacheFor } from "./LayoutCache.js"
import { diagramAnatomy, measureAnatomy, type DiagramAnatomy, type LayoutConstraints } from "./Measure.js"

/** The projection inputs are immutable. Two instances can share a projection
 * without sharing a camera, a request counter, or Worker ownership. */
const models = new WeakMap<StatechartReadModel, DiagramAnatomy>()
const scenes = new WeakMap<Layout.LayoutResult, DiagramScene>()
export function anatomyFor(model: StatechartReadModel) {
  let anatomy = models.get(model)
  if (!anatomy) {
    anatomy = diagramAnatomy(model)
    models.set(model, anatomy)
  }
  return anatomy
}
export function sceneFor(anatomy: DiagramAnatomy, layout: Layout.LayoutResult) {
  if (layout.anatomySignature !== anatomy.signature) throw new RangeError("Stale diagram layout")
  let scene = scenes.get(layout)
  if (!scene) {
    scene = projectScene(anatomy, layout)
    scenes.set(layout, scene)
  }
  return scene
}

/** Only measured geometry belongs to the view. The model, timeline, active
 * configuration and brush never enter this state or the request key. */
export const LayoutFrame = Schema.Struct({
  generation: Schema.Int,
  signature: Schema.String,
  viewport: Schema.NullOr(Layout.ViewportConstraint),
  geometry: Schema.NullOr(Layout.LayoutResult),
  failure: Schema.NullOr(Schema.String),
})
export type LayoutFrame = typeof LayoutFrame.Type
export const emptyLayout: LayoutFrame = {
  generation: 0,
  signature: "",
  viewport: null,
  geometry: null,
  failure: null,
}

export const LayoutReply = Schema.Union([
  Schema.TaggedStruct("Discarded", {}),
  Schema.TaggedStruct("Positioned", { layout: Layout.LayoutResult }),
  Schema.TaggedStruct("LayoutError", {
    anatomySignature: Schema.String,
    error: Schema.Union([Layout.InvalidLayoutInput, Layout.LayoutFailed, Layout.LayoutUnavailable]),
  }),
])
export type LayoutReply = typeof LayoutReply.Type

/** Advance the fence synchronously, before scheduling any effects. A replica
 * of a request in flight is as much a cache hit as a settled one. */
export function planLayout(
  frame: LayoutFrame,
  anatomy: DiagramAnatomy,
  bounds: LayoutConstraints,
  cached?: Layout.LayoutResult,
): { readonly frame: LayoutFrame; readonly request?: Layout.LayoutRequest } {
  const { width, height, padding = 12 } = bounds
  const previous = frame.viewport
  if (
    frame.signature === anatomy.signature &&
    previous &&
    previous.width === width &&
    previous.height === height &&
    previous.padding === padding
  )
    return { frame }
  const generation = frame.generation + 1
  if (cached && cached.anatomySignature === anatomy.signature) {
    const stamped =
      cached.generation.value === generation
        ? cached
        : new Layout.LayoutResult({
            generation: new Layout.LayoutGeneration({ value: generation }),
            anatomySignature: cached.anatomySignature,
            decision: cached.decision,
            contentSize: cached.contentSize,
            nodes: cached.nodes,
            ports: cached.ports,
            labels: cached.labels,
            transitions: cached.transitions,
          })
    const existingScene = scenes.get(cached)
    if (existingScene) scenes.set(stamped, existingScene)
    return {
      frame: {
        generation,
        signature: anatomy.signature,
        viewport: new Layout.ViewportConstraint({ width, height, padding }),
        geometry: stamped,
        failure: null,
      },
    }
  }
  const request = measureAnatomy(anatomy, { width, height, padding }, generation)
  return {
    frame: {
      generation,
      signature: anatomy.signature,
      viewport: request.viewport,
      geometry: frame.signature === anatomy.signature ? frame.geometry : null,
      failure: null,
    },
    request,
  }
}

/** A result supplied by a provider must also identify its own request.
 * Never relabel a late result with the generation of the current request. */
export function performLayout(
  request: Layout.LayoutRequest,
): Effect.Effect<LayoutReply, never, Layout.Layout> {
  return Effect.gen(function* () {
    const service = yield* Layout.Layout
    const outcome = yield* Effect.result(service.layout(request))
    // A provider echoing the wrong generation must not be able to settle a
    // different request, even if its bogus stamp happens to be current.
    if (Result.isFailure(outcome)) {
      if (outcome.failure.generation.value !== request.generation.value)
        return { _tag: "Discarded" as const }
      return {
        _tag: "LayoutError" as const,
        anatomySignature: request.anatomySignature,
        error: outcome.failure,
      }
    }
    if (
      outcome.success.generation.value !== request.generation.value ||
      outcome.success.anatomySignature !== request.anatomySignature
    )
      return { _tag: "Discarded" as const }
    layoutCacheFor(service).set(request.viewport, outcome.success)
    return { _tag: "Positioned" as const, layout: outcome.success }
  })
}

export function settleLayout(frame: LayoutFrame, reply: LayoutReply): LayoutFrame {
  if (reply._tag === "Discarded") return frame
  const { generation, anatomySignature } =
    reply._tag === "Positioned"
      ? reply.layout
      : { generation: reply.error.generation, anatomySignature: reply.anatomySignature }
  if (
    frame.signature !== anatomySignature ||
    frame.generation !== generation.value ||
    frame.failure !== null ||
    frame.geometry?.generation.value === frame.generation
  )
    return frame
  return reply._tag === "Positioned"
    ? { ...frame, geometry: reply.layout }
    : { ...frame, geometry: null, failure: reply.error.reason }
}

/** A host that owns its geometry can feed the resulting LayoutResult to the
 * diagram slot. The Layer owns the Worker. Each bridge owns just its fence. */
export function makeLayoutBridge(onLayoutQuiescent?: (layout: Layout.LayoutResult) => void) {
  let frame = emptyLayout
  return {
    get current() {
      return frame
    },
    layout: (model: StatechartReadModel, viewport: LayoutConstraints) =>
      Effect.gen(function* () {
        const plan = planLayout(frame, anatomyFor(model), viewport)
        if (!plan.request)
          return frame.geometry?.generation.value === frame.generation ? frame.geometry : null
        frame = plan.frame
        // Never leave an interrupted request suppressing the next measurement.
        const invalidate = () => {
          if (frame === plan.frame) frame = { ...frame, viewport: null }
        }
        const reply = yield* performLayout(plan.request).pipe(
          Effect.onInterrupt(() => Effect.sync(invalidate)),
        )
        if (reply._tag === "Discarded") {
          invalidate()
          return null
        }
        const next = settleLayout(frame, reply)
        if (next === frame) return null
        frame = next
        if (reply._tag === "LayoutError") return yield* reply.error
        onLayoutQuiescent?.(reply.layout)
        return reply.layout
      }),
  }
}
