import type { PublishedLesson } from "../authoring.js"
import { activityError } from "./activityError.js"
import { always } from "./always.js"
import { emit } from "./emit.js"
import { eventSchemas } from "./eventSchemas.js"
import { match } from "./match.js"
import { entry } from "./entry.js"
import { exit } from "./museum.js"
import { namedTimerOccurrences } from "./namedTimerOccurrences.js"
import { on } from "./on.js"
import { raise } from "./raise.js"
import { restartAndCancel } from "./restartAndCancel.js"
import { activityDone } from "./review.js"
import { targetlessOn } from "./targetlessOn.js"
import { timerDone } from "./timerDone.js"
import { timerInputs } from "./timerInputs.js"
import { timersAndArm } from "./timersAndArm.js"
import { update } from "./update.js"
import { internalDescendantTransitions } from "./internalDescendantTransitions.js"
import { reenter } from "./workspace.js"

export const wave2bLessons: readonly PublishedLesson[] = [
  eventSchemas,
  on,
  match,
  targetlessOn,
  always,
  internalDescendantTransitions,
  reenter,
  entry,
  exit,
  update,
  raise,
  emit,
  activityDone,
  activityError,
  timersAndArm,
  timerInputs,
  timerDone,
  namedTimerOccurrences,
  restartAndCancel,
]
