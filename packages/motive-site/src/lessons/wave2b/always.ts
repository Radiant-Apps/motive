import type { Statechart } from "@radiantops/motive"
import { defineLesson } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as manual from "./charts/always01.js"
import * as automatic from "./charts/always02.js"
import * as chain from "./charts/always03.js"
import { cycle } from "./comparisons.js"
import { sources } from "./sources.js"
import { commits, paths, send, start } from "./trials.js"

function checkout(chart: Statechart.AnyStatechart, source: string, ...focus: string[]) {
  const createRuntime = experiment(
    () => ({ run: start(chart), failure: "" }),
    ({ run, failure }) => {
      const head = run.snapshot.configuration.at(-1)!
      return evidence(
        run,
        [
          action("Begin", "Begin", "send", head === "Idle"),
          ...(chart === manual.CheckoutChart
            ? [action("Continue", "Continue", "send", head === "Preparing")]
            : []),
          ...(chart === chain.CheckoutChart ? [action("cycle", "Try a cycle", "preset")] : []),
        ],
        [
          readout("Entered", paths(run, "entries")),
          readout("Committed head", head, "active"),
          ...(failure ? [readout("Cycle failure", failure, "error")] : []),
          ...commits(run),
        ],
      )
    },
    ({ run }, id) =>
      id === "cycle"
        ? { run, failure: cycle() }
        : {
            run: send(run, id === "Begin" ? chain.Begin.make({}) : manual.Continue.make({})),
            failure: "",
          },
  )
  return { chart, source, focus, createRuntime }
}

export const always = defineLesson({
  id: "events-and-transitions/always",
  title: "always",
  examplePrefix: "always",
  deck: "Advance through transient states automatically with always(Target) inside a single committed step.",
  summary:
    "Replace a manual Continue command with eventless always() transitions and see every transient hop fold into one commit.",
  keywords: ["Checkout", "eventless", "stabilization", "cycle", "microstep", "macrostep"],
  symbols: ["always", "Simulator.make"],
  diagnostics: ["MicrostepLimitExceeded"],
  beats: [
    {
      ...checkout(manual.CheckoutChart, sources.always01, "on(Continue, Ready)"),
      title: "Manual two-step transition",
      body: "Send `Begin`. The chart pauses in `Preparing` at sequence 2 until you click `Continue` to reach `Ready` at sequence 3.",
    },
    {
      ...checkout(automatic.CheckoutChart, sources.always02, "always(Ready)"),
      title: "Advance automatically with always(Ready)",
      body: "`always(Ready)` fires as soon as `Preparing` enters, with no second command. `Preparing` still enters and exits, and clients see `Ready` on the very first committed snapshot after `Idle`.",
    },
    {
      ...checkout(chain.CheckoutChart, sources.always03, "always(Validating)", "always(Ready)"),
      title: "Chain multiple automatic hops in one step",
      body: "One `Begin` runs `Preparing` → `Validating` → `Ready` as three microsteps inside a single macrostep, committing just one new snapshot.",
      note: "Click `Try a cycle` to test a loop where `Validating` points back to `Preparing`. The simulator stops with `MicrostepLimitExceeded` and leaves your chart untouched.",
    },
  ],
  proseSections: [
    {
      id: "settling",
      heading: "Transient states and the 256-microstep guard",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive checks for enabled `always` edges after every microstep. A transient state can hold fields, guards, and entry/exit actions, and it settles only once no automatic transition or internal event remains.",
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Preventing infinite always() cycles",
          text: "A macrostep is capped at 256 microsteps; exceeding that fails with `MicrostepLimitExceeded`. Handling a `MemberAdded` or `MemberRemoved` event does not count, unless it adds or removes members itself. Whenever progress depends on external input, a timer, or an Activity, wait for an explicit event instead of looping with `always`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Reach Ready through both automatic edges.",
      expected: "Three entries appear in order and one new snapshot commits.",
      check: (s) =>
        valueOf(s, "Entered") === "Preparing → Validating → Ready" &&
        s.activePaths.includes("Ready") &&
        s.seq === 2,
    },
  ],
})
