import { deployGateExplorable } from "../../demos/DeployGateExplorable.js"
import { defineLesson } from "../authoring.js"
import { sources } from "./sources.js"

export const introduction = defineLesson({
  id: "understand/introduction",
  title: "Introduction",
  examplePrefix: "introduction",
  pageLayout: "reference",
  deck: "Build one compiled state machine definition, run two independent instances on one engine, read typed state data with `snapshot.at(...)`, and compare immutable snapshots side by side.",
  summary:
    "Start with a minimal `DeployGate` state machine to see how compiled definitions, independent engine instances (`Started` vs. `AlreadyStarted`), state-owned Effect schemas, `.update()`, and immutable snapshots fit together.",
  opening: [
    "Before you add nested states, typestate queries, or durable activities, it helps to see the smallest working Motive state machine end to end. Everything in the library builds on four pieces: one compiled definition, independently addressed instances on an engine, typed fields owned by states, and immutable snapshots returned on every commit.",
  ],
  keywords: ["DeployGate", "SetMode", "instance", "snapshot", "StartAck", "update"],
  symbols: [
    "State.Atomic",
    "Statechart.make",
    "Statechart.id",
    "StatechartEngine.layerMemory",
    "StartAck",
    "Rules.of",
    "snapshot.at",
    "Simulator.make",
  ],
  diagnostics: [],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "one-definition",
      heading: "One compiled definition, zero running state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Start with one `State.Atomic` class (`DeployGate`), one event schema (`SetMode`), and one rule table (`Rules.of<typeof DeployGate>()`). Passing `DeployGate` to `Statechart.make` compiles the state tree, Effect `Schema` definitions, accepted commands, and transition rules into an immutable value. It holds no current fields, starts zero instances, and allocates no mutable runtime state.",
        },
        {
          _tag: "Code",
          filename: "deploy-gate.ts",
          language: "ts",
          expand: true,
          code: sources.deployGate,
          caption:
            "`DeployGateChart` compiles one atomic state with two schema-backed fields, one targetless update rule, and one public command.",
        },
        {
          _tag: "Paragraph",
          text: "Two small details in those twenty lines carry through every Motive state machine:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "State-owned Effect schemas:",
              detail:
                "`mode` and `reason` live on `DeployGate`, not on an untyped context bag. Giving both fields `Schema.withConstructorDefault` lets `start()` create an instance with no arguments; drop a default and `Statechart.make` requires an `input` schema and `init` tuple at compile time.",
            },
            {
              lead: "Explicit public commands (`accepts`):",
              detail:
                "Omit `accepts` (or pass `[]`) and every listener stays private, reachable only from internal `.raise()` actions or activity sends. Listing `accepts: [SetMode]` opens `SetMode` as an external command while anything unlisted fails admission.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The rule `on(SetMode).update(DeployGate, ...)` is targetless: it stays inside `DeployGate` without exiting and re-entering it. If you wrote `on(SetMode)` without `.update(...)`, the engine would still accept `SetMode` and advance the sequence number while leaving `mode` and `reason` untouched. Adding `.update(DeployGate, ...)` patches only the returned fields and validates the merged state against `DeployGate`'s schema before committing.",
        },
      ],
    },
    {
      id: "instances-and-snapshots",
      heading: "Two instances, idempotent start, and immutable snapshots",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Registering `DeployGateChart.toLayer()` on `StatechartEngine.layerMemory` installs the compiled definition once. From `yield* DeployGateChart.client`, you bind addressed handles for `"billing"` and `"search"` and call `start()` on each. Below, both services are running on one real memory engine, and `Saved billing` pins the exact snapshot returned when `"billing"` started at `#1`.',
        },
        deployGateExplorable,
        {
          _tag: "Paragraph",
          text: "Try clicking `Start billing again`, then `Freeze billing`, then `Start billing again` once more. Four runtime guarantees show up directly in the three panels:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Idempotent `start()`:",
              detail:
                'The first `billing.start()` commits `#1` and returns `{ outcome: "Started", position }`. Repeating `billing.start()` returns `{ outcome: "AlreadyStarted", position }` at `"billing"`\'s current sequence number without resetting `mode`, `reason`, or `seq`, even after `"billing"` has moved to `#2` or `#3`. Retries and concurrent startup calls are safe by default.',
            },
            {
              lead: "Independent instances on one engine:",
              detail:
                '`Statechart.id("billing")` and `Statechart.id("search")` share the same compiled definition and engine layer with zero shared runtime state. Freezing `"billing"` advances `"billing"` to `#2` while `"search"` stays `"open"` at `#1`, and moving `"search"` to `"canary"` leaves `"billing"` untouched.',
            },
            {
              lead: "Typed reads with `snapshot.at(DeployGate)`:",
              detail:
                "Every snapshot exposes `snapshot.at(StateClass)`, returning `Option.some(state)` when that state is active and `Option.none()` when it is not. Reading `snapshot.at(DeployGate)` gives you the decoded `DeployGate` instance (`mode` and `reason`) directly, with no casts and no separate read model.",
            },
            {
              lead: "Immutable snapshots:",
              detail:
                "Each committed step produces a new frozen `Snapshot` value. Keeping a reference to `savedBilling` from `#1` lets you compare `#1` against `billing` at `#2` (`savedBilling !== currentBilling`) and against `search` at `#1` without cloning anything.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "run-memory.ts",
          language: "ts",
          expand: false,
          code: `import { Statechart } from "@radiantops/motive"
import { Effect, Option } from "effect"
import { DeployGate, DeployGateChart, live } from "./deploy-gate.js"

export const program = Effect.gen(function* () {
  const makeGate = yield* DeployGateChart.client
  const billing = makeGate(Statechart.id("billing"))
  const search = makeGate(Statechart.id("search"))

  const first = yield* billing.start() // { outcome: "Started", position: { ..., seq: 1 } }
  const repeat = yield* billing.start() // { outcome: "AlreadyStarted", position: { ..., seq: 1 } }
  yield* search.start()

  const savedBilling = yield* billing.snapshot
  yield* billing.send.SetMode({ mode: "frozen", reason: "Incident #412" })

  const billingNow = yield* billing.snapshot
  const searchNow = yield* search.snapshot

  const read = (snapshot: typeof savedBilling) => Option.getOrThrow(snapshot.at(DeployGate))

  return {
    first: first.outcome,
    repeat: repeat.outcome,
    sameObject: savedBilling === billingNow, // false
    savedBilling: { seq: savedBilling.seq, mode: read(savedBilling).mode },
    billingNow: { seq: billingNow.seq, mode: read(billingNow).mode },
    searchNow: { seq: searchNow.seq, mode: read(searchNow).mode },
  }
}).pipe(Effect.provide(live), Effect.scoped)`,
          caption:
            'Running `"billing"` and `"search"` on one `StatechartEngine.layerMemory` engine and comparing three snapshots via `snapshot.at(DeployGate)`.',
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Pure synchronous tests with Simulator",
          text: "When you only want to test transition logic and state updates without wiring an engine layer or a `Scope`, use `Simulator.make`. Each `send(...)` returns a new `Simulator` value while leaving the previous simulator and its `snapshot` untouched, so you can branch or compare commits synchronously.",
        },
        {
          _tag: "Code",
          filename: "simulate-gate.ts",
          language: "ts",
          expand: false,
          code: `import { Simulator } from "@radiantops/motive"
import { Effect, Option, Result } from "effect"
import { DeployGate, DeployGateChart, SetMode } from "./deploy-gate.js"

export const simulate = Effect.gen(function* () {
  const billing = yield* Simulator.make(DeployGateChart, { name: "billing" })
  const search = yield* Simulator.make(DeployGateChart, { name: "search" })
  const saved = billing.snapshot

  const next = Result.getOrThrow(
    billing.send(SetMode.make({ mode: "frozen", reason: "Incident #412" })),
  )

  return {
    savedMode: Option.getOrThrow(saved.at(DeployGate)).mode, // "open" (#1)
    nextMode: Option.getOrThrow(next.snapshot.at(DeployGate)).mode, // "frozen" (#2)
    searchMode: Option.getOrThrow(search.snapshot.at(DeployGate)).mode, // "open" (#1)
  }
})`,
        },
      ],
    },
    {
      id: "positions-and-statuses",
      heading: "Sequence numbers and snapshot statuses",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Sequence numbers (`snapshot.seq`) belong to a single `(chartName, instanceId)` pair. Birth commits `#1`, and `seq` increments only when a step commits. A repeated `start()`, a `Refused` command, or a malformed event leaves `seq` where it is.",
        },
        {
          _tag: "Paragraph",
          text: "Every snapshot carries a `_tag` status describing where the instance is in its lifecycle:",
        },
        {
          _tag: "Table",
          headers: ["Status", "Meaning"],
          rows: [
            ["`Running`", "Active and accepting events."],
            [
              "`Done`",
              "Settled through a `State.Done` root or direct child of a compound root; carries `snapshot.value`.",
            ],
            ["`Error`", "Settled through a `State.Error` modeled failure; carries `snapshot.cause`."],
            [
              "`Escalated`",
              "Terminated by an `.escalate()` rule or an unhandled activity or child defect; carries `snapshot.cause`.",
            ],
            ["`Interrupted`", "Stopped externally via `client.interrupt`."],
            ["`Cancelled`", "Stopped because an enclosing parent state machine exited its spawn site."],
          ],
        },
        {
          _tag: "Paragraph",
          text: "From here, read [Core Concepts](/docs/understand/core-concepts) for the overview of compound hierarchy, typestate queries, history, parallel regions, and durable work. To go deeper into unborn handles, `InputMismatch`, and multiple handles to the same ID, read [State Machines & Instances](/docs/state-modeling/chart-and-instance). For multi-state data and compile-time active proofs, see [Data & Facets](/docs/data-and-queries/data-and-facets) and [Query.gen](/docs/data-and-queries/query-gen). For terminal outcomes, see [Completion and Terminal Lifecycle](/docs/understand/completion-and-terminal-lifecycle).",
        },
      ],
    },
  ],
})
