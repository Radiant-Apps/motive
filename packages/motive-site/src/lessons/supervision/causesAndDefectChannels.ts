import { codecLab, composerLab } from "../../demos/causes/Labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { ReviewChart as modeled } from "../wave2c/charts/causes01.js"
import { ReviewChart } from "../wave2c/charts/causes02.js"
import { sources } from "../wave2c/sources.js"

const { lesson } = defineLesson({
  id: "supervision/causes-and-defect-channels",
  title: "Causes and Defect Channels",
  pageLayout: "reference",
  examplePrefix: "causes-and-defect-channels",
  deck: "When an Activity fails in Effect, you get a `Cause`. It can carry a modeled failure (`Fail`), a defect (`Die`), a fiber interruption (`Interrupt`), or several of them together.",
  summary:
    "Trace ReviewOrder through modeled failures, mixed Causes, interruptions and cancellation. Compare the fields that survive a JSON round-trip.",
  keywords: ["Cause", "Fail", "Die", "Interrupt", "Evidence", "ReviewUnavailable", "cancellation"],
  symbols: [
    "Cause.fromReasons",
    "Cause.hasFails",
    "Cause.hasDies",
    "Cause.findErrorOption",
    "Cause.squash",
    "ReviewOrder.Error",
    "ReviewOrder.Defect",
    "Incident.Record",
    "Schema.Cause",
    "Schema.Defect",
  ],
  diagnostics: ["ActivityInterruptedWithoutCancellation"],
  beats: [],
  exercises: [],
  opening: [
    "**Any `Die` anywhere in the `Cause` sends it to `.Defect`**, even if a modeled `Fail` came first. Only a `Cause` with at least one modeled failure and no defects goes to `.Error`.",
  ],
  proseSections: [
    {
      id: "beat-1",
      heading: "A pure Fail goes to .Error",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In `ReviewChart`, `Checking` invokes `ReviewOrder`. The Activity declares one modeled error, `ReviewUnavailable`. If the review service is unavailable, `ReviewOrder.Error` carries the first failure in `event.error` and the whole `Cause` in `event.cause`. The state machine moves to `NeedsReview`.",
        },
        {
          _tag: "Paragraph",
          text: "Try [the modeled failure in the Playground](/playground?example=causes-and-defect-channels-01), or add a defect to the same failure below.",
        },
      ],
    },
    {
      id: "beat-2",
      heading: "What if the Cause also contains a Die?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Choose **Mixed: Fail then Die**. `Cause.squash` returns `ReviewUnavailable`, just as it did for a pure `Fail`. Now look at `Cause.hasDies` and the channel Motive picked.",
        },
        composerLab,
        {
          _tag: "Paragraph",
          text: "Reverse the reasons. `Cause.squash` still picks the first `Fail` ahead of any `Die`. Motive checks the entire `Cause` before squashing it. In either order, `ReviewOrder.Defect` takes `Review` to `Halted`.",
        },
        {
          _tag: "Paragraph",
          text: "You can find the parser error in `event.incident.cause.reasons`. If you only logged `event.defect`, you’d see the service failure and miss the parser error.",
        },
        {
          _tag: "Code",
          filename: "mixed-review.ts",
          language: "ts",
          expand: true,
          code: `import { Cause, Schema } from "effect"

const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", {
  message: Schema.String,
})
const failure = ReviewUnavailable.make({ message: "Review unavailable" })
const fail = Cause.makeFailReason(failure)
const die = Cause.makeDieReason(new Error("Parser crashed"))
const cause = Cause.fromReasons([fail, die])

export const first = Cause.findErrorOption(cause)
export const squashed = Cause.squash(cause)
export const hasDefect = Cause.hasDies(cause)`,
        },
        {
          _tag: "Code",
          filename: "review-chart.ts",
          language: "ts",
          expand: false,
          foldLabel: "ReviewChart and its outcome handlers",
          code: sources.causes02,
        },
        {
          _tag: "Paragraph",
          text: "Open [the full review in the Playground](/playground?example=causes-and-defect-channels-02) to change the handlers.",
        },
      ],
    },
    {
      id: "reasons",
      heading: "Unexpected interruption or clean cancellation?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In [the lab above](#beat-2), `Cancel` moves the machine from `Checking` to `Cancelled`. Leaving `Checking` cancels the Activity’s fiber. Motive expects that interruption, so it sends **no outcome event**. None of `.Done`, `.Error` or `.Defect` fires.",
        },
        {
          _tag: "Paragraph",
          text: "In **Self-interrupt while mounted**, `Checking` is still waiting for an answer. Motive wraps the interrupt-only `Cause` in a `Die` tagged `ActivityInterruptedWithoutCancellation`. That’s why the input says `Interrupt` and the incident says `Die`. If no listener handles the defect, it [escalates to the parent or parks the root](/docs/supervision/child-defect).",
        },
        {
          _tag: "Paragraph",
          text: "The Activity declaration determines which failures Motive can retry or deliver to `.Error`.",
        },
        {
          _tag: "Table",
          headers: ["Activity declaration", "What happens to a failure"],
          rows: [
            [
              "`.retry(Policy)`",
              "Only modeled failures without a `Die` qualify for [retry](/docs/supervision/retry-policies-and-exhaustion). A single `Die` bypasses the policy.",
            ],
            [
              "`error: Schema.Never` and no Resource inputs or outputs",
              "The outcome codec rejects any `Fail` value. There’s no modeled error to deliver. Defects and unexpected interruptions still reach `.Defect`.",
            ],
          ],
        },
      ],
    },
    {
      id: "json",
      heading: "Saving a Cause across a checkpoint",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The handler gets the full `Incident.Record`. Operational evidence keeps each reason’s kind and index without copying arbitrary payloads or messages. If you save the `Cause` in your own state, the schema determines what you get back.",
        },
        {
          _tag: "Paragraph",
          text: "Try the same mixed `Cause` with each state’s schema. Both put `ReviewUnavailable` on the wire. Compare the failure’s `_tag` before `Schema.encodeSync` and after `Schema.decodeSync`.",
        },
        codecLab,
        {
          _tag: "Paragraph",
          text: "In `NeedsReview`, the typed `Fail` schema preserves both `_tag` and `message`. In `Halted`, `Schema.Defect()` decodes the error-shaped object as a plain `Error`. The message survives, but the custom `_tag` is gone. The two reasons are still `Fail` and `Die`.",
        },
        {
          _tag: "Code",
          filename: "review-json.ts",
          language: "ts",
          expand: false,
          foldLabel: "Encode and decode the same mixed Cause",
          code: `import { Cause, Schema } from "effect"

const ReviewUnavailable = Schema.TaggedStruct("ReviewUnavailable", {
  message: Schema.String,
})
const failure = ReviewUnavailable.make({ message: "Review unavailable" })
const cause = Cause.fromReasons([
  Cause.makeFailReason(failure),
  Cause.makeDieReason(new Error("Parser crashed")),
])

const typed = Schema.Cause(ReviewUnavailable, Schema.Defect())
const loose = Schema.Cause(Schema.Defect(), Schema.Defect())

export function roundTrip(schema: typeof typed | typeof loose) {
  const codec = Schema.toCodecJson(schema)
  const wire = JSON.stringify(Schema.encodeSync(codec)(cause))
  return Schema.decodeSync(codec)(JSON.parse(wire))
}

export const needsReview = roundTrip(typed)
export const halted = roundTrip(loose)`,
        },
      ],
    },
  ],
})

const example = { lessonId: lesson.id, filename: "causes-and-defect-channels.ts", mode: "browser" } as const
export const causesAndDefectChannels: PublishedLesson = {
  lesson,
  examples: [
    {
      ...example,
      id: "causes-and-defect-channels-01",
      title: "Causes and Defect Channels · Pure Fail Cause routes to .Error",
      summary: "Fail ReviewOrder with ReviewUnavailable and inspect the Cause in NeedsReview.",
      chart: modeled,
      sourceCode: sources.causes01,
    },
    {
      ...example,
      id: "causes-and-defect-channels-02",
      title: "Causes and Defect Channels · Mixed Fail and Die always select .Defect",
      summary:
        "Reject ReviewOrder with ReviewUnavailable or send Cancel in the Playground. The lesson’s interactive lab lets you inject a mixed Cause with both Fail and Die.",
      chart: ReviewChart,
      sourceCode: sources.causes02,
    },
  ],
}
