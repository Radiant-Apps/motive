import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as manual from "./charts/timersAndArm01.js"
import * as spent from "./charts/timersAndArm02.js"
import * as owned from "./charts/timersAndArm03.js"
import { clock, singleTimer } from "./clock.js"
import { sources } from "./sources.js"
import { send, start } from "./trials.js"

const manualSession = experiment(
  () => start(manual.SessionChart),
  (run) =>
    evidence(
      run,
      [
        action("BeginWaiting", "Begin waiting", "send", run.snapshot.configuration.includes("Idle")),
        action("Expire", "Send Expire", "send", run.snapshot.configuration.includes("Waiting")),
      ],
      [...clock(run), readout("Deadline owner", "Host")],
    ),
  (run, id) => send(run, id === "Expire" ? manual.Expire.make({}) : manual.BeginWaiting.make({})),
)

export const timersAndArm = defineLesson({
  id: "time/timers-and-arm",
  title: "Timers and arm",
  examplePrefix: "timers-and-arm",
  deck: "Attach durable timers to a state with arm() so leaving the state cancels the deadline automatically.",
  summary:
    "Replace a manual host-sent Expire event with arm(IdleDeadline) on Waiting and verify that completing early cancels the timer.",
  keywords: ["Session", "IdleDeadline", "Complete", "duration", "deadline", "lifetime"],
  symbols: ["arm", "Timer.relative", "Timer.absolute", "run.advance"],
  diagnostics: ["WorkOutcomeNeedsHandler"],
  beats: [
    {
      chart: manual.SessionChart,
      createRuntime: manualSession,
      source: sources.timersAndArm01,
      focus: ["on(Expire, Expired)"],
      title: "Manual host-driven timeouts",
      body: "Click `Begin waiting`, then `Send Expire`. Because `Expire` is a plain event, the chart accepts it immediately at `0 ms` and leaves the host responsible for scheduling and canceling timeouts.",
    },
    {
      ...singleTimer(spent, spent.IdleDeadline, 1600, [800, 1600]),
      source: sources.timersAndArm02,
      focus: ["arm(IdleDeadline)"],
      title: "Arm a timer on state entry",
      body: "Click `Begin waiting` and click `Advance 800 ms` twice. Entering `Waiting` arms `IdleDeadline`. At `1600 ms`, the targetless `Done` handler fires; advancing further does nothing because a fired timer does not rearm itself.",
    },
    {
      ...singleTimer(owned, owned.IdleDeadline, 1600, [800, 1000, 1600]),
      source: sources.timersAndArm03,
      focus: ["on(IdleDeadline.Done, Expired)", "on(Complete, Completed)"],
      title: "Automatic cancellation on state exit",
      body: "Click `Begin waiting`, `Advance 800 ms`, and `Complete`. Advance another `1000 ms`, then click `Fire retired ref`: leaving `Waiting` canceled the timer, so the old ref returns `Stale · NotArmed`. Click `Reset`, then `Begin waiting` and `Advance 1600 ms` to see `Expired`.",
    },
  ],
  proseSections: [
    {
      id: "clock",
      heading: "Where the 1600 ms duration is configured",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Timer.relative` reads a duration from its binding when armed, while `Timer.absolute` reads a UTC instant. The state that calls `arm()` scopes the timer's lifetime, every singular timer requires `Done` coverage (`WorkOutcomeNeedsHandler`), and staying in the same state never silently rearms a timer that already fired.",
        },
        {
          _tag: "Paragraph",
          text: "This Simulator uses a virtual clock with a 1600 ms binding. In production, provide the duration through `SessionChart.toLayer({ timers: { IdleDeadline: () => Duration.millis(1600) } })`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Complete the session before 1600 ms and try `Fire retired ref`.",
      expected: "`Completed` stays active and `Last outcome` reports `Stale · NotArmed`.",
      check: (s) =>
        s.activePaths.includes("Completed") && valueOf(s, "Last outcome") === "Stale · NotArmed",
    },
  ],
})
