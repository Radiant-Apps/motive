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
          text: 'When you send `ConfirmOrder` to an order state machine, several small things happen in a row. `Reviewing` exits and appends `"exit"` to `Order.audit`. It also calls `.emit(ReviewExited)`. The transition itself writes `orderId: "A17"`, appends `"transition"`, and calls `.emit(OrderConfirmed)`. Then `Confirmed` enters, appends `"entry"`, and arms a `DispatchDeadline` timer.',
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
          text: "If `ConfirmOrder` finishes cleanly, Motive publishes snapshot `#2` and its plan in one commit.",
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
          text: "If a guard or action throws during the fold, Motive discards the scratchpad.",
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
          text: "An [update](/docs/actions/update) can fail even when its rule passes type checking and assembly.",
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
          text: "On its own, the targetless rule would keep `Stock` active. Together, the rules exit `Stock` and try to update it in the same microstep. To keep the write, move the field to a retained ancestor such as `Order` and update that ancestor instead.",
        },
        {
          _tag: "Paragraph",
          text: "Compare the three sends below. With `Rush`, the exit rule stages `ReviewExited` before the update to `Stock` fails. With an empty order ID, the schema check fails at the same phase. In both cases the audit stays empty and the staged emit never reaches the outbox.",
        },
        wall,
        {
          _tag: "Paragraph",
          text: "Why do both rules win on `Rush`? The targetless rule on `Stock` has an empty exit set, so it does not conflict with the rule on `Reviewing` during selection.",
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
                "a spawned child receives invalid input or its state machine is missing from the engine registry.",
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
                "In the simulator, `send(...)` returns a failed `Result` and leaves the original branch intact. An awaited engine send reports the fault to its caller. For a failed fold, the existing instance keeps its previous sequence and can accept another command. The diagnostic table below shows how the engines report these failures.",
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
          text: "The engine resolves timer deadlines and runs producers before commit. It installs the new head and reserves the resulting work together. In Memory this happens without yielding. On Cluster SQL, the engine saves the head, retained step history and `duties` rows in one transaction.",
        },
        {
          _tag: "Paragraph",
          text: "Send `ConfirmOrder` with the webhook set to fail. Then switch it to healthy and step the next retry. The webhook gets another attempt while the order stays at `#2`.",
        },
        outbox,
        {
          _tag: "Paragraph",
          text: "The caller receives `Handled` for the order. An HTTP 500 after that commit affects only delivery. Each attempt carries the same `stamp` and `idempotencyKey`, so the receiver can recognize a duplicate even if its first response was lost.",
        },
        {
          _tag: "Paragraph",
          text: "This `ConfirmOrder` has no `PrimaryKey`, so the lab has no replayable command receipt. Only a keyed, handled command stores one alongside the commit. To replay it, send the original key and matching encoded content before the receipt expires. The emit’s `idempotencyKey` cannot recover a command reply.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "If delivery keeps failing,",
              detail:
                'the lab allows four attempts, one second apart. The default `redelivery` policy allows ten, with exponential backoff from 200 ms to 30 seconds. The first attempt is `"fresh"`, automatic retries are `"reclaimed"`, and a manual redrive is `"redriven"`.',
              points: [
                "Memory logs the exhaustion and drops the duty. On Cluster SQL, find the exhausted row in `outboxPending`, fix the handler and pass an explicit, nonempty list of row IDs to `StatechartOps.redriveOutbox`. Omitting `rowIds` only nudges pending duties.",
              ],
            },
            {
              lead: "If an Activity fails,",
              detail:
                "the engine can retry a modeled failure before delivering it to the Activity’s `Error` channel. An unhandled defect can park the root. A failure does not guarantee a new commit at `#3`. Redriving a parked Activity can run the handler again, so make its external writes safe to repeat.",
            },
            {
              lead: "If the reply goes missing,",
              detail:
                'inspect the saved state before retrying. A `StorageError` with `phase: "Unknown"` or with `phase: "AfterCommit"` and `operation: "ReplyUnavailable"` can leave the outcome uncertain. Do not blindly resend an unkeyed command.',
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
export const redrive = (instanceId: string, rowIds: readonly [string, ...string[]]) =>
  Effect.gen(function* () {
    const ops = yield* StatechartEngine.StatechartOps
    yield* ops.redriveOutbox(OrderWallChart.name, instanceId, rowIds)
  })`,
        },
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
              "An existing instance keeps its sequence. A failed birth leaves no committed head.",
              "Commit `#2` stands. Later steps can advance the head.",
            ],
            [
              "Outbox, emits, sends, timers",
              "Zero published or armed",
              "Emit retries keep their `idempotencyKey`. Resource settlement retries carry the original `commit.id` and `order`.",
            ],
            [
              "Caller result on awaited `send`",
              "Fails (`StepDefect`, `ChildArmingDefect`, `StorageError (BeforeCommit)`), or `Result.fail` in `Simulator`",
              "A failed webhook leaves `Handled` intact. A lost reply can leave the caller uncertain.",
            ],
            [
              "Recovery path",
              "Fix the input or rule and send again (or redrive if an engine-driven step parked the root)",
              "For exhausted Cluster deliveries, redrive specific row IDs. For lost replies, check the saved state and any unexpired command receipt.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Keep external I/O in delivery or Activity handlers. Guards, action producers and timer deadline bindings run **before commit**. If a later action fails, Motive can discard the proposed snapshot and plan, but it cannot undo an HTTP request made inside a callback.",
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
              'Fold · `StepDefect` with `phase: "Decision"`',
              "A rule tried to update a departing state. Memory copies the raw `Violation` tag into `law`. Cluster can report the protected fold as `StepDefect` without `law`. Neither engine publishes the step.",
            ],
            [
              "`SchemaError`, `InvalidStatePatch`, `GuardMustReturnBoolean`",
              "Fold · decision",
              "A producer, patch or guard failed validation. The prior snapshot stands and no intents publish.",
            ],
            [
              "`MicrostepLimitExceeded`",
              "Fold · internal drain",
              "The fold exceeded 256 microsteps. Birth itself proposes `#1`, so a failed initial drain leaves no committed head. An existing instance keeps its previous sequence.",
            ],
            [
              "`ChildArmingDefect`, `ChartNotRegistered`",
              "Fold or preparation",
              "Memory maps invalid child input to `ChildArmingDefect`. Cluster can surface `StepDefect` without `law`. For `ChartNotRegistered`, register the missing child state machine before retrying.",
            ],
            [
              '`StepDefect` with `phase: "Export"`',
              "Post-commit read/export",
              "Memory committed the step. Check the codec used to encode the timeline or export.",
            ],
            ["`StorageError`", '`"BeforeCommit"`', "This attempt did not commit."],
            [
              "`StorageError`",
              '`"AfterCommit"` or `"Unknown"`',
              "`AfterCommit` means the change was saved except when the operation is `ReplyUnavailable`. In that case or for `Unknown`, inspect the saved state before deciding whether to retry.",
            ],
            [
              "`CheckpointIncompatible`",
              '`"BeforeCommit"` or `"Reply"`',
              "`BeforeCommit` means this attempt did not commit. For `Reply`, the change was saved but the current release could not decode the reply.",
            ],
            [
              "Outbound emit handler error",
              "Post-commit duty",
              "The head stands. After automatic retries run out, Cluster SQL retains the exhausted row. Pass its ID in `rowIds` to reopen it.",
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
        'Replace `"Example"` with `"A17"` in `orderId`, then click `ConfirmOrder`. `Confirmed` and `Order.orderId = "A17"` appear together at `#2`.',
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
