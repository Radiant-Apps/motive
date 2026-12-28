/** Device pixels to a CSS pixel, and mirror rays to a pixel of a ball. */
export interface Quality {
  readonly ratio: number
  readonly rays: 1 | 4
}

/** The steps a device may stand on, the roughest first. */
export interface Ladder {
  readonly steps: readonly Quality[]
  readonly first: number
  /** The sharpest step while the page scrolls or the camera moves. */
  readonly travel: number
}

/**
 * A phone starts where nearly every one of them keeps pace, and climbs from there while the camera is
 * still. That is when an eye finds a stair along an edge, or a sparkle in a mirror.
 */
export function ladder(density: number, handheld: boolean, rays: 1 | 4): Ladder {
  const step = (ratio: number, rays: 1 | 4): Quality => ({ ratio, rays })
  if (!handheld) {
    const best = Math.min(2, Math.max(1.5, density))
    const steps = [1, 1.5, best].filter((ratio, i, all) => i === 0 || ratio > all[i - 1]!)
    const last = steps.length - 1
    return { steps: steps.map((ratio) => step(ratio, rays)), first: last, travel: last }
  }
  const start = Math.min(1.5, Math.max(1, density))
  const low = [1, 1.25].filter((ratio) => ratio < start)
  const high = [2, 2.5].filter((ratio) => ratio > start && ratio <= density)
  return {
    steps: [
      ...low.map((ratio) => step(ratio, 1)),
      step(start, 1),
      step(start, 4),
      ...high.map((ratio) => step(ratio, 4)),
    ],
    first: low.length,
    travel: low.length,
  }
}

/** A frame later than this was late for a screen that draws 60 times a second. */
const late = 0.024
const steady = 0.0185
/** How many good frames in a row earn the next step. */
const trial = 40

/**
 * Trade sharpness for motion, one step at a time. A browser never says how much time a frame left
 * over, so the only way to learn whether a step is too much is to try it. One that is too much is
 * not tried again. Travel and rest are judged apart, so a rough scroll never blurs a still picture.
 */
export function createGovernor({ steps, first, travel }: Ladder, handheld: boolean) {
  const patience = handheld ? 8 : 24
  let ceiling = steps.length - 1
  let rest = first
  let move = travel
  let travelling = false
  let slow = 0
  let good = 0
  let pace = 0
  /** How long a frame took before the first step down. */
  let before = Infinity
  let settled = false
  const at = () => (travelling ? Math.min(move, rest) : rest)
  return {
    quality: (): Quality => steps[at()]!,
    /** Whether the page scrolls or the camera moves. */
    travel(on: boolean) {
      if (on === travelling) return
      travelling = on
      slow = good = pace = 0
      before = Infinity
    },
    /** One frame that nothing else held up, and the seconds since the last. */
    frame(seconds: number) {
      pace = pace ? pace + (seconds - pace) * 0.2 : seconds
      slow = seconds > late ? slow + 1 : Math.max(0, slow - 0.25)
      good = seconds < steady ? good + 1 : 0
      if (settled) return
      if (slow > patience) {
        const now = at()
        if (now > 0) {
          if (before === Infinity) before = pace
          if (travelling) move = now - 1
          else rest = ceiling = now - 1
        } else if (pace > before * 0.9) {
          // The roughest step gained nothing. A device saving power draws every other frame at any
          // sharpness, so it keeps its first step.
          settled = true
          rest = first
          move = travel
        }
        slow = good = pace = 0
      } else if (!travelling && good >= trial && rest < ceiling) {
        rest++
        good = pace = 0
        before = Infinity
      }
    },
  }
}
