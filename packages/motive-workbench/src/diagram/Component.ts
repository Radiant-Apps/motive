import * as Layout from "@radiantops/motive-ui/Layout"
import * as ReadModel from "@radiantops/motive-ui/ReadModel"
import { Effect, Option, Predicate, Result, Schema } from "effect"
import { Command, Component, Mount, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import type { DiagramProps, DiagramRenderer } from "../Contracts.js"
import { type DiagramAnatomy, initialSignals } from "./Measure.js"
import { drawScene, type Vector } from "./Svg.js"
import { selectionPaint, type SelectionPaint } from "./Paint.js"
import type { Drawing } from "./Morph.js"
import { headerHeight, type DiagramScene } from "./Geometry.js"
import {
  FrameEvent,
  frameEvent,
  hostTag,
  installDiagramHost,
  listeningEvent,
  type Binding,
} from "./Interaction.js"
import { bindActiveLayoutService, getActiveCachedLayout } from "./LayoutCache.js"
import { symbols } from "./Ownership.js"
import { diagramCss } from "./Style.js"
import {
  anatomyFor,
  emptyLayout,
  LayoutFrame,
  LayoutReply,
  performLayout,
  planLayout,
  sceneFor,
  settleLayout,
} from "./LayoutBridge.js"

// Props are borrowed from the host. They include event sinks that cannot
// cross the serialization boundary. Only the frame model is hydrated.
const Props = Schema.declare<DiagramProps>(
  (value): value is DiagramProps =>
    Predicate.hasProperty(value, "model") &&
    value.model instanceof ReadModel.StatechartReadModel &&
    Predicate.hasProperty(value, "layout") &&
    (value.layout === null || value.layout instanceof Layout.LayoutResult),
)
const Frame = Schema.Struct({
  layout: LayoutFrame,
  tier: Schema.Literals(["macro", "mid", "focus"]),
  zoom: Schema.Finite,
  legend: Schema.Boolean,
})
type Frame = typeof Frame.Type
const Message = Schema.Union([
  FrameEvent,
  LayoutReply,
  Schema.TaggedStruct("Rebind", {}),
  Schema.TaggedStruct("Legend", { open: Schema.Boolean }),
])
type Message = typeof Message.Type
type HtmlView<Msg, Props = unknown> = Component.ViewHelper<Props, Msg, Html.Elements, {}, never, {}>
type H = HtmlView<Message, DiagramProps>
type Content = View.Content<Message>

class MeasureDiagram extends Command.Service<MeasureDiagram>()(
  "@radiantops/motive-workbench/MeasureDiagram",
  {
    args: { request: Layout.LayoutRequest },
    success: LayoutReply,
    mode: "concurrent",
  },
) {}

// The host may already have supplied settled layout. Otherwise borrow its
// scoped service. The same diagram renders as a document without a Worker.
const measurements = MeasureDiagram.toLayer(
  Effect.gen(function* () {
    installDiagramHost()
    const service = yield* Effect.serviceOption(Layout.Layout)
    bindActiveLayoutService(Option.getOrUndefined(service))
    return ({ request }) =>
      Option.isSome(service)
        ? performLayout(request).pipe(Effect.provideService(Layout.Layout, service.value))
        : Effect.succeed({
            _tag: "LayoutError" as const,
            anatomySignature: request.anatomySignature,
            error: new Layout.LayoutUnavailable({
              generation: request.generation,
              reason: "Provide Layout.Layout or pass the diagram a settled layout.",
            }),
          })
  }),
)

const legendKey = "motive.motive.diagram.legend.open"

function setLegend(open: boolean): Message {
  try {
    window.localStorage.setItem(legendKey, String(open))
  } catch {
    // A blocked or full store should never prevent opening the key.
  }
  return { _tag: "Legend", open }
}

// While Effect UI adopts a page from the server, it attaches no handlers until
// the view's Layer is ready. This mount waits for the Layer, so the view can hear
// the reply.
const Listening = Mount.make("@radiantops/motive-workbench/DiagramListening", {}, (host) =>
  Effect.sync(() => {
    if (host instanceof HTMLElement) {
      host.dispatchEvent(new Event(listeningEvent))
      try {
        if (window.localStorage.getItem(legendKey) === "true")
          return { _tag: "Legend" as const, open: true }
      } catch {
        // Adopt the server's closed state when storage is unavailable.
      }
    }
    return Component.noop
  }),
)

function vectorView(h: H, shape: Vector): Content {
  const children =
    typeof shape.children === "string"
      ? shape.children
      : shape.children.map((child) => vectorView(h, child))
  const key =
    shape.attributes["data-route"] ??
    shape.attributes["data-state"] ??
    (shape.attributes["data-status"] !== undefined ? "status" : undefined)
  const node = h.el(shape.tag)
  return (key ? node.key(key) : node).attrs(shape.attributes).children(children)
}

function toolbar(h: H, frame: Frame) {
  const legendId = h.id("legend")
  const tool = (action: string, label: string, content: string | Content) =>
    h.button
      .attrs({ type: "button", "aria-label": label, "data-camera-action": action, title: label })
      .children(content)
  const icon = (path: string) =>
    h.svg
      .attrs({
        width: "16",
        height: "16",
        viewBox: "0 0 16 16",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      })
      .children(h.path.attr("d", path))
  return h.div.attr("data-toolbar", "").children(
    h.div.attr("data-heading", "").children(
      h.svg
        .attrs({
          width: "20",
          height: "20",
          viewBox: "0 0 20 20",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.6",
          "stroke-linejoin": "round",
          "aria-hidden": "true",
        })
        .children(
          h.circle.attrs({ cx: "4", cy: "10", r: "2.4" }),
          h.rect.attrs({ x: "12", y: "1.5", width: "6", height: "6", rx: "1.7" }),
          h.rect.attrs({ x: "12", y: "12.5", width: "6", height: "6", rx: "1.7" }),
          h.path.attr("d", "M6.5 10H8Q9 10 9 9V6Q9 4.5 10.5 4.5H12M8 10Q9 10 9 11V14Q9 15.5 10.5 15.5H12"),
        ),
      h.strong(h.props.model.chartName),
    ),
    h.div.attrs({ "data-tools": "", role: "group", "aria-label": "Diagram controls" }).children(
      tool("out", "Zoom out", "−"),
      h.button
        .attrs({
          type: "button",
          "data-camera-action": "actual",
          title: "Actual size",
          "data-zoom": "",
        })
        .children(
          h.span.attr("data-zoom-value", "").children("100%"),
          h.span.attr("data-hidden", "").children("Reset to actual size"),
        ),
      tool("in", "Zoom in", "+"),
      tool("fit", "Fit diagram", icon("M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4")),
      h.span.attr("data-divider", ""),
      h.button
        .attrs({
          type: "button",
          "aria-expanded": frame.legend ? "true" : "false",
          "aria-label": "Legend",
          "aria-controls": legendId,
          "data-legend-toggle": "",
          title: "Legend",
        })
        .on("click", () => setLegend(!frame.legend))
        .children(icon("M1.5 3.5h3m-3 4.5h3m-3 4.5h3m2-9h8m-8 4.5h8m-8 4.5h8"), h.span("Legend")),
    ),
    legend(h, frame.legend, legendId, icon),
    h.span
      .attrs({
        "data-hidden": "",
        "data-zoom-live": "",
        role: "status",
        "aria-live": "polite",
        "aria-atomic": "true",
      })
      .children("Zoom 100%"),
  )
}

function legend(h: H, open: boolean, id: string, icon: (path: string) => Content) {
  // Terminal marks precede the name, while selection status follows it.
  const stateKey = (side: "left" | "right") => {
    const cx = side === "left" ? "7" : "17"
    return h.svg
      .attrs({ width: "24", height: "16", viewBox: "0 0 24 16", fill: "none", stroke: "currentColor" })
      .children(
        h.rect.attrs({ x: "1", y: "1", width: "22", height: "14", rx: "3" }),
        h.circle.attrs({ cx, cy: "8", r: "3.5" }),
        h.circle.attrs({ cx, cy: "8", r: "1.5", fill: "currentColor", stroke: "none" }),
      )
  }
  const key = (symbol: string | Content, label: string) =>
    h.div(h.b.attr("aria-hidden", "true").children(symbol), label)
  const group = (heading: string, ...items: Content[]) =>
    h.div.attr("data-key-group", "").children(h.strong(heading), items)
  return h.div
    .attrs({
      id,
      "data-legend": "",
      hidden: open ? undefined : "",
      role: "region",
      "aria-label": "Diagram legend",
      tabindex: "0",
    })
    .children(
      group(
        "State and transition",
        key("●", "Initial state"),
        key(icon("M2 3h12v10H2ZM2 6h12"), "Compound state"),
        key(icon("M2 3h12v10H2ZM8 3v10"), "Parallel state"),
        key(icon("M4 3v10m4-10v10m4-10v10"), "Parallel region"),
        key(h.span.attr("data-history-key", "").children("H"), "Shallow history"),
        key(h.span.attr("data-history-key", "").children("H*"), "Deep history"),
        key(icon("M5 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM5 8h10m-3-3 3 3-3 3"), "Parent stays active"),
        key(icon("M1 8h14m-3-3 3 3-3 3M6 4v8"), "Parent reenters"),
        key("↵", "Stay or reenter"),
        key("↑", "Escalate"),
        key(h.span.attr("data-done-key", "").children(stateKey("left")), "Done"),
        key(
          h.span.attr("data-error-key", "").children(icon("M5 1h6l4 4v6l-4 4H5l-4-4V5ZM8 4.5v4M8 11.5v.1")),
          "Error",
        ),
      ),
      group(
        "Work the state owns",
        ...Object.values(symbols).map(({ path, label }) => key(icon(path), label)),
      ),
      group(
        "Selected step",
        key(stateKey("right"), "Active"),
        key("⊕", "Entered"),
        key("⊖", "Exited"),
        key("±", "Entered and exited"),
        key("⟶", "Executed"),
        h.props.paintMode === "observed"
          ? key("×N", "Retained visits. Earlier visits may have expired.")
          : key("┄→", "Possible transition before guards"),
      ),
      h.p(
        h.props.onOpenAnatomy
          ? "Use the arrow keys to explore. Enter opens anatomy. Press 0 to fit."
          : "Use the arrow keys to explore. Press 0 to fit.",
      ),
    )
}

/** The untransformed HTML hierarchy owns semantic order. Every action has
 * one native button, regardless of the number of branches or junctions. */
function hierarchy(
  h: H,
  anatomy: DiagramAnatomy,
  paint: SelectionPaint,
  scene: DiagramScene | undefined,
  interactive: boolean,
) {
  const states = new Map(scene?.states.map((state) => [state.id, state]))
  const labels = new Map(scene?.routes.map((route) => [route.edge.id.value, route.label]))
  for (const state of scene?.states ?? [])
    for (const stay of state.stays) labels.set(stay.edge.id.value, stay.label)
  const edges = new Map(anatomy.edges.map((edge) => [edge.fact, edge]))
  // The arrow keys move between items, so Tab stops at the diagram once.
  const focused = h.props.focusedId
  const stop = focused && (states.has(focused) || labels.get(focused)) ? focused : "state:"
  function action(id: string, title: string, bounds?: Layout.Bounds, band?: number, tooltip?: string) {
    if (!interactive || !bounds) return h.span.attrs({ "data-semantic-id": id }).children(title)
    const height = band ?? bounds.height
    const length = (n: number) => `calc(${n}px * var(--motive-zoom))`
    return h.button
      .key(id)
      .attrs({
        type: "button",
        "data-anchor": id,
        "aria-label": title,
        title: tooltip,
        tabindex: id === stop ? "0" : "-1",
      })
      .style({
        left: length(bounds.x + bounds.width / 2),
        top: length(bounds.y + height / 2),
        width: length(bounds.width),
        height: length(height),
      })
  }
  function article(state: ReadModel.StateFact): Content {
    const id = "state:" + state.identity.path
    const { title, isActive, work } = paint.state(id, state)
    const node = states.get(id)
    const transitions = state.anatomy.transitions.map((fact) => {
      const edge = edges.get(fact)
      if (!edge) return undefined
      return action(edge.id.value, paint.route(edge).title, labels.get(edge.id.value))
    })
    return h.article
      .key(id)
      .attrs({
        class: !scene && isActive ? "motive-doc-active" : undefined,
        "aria-label": title,
        "data-state-path": state.identity.path,
        "data-semantic-id": id,
        "data-active": String(isActive),
        "data-region": state.containmentRole === "Region" ? "" : undefined,
      })
      .children(
        interactive
          ? action(
              id,
              title,
              node?.bounds,
              // On a leaf stay clear of the target over its first stay.
              state.children.length ? headerHeight : node?.stays.length ? 24 : undefined,
              work.length ? work.map((item) => item.title).join("\n") : undefined,
            )
          : h.strong(title),
        transitions,
        state.children.map(article),
      )
  }
  const tree = article(h.props.model.root)
  if (!scene) return h.div.attr("data-document-tree", "").children(tree)
  return interactive
    ? h.div.attr("data-anchors", "").children(tree)
    : h.div.attr("data-hidden", "").children(tree)
}

function body(
  h: H,
  frame: Frame,
  layout: Layout.LayoutResult | null,
  interactive: boolean,
  document: boolean,
): { content: Content[]; drawing?: Drawing } {
  const props = h.props
  const failure = (reason: string) => ({
    content: [h.div.attrs({ role: "alert", "data-notice": "" }).children(reason)],
  })
  if (!document && !props.layout && frame.layout.failure !== null) return failure(frame.layout.failure)
  if (props.signals?.unresolved.some((signal) => signal._tag !== "UnresolvedFocus"))
    return failure("The selected step refers to an unknown state or transition.")
  if (
    props.paintMode === "observed" &&
    props.temporalIndex &&
    props.temporalIndex.chartName !== props.model.chartName
  )
    return failure("Visit counts belong to a different chart.")
  const projected = Result.try(() => anatomyFor(props.model))
  if (Result.isFailure(projected))
    return failure("Cannot resolve this chart's states and transition targets.")
  const anatomy = projected.success
  const signals = props.signals === undefined && document ? initialSignals(anatomy.index) : props.signals
  const paint = selectionPaint(anatomy.edges, signals ? { ...props, signals } : props)
  if (!layout)
    return {
      content: document
        ? [hierarchy(h, anatomy, paint, undefined, false)]
        : [
            ...(props.continuity === "authored"
              ? [h.div.attr("data-pending-layout", "").children([])]
              : []),
            h.div.attrs({ "data-notice": "", role: "status" }).children("Laying out diagram…"),
          ],
    }
  if (layout.anatomySignature !== anatomy.signature) return failure("Layout does not match this chart.")
  const drawing = Result.try(() => sceneFor(anatomy, layout))
  if (Result.isFailure(drawing)) return failure("The layout is missing geometry for this chart.")
  const scene = drawing.success
  const intrinsic = document || props.viewportMode === "inline"
  const lod = intrinsic ? "focus" : frame.tier
  const zoom = intrinsic ? 1 : frame.zoom
  const shapes = drawScene(scene, paint, lod, zoom)
  const layers = shapes.map((shape) => vectorView(h, shape))
  const planes =
    !document && props.continuity === "authored"
      ? [
          h.g.key("scene").attr("data-diagram-scene", "").children(layers),
          h.g.key("shell").attr("data-diagram-shell", "").attr("aria-hidden", "true").children([]),
          h.g.key("exits").attr("data-diagram-exits", "").children([]),
        ]
      : layers
  const { width, height } = scene.size
  const measured = frame.layout.viewport
  const viewport = !intrinsic && measured && measured.width > 0 && measured.height > 0 ? measured : null
  const svg = h.svg
    .attrs({
      "data-motive-diagram": "",
      "data-lod": lod,
      "aria-hidden": "true",
      width: intrinsic ? String(width) : viewport ? String(viewport.width) : "100%",
      height: intrinsic ? String(height) : viewport ? String(viewport.height) : "100%",
      viewBox: intrinsic ? `0 0 ${width} ${height}` : undefined,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
    .style({
      fontVariantNumeric: "lining-nums tabular-nums",
      ...(intrinsic && { maxWidth: "100%", height: "auto" }),
    })
    .children(h.g.attr("data-camera", intrinsic ? undefined : "").children(planes))
  return {
    content: [svg, hierarchy(h, anatomy, paint, scene, interactive)],
    drawing: { scene, paint, lod, zoom, shapes },
  }
}

const isFrameEvent = Schema.is(FrameEvent)
function diagram(h: H, frame: Frame): Content {
  const props = h.props
  const document = props.presentation === "document"
  const mode = document ? "inline" : (props.viewportMode ?? "viewport")
  const interactive = mode === "viewport"
  const layout = props.layout ?? (document ? null : frame.layout.geometry)
  const label = props.ariaLabel ?? props.model.chartName + " statechart"
  const style = h.el("style").children(diagramCss)
  const attrs = {
    "data-motive-chart": "",
    "data-motive-theme": props.polarity ?? "system",
    "data-motive-motion": props.motion,
    "data-mode": mode,
    "aria-label": label,
    class: props.className,
  }
  const { content, drawing } = body(h, frame, layout, interactive, document)
  const stage = h.section
    .key("stage")
    .attrs({
      "data-stage": "",
      inert:
        interactive && frame.legend && (frame.layout.viewport?.width ?? Infinity) <= 510 ? "" : undefined,
      "aria-label": label,
      // Escape puts focus here. Tab goes to an item instead, once there is one.
      tabindex: interactive ? (drawing ? "-1" : "0") : undefined,
      "aria-busy": !document && !layout && !frame.layout.failure ? "true" : "false",
    })
    .children(content)
  if (document) return h.figure.attrs({ ...attrs, "data-document": "" }).children(style, stage)
  return h
    .el(hostTag)
    .attrs({ ...attrs, role: "group" })
    .prop("motiveFrame", { props, layout, drawing } satisfies Binding)
    .on(frameEvent, (payload) =>
      Predicate.hasProperty(payload, "detail") && isFrameEvent(payload.detail) ? payload.detail : undefined,
    )
    .onMount(Listening())
    .children(style, interactive && toolbar(h, frame), stage)
}

const DiagramComponent = Html.component({
  name: "StatechartDiagram",
  props: Props,
  model: Frame,
  message: Message,
  restore: false,
}).make({
  init: (): Frame => ({ layout: emptyLayout, tier: "focus", zoom: 1, legend: false }),
  update: ($, message) => {
    const { model, props } = $
    const previous = model.layout
    switch (message._tag) {
      case "Legend":
        return { ...model, legend: message.open }
      case "Detail":
        return { ...model, tier: message.tier, zoom: message.zoom }
      case "Positioned":
      case "LayoutError":
      case "Discarded": {
        const next = settleLayout(previous, message)
        return next === previous ? model : { ...model, layout: next }
      }
      case "Measure":
      case "Rebind": {
        const viewport =
          message._tag === "Measure"
            ? new Layout.ViewportConstraint({ width: message.width, height: message.height, padding: 12 })
            : previous.viewport
        // The frame reports a size once. Keep it while there is nothing to lay out.
        const idle = {
          ...model,
          layout: { ...emptyLayout, generation: previous.generation + 1, viewport },
        }
        if (props.layout || props.presentation === "document") return idle
        if (!viewport) return model
        const projected = Result.try(() => anatomyFor(props.model))
        if (Result.isFailure(projected)) return idle
        const cached = getActiveCachedLayout(projected.success.signature, viewport)
        const plan = planLayout(previous, projected.success, viewport, cached)
        return plan.request
          ? $.set({ ...model, layout: plan.frame }).run(
              Command.skipOnRestore(MeasureDiagram.make({ request: plan.request })),
            )
          : plan.frame === previous
            ? model
            : { ...model, layout: plan.frame }
      }
    }
  },
  onPropsChange: (props, previous) =>
    props.model !== previous.model ||
    props.layout !== previous.layout ||
    props.presentation !== previous.presentation
      ? { _tag: "Rebind" }
      : undefined,
  view: diagram,
})

/** With layout:null a live host borrows Layout.Layout. Supply an accepted
 * result to take ownership of layout, or presentation:"document" for SSR. */
export const StatechartDiagram = Component.provide(DiagramComponent, measurements)

export function diagramView<Msg>(
  h: HtmlView<Msg>,
  props: DiagramProps,
  key = "diagram",
): View.Content<Msg> {
  return StatechartDiagram(h, { key, props })
}

/** In a Workbench view pass renderDiagram: renderStatechartDiagram(h). */
export function renderStatechartDiagram<Msg>(
  h: HtmlView<Msg>,
  key = "diagram",
): DiagramRenderer<View.Content<Msg>> {
  return (props) => diagramView(h, props, key)
}
