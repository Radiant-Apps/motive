import { concepts } from "./concepts.js"
import { honestComparison } from "./honest-comparison.js"
import { laws } from "./laws.js"
import { platformLessons } from "./platform.js"

export const wave2fLessons = [concepts, ...platformLessons({ honestComparison, laws })] as const
