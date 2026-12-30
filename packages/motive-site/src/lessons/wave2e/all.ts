import { committedInspection } from "./committed-inspection.js"
import { inspectInstance } from "./inspect-an-instance.js"
import { afterInspection, beforeInspection } from "./index.js"

export { wave2eExtraExamples } from "./index.js"
export const wave2eLessons = [...beforeInspection, committedInspection, inspectInstance, ...afterInspection]
