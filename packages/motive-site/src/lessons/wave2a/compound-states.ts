import { Simulator, type Statechart } from "@radiantops/motive"
import { Effect, Option, Result, Schema } from "effect"
import { defineLesson, demonstration } from "../authoring.js"
import {
  action,
  evidence,
  type Execution,
  experiment,
  observed,
  readout,
  restoredFrame,
  switches,
  valueOf,
} from "../runtime.js"
import { CallChart as flat } from "./charts/callFlat.js"
import { CallChart as nested } from "./charts/callNested.js"
import * as inside from "./charts/callInside.js"
import * as outside from "./charts/callOutside.js"
import { sources } from "./sources.js"

const presets = [
  action("outside", "Reconnecting beside Connected", "preset"),
  action("inside", "Reconnecting inside Connected", "preset"),
]
const event = Schema.decodeUnknownSync(outside.CallEvent)

function bitrate(state: Option.Option<{ readonly bitrate: number }>) {
  return Option.match(state, { onSome: ({ bitrate }) => bitrate + " kbps", onNone: () => "None" })
}

// Give both topologies the same inputs. Switching the diagram never
// replays an event or changes the point in the experiment.
const compare = experiment(
  () => ({
    outside: Effect.runSync(Simulator.make(outside.CallChart)),
    inside: Effect.runSync(Simulator.make(inside.CallChart)),
    showInside: false,
  }),
  (state) => {
    const project = (run: Execution, chart: Statechart.AnyStatechart) => {
      const snapshot = evidence(
        run,
        [...presets, ...Object.keys(outside.CallEvent.cases).map((id) => action(id))],
        [
          readout("Reconnecting", state.showInside ? "Inside Connected" : "Beside Connected", "active"),
          readout("Beside · Connected.bitrate", bitrate(state.outside.snapshot.at(outside.Connected))),
          readout("Inside · Connected.bitrate", bitrate(state.inside.snapshot.at(inside.Connected))),
          readout("Beside · leaf", state.outside.snapshot.configuration.at(-1)!),
          readout("Inside · leaf", state.inside.snapshot.configuration.at(-1)!),
        ],
      )
      for (const row of snapshot.trace) restoredFrame(chart, row)
      return snapshot
    }
    return state.showInside
      ? project(state.inside, inside.CallChart)
      : project(state.outside, outside.CallChart)
  },
  (state, id) => {
    if (id === "inside" || id === "outside") return { ...state, showInside: id === "inside" }
    const command = event({ _tag: id })
    return {
      ...state,
      outside: Result.getOrThrow(state.outside.send(command)),
      inside: Result.getOrThrow(state.inside.send(command)),
    }
  },
)

export const compoundStates = defineLesson({
  id: "state-modeling/compound-states",
  title: "Compound States",
  examplePrefix: "compound-states",
  deck: "Nest related states under a compound parent so they share data and transitions without repeating rules.",
  summary:
    "Decide where Reconnecting belongs by testing what happens to the bitrate and the HangUp rule when a voice call loses its connection.",
  keywords: ["Call", "initial child", "deep target", "Reconnecting", "inheritance", "HangUp"],
  symbols: ["State.Compound", "States.make", "Rules.of"],
  diagnostics: ["InitialMustBeDeepDescendant"],
  beats: [
    {
      ...demonstration(flat, switches(flat, "call", "Connect")),
      source: sources.callFlat,
      focus: ["[Idle, Live, Muted]", "on(HangUp, Idle)"],
      title: "Spot the duplicated rule",
      body: "Send `Connect`, `Mute`, then `HangUp`. Both `Live` and `Muted` need a copy of `on(HangUp, Idle)` to let the caller leave.",
    },
    {
      ...demonstration(nested, switches(nested, "call", "Connect")),
      source: sources.callNested,
      focus: ["[Live, Muted]", "on(Connect, Connected)"],
      title: "Keep Connected active across child transitions",
      body: "Target `Connected` from `Idle`. Entering `Connected` automatically enters its first child (`Live`). Send `Mute` and watch the leaf switch to `Muted` while `Connected` stays active.",
    },
    {
      ...demonstration(outside.CallChart, compare),
      presets,
      source: sources.callOutside,
      focus: ["on(HangUp, Idle)", "[Idle, Connected, Reconnecting]"],
      title: "Can you hang up while reconnecting?",
      body: "Give `Connected` the `HangUp` rule and a bitrate of 48 kbps. Send `Connect`, then `DropNetwork`. Compare the bitrate with `Reconnecting` beside and inside `Connected`, then try `HangUp`.",
      note: "Both versions receive every event so you can compare the same moment in each call. The nested version is listed below.",
    },
  ],
  proseSections: [
    {
      id: "entry-follows-an-initial-path",
      heading: "Initial entry and deep initial targets",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive follows the first child in each `States.make` list until it reaches a leaf. To join muted by default, set the root’s `initial` target to `Muted`. This skips `Idle` and enters `Connected.Muted` directly.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "deep-entry.ts",
          code: sources.deepEntry,
          caption:
            "The target must be deeper than a direct child. Targeting Connected here would produce InitialMustBeDeepDescendant.",
        },
        {
          _tag: "Paragraph",
          text: "If you name multiple initial targets, they must lie in separate parallel regions.",
        },
      ],
    },
    {
      id: "test-the-boundary",
      heading: "How descendants inherit parent rules and fields",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive looks for a rule at the active leaf first, then walks up through its parents. When `Reconnecting` sits beside `Connected`, a network drop exits `Connected`. Its bitrate disappears and `HangUp` has no active handler.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "reconnecting-inside.ts",
          code: sources.callInside,
          caption: "Inside Connected, Reconnecting keeps the 48 kbps bitrate and inherits HangUp.",
        },
        {
          _tag: "Paragraph",
          text: "Try sending `Mute` or `Unmute` while reconnecting. Each rule belongs to a leaf that has already exited, so both versions refuse those events.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Connect, drop the network, then inspect Reconnecting inside Connected.",
      expected: "Only the nested version keeps `Connected.bitrate` at `48 kbps`. The other shows `None`.",
      check: (s) =>
        s.activePaths.includes("Connected.Reconnecting") &&
        valueOf(s, "Inside · Connected.bitrate") === "48 kbps" &&
        valueOf(s, "Beside · Connected.bitrate") === "None",
    },
    {
      beatId: "beat-3",
      prompt: "Hang up while reconnecting, then inspect Reconnecting beside Connected.",
      expected:
        "The sibling version refuses `HangUp` and stays in `Reconnecting`. The nested version returns to `Idle`.",
      check: (s) =>
        s.activePaths.includes("Reconnecting") &&
        observed(s, "HangUp", "Refused") &&
        valueOf(s, "Inside · leaf") === "Idle",
    },
  ],
})
