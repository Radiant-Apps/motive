import type { Statechart } from "@radiantops/motive"
import { defineLesson } from "./authoring.js"
import { SignalChart as single } from "./charts/signal01.js"
import { SignalChart as pair } from "./charts/signal02.js"
import { SignalChart as clear } from "./charts/signal03.js"
import { SignalChart } from "./charts/signal04.js"
import { observed, switches, valueOf } from "./runtime.js"
import { sources } from "./sources/atomic.js"

function signal(chart: Statechart.AnyStatechart, source: string, ...focus: string[]) {
  return { chart, source, focus, createRuntime: switches(chart) }
}

export const atomic = defineLesson({
  id: "state-modeling/atomic-states",
  title: "Atomic States",
  examplePrefix: "signal",
  deck: "An atomic state has no child states, yet it can hold fields, run work, and handle events.",
  summary: "Build a two-state traffic signal from a single atomic root to a repeatable Stop/Proceed loop.",
  keywords: ["Signal", "Stop", "Proceed", "leaf", "terminal"],
  symbols: ["State.Atomic", "State.Compound", "State.Done", "State.Error", "States.make"],
  diagnostics: ["ListenerMustHaveSource"],
  beats: [
    {
      ...signal(single, sources.signal01, "State.Atomic"),
      title: "Start with an atomic root",
      body: "A single `State.Atomic` class is valid as a chart root when there are no sub-states to distinguish yet.",
    },
    {
      ...signal(pair, sources.signal02, "[Stop, Proceed]", "class Stop"),
      title: "Make Stop the initial leaf",
      body: "Add `Stop` and `Proceed` as mutually exclusive atomic children under `Signal`. A compound state enters its first child by default, so `Signal` and `Stop` are active together.",
    },
    {
      ...signal(clear, sources.signal03, "on(ClearSignal", "accepts: ClearSignal"),
      title: "Handle ClearSignal on Stop",
      body: "Attach `on(ClearSignal, Proceed)` directly to `Stop` and list `ClearSignal` in `accepts` so callers can send it.",
      note: "Send `ClearSignal` twice to see the second send refused while `Proceed` has no handler.",
    },
    {
      ...signal(SignalChart, sources.signal04, "on(StopSignal", "[ClearSignal, StopSignal]"),
      title: "Return to Stop from Proceed",
      body: "Add `on(StopSignal, Stop)` on `Proceed`. Atomic states can be entered and exited repeatedly; use `State.Done` or `State.Error` when a state should end the chart.",
    },
  ],
  proseSections: [
    {
      id: "leaf-or-outcome",
      heading: "Atomic states vs. terminal states",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use `State.Atomic` while the chart should keep accepting events. Use `State.Done` or `State.Error` when the chart finishes with a final result or typed error.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-4",
      prompt: "Clear the signal, then stop it again.",
      expected: "Both commands are handled. `Stop` is present on a running instance.",
      check: (s) =>
        observed(s, "ClearSignal", "Handled") &&
        observed(s, "StopSignal", "Handled") &&
        valueOf(s, "snapshot.at(Stop)") === "Some" &&
        valueOf(s, "Status") === "Running",
    },
  ],
})
