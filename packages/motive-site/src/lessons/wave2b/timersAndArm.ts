import { cutoffLab, holdLab } from "../../demos/timers/labs.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import * as manual from "./charts/timersAndArm01.js"
import * as spent from "./charts/timersAndArm02.js"
import * as owned from "./charts/timersAndArm03.js"
import { sources as programs } from "./sources.js"
import * as sources from "./timerSources.js"

const { lesson } = defineLesson({
  id: "time/timers-and-arm",
  title: "Timers and arm",
  pageLayout: "hub",
  examplePrefix: "timers-and-arm",
  deck: "Attach deadlines to the state that needs them with `arm()`. Leaving the state cancels the timer in the same commit, and durable engines keep the committed deadline across crashes.",
  summary:
    "Replace host-managed timeouts with arm(HoldExpiry) on Held, compare Timer.relative and Timer.absolute deadline resolution at commit time, verify Done coverage and spent-timer rules, and inspect NotArmed vs. Superseded ref fencing.",
  keywords: [
    "Hold",
    "HoldExpiry",
    "WindowCutoff",
    "arm",
    "Timer.relative",
    "Timer.absolute",
    "Timer.Done",
    "meta.receivedAt",
    "toLayer",
    "Simulator.make",
    "WorkOutcomeNeedsHandler",
    "Stale",
    "NotArmed",
    "Superseded",
    "crash",
  ],
  symbols: [
    "Timer.relative",
    "Timer.absolute",
    "arm",
    "Rules.of",
    "Statechart.make",
    "chart.toLayer",
    "Simulator.make",
    "Simulator.fromSnapshot",
    "run.advance",
    "run.advanceTo",
    "run.fireTimer",
    "run.crash",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "ListenerCannotBeActive",
    "ListenerAlwaysPreempted",
    "InputlessMountCannotTakeProducer",
    "MountNeedsInput",
    "OccurrenceMountsAtMostOnce",
    "ConflictingDefinition",
    "RelativeTimerRequiresDuration",
    "AbsoluteTimerRequiresUTC",
    "InvalidTimerDeadline",
    "MissingTimerBinding",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "checkout",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose your checkout flow reserves scarce inventory for 15 minutes while a buyer finishes payment. If you wire that timeout with a plain `Expire` event and `setTimeout` (or a cron sweep) outside the state machine, two bugs show up almost immediately.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "The buyer pays at minute 14, the state machine moves to `Confirmed`, and the host forgets to cancel its timeout (or the cancel races with an in-flight wake). Now an old `Expire` message lands on the state machine.",
            },
            {
              detail:
                "The process restarts at minute 10. Either the host loses the timer completely and the seat stays locked forever, or it schedules a fresh 15-minute wait on boot and quietly turns a 15-minute hold into a 25-minute hold.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Motive solves both by making the timer part of the state itself. You declare a timer beside your events, mount it on a state with `arm()`, and handle its `Done` channel in the same rule table.",
        },
      ],
    },
    {
      id: "state-lifetime",
      heading: "Why timers belong to states",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a state calls `arm(HoldExpiry)`, that timer's lifetime is tied to the state's active lifetime. Entering the state arms it. Leaving the state cancels it in the exact same commit.",
        },
        { _tag: "Paragraph", text: "Read `Held.rules` in `holdChart.ts` below." },
        { _tag: "Code", language: "ts", filename: "holdChart.ts", code: sources.holdChart, expand: true },
        {
          _tag: "Paragraph",
          text: "There is no public `Expire` command in `accepts`. A client can’t send a timeout early or while the seat is still `Available`.",
        },
        { _tag: "Paragraph", text: "Here is how `arm(HoldExpiry)` behaves across transitions." },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Entering `Held`",
              detail:
                "runs any `entry()` actions on `Held` first, then arms `HoldExpiry` with a fresh occurrence `ref` and commits the resolved deadline as part of that step.",
            },
            {
              lead: "Leaving `Held`",
              detail:
                "(via `Confirm` to `Confirmed`, or `Release` to `Available`) deletes the live timer row and records its cancellation in the same commit. You never write manual cleanup code on outgoing edges.",
            },
            {
              lead: "Staying inside a compound owner keeps the timer alive.",
              detail:
                "If you later split `Held` into a compound state with substates `Reviewing` and `Paying` and keep `arm(HoldExpiry)` on `Held`, moving from `Reviewing` to `Paying` leaves `Held` active. The original 15-minute deadline keeps ticking without resetting. Put a shorter timer on `Paying` instead, and leaving `Paying` cancels only that payment attempt timeout.",
            },
            {
              lead: "Re-entering `Held`",
              detail:
                "(either by leaving and returning, or via `.reenter()`) exits the old lifetime, retires its `ref`, and arms a brand-new timer with a new `ref` and a freshly resolved deadline.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "After `Reset`, click `Reserve seat` to enter `Held`, then `Advance +15 min` to see the hold expire. For a late wake, click `Reserve seat`, `Release`, and `Reserve seat` again. Now click `Fire retired ref`. Which order still has the seat?",
        },
        holdLab,
      ],
    },
    {
      id: "relative-vs-absolute",
      heading: "Relative durations, absolute instants, and crash recovery",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive gives you two timer constructors, depending on whether the deadline is measured from the moment the state arms or pinned to a fixed calendar instant.",
        },
        {
          _tag: "Table",
          headers: ["Constructor", "Binding returns", "How the deadline is computed"],
          rows: [
            [
              '`Timer.relative("HoldExpiry")`',
              '`Duration.Input` (ms, duration string like `"15 minutes"`, or `Duration.minutes(15)`)',
              "`meta.receivedAt + Duration.toMillis(when)`",
            ],
            [
              '`Timer.absolute("WindowCutoff")`',
              '`DateTime.Utc` (for example `DateTime.makeUnsafe("2026-06-01T19:00:00Z")`)',
              "`DateTime.toEpochMillis(when)`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "You can mount both on the same state when the hold lasts 15 minutes but the box office closes at 19:00 UTC regardless of when the buyer clicked Reserve.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "holdWithCutoff.ts",
          code: sources.holdWithCutoff,
          foldLabel: "Show full state machine",
        },
        { _tag: "Paragraph", text: "Here’s **when** Motive resolves the deadline." },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "Immediately after the pure kernel fold decides to arm a timer, and **before** the step commits, the engine runs your timer binding with `{ input, address, subject, meta, provenance }`.",
            },
            {
              detail:
                "For `Timer.relative`, the engine adds the returned duration to `meta.receivedAt` (the exact step timestamp). For `Timer.absolute`, it converts the returned `DateTime.Utc` to epoch milliseconds.",
            },
            {
              detail:
                "That resolved UTC timestamp is stamped onto `snapshot.timers[i].deadline` and committed atomically alongside the new state configuration.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Because the absolute timestamp is already in the checkpoint, recovery never re-runs the relative duration formula. If `ord-402` enters `Held` at `18:00:00Z` with a 15-minute `HoldExpiry`, the committed deadline is `18:15:00Z`. If the runner crashes at `18:10:00Z` and a successor recovers at `18:11:00Z`, the hold still expires at `18:15:00Z`. If the successor comes back at `18:16:00Z`, the deadline is already due. The runner can process it as soon as it recovers.",
        },
        { _tag: "Paragraph", text: "In tests, the way you resume a run matters." },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`run.crash()` in the simulator models real owner loss and recovery. It keeps the snapshot and its committed `deadline` untouched.",
            },
            {
              detail:
                "`Simulator.fromSnapshot(chart, snapshot, { startAt, timers })` creates a what-if fork. It clears the trace and recomputes full durations from `startAt`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Click `Reserve at 18:50Z`, then `Advance +5 min`. Compare recovery and a fork from the same instant. Which deadline wins when you advance to the next one?",
        },
        cutoffLab,
      ],
    },
    {
      id: "coverage-and-fencing",
      heading: "Done coverage, spent timers, and stale refs",
      blocks: [
        { _tag: "Subheading", text: "Every singular timer needs unconditional `Done` coverage" },
        {
          _tag: "Paragraph",
          text: "An external command like `Confirm` can be `Refused` when no listener is active and retried later. A singular timer firing cannot. The instant the kernel accepts a timer firing, it deletes the live timer row and spends the timer. Once spent, that deadline can never ring again.",
        },
        {
          _tag: "Paragraph",
          text: "To make sure you never drop a spent deadline by accident, `Statechart.make` enforces unconditional (total) coverage of `T.Done` on a scope guaranteed to be active whenever the arming state is active. That can be the arming state itself, an ancestor, or a guaranteed parallel peer.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "Missing `on(HoldExpiry.Done, ...)` altogether, or writing only a guarded handler like `on(HoldExpiry.Done).when(...)` with no unguarded fallback, fails TypeScript and assembly with `WorkOutcomeNeedsHandler`.",
            },
            {
              detail:
                "Putting `on(HoldExpiry.Done)` on an exclusive sibling (such as `Available`) that can never be active while `Held` is active fails assembly with `ListenerCannotBeActive`.",
            },
            {
              detail:
                "Putting a second unguarded `on(HoldExpiry.Done)` on an ancestor when every live leaf beneath it already has a nearer total handler fails assembly with `ListenerAlwaysPreempted`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: '`T.Done` delivers `{ value: undefined }` (`WorkOutcome<Name, "Done", void>`). A timer has no failure outcome, so it has no `Error` or `Defect` channels.',
        },
        { _tag: "Subheading", text: "A spent timer never silently rearms" },
        {
          _tag: "Paragraph",
          text: "What if your timer fires and you intentionally stay in the same state? Suppose `Held` also arms a one-shot `GraceNotice` timer that flips a `warned` flag after 10 minutes without leaving `Held`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "graceNotice.ts",
          code: sources.graceNotice,
          foldLabel: "Show full state machine",
        },
        {
          _tag: "Paragraph",
          text: "At minute 10, `GraceNotice.Done` fires, `Held.warned` becomes `true`, `seq` increments by 1, and `GraceNotice` disappears from `snapshot.timers`. Advancing the clock again can still fire `HoldExpiry`, but that notice won’t fire twice. Even a bare targetless `on(GraceNotice.Done)` (with no `.update`) is legal when you want to spend a timer explicitly and stay put.",
        },
        {
          _tag: "Paragraph",
          text: "If you actually want a repeating timer without leaving the state, you opt in explicitly with `on(Beat.Done).restart(Beat)`. See [Timer.Done](/docs/time/timer-done) and [.restart and .cancel](/docs/time/restart-and-cancel).",
        },
        { _tag: "Subheading", text: "Late wakes on retired refs return `Stale` cleanly" },
        {
          _tag: "Paragraph",
          text: "Cancelling an already-scheduled wake in a distributed runtime is always best-effort. A message for an old timer can still arrive after the buyer confirmed the order, or after the seat was released and reserved by a different buyer.",
        },
        {
          _tag: "Paragraph",
          text: "Every time a timer arms (or restarts), Motive mints a unique occurrence `ref` tied to that mount, step revision, microstep, and ordinal. When a wake arrives, the kernel checks whether a live timer is still armed at that mount with the exact same `ref`. If not, the kernel rejects it as `Stale` before any rule runs. The state and `seq` stay the same, and the timeline gets no new row.",
        },
        {
          _tag: "Paragraph",
          text: "In `Simulator`, calling `run.fireTimer(HoldExpiry, { ref: retiredRef })` tells you which of the two stale cases happened.",
        },
        { _tag: "Code", language: "ts", filename: "staleRefs.ts", code: sources.staleRefs, expand: true },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                '`Stale` with `reason: "NotArmed"` means no timer is currently live at that mount (the state exited, the timer already spent, or `.cancel()` cleared it).',
            },
            {
              detail:
                '`Stale` with `reason: "Superseded"` means a newer timer generation with a different `ref` now occupies that mount (after re-entry or `.restart()`).',
            },
          ],
        },
      ],
    },
    {
      id: "clock",
      heading: "Where durations and instants are configured",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Notice that `holdChart.ts` never hardcodes `15 minutes` or `2026-06-01T19:00:00Z`. The state machine declares **what** timers exist and **what** happens when they fire. The runtime layer (or the simulator) binds **when** they fire.",
        },
        { _tag: "Subheading", text: "Production bindings with `chart.toLayer({ timers })`" },
        {
          _tag: "Paragraph",
          text: "When running on `StatechartEngine.layerMemory`, `ClusterStatechartEngine`, or `BrowserStatechartEngine`, bind every mounted timer by its **definition tag** inside `chart.toLayer({ timers })`. Each binding is a function receiving `{ input, address, subject, meta, provenance }` and returning either a plain value (`Duration.Input` for `Timer.relative`, `DateTime.Utc` for `Timer.absolute`) or an infallible `Effect` whose service requirements flow directly into the resulting `Layer`.",
        },
        { _tag: "Code", language: "ts", filename: "holdLayer.ts", code: sources.holdLayer, expand: true },
        {
          _tag: "Paragraph",
          text: "TypeScript checks that every mounted timer tag is present, rejects misspelled or extra keys, and enforces `Duration.Input` on relative timers vs. `DateTime.Utc` on absolute timers. Omitting a timer binding at runtime fails registration with `MissingTimerBinding`. If you reuse one timer definition under aliases with `.as(...)`, you still bind the definition tag once in `timers`.",
        },
        { _tag: "Subheading", text: "The virtual clock in `Simulator.make`" },
        {
          _tag: "Paragraph",
          text: 'In `Simulator.make`, you supply `timers` alongside an optional `startAt` UTC instant (defaulting to epoch `0`). Unlike `toLayer`, the simulator accepts either constants (`Duration.minutes(15)`, `1600`, `"15 minutes"`, `DateTime.makeUnsafe(...)`) or synchronous functions `({ input, address, subject, meta }) => ...`, and it advances time deterministically through `run.advance(duration)` and `run.advanceTo(utc)` with zero wall-clock waiting.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "holdSimulation.ts",
          code: sources.holdSimulation,
          expand: true,
        },
        { _tag: "Subheading", text: "Timer diagnostics" },
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "When it fires"],
          rows: [
            [
              "`WorkOutcomeNeedsHandler`",
              "Typecheck and assembly (`Statechart.make`)",
              "A singular timer lacks unconditional `on(T.Done)` coverage on its arming state, an ancestor, or a guaranteed parallel peer (including when only a `.when(...)` guarded handler exists).",
            ],
            [
              "`ListenerCannotBeActive`",
              "Assembly (`Statechart.make`)",
              "`on(T.Done)` is placed on a state that can never be active simultaneously with the arming state (such as an exclusive sibling).",
            ],
            [
              "`ListenerAlwaysPreempted`",
              "Assembly (`Statechart.make`)",
              "An ancestor declares `on(T.Done)` when every live leaf underneath already has a nearer total handler.",
            ],
            [
              "`InputlessMountCannotTakeProducer`",
              "Typecheck and assembly",
              "Passing a producer argument to `arm(T, ...)` when `T` declared no `input` schema.",
            ],
            [
              "`MountNeedsInput`",
              "Typecheck and assembly",
              "Calling bare `arm(T)` when `T` declared a required `input` schema without constructor defaults.",
            ],
            [
              "`OccurrenceMountsAtMostOnce`",
              "Assembly",
              "Mounting the same timer occurrence more than once in the same chart scope.",
            ],
            [
              "`ConflictingDefinition`",
              "Assembly",
              "Two distinct `Timer` definitions claiming the same tag in one chart.",
            ],
            [
              "`RelativeTimerRequiresDuration`",
              "Runtime (`Deadline.resolve`)",
              "Returning a `DateTime.Utc` from a `Timer.relative` binding.",
            ],
            [
              "`AbsoluteTimerRequiresUTC`",
              "Runtime (`Deadline.resolve`)",
              "Returning a `Duration.Input` from a `Timer.absolute` binding.",
            ],
            [
              "`InvalidTimerDeadline`",
              "Runtime (`Deadline.resolve`)",
              "A relative timer resolves to a negative or non-finite duration (`time < now || !Number.isFinite(time)`).",
            ],
            [
              "`MissingTimerBinding`",
              "Registration (`Runtime.ts`)",
              "Registering a chart with `timers` missing a mounted timer definition's tag.",
            ],
          ],
        },
        { _tag: "Subheading", text: "Where to go next" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "[Timer inputs](/docs/time/timer-inputs) shows how to pass state-derived values into `arm(T, ({ state }) => ...)` when each instance needs its own delay or cutoff, and why updating state does not rearm an already-running timer.",
            },
            {
              detail:
                "[Timer.Done](/docs/time/timer-done) covers the `{ value: undefined }` event contract, parallel peer coverage, and durable heartbeats with `on(T.Done).restart(T)`.",
            },
            {
              detail:
                '[Named Timer occurrences](/docs/time/named-timer-occurrences) shows how to mount multiple independent timers from one definition using `T.as("FirstWarning")` and `T.as("FinalWarning")` while sharing one binding in `toLayer`.',
            },
            {
              detail:
                "[.restart and .cancel](/docs/time/restart-and-cancel) explains how to reset or disarm a running timer in place without exiting its state.",
            },
            {
              detail:
                "[Virtual Time](/docs/run-and-observe/virtual-time) covers deterministic tie-breaking, `advanceTo`, manual `fireTimer`, and clock bounds in `Simulator`.",
            },
          ],
        },
      ],
    },
  ],
})

// Keep shared Playground URLs independent of the two live examples in the article.
export const timersAndArm: PublishedLesson = {
  lesson,
  examples: (
    [
      ["timers-and-arm-01", "Manual host-driven timeouts", manual.SessionChart, programs.timersAndArm01],
      ["timers-and-arm-02", "Arm a timer on state entry", spent.SessionChart, programs.timersAndArm02],
      [
        "timers-and-arm-03",
        "Automatic cancellation on state exit",
        owned.SessionChart,
        programs.timersAndArm03,
      ],
    ] as const
  ).map(([id, title, chart, sourceCode]) => {
    const example = {
      id,
      title: lesson.title + " · " + title,
      lessonId: lesson.id,
      filename: "timers-and-arm.ts",
      mode: "browser",
      chart,
      sourceCode,
      summary: lesson.deck,
    } as const
    return { ...example, summary: playgroundSummary(example) }
  }),
}
