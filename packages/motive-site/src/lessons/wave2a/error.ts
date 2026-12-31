import { Simulator, type Snapshot } from "@radiantops/motive"
import { Cause, Option } from "effect"
import { defineLesson, demonstration } from "../authoring.js"
import { action, readout, valueOf } from "../runtime.js"
import { branch, completion } from "./completion.js"
import * as ordinary from "./charts/jobAtomic.js"
import * as terminal from "./charts/jobTerminal.js"
import * as recover from "./charts/jobNested.js"
import * as escalate from "./charts/jobAlternate.js"
import { sources } from "./sources.js"

const fail = ordinary.FailJob.make({ reason: "Health check failed" })
const presets = [
  action("recover", "Recover in NeedsAttention", "preset"),
  action("escalate", "Escalate out of Attempt", "preset"),
]
function outcome(snapshot: Snapshot.Frame) {
  const reasons = snapshot.cause?.reasons.map((reason) =>
    Cause.isFailReason(reason) ? "Fail(" + String(reason.error) + ")" : reason._tag,
  )
  return [readout("FailJob.reason", fail.reason), readout("Job.cause", reasons?.join(", ") ?? "None")]
}
const atomic = branch(Simulator.make(ordinary.JobChart), fail, outcome)
const failure = branch(Simulator.make(terminal.JobChart), fail, (s) => [
  ...outcome(s),
  readout("Failed.error", Option.getOrUndefined(s.at(terminal.Failed))?.error ?? "None"),
])
const recovery = branch(Simulator.make(recover.JobChart), fail, (s) => [
  ...outcome(s),
  readout("NeedsAttention.reason", Option.getOrUndefined(s.at(recover.NeedsAttention))?.reason ?? "None"),
])
const escalation = branch(Simulator.make(escalate.JobChart), fail, (s) => [
  ...outcome(s),
  readout("Failed.error", Option.getOrUndefined(s.at(escalate.Failed))?.error ?? "None"),
])

export const errorLesson = defineLesson({
  id: "completion-and-history/error",
  title: "Error",
  examplePrefix: "error",
  deck: "Model expected failures with State.Error, then either recover in a parent state or escalate the Cause.",
  summary:
    "Send the same FailJob reason through an atomic state, a terminal State.Error, and a nested Attempt.",
  keywords: ["Job", "FailJob", "Attempt", "NeedsAttention", "cause", "defect", "Escalated"],
  symbols: ["State.Error", "State.error", "event.error", "event.cause", "escalate", "Cause.die"],
  diagnostics: ["StateCompletionNeedsHandler"],
  beats: [
    {
      ...demonstration(ordinary.JobChart, completion("FailJob", atomic)),
      source: sources.jobAtomic,
      focus: ["State.Atomic<Failed>", "on(FailJob, Failed)"],
      title: "An atomic Failed state stores no error cause",
      body: "Send `FailJob` with “Health check failed”. Because `Failed` is a plain `State.Atomic`, the chart stays `Running` and records no failure cause.",
    },
    {
      ...demonstration(terminal.JobChart, completion("FailJob", failure)),
      source: sources.jobTerminal,
      focus: ["State.Error<Failed>", "event.reason"],
      title: "End the chart with State.Error",
      body: "Change `Failed` to `State.Error` and return `event.reason`. The job now ends with status `Error`, storing the string on `Failed.error` and inside `snapshot.cause`.",
    },
    {
      ...demonstration(recover.JobChart, completion("FailJob", recovery, { start: escalation, presets })),
      presets,
      source: sources.jobNested,
      focus: ["on(State.error(this)", "reason: event.error"],
      title: "Recover or escalate a nested attempt failure",
      body: "Send `FailJob`. `Attempt` fails and `on(State.error(this), NeedsAttention)` keeps the job running with the reason attached. Switch to `Escalate out of Attempt` to end `Job` with status `Escalated` and the original cause.",
      note: "Both versions receive the same failure. Toggle the preset to compare recovery in `NeedsAttention` against escalation.",
    },
  ],
  proseSections: [
    {
      id: "model-a-failure",
      heading: "Modeled errors vs. unexpected defects",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Keep `Failed` as `State.Atomic` if the state should accept a retry. Use `State.Error` when the enclosing state or chart finishes unsuccessfully, using a schema such as `Schema.TaggedError` for structured payloads.",
        },
        {
          _tag: "Paragraph",
          text: "Entering `State.Error` records a modeled failure (`Cause.fail`). Unexpected runtime exceptions become defects (`Cause.die`) and follow supervision rules rather than `State.Error`.",
        },
      ],
    },
    {
      id: "attempt-outcome",
      heading: "Recovering or escalating from State.error",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Inside `Attempt`, `State.error(this)` receives both `event.error` and the full `event.cause`. You can transition to a running state like `NeedsAttention`, consume the error in place, or escalate to terminate `Job` with status `Escalated`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "escalate-attempt.ts",
          code: sources.jobAlternate,
          caption: "Escalate the failed attempt without constructing another error.",
        },
        {
          _tag: "Paragraph",
          text: "Try a targetless `on(State.error(this))` to consume the event at Attempt.Failed. Removing the handler entirely gives `StateCompletionNeedsHandler`. For a root Error instead, make NeedsAttention a `State.Error` and return the string directly.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "End the job with the health check failure.",
      expected: "Failed stores the reason and the Error snapshot carries its cause.",
      check: (s) =>
        valueOf(s, "Status") === "Error" &&
        valueOf(s, "Failed.error") === fail.reason &&
        valueOf(s, "Job.cause") === "Fail(Health check failed)",
    },
    {
      beatId: "beat-3",
      prompt: "Keep the job running and store the failure reason for an operator.",
      expected: '`NeedsAttention.reason` holds `"Health check failed"` while `Job` stays `Running`.',
      check: (s) =>
        valueOf(s, "Status") === "Running" && valueOf(s, "NeedsAttention.reason") === fail.reason,
    },
    {
      beatId: "beat-3",
      prompt: "Escalate the same failed attempt.",
      expected: "Job ends with status Escalated and the original failure cause.",
      check: (s) =>
        valueOf(s, "Status") === "Escalated" && valueOf(s, "Job.cause") === "Fail(Health check failed)",
    },
  ],
})
