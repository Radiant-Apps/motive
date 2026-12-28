import type * as ReadModel from "./ReadModel.js"
import * as Predicate from "effect/Predicate"

/** Canonical semantic identifier spelling without constructing a Schema class. */
export const semanticIdValue = (value: ReadModel.StateFact | ReadModel.TransitionFact): string =>
  Predicate.hasProperty(value.identity, "path")
    ? `state:${value.identity.path}`
    : `transition:${value.identity.sourcePath}#${value.identity.documentPosition}`
