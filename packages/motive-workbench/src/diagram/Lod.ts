import type { SemanticLodTier } from "../Contracts.js"

/** Different entry and exit thresholds keep labels stable near either boundary.
 * A large jump may cross both boundaries in a single frame. */
export function resolveLod(zoom: number, previous?: SemanticLodTier): SemanticLodTier {
  if (previous === undefined) return zoom < 0.35 ? "macro" : zoom < 0.8 ? "mid" : "focus"
  if (zoom < (previous === "macro" ? 0.37 : 0.33)) return "macro"
  if (zoom >= (previous === "focus" ? 0.74 : 0.82)) return "focus"
  return "mid"
}

/** Compensate for camera scale up to the measured title band. In particular,
 * crossing the macro/mid dead band only changes secondary detail. */
export function labelSizes(zoom: number, tier: SemanticLodTier) {
  const scale = tier === "focus" ? 1 : Math.min(1.54, 1 / zoom)
  const compact = zoom < 0.5
  return {
    scale,
    compact,
    title: compact ? Math.min(33, 10 / zoom) : 14 * scale,
    header: compact ? Math.min(26, 9.5 / zoom) : 14 * scale,
    route: compact ? Math.min(27, 9.5 / zoom) : 11 * scale,
  }
}

export type LabelSizes = ReturnType<typeof labelSizes>
