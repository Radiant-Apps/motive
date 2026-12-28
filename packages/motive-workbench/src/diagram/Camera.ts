import type { DiagramCameraState } from "../Contracts.js"

/** World units are CSS pixels at 100%. Input positions are local to the stage. */
export interface Point {
  readonly x: number
  readonly y: number
}
export interface Viewport {
  readonly width: number
  readonly height: number
}
export interface Affine {
  readonly scale: number
  readonly tx: number
  readonly ty: number
}

export const minZoom = 0.08
export const maxZoom = 4

export function cameraTransform(camera: DiagramCameraState, view: Viewport): Affine {
  return {
    scale: camera.zoom,
    tx: view.width / 2 - camera.cx * camera.zoom,
    ty: view.height / 2 - camera.cy * camera.zoom,
  }
}

export function worldToScreen(camera: DiagramCameraState, view: Viewport, point: Point): Point {
  const { scale, tx, ty } = cameraTransform(camera, view)
  return { x: point.x * scale + tx, y: point.y * scale + ty }
}

export function screenToWorld(camera: DiagramCameraState, view: Viewport, point: Point): Point {
  const { scale, tx, ty } = cameraTransform(camera, view)
  return { x: (point.x - tx) / scale, y: (point.y - ty) / scale }
}

/** Positive deltas follow a captured pointer. Never quantize live input. */
export function panBy(camera: DiagramCameraState, delta: Point): DiagramCameraState {
  return { ...camera, cx: camera.cx - delta.x / camera.zoom, cy: camera.cy - delta.y / camera.zoom }
}

/** Work from the *clamped* scale so hitting a zoom stop cannot move the anchor. */
export function zoomAt(
  camera: DiagramCameraState,
  view: Viewport,
  focal: Point,
  factor: number,
): DiagramCameraState {
  const zoom = Math.max(minZoom, Math.min(maxZoom, camera.zoom * factor))
  if (zoom === camera.zoom || !Number.isFinite(zoom)) return camera
  const anchor = screenToWorld(camera, view, focal)
  return {
    ...camera,
    zoom,
    cx: anchor.x - (focal.x - view.width / 2) / zoom,
    cy: anchor.y - (focal.y - view.height / 2) / zoom,
  }
}

export function zoomToCursor(
  camera: DiagramCameraState,
  view: Viewport,
  focal: Point,
  deltaY: number,
  sensitivity = 0.0025,
): DiagramCameraState {
  return zoomAt(camera, view, focal, Math.exp(-deltaY * sensitivity))
}

type WheelInput = Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey">

/** Chromium reports trackpad pinch as ctrl+pixel wheel. Plain pixel wheels
 * pan, including fractional two-finger movement. A line detent is 16 CSS px. */
export function wheelCamera(
  camera: DiagramCameraState,
  view: Viewport,
  focal: Point,
  wheel: WheelInput,
): DiagramCameraState {
  const { deltaX, deltaY, deltaMode, ctrlKey } = wheel
  if (deltaMode === 0 && !ctrlKey) return panBy(camera, { x: -deltaX, y: -deltaY })
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? view.height : 1
  return zoomToCursor(camera, view, focal, deltaY * unit, ctrlKey && deltaMode === 0 ? 0.01 : 0.0025)
}

export type Pinch = readonly [Point, Point]

function centroid([a, b]: Pinch): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
function span([a, b]: Pinch): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** The world point under the old centroid follows the new centroid, even at a stop. */
export function pinchCamera(
  camera: DiagramCameraState,
  view: Viewport,
  previous: Pinch,
  next: Pinch,
): DiagramCameraState {
  const from = centroid(previous)
  const to = centroid(next)
  const before = span(previous)
  const after = span(next)
  const factor = before > 0 && after > 0 ? after / before : 1
  return panBy(zoomAt(camera, view, from, factor), { x: to.x - from.x, y: to.y - from.y })
}

export function snapToPixel(value: number, dpr: number): number {
  return Math.round(value * dpr) / dpr
}

/** Snap only the finished translation, in device space, leaving scale untouched. */
export function snapCamera(camera: DiagramCameraState, view: Viewport): DiagramCameraState {
  const { tx, ty } = cameraTransform(camera, view)
  return panBy(camera, { x: snapToPixel(tx, camera.dpr) - tx, y: snapToPixel(ty, camera.dpr) - ty })
}

/** Keep at least a quarter of the stage outside the fitted rectangle. The
 * separate edge inset also protects panoramic charts. Fit never enlarges. */
export function fitBoundsToViewport(
  bounds: Viewport & Partial<Point>,
  view: Viewport,
  dpr = 1,
): DiagramCameraState {
  const zoom = Math.min(
    1,
    (view.width * 0.92) / bounds.width,
    (view.height * 0.92) / bounds.height,
    Math.sqrt((0.74 * view.width * view.height) / (bounds.width * bounds.height)),
  )
  return snapCamera(
    {
      cx: (bounds.x ?? 0) + bounds.width / 2,
      cy: (bounds.y ?? 0) + bounds.height / 2,
      zoom: Math.max(minZoom, zoom),
      dpr,
    },
    view,
  )
}
