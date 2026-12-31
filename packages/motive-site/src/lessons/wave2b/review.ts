import { Cause, Option, Result, Schema } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as accepted from "./charts/activityDone01.js"
import * as coded from "./charts/activityDone02.js"
import * as failed from "./charts/activityError01.js"
import * as explained from "./charts/activityError02.js"
import { sources } from "./sources.js"
import { start, type Run } from "./trials.js"

type Review = typeof accepted | typeof coded | typeof failed | typeof explained
const unavailable = "risk service unavailable"
const limited = "provider rate limited"

function outcome(run: Run, model: Review) {
  const event = run.trace.at(-1)?.step?.plan.find((item) => item._tag === "Emit")?.event
  if ("ReviewUnavailable" in model) {
    const failure = Schema.is(model.FailureObserved)(event) ? event : undefined
    const state = Option.getOrUndefined(run.snapshot.at(model.NeedsReview))
    return [
      readout("event.error._tag", failure?.error._tag ?? "None"),
      readout("event.error.reason", failure?.error.reason ?? "None"),
      readout("event.cause", failure?.cause.reasons.map((item) => item._tag).join(", ") ?? "None"),
      readout("NeedsReview.reason", !state ? "Absent" : "reason" in state ? state.reason : "None retained"),
    ]
  }
  const state = Option.getOrUndefined(run.snapshot.at(model.Accepted))
  return [
    readout(
      "event.value.approvalCode",
      Schema.is(model.ApprovalObserved)(event) ? event.approvalCode : "None",
    ),
    readout(
      "Accepted.approvalCode",
      !state ? "Absent" : "approvalCode" in state ? state.approvalCode : "None retained",
    ),
  ]
}

function review(model: Review) {
  const chart = model.ReviewChart
  const begin = () => start(chart)
  const createRuntime = experiment(
    begin,
    (run) =>
      evidence(
        run,
        [
          action("approved-42", 'Resolve "approved-42"', "resolve"),
          ...("ReviewUnavailable" in model
            ? [
                action("unavailable", "Reject · " + unavailable, "reject"),
                action("limited", "Reject · " + limited, "reject"),
              ]
            : [action("approved-99", 'Resolve "approved-99"', "resolve")]),
        ],
        [
          readout("Mounted activities", run.snapshot.activities.length),
          readout("ReviewOrder.input", JSON.stringify(run.trace[0]!.step!.snapshot.activities[0]!.input)),
          ...outcome(run, model),
        ],
        { resolve: "ReviewOrder.Done", reject: "ReviewOrder.Error" },
      ),
    (previous, id) => {
      const run = previous.snapshot.activities.length ? previous : begin()
      if ("ReviewUnavailable" in model && id !== "approved-42") {
        const error = model.ReviewUnavailable.make({ reason: id === "limited" ? limited : unavailable })
        return Result.getOrThrow(run.reject(model.ReviewOrder, Cause.fail(error)))
      }
      return Result.getOrThrow(run.resolve(model.ReviewOrder, { approvalCode: id }))
    },
  )
  return { chart, createRuntime }
}

export const activityDone = defineLesson({
  id: "side-effects/activity-done",
  title: "Activity.Done",
  examplePrefix: "activity-done",
  deck: "Handle an Activity's typed success payload on Activity.Done and copy fields you need into the destination state.",
  summary:
    "Resolve ReviewOrder with two approval codes and compare dropping the payload vs. storing it on Accepted.",
  keywords: ["ReviewOrder", "Checking", "Accepted", "approvalCode", "resolve", "success"],
  symbols: ["Activity.make", "invoke", "ReviewOrder.Done", "event.value"],
  diagnostics: ["WorkOutcomeNeedsHandler"],
  beats: [
    {
      ...review(accepted),
      source: sources.activityDone01,
      focus: ["on(ReviewOrder.Done"],
      title: "Transition on success without storing the payload",
      body: 'Click `Resolve "approved-42"`, then `Resolve "approved-99"`. Both complete the Activity and enter `Accepted`, but `Accepted` has no schema fields so the approval code is discarded after the transition.',
    },
    {
      ...review(coded),
      source: sources.activityDone02,
      focus: ["event.value.approvalCode"],
      title: "Copy event.value into the destination state",
      body: "Try both resolutions again. The transition now reads `event.value.approvalCode` to construct `Accepted`, so `snapshot.at(Accepted)` keeps the code for later reads.",
    },
  ],
  proseSections: [
    {
      id: "approval-code",
      heading: "Typed success coverage and persistence",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An Activity's `success` schema defines `event.value` on `Activity.Done`. Every singular Activity with a reachable success must handle `Done` unconditionally (`WorkOutcomeNeedsHandler` catches missing handlers). Leave the destination empty if you only need completion, or declare fields on the destination state to keep values from `event.value`.",
        },
        {
          _tag: "Paragraph",
          text: "Both charts emit `ApprovalObserved` so the delivered code appears in the decision plan. Only the second chart also stores it on `Accepted`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: 'Resolve the review with `"approved-99"`.',
      expected: "`Accepted.approvalCode` is `approved-99` and `Mounted activities` is `0`.",
      check: (s) =>
        valueOf(s, "Accepted.approvalCode") === "approved-99" && valueOf(s, "Mounted activities") === "0",
    },
  ],
})

export const activityError = defineLesson({
  id: "side-effects/activity-error",
  title: "Activity.Error",
  examplePrefix: "activity-error",
  deck: "Route modeled Activity failures on Activity.Error with typed event.error and the full Effect Cause.",
  summary:
    "Compare a successful review against two ReviewUnavailable failures and store the failure reason on NeedsReview.",
  keywords: ["ReviewOrder", "ReviewUnavailable", "NeedsReview", "failure", "reject", "retry"],
  symbols: ["ReviewOrder.Error", "ReviewOrder.Defect", "event.error", "event.cause", "Cause.fail"],
  diagnostics: ["WorkOutcomeNeedsHandler"],
  beats: [
    {
      ...review(failed),
      source: sources.activityError01,
      focus: ["on(ReviewOrder.Error"],
      title: "Transition on modeled error without saving details",
      body: 'Try `Resolve "approved-42"`, then both `Reject` buttons. Each button runs a fresh review. Both modeled failures move the chart to `NeedsReview`, but `NeedsReview` stores no reason.',
    },
    {
      ...review(explained),
      source: sources.activityError02,
      focus: ["event.error.reason"],
      title: "Store event.error.reason on NeedsReview",
      body: "Click `Reject · provider rate limited` and `Reject · risk service unavailable`. The transition reads `event.error.reason` directly and writes it onto `NeedsReview`.",
    },
  ],
  proseSections: [
    {
      id: "failure",
      heading: "Modeled errors vs. retries and defects",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Declaring `ReviewUnavailable` in the Activity's `error` schema types `event.error` on `ReviewOrder.Error`, while `event.cause` carries the full Effect `Cause`. The `FailureObserved` emit records both in the decision plan.",
        },
        {
          _tag: "Paragraph",
          text: "When an Activity has a retry policy, retryable failures run again until retries are exhausted, and only the final modeled failure reaches `Activity.Error`. Unexpected defects bypass `Activity.Error` and route to `Activity.Defect` or supervision.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Reject the review with the rate-limit error.",
      expected: '`NeedsReview.reason` and `event.error.reason` both equal `"provider rate limited"`.',
      check: (s) =>
        valueOf(s, "NeedsReview.reason") === limited && valueOf(s, "event.error.reason") === limited,
    },
  ],
})
