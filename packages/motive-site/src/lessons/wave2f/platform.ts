import type { PublishedLesson } from "../authoring.js"
import { introduction } from "./introduction.js"
import { macrostep } from "./macrostep.js"
import { publication } from "./macrosteps-and-atomic-publication.js"
import { topology } from "./state-topology-and-history.js"
import { completion } from "./completion-and-terminal-lifecycle.js"
import { testing } from "./testing-simulation-and-conformance.js"
import { recipes } from "./overview.js"
import { gallery } from "./build-a-machine.js"
import { reference } from "./reference.js"
import { viewsAndRpc } from "./views-and-rpc.js"
import { effectUi } from "./effect-ui.js"

// Only the static catalog supplies lessons with their own browser chunks.
export function platformLessons(extras?: {
  readonly honestComparison: PublishedLesson
  readonly events: PublishedLesson
  readonly identity: PublishedLesson
  readonly laws: PublishedLesson
  readonly scxml: PublishedLesson
  readonly routing: PublishedLesson
}): readonly PublishedLesson[] {
  return [
    introduction,
    ...(extras ? [extras.honestComparison] : []),
    macrostep,
    publication,
    ...(extras ? [extras.events] : []),
    topology,
    completion,
    ...(extras ? [extras.identity] : []),
    testing,
    ...(extras ? [extras.laws, extras.scxml] : []),
    recipes,
    gallery,
    ...(extras ? [extras.routing] : []),
    reference,
    viewsAndRpc,
    effectUi,
  ]
}
