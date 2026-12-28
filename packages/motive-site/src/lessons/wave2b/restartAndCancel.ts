import { defineLesson } from "../authoring.js"
import { observed, valueOf } from "../runtime.js"
import * as restart from "./charts/restartAndCancel01.js"
import * as cancel from "./charts/restartAndCancel02.js"
import { singleTimer } from "./clock.js"
import { sources } from "./sources.js"

export const restartAndCancel = defineLesson({
  id: "time/restart-and-cancel",
  title: ".restart and .cancel",
  examplePrefix: "restart-and-cancel",
  deck: "Reset or cancel a running timer in place with .restart() and .cancel() without exiting its state.",
  summary:
    "Compare Superseded and NotArmed stale outcomes when restarting or canceling a deadline inside Waiting.",
  keywords: ["RestartDeadline", "CancelDeadline", "Superseded", "NotArmed", "ref", "Stale"],
  symbols: [".restart", ".cancel", "Deadline.each", "run.fireTimer"],
  diagnostics: ["ActionRequiresAncestorMount"],
  beats: [
    {
      ...singleTimer(restart, restart.Deadline, 1600, [600, 1600]),
      source: sources.restartAndCancel01,
      focus: [".restart(Deadline)"],
      title: "Restart a deadline from the current clock",
      body: "Click `Begin waiting`, `Advance 600 ms`, and `Restart timer`. The deadline shifts from `1600 ms` to `2200 ms` with a new ref. Click `Fire retired ref` to see `Stale · Superseded`, then `Advance 1600 ms` to fire the replacement.",
    },
    {
      ...singleTimer(cancel, cancel.Deadline, 1600, [600, 1600]),
      source: sources.restartAndCancel02,
      focus: [".cancel(Deadline)"],
      title: "Cancel a deadline and optionally rearm later",
      body: "Click `Begin waiting` and `Cancel timer`. Advance `1600 ms` and click `Fire retired ref` to see `Stale · NotArmed`. You can still click `Restart timer` afterward to arm a fresh deadline while staying in `Waiting`.",
    },
  ],
  proseSections: [
    {
      id: "owner",
      heading: "Scoping rules for .restart() and .cancel()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`.restart()` and `.cancel()` must run on the state that armed the timer or one of its descendants; calling them elsewhere triggers `ActionRequiresAncestorMount`. Canceling disarms the current instance without removing the declaration, so `.restart()` can arm it again later.",
        },
        {
          _tag: "Paragraph",
          text: "Pass an alias such as `.restart(Reminder)` or `.cancel(Expiration)` to target a named timer, or pass a selector (returning a key or member ref) to `.restart(Family, selector)` / `.cancel(Family, selector)` for a keyed `.each` family.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Cancel the timer, trigger `Fire retired ref`, and rearm it with `Restart timer`.",
      expected: "`Mounted timers` is `1` with a new ref after a `Stale · NotArmed` trace entry.",
      check: (s) =>
        observed(s, "CancelDeadline", "Handled") &&
        s.trace.some((entry) => entry.outcome === "Stale" && entry.summary === "NotArmed") &&
        valueOf(s, "Mounted timers") === "1" &&
        valueOf(s, "Current ref") !== valueOf(s, "Retired ref"),
    },
  ],
})
