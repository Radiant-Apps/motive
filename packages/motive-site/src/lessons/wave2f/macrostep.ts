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
  deck: "The mental model is straightforward. Motive treats the entire chain of reactions to one external event as a single **macrostep**. Each individual hop inside that chain is a **microstep**.",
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
          text: "Now send `Drain` and watch two things side by side: the **published head** (what every subscriber sees) and the **internal queue** inside the fold.",
        },
        bench,
        {
          _tag: "Code",
          code: sources.drain,
          filename: "macrostep.ts",
          language: "ts",
          expand: false,
          foldLabel: "drain.ts",
          caption: "[Open in Playground](/playground?example=macrostep-01)",
        },
        {
          _tag: "Paragraph",
          text: "Take the `Pipeline` state machine (`macrostep-01`). It starts at rest in `Ready #1`:",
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
          text: "Now the fold enters its `drain()` loop. Here is the ordering rule that surprises people when they guess instead of checking: **the kernel does not pop `Finish` yet.** On every pass of `drain()`, Motive checks its lanes in strict priority order:",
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
          text: "Now `SecondHop` has no `always` rule and there are no `.each` families to reconcile. The kernel pops `Finish` from the front of the queue. `SecondHop` handles `on(Finish, Settled)`, exits `SecondHop`, and enters `Settled`.",
        },
        {
          _tag: "Paragraph",
          text: "`Settled` has no `always` rule, no families changed, and the queue is empty. `drain()` exits. Motive seals the new `Snapshot` and commits once.",
        },
        {
          _tag: "Paragraph",
          text: "Think about what happens if you remove `always(SecondHop)` from `FirstHop`. After Round 1 enters `FirstHop` with `[Finish]` in the queue, Round 2 pops `Finish` while `FirstHop` is still active. `FirstHop` has no listener for `Finish`. Does that refuse or roll back the macrostep? No. An unmatched `.raise(...)` is silently skipped while the queue drains, preserving Round 1, so the state machine commits at `FirstHop #2`. That is a deliberate difference from an unmatched external event, which refuses the whole step and leaves `seq` unchanged.",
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
          text: "Motive caps every macrostep at `microstepLimit = 256` in `Kernel.ts`. Take the broken loop version of `Pipeline` (`macrostep-02`), where `SecondHop` points back to `FirstHop` with `always(FirstHop)`. Send `Drain`:",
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
          filename: "macrostep.ts",
          language: "ts",
          expand: false,
          foldLabel: "loop.ts",
          caption: "[Open in Playground](/playground?example=macrostep-02)",
        },
        jump,
        {
          _tag: "Paragraph",
          text: "If you ever inspect a borderline trace near `256`, the verified `0.1.2` / `0.1.3` behavior in `Kernel.ts` and `Workset.ts` explains why trace length (`microsteps` / `trace.length`) and the limit counter are not always identical:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Initial boot counts as microstep 1.",
              detail:
                "`Kernel.boot` charges the counter when entering initial states. A state machine that boots into an `always` countdown can take `255` follow-up `always` microsteps (`256` total decisions) and succeed, while a `256`th follow-up hits decision `257` and aborts birth with `MicrostepLimitExceeded`.",
            },
            {
              lead: "Terminal root cleanup is uncharged.",
              detail:
                'When the root settles into `Done` or `Error`, `finish()` runs terminal exits and appends a `"terminal"` row to the trace without charging the `256` counter. A macrostep that settles cleanly on microstep `256` records `257` trace rows and still succeeds.',
            },
            {
              lead: "Open `.each` family `MemberAdded` and `MemberRemoved` handlers are exempt unless they mutate membership.",
              detail:
                "An open `.each` family can hold up to `4,096` keyed members (`maximumDynamicOccurrencesPerInstance`). If observing each `MemberAdded` event charged the `256` counter, mounting `300` members at startup would blow up immediately. In `Kernel.ts` and `Workset.ts`, `MemberAdded` and `MemberRemoved` signals carry `member: true`, so handling them advances `this.index` (the trace index) without charging `this.counted` (the `256` cap). The moment a `MemberAdded` handler adds or removes another member, triggers a `reconcile` pass that changes membership, or re-enters its state, `this.counted` is charged normally. Observing `4,096` member additions succeeds, while a `MemberAdded` loop that keeps appending new keys still aborts with `MicrostepLimitExceeded`.",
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
          text: "This is the boundary that matters most once you put a state machine in front of real I/O. Compare a failure **inside the fold** against a failure **after the commit wall**.",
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
              "Post-commit Activity failure",
              "`Settled #2`",
              "`#2`, then `#3`",
              "Activity armed",
              "`Handled`",
              "`Activity.Error` or `Activity.Defect`",
            ],
            [
              "Post-commit export or codec failure",
              "`Settled #2`",
              "`#2 Settled`",
              "Plan committed",
              "`StepDefect` (Export) or reply decoding failure",
              "Fix the codec and retry a keyed command",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "When `MicrostepLimitExceeded` fires (or a guard throws, returns a non-boolean, or an `.update()` targets a departing state), the fold has never committed anything. Motive throws away the scratchpad.",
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
          text: "Now suppose the drain succeeds and transitions to `Settled #2`, with `.emit(PipelineSettled)` attached to the transition. Once `drain()` reaches rest, the engine crosses the commit wall: it installs `Settled #2` as the new head, records the receipt and timeline row, notifies `changes` and `observe` subscribers, and only then enacts the committed `plan`.",
        },
        {
          _tag: "Paragraph",
          text: "Now suppose the `PipelineSettled` emit handler calls a webhook that returns HTTP `503`.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Does `Settled #2` roll back to `Ready #1`? No.",
              detail: "The macrostep already landed.",
            },
            { detail: "`client.send.Drain()` has already returned `Handled`." },
            { detail: "Subscribers have already received `Settled #2`." },
            {
              detail:
                "Recovery happens on the delivery side, not by unwinding state. In `StatechartEngine.layerMemory`, the recovery runner retries outbound duties according to the state machine's `redelivery` policy using the same `idempotencyKey` (and logs exhaustion if retries run out); on durable engines, the outbox row persists in storage so operators can inspect `outboxPending` and trigger `redriveOutbox`.",
            },
            {
              detail:
                "If the state machine itself needs to react to whether the external call succeeded or failed, model the call as an **Activity** rather than `.emit()`. Even then, commit `#2` stays landed with the Activity armed, and the external failure arrives later as a separate macrostep (`#3`) on `Activity.Error` or `Activity.Defect`.",
            },
            {
              detail:
                'The same wall applies to post-commit serialization or codec errors (`StepDefect { phase: "Export" }` or a reply decoding failure after commit): `#2` has already landed, so fixing the codec and retrying a keyed command recovers the committed receipt without re-running the transition.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The practical design rule follows directly: keep pure state routing inside microsteps so multi-hop decisions are atomic and rollbackable, and put I/O behind `.emit()` or Activities so you never confuse a rollbackable decision bug with an external delivery failure.",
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
    filename: "macrostep.ts",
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
    filename: "macrostep.ts",
    mode: "browser",
  },
]
export const macrostep: PublishedLesson = {
  lesson,
  examples: examples.map((example) => ({ ...example, summary: playgroundSummary(example) })),
}
