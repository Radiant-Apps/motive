import type { PublishedLesson } from "../authoring.js"
import { concepts } from "./concepts.js"
import { introduction } from "./introduction.js"
import { honestComparison } from "./honest-comparison.js"
import { macrostep } from "./macrostep.js"
import { publication } from "./macrosteps-and-atomic-publication.js"
import { events } from "./events-selection-and-refusal.js"
import { topology } from "./state-topology-and-history.js"
import { completion } from "./completion-and-terminal-lifecycle.js"
import { identity } from "./determinism-canonical-ir-and-identity.js"
import { testing } from "./testing-simulation-and-conformance.js"
import { laws } from "./laws.js"
import { scxml } from "./scxml-conformance.js"
import { recipes } from "./overview.js"
import { gallery } from "./build-a-machine.js"
import { routing } from "./nested-routing.js"
import { reference } from "./reference.js"
import { viewsAndRpc } from "./views-and-rpc.js"
import { effectUi } from "./effect-ui.js"
import { lint } from "./lint.js"

export const wave2fLessons: readonly PublishedLesson[] = [
  concepts,
  introduction,
  honestComparison,
  macrostep,
  publication,
  events,
  topology,
  completion,
  identity,
  testing,
  laws,
  scxml,
  recipes,
  gallery,
  routing,
  reference,
  viewsAndRpc,
  effectUi,
  lint,
]
