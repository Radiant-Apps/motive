import type { Snapshot } from "@radiantops/motive"
import { Effect, Exit, Layer, Scope } from "effect"
import type { LessonBeatTraceEntry } from "../../contracts.js"
import { defineLesson, excerpt } from "../authoring.js"
import { action, experiment, observed, readout, valueOf } from "../runtime.js"
import { DoorChart, live, startDoors } from "./charts/door.js"
import { sources } from "./sources.js"

function row(
  front: Snapshot.Frame,
  trigger: string,
  outcome: LessonBeatTraceEntry["outcome"],
): LessonBeatTraceEntry {
  return {
    seq: front.seq,
    activePaths: front.configuration,
    trigger,
    outcome,
    summary: front.instanceId + " · " + front.configuration.at(-1),
  }
}

function start() {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(live, scope))
  const clients = Effect.runSync(Effect.provide(startDoors, context))
  const front = Effect.runSync(clients.frontDoor.snapshot)
  return { scope, ...clients, front, trace: [row(front, "Start", "Step")] }
}

function position(snapshot: Snapshot.Frame) {
  return `#${snapshot.seq} · ${snapshot.configuration.at(-1)}`
}

const commands = ["UnlockDoor", "LockDoor", "OpenDoor", "CloseDoor"] as const
const createRuntime = experiment(
  start,
  ({ front, secondHandle, backDoor, trace }) => ({
    seq: front.seq,
    activePaths: front.configuration,
    trace,
    actions: commands.map((tag) => action(tag, tag + " (front-door)")),
    readouts: [
      readout("front-door", position(front), "active"),
      readout("front-door · second handle", position(Effect.runSync(secondHandle.snapshot))),
      readout("back-door", position(Effect.runSync(backDoor.snapshot))),
      readout("frontDoor.snapshot.configuration", JSON.stringify(front.configuration)),
    ],
  }),
  (state, id) => {
    const command = commands.find((tag) => tag === id)
    if (!command) return state
    const { outcome } = Effect.runSync(state.frontDoor.send[command]())
    if (outcome === "NotStarted") throw new Error("Front door was never started")
    const front = Effect.runSync(state.frontDoor.snapshot)
    return { ...state, front, trace: [...state.trace, row(front, id, outcome)] }
  },
  ({ scope }) => Effect.runSync(Scope.close(scope, Exit.void)),
)

const program = sources.door
const shared = { chart: DoorChart, createRuntime, runtimeKey: "doors" }

// End each intermediate Effect at the line just introduced. The finished
// program and the live experiment both use the complete startDoors effect.
function setup(until: string, result: string, focus: string) {
  const source = excerpt(program, "export const startDoors", until) + "\n  return " + result + "\n})"
  return {
    ...shared,
    source,
    program: excerpt(program, "import", "export const startDoors") + "\n\n" + source,
    focus: [focus],
  }
}

export const chartAndInstance = defineLesson({
  id: "state-modeling/chart-and-instance",
  title: "State Machines & Instances",
  examplePrefix: "chart-and-instance",
  deck: "Define a Door chart once, register it with an engine, and run independent front-door and back-door instances.",
  summary:
    "Register DoorChart once, start two door instances, and see how two client handles to the same ID stay in sync.",
  keywords: ["identity", "client", "registration", "configuration", "Door", "UnlockDoor"],
  symbols: [
    "Statechart.make",
    "Statechart.id",
    "chart.toLayer",
    "chart.client",
    "StatechartEngine.layerMemory",
  ],
  diagnostics: [],
  beats: [
    {
      ...shared,
      source: excerpt(program, "import", "export const DoorLive"),
      focus: ["const DoorChart", "[Locked, Unlocked]"],
      title: "Describe a door",
      body: "`DoorChart` declares which events a door accepts and where each rule can take it. The definition has no current position.",
      note: "The diagram and event trace follow the front door.",
    },
    {
      ...shared,
      source: excerpt(program, "import", "export const startDoors"),
      focus: ["DoorChart.toLayer()"],
      title: "Register the rules once",
      body: "`DoorLive` registers the chart with an engine. One registration serves every door in that engine. No door has started yet in this listing.",
    },
    {
      ...setup("  const frontDoor", "makeDoor", "yield* DoorChart.client"),
      title: "Get the client constructor",
      body: "Yield `DoorChart.client` inside Effect. The resulting function knows the chart’s commands and takes an instance ID.",
    },
    {
      ...setup("  yield* frontDoor.start()", "frontDoor", 'Statechart.id("front-door")'),
      title: "Address the front door",
      body: "`Statechart.id` names a root instance. Constructing a handle lets you address that instance before it starts.",
    },
    {
      ...setup("  const backDoor", "yield* frontDoor.snapshot", "frontDoor.start()"),
      title: "Start the first instance",
      body: 'Entry follows the first child twice. Snapshot #1 contains `["", "Closed", "Closed.Locked"]`. The empty path stands for the root, `Door`.',
    },
    {
      ...setup("  yield* backDoor.start()", "{ frontDoor, backDoor }", 'Statechart.id("back-door")'),
      title: "Give the back door its own ID",
      body: "Call the same constructor with `back-door`. The rules stay the same. The new address has its own sequence of commits.",
    },
    {
      ...shared,
      source: excerpt(program, "export const startDoors", "export const program"),
      program: excerpt(program, "import", "export const program"),
      focus: ["backDoor.start()", "const secondHandle"],
      title: "Three handles across two instances",
      body: "Start `back-door`, then create a second handle for `front-door`. That second handle immediately reads the running `front-door` instance.",
    },
    {
      ...shared,
      source: excerpt(program, "export const program"),
      program,
      focus: ["frontDoor.send.UnlockDoor()", "secondHandle.snapshot"],
      title: "Send an event to one instance",
      body: "Send `UnlockDoor` to `front-door`. Both handles to `front-door` advance together, while `back-door` stays locked at #1.",
      note: "Try sending `UnlockDoor` twice. A refusal leaves the sequence unchanged.",
    },
  ],
  proseSections: [
    {
      id: "the-instance-owns-the-run",
      heading: "Chart definitions vs. running instances",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A chart definition describes rules and states. Each running instance keeps its own active states, fields, timers, activities, and step history. A client is just a handle: two clients with the same engine, chart, and ID talk to the same instance.",
        },
        {
          _tag: "Paragraph",
          text: "`Statechart.id` supplies identity. Durability depends on storage. This example uses the memory engine, so closing its scope releases both runs.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-8",
      prompt: "Unlock the front door and check all three handles.",
      expected:
        "Both front reads show #2 at `Closed.Unlocked`. The back door still reads #1 at `Closed.Locked`.",
      check: (s) =>
        observed(s, "UnlockDoor", "Handled") &&
        valueOf(s, "front-door") === "#2 · Closed.Unlocked" &&
        valueOf(s, "front-door · second handle") === valueOf(s, "front-door") &&
        valueOf(s, "back-door") === "#1 · Closed.Locked",
    },
    {
      beatId: "beat-8",
      prompt: "Unlock, open and close the front door. Predict whether it locks again.",
      expected: "Closing targets `Closed`, which enters its first child, `Locked`.",
      check: (s) =>
        observed(s, "OpenDoor", "Handled") &&
        observed(s, "CloseDoor", "Handled") &&
        s.activePaths.includes("Closed.Locked") &&
        valueOf(s, "back-door") === "#1 · Closed.Locked",
    },
  ],
})
