import { birthBoundaryCutaway, gateInstancesPlate } from "../../demos/chart-and-instance/plates.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"

const accessGateCode = `import { Effect, Schema } from "effect"
import { Query, Rules, State, Statechart, States } from "@radiantops/motive"

export const SwipeBadge = Schema.TaggedStruct("SwipeBadge", {
  badgeId: Schema.NonEmptyString,
  level: Schema.Int,
})
export const Latch = Schema.TaggedStruct("Latch", {})
export const Decommission = Schema.TaggedStruct("Decommission", {
  reason: Schema.NonEmptyString,
})

// Internal event: listened to by Secured, omitted from accepts.
const ClearBolt = Schema.TaggedStruct("ClearBolt", {
  badgeId: Schema.NonEmptyString,
})

const rules = Rules.of<typeof AccessGate>()

export class AccessGate extends State.Compound<AccessGate>()("AccessGate", {
  zone: Schema.NonEmptyString,
  minLevel: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
  openCount: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Secured, Unlocked, Decommissioned])
  static rules = rules(this, ({ on }) => [
    on(Decommission, Decommissioned, ({ state, event }) => ({
      zone: state.zone,
      openCount: state.openCount,
      reason: event.reason,
    })),
  ])
}

export class Secured extends State.Atomic<Secured>()("Secured") {
  static rules = rules(this, ({ on }) => [
    on(SwipeBadge)
      .when(({ event }) =>
        Query.gen(function* () {
          return event.level >= (yield* AccessGate).minLevel
        }),
      )
      .raise(ClearBolt, ({ event }) => ({ badgeId: event.badgeId })),
    on(ClearBolt, Unlocked, ({ event }) => ({ badgeId: event.badgeId })).update(
      AccessGate,
      ({ target }) => ({ openCount: target.openCount + 1 }),
    ),
  ])
}

export class Unlocked extends State.Atomic<Unlocked>()("Unlocked", {
  badgeId: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [on(Latch, Secured)])
}

export class Decommissioned extends State.Done<Decommissioned>()(
  "Decommissioned",
  Schema.Struct({
    zone: Schema.NonEmptyString,
    openCount: Schema.Int,
    reason: Schema.NonEmptyString,
  }),
) {}

export const AccessGateChart = Statechart.make(AccessGate, {
  input: Schema.Struct({
    zone: Schema.NonEmptyString,
    minLevel: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
  }),
  accepts: [SwipeBadge, Latch, Decommission],
  init: ({ input }) => [
    new AccessGate({ zone: input.zone, minLevel: input.minLevel }),
  ],
})`

const turnstileCode = `import { Schema } from "effect"
import { Rules, State, Statechart, States } from "@radiantops/motive"

const Push = Schema.TaggedStruct("Push", {})
const Reset = Schema.TaggedStruct("Reset", {})

const rules = Rules.of<typeof Turnstile>()

class Turnstile extends State.Compound<Turnstile>()("Turnstile") {
  static states = States.make(() => [Locked, Open])
}
class Locked extends State.Atomic<Locked>()("Locked") {
  static rules = rules(this, ({ on }) => [on(Push, Open)])
}
class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [on(Reset, Locked)])
}

// No initially entered state requires arguments, so input and init are omitted.
export const TurnstileChart = Statechart.make(Turnstile, {
  accepts: [Push, Reset],
})

// Decode an untrusted ID at an HTTP, RPC, or CLI boundary.
export const decodeGateId = (raw: string) =>
  Schema.decodeUnknownEffect(Statechart.RootInstanceId)(raw)`

const runGatesCode = `import { Effect, Layer } from "effect"
import { Statechart, StatechartEngine } from "@radiantops/motive"
import { AccessGateChart } from "./access-gate.js"

const Live = AccessGateChart.toLayer().pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)

export const program = Effect.gen(function* () {
  const connect = yield* AccessGateChart.client
  const lobby = connect(Statechart.id("north-lobby"))
  const vault = connect(Statechart.id("server-room"))

  // State machines declaring input require explicit start(...) before commands.
  const beforeBirth = yield* lobby.send.SwipeBadge({
    badgeId: "A-104",
    level: 2,
  })
  // beforeBirth.outcome === "NotStarted"

  // Start two isolated instances from one registered definition.
  const started = yield* lobby.start({ zone: "Lobby" })
  // started.outcome === "Started", started.position.seq === 1
  const repeat = yield* lobby.start({ zone: "Lobby", minLevel: 1 })
  // repeat.outcome === "AlreadyStarted"

  yield* vault.start({ zone: "Vault", minLevel: 3 })

  // The same command succeeds on north-lobby and is refused on server-room.
  const lobbyAck = yield* lobby.send.SwipeBadge({
    badgeId: "A-104",
    level: 2,
  })
  // lobbyAck.outcome === "Handled" (Unlocked, openCount: 1, seq: 2)

  const vaultAck = yield* vault.send.SwipeBadge({
    badgeId: "A-104",
    level: 2,
  })
  // vaultAck.outcome === "Refused" (remains Secured, openCount: 0, seq: 1)

  return { beforeBirth, started, repeat, lobbyAck, vaultAck }
}).pipe(Effect.provide(Live))`

const namedGateCode = `import { Layer } from "effect"
import { Statechart, StatechartEngine } from "@radiantops/motive"
import { AccessGateChart } from "./access-gate.js"

export const ServiceGateChart = Statechart.named(AccessGateChart, "ServiceGate")

export const BuildingLive = Layer.mergeAll(
  AccessGateChart.toLayer(),
  ServiceGateChart.toLayer(),
).pipe(Layer.provideMerge(StatechartEngine.layerMemory))`

const { lesson } = defineLesson({
  id: "state-modeling/chart-and-instance",
  title: "State Machines & Instances",
  examplePrefix: "chart-and-instance",
  pageLayout: "reference",
  deck: "A state machine definition is immutable data with no runtime attached. Each running instance owns its own state, sequence number, and mailbox under a branded ID.",
  summary:
    "How Motive separates immutable state machine definitions (Statechart.make, Statechart.named) from isolated instances addressed by Statechart.id and Statechart.RootInstanceId, seeds initial state with init and constructor defaults, enforces idempotent start, distinguishes public accepts commands from private listeners, and registers a definition once across swappable engines.",
  keywords: [
    "state machine",
    "instance",
    "Statechart.make",
    "Statechart.named",
    "Statechart.id",
    "RootInstanceId",
    "init",
    "start",
    "AlreadyStarted",
    "InputMismatch",
    "NotStarted",
    "accepts",
    "toLayer",
    "layerMemory",
  ],
  symbols: [
    "Statechart.make",
    "Statechart.named",
    "Statechart.id",
    "Statechart.RootInstanceId",
    "Rules.of",
    "Schema.withConstructorDefault",
    "StatechartEngine.layerMemory",
    "AlreadyStarted",
    "InputMismatch",
    "InstanceNotStarted",
  ],
  diagnostics: [
    "InitRequiresInput",
    "InitiallyEnteredStatesNeedSeeds",
    "SeedMustBeInitiallyEntered",
    "DuplicateSeed",
    "AcceptedEventMustBelongToChart",
    "ChartRegistrationConflict",
    "InvalidStatechartIdentity",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "definition-and-instance",
      heading: "One definition, many isolated instances",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Calling `Statechart.make(AccessGate, ...)` assembles an immutable state machine definition. It holds state topology, Effect Schemas, transition rules, and the public command vocabulary, with zero runtime state inside it. No fiber starts, no storage opens, and no instance exists yet.",
        },
        gateInstancesPlate,
        {
          _tag: "Paragraph",
          text: "Every running door controller is an isolated instance of that definition. Two instances such as `north-lobby` and `server-room` share the same rules, yet each maintains its own active path, typed state fields, sequence counter, and serialized mailbox. Decommissioning one instance has no effect on any other.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "access-gate.ts",
          expand: true,
          code: accessGateCode,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Pure assembly and checks:",
              detail:
                "`Statechart.make` verifies state mounts, initial paths, seed coverage, and listener rules at assembly time. Replacing static properties on a state class afterward leaves the assembled definition unchanged.",
            },
            {
              lead: "Chart naming via root tag or `Statechart.named`:",
              detail:
                'By default, `chart.name` comes from the root state tag (`"AccessGate"`, up to 139 UTF-8 bytes, well-formed Unicode, no NUL or leading BOM). Use `Statechart.named(chart, "ServiceGate")` or `chart.pipe(Statechart.named("ServiceGate"))` to derive a distinct durable name while keeping all input, event, output, and handler types intact. Repeating the current name returns the same object; renaming a recursive member throws `NamedRecursiveChartRequiresGroupRebinding`.',
            },
            {
              lead: "Inferred result contracts:",
              detail:
                "Assembly derives `chart.output`, `chart.error`, `chart.boundaryError`, and `chart.result` directly from the terminal states and escaping work errors in the tree. Here, `Decommissioned` determines `AccessGateChart.output`.",
            },
          ],
        },
      ],
    },
    {
      id: "the-instance-owns-the-run",
      heading: "Identity, start, and birth seeding",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'An instance is addressed by the pair `(chart.name, instanceId)`. Bind a typed handle with `const gate = (yield* AccessGateChart.client)(Statechart.id("north-lobby"))`. Binding declares the state machine on the engine without checking whether the instance exists or starting it.',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Branded root IDs:",
              detail:
                'Raw strings fail the type check on `client(...)`. Use `Statechart.id("north-lobby")` for known literals (throws `InvalidStatechartIdentity` on bad input) and `Statechart.RootInstanceId` to decode untrusted strings at a boundary. Both reject empty strings, lone surrogates, leading BOM, NUL, the reserved `child-` prefix, and values exceeding 255 UTF-8 bytes.',
            },
            {
              lead: "Root vs component handles:",
              detail:
                "Passing a `RootInstanceId` returns a root client with `start(...)` and `interrupt`. General `InstanceId` values include engine-derived `child-...` IDs and grant a component client without root lifecycle controls.",
            },
            {
              lead: "Seeding initial paths with `init`:",
              detail:
                "`init({ input, instanceId })` is pure, receives decoded birth input, and returns a fixed tuple of exact state class instances (`[new AccessGate(...)]`, never plain objects). Seed only initially entered states, at most once each, covering every initially entered state that has required fields across every active region. Fields with `Schema.withConstructorDefault(...)` fill automatically (`openCount` defaults to `0`), and states needing no arguments (`Secured`) can be omitted.",
            },
            {
              lead: "When `init` is optional:",
              detail:
                "Omit `init` when no initially entered state needs arguments. Declaring `init` requires declaring `input` (even `Schema.Void` if `init` uses only `instanceId`); omitting `input` fails with `InitRequiresInput`. Snapshots do not keep a separate copy of birth `input`, so place any value needed later on a state during `init`.",
            },
          ],
        },
        birthBoundaryCutaway,
        {
          _tag: "Code",
          language: "ts",
          filename: "turnstile.ts",
          expand: true,
          code: turnstileCode,
        },
        {
          _tag: "Paragraph",
          text: "Any state machine that declares `input` (even `Schema.Void` or a struct whose fields all have defaults) requires an explicit `start(...)` call before commands can run. Calling `start` is idempotent for identical encoded birth input and rejects conflicting input without modifying the running instance.",
        },
        {
          _tag: "Table",
          headers: ["Call", "Result or failure", "Effect on instance"],
          rows: [
            [
              '`gate.start({ zone: "Lobby" })` on a new ID',
              '`{ outcome: "Started", position }`',
              "Runs `init`, commits sequence `1`, and activates initial states.",
            ],
            [
              '`gate.start({ zone: "Lobby", minLevel: 1 })` again',
              '`{ outcome: "AlreadyStarted", position }`',
              "Canonically equal encoded input (ignoring key order) returns the current position, even after `interrupt`.",
            ],
            [
              '`gate.start({ zone: "Vault", minLevel: 3 })` on same ID',
              "Fails with `InputMismatch`",
              "Leaves the running instance unchanged and discloses neither input.",
            ],
            [
              '`gate.start({ zone: "" })` with invalid fields',
              "Fails with `MalformedInput`",
              "Rejected before engine admission; instance stays unborn.",
            ],
            [
              "`gate.send.SwipeBadge(...)` before `start(...)`",
              '`{ _tag: "NotStarted", outcome: "NotStarted" }`',
              "No birth occurs. `{ discard: true }` sends and reads (`snapshot`, `read`, `changes`) fail with `InstanceNotStarted`.",
            ],
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Inputless state machines and birth",
          text: "When a state machine omits `input` entirely (like `TurnstileChart`), `start()` takes no arguments. An awaited `send` to an unborn inputless instance can start it implicitly, whereas reading `snapshot`, `read`, or `changes` before birth still fails with `InstanceNotStarted`.",
        },
      ],
    },
    {
      id: "public-and-private-events",
      heading: "Public commands and private listeners",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Listening for an event inside a state rule does not expose it as a public command. `accepts` selects the exact subset of listened events that appear on `client.send` and pass external engine admission. Omitting `accepts` makes every listener private while internal `.raise(...)` transitions continue to work.",
        },
        {
          _tag: "Paragraph",
          text: "In `AccessGate`, `Secured` listens for both `SwipeBadge` and `ClearBolt`, but only `SwipeBadge` appears in `accepts`. An external caller must present a badge that passes the `minLevel` guard so the machine itself raises `ClearBolt`. Submitting `ClearBolt` directly to the engine cannot bypass the guard.",
        },
        {
          _tag: "Table",
          headers: ["Command submitted", "Outcome", "Behavior"],
          rows: [
            [
              "`SwipeBadge` with `level >= minLevel` while `Secured`",
              '`{ _tag: "Handled", outcome: "Handled", position }`',
              "Raises `ClearBolt`, enters `Unlocked`, increments `openCount`, and commits one macrostep.",
            ],
            [
              "`SwipeBadge` with `level < minLevel`, or `Latch` while `Secured`",
              '`{ _tag: "Refused", outcome: "Refused" }`',
              "Valid command with no enabled rule; sequence number and state remain unchanged.",
            ],
            [
              "`SwipeBadge` with empty `badgeId`",
              "Fails with `MalformedEvent`",
              "Rejected during schema validation before any rule runs.",
            ],
            [
              "Private `ClearBolt` or unknown tag at the raw engine boundary",
              "Fails with `EventTagMustBelongToChartAlphabet`",
              "Rejected at admission; private listeners are absent from `client.send`.",
            ],
            [
              "Any command after `Decommissioned` or `interrupt`",
              "Fails with `InstanceEnded`",
              "Carries terminal `status` (`done`, `error`, `escalated`, `interrupted`, or `cancelled`).",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Assembly enforces consistency in both directions: listing an event in `accepts` that no state listens for fails with `AcceptedEventMustBelongToChart`, and repeating an address fails with `DuplicateAcceptedEvent`. `accepts` flattens nested arrays, namespaces, and tagged unions while checking exact Schema identity at each address.",
        },
      ],
    },
    {
      id: "register-once-run-anywhere",
      heading: "Register once, host isolated instances",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Install a state machine definition once on an engine with `AccessGateChart.toLayer()`. When a machine mounts timers, Activities, or emit handlers, pass the handler record or an infallible setup Effect to `toLayer(handlers, options)` so every instance activation acquires scoped bindings cleanly. One registration serves any number of isolated instances.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "run-gates.ts",
          expand: true,
          code: runGatesCode,
        },
        {
          _tag: "Paragraph",
          text: "Swapping `StatechartEngine.layerMemory` for a browser SharedWorker engine (`@radiantops/motive-browser`) or a durable Effect Cluster engine (`@radiantops/motive-cluster` with `@radiantops/motive-storage`) leaves the `AccessGateChart` definition and all client code unchanged. Use `StatechartEngine.layerMemoryWith({ timelineRetention, development, maximumDynamicOccurrencesPerInstance })` when tuning in-memory retention or the per-instance dynamic occurrence cap (default `4096`).",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "building-live.ts",
          expand: true,
          code: namedGateCode,
        },
        {
          _tag: "Paragraph",
          text: "An engine binds one definition per registered name. Registering a different state machine under an already claimed name fails with `ChartRegistrationConflict`. Derive a distinct name with `Statechart.named` whenever two modules share a root tag or one definition needs separate durable populations on the same engine.",
        },
      ],
    },
    {
      id: "where-to-read-next",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            [
              "Leaf states, typed fields, and lifetime boundaries",
              "[Atomic States](/docs/state-modeling/atomic-states)",
            ],
            [
              "Nested children, initial paths, and shared parent rules",
              "[Compound States](/docs/state-modeling/compound-states)",
            ],
            [
              "Independent regions active at the same time",
              "[Parallel States](/docs/state-modeling/parallel-states)",
            ],
            [
              "State fields, constructor defaults, and facets",
              "[Data & Facets](/docs/data-and-queries/data-and-facets)",
            ],
            [
              "Event schemas, namespaces, and tagged payloads",
              "[Event Schemas](/docs/events-and-transitions/event-schemas)",
            ],
            ["Internal events and run-to-completion macrosteps", "[.raise](/docs/actions/raise)"],
            [
              "Reading snapshots, streaming changes, and paging timelines",
              "[Client Reads & Timeline](/docs/run-and-observe/client-reads-and-timeline)",
            ],
            [
              "Memory, browser SharedWorker, and durable Effect Cluster",
              "[Choose an Engine](/docs/run-and-observe/choose-an-engine)",
            ],
            ["Compile-time, assembly, and runtime diagnostics", "[Diagnostics](/docs/understand/laws)"],
          ],
        },
      ],
    },
  ],
})

export const chartAndInstance: PublishedLesson = {
  lesson,
  examples: [],
}
