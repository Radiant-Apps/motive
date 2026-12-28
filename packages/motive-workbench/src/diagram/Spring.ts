import type { MotionPreference } from "../Contracts.js"
import { snapToPixel } from "./Camera.js"

/** One screen-space degree of freedom. Velocity is in CSS px / second. */
export interface Spring {
  readonly position: number
  readonly velocity: number
  readonly target: number
}

export function dragSpring(position: number): Spring {
  return { position, velocity: 0, target: position }
}

/** Preserve both initial conditions on handoff. */
export function retargetSpring(spring: Spring, target: number): Spring {
  return { ...spring, target }
}

/** Exact solution for m = 1, k = 400, c = 40. Absolute residual thresholds
 * avoid a distance-dependent jump on the final device pixel. */
export function advanceSpring(
  spring: Spring,
  seconds: number,
  dpr = 1,
  motion: MotionPreference = "full",
): Spring {
  const { target } = spring
  if (motion === "reduced") return dragSpring(snapToPixel(target, dpr))
  const t = Math.max(0, seconds)
  const offset = spring.position - target
  const slope = spring.velocity + 20 * offset
  const decay = Math.exp(-20 * t)
  const position = target + (offset + slope * t) * decay
  const velocity = (spring.velocity - 20 * slope * t) * decay
  if (Math.abs(position - target) * dpr < 0.01 && Math.abs(velocity) * dpr < 0.1)
    return dragSpring(snapToPixel(target, dpr))
  return { position, velocity, target }
}
