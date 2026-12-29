import { builtInPlaygroundExamples } from "../playground/PlaygroundExamples.js"
import { call } from "./call.js"
import { checkout } from "./checkout.js"
import { atomic } from "./atomic.js"
import { queries } from "./queries.js"
import { guards } from "./guards.js"
import { activities, activityExamples } from "./activities.js"
import { resources } from "./resources.js"
import { persistence } from "./persistence.js"
import { migrations } from "./migrations.js"
import { modelChecking } from "./modelChecking.js"
import { deployment } from "./deployment.js"
import { curriculum } from "./curriculum.js"
import { wave2aLessons } from "./wave2a/index.js"
import { wave2bLessons } from "./wave2b/index.js"
import { wave2cLessons } from "./wave2c/index.js"
import { wave2dLessons } from "./wave2d/index.js"
import { wave2eLessons, wave2eExtraExamples } from "./wave2e/index.js"
import { wave2fLessons } from "./wave2f/index.js"

const publications = [
  call,
  checkout,
  atomic,
  queries,
  guards,
  activities,
  resources,
  persistence,
  modelChecking,
  migrations,
  deployment,
  ...wave2aLessons,
  ...wave2bLessons,
  ...wave2cLessons,
  ...wave2dLessons,
  ...wave2eLessons,
  ...wave2fLessons,
]
const byId = new Map(publications.map((item) => [item.lesson.id, item]))

// The registry follows the same order as the complete outline.
const ordered = curriculum.flatMap(({ pages }) =>
  pages.flatMap(({ id }) => {
    const item = byId.get(id)
    return item ? [item] : []
  }),
)
export const lessons = ordered.map((item) => item.lesson)
export const extraExamples = [...wave2eExtraExamples, ...activityExamples]
export const playgroundExamples = [
  ...builtInPlaygroundExamples,
  ...extraExamples,
  ...ordered.flatMap((publication) => publication.examples),
]
const examples = new Map(playgroundExamples.map((example) => [example.id, example]))

export const getLesson = (id: string) => byId.get(id)?.lesson
export const getPlaygroundExample = (id: string) => examples.get(id)
