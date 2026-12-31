import { positionPlate, rolloutTwinPlate } from "../../demos/introduction/plates.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"

const instancesCode = `import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
import { Active, RolloutChart } from "./rollout.js"

const Live = RolloutChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)

const program = Effect.gen(function* () {
  const rollout = yield* RolloutChart.client
  const web = rollout(Statechart.id("web"))
  const api = rollout(Statechart.id("api"))

  yield* web.start({ version: "2.4.0" })
  yield* api.start({ version: "1.9.2" })

  yield* web.send.SetTraffic({ percent: 50 })

  const webSnap = yield* web.snapshot // seq: 2, Active { version: "2.4.0", percent: 50 }
  const apiSnap = yield* api.snapshot // seq: 1, Active { version: "1.9.2", percent: 10 }
  return { web: webSnap.at(Active), api: apiSnap.at(Active) }
}).pipe(Effect.provide(Live))`

const birthCode = `const program = Effect.gen(function* () {
  const web = (yield* RolloutChart.client)(Statechart.id("web"))

  // Declared input requires explicit start before commands run.
  const early = yield* web.send.SetTraffic({ percent: 25 })
  // { _tag: "NotStarted", outcome: "NotStarted" }

  const first = yield* web.start({ version: "2.4.0" })
  // { outcome: "Started", position: { chart: "Rollout", instance: "web", seq: 1 } }

  const retry = yield* web.start({ version: "2.4.0" })
  // { outcome: "AlreadyStarted", position: { chart: "Rollout", instance: "web", seq: 1 } }

  // Different input for the same instance fails in the Effect error channel.
  const conflict = yield* Effect.flip(web.start({ version: "2.5.0" }))
  // InputMismatch { _tag: "InputMismatch", chartName: "Rollout", instanceId: "web" }

  return { early, first, retry, conflict }
})`

const rolloutCode = `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const Release = Schema.Struct({ version: Schema.NonEmptyString })
const SetTraffic = Schema.TaggedStruct("SetTraffic", { percent: Percent })
const Promote = Schema.TaggedStruct("Promote", {})
const Halt = Schema.TaggedStruct("Halt", { reason: Schema.NonEmptyString })

const rules = Rules.of<typeof Rollout>()

export class Rollout extends State.Compound<Rollout>()("Rollout") {
  static states = States.make(() => [Active, Promoted, Halted])
}

export class Active extends State.Atomic<Active>()("Active", {
  version: Schema.NonEmptyString,
  percent: Percent,
}) {
  static rules = rules(this, ({ on }) => [
    on(SetTraffic)
      .when(({ state, event }) => event.percent > state.percent)
      .update(Active, ({ event }) => ({ percent: event.percent })),
    on(Promote, Promoted, ({ state }) => ({ version: state.version })),
    on(Halt, Halted, ({ event }) => event.reason),
  ])
}

class Promoted extends State.Done<Promoted>()("Promoted", Release) {}
class Halted extends State.Error<Halted>()("Halted", Schema.NonEmptyString) {}

export const RolloutChart = Statechart.make(Rollout, {
  input: Release,
  accepts: [SetTraffic, Promote, Halt],
  init: ({ input }) => [new Active({ version: input.version, percent: 10 })],
})`

const { lesson } = defineLesson({
  id: "understand/introduction",
  title: "Introduction",
  examplePrefix: "introduction",
  pageLayout: "reference",
  deck: "How a single state machine definition hosts independent instances, handles idempotent birth, updates typed state fields in place, and advances sequence numbers.",
  summary:
    "Ground-floor mechanics of Motive: immutable definitions versus isolated instances addressed by Statechart.id, idempotent start outcomes, Schema-backed state fields and .update(...), and monotonic Snapshot sequence numbers and statuses.",
  keywords: [
    "state machine",
    "definition",
    "instance",
    "Statechart.id",
    "start",
    "idempotent",
    "update",
    "snapshot",
    "sequence number",
    "status",
  ],
  symbols: [
    "State.Compound",
    "State.Atomic",
    "State.Done",
    "State.Error",
    "Rules.of",
    "Statechart.make",
    "Statechart.id",
    "Statechart.RootInstanceId",
    "StatechartEngine.layerMemory",
    "Snapshot",
  ],
  diagnostics: [],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "definition-and-instances",
      heading: "One definition, independent instances",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A Motive state machine starts as plain immutable data. Calling `Statechart.make` assembles your state classes, Schemas, and rules into a definition with no timers, sockets, or memory attached; registering that definition on an engine lets it host any number of isolated instances addressed by `Statechart.id(...)`.",
        },
        rolloutTwinPlate,
        {
          _tag: "Paragraph",
          text: "Bind the definition to an engine through an Effect `Layer`, then ask `RolloutChart.client` for handles to individual instances. Each handle shares the compiled rules and Schemas while keeping its own active states, field values, and sequence counter completely separate.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "instances.ts",
          expand: true,
          code: instancesCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Immutable definition:",
              detail:
                "`RolloutChart` holds topology, Schemas, and rules as pure data, so sharing one definition across many instances or engines never leaks mutable state between them.",
            },
            {
              lead: "Branded root IDs:",
              detail:
                '`Statechart.id("web")` validates and brands a root address, rejecting empty strings, NUL bytes, and the reserved `child-` prefix. Decode untrusted IDs with `Statechart.RootInstanceId`.',
            },
            {
              lead: "Swappable runtime layers:",
              detail:
                "Replacing `StatechartEngine.layerMemory` with a browser SharedWorker or Effect Cluster Layer runs the exact same definition and client calls without changing state or rule code.",
            },
          ],
        },
      ],
    },
    {
      id: "birth-and-start",
      heading: "Birth and idempotent start",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Calling `rollout(Statechart.id("web"))` only constructs a typed client handle; it does not create an instance or touch storage. When a state machine declares an `input` Schema, birth is explicit: you call `start(input)` to run `init` and commit snapshot `#1`.',
        },
        {
          _tag: "Paragraph",
          text: "Because callers retry across timeouts and restarts, `start(...)` is idempotent on the canonical encoded input. Calling it again with equal input succeeds with `AlreadyStarted` at the current position, while sending different input for the same ID fails in the Effect error channel with `InputMismatch`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "birth.ts",
          expand: true,
          code: birthCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Started:",
              detail:
                'First birth ran `init`, validated every initial state against its Schema, and committed step `#1` (`{ outcome: "Started", position }`).',
            },
            {
              lead: "AlreadyStarted:",
              detail:
                "The instance was already born with equal encoded input (ignoring object key order). Nothing runs again, and `start` returns the instance's current `position`.",
            },
            {
              lead: "InputMismatch:",
              detail:
                "The instance was already born with different input. `start` fails with `InputMismatch` without disclosing either payload or changing state.",
            },
            {
              lead: "NotStarted:",
              detail:
                'Sending an awaited command before `start(...)` on a machine with declared `input` returns `{ _tag: "NotStarted", outcome: "NotStarted" }` and leaves the machine unborn. Pre-birth reads (`snapshot`, `read`, `changes`) fail with `InstanceNotStarted` across every engine, and `{ discard: true }` sends fail with `InstanceNotStarted` on the memory and browser engines (Effect Cluster admits the fire-and-forget handoff and drops it asynchronously when the runner sees the instance is unborn).',
            },
          ],
        },
      ],
    },
    {
      id: "typed-data-and-updates",
      heading: "Typed state data and in-place updates",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every state class is an Effect `Schema.TaggedClass`, so fields live on the exact state where they are valid instead of as nullable properties on a shared record. In `Rollout`, `version` and `percent` exist only while `Active` is running. Moving to `Promoted` drops `percent` and stores the release struct on `value`, while `Halted` stores the halt reason on `error`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "rollout.ts",
          expand: true,
          code: rolloutCode,
        },
        {
          _tag: "Paragraph",
          text: "Listing events in `accepts` defines the public command surface exposed on `client.send`; omitting `accepts` keeps every listener private to internal raises. On `Active`, `on(SetTraffic)` patches `percent` with `.update(Active, ...)` instead of targeting `Active` again, so the state stays active across traffic bumps.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "In-place updates preserve lifetime:",
              detail:
                "`.update(State, ...)` patches declared fields on a retained state without running exit or entry actions and without resetting timers or work mounted there. Use a self-target with `.reenter()` only when you want a fresh lifetime.",
            },
            {
              lead: "Schema-checked before commit:",
              detail:
                "Motive merges your patch with the existing state fields and constructs a frozen instance through the state's Schema. If the merged value fails validation, the step aborts with `StepDefect` and nothing commits.",
            },
            {
              lead: "Guards run before actions:",
              detail:
                "Placing `.when(...)` ahead of `.update(...)` lets `SetTraffic` refuse backward steps cleanly. Valid commands whose guard returns `false` return `Refused` instead of failing.",
            },
          ],
        },
      ],
    },
    {
      id: "read-the-position",
      heading: "Sequence numbers and snapshot statuses",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every committed step produces an immutable `Snapshot` stamped with a monotonic `seq` number and a status tag (`snapshot._tag`). Birth is always `#1`, and each committed macrostep increments `seq` by one.",
        },
        positionPlate,
        {
          _tag: "Paragraph",
          text: "Anything that does not commit leaves `seq` untouched. A `Refused` command, a `NotStarted` reply, a `MalformedEvent`, or a rolled-back `.update(...)` changes neither state nor sequence number. Once an instance reaches any terminal status, further awaited sends fail with `InstanceEnded` and `seq` stops advancing.",
        },
        {
          _tag: "Table",
          headers: ["Status (`_tag`)", "When it happens", "What the snapshot carries"],
          rows: [
            [
              "`Running`",
              "Root is active and unsettled; commands and work can continue.",
              "Active states and fields via `snapshot.at(State)`",
            ],
            [
              "`Done`",
              "Root entered a `State.Done` child (or every region of a `State.Parallel` root settled).",
              "`snapshot.value` holding the typed result",
            ],
            [
              "`Error`",
              "Root entered a `State.Error` child.",
              "`snapshot.cause` holding the modeled failure",
            ],
            [
              "`Escalated`",
              "An unhandled defect or `.escalate()` terminated the machine.",
              "`snapshot.cause` holding the boundary or defect failure",
            ],
            [
              "`Interrupted`",
              "Stopped externally via `client.interrupt` (even before birth, at `#1`).",
              "Retained configuration (empty if interrupted before birth)",
            ],
            [
              "`Cancelled`",
              "A child machine stopped because its parent state exited.",
              "Retained configuration at cancellation",
            ],
          ],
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
              "Full mental model: trees, history, queries, and Views",
              "[Core Concepts](/docs/understand/concepts)",
            ],
            [
              "Build a multi-state voice call step by step",
              "[Getting Started](/docs/start/getting-started)",
            ],
            [
              "Fast tour of rules, timers, Activities, and outcomes",
              "[Crash Course](/docs/start/crash-course)",
            ],
            [
              "Selection order, guards, raises, and atomic commits",
              "[Macrosteps and Microsteps](/docs/understand/macrostep)",
            ],
            [
              "State classes, seeds, input schemas, and instance identity",
              "[State Machines & Instances](/docs/state-modeling/chart-and-instance)",
            ],
            [
              "Snapshots, change streams, timelines, and causal positions",
              "[Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline)",
            ],
          ],
        },
      ],
    },
  ],
})

export const introduction: PublishedLesson = {
  lesson,
  examples: [],
}
