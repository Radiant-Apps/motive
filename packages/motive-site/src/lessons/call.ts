import type { Statechart } from "@radiantops/motive"
import type { LessonBeatSnapshot } from "../contracts.js"
import { switchboard } from "./callEngine.js"
import { defineLesson, excerpt } from "./authoring.js"
import { CallChart as smallest } from "./charts/call01.js"
import { CallChart as compound } from "./charts/call02.js"
import { CallChart as oneWay } from "./charts/call03.js"
import { CallChart as cycle } from "./charts/call04.js"
import { CallChart as withMute } from "./charts/call05.js"
import { CallChart as repeated } from "./charts/call06.js"
import { CallChart as nested } from "./charts/call07.js"
import { CallChart } from "./charts/call08.js"
import { observed, switches } from "./runtime.js"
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
  return { chart, createRuntime: switches(chart, null, "Connect"), source, focus }
}

// Only the complete host source imports Node. The desk runs the same program
// under its own scope so that both clients stay usable after the last log.
function registration(step: number, ...focus: string[]) {
  const host = step === 12
  const code = sources.callProgram
  const source =
    step === 9
      ? excerpt(code, "export const CallLive", "export const program")
      : step === 10
        ? excerpt(code, "export const CallLive", "  yield* standup.start()") +
          "\n  return { standup, support }\n})"
        : step === 11
          ? excerpt(code, "export const CallLive", "const live =")
          : excerpt(code, "export const CallLive") + "\n\nNodeRuntime.runMain(main)"
  const chart = sources.call08
    .replace("Statechart, States", host ? "Statechart, StatechartEngine, States" : "Statechart, States")
    .replace(
      "{ Schema }",
      host ? "{ Effect, Layer, Schema }" : step >= 10 ? "{ Effect, Schema }" : "{ Schema }",
    )
  const prelude = host
    ? '// pnpm add @radiantops/motive@0.1.3 effect@4.2.1 @effect/platform-node@4.2.1\nimport { NodeRuntime } from "@effect/platform-node"\n'
    : ""
  const program = prelude + chart + "\n" + source
  return {
    chart: CallChart,
    runtimeKey: "call-engine",
    createRuntime: switchboard,
    source: step < 11 ? program : source,
    focus,
    program,
    mode: host ? ("host" as const) : ("browser" as const),
  }
}

export const call = defineLesson({
  id: "start/getting-started",
  title: "Getting Started",
  examplePrefix: "call",
  deck: "Build a voice call state machine in TypeScript, fix a bug that traps muted callers, and run two independent calls on Motive's Effect engine.",
  summary:
    "Build a voice call state machine in TypeScript, fix a bug that traps muted callers, and run two independent calls on Motive's Effect engine.",
  opening: [
    "When someone asks what Motive actually feels like to write, the quickest walkthrough is a voice call. It starts with a single class, runs straight into a real bug once you add a mute button, and makes it obvious why nested states and typed Effect engines earn their keep.",
  ],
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
  diagnostics: ["MissingSelf", "SiblingTagsMustBeDistinct", "ChartNotRegistered", "InstanceNotStarted"],
  terminology: [
    {
      term: "State machine",
      definition:
        "A typed model of the situations a system can be in and the rules for moving between them.",
    },
    {
      term: "Instance",
      definition:
        "One running copy of a state machine with its own ID, active states, and commit sequence, such as `standup-call` or `support-call`.",
    },
    {
      term: "State",
      definition: "A named situation that can hold typed fields and own scoped work while active.",
    },
    {
      term: "Configuration",
      definition: 'Every state active at once, from the root (`""`) down to each active leaf.',
    },
    { term: "Event", definition: "A typed occurrence sent to an instance, such as `Connect` or `Mute`." },
    {
      term: "Transition",
      definition: "A rule on a state that responds to an event by changing states or acting in place.",
    },
  ],
  applications: [
    {
      title: "User interfaces",
      href: "/docs/effect-ui/overview",
      body: "Keep a draft while a form is open, cancel its validation on close, and bind selections to Effect UI without duplicating state.",
    },
    {
      title: "Workflows",
      href: "/docs/run-and-observe/engines",
      body: "Run the same state machine in memory, in a browser SharedWorker, or on Effect Cluster with SQL so payments and approvals survive restarts.",
    },
    {
      title: "Agents",
      href: "/docs/side-effects/activities-and-invoke",
      body: "Scope each tool call or API request to a state that cancels it on exit and routes its typed errors.",
    },
    {
      title: "Distributed systems",
      href: "/docs/run-and-observe/persistence-and-recovery",
      body: "See what survives when a worker crashes right before or right after a decision commits, and how outbox duties recover.",
    },
    {
      title: "Automation & control",
      href: "/docs/time/timers-and-arm",
      body: "Tie durable timers to the active phase so leaving the state cancels pending deadlines automatically.",
    },
    {
      title: "Recursive systems",
      href: "/docs/recursive-systems/overview",
      body: "Split a plan into bounded child state machines with forward contracts and track each branch until it settles.",
    },
    {
      title: "Live migrations",
      href: "/docs/versioning-and-migrations/migrations",
      body: "Upgrade a running state machine across releases without losing active state, timers, or child links.",
    },
    {
      title: "Incident debugging",
      href: "/docs/operations/incidents-and-parking",
      body: "Inspect the exact step that parked a root instance, separate modeled errors from defects, and redrive or interrupt safely.",
    },
  ],
  beats: [
    {
      ...model(smallest, sources.call01, "State.Atomic", "Statechart.make"),
      title: "Start with one state",
      body: 'Start as small as Motive allows: a single `Call` class built with `State.Atomic`, passed directly to `Statechart.make`.\n\nYou pass the class itself as the first type parameter (`State.Atomic<Call>()("Call")`) so TypeScript knows the exact class and tag. Leave `<Call>` off and the compiler catches it immediately with `MissingSelf`. With no children, `Call` is both the root of the state machine and its only active leaf, so `snapshot.configuration` is `[""]` (the empty string always represents the root).\n\nThere are no events yet. Right now you have a running instance sitting at step `#1`.',
    },
    {
      ...model(compound, sources.call02, "State.Compound", "States.make"),
      title: "Choose the initial state",
      body: 'A call can sit waiting or be active, so change `Call` from `State.Atomic` to `State.Compound` and give it `static states = States.make(() => [Idle, Live])`.\n\nTuple order does the work here. `States.make` picks the first child (`Idle`) as the initial state, so there is no separate `"Idle"` string to keep in sync. Look at `snapshot.configuration` now: `["", "Idle"]`. Both `Call` and `Idle` are active together, because a child state is never active without its parent.',
    },
    {
      ...model(oneWay, sources.call03, "Schema.TaggedStruct", "on(Connect", "accepts:"),
      title: "Connect an event to a transition",
      body: 'Now let\'s move from `Idle` to `Live`. Define `Connect` with `Schema.TaggedStruct("Connect", {})`, list it in `Statechart.make(Call, { accepts: Connect })`, and bind `const rules = Rules.of<typeof Call>()` so every rule on `Call` and its descendants typechecks targets and reads against this exact tree.\n\nPut `static rules = rules(this, ({ on }) => [on(Connect, Live)])` on `Idle`.\n\nClick `Connect` once in the live stage. The event is `Handled`, `Idle` exits, `Live` enters, the mic becomes active, and `seq` advances to `#2`. Now click `Connect` a second time. Nothing throws and nothing changes. Because only `Idle` handles `Connect` and the call is currently in `Live`, Motive returns `Refused` and leaves the sequence number parked at `#2`.',
      note,
    },
    {
      ...model(cycle, sources.call04, "Schema.TaggedUnion", "on(HangUp"),
      title: "Close the cycle",
      body: "A call that can never hang up is not much use. Switch from a single event struct to `CallEvent = Schema.TaggedUnion({ Connect: {}, HangUp: {} })`, destructure `const { Connect, HangUp } = CallEvent.cases`, pass `accepts: CallEvent`, and add `on(HangUp, Idle)` to `Live`.\n\nNow the call cycles cleanly between `Idle` and `Live`. Send `Connect`, then `HangUp`, and look at Evidence: each handled event records the exiting state, the entering state, and the next commit sequence.",
    },
    {
      ...model(withMute, sources.call05, "on(Mute", "class Muted"),
      title: "Mute the microphone",
      body: "Here is where flat state lists start to bite. Add `Mute` to `CallEvent`, add `Muted` as a sibling of `Live` in `Call.states`, and let `Live` move to `Muted` on `Mute`.\n\nTry it right now: click `Connect`, click `Mute`, and now try clicking `HangUp`.\n\nThe call is stuck. `HangUp` comes back `Refused`. Only `Live` handles `HangUp`, and the active state is now `Muted`, so a muted caller has no way to end the call.",
    },
    {
      ...model(repeated, sources.call06, "on(HangUp, Idle), on(Mute", "on(HangUp, Idle), on(Unmute,"),
      title: "Notice the duplicated rule",
      body: "Give `Muted` two rules. Add `on(Unmute, Live)` to turn the mic back on, and copy `on(HangUp, Idle)` from `Live` so a muted caller can hang up.\n\nTry it: hanging up works from both `Live` and `Muted`. That patches the bug today, but look at the source pane. The exact same `on(HangUp, Idle)` rule is sitting in two classes. As soon as hanging up needs to save a call summary, clear state, or trigger cleanup, you have to keep both copies in lockstep, and copy it again the day you add `OnHold` or `Reconnecting`.",
    },
    {
      ...model(nested, sources.call07, "on(Connect, Connected)", "class Connected", "[Live, Muted]"),
      title: "Group Live and Muted inside Connected",
      body: 'Both `Live` and `Muted` are ways of being on a call. Put that relationship straight into the state tree: wrap `Live` and `Muted` inside a new compound state `Connected` (`static states = States.make(() => [Live, Muted])`), update `Call.states` to `[Idle, Connected]`, and point `Idle`\'s `Connect` rule at `Connected`.\n\nSend `Connect` and watch `snapshot.configuration` become `["", "Connected", "Connected.Live"]`. Targeting `Connected` enters `Connected` and its first child `Live` in a single atomic step. Both `HangUp` rules are still on the leaves for a moment so you can see the structural refactor cleanly on its own.',
    },
    {
      ...model(CallChart, sources.call08, "class Connected", "on(HangUp, Idle)"),
      title: "Move HangUp to Connected",
      body: "Now move `on(HangUp, Idle)` onto `Connected` and delete it from `Live` and `Muted`.\n\nLook how clean each class is now. `Live` owns `Mute`. `Muted` owns `Unmute`. `Connected` owns `HangUp` for every active child inside it.\n\nRun the exact sequence that broke before: click `Connect`, click `Mute`, and click `HangUp` without unmuting first. Motive checks `Muted` first, finds no `HangUp` rule there, walks up to `Connected`, and runs `Connected`'s transition. Both `Muted` and `Connected` exit in one step, and the call returns to `Idle`.",
    },
    {
      ...registration(9, "CallChart.toLayer()"),
      title: "Register the state machine",
      body: "Up to now we have been poking the state machine inside a pure simulator to verify its rules. Now let's register `CallChart` on a real Effect engine, address two separate live calls at once, and run the actual program.\n\n`CallChart` is an immutable compiled definition: it holds schemas and rules, never live call state. To run it on an engine, turn it into an Effect `Layer` with `export const CallLive = CallChart.toLayer()`.\n\nBecause `CallChart` mounts no timers, activities, or retries, `toLayer()` takes no handler object at all. Providing `CallLive` with `StatechartEngine.layerMemory` registers the `Call` rules once and starts zero instances.\n\nRead `standup-call` with `snapshot` before starting it. The read fails with `InstanceNotStarted` and leaves the call unborn.\n\nNow send `Connect`. Since `Call` declares no input, `yield* standup.send.Connect()` starts the instance in `Idle` at `#1` and handles `Connect` at `#2`. If a state machine requires input, a send before startup returns `NotStarted`. Pass the input to `start` first.",
    },
    {
      ...registration(10, "Statechart.id", "yield* CallChart.client", 'Statechart.id("support-call")'),
      title: "Address a specific instance",
      body: 'Inside `Effect.gen`, yield `const makeCall = yield* CallChart.client`, then call `makeCall(Statechart.id("standup-call"))` and `makeCall(Statechart.id("support-call"))`.\n\nCalling `makeCall(...)` is synchronous and allocates only an addressed client handle bound to one validated root ID. Every ID runs as a completely independent instance of the same registered state machine, with its own active states and commit sequence.\n\nClick `Close scope & reset` to begin with two fresh IDs. Both `standup-call` and `support-call` are wired to the same live `StatechartEngine.layerMemory`. Start, connect, and mute `standup-call`. Start and connect `support-call`. Now press `HangUp` on `standup-call`: `standup-call` returns to `Idle`, while `support-call` stays in `Connected.Live` with its mic active and its sequence number untouched.',
    },
    {
      ...registration(11, "standup.start()", "standup.send.Connect", "Effect.log"),
      title: "Start, send, and read snapshots",
      body: 'Each client handle gives you typed Effect operations:\n\n- `yield* standup.start()` commits birth at `#1` (`["", "Idle"]`) and returns `{ outcome: "Started", position }`. Calling `start()` again on the same ID returns `{ outcome: "AlreadyStarted", position }` at the current sequence without resetting the call.\n- `yield* standup.send.Connect()` sends the event through the engine and returns `{ outcome: "Handled", position }` or `{ outcome: "Refused" }`.\n- `yield* standup.snapshot` reads the latest committed snapshot (`configuration`, `seq`, `_tag`, and `snapshot.at(...)`).\n\nEvery event listed in `accepts` shows up as a typed method under `call.send`: `Connect()`, `Mute()`, `Unmute()`, and `HangUp()`.\n\nClick through the controls on either call and watch the live `Effect.log` stream below capture real timestamps, outcomes, and configurations directly from the running memory engine.',
    },
    {
      ...registration(12, "Layer.provideMerge", "Effect.provide", "NodeRuntime.runMain"),
      title: "Run the program in Node",
      body: "Wire the full Effect program together:\n\n1. Combine `CallLive` and `StatechartEngine.layerMemory` with `Layer.provideMerge`.\n2. Provide that layer to `program` and wrap the run in `Effect.scoped` so closing the scope shuts down the memory engine cleanly.\n3. Pass `main` to `NodeRuntime.runMain(main)` to execute it in Node.\n\nClick `Run program` in the live switchboard to execute that exact `program` Effect on a fresh scoped `StatechartEngine.layerMemory` with a real `Logger.make` layer capturing `Effect.log`. After it finishes, the live scoped switchboard stays open at that committed state so you can keep sending real commands to `standup-call` or `support-call`, or click `Close scope & reset` to tear down the engine and run again.",
    },
  ],
  proseSections: [
    {
      id: "run-locally",
      heading: "Run the voice call locally",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Copy `call.ts` from step 12 (or [open it in Playground](/playground?example=call-12)) into an ESM project, install the pinned packages, and run it with Node 24.12 or later:",
        },
        {
          _tag: "Code",
          language: "bash",
          code: "pnpm add @radiantops/motive@0.1.3 effect@4.2.1 @effect/platform-node@4.2.1\nnode call.ts",
        },
        {
          _tag: "Paragraph",
          text: 'The log prints `standup-call` starting in `["", "Idle"]` and handling `Connect`, then `standup-call` handling `HangUp` from `Connected.Muted` back to `["", "Idle"]`, while `support-call` remains active in `["", "Connected", "Connected.Live"]`.',
        },
      ],
    },
    {
      id: "keep-source-style-clean",
      heading: "Check your state machine with motive-lint",
      blocks: [
        {
          _tag: "Paragraph",
          text: "TypeScript reports `MissingSelf` at the state class declaration if you omit its `Self` type parameter. When you assemble the state machine with `Statechart.make`, TypeScript checks the tree for structural errors such as duplicate sibling tags. `@radiantops/motive-lint` catches style drift across files: declaring events before states and `Statechart.make`, ordering parent states before children, returning a namesake root class inside `Component.make`, matching class names to state tags, avoiding `Root` and `Region` suffixes, and omitting redundant `readonly` modifiers on static declarations.",
        },
        {
          _tag: "Code",
          language: "bash",
          code: "pnpm add -D @radiantops/motive-lint@0.1.3\npnpm exec motive-lint call.ts",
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
