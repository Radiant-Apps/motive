import { simulationAndTrace } from "./simulation-and-trace.js"
import { committedInspection } from "./committed-inspection.js"
import { inspectInstance } from "./inspect-an-instance.js"
import { afterInspection, beforeInspection, beforeSimulation } from "./index.js"

export { wave2eExtraExamples } from "./index.js"
export const wave2eLessons = [
  ...beforeSimulation,
  simulationAndTrace,
  ...beforeInspection,
  committedInspection,
  inspectInstance,
  ...afterInspection,
]
