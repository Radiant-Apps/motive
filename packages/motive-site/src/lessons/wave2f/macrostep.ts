import { Simulator } from "@radiantops/motive"
import { readout, valueOf } from "../runtime.js"
import { commands, simulation } from "./lab.js"
import * as normal from "./charts/drain.js"
import * as loop from "./charts/loop.js"
import { defineLesson, demonstration } from "../authoring.js"
import { sources } from "./sources.js"

export const MacrostepLiveChart = simulation(
  Simulator.make(normal.PipelineChart),
  commands("Drain"),
  (run) => run.send(normal.Drain.make({})),
  ({ snapshot, trace }) => {
    const decision = trace.at(-1)?.step
    return [
      readout("Published head", snapshot.configuration.at(-1) + " #" + snapshot.seq),
      readout("Microsteps", decision?.microsteps ?? 0),
      ...(decision?.trace ?? []).map((row) =>
        readout(
          "Round " + row.index,
          (row.trigger || "always") +
            " → " +
            row.entries.map((i) => snapshot.program.nodes[i]!.tag).join(", "),
        ),
      ),
    ]
  },
)
const failing = simulation(
  Simulator.make(loop.PipelineChart),
  commands("Drain"),
  (run) => run.send(loop.Drain.make({})),
  ({ snapshot }) => [readout("Published head", snapshot.configuration.at(-1) + " #" + snapshot.seq)],
)

export const macrostep = defineLesson({
  id: "understand/macrostep",
  title: "Macrosteps and Microsteps",
  examplePrefix: "macrostep",
  deck: "Each external event runs all triggered microsteps (eventless edges and raised events) before publishing a single stable Snapshot.",
  summary:
    "Trace three microsteps inside one Drain macrostep, then trigger the 256-microstep loop guard with an eventless cycle.",
  keywords: ["drain", "internal queue", "stabilization"],
  symbols: ["always", ".raise", "Simulator"],
  diagnostics: ["MicrostepLimitExceeded"],
  beats: [
    {
      source: sources.drain,
      focus: ["always(SecondHop)"],
      title: "Three microsteps in one published snapshot",
      body: "Click `Drain`. Entering `FirstHop` raises `Finish`, then `always(SecondHop)` fires before `Finish` is dequeued, and `SecondHop` handles `Finish` to reach `Settled` in one commit (`#2`). Subscribers never observe `FirstHop` or `SecondHop`.",
      ...demonstration(normal.PipelineChart, MacrostepLiveChart),
    },
    {
      source: sources.loop,
      focus: ["always(FirstHop)"],
      title: "Eventless cycle hits the 256-microstep limit",
      body: "Pointing `SecondHop` back to `FirstHop` creates an `always` loop. Click `Drain`: Motive aborts the fold with `MicrostepLimitExceeded` and leaves the committed snapshot at `Ready #1`.",
      ...demonstration(loop.PipelineChart, failing),
    },
  ],
  proseSections: [
    {
      id: "drain-order",
      heading: "How microsteps drain inside a macrostep",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each microstep picks compatible winning transitions and runs exits, transition actions, and entries. Before dequeuing the next internal `.raise()` event, the kernel runs any enabled `always` transitions and reconciles dynamic families.",
        },
        {
          _tag: "Paragraph",
          text: "Only after the microstep queue empties does the macrostep commit one new `Snapshot` and its action plan. Intermediate states appear in the diagnostic trace, never in subscriber streams.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Drain` once.",
      expected: "`Microsteps` is `3` and `Published head` jumps directly to `Settled #2`.",
      check: (s) => valueOf(s, "Microsteps") === "3" && valueOf(s, "Published head") === "Settled #2",
    },
    {
      beatId: "beat-2",
      prompt: "Click `Drain` on the cyclic chart.",
      expected: "`Rejected fold` is `MicrostepLimitExceeded` and `Published head` stays `Ready #1`.",
      check: (s) =>
        valueOf(s, "Rejected fold") === "MicrostepLimitExceeded" &&
        valueOf(s, "Published head") === "Ready #1",
    },
  ],
})
