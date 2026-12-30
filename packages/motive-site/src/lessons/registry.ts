import { modeledErrorAndDefect } from "./supervision/modeledErrorAndDefect.js"
import { builtInPlaygroundExamples } from "../playground/PlaygroundExamples.js"
import { call } from "./call.js"
import { checkout } from "./checkout.js"
import { queries } from "./queries.js"
import { guards } from "./guards.js"
import { activities, activityExamples } from "./activities.js"
import { resources } from "./resources.js"
import { chooseAnEngine } from "./chooseAnEngine.js"
import { persistence } from "./persistence.js"
import { migrations } from "./migrations.js"
import { modelChecking } from "./modelChecking.js"
import { incidentsAndParking } from "./operations/incidentsAndParking.js"
import { deployment } from "./deployment.js"
import { versioningOverview } from "./versioningOverview.js"
import { operationsOverview } from "./operations/overview.js"
import { curriculum, inLessonOrder } from "./curriculum.js"
import { wave2aLessons } from "./wave2a/index.js"
import { wave2bLessons } from "./wave2b/index.js"
import { childDefect } from "./supervision/childDefect.js"
import { defectDispositions } from "./supervision/defectDispositions.js"
import { retryPolicies } from "./supervision/retryPolicies.js"
import { childChartsAndSpawn } from "./wave2c/childChartsAndSpawn.js"
import { namedOccurrences } from "./wave2c/namedOccurrences.js"
import { fixedFamilies } from "./wave2c/fixedFamilies.js"
import { dynamicFamilies } from "./wave2c/dynamicFamilies.js"
import { wave2cLessons } from "./wave2c/index.js"
import { resourceOverview } from "./wave2d/resourceOverview.js"
import { recursiveOverview } from "./wave2d/recursiveOverview.js"
import { mutuallyRecursiveGroups } from "./wave2d/mutuallyRecursiveGroups.js"
import { recursiveResourcePropagation } from "./wave2d/recursiveResourcePropagation.js"
import { parameterizedComponentFactories } from "./wave2d/parameterizedComponentFactories.js"
import { wave2dLessons } from "./wave2d/index.js"
import { wave2eLessons, wave2eExtraExamples } from "./wave2e/all.js"
import { wave2fLessons } from "./wave2f/index.js"

const publications = [
  call,
  checkout,
  queries,
  guards,
  activities,
  resources,
  chooseAnEngine,
  persistence,
  modelChecking,
  migrations,
  deployment,
  incidentsAndParking,
  ...wave2aLessons,
  ...wave2bLessons,
  childChartsAndSpawn,
  ...wave2cLessons,
  modeledErrorAndDefect,
  childDefect,
  retryPolicies,
  namedOccurrences,
  fixedFamilies,
  defectDispositions,
  dynamicFamilies,
  resourceOverview,
  recursiveOverview,
  mutuallyRecursiveGroups,
  recursiveResourcePropagation,
  parameterizedComponentFactories,
  ...wave2dLessons,
  ...wave2eLessons,
  operationsOverview,
  versioningOverview,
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
const programs = ordered.flatMap((publication) => publication.examples)
export const extraExamples = [
  ...wave2eExtraExamples,
  ...activityExamples,
  ...programs.filter((example) => !example.beatId),
]
export const playgroundExamples = [
  ...builtInPlaygroundExamples,
  ...extraExamples.filter((example) => !inLessonOrder(example)),
  ...programs.filter(inLessonOrder),
]
const examples = new Map(playgroundExamples.map((example) => [example.id, example]))

export const getLesson = (id: string) => byId.get(id)?.lesson
export const getPlaygroundExample = (id: string) => examples.get(id)
