import * as Layout from "@radiantops/motive-ui/Layout"
import { Schema } from "effect"
import type { BrushHighlight, DiagramCameraState, DiagramProps, SemanticLodTier } from "../Contracts.js"
import {
  cameraTransform,
  fitBoundsToViewport,
  panBy,
  pinchCamera,
  snapCamera,
  wheelCamera,
  zoomAt,
  zoomToCursor,
  type Pinch,
  type Point,
  type Viewport,
} from "./Camera.js"
import { advanceAuthoredFlight, advanceFlight, flyTo, type Flight } from "./CameraMotion.js"
import { morphDuration, type Pose } from "./Continuity.js"
import { beginMorph, paintMorph, type Drawing } from "./Morph.js"
import { resolveLod } from "./Lod.js"
import { svgTransform } from "./Svg.js"

export const FrameEvent = Schema.Union([
  Schema.TaggedStruct("Measure", { width: Schema.Finite, height: Schema.Finite }),
  Schema.TaggedStruct("Detail", { zoom: Schema.Finite, tier: Schema.Literals(["macro", "mid", "focus"]) }),
])
type FrameEvent = typeof FrameEvent.Type

export interface Binding {
  readonly drawing: Drawing | undefined
  readonly props: DiagramProps
  readonly layout: Layout.LayoutResult | null
}

export const hostTag = "motive-diagram-viewport"
export const frameEvent = "motive-frame"
/** Sent by the view once it can hear the frame. */
export const listeningEvent = "motive-listening"
const quiescent = "motive-layout-quiescent"

/** Observe a fitted, committed frame, including geometry supplied by a host. */
export function onLayoutQuiescent(container: Element, onReady: (layout: Layout.LayoutResult) => void) {
  const receive = (event: Event) => {
    if (event instanceof CustomEvent && event.detail instanceof Layout.LayoutResult) onReady(event.detail)
  }
  container.addEventListener(quiescent, receive)
  return () => container.removeEventListener(quiescent, receive)
}

/** A native element gives the frame an exact connect/disconnect lifetime.
 * Only the live browser host needs it. The HTML and SVG children, labels,
 * controls, and updates all belong to the effect/ui view. */
export function installDiagramHost() {
  if (typeof customElements === "undefined" || customElements.get(hostTag)) return
  customElements.define(
    hostTag,
    class extends HTMLElement {
      private binding?: Binding
      private controller: ReturnType<typeof connect> | undefined
      private queued = false
      set motiveFrame(binding: Binding) {
        this.binding = binding
        this.schedule()
      }
      connectedCallback() {
        // A value written before the element was defined hides the setter.
        if (Object.hasOwn(this, "motiveFrame")) {
          const binding = this.motiveFrame
          Reflect.deleteProperty(this, "motiveFrame")
          this.motiveFrame = binding
        }
        this.schedule()
      }
      disconnectedCallback() {
        this.controller?.dispose()
        this.controller = undefined
      }
      private schedule() {
        if (this.queued) return
        this.queued = true
        // The host writes properties before patching children. Only touch the
        // stage after that same commit, including during hydration.
        queueMicrotask(() => {
          this.queued = false
          if (!this.isConnected || !this.binding) return
          this.controller ??= connect(this, this.binding)
          this.controller.update(this.binding)
        })
      }
    },
  )
}

function required(host: Element, selector: string) {
  const node = host.querySelector<HTMLElement>(selector)
  if (!node) throw new Error("Missing diagram element " + selector)
  return node
}

function semantic(target: EventTarget | null) {
  const object =
    target instanceof Element
      ? target.closest<HTMLElement>("[data-anchor],[data-route],[data-state]")
      : null
  const id = object?.dataset.anchor ?? object?.dataset.route ?? object?.dataset.state
  return id?.startsWith("state:") || id?.startsWith("transition:") ? id : undefined
}

// The native buttons and the wide route strokes provide a 24px target even
// when zoomed out. Give the visible SVG underneath those halos first refusal.
// Browser hit testing already accounts for font metrics, transforms and clips.
function pointerTarget(stage: HTMLElement, event: PointerEvent) {
  const hits = stage.ownerDocument.elementsFromPoint?.(event.clientX, event.clientY) ?? []
  for (const hit of hits) {
    if (hit === stage) break
    if (!(hit instanceof SVGElement) || !stage.contains(hit)) continue
    if (
      hit.matches(
        "text, [data-edge-label] *, [data-internal-anchor] circle, [data-node-hit], [data-kind='History'] > circle",
      )
    ) {
      const id = semantic(hit)
      if (id) return id
    }
  }
  return semantic(event.target)
}

interface Press {
  readonly start: Point
  readonly id: string | undefined
  point: Point
  dragged: boolean
  pinched: boolean
}

function connect(host: HTMLElement, first: Binding) {
  const stage = required(host, "[data-stage]")
  const lifetime = new AbortController()
  const options = { signal: lifetime.signal }
  // The timeline owns pointer capture. Pause once per drag, including
  // cancellation, without observing the DOM or polling each selected step.
  const workbench = host.closest<HTMLElement>(".motive-wb")
  function scrub(event: PointerEvent) {
    if (event.target instanceof Element && event.target.matches(".mw-track"))
      host.toggleAttribute("data-scrubbing", event.type === "gotpointercapture")
  }
  workbench?.addEventListener("gotpointercapture", scrub, options)
  workbench?.addEventListener("lostpointercapture", scrub, options)
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")
  let props = first.props
  let layout: Layout.LayoutResult | null = null
  let view: Viewport = { width: 0, height: 0 }
  let camera: DiagramCameraState = { cx: 0, cy: 0, zoom: 1, dpr: window.devicePixelRatio || 1 }
  let svg: SVGSVGElement | null = null
  let layer: Element | null = null
  let anchors: HTMLElement | null = null
  let zoomText: HTMLElement | null = null
  let live: HTMLElement | null = null
  let tier: SemanticLodTier | undefined
  let drawnZoom = 1
  let flight: Flight | undefined
  let framing: { initial: Flight; started: number; duration: number } | undefined
  let animation: number | undefined
  let lastTime = 0
  let drawing: Drawing | undefined
  let morph: ReturnType<typeof beginMorph> | undefined
  let fitting = false
  let suspended: Pose | undefined
  const pressed = new Map<number, Press>()
  let suppressClick = false
  let hover: string | undefined
  const interactive = () => (props.viewportMode ?? "viewport") === "viewport"
  const instant = () => reduced?.matches || props.motion === "reduced"
  const local = (event: MouseEvent): Point => {
    const rect = stage.getBoundingClientRect()
    return { x: event.clientX - rect.x, y: event.clientY - rect.y }
  }
  const emit = (detail: FrameEvent) =>
    host.dispatchEvent(new CustomEvent(frameEvent, { detail, bubbles: true }))

  function present(next: DiagramCameraState) {
    camera = next
    const { tx, ty, scale } = cameraTransform(camera, view)
    layer?.setAttribute("transform", svgTransform(camera, view))
    if (anchors) {
      anchors.style.transform = `translate(${tx}px,${ty}px)` + (morph ? ` scale(${scale})` : "")
      if (!morph) anchors.style.setProperty("--motive-zoom", String(scale))
    }
    const value = Math.round(scale * 100) + "%"
    if (zoomText && zoomText.textContent !== value) zoomText.textContent = value
    if (live && live.textContent !== "Zoom " + value && !flight) live.textContent = "Zoom " + value
    // Never interrupt an active morph or authored camera flight with a mid-flight
    // Effect UI re-render; settle() flushes any needed LOD/zoom update once at rest.
    if (!morph && !framing) {
      const level = resolveLod(scale, tier)
      if (level !== tier || (level !== "macro" && (scale < drawnZoom * 0.83 || scale > drawnZoom * 1.25))) {
        tier = level
        drawnZoom = scale
        emit({ _tag: "Detail", tier, zoom: scale })
      }
    }
    props.onCameraChange?.(camera)
  }
  function settle() {
    if (flight || morph) return
    if (animation !== undefined) window.cancelAnimationFrame(animation)
    animation = undefined
    host.removeAttribute("data-diagram-morphing")
    const { scale } = cameraTransform(camera, view)
    const level = resolveLod(scale, tier)
    if (
      layout &&
      view.width > 0 &&
      view.height > 0 &&
      (level !== tier || (level !== "macro" && (scale < drawnZoom * 0.83 || scale > drawnZoom * 1.25)))
    ) {
      tier = level
      drawnZoom = scale
      emit({ _tag: "Detail", tier, zoom: scale })
    }
    if (!fitting || !layout) return
    fitting = false
    host.dispatchEvent(new CustomEvent(quiescent, { detail: layout, bubbles: true }))
  }
  function stop() {
    flight = undefined
    framing = undefined
    host.removeAttribute("data-moving")
    settle()
  }
  function schedule() {
    if (animation !== undefined) return
    lastTime = performance.now()
    animation = window.requestAnimationFrame(frame)
  }
  function frame(time: number) {
    animation = undefined
    const fitAt = framing && morph?.fitAt
    const ended = morph && !morph.advance(time)
    if (ended) morph = undefined
    if (flight && fitAt !== undefined) {
      // Keep the outgoing picture in its own camera. A dropped frame can
      // skip the transparent instant, so switch before the first new paint.
      if (time >= fitAt) {
        const target = flight.target
        flight = undefined
        framing = undefined
        host.removeAttribute("data-moving")
        present(target)
      }
    } else if (flight) {
      if (framing && time < framing.started) framing.started = time - 16
      const result = framing
        ? advanceAuthoredFlight(
            framing.initial,
            view,
            Math.max(0, time - framing.started),
            framing.duration,
          )
        : advanceFlight(flight, view, Math.max(0, time - lastTime) / 1000)
      flight = result.flight
      if (!flight) {
        framing = undefined
        host.removeAttribute("data-moving")
      }
      present(result.camera)
    } else if (ended) present(camera)
    lastTime = time
    if (flight || morph) animation = window.requestAnimationFrame(frame)
    else settle()
  }
  function move(goal: DiagramCameraState, authored = false) {
    framing = undefined
    if (instant()) {
      flight = undefined
      host.removeAttribute("data-moving")
      present(snapCamera(goal, view))
      settle()
      return
    }
    flight = flyTo(camera, view, goal, flight)
    if (authored)
      framing = { initial: flight, started: performance.now(), duration: morph?.duration ?? morphDuration }
    host.setAttribute("data-moving", "")
    schedule()
  }
  function respectMotion() {
    const disabled = fitting && props.continuity !== "authored"
    if (!instant() && !disabled) return
    const target = flight?.target
    if (morph || target) {
      morph?.finish()
      morph = undefined
      framing = undefined
      flight = undefined
      host.removeAttribute("data-moving")
      present(target ?? camera)
      settle()
    }
  }
  reduced?.addEventListener("change", respectMotion, options)
  function fit() {
    if (!layout || !view.width || !view.height) return
    if (!morph) {
      fitting = false
      stop()
    }
    fitting = true
    if (props.viewportMode !== "inline" && !(morph && pressed.size)) {
      const target = fitBoundsToViewport(layout.contentSize, view, window.devicePixelRatio || 1)
      if (morph) move(target, true)
      else {
        tier = undefined
        present(target)
      }
    }
    settle()
  }
  function syncSvgSize() {
    if (props.viewportMode === "inline" || props.presentation === "document") return
    if (!(view.width > 0 && view.height > 0)) return
    if (!svg?.isConnected) svg = stage.querySelector<SVGSVGElement>("svg[data-motive-diagram]")
    if (!svg) return
    const width = String(view.width)
    const height = String(view.height)
    if (svg.getAttribute("width") !== width) svg.setAttribute("width", width)
    if (svg.getAttribute("height") !== height) svg.setAttribute("height", height)
  }
  function resize() {
    const width = stage.clientWidth
    // Intrinsic height is an output of layout. Do not feed it back as an
    // input to the next request.
    const height = props.viewportMode === "inline" ? Math.round(width * 0.625) : stage.clientHeight
    if (!(width > 0 && height > 0)) return
    if (width === view.width && height === view.height) {
      if (camera.dpr !== (window.devicePixelRatio || 1))
        present({ ...camera, dpr: window.devicePixelRatio || 1 })
      return
    }
    view = { width, height }
    host.style.setProperty("--motive-stage-height", height + "px")
    syncSvgSize()
    emit({ _tag: "Measure", width, height })
    if (props.layout) fit()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(stage)
  window.addEventListener("resize", resize, options)
  // The view missed every report made before this. Say the latest again.
  host.addEventListener(
    listeningEvent,
    () => {
      if (view.width) emit({ _tag: "Measure", ...view })
      if (tier) emit({ _tag: "Detail", tier, zoom: drawnZoom })
    },
    options,
  )

  function control(action: string) {
    if (!layout) return
    const target = flight?.target ?? camera
    const center = { x: view.width / 2, y: view.height / 2 }
    if (action === "fit") move(fitBoundsToViewport(layout.contentSize, view, camera.dpr))
    else
      move(zoomAt(target, view, center, action === "in" ? 1.25 : action === "out" ? 0.8 : 1 / target.zoom))
  }
  function brush(id: string | undefined) {
    if (id === hover) return
    hover = id
    for (const button of targets()) button.toggleAttribute("data-hovered", button.dataset.anchor === id)
    const next: BrushHighlight = !id
      ? {}
      : id.startsWith("state:")
        ? { hoveredStateId: id }
        : { hoveredTransitionId: id }
    props.onBrushChange?.(next)
  }
  function targets() {
    return Array.from(stage.querySelectorAll<HTMLButtonElement>("[data-anchor]"))
  }
  function focus(id: string) {
    targets()
      .find((node) => node.dataset.anchor === id)
      ?.focus({ preventScroll: true })
  }
  function reveal(node: Element) {
    // Never clobber an authored fit-to-viewport camera flight with a pan
    // computed against transient mid-morph bounds.
    if (framing || morph) return
    const box = node.getBoundingClientRect()
    const frame = stage.getBoundingClientRect()
    const shift = (start: number, end: number, lo: number, hi: number) => {
      if (start <= lo && end >= hi) return 0
      return start < lo + 8 ? lo + 8 - start : end > hi - 8 ? hi - 8 - end : 0
    }
    const x = shift(box.left, box.right, frame.left, frame.right)
    const y = shift(box.top, box.bottom, frame.top, frame.bottom)
    if (x || y) move(panBy(camera, { x, y }))
  }
  stage.addEventListener(
    "focusin",
    (event) => {
      const id = semantic(event.target)
      if (!id || !(event.target instanceof HTMLElement)) return
      brush(id)
      props.onFocus?.(id)
      reveal(event.target)
    },
    options,
  )
  stage.addEventListener("focusout", () => brush(undefined), options)
  stage.addEventListener(
    "pointerover",
    (event) => {
      if (!pressed.size && interactive()) brush(pointerTarget(stage, event))
    },
    options,
  )
  stage.addEventListener(
    "pointerout",
    (event) => {
      if (!pressed.size && interactive() && !semantic(event.relatedTarget)) brush(undefined)
    },
    options,
  )
  stage.addEventListener("pointerleave", () => brush(undefined), options)
  // Dismiss the legend before the stage or an enclosing Workbench handles Escape.
  host.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.isComposing) return
      const toggle = host.querySelector<HTMLButtonElement>('[data-legend-toggle][aria-expanded="true"]')
      if (!toggle) return
      event.stopPropagation()
      event.preventDefault()
      toggle.focus({ preventScroll: true })
      toggle.click()
    },
    { ...options, capture: true },
  )
  stage.addEventListener(
    "keydown",
    (event) => {
      if (!interactive() || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
      const id = semantic(event.target)
      const key = event.key
      const items = targets()
      const index = items.findIndex((node) => node.dataset.anchor === id)
      let next: number | undefined
      switch (key) {
        case "ArrowRight":
        case "ArrowDown":
          next = Math.min(items.length - 1, index + 1)
          break
        case "ArrowLeft":
        case "ArrowUp":
          next = index < 0 ? items.length - 1 : Math.max(0, index - 1)
          break
        case "Home":
          next = 0
          break
        case "End":
          next = items.length - 1
          break
        case "Enter":
        case " ":
          if (!id) return
          if (!event.repeat) props.onOpenAnatomy?.(id)
          break
        case "Escape":
          stage.focus({ preventScroll: true })
          brush(undefined)
          props.onFocus?.(null)
          break
        case "+":
        case "=":
          control("in")
          break
        case "-":
          control("out")
          break
        case "0":
          control("fit")
          break
        default:
          return
      }
      event.stopPropagation()
      event.preventDefault()
      if (next !== undefined) items[next]?.focus({ preventScroll: true })
    },
    options,
  )

  stage.addEventListener(
    "wheel",
    (event) => {
      if (!interactive() || !layout) return
      event.preventDefault()
      stop()
      const focal = local(event)
      // A discrete mouse wheel can report pixel detents in Chromium. Keep
      // fractional trackpad scrolling and ctrl-wheel pinch distinct.
      const detent =
        !event.ctrlKey &&
        event.deltaMode === 0 &&
        !event.deltaX &&
        Math.abs(event.deltaY) >= 40 &&
        Number.isInteger(event.deltaY)
      present(
        detent ? zoomToCursor(camera, view, focal, event.deltaY) : wheelCamera(camera, view, focal, event),
      )
    },
    { ...options, passive: false },
  )

  function pinch(): Pinch | undefined {
    const [a, b] = pressed.values()
    return a && b ? [a.point, b.point] : undefined
  }
  stage.addEventListener(
    "pointerdown",
    (event) => {
      if (!interactive() || !layout || event.button !== 0 || pressed.size >= 2) return
      stop()
      suppressClick = false
      const point = local(event)
      pressed.set(event.pointerId, {
        start: point,
        id: pointerTarget(stage, event),
        point,
        dragged: false,
        pinched: false,
      })
      if (pressed.size > 1) for (const press of pressed.values()) press.pinched = true
      stage.setPointerCapture(event.pointerId)
      event.preventDefault()
    },
    options,
  )
  function drag(event: PointerEvent, press: Press) {
    const before = pinch()
    const point = local(event)
    const old = press.point
    if (old.x === point.x && old.y === point.y) return
    press.point = point
    const after = pinch()
    if (before && after) {
      present(pinchCamera(camera, view, before, after))
      return
    }
    const from = press.dragged || press.pinched ? old : press.start
    const delta = { x: point.x - from.x, y: point.y - from.y }
    if (!press.dragged && !press.pinched && Math.hypot(delta.x, delta.y) < 6) return
    press.dragged = true
    stage.setAttribute("data-dragging", "")
    present(panBy(camera, delta))
  }
  stage.addEventListener(
    "pointermove",
    (event) => {
      const press = pressed.get(event.pointerId)
      if (press) drag(event, press)
      else if (!pressed.size && interactive()) brush(pointerTarget(stage, event))
    },
    options,
  )
  function release(event: PointerEvent, commit: boolean) {
    const press = pressed.get(event.pointerId)
    if (!press) return
    if (commit) drag(event, press)
    pressed.delete(event.pointerId)
    suppressClick = true
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
    if (!pressed.size) stage.removeAttribute("data-dragging")
    if (press.pinched) return
    if (press.dragged) present(snapCamera(camera, view))
    else if (commit && press.id) {
      // The chart can advance while the pointer is held. Open only the
      // semantic identity captured on down, regardless of the up target.
      focus(press.id)
      props.onOpenAnatomy?.(press.id)
    }
  }
  stage.addEventListener("pointerup", (event) => release(event, true), options)
  stage.addEventListener("pointercancel", (event) => release(event, false), options)
  stage.addEventListener("lostpointercapture", (event) => release(event, false), options)
  host.addEventListener(
    "click",
    (event) => {
      if (!interactive()) return
      const action =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-camera-action]")?.dataset.cameraAction
          : undefined
      if (action) return control(action)
      if (event.detail && suppressClick) {
        suppressClick = false
        event.preventDefault()
        return
      }
      const id = semantic(event.target)
      if (id) props.onOpenAnatomy?.(id)
    },
    options,
  )

  return {
    update(binding: Binding) {
      // A refusal replaces the drawing. Never report a rejected frame as
      // fitted. Its successor must position the newly mounted SVG as well.
      const mounted = layer?.isConnected ? true : Boolean(stage.querySelector("[data-motive-diagram]"))
      const accepted = mounted ? binding.layout : null
      const modeChanged = props.viewportMode !== binding.props.viewportMode
      const changed = accepted !== layout || modeChanged
      const pending =
        !accepted &&
        binding.props.continuity === "authored" &&
        !binding.props.layout &&
        stage.querySelector("[data-pending-layout]")
      const priorSvg = svg
      props = binding.props
      layout = accepted
      const remounted = changed || !layer?.isConnected || (interactive() && !anchors?.isConnected)
      if (remounted) {
        svg = stage.querySelector<SVGSVGElement>("svg[data-motive-diagram]")
        anchors = host.querySelector("[data-anchors]")
        layer = host.querySelector("[data-camera]")
        zoomText = host.querySelector("[data-zoom-value]")
        live = host.querySelector("[data-zoom-live]")
      }
      if (changed) {
        fitting = false
        const previous = morph?.pose ?? suspended
        suspended = undefined
        morph?.clear()
        morph = undefined
        if (pending && priorSvg && drawing) {
          // While a Worker lays out the new model retain only the inert,
          // detached picture. Never expose old semantic controls as live.
          suspended = previous
          priorSvg.setAttribute("inert", "")
          pending.replaceChildren(priorSvg)
          stop()
        } else if (
          !modeChanged &&
          svg &&
          drawing &&
          binding.drawing &&
          props.continuity === "authored" &&
          !instant() &&
          view.width &&
          view.height
        ) {
          layer?.setAttribute("transform", svgTransform(camera, view))
          morph = beginMorph(svg, anchors, drawing, binding.drawing, previous)
          host.setAttribute("data-diagram-morphing", "")
          if (anchors) {
            anchors.style.setProperty("--motive-zoom", "1")
            const { tx, ty, scale } = cameraTransform(camera, view)
            anchors.style.transform = `translate(${tx}px,${ty}px) scale(${scale})`
          }
          schedule()
        } else {
          if (previous && svg && binding.drawing) paintMorph(svg, binding.drawing)
          stop()
        }
      } else if (binding.drawing) morph?.rebind(binding.drawing)
      if (!pending) drawing = binding.drawing
      const previous = view
      // ResizeObserver tracks container geometry changes. Avoid reading
      // clientWidth/clientHeight on signals-only updates (such as timeline
      // scrubbing), which would force synchronous layout after every patch.
      if (changed || view.width === 0 || view.height === 0) resize()
      if (remounted) syncSvgSize()
      // A resize fits supplied geometry or schedules a fresh measurement.
      // When a settled layout is already mounted, still fit cleanly even if
      // the container resized on the same commit.
      if (changed && (view === previous || Boolean(accepted))) fit()
      respectMotion()
    },
    dispose() {
      fitting = false
      host.removeAttribute("data-scrubbing")
      morph?.finish()
      morph = undefined
      stop()
      observer.disconnect()
      lifetime.abort()
      pressed.clear()
    },
  }
}
