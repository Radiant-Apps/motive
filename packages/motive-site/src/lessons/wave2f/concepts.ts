import { Effect, Exit, Layer, Option, Scope } from "effect"
import type { LessonBeatTraceEntry } from "../../contracts.js"
import { defineLesson } from "../authoring.js"
import { action, experiment, readout, valueOf } from "../runtime.js"
import { SwitchChart, connect, live } from "./charts/switch.js"
import { sources } from "./sources.js"

function start() {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(live, scope))
  const handles = Effect.runSync(Effect.provide(connect, context))
  const frame = Effect.runSync(handles.client.snapshot)
  const trace: LessonBeatTraceEntry[] = [
    {
      trigger: "Start",
      outcome: "Step",
      seq: frame.seq,
      activePaths: frame.configuration,
      summary: frame.instanceId,
    },
  ]
  return { scope, ...handles, frame, trace }
}
export const ConceptsLiveChart = experiment(
  start,
  ({ frame, trace, view, ledger }) => {
    const book = Effect.runSync(ledger)
    const lit = Option.getOrThrow(Effect.runSync(view.read("lit")))
    return {
      seq: frame.seq,
      activePaths: frame.configuration,
      trace,
      actions: [action("Toggle")],
      readouts: [
        readout("Chart", frame.chartName),
        readout("State", frame.configuration.at(-1)!),
        readout("Instance", frame.instanceId),
        readout("Snapshot", frame._tag + " #" + frame.seq),
        readout("Engine", "Memory"),
        readout("View · lit", String(lit)),
        readout("Ledger", "revision " + book.revision + " · " + book.providers.length + " providers"),
      ],
    }
  },
  (state, id) => {
    const ack = Effect.runSync(state.view.send.Toggle())
    const frame = Effect.runSync(state.client.snapshot)
    return {
      ...state,
      frame,
      trace: [
        ...state.trace,
        {
          trigger: id,
          outcome: ack._tag,
          seq: ack.position.seq,
          activePaths: frame.configuration,
          summary: "View send · " + frame.configuration.at(-1),
        },
      ],
    }
  },
  ({ scope }) => Effect.runSync(Scope.close(scope, Exit.void)),
)

export const concepts = defineLesson({
  id: "understand/concepts",
  title: "Core Concepts",
  examplePrefix: "concepts",
  deck: "See how a state machine definition, a running instance, a public View, and the resource ledger fit together on one live Switch.",
  summary:
    "Toggle a Switch through its View and compare the committed Snapshot with the projected public value.",
  keywords: ["Switch", "configuration", "ledger", "projection"],
  symbols: ["Statechart.make", "StatechartEngine.layerMemory", "View.make", "resourceLedger"],
  diagnostics: [],
  beats: [
    {
      title: "Inspect one live Switch through Snapshot, View, and Ledger",
      body: "Click `Toggle` to send a command through the `View`, then compare the updated `Snapshot` (`#2`), the projected `View · lit` boolean, and the operational resource `Ledger`.",
      note: "This chart declares no `Resource` providers, so `Snapshot` advances while provider count stays `0`.",
      chart: SwitchChart,
      source: sources.switch,
      focus: ["const lit", "View.make"],
      createRuntime: ConceptsLiveChart,
    },
  ],
  proseSections: [
    {
      id: "who-knows",
      heading: "Definitions, instances, Views, and ledgers",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`SwitchChart` defines the static topology (`Off` and `On`), and the memory engine runs an instance named `porch`. Each `Snapshot` records the active paths and state data at one sequence number, the `View` exposes only the `lit` boolean and `Toggle` command, and the resource ledger tracks provider grants independently.",
        },
      ],
    },
    {
      id: "questions",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            ["Charts, instances, and immutable snapshots", "Introduction"],
            ["Reducers, effect/workflow, XState v5, and Motive", "Comparing Motive, Effect & XState"],
            ["Eventless edges, internal raises, and stabilization", "Macrosteps and Microsteps"],
            ["Atomic state updates and fold rollback", "Atomic Publication and Rollback"],
            ["Event matching, guards, and refusal reasons", "Events, Selection, and Refusal"],
            ["Compound, parallel, and shallow/deep history", "State Topology and History"],
            ["Terminal statuses, parallel joins, and batch barriers", "Completion and Terminal Lifecycle"],
            [
              "Placement identity, manifests, and idempotent retries",
              "Determinism, Canonical Form, and Identity",
            ],
            [
              "Deterministic simulation and 41-case engine contract suite",
              "Testing, Simulation, and Conformance",
            ],
            ["Compile-time, ingress, and runtime diagnostics", "Diagnostics"],
            ["SCXML Appendix D semantics and Motive extensions", "SCXML Conformance"],
          ],
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-1",
      prompt: "Click `Toggle` to switch `porch` on.",
      expected: "`View · lit` is `true` at `#2` and `On` is active.",
      check: (s) => s.seq === 2 && s.activePaths.includes("On") && valueOf(s, "View · lit") === "true",
    },
  ],
})
