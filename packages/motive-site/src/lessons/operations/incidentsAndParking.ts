import { recovery, supervision } from "../../demos/IncidentsExplorables.js"
import { defineLesson } from "../authoring.js"

export const incidentsAndParking = defineLesson({
  id: "operations/incidents-and-parking",
  title: "Incidents & Parking",
  pageLayout: "hub",
  examplePrefix: "incidents-and-parking",
  deck: "How Motive separates modeled failures, post-commit outbox retries, and unhandled defects, why only roots park, and how to inspect and recover a parked state machine.",
  summary:
    "Trace child defect escalation vs. on(Child.Defect) supervision, inspect Engine.Incident records while InstanceParked blocks ordinary reads and commands, follow how held deliveries drain, and recover safely with StatechartOps and expectedIncidentId.",
  keywords: [
    "incidents",
    "parking",
    "supervision",
    "Child.Defect",
    "InstanceParked",
    "ParkIncidentConflict",
    "StatechartOps",
    "redriveParked",
    "interruptParked",
    "redriveOutbox",
    "held deliveries",
    "redaction",
  ],
  symbols: [
    "StatechartEngine.StatechartOps",
    "StatechartEngine.Incident",
    "StatechartEngine.Duty",
    "StatechartEngine.Disposition",
    "StatechartEngine.ParkRequest",
    "StatechartEngine.Evidence",
    "Incident.Record",
    "StatechartInspect",
    "OpsRpc.toLayer",
    "ops.listParked",
    "ops.incident",
    "ops.disposition",
    "ops.redriveParked",
    "ops.interruptParked",
    "ops.redriveOutbox",
  ],
  diagnostics: ["InstanceParked", "ParkIncidentConflict", "AccessDenied"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "three-failure-paths",
      heading: "Three ways work fails, and only one parks a state machine",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When work fails inside a running state machine, Motive does not dump every error into one bucket. It splits failures into three distinct paths based on whether the state machine modeled the failure, whether the step already committed, or whether an unhandled defect escaped.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Modeled failures stay inside your state machine rules.",
              detail:
                "If an Activity fails with a declared error (`Cause.fail(new CarrierDeclined(...))`), Motive runs any attached `Retry` schedule and then delivers the final `Cause` to `on(BuyLabel.Error)`. A child that settles in `State.Error` reports to `on(Shipping.Error)`. Your state machine transitions normally and keeps running. Nothing parks.",
            },
            {
              lead: "Post-commit outbox failures retry on their own lane.",
              detail:
                "Outbound work planned after a commit (`emit` notifications, Resource `releaseGrant`, `abandon`, `settle`) runs outside the decision step with its own `redelivery` policy (default: 10 attempts, exponential backoff from 200 ms up to 30 seconds). If a webhook endpoint is down all afternoon and the row hits `exhausted`, the state machine stays running. On durable engines, find the row with `StatechartInspect.outboxPending`, fix the handler, and reopen those specific row IDs with `ops.redriveOutbox(chartName, instanceId, [rowId])` (Memory retires exhausted outbound deliveries and implements `ops.redriveOutbox` as a no-op).",
            },
            {
              lead: "Unhandled defects climb until a supervisor catches them, or park the root.",
              detail:
                "A thrown exception (`Cause.die`), a mixed `Fail` + `Die` cause, an unexpected self-interrupt, or an unrecoverable engine/fold fault (such as a pending root step exceeding PostgreSQL `maxMessageSize`) bypasses `Retry` and `.Error`. If no `.Defect` rule handles it, the failure escalates up the ownership tree.",
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Parking is an operational fence, not a domain state",
          text: "Never model operational parking as a `Parked` state inside your state machine, and do not confuse parking with a domain hold like `OnHold` or `NeedsReview`. When an instance parks, its committed domain snapshot stays at the last valid step (for example `Fulfilling` at `seq: 1`). Motive puts an operational `parked` overlay and an `incidentId` on top of the head until an operator resolves it.",
        },
      ],
    },
    {
      id: "only-roots-park",
      heading: "Only roots park: child defects route to on(Child.Defect) or climb",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Say an `Order` root state machine enters `Fulfilling`, emits an `OrderConfirmed` webhook, and spawns a `Shipment` child state machine to call a carrier API inside a `BuyLabel` Activity.",
        },
        {
          _tag: "Paragraph",
          text: "If `BuyLabel` throws an unexpected `TypeError` (a `Die`, not a modeled `CarrierDeclined`), `Shipment` has no `on(BuyLabel.Defect)` rule. **A child never parks.** Instead, `Shipment` terminates with status `Escalated` and delivers `Shipping.Defect` to `Order`.",
        },
        { _tag: "Paragraph", text: "From there, two things can happen depending on one line in `Order`:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "",
              detail:
                '**If `Order` declares `on(Shipping.Defect)`**, supervision stops right there. The rule receives `event.defect` and `event.incident` (an `Incident.Record` with `incidentId`, `origin: "Child"`, `ancestry`, `provenance`, `seq`, `occurredAt`, and the native `cause`). `Order` moves into `NeedsReview` (or spawns a replacement child) and stays `Running`. Zero parked roots.',
            },
            {
              lead: "",
              detail:
                "**If `Order` does not handle `Shipping.Defect`**, the defect reaches the root unhandled. There is no parent left to supervise it, so Motive parks `Order`, interrupts any other running Activities on the root, and records a durable incident against `Order`.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "order-supervision.ts",
          code: `// order-supervision.ts
import { Activity, Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export class CarrierDeclined extends Schema.TaggedError<CarrierDeclined>()(
  "CarrierDeclined",
  { reason: Schema.NonEmptyString },
) {}

export const OrderConfirmed = Schema.TaggedStruct("OrderConfirmed", {
  orderId: Schema.NonEmptyString,
})

export const BuyLabel = Activity.make("BuyLabel", {
  success: Schema.Struct({ trackingCode: Schema.NonEmptyString }),
  error: CarrierDeclined,
})

const shipmentRules = Rules.of<typeof Shipment>()
export class Shipment extends State.Compound<Shipment>()("Shipment") {
  static states = States.make(() => [Labeling, Labeled, LabelFailed])
}
export class Labeling extends State.Atomic<Labeling>()("Labeling") {
  static rules = shipmentRules(this, ({ invoke, on }) => [
    invoke(BuyLabel),
    on(BuyLabel.Done, Labeled, ({ event }) => ({ trackingCode: event.value.trackingCode })),
    on(BuyLabel.Error, LabelFailed, ({ event }) => event.error),
    // No BuyLabel.Defect rule here: unexpected Die escalates Shipment to its parent.
  ])
}
export class Labeled extends State.Done<Labeled>()(
  "Labeled",
  Schema.Struct({ trackingCode: Schema.NonEmptyString }),
) {}
export class LabelFailed extends State.Error<LabelFailed>()("LabelFailed", CarrierDeclined) {}
export const ShipmentChart = Statechart.make(Shipment)

const Shipping = ShipmentChart.as("Shipping")
const orderRules = Rules.of<typeof Order>()

export class Order extends State.Compound<Order>()("Order", {
  orderId: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Fulfilling, ReadyToShip, NeedsReview])
}
export class Fulfilling extends State.Atomic<Fulfilling>()("Fulfilling") {
  static rules = orderRules(this, ({ entry, spawn, on }) => [
    entry().emit(OrderConfirmed, Query.gen(function* () {
      return { orderId: (yield* Order).orderId }
    })),
    spawn(Shipping),
    on(Shipping.Done, ReadyToShip, ({ event }) => ({ trackingCode: event.value.trackingCode })),
    on(Shipping.Error, NeedsReview, ({ event }) => ({
      reason: event.error.reason,
      incidentId: "none",
    })),
    // Keep this line to supervise the child defect in domain state.
    // Remove it and an unhandled BuyLabel Die climbs past Shipment and parks Order.
    on(Shipping.Defect, NeedsReview, ({ event }) => ({
      reason: \`Escalated (\${event.incident.origin})\`,
      incidentId: event.incident.incidentId,
    })),
  ])
}
export class ReadyToShip extends State.Done<ReadyToShip>()(
  "ReadyToShip",
  Schema.Struct({ trackingCode: Schema.NonEmptyString }),
) {}
export class NeedsReview extends State.Atomic<NeedsReview>()("NeedsReview", {
  reason: Schema.NonEmptyString,
  incidentId: Schema.NonEmptyString,
}) {}

export const OrderChart = Statechart.make(Order, {
  input: Schema.Struct({ orderId: Schema.NonEmptyString }),
  init: ({ input }) => [new Order(input)],
})`,
        },
        supervision,
      ],
    },
    {
      id: "what-parking-blocks-and-holds",
      heading: "What InstanceParked blocks, what stays readable, and how held deliveries drain",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Once a root parks, Motive puts a hard fence around its decision mailbox so broken state cannot drift while you investigate, without blinding your debugging tools.",
        },
        {
          _tag: "Table",
          headers: ["Operation", "Behavior while root is parked"],
          rows: [
            [
              "`client.send.*`, `engine.send`, `client.start`",
              "Fails with `InstanceParked { chartName, instanceId, incidentId }`. Calling a child under a parked root also fails with `InstanceParked` pointing at the parked root's incident.",
            ],
            [
              "`client.snapshot`, `client.read` (including `client.read(ledgerSelection)`), `client.changes`, `client.awaitTerminal`, `engine.resourceLedger(chartName, instanceId)`",
              "Fails with `InstanceParked`.",
            ],
            [
              "`StatechartMigration.migrate` / `migrateTree`",
              "Refuses parked trees (`MigrationParkedInstance`). Resolve the incident first.",
            ],
            [
              "`client.timeline({ fromSeq, limit })`",
              "**Stays readable.** Returns committed steps up to the last good `seq`.",
            ],
            [
              "`StatechartInspect` (`headCheckpoint`, `members`, `steps`, `outboxPending`, `instancesByStatus`, `parkJournal`)",
              "**Stays readable without waking the instance.** `headCheckpoint` shows the committed domain state (`Fulfilling`) alongside the `parked` status and `incidentId`.",
            ],
            [
              "Post-commit outbox duties (`Emit`, `Release`, `Publish`, mandatory child `Stop`)",
              "**Keep running independently.** A parked root still drains already-committed outbound deliveries and mandatory child stops on their own lanes.",
            ],
            [
              "`StatechartOps` (`listParked`, `incident`, `disposition`, `redriveParked`, `interruptParked`, `redriveOutbox`)",
              "**Available to authorized operators** to inspect and resolve the incident.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: '**What happens to deliveries already in flight?** Work already accepted before parking (or follow-up work admitted while a redrive is running) is recorded behind the failed duty as `Held` work (`source: "Held"`), rather than jumping ahead of the broken step. How that suffix behaves on drain depends on whether each item is an ordinary command or an owed internal delivery:',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Ordering and newly armed work:",
              detail:
                "New ordinary deliveries cannot overtake a failed duty or the held suffix draining behind it. However, newly armed Activities or timers needed during redrive can precede held events while the state machine settles the repaired step.",
            },
            {
              lead: "Parent cancellation priority:",
              detail:
                "A parent's `Cancel` / `Stop` order for a child intentionally jumps ahead of ordinary held events so parent closure is never stuck behind a child's backlog.",
            },
            {
              lead: "Ordinary commands vs. owed internal deliveries:",
              detail:
                "Held deliveries are not a blanket lossless guarantee. For ordinary commands (such as `{ discard: true }` sends), Memory queues discarded commands separately and parks the root (or ends a child) if a rule throws, while Cluster can log and drop a failing ordinary command and continue draining the remaining suffix without re-parking. By contrast, an unhandled defect on an owed internal delivery (such as an Activity `Outcome` or `ChildOutcome`) re-parks the root under a fresh `incidentId`, keeping the remaining suffix held behind it.",
            },
            {
              lead: "Terminating with ops.interruptParked:",
              detail:
                "When `ops.interruptParked` runs instead of redrive, the root commits `Interrupted` and drops queued held events (logging a warning with the count and up to 20 event tags, without `messageId`), while already-committed external duties such as notifications or `releaseGrant` remain payable on the outbox.",
            },
          ],
        },
      ],
    },
    {
      id: "operator-recovery",
      heading: "Inspecting incidents and recovering safely with StatechartOps",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`StatechartEngine.StatechartOps` (also exported as `Engine.StatechartOps` from `@radiantops/motive/driver`) is the operator recovery surface. `redriveOutbox(chartName, instanceId, rowIds?)` targets outbox rows directly without a park request. Park resolution calls (`redriveParked` and `interruptParked`) take a `ParkRequest` with two concurrency and idempotency fields:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "`expectedIncidentId` (required optimistic concurrency):",
              detail:
                'Pass the exact `incidentId` you inspected. If another operator already resolved it, or if a failed redrive opened a newer incident ID, Motive rejects the stale call with `ParkIncidentConflict { chartName, instanceId, expected, current? }`. There is no raw "force unpark" flag.',
            },
            {
              lead: "`requestId` (optional operator idempotency):",
              detail:
                "If you omit `requestId`, the engine generates one for you. Supplying your own unique `requestId` per operator decision lets you retry the exact same call safely and poll `ops.disposition(target, requestId)`: repeating the same request returns its saved `Disposition`, while reusing a `requestId` with different parameters fails with `ParkIncidentConflict`.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "operator-recovery.ts",
          code: `// operator-recovery.ts
import { StatechartEngine } from "@radiantops/motive"
import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect, Schedule } from "effect"

export const recoverOrder = (orderId: string) =>
  Effect.gen(function* () {
    const ops = yield* StatechartEngine.StatechartOps
    const inspect = yield* StatechartInspect
    const target = { chartName: "Order", instanceId: orderId }

    // 1. Find currently parked roots (children never appear here).
    const parked = yield* ops.listParked("Order")
    const head = parked.find((row) => row.target.instanceId === orderId)
    if (!head) return "not-parked" as const

    // 2. On durable engines, reopen exhausted post-commit outbox rows separately
    // (exhausted emits do not park the root; redriveOutbox is a no-op on Memory).
    const pending = yield* inspect.outboxPending({ ...target, limit: 50 })
    const exhausted = pending.filter((row) => row.status === "exhausted").map((row) => row.id)
    if (exhausted.length > 0) {
      yield* ops.redriveOutbox(target.chartName, target.instanceId, exhausted)
    }

    // 3. Redrive the parked incident. expectedIncidentId is required; supplying
    // an explicit requestId makes retries idempotent and lets you poll disposition.
    // Pass dutyId to redrive one specific failed duty; omit it to redrive all failed duties.
    const requestId = \`redrive-\${head.incidentId}-1\`
    const first = yield* ops.redriveParked({
      target,
      expectedIncidentId: head.incidentId,
      requestId,
    })

    // On Memory, first.outcome is already settled.
    // On Cluster, redriveParked returns "Queued" once persisted; poll disposition until settled.
    const settled =
      first.outcome !== "Queued"
        ? first
        : yield* ops.disposition(target, requestId).pipe(
            Effect.repeat({
              until: (d) => d !== undefined && d.outcome !== "Queued",
              schedule: Schedule.spaced("100 millis"),
            }),
          )

    // 4. Even after listParked("Order") is empty, historical incident records remain readable.
    const archived = yield* ops.incident(target, head.incidentId)
    return { settled, archived }
  })`,
        },
        {
          _tag: "Paragraph",
          text: "Each `Disposition.outcome` tells you exactly where the request stands:",
        },
        {
          _tag: "Table",
          headers: ["Outcome", "What it means"],
          rows: [
            [
              "`Queued`",
              "Cluster persisted your redrive request and woke the runner. Poll `ops.disposition(target, requestId)`.",
            ],
            [
              "`ReplayCommitted`",
              "The failed work succeeded, the park overlay lifted, and held deliveries are draining.",
            ],
            [
              "`StillParked`",
              "The replay failed again (or another unselected failed duty remains). Re-read `ops.listParked` because a failed replay opens a fresh `incidentId` for your next `expectedIncidentId`.",
            ],
            [
              "`Superseded`",
              "An `ops.interruptParked` call overtook this queued redrive and ended the instance.",
            ],
            [
              "`Interrupted`",
              "The instance reached terminal `Interrupted` and dropped held inbound events. Check `outboxPending` separately for already-committed notifications or `releaseGrant` cleanup.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "If you decide not to retry a broken state machine, call `ops.interruptParked` instead (always omitting `dutyId`, since interrupting ends the entire root):",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "interrupt-parked.ts",
          expand: false,
          code: `// interrupt-parked.ts
import { StatechartEngine } from "@radiantops/motive"
import { Effect } from "effect"

export const terminateParked = (
  incident: StatechartEngine.Incident,
  requestId?: string,
) =>
  Effect.flatMap(StatechartEngine.StatechartOps, (ops) =>
    ops.interruptParked({
      target: incident.target,
      expectedIncidentId: incident.incidentId,
      ...(requestId !== undefined ? { requestId } : {}),
    }),
  )`,
        },
        recovery,
        {
          _tag: "Callout",
          tone: "warning",
          title: "What ops.redriveParked actually reruns on Cluster vs. Memory",
          text: "Repairing only a handler behaves differently depending on where the defect occurred and which engine runs the state machine. For a **root Activity defect** where you fix only the handler: **Cluster** queues the redrive and reruns the root Activity (`Queued` -> `ReplayCommitted`, 2 invocations), whereas **Memory** replays the recorded `Outcome` (`StillParked`, 1 invocation) unless a defect rule handles it (as in the recovery console above, which adds `on(VerifyCustoms.Defect)` to reenter `CheckingCustoms`). For a **child defect** where you fix only the child handler: **both** Memory and Cluster stay `StillParked` (1 invocation) because the parent replays the recorded child escalation outcome. Either deploy an `on(Child.Defect)` rule on the parent so it can decide whether to spawn a fresh child, or terminate the root with `ops.interruptParked`.",
        },
      ],
    },
    {
      id: "sanitizing-boundaries",
      heading: "Sanitizing credentials before they hit logs, transport messages, or incidents",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive keeps the structured incident model itself payload-free, while still requiring you to scrub secrets before an Activity defects:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Structured incident evidence:",
              detail:
                '`Engine.Incident.cause` stores `Engine.Evidence` (`{ kind: "Fail" | "Die" | "Interrupt", index, operation? }`), never raw exception messages or stack traces.',
            },
            {
              lead: "RPC and HTTP operator reads:",
              detail:
                "`OpsRpc.toLayer({ authorize, authorizeRow, redactIncident })` requires `redactIncident` before it will serve `StatechartOps/incident`, and runs it on every `listParked` entry when provided.",
            },
            {
              lead: "Default logs and transport payloads:",
              detail:
                "Do not rely on default logging to scrub defects. Memory logs raw exceptions, and `v0.1.2` Cluster also logs original exceptions when parking (coordinate-only parking logs arrive after `v0.1.2`). Even with coordinate-only parking logs, Cluster transport messages (`<clusterPrefix>_messages.payload`) and held `ChildOutcome` duty payloads can carry raw Activity defects.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Sanitize at the tool or Activity boundary before throwing or calling `Effect.die`. Strip headers, API keys, request bodies, and vendor SDK error objects, and never attach the raw vendor error as a nested `cause`:",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "sanitized-activity.ts",
          code: `// sanitized-activity.ts
import { Activity } from "@radiantops/motive"
import { Context, Effect, Schema } from "effect"

export class CarrierDeclined extends Schema.TaggedError<CarrierDeclined>()(
  "CarrierDeclined",
  { code: Schema.NonEmptyString },
) {}

export class SafeCarrierDefect extends Schema.TaggedError<SafeCarrierDefect>()(
  "SafeCarrierDefect",
  { code: Schema.NonEmptyString, status: Schema.optionalKey(Schema.Int) },
) {}

export interface ClassifiedCarrierFailure {
  readonly kind: "declined" | "defect"
  readonly code: string
  readonly status?: number
}

export class CarrierGateway extends Context.Service<
  CarrierGateway,
  {
    readonly buyLabel: (input: {
      readonly orderId: string
      readonly idempotencyKey: string
    }) => Promise<{ readonly trackingCode: string }>
    readonly classifyFailure: (raw: unknown) => ClassifiedCarrierFailure
  }
>()("CarrierGateway") {}

export const BuyLabel = Activity.make("BuyLabel", {
  input: Schema.Struct({ orderId: Schema.NonEmptyString }),
  success: Schema.Struct({ trackingCode: Schema.NonEmptyString }),
  error: CarrierDeclined,
})

export const buyLabelHandler = BuyLabel.of(({ input, idempotencyKey }) =>
  Effect.gen(function* () {
    const carrier = yield* CarrierGateway
    return yield* Effect.tryPromise({
      try: () => carrier.buyLabel({ orderId: input.orderId, idempotencyKey }),
      // Map the raw SDK error to { kind, code, status } and drop headers, bodies, and nested causes.
      catch: (raw) => carrier.classifyFailure(raw),
    }).pipe(
      Effect.catch((classified) =>
        classified.kind === "declined"
          ? Effect.fail(new CarrierDeclined({ code: classified.code }))
          : // Replace the raw vendor error before it becomes a Die in transport storage or logs.
            Effect.die(
              new SafeCarrierDefect({
                code: classified.code,
                ...(classified.status !== undefined ? { status: classified.status } : {}),
              }),
            ),
      ),
    )
  }),
)`,
        },
        {
          _tag: "Callout",
          tone: "guarantee",
          title: "Protect both stores and separate read vs. write operator roles",
          text: "Guard `OpsRpc` with separate `authorize` (target-level) and `authorizeRow` (per-duty and per-outbox-row) checks, and lock down database access to both the chart tables (including held `ChildOutcome` duty payloads) and `<clusterPrefix>_messages` (plus backups). `redactIncident` narrows what an operator sees over RPC; boundary sanitization keeps secrets out of logs and storage in the first place.",
        },
      ],
    },
    {
      id: "operator-gotchas",
      heading: "Operator gotchas worth knowing before your first incident",
      blocks: [
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "An empty `listParked` right after `interruptParked` or `redriveParked` does not mean external cleanup finished.",
              detail:
                "`Interrupted` means the state machine stopped; already-committed `emit` notifications and Resource `releaseGrant` calls still drain on the outbox and obey their own retry budgets. Check `StatechartInspect.outboxPending` before declaring cleanup done.",
            },
            {
              lead: "Calling `redriveParked` on a root whose handler is still broken rotates the `incidentId`.",
              detail:
                "The failed replay archives the old incident, sets the disposition to `StillParked`, and mints a fresh `incidentId`. Re-read `ops.listParked` before trying again or your next request will hit `ParkIncidentConflict`.",
            },
            {
              lead: "Keep `requestId` unique per operator attempt.",
              detail:
                'When you pass an explicit `requestId`, reusing `"retry-1"` with a newer `expectedIncidentId` after a failed replay fails with `ParkIncidentConflict`, because Motive checks that the stored command matches the same parameters. Include the `incidentId` or an attempt counter in `requestId`.',
            },
            {
              lead: "Do not blindly turn `InstanceParked` into a defect inside another state machine's Activity.",
              detail:
                "If Machine B sends a command to parked Machine A and calls `Effect.orDie` on `InstanceParked`, `Effect.orDie` converts that failure into a defect. An exact defect listener (`on(Activity.Defect)` / `on(Child.Defect)`) or `on(State.defect(scope))` can still catch it before it reaches Machine B's root, but if left unhandled it will park Machine B as well. Handle `InstanceParked` explicitly as a modeled failure or retry after Machine A recovers.",
            },
          ],
        },
      ],
    },
  ],
})
