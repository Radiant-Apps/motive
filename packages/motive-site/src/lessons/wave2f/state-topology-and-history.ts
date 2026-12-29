import { Simulator } from "@radiantops/motive"
import { Option } from "effect"
import { observed, readout, valueOf } from "../runtime.js"
import { commands, simulation } from "./lab.js"
import * as editor from "./charts/editor.js"
import * as pair from "./charts/pair.js"
import { defineLesson, demonstration } from "../authoring.js"
import { sources } from "./sources.js"

const { Edit, Write, Pause, Ordinary, Shallow, Deep } = editor.Events.cases
const events: Record<string, typeof editor.Events.Type> = {
  Edit: Edit.make({}),
  Write: Write.make({ text: "rain" }),
  Pause: Pause.make({}),
  Ordinary: Ordinary.make({}),
  Shallow: Shallow.make({}),
  Deep: Deep.make({}),
}
export const StateTopologyAndHistoryLiveChart = simulation(
  Simulator.make(editor.EditorChart, { timers: editor.timers }),
  commands(...Object.keys(events)),
  (run, id) => run.send(events[id]!),
  ({ snapshot, trace }) => {
    const first = trace.find((row) => row.step?.snapshot.timers.length)?.step?.snapshot.timers[0]
    return [
      readout("Body", Option.getOrUndefined(snapshot.at(editor.Body))?.text ?? "absent"),
      readout("First timer", first?.ref ?? "—"),
      readout("Current timer", snapshot.timers[0]?.ref ?? "—"),
    ]
  },
)
const parallel = simulation(
  Simulator.make(pair.DeskChart),
  commands("Forward", "Pause", "Shallow", "Deep"),
  (run, id) => run.send(pair.Events.cases[id as keyof typeof pair.Events.cases].make({})),
  ({ snapshot }) => [
    readout(
      "Leaves",
      snapshot.configuration.filter((p) => p.split(".").length === 3).join(" · ") || "Hidden",
    ),
  ],
)

export const topology = defineLesson({
  id: "understand/state-topology-and-history",
  title: "State Topology and History",
  examplePrefix: "state-topology-and-history",
  deck: "Compare ordinary entry, ShallowHistory, and DeepHistory across compound and parallel states, noting that restored states always mount fresh timers.",
  summary:
    "Pause and resume an Editor and a parallel Desk via Ordinary, Shallow, and Deep targets while inspecting saved text and Autosave timer refs.",
  keywords: ["editor", "parallel", "bookmark", "autosave"],
  symbols: ["State.Parallel", "State.ShallowHistory", "State.DeepHistory", "HistoryDefault.make"],
  diagnostics: ["InitialMustBeDeepDescendant", "HistoryNeedsDefault"],
  beats: [
    {
      source: sources.editor,
      focus: ["State.ShallowHistory"],
      title: "Ordinary, Shallow, and Deep reentry on a compound state",
      body: "Click `Edit`, `Write`, and `Pause`, then test `Ordinary`, `Shallow`, and `Deep` (resetting between runs). Compare `Body` text and notice that `Deep` restores `rain` while arming a fresh `Autosave` timer ref.",
      ...demonstration(editor.EditorChart, StateTopologyAndHistoryLiveChart),
    },
    {
      source: sources.pair,
      focus: ["[A, B, ShallowPair"],
      title: "Shallow vs. Deep history on a parallel state",
      body: "Click `Forward`, `Pause`, and `Shallow` to see both regions reset to `A0` and `B0`. Reset, click `Forward`, `Pause`, and `Deep` to restore `A1` and `B1`.",
      ...demonstration(pair.DeskChart, parallel),
    },
  ],
  proseSections: [
    {
      id: "returns",
      heading: "What each history target restores",
      blocks: [
        {
          _tag: "Table",
          headers: ["Target", "Editor after Write and Pause", "Parallel Pair after Forward and Pause"],
          rows: [
            ["Ordinary parent", "Enters initial child `Browsing`", "Enters initial leaves `A0` and `B0`"],
            [
              "`ShallowHistory`",
              "Restores `Editing`, entering initial `Title`",
              "Restores direct regions `A` and `B`, initializing `A0` and `B0`",
            ],
            ["`DeepHistory`", 'Restores `Editing.Body` with `"rain"`', "Restores `A1` and `B1`"],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Both `ShallowHistory` and `DeepHistory` can be placed directly under `State.Parallel`. History restores state paths and data, then re-runs entry actions and mounts fresh timers and Activities with new refs.",
        },
      ],
    },
    {
      id: "first-entry",
      heading: "History defaults and deep initial targets",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`HistoryDefault.make` defines the fallback target if a history node is entered before its parent has ever exited. A compound state enters its first child by default. An explicit `initial` target must be a grandchild or deeper descendant. A direct child or a history node fails validation with `InitialMustBeDeepDescendant`.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Edit`, `Write`, `Pause`, then `Deep`.",
      expected: "`Body` is `rain` and `Current timer` has a new ref distinct from `First timer`.",
      check: (s) =>
        observed(s, "Deep", "Handled") &&
        valueOf(s, "Body") === "rain" &&
        valueOf(s, "Current timer") !== valueOf(s, "First timer"),
    },
    {
      beatId: "beat-2",
      prompt: "Click `Forward`, `Pause`, then `Shallow`.",
      expected: "`Pair.A.A0` and `Pair.B.B0` are active.",
      check: (s) =>
        observed(s, "Forward", "Handled") &&
        observed(s, "Shallow", "Handled") &&
        s.activePaths.includes("Pair.A.A0") &&
        s.activePaths.includes("Pair.B.B0"),
    },
  ],
})
