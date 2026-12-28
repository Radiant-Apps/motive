import type { DiagramCameraState } from "../Contracts.js"
import { cameraTransform, maxZoom, minZoom, snapCamera, type Viewport } from "./Camera.js"
import { evaluateAuthoredSpring, morphDuration } from "./Continuity.js"
import { advanceSpring, dragSpring, retargetSpring, type Spring } from "./Spring.js"

export interface Flight {
  readonly x: Spring
  readonly y: Spring
  readonly scale: Spring
  readonly target: DiagramCameraState
}

/** Treat one unit of zoom as a thousand screen pixels for the settling
 * threshold. All three axes keep their velocity on an interrupted flight. */
export function flyTo(
  camera: DiagramCameraState,
  view: Viewport,
  goal: DiagramCameraState,
  previous?: Flight,
): Flight {
  const start = cameraTransform(camera, view)
  const target = snapCamera(goal, view)
  const end = cameraTransform(target, view)
  return {
    x: retargetSpring(previous?.x ?? dragSpring(start.tx), end.tx),
    y: retargetSpring(previous?.y ?? dragSpring(start.ty), end.ty),
    scale: retargetSpring(previous?.scale ?? dragSpring(start.scale * 1000), end.scale * 1000),
    target,
  }
}

export function advanceFlight(
  flight: Flight,
  view: Viewport,
  seconds: number,
  rate = 1,
): { camera: DiagramCameraState; flight?: Flight } {
  const { target } = flight
  const x = advanceSpring(flight.x, seconds, target.dpr)
  const y = advanceSpring(flight.y, seconds, target.dpr)
  const scale = advanceSpring(flight.scale, seconds, target.dpr)
  const still = (axis: Spring) => axis.velocity === 0 && axis.position === axis.target
  if (still(x) && still(y) && still(scale)) return { camera: target }
  // A resting translation is snapped, while zoom retains its exact ratio.
  const zoom = still(scale) ? target.zoom : Math.min(maxZoom, Math.max(minZoom, scale.position / 1000))
  return {
    camera: {
      cx: (view.width / 2 - x.position) / zoom,
      cy: (view.height / 2 - y.position) / zoom,
      zoom,
      dpr: target.dpr,
    },
    flight:
      rate === 1
        ? { x, y, scale, target }
        : {
            x: { ...x, velocity: x.velocity * rate },
            y: { ...y, velocity: y.velocity * rate },
            scale: { ...scale, velocity: scale.velocity * rate },
            target,
          },
  }
}

/** Advance an authored framing flight on the exact same critically damped
 * spring and C1 landing envelope as node morphing, keeping screen-space
 * geometry locked to the camera with true velocity on mid-flight interrupt. */
export function advanceAuthoredFlight(
  initial: Flight,
  view: Viewport,
  elapsedMs: number,
  duration = morphDuration,
): { camera: DiagramCameraState; flight?: Flight } {
  const { target } = initial
  if (elapsedMs >= duration) return { camera: target }
  const step = (axis: Spring): Spring => {
    const next = evaluateAuthoredSpring(axis.position, axis.target, axis.velocity, elapsedMs, duration)
    return { position: next.position, velocity: next.velocity, target: axis.target }
  }
  const x = step(initial.x)
  const y = step(initial.y)
  const scale = step(initial.scale)
  const zoom = Math.min(maxZoom, Math.max(minZoom, scale.position / 1000))
  return {
    camera: {
      cx: (view.width / 2 - x.position) / zoom,
      cy: (view.height / 2 - y.position) / zoom,
      zoom,
      dpr: target.dpr,
    },
    flight: { x, y, scale, target },
  }
}
