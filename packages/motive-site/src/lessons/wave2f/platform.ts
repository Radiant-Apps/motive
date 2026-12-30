import type { PublishedLesson } from "../authoring.js"
import { introduction } from "./introduction.js"
import { macrostep } from "./macrostep.js"
import { publication } from "./macrosteps-and-atomic-publication.js"
import { topology } from "./state-topology-and-history.js"
import { completion } from "./completion-and-terminal-lifecycle.js"
import { reference } from "./reference.js"
import { viewsAndRpc } from "./views-and-rpc.js"

// Only the static catalog supplies lessons with their own browser chunks.
export function platformLessons(extras?: {
  readonly honestComparison: PublishedLesson
  readonly events: PublishedLesson
  readonly identity: PublishedLesson
  readonly testing: PublishedLesson
  readonly laws: PublishedLesson
  readonly scxml: PublishedLesson
  readonly recipes: PublishedLesson
  readonly gallery: PublishedLesson
  readonly routing: PublishedLesson
  readonly effectUi: PublishedLesson
}): readonly PublishedLesson[] {
  return [
    introduction,
    ...(extras ? [extras.honestComparison] : []),
    macrostep,
    publication,
    ...(extras ? [extras.events] : []),
    topology,
    completion,
    ...(extras ? [extras.identity, extras.testing, extras.laws, extras.scxml] : []),
    ...(extras ? [extras.recipes, extras.gallery, extras.routing] : []),
    reference,
    viewsAndRpc,
    ...(extras ? [extras.effectUi] : []),
  ]
}
