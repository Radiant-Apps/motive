import { defineLesson } from "../authoring.js"
import { valueOf } from "../runtime.js"
import * as stay from "./charts/timerDone01.js"
import * as expire from "./charts/timerDone02.js"
import { singleTimer } from "./clock.js"
import { sources } from "./sources.js"

export const timerDone = defineLesson({
  id: "time/timer-done",
  title: "Timer.Done",
  examplePrefix: "timer-done",
  deck: "Handle timer firings on Timer.Done, either targetlessly in place or by transitioning to another state.",
  summary:
    "Compare a targetless Done handler with a transition to Expired, and verify that duplicate firings return Stale · NotArmed.",
  keywords: ["IdleDeadline", "Waiting", "Expired", "Stale", "NotArmed", "coverage"],
  symbols: ["IdleDeadline.Done", "WorkOutcome", "run.fireTimer"],
  diagnostics: ["WorkOutcomeNeedsHandler"],
  beats: [
    {
      ...singleTimer(stay, stay.IdleDeadline, 1300, [1300], true),
      source: sources.timerDone01,
      focus: ["on(IdleDeadline.Done)"],
      title: "Targetless Done handler",
      body: "Click `Begin waiting` and `Advance 1300 ms`. `Sequence` increments while `Waiting` stays active and the timer disarms. Click `Redeliver retired ref`: the duplicate returns `Stale · NotArmed` without advancing the sequence.",
    },
    {
      ...singleTimer(expire, expire.IdleDeadline, 1300, [1300], true),
      source: sources.timerDone02,
      focus: ["on(IdleDeadline.Done, Expired)"],
      title: "Transition to Expired on Done",
      body: "Click `Begin waiting` and `Advance 1300 ms` again. This time `IdleDeadline.Done` transitions to `Expired`. Clicking `Redeliver retired ref` is still stale because each armed timer fires at most once.",
    },
  ],
  proseSections: [
    {
      id: "coverage",
      heading: "Timer.Done payload and coverage",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'A timer emits `WorkOutcome<Name, "Done", void>` with an `undefined` payload. The event tag identifies which timer fired, and any domain data comes from active states.',
        },
        {
          _tag: "Paragraph",
          text: "Every firing path must be handled. When a `Done` rule has a guard, add an unguarded fallback such as `on(IdleDeadline.Done)` or chart validation reports `WorkOutcomeNeedsHandler`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Advance to `Expired` and click `Redeliver retired ref`.",
      expected: "`Last outcome` reports `Stale · NotArmed` without advancing `Sequence`.",
      check: (s) =>
        s.activePaths.includes("Expired") &&
        valueOf(s, "Last outcome") === "Stale · NotArmed" &&
        s.seq === s.trace.at(-2)?.seq,
    },
  ],
})
