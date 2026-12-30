import { wall, outbox } from "../../demos/atomicPublication/Explorables.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { OrderChart as first } from "./charts/order01.js"
import { OrderChart as second } from "./charts/order02.js"
import { OrderChart as third } from "./charts/order03.js"
import { sources } from "./sources.js"

const prefix = "macrosteps-and-atomic-publication"
const { lesson } = defineLesson({
  id: "understand/" + prefix,
  title: "Atomic Publication and Rollback",
  examplePrefix: prefix,
  pageLayout: "reference",
  beats: [],
  exercises: [],
  deck: "State transitions, exit/transition/entry updates, and data changes commit together, or roll back completely if any action fails.",
  summary:
    "Confirm an order with atomic field and audit updates, then trigger UpdateTargetMustRemainActive to observe a full fold rollback.",
  keywords: ["order", "atomicity", "rollback", "commit wall", "outbox", "redelivery", "idempotencyKey"],
  symbols: ["exit", ".update", "entry", ".emit", "ops.redriveOutbox"],
  diagnostics: [
    "UpdateTargetMustRemainActive",
    "SchemaError",
    "StepDefect",
    "MicrostepLimitExceeded",
    "ChildArmingDefect",
    "ChartNotRegistered",
    "CheckpointIncompatible",
    "StorageError",
  ],
  proseSections: [
    {
      id: "beat-1",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'When you send `ConfirmOrder` to an order state machine, several small things happen in a row. `Reviewing` exits and appends `"exit"` to `Order.audit`. Maybe it also calls `.emit(ReviewExited)`. The transition itself writes `orderId: "A17"`, appends `"transition"`, and calls `.emit(OrderConfirmed)`. Then `Confirmed` enters, appends `"entry"`, and arms a `DispatchDeadline` timer.',
        },
        {
          _tag: "Paragraph",
          text: 'If you wrote that as ordinary async code against a database and an event bus, a subscriber could easily catch the state machine halfway through: seeing `Confirmed` while `orderId` is still `"pending"`, or receiving the `OrderConfirmed` webhook even though the entry step threw right afterward.',
        },
        {
          _tag: "Paragraph",
          id: "beat-2",
          text: "Motive avoids that by putting a hard wall between **deciding a step** and **publishing a step**.",
        },
        {
          _tag: "Paragraph",
          text: "During the decision, the kernel (`Kernel.step`) builds a private, synchronous scratchpad for that single macrostep. It copies the active state map (`{ ...before.data }`), opens a local internal queue for `.raise(...)` and completions, opens a local `Workset` for timers, activities, and child state machines, and opens an empty `plan` array for outbound intents (`Emit`, `Send`, `Start`, `Stop`, `Release`, `Settle`). Nothing in the live state machine, subscriber stream, or database moves while the fold runs.",
        },
        {
          _tag: "Paragraph",
          text: "If `ConfirmOrder` finishes cleanly, Motive freezes the whole scratchpad into snapshot `#2` and publishes everything together in one commit:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                '`Confirmed` is active, `Order.orderId` is `"A17"`, and `Order.audit` is `["exit", "transition", "entry"]` in the exact same snapshot.',
            },
            {
              detail:
                "`changes` subscribers receive a single frame for `#2`, never an intermediate frame for `exit` alone.",
            },
            {
              detail:
                "The outbound `plan` (`ReviewExited`, `OrderConfirmed`, and the `DispatchDeadline` timer) becomes real only alongside that commit.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If anything throws before that commit lands, Motive drops the entire scratchpad on the floor.",
        },
        {
          _tag: "Code",
          filename: "order-wall.ts",
          language: "ts",
          code: `import { Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Rush = Schema.TaggedStruct("Rush", {})
export const ConfirmOrder = Schema.TaggedStruct("ConfirmOrder", { orderId: Schema.String })
const ReviewExited = Schema.TaggedStruct("ReviewExited", { orderId: Schema.String })
const OrderConfirmed = Schema.TaggedStruct("OrderConfirmed", { orderId: Schema.String })
const DispatchDeadline = Timer.relative("DispatchDeadline")
const rules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.NonEmptyString.pipe(Schema.withConstructorDefault(Effect.succeed("pending"))),
  audit: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Checks, Confirmed])
}

class Checks extends State.Parallel<Checks>()("Checks") {
  static states = States.make(() => [Reviewing, Stock])
}

class Reviewing extends State.Atomic<Reviewing>()("Reviewing") {
  static rules = rules(this, ({ exit, on }) => [
    exit()
      .update(Order, ({ target }) => ({ audit: [...target.audit, "exit"] }))
      .emit(
        ReviewExited,
        Query.gen(function* () {
          return { orderId: (yield* Order).orderId }
        }),
      ),
    on(Rush, Confirmed),
    on(ConfirmOrder, Confirmed)
      .update(Order, ({ event, target }) => ({
        orderId: Schema.decodeSync(Schema.NonEmptyString)(event.orderId),
        audit: [...target.audit, "transition"],
      }))
      .emit(OrderConfirmed, ({ event }) => ({ orderId: event.orderId })),
  ])
}

export class Stock extends State.Atomic<Stock>()("Stock", {
  held: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
}) {
  static rules = rules(this, ({ on }) => [on(Rush).update(Stock, () => ({ held: true }))])
}

class Confirmed extends State.Atomic<Confirmed>()("Confirmed") {
  static rules = rules(this, ({ entry, arm, on }) => [
    entry().update(Order, ({ target }) => ({ audit: [...target.audit, "entry"] })),
    arm(DispatchDeadline),
    on(DispatchDeadline.Done),
  ])
}

export const OrderWallChart = Statechart.make(Order, { accepts: [ConfirmOrder, Rush] })`,
          foldLabel: "OrderWallChart",
        },
      ],
    },
    {
      id: "rollback",
      heading: "Why a failing action wipes earlier exit writes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The easiest way to see the commit wall in action is with a parallel state where sibling regions react to the same event.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose `Order` has a parallel `Checks` state running `Reviewing` and `Stock` side by side:",
        },
        {
          _tag: "List",
          items: [
            {
              detail:
                '`Reviewing` has an `exit()` rule that appends `"exit"` to `Order.audit` and emits `ReviewExited`.',
            },
            {
              detail:
                "`Reviewing` handles `Rush` by transitioning to `Confirmed` (which exits all of `Checks`, including `Reviewing` and `Stock`).",
            },
            {
              detail:
                "`Stock` also handles `Rush` with a targetless rule: `on(Rush).update(Stock, () => ({ held: true }))`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Each rule passes TypeScript and `Statechart.make` assembly on its own. Looking at `Stock` in isolation, a targetless rule keeps `Stock` active, so patching `Stock` looks fine. Looking at `Reviewing` in isolation, exiting `Checks` to enter `Confirmed` also looks fine.",
        },
        {
          _tag: "Paragraph",
          text: "Now send `Rush` while `Checks` (`Reviewing` and `Stock`) is active. Here is what happens on the left side of the commit wall (the private scratchpad) versus the right side (the committed snapshot and outbox):",
        },
        wall,
        {
          _tag: "Table",
          headers: ["Phase in the fold", "Proposed fold (scratchpad)", "Committed snapshot and outbox"],
          rows: [
            [
              "Selection",
              "Both edges win. `Reviewing` exits `Checks`; `Stock`'s rule is targetless, so its exit set is empty and does not conflict with `Reviewing`.",
              'Still `#1` (`Checks.Reviewing`, `Checks.Stock`), `orderId: "pending"`, `audit: []`, `held: false`. Outbox: empty.',
            ],
            [
              "Exit (`Reviewing` departs)",
              '`exit()` runs on the scratchpad. `Order.audit` becomes `["exit"]`. `emit(ReviewExited)` is appended to the scratch `plan`.',
              "Still `#1`, `audit: []`. Outbox: empty (`ReviewExited` is not published yet).",
            ],
            [
              "Transition (`Reviewing`, then `Stock`)",
              "`Stock` runs `.update(Stock, () => ({ held: true }))`. The kernel checks whether `Stock` is in the microstep's `exits` set. It is, so the kernel throws `UpdateTargetMustRemainActive`.",
              "Still `#1`. Fold aborts immediately.",
            ],
            [
              "Rollback",
              "Entire scratchpad (`data`, `queue`, `workset`, `plan`) is discarded. `Confirmed` `entry()` never runs. `DispatchDeadline` never arms.",
              "Snapshot stays pinned at `#1`. `Order.audit` is still `[]`. `Stock.held` is still `false`. Outbox has zero rows (`ReviewExited` never fires). Zero `changes` frames emitted.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: 'Look at that `exit()` line again, because it is the part people get tripped up by if they are used to imperative callbacks. `Reviewing`\'s `exit()` rule **did** execute during the fold, and it **did** write `"exit"` and stage `ReviewExited` into the scratchpad. When `Stock`\'s update failed one phase later, Motive did not leave `"exit"` sitting in `Order.audit` and did not fire `ReviewExited`. Because nothing crosses the commit wall until the whole macrostep settles, the earlier exit writes vanish along with the failing update.',
        },
        {
          _tag: "Paragraph",
          text: 'And right after `Rush` fails, the state machine is still healthy at `#1`. Send `ConfirmOrder({ orderId: "A17" })` next and all of `exit -> transition -> entry` plus `orderId: "A17"`, `ReviewExited`, `OrderConfirmed`, and `DispatchDeadline` commit together at `#2`.',
        },
        {
          _tag: "Paragraph",
          text: "(Quick note on fixing `Stock` in real code: move the field up to `Order` so the targetless rule patches a retained ancestor, or coordinate the exit so `Stock` is not updated while its enclosing parallel state leaves. See [.update](/docs/actions/update) for the compile-time and assembly rules on patch targets.)",
        },
      ],
    },
    {
      id: "pre-commit-aborts",
      heading: "Other failures that roll back before the commit wall",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`UpdateTargetMustRemainActive` is only one way a step can abort before commit. Any failure during the synchronous fold or during pre-commit preparation triggers the exact same full rollback:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Schema or producer failure:",
              detail:
                '`.update(...)` or an entry producer returns data that fails an Effect Schema refinement (for example, `ConfirmOrder({ orderId: "" })` against `Schema.NonEmptyString`), or a guard returns a non-boolean (`GuardMustReturnBoolean`) or throws.',
            },
            {
              lead: "Runaway internal drain:",
              detail:
                "an `always` loop, mutual `.raise(...)` ping-pong, or oscillating `.each` family crosses the 256-microstep limit (`MicrostepLimitExceeded`). See [Macrosteps and Microsteps](/docs/understand/macrostep) for how microstep draining works.",
            },
            {
              lead: "Child arming or missing registration:",
              detail:
                "entering a state that spawns a child with invalid input (`ChildArmingDefect`) or spawns an unregistered child state machine (`ChartNotRegistered`) before commit.",
            },
            {
              lead: "Pre-commit preparation failure:",
              detail:
                'a timer deadline binding throws, an `.acknowledge(...)` evidence value fails to encode, an emit payload fails to encode, or durable storage fails before the transaction commits (`StorageError` with `phase: "BeforeCommit"`, or `CheckpointIncompatible` with `phase: "BeforeCommit"`).',
            },
          ],
        },
        { _tag: "Paragraph", text: "What happens next depends on **who triggered the step**:" },
        {
          _tag: "List",
          items: [
            {
              lead: "Caller send (`client.send.*` or `engine.send`):",
              detail:
                'in `Simulator`, `send(...)` returns `Result.fail(...)` (the `Violation` or `SchemaError`) and the simulator branch stays at `#1`. On `StatechartEngine` (Memory and Cluster), an awaited send fails with `StepDefect` (`phase: "Decision"`, with `law` set when a kernel law failed, or `ChildArmingDefect` / `ChartNotRegistered` / `StorageError`), rolls back the step, and leaves the state machine running at `#1` for the next command.',
            },
            {
              lead: "Engine-driven step (a timer firing, an Activity outcome, or a child outcome/emit):",
              detail:
                "there is no waiting caller to hand `StepDefect` back to, and silently dropping the timer or outcome would lose work. Motive still rolls back the broken fold (never committing a partial snapshot), then parks the root instance (or escalates from a child so its parent can supervise it) with the held stimulus attached so an operator can inspect the incident and redrive or interrupt it. See [Incidents and Parking](/docs/operations/incidents-and-parking) for the operator flow.",
            },
          ],
        },
      ],
    },
    {
      id: "post-commit-failure",
      heading: "Crossing the commit wall: in-step rollback vs. post-commit failure",
      blocks: [
        {
          _tag: "Paragraph",
          text: "This is the clearest line to keep straight when building with Motive: **once a commit succeeds, Motive never rolls that snapshot back.**",
        },
        {
          _tag: "Paragraph",
          text: "In `StatechartEngine.layerMemory`, committing installs the new frozen head, records the timeline entry and command receipt without yielding, and reserves the `plan` duties to run asynchronously afterward. On Cluster SQL, `Checkpoint.write` commits the new head checkpoint, step row, `duties` outbox rows, and command receipt inside one database transaction.",
        },
        outbox,
        {
          _tag: "Paragraph",
          text: "Everything that happens *after* that commit is a **post-commit failure**, and it behaves completely differently from an in-step rollback:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Emit handler or webhook fails:",
              detail:
                'suppose `#2` (`Confirmed`, `orderId: "A17"`) commits with `OrderConfirmed` in the outbox. After commit, the `OrderConfirmed` emit handler calls your fulfillment webhook and gets HTTP 500. Snapshot `#2` does **not** roll back. `Order` stays `Confirmed`, `orderId` stays `"A17"`, and the caller\'s `send.ConfirmOrder` still returned `Handled`. Only the outbound emit duty retries according to the `redelivery` policy (default 10 attempts with exponential backoff `200ms * 2^index` capped at 30 seconds). Every retry carries the same `stamp` (`{ seq: 2, actionIndex }`) and the same `idempotencyKey`, with `redelivery` advancing from `"fresh"` to `"reclaimed"` (or `"redriven"` on manual redrive).',
              points: [
                '*Memory vs. Cluster SQL note*: in Memory, once an outbound emit exhausts its retry budget, the engine logs `"Outbound delivery exhausted"` and drops the duty (`redriveOutbox` is a no-op in Memory). On Cluster SQL, the exhausted row stays in the `duties` table, shows up in `outboxPending`, and can be replayed later with `StatechartOps.redriveOutbox(chartName, instanceId, rowIds?)`.',
              ],
            },
            {
              lead: "An armed Activity or child state machine fails:",
              detail:
                "`DispatchDeadline`, a `ChargeCard` Activity, or a spawned child starts *after* `#2` commits. If `ChargeCard` fails, `#2` does not rewind to `#1`. Instead, the failure arrives later as a brand new macrostep (`#3`) on the Activity's `Error` or `Defect` channel, where your rules decide how to recover.",
            },
            {
              lead: "Reply lost or undecodable after commit:",
              detail:
                'on Cluster SQL, the database transaction can commit `#2` cleanly and then lose the connection before the reply reaches the caller (`StorageError` with `phase: "AfterCommit"`), or hit a release mismatch decoding the reply (`CheckpointIncompatible` with `phase: "Reply"`). Either way, `#2` is already saved. Never assume the command did not run. Retry only with the original command `PrimaryKey` and payload within the receipt window so the engine returns the saved receipt instead of confirming the order a second time.',
            },
          ],
        },
        {
          _tag: "Code",
          filename: "order-delivery.ts",
          language: "ts",
          code: `import { StatechartEngine } from "@radiantops/motive"
import { Effect } from "effect"
import { OrderWallChart } from "./order-wall.js"

export const bind = (deliver: (key: string) => Effect.Effect<void>) =>
  OrderWallChart.toLayer(
    {
      timers: { DispatchDeadline: () => "15 minutes" },
      emits: { OrderConfirmed: ({ idempotencyKey }) => deliver(idempotencyKey) },
    },
    { redelivery: { maxAttempts: 4, schedule: () => 1000 } },
  )

// Cluster SQL
export const redrive = (instanceId: string, rowIds: readonly string[]) =>
  Effect.gen(function* () {
    const ops = yield* StatechartEngine.StatechartOps
    yield* ops.redriveOutbox(OrderWallChart.name, instanceId, rowIds)
  })`,
        },
        { _tag: "Paragraph", text: "Here is the side-by-side comparison:" },
        {
          _tag: "Table",
          headers: [
            "Question",
            "In-step rollback (before commit wall)",
            "Post-commit failure (after commit wall)",
          ],
          rows: [
            [
              "Examples",
              "Parallel `UpdateTargetMustRemainActive`, schema refinement failure, throwing guard/producer, `MicrostepLimitExceeded`, `ChildArmingDefect`, timer resolution failure, `StorageError (BeforeCommit)`",
              "Emit handler throws or HTTP 500, Activity or child fails after starting, lost network reply (`StorageError (AfterCommit)`), reply codec mismatch (`CheckpointIncompatible (Reply)`)",
            ],
            [
              "Committed snapshot",
              "Unchanged (`#1` stands, sequence does not advance)",
              "Committed head `#2` stands permanently; never unwound",
            ],
            [
              "Outbox, emits, sends, timers",
              "Zero published or armed",
              "Committed duties stand; outbound emits and settlements retry with stable `idempotencyKey`",
            ],
            [
              "Caller result on awaited `send`",
              "Fails (`StepDefect`, `ChildArmingDefect`, `StorageError (BeforeCommit)`), or `Result.fail` in `Simulator`",
              "Already returned `Handled` (or `AfterCommit` / `Reply` error if only the reply failed)",
            ],
            [
              "Recovery path",
              "Fix the input or rule and send again (or redrive if an engine-driven step parked the root)",
              "Outbox retries automatically; on Cluster SQL, inspect `outboxPending` and call `redriveOutbox`; for lost replies, retry with the same `PrimaryKey`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "That split is also why you should **never run network I/O, database writes, or external API calls inside guards, transition callbacks, `exit()`, or `entry()`**. If a later action in the same macrostep fails and rolls back the fold, Motive can discard its scratchpad in memory, but it cannot un-send an HTTP request you already fired from a callback. Put external work behind `.emit(...)`, `.send(...)`, `invoke(...)`, or `arm(...)` so it only ever runs on the post-commit side of the wall.",
        },
      ],
    },
    {
      id: "diagnostics",
      heading: "Diagnostic and engine-phase reference",
      blocks: [
        {
          _tag: "Table",
          headers: ["Error or surface", "Phase", "What happened and what survived"],
          rows: [
            [
              "`UpdateTargetMustRemainActive`",
              'Fold (`StepDefect { phase: "Decision", law: "UpdateTargetMustRemainActive" }`)',
              "A targetless parallel peer tried to `.update(...)` a state exiting in the same microstep (or a single edge updated a state it exits, caught earlier at typecheck/assembly). Full rollback; `#1` stands and zero intents publish.",
            ],
            [
              "`SchemaError` / `InvalidStatePatch` / `GuardMustReturnBoolean`",
              'Fold (`StepDefect { phase: "Decision" }`)',
              "A patch, entry producer, or guard returned an invalid value. Full rollback; `#1` stands and zero intents publish.",
            ],
            [
              "`MicrostepLimitExceeded`",
              'Fold (`StepDefect { phase: "Decision", law: "MicrostepLimitExceeded" }`)',
              "Initial birth or a single external event exceeded 256 microsteps. Full rollback; `#1` stands.",
            ],
            [
              "`ChildArmingDefect` / `ChartNotRegistered`",
              "Fold or pre-commit prepare",
              "A newly spawned child's input failed schema validation or its state machine is not registered yet. Full rollback; register the child or fix the input and retry.",
            ],
            [
              '`StepDefect { phase: "Export" }`',
              "Post-commit read/export",
              "The step already committed in Memory, but lazily encoding a timeline/export payload failed later. Inspect codecs; `#2` is already committed.",
            ],
            [
              '`StorageError { phase: "BeforeCommit" }`',
              "Pre-commit storage",
              "Storage failed before the transaction committed. Nothing was saved.",
            ],
            [
              '`StorageError { phase: "AfterCommit" }`',
              "Post-commit storage or reply",
              "The step committed (or for `ReplyUnavailable`, outcome is unknown). Recover the receipt with the original command `PrimaryKey` before sending a new command.",
            ],
            [
              '`CheckpointIncompatible { phase: "BeforeCommit" | "Reply" }`',
              "Storage boundary",
              "`BeforeCommit` means nothing was saved. `Reply` means the step committed on another release and only decoding the reply failed; retry only with the original `PrimaryKey`.",
            ],
            [
              "Outbound emit handler error",
              "Post-commit duty",
              "Head `#2` stands. Engine retries with `redelivery` backoff (`fresh` -> `reclaimed`, up to `maxAttempts`, default 10). On Cluster SQL, exhausted rows remain in `outboxPending` for `StatechartOps.redriveOutbox`.",
            ],
          ],
        },
      ],
    },
  ],
})

export const publication: PublishedLesson = {
  lesson,
  examples: [
    {
      chart: first,
      sourceCode: sources.order01,
      title: "Single-commit state transition",
      summary: "Click `ConfirmOrder`: `Reviewing` exits and `Confirmed` enters in commit `#2`.",
    },
    {
      chart: second,
      sourceCode: sources.order02,
      title: "State and data update in the same snapshot",
      summary:
        'Click `ConfirmOrder`: `Confirmed` and `Order.orderId = "A17"` appear together at `#2`, so no reader ever sees `Confirmed` with a pending ID.',
    },
    {
      chart: third,
      sourceCode: sources.order03,
      title: "Action ordering and rollback on invalid .update()",
      summary:
        "Click `Rush` first: `Reviewing` exits `Checks` while `Stock` tries to update its own departing state, rolling back the entire fold (`UpdateTargetMustRemainActive`). Then click `ConfirmOrder` to see `exit → transition → entry` commit together.",
    },
  ].map(({ title, ...program }, i) => ({
    ...program,
    id: prefix + "-0" + (i + 1),
    lessonId: lesson.id,
    lessonAnchor: "beat-" + (i + 1),
    title: lesson.title + " · " + title,
    filename: prefix + ".ts",
    mode: "browser",
  })),
}
