import { concepts } from "./concepts.js"
import { honestComparison } from "./honest-comparison.js"
import { platformLessons } from "./platform.js"

// The browser imports each group independently. Only the static catalog needs all three.
export const wave2fLessons = [
  concepts,
  ...platformLessons.slice(0, 1),
  honestComparison,
  ...platformLessons.slice(1),
] as const
