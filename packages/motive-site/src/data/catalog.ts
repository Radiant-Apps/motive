import * as lessonView from "../components/InteractiveLesson.js"
import { identities } from "../lessons/identities/all.js"
import type { SiteCatalog } from "../contracts.js"
import { curriculum } from "../lessons/curriculum.js"
import { getLesson, getPlaygroundExample, lessons, playgroundExamples } from "../lessons/registry.js"

/** Complete synchronous catalog for static rendering, indexing and compilation. */
export function createSiteCatalog(): SiteCatalog {
  return {
    lessonView,
    sourceIdentities: identities,
    curriculum,
    lessons,
    getLesson,
    playgroundExamples,
    getPlaygroundExample,
  }
}
