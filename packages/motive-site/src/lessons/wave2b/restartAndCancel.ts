import { leaseClock } from "../../demos/restartAndCancel/Explorable.js"
import * as programs from "../../demos/restartAndCancel/programs.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { SessionChart as restart } from "./charts/restartAndCancel01.js"
import { SessionChart as cancel } from "./charts/restartAndCancel02.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "time/restart-and-cancel",
  title: ".restart and .cancel",
  pageLayout: "reference",
  examplePrefix: "restart-and-cancel",
  deck: "Picture a checkout hold or an edit lock. You enter `Holding`, arm a `Lease` timer for 1600 ms, and the user clicks “extend.” You want to push that deadline back out from right now.",
  summary:
    "Restart or cancel a timer in place, rearm a heartbeat, and compare Superseded and NotArmed when a retired ref fires.",
  keywords: [
    "RestartDeadline",
    "CancelDeadline",
    "Superseded",
    "NotArmed",
    "ref",
    "Stale",
    "heartbeat",
    "Lease",
    "Deadline.each",
  ],
  symbols: [
    ".restart",
    ".cancel",
    "run.fireTimer",
    "arm",
    "Timer.relative",
    "Timer.absolute",
    "HistoryDefault",
  ],
  diagnostics: [
    "ActionRequiresAncestorMount",
    "UnsupportedControl",
    "FamilyControlNeedsMember",
    "StaleMember",
    "MemberAlreadySettled",
    "CascadeLimitExceeded",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "clock-bench",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          id: "beat-1",
          text: "Put `on(ExtendLease).restart(Lease)` on `Holding`. Advance 600 ms, then restart the lease. The deadline moves to 2200 ms without re-entering `Holding`.",
        },
        leaseClock,
        {
          _tag: "Paragraph",
          text: "Your first instinct might be to transition from `Holding` back into `Holding` with `.reenter()`. That does arm a fresh timer. The catch is that it runs `exit()` and `entry()`, rebuilds the local data, cancels sibling timers, interrupts activities and stops any child state machines living there.",
        },
        {
          _tag: "Paragraph",
          text: "With a targetless `.restart(Lease)`, nothing exits or enters. Motive retires the old timer occurrence and arms a fresh one at the same mount. The relative timer binding runs again from this step's `meta.receivedAt`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "hold.ts",
          foldLabel: "Full state machine and simulator",
          code: programs.hold,
          excerpt: programs.control,
        },
        {
          _tag: "Paragraph",
          text: "Try changing the delay to 800 ms. Actions run in written order. On `SetLeaseDuration`, `.update(Holding, ...)` runs first. Then `.restart(Lease)` runs the input producer again, so it picks up the newly patched delay. We count entries on the parent `Hold` so re-entering `Holding` would show up in the count.",
        },
        {
          _tag: "Paragraph",
          text: "On durable engines (`ClusterStatechartEngine` and `BrowserStatechartEngine`), the new absolute deadline is written in the same atomic commit. If the process crashes at 900 ms and recovers at 1100 ms after your extension to 2200 ms, it still honors 2200 ms.",
        },
      ],
    },
    {
      id: "heartbeats",
      heading: "Heartbeats with on(T.Done).restart(T)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The timer does not have to be running for `.restart(T)` to arm it. When `Lease` fires, Motive removes the spent timer row before dispatching `Lease.Done`. Restart it right there and you get a heartbeat.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "lease-heartbeat.ts",
          foldLabel: "Heartbeat rule in context",
          code: programs.heartbeat,
          expand: false,
          excerpt: `on(Lease.Done)
  .update(Holding, ({ target }) => ({ beats: target.beats + 1 }))
  .restart(Lease)`,
        },
        {
          _tag: "Paragraph",
          text: "Every beat stays inside `Holding`. Each gets its own generation and `ref`, with the next deadline anchored to `meta.receivedAt`. If you update a backoff duration before `.restart(Lease)`, the next beat uses that updated duration.",
        },
        {
          _tag: "Paragraph",
          text: "Watch out for a binding that resolves to `0 ms` in this loop. In the simulator, `run.advance(0)` keeps firing immediately until it stops at 256 firings with `CascadeLimitExceeded`.",
        },
      ],
    },
    {
      id: "cancel-and-rearm",
      heading: "Canceling in place and rearming later",
      headingAlias: "beat-2",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Maybe the user switched the hold to manual mode. `.cancel(Lease)` deletes the armed timer row while leaving `Holding` active and keeping the `arm(Lease)` declaration intact.",
        },
        {
          _tag: "Paragraph",
          text: "Try **Cancel Lease** twice. The second `.cancel(Lease)` is a safe no-op on the timer table. Because `on(PauseLease)` is still enabled, the command is `Handled` and `seq` advances by 1, while `snapshot.timers` stays empty. You do not need an extra “is timer armed” flag.",
        },
        {
          _tag: "Paragraph",
          text: "The same goes for a timer already spent by a bare `on(Lease.Done)`. A later `ExtendLease` arms a fresh occurrence from the current clock.",
        },
        {
          _tag: "Paragraph",
          text: "If an `entry()` action on the arming state itself calls `.cancel(Lease)`, Motive skips automatic arming for that entry. You can start disarmed and arm later with `.restart(Lease)`.",
        },
      ],
    },
    {
      id: "stale-fencing",
      heading: "How ref fencing drops stale wakes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A runner or message queue might already have a wake in flight when you restart or cancel the timer. Motive stamps each occurrence with a unique `ref` that identifies the state machine, instance, mount and generation. Before any `on(Lease.Done)` rule can run, the kernel checks for that exact `ref` at the live mount.",
        },
        {
          _tag: "Paragraph",
          text: "Try firing an old generation under **Retired refs**. Each button calls `run.fireTimer(Lease, { ref: retiredRef })`. A stale wake runs no rules, changes no state and adds no step to the committed timeline.",
        },
        {
          _tag: "Table",
          headers: ["Before the old wake arrived", "Simulator trace", "Change to seq"],
          rows: [
            ["A restart or heartbeat replaced the timer with a newer ref.", "`Stale · Superseded`", "`+0`"],
            [
              "Cancellation, a silent firing or state exit left the mount empty.",
              "`Stale · NotArmed`",
              "`+0`",
            ],
          ],
        },
      ],
    },
    {
      id: "owner",
      heading: "Scoping rules for .restart() and .cancel()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Put `.restart(T)` and `.cancel(T)` on **the state that declared `arm(T)` or one of its descendants**. A `HistoryDefault` action works too if its owner is at or below the arming state. Calling either action anywhere else fails assembly with `ActionRequiresAncestorMount`.",
        },
        {
          _tag: "Table",
          headers: ["Rule location", "Listen to `on(Lease.Done)`", "Restart or cancel"],
          rows: [
            ["Arming state (`Holding`)", "Yes", "Yes"],
            ["Descendant (`Holding.Editing`)", "Yes", "Yes"],
            ["Ancestor above the mount (`Hold`)", "Yes, when reachable", "No"],
            ["Guaranteed parallel peer (`Monitor`)", "Yes", "No"],
            ["Exclusive sibling (`Idle`)", "No", "No"],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Here is the trap with `State.Parallel`. A guaranteed parallel peer can handle `Lease.Done`, but that same peer cannot restart the timer. Uncomment the restart in `Monitor` and `Statechart.make` rejects it.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "lease-peer.ts",
          foldLabel: "Parallel state machine",
          code: programs.peer,
          excerpt: programs.monitor,
          expand: false,
        },
        {
          _tag: "Paragraph",
          text: "If both children or the parent need to reset or cancel the timer, put `arm(Lease)` on the shared ancestor. See [Timer.Done](/docs/time/timer-done) for listener coverage, `ListenerCannotBeActive` and `ListenerAlwaysPreempted`.",
        },
        { _tag: "Subheading", text: "Named aliases and keyed `.each` families" },
        {
          _tag: "Paragraph",
          text: 'If you mount `Deadline.as("Reminder")` and `Deadline.as("Expiration")`, pass the alias to `.restart(Reminder)` or `.cancel(Expiration)` to control just that occurrence without disturbing its sibling.',
        },
        {
          _tag: "Paragraph",
          text: "For an `.each` timer or activity family, pass a member selector as the second argument to `.restart(Family, selector)` or `.cancel(Family, selector)`. Supply a string key or a `{ ref }` object directly or return one from a callback or Query. Omitting the selector fails typechecking with `FamilyControlNeedsMember`.",
        },
        {
          _tag: "Table",
          headers: ["Action", "Singular timer", "Keyed member"],
          rows: [
            [
              "Restart",
              "Re-evaluates the input producer against current state data.",
              "Uses the captured input with a fresh ref. Remove and re-add the key to change its input.",
            ],
            [
              "Cancel",
              "Deletes the live row. Safe to repeat.",
              "Keeps the key, marked `Settled` with an interrupted `Exit`. Canceling it again fails with `MemberAlreadySettled`.",
            ],
            [
              "Missing target",
              "Restart arms the timer. Cancel leaves it unarmed.",
              "An unknown key or obsolete ref fails the step with `StaleMember`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Neither action applies to a singular activity, a `.batch` or a child state machine. If you bypass the types, assembly rejects those controls with `UnsupportedControl`.",
        },
      ],
    },
  ],
})

export const restartAndCancel: PublishedLesson = {
  lesson,
  examples: (
    [
      [
        "restart-and-cancel-01",
        "Restart a deadline from the current clock",
        restart,
        sources.restartAndCancel01,
        "clock-bench",
      ],
      [
        "restart-and-cancel-02",
        "Cancel a deadline and optionally rearm later",
        cancel,
        sources.restartAndCancel02,
        "cancel-and-rearm",
      ],
    ] as const
  ).map(([id, title, chart, sourceCode, lessonAnchor]) => {
    const example = {
      id,
      title: lesson.title + " · " + title,
      lessonId: lesson.id,
      lessonAnchor,
      filename: "restart-and-cancel.ts",
      mode: "browser",
      chart,
      sourceCode,
      summary: lesson.deck,
    } as const
    return { ...example, summary: playgroundSummary(example) }
  }),
}
