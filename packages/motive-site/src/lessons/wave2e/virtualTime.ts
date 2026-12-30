import { clockLab } from "../../demos/virtualTime/lab.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { ServiceWindowChart } from "./charts/serviceWindow.js"
import { paragraph, snippet } from "./page.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "run-and-observe/virtual-time",
  title: "Virtual Time",
  examplePrefix: "virtual-time",
  pageLayout: "reference",
  beats: [],
  exercises: [],
  deck: "You can leave a simulator sitting in a variable for ten minutes and `sim.now` will not budge by a millisecond.",
  summary:
    "Advance to a tied deadline, fire a retired timer ref, and compare the time left after a crash and a fork.",
  keywords: [
    "virtual clock",
    "UTC",
    "deadline",
    "mount",
    "ordinal",
    "superseded",
    "Heartbeat",
    "ServiceWindow",
  ],
  symbols: [
    "Simulator.make",
    "Simulator.fromSnapshot",
    "Timer.relative",
    "Timer.absolute",
    ".as",
    "run.advance",
    "run.advanceTo",
    "run.fireTimer",
    "run.crash",
  ],
  diagnostics: [
    "CannotReverseClock",
    "CascadeLimitExceeded",
    "MicrostepLimitExceeded",
    "UnresolvedReference",
    "AmbiguousInjection",
    "SingleCannotHaveKey",
    "RelativeTimerRequiresDuration",
    "AbsoluteTimerRequiresUTC",
    "InvalidTimerDeadline",
    "SimulatorDefect",
  ],
  proseSections: [
    {
      id: "clock",
      heading: "",
      blocks: [
        paragraph(
          "`Simulator` runs the same synchronous kernel as the live engines. Each operation returns a `Result` and leaves the original simulator intact. Try `+4s`, then compare a crash with a fork while both timers have one second left.",
        ),
        clockLab,
        {
          _tag: "Code",
          filename: "serviceWindow.ts",
          language: "ts",
          foldLabel: "Tied deadlines, restart, and recovery",
          expand: false,
          code:
            sources.serviceWindow +
            `
export const branches = Effect.gen(function* () {
  const { early } = yield* compare
  const recovered = Result.getOrThrow(early.crash())
  const reverse = early.advanceTo(DateTime.makeUnsafe("2026-01-01T09:00:02Z"))
  return { recovered, reverse }
})

export const staggered = Simulator.make(ServiceWindowChart, {
  startAt,
  timers: {
    Deadline: ({ address }) =>
      address.occurrence === "LeftDeadline" ? "5 seconds" : "8 seconds",
  },
})
`,
          caption: "[Open ServiceWindow in the Playground](/playground?example=virtual-time-01)",
        },
        {
          _tag: "Code",
          filename: "heartbeat.ts",
          language: "ts",
          expand: false,
          foldLabel: "A self-restarting timer",
          code: sources.heartbeat,
        },
      ],
    },
    {
      id: "binding",
      heading: "Binding relative durations and absolute instants",
      blocks: [
        paragraph(
          "Start a simulation with `Simulator.make(chart, { startAt, timers })`. If you omit `startAt`, the virtual clock begins at the Unix epoch (`1970-01-01T00:00:00.000Z`). Passing an explicit UTC instant makes timestamps in traces and assertions easier to read.",
        ),
        paragraph(
          'If your state machine mounts timers, including Resource expiration timers, TypeScript requires a `timers` record. The keys are the base timer definition tags. Both `Deadline.as("LeftDeadline")` and `Deadline.as("RightDeadline")` use the same binding, `{ Deadline: "5 seconds" }`. A family created with `.each(name)` shares its base tag too.',
        ),
        paragraph(
          "For a different delay per occurrence or input, pass a synchronous function. In `serviceWindow.ts`, the `staggered` example checks `address.occurrence`. The function also receives `input`, `subject`, and the step’s `meta`. Live bindings can return Effects. The simulator has no I/O.",
        ),
        paragraph(
          'Return a `Duration.Input` for `Timer.relative`, like `5000` milliseconds or `"5 seconds"`. Zero is allowed. For `Timer.absolute`, return a `DateTime.Utc`. Here the desk opens at 09:00 UTC and the cutoff is 17:00 UTC.',
        ),
        snippet(
          "absolute",
          `import { Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { DateTime } from "effect"

const Cutoff = Timer.absolute("Cutoff")
const rules = Rules.of<typeof Desk>()

class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = rules(this, ({ arm, on }) => [arm(Cutoff), on(Cutoff.Done)])
}

export const desk = Simulator.make(Statechart.make(Desk), {
  startAt: DateTime.makeUnsafe("2026-01-01T09:00:00Z"),
  timers: { Cutoff: DateTime.makeUnsafe("2026-01-01T17:00:00Z") },
})`,
        ),
        paragraph(
          "Motive checks the clock kind when it resolves the deadline. A UTC instant for a relative timer fails with `RelativeTimerRequiresDuration`. A duration for an absolute timer fails with `AbsoluteTimerRequiresUTC`. If you bypass TypeScript and omit a binding, arming that timer fails with `SimulatorDefect`. Setup failures from `Simulator.make` and `Simulator.fromSnapshot` travel through the Effect failure channel.",
        ),
      ],
    },
    {
      id: "bounds",
      headingAlias: "beat-2",
      heading: "Advancing the clock, tie-breaking, and cascades",
      blocks: [
        paragraph(
          "Time only moves when you call `sim.advance(duration)` or `sim.advanceTo(utc)`. The first moves the clock forward by a duration. The second jumps to a specific UTC instant.",
        ),
        paragraph(
          'Start `ServiceWindowChart` at `09:00:00Z` and call `sim.advance("4 seconds")`. Nothing is due yet. The returned simulator moves `now` to `09:00:04Z`, keeps the same `snapshot` and `seq`, and appends one trace entry, `{ op: "advance", outcome: "Noop", from, to }`.',
        ),
        paragraph("Now jump to `09:00:05Z` with `advanceTo`. Both timers are due. Which fires first?"),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "Gather every running timer and Resource retention expiry whose `deadline <= target`.",
            },
            {
              detail:
                "Sort by `(deadline, mount, ordinal)`. The earliest deadline wins. Ties go by compiled mount order, then by member ordinal within a timer family.",
            },
            {
              detail:
                "Take the first timer, set the clock to the later of its deadline and the current instant, and run one step. Record the step, settle any internal Resource wakes or publications, and check again.",
            },
            { detail: "Once nothing else is due, set `sim.now` to the target." },
          ],
        },
        paragraph(
          "`Left` comes before `Right` in `ServiceWindow.states`, so `LeftDeadline` has the lower mount index. It fires first (`#2`), then `RightDeadline` fires (`#3`), both at `09:00:05.000Z`. Within one state, rule order determines mount order.",
        ),
        paragraph(
          "Checking again matters. If the first firing exits a parallel parent, the other timer is no longer running. And a timer armed partway through the advance can fire in the very same call.",
        ),
        paragraph(
          "Switch to Heartbeat. With `on(Beat.Done).restart(Beat)` and a 100 ms delay, `sim.advanceTo(DateTime.makeUnsafe(310))` fires three times, at 100, 200, and 300 ms. The fourth beat is due at 400 ms. The clock stops at 310 ms.",
        ),
        {
          _tag: "Subheading",
          id: "clock-bounds",
          text: "Clock bounds and failure results",
        },
        paragraph(
          "Calling `advanceTo` with an instant earlier than `sim.now`, or `advance` with a negative or infinite duration, returns a failed `Result` with `CannotReverseClock`. Neither method throws synchronously. The simulator you called it on stays intact.",
        ),
        paragraph(
          "Try a zero delay and call `sim.advance(0)`. Every beat arms another one due immediately. On the 257th attempted firing, the entire advance fails with `CascadeLimitExceeded`. You’re still at `#1`. The separate `MicrostepLimitExceeded` bound caps internal microsteps, like `always` edges and `.raise()` chains, inside one macrostep.",
        ),
      ],
    },
    {
      id: "targeted-firing",
      headingAlias: "beat-3",
      heading: "Firing one timer directly after a restart",
      blocks: [
        paragraph(
          "Sometimes you don’t want to move the clock at all. Maybe you want to test what happens if `RightDeadline` fires while `LeftDeadline` is still armed. Or you want to prove that a late delivery from before a restart can’t hurt the new timer.",
        ),
        paragraph(
          "`sim.fireTimer(site, options)` fires one timer at the current virtual instant. The trace entry has equal `from` and `to` values. Try it on ServiceWindow.",
        ),
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "At `09:00:00Z`, save the active `ref` for `RightDeadline` from `sim.snapshot.timers`.",
            },
            {
              detail:
                "Advance four seconds and send `RestartRight`. The rule `on(RestartRight).restart(RightDeadline)` gives the timer a fresh ref and a new deadline at `09:00:09Z`. `RightWaiting` stays active throughout.",
            },
            {
              detail:
                "Fire the old ref with `replaced.fireTimer(RightDeadline, { ref: oldRef })`. You get a successful `Result` with the same snapshot and sequence number. The trace records `Stale · Superseded`.",
            },
            {
              detail:
                "Fire the current ref, or omit `ref` to fire whichever one is active. `Right` enters `RightExpired` at `09:00:04Z`. `LeftDeadline` is still due at `09:00:05Z`. Try the old ref again and you’ll see `Stale · NotArmed`.",
            },
          ],
        },
        paragraph(
          "A stale firing is a valid observation you can assert on. A bad target returns a failed `Result` and appends nothing to the trace. For a timer family, use `sim.fireTimer(site, { key, ref })` to identify a member and its particular arming.",
        ),
      ],
    },
    {
      id: "fork-vs-recovery",
      headingAlias: "beat-1",
      heading: "Exploratory forks vs. durable crash recovery",
      blocks: [
        paragraph(
          "Suppose the server crashes at `09:00:04Z`. Both timers have one second left. Should a new runner get another five seconds?",
        ),
        paragraph(
          "Durable recovery keeps the committed deadline. On Cluster or in a browser worker with durable storage, the checkpoint still says `09:00:05Z`, even if the successor wakes up late. In a test, `early.crash()` preserves the snapshot, clock, and deadlines, advances the owner epoch, and records `crash · Noop`.",
        ),
        paragraph(
          "A fork asks a different question. `Simulator.fromSnapshot` validates the snapshot against the compiled state machine and starts with an empty trace. It resolves running timers and Resource expiration timers again from `startAt`, or the Unix epoch if you leave it out. Relative timers get their full duration. Absolute timers resolve to the UTC instant their binding returns.",
        ),
        paragraph(
          "Fork at `09:00:04Z` and the five-second timers are now due at `09:00:09Z`. Advance all three runs by one second. The original and the recovered run have expired. The fork has four seconds left.",
        ),
        paragraph(
          "Use a fork to [try another command sequence](/docs/run-and-observe/simulation-and-trace) without running real handlers. Use `sim.crash()` to check that a deadline survives owner loss, then [test persistence on the engine](/docs/understand/testing-simulation-and-conformance).",
        ),
      ],
    },
    {
      id: "simulator-diagnostics",
      heading: "Simulator diagnostics",
      blocks: [
        {
          _tag: "Table",
          headers: ["Diagnostic", "What happened"],
          rows: [
            ["`CannotReverseClock`", "The requested time went backwards or wasn’t finite."],
            ["`CascadeLimitExceeded`", "One advance needed more than 256 firings."],
            ["`MicrostepLimitExceeded`", "One macrostep needed more than 256 internal microsteps."],
            ["`UnresolvedReference`", "The timer isn’t mounted in this state machine."],
            [
              "`AmbiguousInjection`",
              "Several running members match. Pass a key. For a definition shared across Component placements, qualify the occurrence.",
            ],
            [
              "`SingleCannotHaveKey`",
              "You supplied a key for a singular timer. TypeScript rejects this too.",
            ],
            ["`RelativeTimerRequiresDuration`", "A relative binding returned a UTC instant."],
            ["`AbsoluteTimerRequiresUTC`", "An absolute binding returned a duration."],
            ["`InvalidTimerDeadline`", "The relative delay was negative or non-finite."],
            [
              "`SimulatorDefect`",
              "A timer binding was missing or the simulator caught an unexpected error.",
            ],
          ],
        },
      ],
    },
  ],
})

export const virtualTime: PublishedLesson = {
  lesson,
  examples: (
    [
      ["virtual-time-01", "Virtual deadlines across a fork", "fork-vs-recovery"],
      ["virtual-time-02", "Deterministic firing order at tied deadlines", "bounds"],
      ["virtual-time-03", "Fire a specific timer ref and fence superseded refs", "targeted-firing"],
    ] as const
  ).map(([id, title, lessonAnchor]) => {
    const example = {
      id,
      title: lesson.title + " · " + title,
      lessonId: lesson.id,
      lessonAnchor,
      filename: id + ".ts",
      mode: "browser",
      chart: ServiceWindowChart,
      sourceCode: sources.serviceWindow,
      summary: lesson.deck,
    } as const
    return { ...example, summary: playgroundSummary(example) }
  }),
}
