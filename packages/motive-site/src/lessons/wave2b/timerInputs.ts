import { Option, Schema } from "effect"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as fixed from "./charts/timerInputs01.js"
import * as policy from "./charts/timerInputs02.js"
import { advance, advances, clock, deadline, ms } from "./clock.js"
import { sources } from "./sources.js"
import { send, start, type Run } from "./trials.js"

function timing(run: Run, waiting?: number) {
  const input = run.snapshot.timers[0]?.input
  return [
    readout("Waiting.milliseconds", ms(waiting)),
    readout(
      "Captured timer input",
      ms(Schema.is(policy.IdleDeadline.spec.input)(input) ? input.milliseconds : undefined),
    ),
    deadline(run),
    ...clock(run),
  ]
}

const constant = experiment(
  () => start(fixed.SessionChart, { IdleDeadline: 1600 }),
  (run) =>
    evidence(
      run,
      [
        action("BeginWaiting", "Begin waiting", "send", run.snapshot.configuration.includes("Idle")),
        ...advances(run, 1600),
      ],
      timing(run),
    ),
  (run, id) => (id === "BeginWaiting" ? send(run, fixed.BeginWaiting.make({})) : advance(run, id)),
)

const input = policy.IdleDeadline.spec.input
const begin = () =>
  start(policy.SessionChart, {
    IdleDeadline: ({ input: captured }) => Schema.decodeUnknownSync(input)(captured).milliseconds,
  })
const variable = experiment(
  begin,
  (run) => {
    const waiting = Option.getOrUndefined(run.snapshot.at(policy.Waiting))
    return evidence(
      run,
      [
        action("short", "Start 1200 ms", "preset"),
        action("long", "Start 2400 ms", "preset"),
        action("ChangeDelay", "Change delay to 2400 ms", "send", waiting?.milliseconds === 1200),
        action("RestartDeadline", "Restart timer", "send", !!waiting),
        ...advances(run, 1200, 2400),
      ],
      timing(run, waiting?.milliseconds),
    )
  },
  (run, id) => {
    if (id === "short" || id === "long")
      return send(begin(), policy.BeginWaiting.make({ milliseconds: id === "short" ? 1200 : 2400 }))
    if (id === "ChangeDelay") return send(run, policy.ChangeDelay.make({ milliseconds: 2400 }))
    if (id === "RestartDeadline") return send(run, policy.RestartDeadline.make({}))
    return advance(run, id)
  },
)

export const timerInputs = defineLesson({
  id: "time/timer-inputs",
  title: "Timer inputs",
  examplePrefix: "timer-inputs",
  deck: "Timer inputs are captured once when armed; updating state changes the deadline only after a restart.",
  summary:
    "Pass a dynamic delay into arm(), update Waiting.milliseconds while armed, and see why .restart() is needed to re-capture it.",
  keywords: ["IdleDeadline", "milliseconds", "ChangeDelay", "Waiting", "capture", "duration"],
  symbols: ["Timer.relative", "arm", ".update", ".restart"],
  diagnostics: ["MountNeedsInput"],
  beats: [
    {
      chart: fixed.SessionChart,
      createRuntime: constant,
      source: sources.timerInputs01,
      focus: ["arm(IdleDeadline)"],
      title: "Fixed duration from the binding",
      body: "Click `Begin waiting`. Without an input schema on `IdleDeadline`, the timer binding always returns 1600 ms and the chart cannot vary the duration per state.",
    },
    {
      chart: policy.SessionChart,
      createRuntime: variable,
      source: sources.timerInputs02,
      focus: ["arm(IdleDeadline", "on(ChangeDelay)", ".restart(IdleDeadline)"],
      title: "Updating state does not rearm an existing timer",
      body: "Click `Start 1200 ms`, click `Change delay to 2400 ms`, and advance `1200 ms`: the original 1200 ms deadline still fires. Repeat and click `Restart timer` before advancing to see the new 2400 ms input take effect.",
      note: "Both `Start` buttons create fresh sessions. `.restart()` re-runs the `arm` input producer and measures the new duration from the current clock.",
    },
  ],
  proseSections: [
    {
      id: "capture",
      heading: "When timer input is evaluated",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The `arm` input producer has no triggering event; it reads active state and step metadata (`meta`). Store the delay on `Waiting` so `arm` can read it on entry and again on `.restart()`. Omitting a required input produces `MountNeedsInput`.",
        },
        {
          _tag: "Paragraph",
          text: "Patching `Waiting.milliseconds` does not touch the already-armed timer. The timer binding runs only when the timer is armed or restarted, and in a live Layer it can read Effect services without coupling the chart to runtime dependencies.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Change the 1200 ms delay to 2400 ms without restarting the timer.",
      expected: "`Waiting.milliseconds` is `2400 ms` while `Captured timer input` stays `1200 ms`.",
      check: (s) =>
        valueOf(s, "Waiting.milliseconds") === "2400 ms" &&
        valueOf(s, "Captured timer input") === "1200 ms",
    },
  ],
})
