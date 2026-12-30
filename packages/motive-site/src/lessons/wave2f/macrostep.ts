import { bench, jump, wall } from "../../demos/macrostep/labs.js"
import type { PlaygroundExample } from "../../contracts.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import * as normal from "./charts/drain.js"
import * as loop from "./charts/loop.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "understand/macrostep",
  title: "Macrosteps and Microsteps",
  examplePrefix: "macrostep",
  pageLayout: "reference",
  deck: "Motive treats the entire chain of reactions to one external event as a single **macrostep**. Each individual hop inside that chain is a **microstep**.",
  summary:
    "Trace three microsteps inside one Drain macrostep, then trigger the 256-microstep loop guard with an eventless cycle.",
  keywords: ["drain", "internal queue", "stabilization", "FIFO", "commit wall", "redelivery"],
  symbols: ["always", ".raise", "Simulator", "State.done", ".each", ".emit"],
  diagnostics: ["MicrostepLimitExceeded", "CascadeLimitExceeded", "StepDefect"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "drain-order",
      heading: "Inside one macrostep: the internal queue vs. the published head",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-1",
          text: "Send `Drain` and compare the **published head** at the top with the **internal queue** inside the fold below.",
        },
        bench,
        {
          _tag: "Paragraph",
          text: "Take the `Pipeline` state machine. It starts at rest in `Ready #1`.",
        },
        {
          _tag: "List",
          items: [
            { detail: "`Ready` handles `Drain`, moves to `FirstHop`, and calls `.raise(Finish)`." },
            { detail: "`FirstHop` has an eventless rule: `always(SecondHop)`." },
            { detail: "`SecondHop` handles `Finish` and moves to `Settled`." },
          ],
        },
        {
          _tag: "Code",
          code: sources.drain,
          filename: "drain.ts",
          language: "ts",
          expand: false,
          caption: "[Open in Playground](/playground?example=macrostep-01)",
        },
        {
          _tag: "Paragraph",
          text: "Notice that `Finish` is not listed in `accepts`. No external caller can send it. It only exists inside the macrostep.",
        },
        {
          _tag: "Paragraph",
          text: "While microsteps are running, Motive works on a private in-memory scratchpad inside `Kernel.ts` (a synchronous `Fold` that never touches a clock, network, storage engine, or handler). Subscribers reading `changes` or `observe` do not see the scratchpad. Storage does not see the scratchpad. Outbound `.emit()` handlers and Activities have not run yet. Only after the scratchpad reaches a quiet resting state does Motive cross the commit wall and publish one new `Snapshot` at the next sequence number (`seq + 1`), along with the frozen action `plan` it wants the engine to enact.",
        },
        {
          _tag: "Paragraph",
          text: "That is why run-to-completion matters in practice. If your UI subscribes to a state machine, it never flashes through transient routing states like `FirstHop` or `SecondHop` for a single render frame. A downstream service listening to `changes` never catches the state machine mid-handover. Every observer jumps directly from `Ready #1` to `Settled #2`.",
        },
        {
          _tag: "Paragraph",
          text: "`Ready` matches `on(Drain, FirstHop).raise(Finish)`. Motive exits `Ready`, runs the transition action `.raise(Finish)` which appends `Finish` to the internal queue, and enters `FirstHop`.",
        },
        {
          _tag: "Paragraph",
          text: "The fold enters `drain()` with `Finish` at the front of the queue. **Why does `Finish` wait?** On every pass, Motive checks three kinds of work in order.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Eventless `always` rules come first.",
              detail:
                "If any active state has an enabled `always` edge, Motive runs that microstep and restarts `drain()` from the top. It keeps going until no `always` rule is enabled.",
            },
            {
              lead: "Open `.each` family reconciliation comes next.",
              detail:
                'If the state machine has active `.each` families and any membership mapping changed, Motive evaluates every mapping against the same frozen prior view, records a `"reconcile"` microstep, enqueues `MemberAdded` and `MemberRemoved` notifications in ascending key order, and restarts `drain()` from the top (so any newly enabled `always` rule still runs first).',
            },
            {
              lead: "The internal FIFO queue comes last.",
              detail:
                "Only when `always` rules are quiet and open families are stable does Motive pop the front item from the internal queue. That single FIFO queue holds `.raise(...)` events, non-root `State.done` and `State.error` completions, empty-batch completions, and `.each` membership notifications in arrival order. As soon as a popped item triggers a winning transition, Motive breaks back to the top of `drain()` so any new `always` edge or family change gets priority before the next queued item.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Even though `Finish` is sitting at the front of the queue, `FirstHop` has an enabled `always(SecondHop)` rule. Eventless rules win first. Motive exits `FirstHop` and enters `SecondHop`. `Finish` stays untouched in the queue.",
        },
        {
          _tag: "Paragraph",
          text: "`SecondHop` has no `always` rule and there are no `.each` families to reconcile. The kernel pops `Finish` from the front of the queue. `SecondHop` handles `on(Finish, Settled)`, exits `SecondHop`, and enters `Settled`.",
        },
        {
          _tag: "Paragraph",
          text: "`Settled` has no `always` rule, no families changed, and the queue is empty. `drain()` exits. Motive seals the new `Snapshot` and commits once.",
        },
        {
          _tag: "Paragraph",
          text: "Turn off `always(SecondHop)` on the bench. After the first microstep, the fold pops `Finish` while `FirstHop` is still active. No rule matches, so the fold skips the raise without counting another microstep and commits at `FirstHop #2`. An unmatched external event would instead be refused, leaving `seq` unchanged.",
        },

        { _tag: "Subheading", text: "How completions share the exact same internal queue" },
        {
          _tag: "Paragraph",
          text: "Raised events are not the only passengers in that FIFO queue. Whenever a microstep enters a `State.Done` or `State.Error` leaf inside a nested compound or parallel state, Motive puts its completion (`State.done(...)` or `State.error(...)`) into the exact same internal queue.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Entry order is preserved alongside raises.",
              detail:
                "If a parallel step enters a `State.Done` leaf in region A and an entry action in region B calls `.raise(Audit)`, Motive records the queue slot for region A's completion at the moment the leaf was entered and splices that completion in ahead of region B's later raise.",
            },
            {
              lead: "Departed states retire stale completions.",
              detail:
                "If an earlier transition in the queue exits a compound state before that compound's queued completion reaches the front, Motive marks that queued completion retired and skips it.",
            },
            {
              lead: "Root settlement stops the drain immediately.",
              detail:
                'If the root state itself settles into `Done` or `Error`, Motive runs terminal exits inside out, appends a `"terminal"` trace row, and ends the macrostep on the spot instead of draining leftover queued events. Similarly, if any winning rule calls `.escalate()`, Motive runs terminal exits in place of every winner\'s actions and targets and ends the state machine as `Escalated`.',
            },
          ],
        },
      ],
    },
    {
      id: "limit",
      heading: "The 256-microstep cap and what actually counts",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-2",
          text: "Because `always` rules, `.raise(...)` chains, and `.each` family reconciliations can feed back into each other, a bug in your rules can create an infinite internal loop. Without a bound, one bad event would wedge the mailbox forever.",
        },
        {
          _tag: "Paragraph",
          text: "Motive limits each macrostep to 256 counted microsteps. In the looping version of `Pipeline`, `SecondHop` points back to `FirstHop` with `always(FirstHop)`. Send `Drain` to start the cycle.",
        },
        {
          _tag: "List",
          items: [
            { detail: "Round 1: `Drain` enters `FirstHop`" },
            { detail: "Round 2: `always` enters `SecondHop`" },
            { detail: "Round 3: `always` enters `FirstHop`" },
            { detail: "Round 256: still bouncing between `FirstHop` and `SecondHop`" },
            {
              detail:
                "Decision 257: the fold throws `MicrostepLimitExceeded` (naming the state machine, the `256` limit, and the triggering key).",
            },
          ],
        },
        {
          _tag: "Code",
          code: sources.loop,
          filename: "loop.ts",
          language: "ts",
          expand: false,
          caption: "[Open in Playground](/playground?example=macrostep-02)",
        },
        jump,
        {
          _tag: "Paragraph",
          text: "The trace records each microstep, including some that do not count toward the limit. To tell how close a run came to 256, check which rows the counter includes.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Initial boot counts as microstep 1.",
              detail:
                "`Kernel.boot` charges the counter when entering initial states. A state machine that boots into an `always` countdown can take `255` follow-up `always` microsteps (`256` total decisions) and succeed, while a 256th follow-up hits decision `257` and aborts birth with `MicrostepLimitExceeded`.",
            },
            {
              lead: "Terminal root cleanup is uncharged.",
              detail:
                'When the root settles into `Done` or `Error`, `finish()` runs terminal exits and appends a `"terminal"` row to the trace without charging the `256` counter. A macrostep that settles cleanly on microstep `256` records `257` trace rows and still succeeds.',
            },
            {
              lead: "Membership notifications can add uncounted rows.",
              detail:
                "Handling `MemberAdded` or `MemberRemoved` adds a trace row. It only counts toward the limit if the handler itself adds or removes members. A later `reconcile` pass that changes membership counts separately. This lets a state machine observe 300 new members at startup while still bounding a loop that keeps adding keys. The separate limit on keyed occurrences defaults to 4,096 across the entire instance. You can configure it with `maximumDynamicOccurrencesPerInstance`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "One naming distinction saves debugging time: if you see `CascadeLimitExceeded` in `Simulator`, that is a separate `256` cap. `MicrostepLimitExceeded` bounds microsteps inside a single macrostep in `Kernel.ts`. `CascadeLimitExceeded` lives in `Simulator.ts` and bounds cascading separate macrosteps during virtual clock `advance()` (for example, a zero-delay timer that immediately re-arms itself forever) or virtual host `settle()` loops.",
        },
      ],
    },
    {
      id: "commit-wall",
      heading: "Before and after the commit wall",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The Commit Wall adds `.emit(PipelineSettled)` to the transition into `Settled`. In the abort scenario, an eventless cycle starts there while the emit is still staged. In the emit failure scenario, the webhook fails after commit. Select **Retry delivery** to advance the demo clock to the next scheduled attempt.",
        },
        wall,

        {
          _tag: "Table",
          headers: [
            "Failure",
            "Published head",
            "Subscriber stream",
            "Outbox / Work",
            "Caller outcome",
            "Recovery path",
          ],
          rows: [
            [
              "In-step loop abort",
              "`Ready #1`",
              "No new frames",
              "No plan runs",
              "`StepDefect` (Decision)",
              "Fix the cycle and resend",
            ],
            [
              "Post-commit emit failure",
              "`Settled #2`",
              "`#2 Settled`",
              "Retry delivery",
              "`Handled`",
              "Redrive outbound delivery",
            ],
            [
              "Activity failure after commit",
              "`Settled #2` at commit",
              "`#2`, then a new frame if handled",
              "Activity armed",
              "`Handled`",
              "Handle `Activity.Error` or `Activity.Defect`",
            ],
            [
              "Timeline export failure",
              "`Settled #2`",
              "`#2 Settled`",
              "Plan committed",
              "`StepDefect` (Export) on read",
              "Fix the codec and retry the read",
            ],
            [
              "Lost reply to a keyed command",
              "`Settled #2`",
              "`#2 Settled`",
              "Plan committed",
              "No usable reply",
              "Replay the same command while its receipt is valid",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "The fold discards all staged work if it hits `MicrostepLimitExceeded`, a guard throws or returns a non-boolean, or a transition action calls `.update()` on a departing state. An exit action can still update its own departing state.",
        },
        {
          _tag: "List",
          items: [
            { detail: "Published head stays at `Ready #1` (`seq` does not move)." },
            { detail: "Subscribers on `changes` or `observe` receive zero new frames." },
            { detail: "No timeline row is written." },
            {
              detail:
                "Nothing in the action `plan` runs: zero `.emit()` handlers are called, zero Activities start, zero Timers arm, zero child messages go out.",
            },
            {
              detail:
                'On `Simulator`, `send()` returns `Result.fail` with `MicrostepLimitExceeded`. On `StatechartEngine`, `StatechartClient`, and `View`, an awaited send fails with `StepDefect { phase: "Decision", law: "MicrostepLimitExceeded" }`. (If an engine-driven stimulus such as a timer firing triggers the loop instead of a caller send, a root state machine parks under an incident and a child escalates to its parent.)',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "When the drain succeeds, the engine installs `Settled #2`, records the timeline entry and queues the subscriber frame. It launches outbound delivery independently. Both versions of `Pipeline` use an unkeyed `Drain`, so neither stores a replayable command receipt.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose the `PipelineSettled` webhook returns HTTP `503`.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "The committed head stays at `Settled #2`.",
              detail:
                "The outcome of `client.send.Drain()` is `Handled`. The webhook can fail before the caller receives the reply or subscribers consume the frame.",
            },
            {
              detail:
                "Retry the delivery without sending `Drain` again. In `StatechartEngine.layerMemory`, the recovery runner follows the `redelivery` policy, reuses the same `idempotencyKey` and logs exhaustion if retries run out. On durable engines, operators can inspect `outboxPending` and trigger `redriveOutbox`.",
            },
            {
              detail:
                "Use an **Activity** when the state machine needs to react to the result. Retries can delay the outcome. If the state machine handles `Activity.Error` or `Activity.Defect` and no other commit intervenes, that reaction publishes `#3`. An unhandled defect parks the root instance before it publishes a new frame.",
            },
            {
              detail:
                'A timeline read can fail with `StepDefect { phase: "Export" }` after commit. Fix the codec and retry the read. The original send already succeeded.',
            },
            {
              detail:
                "Only successful keyed commands retain receipts. If a reply gets lost or cannot be decoded, replaying the same command with the same key and content returns its existing, unexpired receipt without running the transition again. Neither unkeyed `Drain` example has that guarantee.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Keep routing inside the fold. Put I/O behind `.emit()` for outbound notifications or an Activity for work whose outcome the state machine needs to handle.",
        },
      ],
    },
    {
      id: "next",
      heading: "Where to go next",
      blocks: [
        {
          _tag: "List",
          items: [
            {
              detail:
                "To trace `exit -> transition -> entry` action ordering and see an invalid `.update()` roll back earlier exit writes, read [Atomic Publication and Rollback](/docs/understand/macrosteps-and-atomic-publication).",
            },
            {
              detail:
                "To follow admission, leaf-to-root guard evaluation, parallel conflict preemption, and refusal outcomes, read [Events, Selection, and Refusal](/docs/understand/events-selection-and-refusal).",
            },
            {
              detail:
                "For the full comparison against W3C SCXML Appendix D, read [SCXML Conformance](/docs/understand/scxml-conformance).",
            },
          ],
        },
      ],
    },
  ],
})

const examples: PlaygroundExample[] = [
  {
    id: "macrostep-01",
    lessonAnchor: "beat-1",
    title: lesson.title + " · Three microsteps in one published snapshot",
    chart: normal.PipelineChart,
    sourceCode: sources.drain,
    summary: "Send Drain and watch FirstHop and SecondHop give way to Settled in one commit.",
    lessonId: lesson.id,
    filename: "drain.ts",
    mode: "browser",
  },
  {
    id: "macrostep-02",
    lessonAnchor: "beat-2",
    title: lesson.title + " · Eventless cycle hits the 256-microstep limit",
    chart: loop.PipelineChart,
    sourceCode: sources.loop,
    summary: lesson.summary,
    lessonId: lesson.id,
    filename: "loop.ts",
    mode: "browser",
  },
]
export const macrostep: PublishedLesson = {
  lesson,
  examples: examples.map((example) => ({ ...example, summary: playgroundSummary(example) })),
}
