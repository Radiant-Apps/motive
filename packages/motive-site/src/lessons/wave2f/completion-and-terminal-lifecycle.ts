import { Simulator } from "@radiantops/motive"
import { Cause, Option } from "effect"
import { readout, valueOf } from "../runtime.js"
import { control, lab } from "../wave2c/lab.js"
import { commands, simulation } from "./lab.js"
import * as job from "./charts/lifecycle.js"
import * as join from "./charts/join.js"
import * as batch from "./charts/batch.js"
import * as retry from "./charts/retry.js"
import { defineLesson, demonstration } from "../authoring.js"
import { sources } from "./sources.js"

export const CompletionAndTerminalLifecycleLiveChart = lab(job.JobChart, (run) => () => {
  const active = run.frame._tag === "Running"
  return {
    rows: [
      readout("Status", run.frame._tag),
      readout("Live work", run.frame.activities.length),
      readout("Stop intents", run.plan.filter((i) => i._tag === "Stop").length),
    ],
    controls: [
      ...[job.Finish.make({}), job.Fail.make({}), job.Crash.make({})].map((event) =>
        control(event._tag, event._tag, active, () => run.accept(run.sim.send(event))),
      ),
      control("Interrupt", "Interrupt", active, () => run.step({ _tag: "Interrupt" })),
      control("Cancel", "Cancel", active, () => run.step({ _tag: "Cancel" })),
    ],
  }
})
const regions = simulation(
  Simulator.make(join.ReviewChart),
  commands("Approve", "Reject"),
  (run, id) => run.send(id === "Approve" ? join.Approve.make({}) : join.Reject.make({})),
  ({ snapshot }) => {
    const report = Option.getOrUndefined(snapshot.at(join.Report))
    return [
      readout("Legal Exit", report?.legal ?? "waiting for join"),
      readout("Editorial Exit", report?.editorial ?? "waiting for join"),
    ]
  },
)
const barrier = lab(batch.AuditChart, (run) => () => {
  const pending = run.frame.activities.filter((a) => a.status === "Running")
  return {
    rows: [
      readout("Checks.Done", Option.getOrThrow(run.frame.at(batch.Audit)).report),
      readout("Pending", pending.length),
    ],
    controls: [
      control(
        "legal",
        "Pass legal",
        pending.some((a) => a.key === "legal"),
        () => run.accept(run.sim.resolve(batch.Checks, undefined, { key: "legal" }), "legal"),
        "resolve",
      ),
      control(
        "editorial",
        "Fail editorial",
        pending.some((a) => a.key === "editorial"),
        () =>
          run.accept(run.sim.reject(batch.Checks, Cause.fail("typo"), { key: "editorial" }), "editorial"),
        "reject",
      ),
    ],
  }
})
const retrying = lab(retry.MailChart, (run) => {
  const attempts: number[] = []
  return () => ({
    rows: [readout("Status", run.frame._tag), readout("Attempts", attempts.join(" → ") || "none")],
    controls: [
      control(
        "retry",
        "Start retry",
        run.frame.activities[0]?.status === "Retrying",
        () => run.step({ ...run.frame.activities[0]!, _tag: "Retry" }),
        "advance",
      ),
      control(
        "deliver",
        "Try delivery",
        run.frame.activities[0]?.status === "Running",
        () =>
          run.execute(
            run.frame.activities[0]!,
            retry.binding((n) => attempts.push(n)),
          ),
        "reject",
      ),
    ],
  })
})

export const completion = defineLesson({
  id: "understand/completion-and-terminal-lifecycle",
  title: "Completion and Terminal Lifecycle",
  examplePrefix: "completion-and-terminal-lifecycle",
  deck: "Compare root terminal statuses, parallel region joins, fixed .batch barriers, and retry exhaustion across four charts.",
  summary:
    "Test all five terminal exits on JobChart, join parallel regions on ReviewChart, settle a batch on AuditChart, and exhaust retries on MailChart.",
  keywords: ["completion", "Exit", "terminal", "retry", "cleanup"],
  symbols: ["State.done", "State.error", "Deliver.Error", ".batch", ".escalate"],
  diagnostics: ["WorkOutcomeNeedsHandler", "StateCompletionNeedsHandler"],
  beats: [
    {
      source: sources.lifecycle,
      focus: ["on(State.error"],
      title: "Five terminal exits on JobChart",
      body: "`Finish` and `Fail` enter root `State.Done` / `State.Error`, `Crash` escalates a nested error (`Escalated`), and `Interrupt` / `Cancel` send driver stop signals. Reset between runs and watch `Stop intents`.",
      ...demonstration(job.JobChart, CompletionAndTerminalLifecycleLiveChart),
    },
    {
      source: sources.join,
      focus: ["on(State.done"],
      title: "Parallel region join on ReviewChart",
      body: "Click `Reject`, then `Approve`. When both parallel regions finish, `State.done` delivers a record of both region `Exit` values to `Report` while the root chart stays `Running`.",
      ...demonstration(join.ReviewChart, regions),
    },
    {
      source: sources.batch,
      focus: ["on(Checks.Done)"],
      title: "Keyed batch barrier on AuditChart",
      body: "Click `Pass legal` and `Fail editorial` in either order. `Checks.Done` fires once both captured keys settle and reports both `Exit` tags.",
      ...demonstration(batch.AuditChart, barrier),
    },
    {
      source: sources.retry,
      focus: ["on(Deliver.Error"],
      title: "Retry exhaustion on MailChart",
      body: "Click `Try delivery`, `Start retry`, and `Try delivery` again. Attempt 1 schedules a retry; only attempt 2 exhausts the policy and delivers `Deliver.Error`, moving the root to `Error`.",
      ...demonstration(retry.MailChart, retrying),
    },
  ],
  proseSections: [
    {
      id: "status",
      heading: "The six Snapshot statuses",
      blocks: [
        {
          _tag: "Table",
          headers: ["Snapshot status", "Meaning"],
          rows: [
            ["`Running`", "Instance is active (including after handled nested completions)."],
            ["`Done`", "Root reached a terminal `State.Done`."],
            ["`Error`", "Root reached a terminal `State.Error`."],
            ["`Escalated`", "Unhandled or `.escalate()` cause exited the root."],
            ["`Interrupted`", "Terminated by a driver interrupt signal."],
            ["`Cancelled`", "Terminated by a parent or driver cancel signal."],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Chart validation checks that every reachable Activity/child outcome (`WorkOutcomeNeedsHandler`) and nested completion (`StateCompletionNeedsHandler`) has a handler. Parallel regions feed their `Exit` values into their parent's join.",
        },
      ],
    },
    {
      id: "cleanup",
      heading: "Terminal snapshots vs. asynchronous cleanup",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Exiting a state schedules `Stop` intents for any mounted work. A terminal `Snapshot` marks the chart decision committed, but remote cancellation or resource settlement completes asynchronously; check pending outbox duties and parked incidents before assuming cleanup has finished.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Click `Reject` and `Approve`.",
      expected: "`Legal Exit` is `Success`, `Editorial Exit` is `Failure`, and `Status` stays `Running`.",
      check: (s) =>
        valueOf(s, "Legal Exit") === "Success" &&
        valueOf(s, "Editorial Exit") === "Failure" &&
        valueOf(s, "Status") === "Running",
    },
    {
      beatId: "beat-3",
      prompt: "Click `Pass legal` and `Fail editorial`.",
      expected: "`Checks.Done` shows `editorial Failure, legal Success`.",
      check: (s) => valueOf(s, "Checks.Done") === "editorial Failure, legal Success",
    },
    {
      beatId: "beat-4",
      prompt: "Click `Try delivery`, `Start retry`, and `Try delivery` again.",
      expected: "Attempt 1 retries and attempt 2 exhausts the policy (`Attempts: 1 → 2`, `Status: Error`).",
      check: (s) => valueOf(s, "Attempts") === "1 → 2" && valueOf(s, "Status") === "Error",
    },
  ],
})
