import { Simulator } from "@radiantops/motive"
import { evidence } from "@radiantops/motive/driver"
import { Cause, Effect, Option, Predicate, Result, Schema } from "effect"
import {
  Cancel,
  Cancelled,
  Halted,
  NeedsReview,
  ReviewChart,
  ReviewOrder,
  ReviewUnavailable,
} from "../../lessons/wave2c/charts/causes02.js"

export const choices = {
  fail: "Pure Fail",
  die: "Pure Die",
  mixed: "Mixed: Fail then Die",
  reverse: "Mixed: Die then Fail",
  interrupt: "Self-interrupt while mounted",
  cancel: "Cancel via state exit",
}

function compose(choice: keyof typeof choices) {
  const error = ReviewUnavailable.make({ message: "Review unavailable" })
  const defect = new Error("Parser crashed")
  const fail = Cause.makeFailReason(error)
  const die = Cause.makeDieReason(defect)
  switch (choice) {
    case "fail":
      return Cause.fail(error)
    case "die":
      return Cause.die(defect)
    case "mixed":
      return Cause.fromReasons([fail, die])
    case "reverse":
      return Cause.fromReasons([die, fail])
    case "interrupt":
      return Cause.interrupt()
    case "cancel":
      return undefined
  }
}

function describe(value: unknown) {
  if (Predicate.hasProperty(value, "_tag")) return String(value._tag)
  if (value instanceof Error) return value.name + ": " + value.message
  return String(value)
}

export function trace(choice: keyof typeof choices) {
  const run = Effect.runSync(Simulator.make(ReviewChart))
  const cause = compose(choice)
  const { snapshot } = Result.getOrThrow(cause ? run.reject(ReviewOrder, cause) : run.send(Cancel.make({})))
  const failure = Option.getOrUndefined(snapshot.at(NeedsReview))
  const halted = Option.getOrUndefined(snapshot.at(Halted))
  const cancelled = Option.isSome(snapshot.at(Cancelled))
  if (!failure && !halted && !cancelled) throw new Error("Review did not leave Checking")
  const incident = halted?.incident
  return {
    state: failure ? "NeedsReview" : halted ? "Halted" : "Cancelled",
    channel: failure ? "ReviewOrder.Error" : halted ? "ReviewOrder.Defect" : "Clean exit (no outcome)",
    payload: failure ? describe(failure.error) : halted ? describe(halted.defect) : undefined,
    incident: incident && {
      incidentId: incident.incidentId,
      origin: incident.origin,
      reasons: evidence(incident.cause),
    },
    input: cause && {
      fails: Cause.hasFails(cause),
      dies: Cause.hasDies(cause),
      first: Option.map(Cause.findErrorOption(cause), describe),
      squash: describe(Cause.squash(cause)),
      reasons: cause.reasons.map((reason) => ({
        kind: reason._tag,
        value: Cause.isFailReason(reason)
          ? describe(reason.error)
          : Cause.isDieReason(reason)
            ? describe(reason.defect)
            : "",
      })),
    },
  }
}

export const schemas = {
  NeedsReview: "Schema.Cause(ReviewUnavailable, Schema.Defect())",
  Halted: "Schema.Cause(Schema.Defect(), Schema.Defect())",
}

// Hold the input constant so only the Fail codec changes between runs.
export function roundTrip(state: keyof typeof schemas) {
  const original = compose("mixed")!
  const codec = Schema.toCodecJson(
    state === "NeedsReview"
      ? Schema.Cause(ReviewUnavailable, Schema.Defect())
      : Schema.Cause(Schema.Defect(), Schema.Defect()),
  )
  const wire = JSON.stringify(Schema.encodeSync(codec)(original), null, 1)
  const decoded = Schema.decodeSync(codec)(JSON.parse(wire))
  return { original, wire, decoded }
}
