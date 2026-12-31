import { callPlate, hierarchyPlate } from "../demos/getting-started/plates.js"
import { defineLesson, type PublishedLesson } from "./authoring.js"

const flatCallCode = `import { Rules, State, States } from "@radiantops/motive"
import { Schema } from "effect"

const Dial = Schema.TaggedStruct("Dial", {})
const Answer = Schema.TaggedStruct("Answer", {})
const Mute = Schema.TaggedStruct("Mute", {})
const Unmute = Schema.TaggedStruct("Unmute", {})
const HangUp = Schema.TaggedStruct("HangUp", {})
const rules = Rules.of<typeof Call>()

class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Ringing, Live, Muted, Ended])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Dial, Ringing)])
}
class Ringing extends State.Atomic<Ringing>()("Ringing") {
  static rules = rules(this, ({ on }) => [on(Answer, Live)])
}
class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted), on(HangUp, Ended)])
}
class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live), on(HangUp, Ended)])
}
class Ended extends State.Done<Ended>()("Ended") {}`

const compoundCallCode = `const rules = Rules.of<typeof Call>()

export class Call extends State.Compound<Call>()("Call") {
  static states = States.make(() => [Idle, Ringing, Connected, Ended])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Dial, Ringing)])
}
class Ringing extends State.Atomic<Ringing>()("Ringing") {
  static rules = rules(this, ({ on }) => [on(Answer, Connected)])
}
export class Connected extends State.Compound<Connected>()("Connected") {
  static states = States.make(() => [Live, Muted])
  static rules = rules(this, ({ on }) => [on(HangUp, Ended)])
}
class Live extends State.Atomic<Live>()("Live") {
  static rules = rules(this, ({ on }) => [on(Mute, Muted)])
}
class Muted extends State.Atomic<Muted>()("Muted") {
  static rules = rules(this, ({ on }) => [on(Unmute, Live)])
}
class Ended extends State.Done<Ended>()("Ended") {}`

const assembleAndDriveCode = `export const CallChart = Statechart.make(Call, {
  accepts: [Dial, Answer, Mute, Unmute, HangUp],
})

const CallLayer = CallChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)

const program = Effect.gen(function* () {
  const call = (yield* CallChart.client)(Statechart.id("call-1"))
  yield* call.start()

  yield* call.send.Dial()
  const refused = yield* call.send.Mute() // { _tag: "Refused", outcome: "Refused" }
  yield* call.send.Answer()
  yield* call.send.Mute()

  const snap = yield* call.snapshot
  const inConnected = Snapshot.isStateActive(snap, Connected) // true

  yield* call.send.HangUp()
  const ended = yield* call.snapshot // ended._tag === "Done", ended.seq === 5
  return { refused, inConnected, ended }
})`

const installAndRunShell = `# Requires Node 24.12+
pnpm add @radiantops/motive effect
# Or with npm:
# npm install @radiantops/motive effect

node main.ts
# Snapshot #4 Running [Call, Connected, Connected.Muted]
# Snapshot #5 Done [Call, Ended]`

const runLocallyCode = `import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
import { CallChart } from "./call.ts"

const CallLayer = CallChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)

const program = Effect.gen(function* () {
  const call = (yield* CallChart.client)(Statechart.id("call-1"))
  yield* call.start()
  yield* call.send.Dial()
  yield* call.send.Answer()
  yield* call.send.Mute()
  console.log((yield* call.snapshot).toString())
  yield* call.send.HangUp()
  console.log((yield* call.snapshot).toString())
})

await Effect.runPromise(program.pipe(Effect.provide(CallLayer)))`

const motiveLintShell = `pnpm add -D @radiantops/motive-lint

# Check style rules (group order, topology preorder, class/tag matching)
pnpm exec motive-lint call.ts
# Or run without a local install:
# npx @radiantops/motive-lint call.ts

# Apply safe style rewrites and check for unreachable or shadowed rules
pnpm exec motive-lint --fix --unsourced-listeners --shadowed-handlers call.ts`

const { lesson } = defineLesson({
  id: "start/getting-started",
  title: "Getting Started",
  examplePrefix: "call",
  pageLayout: "reference",
  deck: "Model a voice call in TypeScript with compound states, shared parent rules, and an in-memory Effect engine.",
  summary:
    "Build a voice call state machine step by step: start with flat states, lift shared HangUp behavior into a Connected compound state, assemble and drive an instance on StatechartEngine.layerMemory, run it locally in Node, and check source style with motive-lint.",
  keywords: [
    "getting started",
    "voice call",
    "state machine",
    "compound state",
    "Rules.of",
    "Statechart.make",
    "layerMemory",
    "motive-lint",
  ],
  symbols: [
    "State.Compound",
    "State.Atomic",
    "State.Done",
    "States.make",
    "Rules.of",
    "Statechart.make",
    "Statechart.id",
    "StatechartEngine.layerMemory",
    "Snapshot.isStateActive",
  ],
  diagnostics: [],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "voice-call-states",
      heading: "Model a voice call",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A voice call moves through five obvious states: `Idle`, `Ringing`, `Live`, `Muted`, and `Ended`. Both `Live` and `Muted` need to handle `HangUp` and end the call.",
        },
        callPlate,
        {
          _tag: "Paragraph",
          text: "If you declare all five leaves directly under `Call`, each event is an Effect `Schema.TaggedStruct` and `Rules.of<typeof Call>()` binds every state's rule table to the root tree. Notice that `on(HangUp, Ended)` has to appear twice.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "flat-call.ts",
          expand: true,
          code: flatCallCode,
        },
      ],
    },
    {
      id: "compound-connected",
      heading: "Lift shared rules into a compound state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Repeating `on(HangUp, Ended)` in two leaves looks minor until you add a third connected state like `OnHold` or `Reconnecting`. Every new leaf now has to remember the same exit rule, and missing it once leaves a call that cannot hang up.",
        },
        hierarchyPlate,
        {
          _tag: "Paragraph",
          text: "Lift `Live` and `Muted` into a `State.Compound` called `Connected`, then declare `on(HangUp, Ended)` once on `Connected`. Answering the call now targets `Connected`, which enters its first child `Live` automatically.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "call.ts",
          expand: true,
          code: compoundCallCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Tuple order picks the default child:",
              detail:
                "`States.make(() => [Live, Muted])` makes `Live` index `0`, so targeting `Connected` enters `Connected` and `Live` together without extra wiring.",
            },
            {
              lead: "Events walk from the active leaf upward:",
              detail:
                "`Live` handles `Mute`, `Muted` handles `Unmute`, and any unhandled event bubbles to `Connected`, where one `on(HangUp, Ended)` rule covers every child inside it.",
            },
            {
              lead: "Terminal states settle the machine:",
              detail:
                '`State.Done` marks `Ended` as final, so reaching it flips `snapshot._tag` to `"Done"` and stops later commands from reopening a finished call.',
            },
          ],
        },
      ],
    },
    {
      id: "assemble-and-drive",
      heading: "Assemble, register, and send commands",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Pass the root class to `Statechart.make` and list the public commands in `accepts`. Register the assembled definition on `StatechartEngine.layerMemory`, address an instance with `Statechart.id("call-1")`, call `start()`, and send typed commands through `call.send`.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "drive.ts",
          expand: true,
          code: assembleAndDriveCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Public commands stay explicit:",
              detail:
                "Only events listed in `accepts` appear on `call.send`. Any other listener stays internal to `.raise(...)` or Activities so external callers cannot forge internal transitions.",
            },
            {
              lead: "Instance IDs are checked:",
              detail:
                '`Statechart.id("call-1")` returns a branded `RootInstanceId`. Passing a raw string fails typechecking, and untrusted input decodes through `Statechart.RootInstanceId`.',
            },
            {
              lead: "Refusal leaves state untouched:",
              detail:
                'Sending `Mute` while `Ringing` returns `{ outcome: "Refused" }` without advancing `snapshot.seq`. Sending any command after `Ended` fails with `InstanceEnded`.',
            },
          ],
        },
      ],
    },
    {
      id: "run-locally",
      heading: "Run the voice call locally",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Install `@radiantops/motive` and `effect` in a project running Node 24.12 or newer, which executes TypeScript files directly. Put the events, states, and `export const CallChart` in `call.ts`, then run `main.ts` with `Effect.runPromise`.",
        },
        {
          _tag: "Code",
          language: "bash",
          filename: "terminal",
          expand: true,
          code: installAndRunShell,
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "main.ts",
          expand: true,
          code: runLocallyCode,
        },
      ],
    },
    {
      id: "keep-source-style-clean",
      heading: "Check your state machine with motive-lint",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`@radiantops/motive-lint` ships a `motive-lint` CLI and Oxlint presets (`recommended`, `application`, and `migration`) that keep state machine files readable as they grow. It checks group order (events, rules, states, assembly), root-first topology preorder, class-to-tag matching, and redundant `readonly` modifiers on declaration statics.",
        },
        {
          _tag: "Paragraph",
          text: "The voice call above already follows those rules. Run the CLI directly on your files, pass `--fix` for safe rewrites that never alter runtime behavior or saved tags, and opt into `--unsourced-listeners`, `--shadowed-handlers`, or `--unconditional-self-loops` when you want extra rule audits.",
        },
        {
          _tag: "Code",
          language: "bash",
          filename: "terminal",
          expand: true,
          code: motiveLintShell,
        },
      ],
    },
    {
      id: "next-steps",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            [
              "Fast tour of rules, Activities, timers, and outcomes",
              "[Crash Course](/docs/start/crash-course)",
            ],
            [
              "States as schemas, atomic macrosteps, Views, and Resources",
              "[Core Concepts](/docs/understand/concepts)",
            ],
            [
              "Nested parents, initial children, and re-entry",
              "[Compound States](/docs/state-modeling/compound-states)",
            ],
            [
              "Typed reads, optional siblings, and perspectives",
              "[Typestate Queries](/docs/data-and-queries/query-option)",
            ],
            [
              "Memory, browser SharedWorker, and durable Cluster engines",
              "[Choose an Engine](/docs/run-and-observe/choose-an-engine)",
            ],
            [
              "Style rules, Oxlint presets, and safe codemod fixes",
              "[Chart Style & Linting](/docs/lint/overview)",
            ],
          ],
        },
      ],
    },
  ],
})

export const call: PublishedLesson = {
  lesson,
  examples: [],
}
