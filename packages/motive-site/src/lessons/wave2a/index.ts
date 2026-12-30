import { atomic } from "../atomic.js"
import type { PublishedLesson } from "../authoring.js"
import { chartAndInstance } from "./chart-and-instance.js"
import { compoundStates } from "./compound-states.js"
import { parallelStates } from "./parallel-states.js"
import { dataAndFacets } from "./data-and-facets.js"
import { queries } from "./queries.js"
import { queryGen } from "./query-gen.js"
import { queryFn } from "./query-fn.js"
import { composingQueries } from "./composing-queries.js"
import { doneLesson } from "./done.js"
import { errorLesson } from "./error.js"
import { shallowHistory } from "./shallow-history.js"
import { deepHistory } from "./deep-history.js"

export const wave2aLessons: readonly PublishedLesson[] = [
  chartAndInstance,
  atomic,
  compoundStates,
  parallelStates,
  dataAndFacets,
  queries,
  queryGen,
  queryFn,
  composingQueries,
  doneLesson,
  errorLesson,
  shallowHistory,
  deepHistory,
]
