import { effectUi } from "./effect-ui.js"
import { recipes } from "./overview.js"
import { gallery } from "./build-a-machine.js"
import { routing } from "./nested-routing.js"
import { concepts } from "./concepts.js"
import { events } from "./events-selection-and-refusal.js"
import { honestComparison } from "./honest-comparison.js"
import { identity } from "./determinism-canonical-ir-and-identity.js"
import { laws } from "./laws.js"
import { lint } from "./lint.js"
import { testing } from "./testing-simulation-and-conformance.js"
import { scxml } from "./scxml-conformance.js"
import { viewsAndRpc } from "./views-and-rpc.js"
import { platformLessons } from "./platform.js"

export const wave2fLessons = [
  concepts,
  ...platformLessons({
    honestComparison,
    events,
    identity,
    testing,
    laws,
    scxml,
    recipes,
    gallery,
    routing,
    viewsAndRpc,
    effectUi,
  }),
  lint,
] as const
