import { checks, comparison } from "../../demos/error/Labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import * as ordinary from "./charts/jobAtomic.js"
import * as terminal from "./charts/jobTerminal.js"
import * as recover from "./charts/jobNested.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "completion-and-history/error",
  title: "Error",
  pageLayout: "reference",
  examplePrefix: "error",
  deck: "When a deployment job fails, should the state machine wait for someone to retry, or has this phase finished unsuccessfully?",
  opening: [
    "A state named `Failed` can mean either. If you declare it with `State.Atomic`, the state machine stays `Running`. If you use `State.Error`, entering `Failed` settles the enclosing compound state with a typed failure. Put it directly under the root and the whole state machine ends.",
  ],
  summary:
    "Send the same FailJob reason through an atomic state, a terminal State.Error, and a nested Attempt.",
  keywords: ["Job", "FailJob", "Attempt", "NeedsAttention", "cause", "defect", "Escalated", "Retry"],
  symbols: [
    "State.Error",
    "State.error",
    "event.error",
    "event.cause",
    "escalate",
    "Cause.die",
    "Cause.fail",
  ],
  diagnostics: [
    "StateCompletionNeedsHandler",
    "AlreadyTerminal",
    "SendTargetMustBeRunning",
    "InstanceEnded",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "atomic-or-terminal",
      heading: "Atomic Failed vs. terminal State.Error",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-1",
          text: 'Start `Job` in `Working` and send `FailJob` with the reason `"Health check failed"`. With an atomic `Failed`, the job can handle `Retry` and return to `Working`. No completion event fires. There’s no `snapshot.cause`, and if you want to keep the reason you have to store it yourself.',
        },
        {
          _tag: "Paragraph",
          id: "beat-2",
          text: "Now make `Failed` a direct `State.Error` child of `Job`. Give it a payload schema like `Schema.String` and return the payload directly from the transition producer with `({ event }) => event.reason`. TypeScript checks that return value against the schema. For a structured failure, use `Schema.TaggedStruct` or `Schema.TaggedError`.",
        },
        {
          _tag: "Paragraph",
          text: "The job ends with status `Error`. You can read the decoded payload on `Failed.error` and the Effect cause, `Cause.fail(error)`, on `snapshot.cause`. A later command gets `AlreadyTerminal` in the Simulator. On a live engine you’ll see `InstanceEnded` or `SendTargetMustBeRunning`, depending on how you send it.",
        },
        {
          _tag: "Paragraph",
          text: "If the failure needs no payload, omit the schema or pass `undefined`. The error defaults to `undefined` when you construct the state. On the wire, JSON still includes `error: null`.",
        },
      ],
    },
    {
      id: "attempt-outcome",
      heading: "Handling a nested State.Error",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-3",
          text: "Now put `Working` and `Failed` inside a compound state called `Attempt`. Entering `Attempt.Failed` settles `Attempt` and raises `State.error(Attempt)`. The handler decides what happens to `Job`.",
        },
        {
          _tag: "Paragraph",
          text: "On `Attempt` itself you can write `on(State.error(this))`. You can also publish `static Error = State.error(this)` and listen with `on(Attempt.Error)`. Either way, `event.error` is the decoded failure and `event.cause` is the full Effect `Cause` wrapping it.",
        },
        {
          _tag: "Table",
          headers: ["Disposition", "Rule on Attempt", "What happens to Job"],
          rows: [
            [
              "Recover",
              "`on(State.error(this), NeedsAttention, ({ event }) => ({ reason: event.error }))`",
              "Stays `Running`. An operator can read `NeedsAttention.reason` and retry.",
            ],
            [
              "Consume in place",
              "`on(State.error(this))`",
              "Stays `Running` with `Attempt.Failed` still active. The handler has no target.",
            ],
            [
              "Re-enter",
              "`on(State.error(this), Attempt).reenter()`",
              "Starts a fresh pass through `Working`. To limit retries, keep a counter on `Job` and guard the retry with a fallback.",
            ],
            [
              "Escalate",
              "`on(State.error(this)).escalate()`",
              "Ends with status `Escalated` and the original cause. Escalation takes no target or other actions.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "If you want `Job` to end with status `Error` instead of `Escalated`, target a direct `State.Error` child of `Job` and return `event.error`.",
        },
        {
          _tag: "Paragraph",
          text: "Send `FailJob`, then switch dispositions to replay the same reason. Try `Retry` after each failure. In the nested examples, check where the reason lives when `snapshot.cause` is empty.",
        },
        comparison,
      ],
    },
    {
      id: "model-a-failure",
      heading: "Modeled errors vs. unexpected defects",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive requires a total handler for every possible nested `State.Error` in this compound state. Remove the handler on `Attempt` and `Statechart.make` rejects the state machine with `StateCompletionNeedsHandler` before a single job runs.",
        },
        {
          _tag: "Paragraph",
          text: "A failed health check is an expected outcome. What if the verifier itself crashes? An unexpected throw in the `Verify` Activity becomes a defect (`Cause.die`). It never enters `Failed` or fires `State.error(Attempt)`. Here, `Verify.Defect` takes the job straight to `Halted`.",
        },
        checks,
        {
          _tag: "Code",
          filename: "supervised-job.ts",
          language: "ts",
          code: sources.jobSupervised,
          foldLabel: "Job with Verify.Defect and State.error(Attempt)",
        },
        {
          _tag: "Paragraph",
          text: "You can also supervise defects at a wider scope with `State.defect(scope)`. An unhandled defect can park the root. See [Modeled Error and Defect](/docs/supervision/modeled-error-and-defect) for how Motive chooses a listener.",
        },
        {
          _tag: "Paragraph",
          text: "Inside a [parallel state](/docs/state-modeling/parallel-states), one region settling in `State.Error` leaves its peers running. Once every region settles, `State.done(Parallel)` carries a map of regional `Exit` values. Some can be successes (`Exit.succeed`) and others failures (`Exit.fail`).",
        },
      ],
    },
  ],
})

// The original Playground programs accept FailJob only. Retry belongs to the comparison above.
const job = {
  lessonId: lesson.id,
  filename: "error.ts",
  mode: "browser",
  summary: "Send FailJob and use Diff to see what changed in Job.",
} as const
export const errorLesson: PublishedLesson = {
  lesson,
  examples: [
    {
      ...job,
      id: "error-01",
      title: "Error · An atomic Failed state stores no error cause",
      chart: ordinary.JobChart,
      sourceCode: sources.jobAtomic,
    },
    {
      ...job,
      id: "error-02",
      title: "Error · End the chart with State.Error",
      chart: terminal.JobChart,
      sourceCode: sources.jobTerminal,
    },
    {
      ...job,
      id: "error-03",
      title: "Error · Recover or escalate a nested attempt failure",
      chart: recover.JobChart,
      sourceCode: sources.jobNested,
    },
  ],
}
