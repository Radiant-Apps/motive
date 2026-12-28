import { Simulator, type Snapshot } from "@radiantops/motive"
import { Effect, Exit, Layer, Result, Scope } from "effect"
import type { LessonBeatTraceEntry } from "../../contracts.js"
import { defineLesson, demonstration } from "../authoring.js"
import { action, evidence, experiment, readout, valueOf } from "../runtime.js"
import * as one from "./charts/shed01.js"
import * as two from "./charts/shed02.js"
import * as three from "./charts/shed03.js"
import * as four from "./charts/shed04.js"
import * as five from "./charts/shed05.js"
import * as six from "./charts/shed06.js"
import { sources } from "./sources.js"

function inspect(chart: typeof one.ShedChart | typeof two.ShedChart) {
  return experiment(
    () => ({ run: Effect.runSync(Simulator.make(chart)), inspected: false }),
    ({ run, inspected }) =>
      evidence(
        run,
        [action("inspect", "Inspect the root", "preset")],
        [
          readout("Root", run.snapshot.chartName),
          readout("Status", run.snapshot._tag),
          ...(inspected
            ? [
                readout("snapshot.at(Bikeshed)", run.snapshot.at(chart.root)._tag),
                readout("Accepted events", run.snapshot.program.manifest.accepts.length),
              ]
            : []),
        ],
      ),
    (state) => ({ ...state, inspected: true }),
  )
}
function row(frame: Snapshot.Frame, outcome: string): LessonBeatTraceEntry {
  return {
    seq: frame.seq,
    trigger: "east.start()",
    outcome: "Step",
    summary: outcome,
    activePaths: frame.configuration,
  }
}
function start() {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(three.live, scope))
  const clients = Effect.runSync(Effect.provide(three.start, context))
  const frame = Effect.runSync(clients.east.snapshot)
  return { scope, ...clients, frame, ack: clients.first, trace: [row(frame, clients.first.outcome)] }
}
export const IntroductionStoryLive = experiment(
  start,
  ({ frame, ack, west, trace }) => ({
    seq: frame.seq,
    activePaths: frame.configuration,
    trace,
    actions: [action("again", "Start east again")],
    readouts: [
      readout("StartAck", ack.outcome),
      readout("east", frame._tag + " #" + frame.seq),
      readout("west", Effect.runSync(west.snapshot).seq),
    ],
  }),
  (state) => {
    const ack = Effect.runSync(state.east.start())
    const frame = Effect.runSync(state.east.snapshot)
    return { ...state, frame, ack, trace: [...state.trace, row(frame, ack.outcome)] }
  },
  ({ scope }) => Effect.runSync(Scope.close(scope, Exit.void)),
)

const inspectPair = experiment(
  () => ({ ...Effect.runSync(four.pair), westSelected: false }),
  ({ east, west, saved, westSelected }) =>
    evidence(
      westSelected ? west : east,
      [action("swap", "Switch instance", "preset")],
      [
        readout("Reading", westSelected ? west.snapshot.instanceId : east.snapshot.instanceId),
        readout("Color", four.color(westSelected ? west.snapshot : east.snapshot)),
        readout("Saved east", four.color(saved) + " #" + saved.seq),
      ],
    ),
  (state) => ({ ...state, westSelected: !state.westSelected }),
)
function paint<E>(m: {
  pair: Effect.Effect<{ east: Simulator.Simulator; west: Simulator.Simulator; saved: Snapshot.Frame }, E>
  color: typeof five.color
  Paint: typeof five.Paint
}) {
  return experiment(
    () => Effect.runSync(m.pair),
    ({ east, west, saved }) =>
      evidence(
        east,
        [action("Paint", "Paint east cobalt")],
        [
          readout("Saved east", m.color(saved) + " #" + saved.seq),
          readout("East now", m.color(east.snapshot) + " #" + east.snapshot.seq),
          readout("West", m.color(west.snapshot) + " #" + west.snapshot.seq),
          readout("Status", east.snapshot._tag),
        ],
      ),
    (state) => ({ ...state, east: Result.getOrThrow(state.east.send(m.Paint.make({ color: "cobalt" }))) }),
  )
}
export const introduction = defineLesson({
  id: "understand/introduction",
  title: "Introduction",
  examplePrefix: "introduction",
  deck: "Build a Bikeshed chart in six steps to see how definitions, running instances, typed state data, and immutable snapshots fit together.",
  summary:
    "Grow Bikeshed from one Atomic state to a targetless .update() while keeping an earlier snapshot for side-by-side comparison.",
  keywords: ["Bikeshed", "Paint", "instance", "snapshot"],
  symbols: [
    "State.Atomic",
    "Statechart.make",
    "StatechartEngine.layerMemory",
    "StartAck",
    "Rules.of",
    "snapshot.at",
  ],
  diagnostics: [],
  beats: [
    {
      title: "Declare a single atomic state",
      body: "Start with one `State.Atomic` class named `Bikeshed`. Click `Inspect the root` to confirm it is active as both the root and sole leaf.",
      ...demonstration(one.ShedChart, inspect(one.ShedChart)),
      source: sources.shed01,
      focus: ["class Bikeshed"],
    },
    {
      title: "Assemble the chart with Statechart.make",
      body: "`Statechart.make(Bikeshed)` compiles the chart definition. Inspecting the manifest shows `0` accepted events until you declare an `accepts` list.",
      ...demonstration(two.ShedChart, inspect(two.ShedChart)),
      source: sources.shed02,
      focus: ["Statechart.make"],
    },
    {
      title: "Start independent instances on one engine",
      body: "Both `east` and `west` run on the same memory engine under separate instance IDs. Click `Start east again`: the first start returns `Started`, and calling `start()` again returns `AlreadyStarted` without resetting `#1`.",
      ...demonstration(three.ShedChart, IntroductionStoryLive),
      source: sources.shed03,
      focus: ["east.start()", "west.start()"],
    },
    {
      title: "Attach typed state data",
      body: "Click `Switch instance` to compare `east` and `west`. Each instance holds its own `color` field read via `snapshot.at(Bikeshed)`, while `Saved east` keeps the original snapshot.",
      note: "Snapshots are immutable values: saving `east` at `#1` preserves its original color after later updates.",
      ...demonstration(four.ShedChart, inspectPair),
      source: sources.shed04,
      focus: ["snapshot.at(Bikeshed)"],
    },
    {
      title: "Accept a typed Paint event",
      body: "Click `Paint east cobalt`. `on(Paint)` handles the event and increments `east` to `#2`, but without `.update()` the `color` field stays `pine`.",
      ...demonstration(five.ShedChart, paint(five)),
      source: sources.shed05,
      focus: ["on(Paint)", "accepts: [Paint]"],
    },
    {
      title: "Patch state data with .update()",
      body: "Click `Paint east cobalt`. `.update(Bikeshed, ...)` writes `cobalt` at `#2` while leaving `Saved east` (`#1`) and `West` (`#1`) unchanged at `pine`.",
      ...demonstration(six.ShedChart, paint(six)),
      source: sources.shed06,
      focus: [".update(Bikeshed"],
    },
  ],
  proseSections: [
    {
      id: "read-the-position",
      heading: "Sequence numbers and snapshot statuses",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Sequence numbers are scoped to a single `(chartName, instanceId)` pair, so `east` and `west` advance independently. Holding an earlier `Snapshot` value always reads the state at that commit.",
        },
        {
          _tag: "Paragraph",
          text: "Every snapshot has one of six statuses: `Running`, `Done` (terminal success), `Error` (terminal modeled failure), `Escalated` (propagated cause), `Interrupted`, or `Cancelled`. See Completion and Terminal Lifecycle for examples of each.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-6",
      prompt: "Click `Paint east cobalt` once.",
      expected: "`East now` is `cobalt #2`, while `Saved east` and `West` remain `pine #1`.",
      check: (s) =>
        valueOf(s, "Saved east") === "pine #1" &&
        valueOf(s, "West") === "pine #1" &&
        valueOf(s, "East now") === "cobalt #2",
    },
  ],
})
