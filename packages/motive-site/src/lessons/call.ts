import { Simulator, type Statechart } from "@radiantops/motive"
import { Effect, Logger, Result } from "effect"
import type { LessonBeatSnapshot, LessonBeatTraceEntry, LessonLogEntry } from "../contracts.js"
import { defineLesson, excerpt } from "./authoring.js"
import { CallChart as smallest } from "./charts/call01.js"
import { CallChart as compound } from "./charts/call02.js"
import { CallChart as oneWay } from "./charts/call03.js"
import { CallChart as cycle } from "./charts/call04.js"
import { CallChart as withMute } from "./charts/call05.js"
import { CallChart as repeated } from "./charts/call06.js"
import { CallChart as nested } from "./charts/call07.js"
import { CallChart } from "./charts/call08.js"
import { main } from "./charts/callProgram.js"
import { action, evidence, experiment, observed, readout, switches } from "./runtime.js"
import { sources } from "./sources/call.js"

function note(snapshot: LessonBeatSnapshot) {
  if (observed(snapshot, "Connect", "Refused") || observed(snapshot, "Connect", "Unhandled")) {
    return (
      "The second `Connect` was refused because only `Idle` handles it. The call stays `Live` and the sequence number stays at #" +
      snapshot.seq +
      "."
    )
  }
  if (observed(snapshot, "Connect", "Handled")) {
    return "The call is `Live`. Send `Connect` once more and watch the sequence number."
  }
  return "Send `Connect` to move the call from `Idle` to `Live`."
}

function model(chart: Statechart.AnyStatechart, source: string, ...focus: string[]) {
  return { chart, createRuntime: switches(chart, "standup-call", "Connect"), source, focus }
}

interface ProgramRun {
  readonly run: Simulator.Simulator
  readonly trace: readonly LessonBeatTraceEntry[]
  readonly logs: readonly LessonLogEntry[]
}

// Each click runs the displayed Effect in a fresh scope. Only the snapshots
// outlive the engine. Manual events continue from the final frame in Simulator.
function runProgram(): ProgramRun {
  const logs: LessonLogEntry[] = []
  const logger = Logger.make<unknown, void>(({ date, fiber, logLevel, message }) => {
    logs.push({
      timestamp: date.toISOString(),
      level: logLevel.toUpperCase(),
      fiberId: fiber.id,
      message: Array.isArray(message) ? message : [message],
    })
  })
  const { before, sent, after } = Effect.runSync(main.pipe(Effect.provide(Logger.layer([logger]))))
  return {
    run: Effect.runSync(Simulator.fromSnapshot(CallChart, after)),
    logs,
    trace: [
      {
        trigger: "Start",
        outcome: "Step",
        seq: before.seq,
        activePaths: before.configuration,
        summary: before.instanceId,
      },
      {
        trigger: "Connect",
        outcome: sent.outcome === "NotStarted" ? "Unhandled" : sent.outcome,
        seq: after.seq,
        activePaths: after.configuration,
        summary: after.instanceId,
      },
    ],
  }
}

const finale = experiment<ProgramRun>(
  () => ({
    run: Effect.runSync(Simulator.make(CallChart, { name: "standup-call" })),
    trace: [],
    logs: [],
  }),
  ({ run, trace, logs }) => {
    const { snapshot } = run
    const view = evidence(
      run,
      [
        action("run", "Run program", "preset"),
        ...snapshot.program.manifest.accepts.map((tag) => action(tag)),
      ],
      [
        readout("Instance", snapshot.instanceId),
        readout("Status", snapshot._tag),
        readout("snapshot.configuration", JSON.stringify(snapshot.configuration)),
      ],
    )
    return { ...view, logs, trace: [...trace, ...view.trace] }
  },
  (state, id) =>
    id === "run"
      ? runProgram()
      : {
          ...state,
          run: Result.getOrThrow(state.run.send({ _tag: id })),
        },
)

// Steps 9–12 use one compiled chart and successive excerpts of its actual
// program. The host import exists only in the final editable display source.
function registration(step: number, ...focus: string[]) {
  const host = step === 12
  const code = sources.callProgram
  const source =
    step === 9
      ? excerpt(code, "export const CallLive", "const callId")
      : step === 10
        ? excerpt(code, "export const CallLive", "  yield* call.start()") + "\n  return call\n})"
        : step === 11
          ? excerpt(code, "export const CallLive", "const live =")
          : 'import { NodeRuntime } from "@effect/platform-node"\n\n' +
            excerpt(code, "export const CallLive") +
            "\nNodeRuntime.runMain(main)"
  const imports = sources.call08
    .replace("Statechart, States", host ? "Statechart, StatechartEngine, States" : "Statechart, States")
    .replace(
      "{ Schema }",
      host ? "{ Effect, Layer, Schema }" : step >= 10 ? "{ Effect, Schema }" : "{ Schema }",
    )
  const install = host
    ? "// pnpm add @radiantops/motive@0.1.3 effect@4.2.1 @effect/platform-node@4.2.1\n"
    : ""
  const program = install + imports + "\n\n" + source
  return {
    ...model(CallChart, step === 9 || step === 10 ? program : source, ...focus),
    ...(host && { createRuntime: finale }),
    program,
    mode: host ? ("host" as const) : ("browser" as const),
  }
}

export const call = defineLesson({
  id: "start/getting-started",
  title: "Getting Started",
  examplePrefix: "call",
  deck: "Model a voice call in TypeScript, from one state to a running Effect program.",
  summary:
    "Build a voice call in twelve steps. Fix a bug that stops muted callers from hanging up, then run the state machine in Node.",
  keywords: [
    "voice call",
    "tutorial",
    "Connect",
    "HangUp",
    "Mute",
    "Unmute",
    "configuration",
    "registration",
    "memory engine",
  ],
  symbols: [
    "State.Atomic",
    "State.Compound",
    "States.make",
    "Rules.of",
    "Statechart.make",
    "Statechart.id",
    "StatechartEngine.layerMemory",
    "Effect.scoped",
  ],
  diagnostics: ["ListenerMustHaveSource"],
  terminology: [
    {
      term: "State machine",
      definition: "A model of the situations a system can be in and how it responds to events.",
    },
    {
      term: "Instance",
      definition: "One running copy of a state machine with its own ID, such as `standup-call`.",
    },
    { term: "State", definition: "A named situation that can own data and work while active." },
    {
      term: "Configuration",
      definition: "All the states active at once, including the parents of each active leaf.",
    },
    { term: "Event", definition: "A typed occurrence, such as someone pressing Mute." },
    {
      term: "Transition",
      definition: "A rule that responds to an event. It can change states or act in place.",
    },
  ],
  applications: [
    {
      title: "User interfaces",
      body: "Keep the draft while a form is open. Cancel its validation when the user closes it.",
    },
    { title: "Workflows", body: "Wait for a payment, a shipment, or a human decision across restarts." },
    {
      title: "Agents",
      body: "Scope each tool call to a state that cancels it on exit and handles its errors.",
    },
    {
      title: "Distributed systems",
      body: "Recover a committed request when a worker crashes before sending the reply.",
    },
    {
      title: "Automation & control",
      body: "Tie safety timers to the heating cycle so shutdown stops both together.",
    },
    {
      title: "Recursive systems",
      body: "Split a plan into child state machines and track each one until it finishes.",
    },
    {
      title: "Live migrations",
      body: "Upgrade a running state machine without losing its state or resetting its deadline.",
      href: "/docs/versioning-and-migrations/migrations",
    },
    {
      title: "Incident debugging",
      body: "Inspect the step that parked an instance and test a fix in a simulation fork.",
    },
  ],
  beats: [
    {
      ...model(smallest, sources.call01, "State.Atomic", "Statechart.make"),
      title: "Start with one state",
      body: "Model a voice call starting from a single `Call` state (`State.Atomic`) passed to `Statechart.make`. With no children, `Call` is both the root and the only leaf.",
    },
    {
      ...model(compound, sources.call02, "State.Compound", "States.make"),
      title: "Choose the initial state",
      body: "Change `Call` to `State.Compound` with two children. `States.make` picks the first child (`Idle`) as the initial state, so both `Call` and `Idle` are active.",
    },
    {
      ...model(oneWay, sources.call03, "Schema.TaggedStruct", "on(Connect", "accepts:"),
      title: "Connect an event to a transition",
      body: "Declare `Connect` with `Schema.TaggedStruct` and list it in `accepts`. Bind `Rules.of` to `Call`, then give `Idle` a rule that takes the call to `Live`.",
      note,
    },
    {
      ...model(cycle, sources.call04, "Schema.TaggedUnion", "on(HangUp"),
      title: "Close the cycle",
      body: "Group `Connect` and `HangUp` in a `Schema.TaggedUnion`. Give `Live` a way back to `Idle`. Send both events and compare the two transitions in Evidence.",
    },
    {
      ...model(withMute, sources.call05, "on(Mute", "class Muted"),
      title: "Mute the microphone",
      body: "Send `Connect`, then `Mute`, then `HangUp`. The call gets stuck. Only `Live` handles `HangUp`, and the active state is now `Muted`.",
    },
    {
      ...model(repeated, sources.call06, "on(HangUp, Idle), on(Mute", "on(HangUp, Idle), on(Unmute,"),
      title: "Notice the duplicated rule",
      body: "Add `Unmute` to return to `Live` and copy `on(HangUp, Idle)` onto `Muted`. You can hang up either way, but a change to that rule now means editing two places.",
    },
    {
      ...model(nested, sources.call07, "on(Connect, Connected)", "class Connected", "[Live, Muted]"),
      title: "Group Live and Muted inside Connected",
      body: "Wrap `Live` and `Muted` in a compound state called `Connected`. Target it from `Idle`. Send `Connect` and watch Motive enter `Connected` and its first child, `Live`, in one step.",
    },
    {
      ...model(CallChart, sources.call08, "class Connected", "on(HangUp, Idle)"),
      title: "Move HangUp to Connected",
      body: "Move `on(HangUp, Idle)` to `Connected`. Both children inherit it. Try hanging up while muted. The parent ends the call, while the children still handle `Mute` and `Unmute`.",
    },
    {
      ...registration(9, "CallChart.toLayer()"),
      title: "Register the state machine",
      body: "Save the Layer from `CallChart.toLayer()` as `CallLive`. It registers the state machine with the `StatechartEngine` your app provides. This call needs no timer or Activity handlers.",
    },
    {
      ...registration(10, "Statechart.id", "yield* CallChart.client", "makeCall(callId)"),
      title: "Address a specific instance",
      body: 'Call `CallChart.client` with `Statechart.id("standup-call")` to get a handle for one live call. A second ID, `"support-call"`, runs as an independent instance of the same machine.',
    },
    {
      ...registration(11, "call.start()", "call.send.Connect", "Effect.log"),
      title: "Start, send, and read snapshots",
      body: "Start the instance with `call.start()`. Read `call.snapshot` before and after `call.send.Connect()`, then log both configurations and the event outcome.",
      note: "Look for `Idle` before `Connect` and `Connected.Live` afterward.",
    },
    {
      ...registration(12, "Layer.provideMerge", "Effect.provide", "NodeRuntime.runMain"),
      title: "Run the program in Node",
      body: "Provide `StatechartEngine.layerMemory`, wrap the run in `Effect.scoped`, and execute it with `NodeRuntime.runMain`. Closing the scope shuts down the engine cleanly.",
      note: "Press `Run program` to run the same Effect here with a fresh memory engine. After the scope closes, try `Mute` in a simulation of the last snapshot.",
    },
  ],
  proseSections: [
    {
      id: "run-locally",
      heading: "Run the voice call locally",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Copy the full program from step 12 in Playground into `call.ts` in an ESM project. Install the packages listed in the top comment, then run it with Node 24.12 or later.",
        },
        { _tag: "Code", language: "bash", code: "node call.ts" },
        {
          _tag: "Paragraph",
          text: "The log shows `Idle`, then the outcome `Handled`, then the active paths `Connected` and `Connected.Live`.",
        },
      ],
    },
    {
      id: "keep-source-style-clean",
      heading: "Check your state machine with motive-lint",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Statechart.make` validates the machine when you create it. `@radiantops/motive-lint` checks six style conventions by default. Declare events, timers and activities, state classes, then `Statechart.make`. Put parents before children. Inside `Component.make`, return a locally declared root class with the component’s name. Match class names to state tags, avoid `Root` and `Region` suffixes, and omit redundant `readonly` on static declarations.",
        },
        {
          _tag: "Code",
          language: "bash",
          code: `pnpm add -D @radiantops/motive-lint@0.1.3
pnpm exec motive-lint call.ts`,
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Press Connect twice without resetting.",
      expected: "The first press is handled. The second is refused at the same sequence.",
      check: ({ trace }) => {
        const first = trace.find((row) => row.trigger === "Connect" && row.outcome === "Handled")
        return (
          !!first &&
          trace.some(
            (row) => row.trigger === "Connect" && row.outcome === "Refused" && row.seq === first.seq,
          )
        )
      },
    },
    {
      beatId: "beat-8",
      prompt: "Mute the microphone, then hang up without unmuting.",
      expected: "From `Connected.Muted`, `HangUp` returns the call to `Idle`.",
      check: ({ trace }) =>
        trace.some(
          (row, i) =>
            row.trigger === "HangUp" &&
            row.outcome === "Handled" &&
            !!trace[i - 1]?.activePaths.includes("Connected.Muted") &&
            row.activePaths.includes("Idle"),
        ),
    },
  ],
})
