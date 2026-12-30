import { admissionLab, routingLab } from "../../demos/eventSchemas/panels.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { BoardChart as RefreshBoard } from "./charts/eventSchemas01.js"
import { BoardChart as MessageBoard } from "./charts/eventSchemas02.js"
import { sources } from "./sources.js"

const deck = "An event schema tells a state machine which `_tag` to match and how to decode its fields."

const eventTypes = `export const SubmitForReview = Schema.TaggedStruct("SubmitForReview", {
  submittedBy: Schema.Trim.check(Schema.isNonEmpty()),
})

export class AuthorizePayout
  extends Schema.TaggedClass<AuthorizePayout>()("AuthorizePayout", {
    requestId: Schema.NonEmptyString,
    amountCents: Schema.Int.check(Schema.isGreaterThan(0)),
    memo: Schema.Trim.check(Schema.isNonEmpty()),
    releaseAt: Schema.DateTimeUtcFromString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.requestId
  }

  isLarge() {
    return this.amountCents >= 100_000
  }
}

export const RecordAudit = Schema.TaggedStruct("RecordAudit", {
  reason: Schema.NonEmptyString,
})`
const events = `import { PrimaryKey, Schema } from "effect"

${eventTypes}`
const invoice = `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { DateTime, Effect, PrimaryKey, Schema } from "effect"

${eventTypes}

const rules = Rules.of<typeof Invoice>()

export class Invoice extends State.Compound<Invoice>()("Invoice", {
  auditCount: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Draft, InReview, Scheduled])
  static rules = rules(this, ({ on }) => [
    on(RecordAudit).update(Invoice, ({ target }) => ({
      auditCount: target.auditCount + 1,
    })),
  ])
}

export class Draft extends State.Atomic<Draft>()("Draft") {
  static rules = rules(this, ({ on }) => [
    on(SubmitForReview, InReview, ({ event }) => ({
      submittedBy: event.submittedBy,
    })),
  ])
}

export class InReview extends State.Atomic<InReview>()("InReview", {
  submittedBy: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(AuthorizePayout, Scheduled, ({ event }) => ({
      memo: event.memo,
      amountCents: event.amountCents,
      releaseAt: event.releaseAt,
      flaggedLarge: event.isLarge(),
    }))
      .when(({ event }) => DateTime.isDateTime(event.releaseAt))
      .raise(RecordAudit, ({ event }) => ({
        reason: event.isLarge() ? "high-value-payout" : "standard-payout",
      })),
  ])
}

export class Scheduled extends State.Atomic<Scheduled>()("Scheduled", {
  memo: Schema.NonEmptyString,
  amountCents: Schema.Int,
  releaseAt: Schema.DateTimeUtc,
  flaggedLarge: Schema.Boolean,
}) {}

export const InvoiceChart = Statechart.make(Invoice, {
  accepts: [SubmitForReview, AuthorizePayout],
})`

const sharedEvents = `export class Approve extends Schema.TaggedClass<Approve>()("Approve", {
  reviewer: Schema.Trim.check(Schema.isNonEmpty()),
}) {
  badge() {
    return this.reviewer.toUpperCase()
  }
}

export const Reject = Schema.TaggedStruct("Reject", {
  reason: Schema.Trim.check(Schema.isNonEmpty()),
})

// Path segments cannot be empty or contain "/".
export const Finance = Namespace.make("Finance", [Approve, Reject])
export const Legal = Namespace.make(["Compliance", "Legal"], [Approve, Reject])`
const namespaces = `import { Namespace } from "@radiantops/motive"
import { Schema } from "effect"

${sharedEvents}`
const approvals = `import { Effect, Schema } from "effect"

${sharedEvents}

class Gate extends State.Atomic<Gate>()("Gate") {
  static rules = Rules.of<typeof Gate>()(this, ({ on }) => [on(Finance), on(Legal)])
}
const chart = Statechart.make(Gate, { accepts: [Finance, Legal] })`

const client = `import { Namespace, Rules, State, Statechart, StatechartEngine } from "@radiantops/motive"
${approvals}

export const send = Effect.gen(function* () {
  yield* chart.register()
  const client = (yield* chart.client)(Statechart.id("invoice-42"))
  yield* client.start()
  // Constructor props are already decoded, so pass trimmed names.
  yield* client.send.Finance.Approve({ reviewer: "ada" })
  yield* client.send.Compliance.Legal.Approve({ reviewer: "sam" })
}).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.scoped)`

const simulator = `import { Namespace, Rules, Simulator, State, Statechart } from "@radiantops/motive"
${approvals}

const sim = Effect.runSync(Simulator.make(chart))
const value = Approve.make({ reviewer: "ada" })
sim.send(Namespace.prepare(Finance.Approve, value))
sim.send(Namespace.prepare(Legal.Approve, value))`

const { lesson } = defineLesson({
  id: "events-and-transitions/event-schemas",
  title: "Event Schemas",
  pageLayout: "reference",
  examplePrefix: "event-schemas",
  deck,
  summary: deck,
  keywords: [
    "Invoice",
    "wire",
    "decode",
    "payload",
    "accepts",
    "RecordAudit",
    "Refused",
    "Handled",
    "namespace",
    "PrimaryKey",
    "reserved prefixes",
  ],
  symbols: [
    "Schema.TaggedStruct",
    "Schema.TaggedClass",
    "Schema.Trim",
    "Schema.isNonEmpty",
    "Schema.DateTimeUtcFromString",
    "Namespace.make",
    "Namespace.prepare",
    "Statechart.make",
    "Simulator.make",
  ],
  diagnostics: [
    "StateCannotBeEvent",
    "EventAddressConflict",
    "AcceptedEventMustBelongToChart",
    "Conflict",
    "ReceiptExpired",
    "KeyTooLong",
    "MalformedEvent",
    "EventTagMustBelongToChartAlphabet",
    "DuplicateAcceptedEvent",
    "RaisedEventNeedsListener",
    "ActivitySendNeedsListener",
    "SingleLiteralTagRequired",
    "ReservedEventPrefix",
    "AmbiguousEventAddress",
    "EventAddressMismatch",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "events",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use `Schema.TaggedStruct` for data and `Schema.TaggedClass` for methods like `isLarge()`.",
        },
      ],
    },
    {
      id: "defining-events",
      heading: "Defining events: TaggedStruct vs TaggedClass",
      blocks: [
        {
          _tag: "Code",
          filename: "events.ts",
          language: "ts",
          expand: true,
          code: events,
        },
        { _tag: "Subheading", id: "beat-1", text: "Which tag identifies the event?" },
        {
          _tag: "Paragraph",
          text: "Each event has one string literal `_tag`. The constructor fills it in when you call `.make(...)`. Raw JSON must include it. State classes also carry a tag, but Motive rejects them as events (`StateCannotBeEvent`).",
        },
        {
          _tag: "Paragraph",
          text: "Export each schema once. Rules, `accepts`, and `.raise(...)` must share the same object. Two listeners that claim the same address with separate schemas cause `EventAddressConflict`, even if every field matches.",
        },
        {
          _tag: "Paragraph",
          text: "`Schema.Trim` strips leading and trailing whitespace from `memo` before the nonempty check, so a blank memo fails. A whitespace-only `requestId` passes because `Schema.NonEmptyString` counts spaces.",
        },
      ],
    },
    {
      id: "decoded-values",
      heading: "Admission, decoded values, and refusal",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Follow a raw `engine.send(chart.name, instanceId, raw)` through the four stages of the inspector. It runs an `Invoice` in the memory engine.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Wire envelope.",
              detail: "Send a JSON object with a string `_tag`.",
            },
            {
              lead: "Public alphabet.",
              detail:
                "Motive looks up the full tag in `accepts`. An unknown or private tag stops here, before decoding.",
            },
            {
              lead: "Schema decode & transforms.",
              detail:
                "Motive removes any namespace prefix and decodes the fields with the registered schema and services. Even in `Draft`, a negative payout fails here. A valid payout gives the rule a trimmed `memo`, a `DateTime.Utc` for `releaseAt`, and the method `event.isLarge()`.",
            },
            {
              lead: "Receipt check, rule selection & commit.",
              detail:
                "For a keyed command, the engine checks the key and looks for a receipt. A replay skips the rules. For a fresh command, it evaluates the active rules and guards. If none match, `Refused` leaves the sequence, timeline, and observers unchanged.",
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Which value should you send?",
          text: "`client.send` takes constructor props without `_tag` and encodes them for you. Raw `engine.send` expects wire JSON, including the full tag and an ISO string for `releaseAt`. `Simulator.send` takes a constructed event or a value addressed with `Namespace.prepare`.",
        },
        { _tag: "Subheading", id: "beat-2", text: "Try a payout in Draft" },
        {
          _tag: "Paragraph",
          text: "Send **Authorize payout** in `Draft`. Then **Submit for review** and send the same payout again. Compare the decoded fields and the outcome.",
        },
        admissionLab,
        {
          _tag: "Table",
          headers: ["Result", "Where it stops", "`seq` changes?", "What it means"],
          rows: [
            [
              "`EventTagMustBelongToChartAlphabet`",
              "Alphabet lookup",
              "No",
              "`_tag` is unknown, private, or missing its namespace prefix. Decoder did not run.",
            ],
            [
              "`MalformedEvent`",
              "Envelope, decode, or identity check",
              "No",
              "Bad envelope, invalid fields, or a key mismatch. Decode errors name the address and, when known, the declared field path. They omit the rejected value, the schema’s error message, and record keys supplied by the sender.",
            ],
            [
              "`Refused` (or `Unhandled` in `Simulator`, `EventRefused` in `View`)",
              "Rule selection",
              "No",
              "Valid, admitted command, but no active rule matched or all guards declined.",
            ],
            [
              "`Handled` (fresh send)",
              "Commit",
              "Yes (`+1`)",
              "At least one rule ran and the engine committed a step. The simulator records `Step` in its trace.",
            ],
            [
              "`Handled` (replay)",
              "Receipt lookup",
              "No",
              "Repeating the same keyed command returns its original receipt while available. No rule runs again.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For `AuthorizePayout`, the primary key is `requestId`. In memory, a different `messageId` fails with `MalformedEvent` (`field: PrimaryKey.symbol`). An oversized key gives `KeyTooLong`. Reusing a retained key at the same address with a different canonical wire payload gives `Conflict`.",
        },
        {
          _tag: "Paragraph",
          text: "On Cluster, if the derived key has changed, the engine checks for a receipt under the submitted key before rejecting the mismatch. It can replay the receipt or return `Conflict` or `ReceiptExpired`.",
        },
      ],
    },
    {
      id: "public-vs-private",
      heading: "Public accepts vs private raised events",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Invoice` accepts `SubmitForReview` and `AuthorizePayout`. The payout rule moves the invoice from `InReview` to `Scheduled` and raises `RecordAudit`. The parent handles it in the same step, so `auditCount` and `seq` each advance once.",
        },
        {
          _tag: "Code",
          filename: "invoice-chart.ts",
          language: "ts",
          expand: false,
          foldLabel: "Complete chart and events",
          code: invoice,
        },
        {
          _tag: "Paragraph",
          text: "Leave `RecordAudit` out of `accepts` and it stays private. There’s no `client.send.RecordAudit`, and the inspector rejects **Spoof RecordAudit** at stage 2. Omit `accepts` entirely and `Statechart.make(Invoice)` exposes no external commands.",
        },
        {
          _tag: "Paragraph",
          text: "`accepts` flattens nested arrays, namespaces, and unions. A union must expose its schemas through `members` or `cases`. `Schema.Never` adds no events. List each address once, using the listener’s schema. Motive also checks that each accepted event, private raise, and Activity `sends` entry has a listener somewhere in the chart.",
        },
      ],
    },
    {
      id: "reserved-prefixes-and-namespaces",
      heading: "Reserved prefixes and namespaces",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use nonempty tags and namespace segments without `/`. Motive reserves these 13 prefixes at the start of an unqualified tag or the first namespace segment.",
        },
        {
          _tag: "Table",
          headers: ["Prefix", "Reserved for"],
          rows: [
            ["`motive.`", "Internal runtime signals"],
            ["`done.`", "State, Activity, Timer, and child completion"],
            ["`error.`", "Typed state, Activity, and child failures"],
            ["`defect.`", "Activity and child defects, including `State.defect(scope)`"],
            ["`retrying.`", "Retries (`Retrying` is a status only)"],
            ["`memberadded.`", "Dynamic family member creation"],
            ["`memberremoved.`", "Dynamic family member removal"],
            ["`memberdone.`", "Individual family member completion"],
            ["`membererror.`", "Individual family member typed failure"],
            ["`memberdefect.`", "Individual family member defect"],
            ["`empty.`", "Mounted member count drops to zero"],
            ["`settled.`", "Unsettled member count drops to zero"],
            ["`emit.`", "Subscribed child emissions, such as `Child.emits.Progress`"],
          ],
        },
        {
          _tag: "Subheading",
          text: "One event class, two addresses",
        },
        {
          _tag: "Paragraph",
          text: "Finance and Legal can both approve an invoice. `Namespace.make` gives each team a distinct wire address while keeping a single `Approve` class.",
        },
        {
          _tag: "Code",
          filename: "approvals-namespace.ts",
          language: "ts",
          expand: true,
          code: namespaces,
        },
        {
          _tag: "Paragraph",
          text: "`on(Finance)` matches both Finance events. `on(Finance.Approve)` matches only `Finance/Approve`. Expose both teams with `accepts: [Finance, Legal]` or list individual members.",
        },
        {
          _tag: "Paragraph",
          text: 'Both `Finance/Approve` and `Compliance/Legal/Approve` decode to an `Approve` instance. Inside the rule, `event._tag` is `"Approve"` and `event.badge()` works. The client uses nested methods to choose the address.',
        },
        {
          _tag: "Code",
          filename: "approvals-client.ts",
          language: "ts",
          expand: false,
          code: client,
        },
        {
          _tag: "Paragraph",
          text: "With both addresses accepted, a bare `Approve` leaves `Simulator.send` unable to choose a team (`AmbiguousEventAddress`). Use `Namespace.prepare` to pair the decoded value with its address. The bare tags must match.",
        },
        {
          _tag: "Code",
          filename: "approvals-simulator.ts",
          language: "ts",
          expand: false,
          code: simulator,
        },
        routingLab,
      ],
    },
  ],
})

// Keep the published Board programs runnable independently of the reference page.
export const eventSchemas: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "event-schemas-01",
      title: "Event Schemas · Handle a Refresh event",
      chart: RefreshBoard,
      sourceCode: sources.eventSchemas01,
    },
    {
      id: "event-schemas-02",
      title: "Event Schemas · Receive transformed schema values",
      chart: MessageBoard,
      sourceCode: sources.eventSchemas02,
    },
  ].map((program) => {
    const example = {
      ...program,
      lessonId: lesson.id,
      filename: "event-schemas.ts",
      mode: "browser",
      summary: deck,
    } as const
    return { ...example, summary: playgroundSummary(example) }
  }),
}
