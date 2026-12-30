import {
  terminalLab,
  parallelJoinLab,
  batchLab,
  retryLab,
  postEndLab,
  publicationCleanupLab,
} from "../../demos/completion/labs.js"
import { readout } from "../runtime.js"
import { control, lab } from "../wave2c/lab.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import * as job from "./charts/lifecycle.js"
import { ReviewChart } from "./charts/join.js"
import { AuditChart } from "./charts/batch.js"
import { MailChart } from "./charts/retry.js"
import { sources } from "./sources.js"
import * as exhibit from "./completionSources.js"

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
const prefix = "completion-and-terminal-lifecycle"
const { lesson } = defineLesson({
  id: "understand/completion-and-terminal-lifecycle",
  title: "Completion and Terminal Lifecycle",
  pageLayout: "reference",
  examplePrefix: prefix,
  deck: "A nested state can finish while the state machine keeps running. When the root settles, you can read the final result even if the work it started is still cleaning up.",
  summary:
    "Compare terminal snapshots with retained state, join parallel regions, settle a batch, and see which failures reach a retry policy.",
  keywords: [
    "completion",
    "Exit",
    "terminal",
    "retry",
    "cleanup",
    "AlreadyTerminal",
    "InstanceEnded",
    "SendTargetMustBeRunning",
    "WaitRetry",
  ],
  symbols: [
    "State.done",
    "State.error",
    "Deliver.Error",
    ".batch",
    ".escalate",
    "client.awaitTerminal",
    "simulator.interrupt",
  ],
  diagnostics: [
    "StateCompletionNeedsHandler",
    "WorkOutcomeNeedsHandler",
    "EscalationRequiresCause",
    "SendTargetMustBeRunning",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "status",
      headingAlias: "beat-1",
      heading: "Snapshot statuses and terminal outcomes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When you enter a `State.Done` or `State.Error` leaf, look at its immediate parent. If it’s a nested `Compound`, Motive queues `State.done(Parent)` or `State.error(Parent)`. A rule can move to a sibling, or handle the completion in place and leave the root `Running`.",
        },
        {
          _tag: "Paragraph",
          text: "If that parent is the root, the instance ends. In the same macrostep, Motive captures the result, runs `exit()` actions from the leaves back to the root, and records which work to stop. The terminal snapshot keeps the final configuration and its data.",
        },
        {
          _tag: "Paragraph",
          id: "publish",
          text: "Try Finish and compare `snapshot.value` with `PublishJob.marker`. Then reset and interrupt the same job while it’s still working. Which states are left in the snapshot?",
        },
        terminalLab,
        {
          _tag: "Code",
          filename: "publish-job.ts",
          language: "ts",
          foldLabel: "Exit actions and publication",
          code: exhibit.publish,
        },
        { _tag: "Subheading", id: "result", text: "Why the marker changes after the result is set" },
        {
          _tag: "List",
          ordered: true,
          items: [
            { detail: 'Leaving `Working` appends `":exited"` to the root’s marker.' },
            {
              detail:
                'The producer for `Published` reads that updated field. The root settles with `snapshot.value` set to `"start:exited"`.',
            },
            {
              detail:
                'The root’s own `exit()` appends `":terminal"`. Now `snapshot.at(PublishJob)` contains a marker of `"start:exited:terminal"`, and `snapshot.configuration` still lists `["", "Published"]`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "On a live engine, `client.awaitTerminal` and `engine.awaitTerminal` return the whole terminal snapshot. Even when the state machine ends in `Error`, the Effect succeeds. Check `snapshot._tag` to see what happened.",
        },
        {
          _tag: "Table",
          headers: ["snapshot._tag", "What happened"],
          rows: [
            ["`Running`", "The root hasn’t settled. A nested state may already have finished."],
            [
              "`Done`",
              "The root completed successfully. Read `snapshot.value` for the result, including the region exits of a completed parallel root.",
            ],
            ["`Error`", "The root reached a modeled failure. Read the Effect `Cause` in `snapshot.cause`."],
            [
              "`Escalated`",
              "A cause escaped the root. Here Crash enters `Broken` and `on(State.error(Active)).escalate()` forwards that modeled failure.",
            ],
            [
              "`Interrupted`",
              "A caller stopped the root with `client.interrupt`, `engine.interrupt`, or `simulator.interrupt()`.",
            ],
            [
              "`Cancelled`",
              'The parent left the spawning state, removed a family key, or ended. The driver delivered `{ _tag: "Cancel" }` to the child.',
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Crash escalates a modeled `Fail`. An unhandled `Die` in a child escalates to the parent. At a live root, an unhandled defect can park the instance instead. Ordinary commands then fail with `InstanceParked` until an operator redrives or interrupts it.",
        },
        {
          _tag: "Paragraph",
          text: "Interrupt a fresh ID before it starts and the live engine commits `Interrupted` at `seq: 1`, with `configuration: []` and `data: {}`. No entry or exit actions run. Interrupt an ended root again and you get the same terminal snapshot back.",
        },
        {
          _tag: "Paragraph",
          text: "For more on handling a nested result, see [Done](/docs/completion-and-history/done). You can also [open the simpler job in the Playground](/playground?example=completion-and-terminal-lifecycle-01).",
        },
      ],
    },
    {
      id: "parallel-joins",
      headingAlias: "beat-2",
      heading: "Parallel region joins and Exit maps",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A `Parallel` state has only a `State.done` channel. It waits for every region to settle, including regions that reach `State.Error`. There’s no separate `State.error` for the parallel state.",
        },
        {
          _tag: "Paragraph",
          id: "compare",
          text: "Reject the copy in Editorial first. Legal can still approve it. As soon as both regions settle, `State.done(Checks)` hands `Report` a frozen map of Effect `Exit` values keyed by region tag. The root stays `Running`.",
        },
        parallelJoinLab,
        {
          _tag: "Code",
          filename: "review-join.ts",
          language: "ts",
          foldLabel: "Recording the region exits",
          code: exhibit.join,
        },
        {
          _tag: "Paragraph",
          text: "History bookmarks contribute no key. If a region has no terminal path, the join can never fire. Handle the other regions’ completion channels explicitly, even if you only need a targetless rule to consume them.",
        },
        {
          _tag: "Paragraph",
          text: "See [Parallel States](/docs/state-modeling/parallel-states) for the topology, or [try the review in the Playground](/playground?example=completion-and-terminal-lifecycle-02).",
        },
      ],
    },
    {
      id: "batch-barriers",
      headingAlias: "beat-3",
      heading: "Fixed .batch barriers and child cancellation",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'A `.batch("Checks")` mount captures its keys once when the owner enters. The members share a cohort token and can finish in any order. Once every key settles, `Checks.Done` delivers a frozen map of exits keyed by member. There’s no aggregate `Error`.',
        },
        {
          _tag: "Paragraph",
          text: "Fail editorial, then pass legal to watch `Checks.Done` collect both exits. Switch to Empty batch and the barrier completes in the arming step at `seq: 1`.",
        },
        batchLab,
        {
          _tag: "Code",
          filename: "audit-batch.ts",
          language: "ts",
          foldLabel: "Activity outcomes by key",
          code: exhibit.batch,
        },
        {
          _tag: "Paragraph",
          text: "You can handle `MemberDone`, `MemberError`, and `MemberDefect` individually. Those handlers are optional. The aggregate `Done` handler is required, and its map can contain successes, modeled failures, and handled defects.",
        },
        {
          _tag: "Paragraph",
          text: "Switch to Child jobs, finish legal, and try sending to that settled slot or sending `CancelAll`. Leaving the owner records a `Stop` for each unfinished child and retires the cohort token. Editorial ends in `Cancelled`, legal keeps its result, and no late reply can fire `Jobs.Done` for that batch.",
        },
        {
          _tag: "Code",
          filename: "child-jobs.ts",
          language: "ts",
          foldLabel: "Leaving the owner and sending to a settled slot",
          code: exhibit.jobs,
        },
        {
          _tag: "Paragraph",
          text: "An open `.each` family keeps reconciling its roster. Handle modeled failures with `MemberError`. Instead of a fixed barrier, you get `Settled` when the running count drops to zero and `Empty` when the mapped count drops to zero. [Try the fixed batch in the Playground](/playground?example=completion-and-terminal-lifecycle-03).",
        },
      ],
    },
    {
      id: "retries-and-exhaustion",
      headingAlias: "beat-4",
      heading: "Retry budgets, exhaustion, and defects",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Attach `.retry(RetryOnce)` to `invoke(Deliver)` or to a `spawn(...)` of a fallible child chart, and the parent owns the retry budget. On a modeled failure the driver checks the bound policy, including any `times`, `schedule`, `while`, or `until` options.",
        },
        {
          _tag: "Paragraph",
          text: 'Try delivery below. Attempt 1 fails with `"unavailable"`. The driver commits `WaitRetry` (`ChildRetry` for a child). While the member is `Retrying`, its `retryJournal` and deadline are saved, and `Deliver.Error` hasn’t fired yet.',
        },
        retryLab,
        {
          _tag: "Paragraph",
          text: "Start retry advances the lab clock to that deadline. The `Retry` step starts attempt 2 under the same `ref`. An Activity keeps its `idempotencyKey` unless you set `includeAttempt: true`. A child gets a fresh instance.",
        },
        {
          _tag: "Code",
          filename: "mail-retry.ts",
          language: "ts",
          foldLabel: "Delivery handler and retry policy",
          code: exhibit.retry,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Try delivery again.",
              detail:
                "The budget is exhausted. The driver delivers the final `Cause` to `Deliver.Error`. Here that rule enters `Failed`, a root `State.Error`. You could recover there instead.",
            },
            {
              lead: "Reset, then throw a defect.",
              detail:
                "Any `Die` in the cause bypasses retry. The kernel sends the defect to `Deliver.Defect`, which escalates it here. A family can handle `MemberDefect`, and a scope can catch defects with `State.defect(scope)`.",
            },
            {
              lead: "If the owner exits during the wait.",
              detail:
                "Exiting the owner cancels the pending retry. Re-entering starts a fresh budget at attempt 1.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "[Open the delivery state machine in the Playground](/playground?example=completion-and-terminal-lifecycle-04).",
        },
      ],
    },
    {
      id: "post-end-sends",
      heading: "Sending commands after a state machine ends",
      blocks: [
        {
          _tag: "Paragraph",
          text: "End the job below, then send Finish or Interrupt again. The Simulator and the memory client run the same ending independently.",
        },
        postEndLab,
        {
          _tag: "Table",
          headers: ["Where you send", "What comes back"],
          rows: [
            [
              "`simulator.send` or `simulator.interrupt()`",
              "The call succeeds with a new branch. The trace records `AlreadyTerminal` with `committed: false`. The snapshot and sequence stay put.",
            ],
            [
              "`engine.send` or `client.send.Finish()`",
              "A fresh send fails with `InstanceEnded`, carrying `chartName`, `instanceId`, and a lowercase `status`. Over HTTP, `motive-rpc` returns `409 Conflict`.",
            ],
            [
              "A parent rule’s `.send(...)`",
              "A previously committed child target must still be running at commit. Targeting a settled or replaced committed child fails with `SendTargetMustBeRunning` and rolls back the parent’s whole macrostep, including earlier updates. A child born and replaced inside the same macrostep drops its birth and send together without rolling back the parent.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "A captured child client still points to the old instance after cancellation. Sending to it fails with `InstanceEnded` even if a new child has taken the same key. Only the root client exposes `interrupt`.",
        },
        {
          _tag: "Paragraph",
          text: "With `{ discard: true }`, the memory engine rejects a fresh send to an already ended instance at admission. On Cluster, durable admission can succeed before the runner discovers termination, and the queued command drops without advancing `seq`. Unknown events and malformed payloads still fail validation. See [Events, Selection, and Refusal](/docs/understand/events-selection-and-refusal).",
        },
      ],
    },
    {
      id: "cleanup",
      heading: "Terminal snapshots vs. asynchronous cleanup",
      blocks: [
        {
          _tag: "Paragraph",
          text: "By the time `awaitTerminal` returns, the decision is final. An Activity fiber may still be running its finalizers, and a remote child may still be waiting for cancellation.",
        },
        {
          _tag: "Paragraph",
          text: "Terminal exit saves history, clears `snapshot.work`, and closes mounted Resource providers. The plan records `Stop` for live work and `Release` for held grants. An `.emit()` from an exit action stays in the plan for delivery. An internal `.raise()` goes no further once the root stops running.",
        },
        {
          _tag: "Paragraph",
          text: "Stage a publication below, interrupt the job, and then confirm it. The provider still owes publication after `Write` leaves. Confirming drops `pendingPublications` to zero and records `Stale` with reason `Superseded` because the ended owner can no longer use the reply.",
        },
        publicationCleanupLab,
        {
          _tag: "Paragraph",
          text: "A retained key can even expire after its provider ends. `Expire` is the only stimulus `Kernel.step` accepts on a terminal snapshot. On a durable engine, check `outboxPending`, outstanding Resource publication obligations, and parked incidents before assuming cleanup has finished.",
        },
      ],
    },
    {
      id: "checks",
      heading: "Assembly checks and diagnostics",
      blocks: [
        {
          _tag: "Table",
          headers: ["Diagnostic or outcome", "What to check"],
          rows: [
            [
              "`StateCompletionNeedsHandler`",
              "At assembly, cover each reachable nested completion that a parallel join doesn’t consume.",
            ],
            [
              "`WorkOutcomeNeedsHandler`",
              "Cover required work outcomes, including aggregate batch `Done` even for an empty batch.",
            ],
            [
              "`EscalationRequiresCause`",
              "Use `.escalate()` or `then.escalate()` on a failure or defect channel that carries a cause.",
            ],
            [
              "`SendTargetMustBeRunning`",
              "Check the child slot and the lifetime of the target captured by the parent rule.",
            ],
            ["`InstanceEnded`", "Inspect the live client’s target ID and terminal status."],
            ["`AlreadyTerminal`", "Read the Simulator trace. This input made no new commit."],
          ],
        },
      ],
    },
  ],
})

export const completion: PublishedLesson = {
  lesson,
  examples: (
    [
      [
        "01",
        "Root outcomes",
        job.JobChart,
        sources.lifecycle,
        "Send Finish, Fail, or Crash and inspect the terminal snapshot.",
      ],
      [
        "02",
        "Parallel review",
        ReviewChart,
        sources.join,
        "Approve legal and reject editorial in either order.",
      ],
      [
        "03",
        "Fixed batch",
        AuditChart,
        sources.batch,
        "Resolve legal and reject editorial to read the batch report.",
      ],
      [
        "04",
        "Delivery retries",
        MailChart,
        sources.retry,
        "Inspect the delivery rules and compare the retry policy in the lesson.",
      ],
    ] as const
  ).map(([number, title, chart, sourceCode, summary]) => ({
    id: prefix + "-" + number,
    lessonId: lesson.id,
    title: lesson.title + " · " + title,
    filename: prefix + ".ts",
    mode: "browser",
    chart,
    sourceCode,
    summary,
  })),
}
