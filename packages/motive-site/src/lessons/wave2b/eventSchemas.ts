import { admissionLab, routingLab } from "../../demos/eventSchemas/panels.js"
import { defineLesson } from "../authoring.js"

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

export const eventSchemas = defineLesson({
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
    "Namespace.isPrepared",
    "Statechart.make",
    "Simulator.make",
  ],
  diagnostics: [
    "StateCannotBeEvent",
    "EventAddressConflict",
    "AcceptedEventMustBelongToChart",
    "EventVocabularyUnionMustRetainMembers",
    "MalformedEvent",
    "EventTagMustBelongToChartAlphabet",
    "DuplicateAcceptedEvent",
    "RaisedEventNeedsListener",
    "ActivitySendNeedsListener",
    "InternalEventCannotBeAccepted",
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
        {
          _tag: "Paragraph",
          text: "Each event has one string literal `_tag`. The constructor fills it in when you call `.make(...)`. Raw JSON must include it. The same schema types `client.send` and the decoded `event` your rules receive.",
        },
        {
          _tag: "Paragraph",
          text: "Admission applies the checks and transforms you declare. Here `Schema.Trim` trims `memo` before `Schema.isNonEmpty()` checks it. A whitespace-only `requestId` passes `Schema.NonEmptyString` because it still has characters. Only `releaseAt` uses `Schema.DateTimeUtcFromString` to decode a timestamp into a `DateTime.Utc`.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "State classes (`State.Atomic`, `State.Compound`, and the rest) are backed by `Schema.TaggedClass` and carry a `_tag`, so it is tempting to pass one to `on(...)`. Motive rejects that at both typecheck and assembly with `StateCannotBeEvent`. Keep state snapshots and event stimuli separate.",
              lead: "A state class cannot double as an event.",
            },
            {
              detail:
                'During `Statechart.make`, Motive maps each event address to one canonical Schema by reference identity. Defining two separate `Schema.TaggedStruct("AuthorizePayout", ...)` objects in different modules, even with identical fields, fails assembly with `EventAddressConflict`. Passing a clone to `accepts` while a rule listens to the original fails with `AcceptedEventMustBelongToChart`. Export each event schema once and import that reference in rules, `accepts`, `.raise(...)`, and callers.',
              lead: "Reuse the exact same Schema object everywhere.",
            },
            {
              detail:
                "`accepts` flattens nested arrays, namespaces, `Schema.Union` and `Schema.TaggedUnion`, skipping `Schema.Never`. Keep the member schemas available. A transform that hides them can cause `EventVocabularyUnionMustRetainMembers`.",
              lead: "Keep union membership intact.",
            },
            {
              detail:
                "Pass one trigger to `on(...)` or a flat tuple of at least two, such as `on([Approve, Reject])`. Passing a plain `Schema.Union` directly selects the `.except(...)` builder. It handles the members left after you exclude those covered by sibling rules.",
              lead: "Group listeners with a flat tuple.",
            },
          ],
        },
      ],
    },
    {
      id: "decoded-values",
      heading: "Admission, decoded values, and refusal",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When you await `engine.send(chart.name, instanceId, raw)` on a running instance, the engine checks the raw message before it looks for an active rule.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "The payload must be a JSON-encodable object with a string `_tag`. Anything else fails immediately with `MalformedEvent`.",
              lead: "Envelope check.",
            },
            {
              detail:
                "Motive looks up `raw._tag` in the state machine's `accepts` table. If the tag is unknown, uses a reserved prefix, omits a required namespace prefix, or belongs to a private internal event, admission fails with `EventTagMustBelongToChartAlphabet` before decoding.",
              lead: "Public alphabet check.",
            },
            {
              detail:
                "Motive strips any namespace prefix from `_tag` and decodes the payload with the event's schema (using the registration's services). Transforms like `Schema.Trim` and `Schema.DateTimeUtcFromString`, along with checks like `Schema.isGreaterThan(0)` and `Schema.isNonEmpty()`, all run here.",
              lead: "Schema decode, transforms, and refinements.",
              points: [
                'If decoding fails, Motive returns `MalformedEvent` with `address` and, when the schema declares a concrete path, `field` (for example `"amountCents"` or `"lines.0.quantity"`). Motive intentionally omits the rejected input value, the raw schema message, and dynamic record keys so caller secrets do not leak into error logs.',
                '**Decoding runs even when the active state has no listener for that command.** Sending `{ _tag: "AuthorizePayout", amountCents: -50, ... }` while `Invoice` is still in `Draft` fails with `MalformedEvent` before rule selection.',
              ],
            },
            {
              detail:
                "For a keyed command, a supplied `messageId` must match the decoded `PrimaryKey`. Raw `engine.send` reports a mismatch as `MalformedEvent` with `field` set to `PrimaryKey.symbol`. An oversized key fails with `KeyTooLong`. While a receipt is available, changing the payload under the same address and key gives `Conflict`.",
              lead: "Key and receipt checks.",
            },
            {
              detail:
                "For a fresh command, the engine evaluates the active rules and guards. They receive the decoded event, so a payout rule can call `event.isLarge()` and read the trimmed `event.memo`.",
              lead: "Rule selection on decoded values.",
            },
            {
              detail:
                "If the state machine is running and the command passed admission, but no active state listens for it (or every matching rule's guard returns `false`), the step is `Refused`. No exit, transition, or entry actions run. Sequence (`seq`) does not advance, no timeline row is recorded, and `changes` / `observe` emit nothing.",
              lead: "Valid command with no enabled rule (`Refused`).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "RPC and HTTP authorize the send first, then check the address against the exposed View’s send vocabulary. After decoding, they report a mismatched `messageId` as `ProviderIdentityHeaderViolation`.",
        },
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
              "Envelope, decode or identity check",
              "No",
              "Payload is not a valid object with a string `_tag`, failed schema decoding/refinements, or mismatched `PrimaryKey` / `messageId`. Runs even if no rule is active.",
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
              "At least one rule ran and the engine committed a step.",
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
          _tag: "Callout",
          tone: "note",
          title: "`client.send` vs raw `engine.send` vs `Simulator.send`",
          text: "`client.send` takes the TypeScript constructor props (without `_tag`), encodes them on the caller side (mapping schema errors to `MalformedEvent`), attaches any namespace prefix, and forwards the encoded JSON to the engine. Raw `engine.send` expects already-encoded wire JSON with a string `_tag`. Passing an already-decoded class instance whose wire shape differs (such as a `DateTime.Utc` instead of an ISO string) fails with `MalformedEvent`. `Simulator.send` works in memory on already-constructed event values (or `Namespace.prepare(address, value)`), so invalid inputs fail when you construct the event value rather than at wire decode.",
        },
        admissionLab,
      ],
    },
    {
      id: "public-vs-private",
      heading: "Public accepts vs private raised events",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Listing an event in `on(...)` does not expose it to external callers. `Statechart.make(Root, { accepts: [...] })` is the explicit allowlist for outside commands.",
        },
        {
          _tag: "Code",
          filename: "invoice-chart.ts",
          language: "ts",
          expand: true,
          code: invoice,
        },
        {
          _tag: "Paragraph",
          text: "The payout rule raises `RecordAudit` privately.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`Invoice` listens for `RecordAudit`, and `InReview` raises it internally with `.raise(RecordAudit, ...)`, so both microsteps commit in one macrostep (`seq` advances once and `auditCount` increments).",
            },
            {
              detail:
                'Because `RecordAudit` is **not** in `accepts`, TypeScript omits it from `client.send`, and any external caller trying to inject `{ _tag: "RecordAudit", reason: "spoof" }` through `engine.send` gets `EventTagMustBelongToChartAlphabet`. The same holds for events sent privately by a mounted Activity via `sends`.',
            },
            {
              detail:
                "If you omit `accepts` completely (`Statechart.make(Invoice)`), the state machine accepts **no** external commands at all. Every listener is private.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Motive checks these declarations at assembly.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "Every entry in `accepts` must have a listener somewhere in the state machine (`AcceptedEventMustBelongToChart`) and appear only once (`DuplicateAcceptedEvent`).",
            },
            {
              detail:
                "Every `.raise(...)` and Activity `sends` entry must have a listener (`RaisedEventNeedsListener`, `ActivitySendNeedsListener`).",
            },
            {
              detail:
                "Import `internal` from `@radiantops/motive/experimental` to mark a listener private. With `on(internal(RecordAudit))`, adding that address to `accepts` fails assembly with `InternalEventCannotBeAccepted`. For opt-in command inference, import `event` and `infer` from the same module and call `infer(Root)`.",
            },
          ],
        },
      ],
    },
    {
      id: "reserved-prefixes-and-namespaces",
      heading: "Reserved prefixes and namespaces",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Ordinary event `_tag` literals must be non-empty strings with no `/` (`SingleLiteralTagRequired`). Motive also reserves **13 prefixes** for runtime, completion, and family lifecycle channels. Neither an unqualified event `_tag` nor the **first segment** of a namespace path can start with any of them, or assembly / `Namespace.make` fails with `ReservedEventPrefix`.",
        },
        {
          _tag: "Table",
          headers: ["Prefix", "Reserved for"],
          rows: [
            ["`motive.`", "Core Motive runtime and internal system signals"],
            ["`done.`", "State, Activity, Timer and child completion"],
            ["`error.`", "Typed state, Activity and child failures"],
            ["`defect.`", "Unhandled defect scopes and escalations"],
            [
              "`retrying.`",
              "Reserved for retries. `Retrying` is a member status, with no listener notification.",
            ],
            ["`memberadded.`", "Dynamic family member creation"],
            ["`memberremoved.`", "Dynamic family member removal"],
            ["`memberdone.`", "Individual family member completion"],
            ["`membererror.`", "Individual family member typed failure"],
            ["`memberdefect.`", "Individual family member defect"],
            ["`empty.`", "Dynamic family transitioning to zero mounted members"],
            ["`settled.`", "Dynamic family reaching all mounted members settled"],
            [
              "`emit.`",
              "Child emissions received through subscriptions such as `on(Child.emits.Progress)`. Activity `.emit()` produces an outward intent.",
            ],
          ],
        },
        {
          _tag: "Subheading",
          text: "Sharing one event class across addresses with `Namespace.make` and `Namespace.prepare`",
        },
        {
          _tag: "Paragraph",
          text: "Real state machines often reuse the same event schema in two places: for example, both Finance and Compliance/Legal need to send `Approve` and `Reject` on the same invoice, or two placements of a reusable component expose their own `Reset` event. You do not want to copy-paste `Approve` into `FinanceApprove` and `LegalApprove` just to separate their wire tags.",
        },
        {
          _tag: "Paragraph",
          text: "`Namespace.make` attaches a slash-qualified wire prefix to an existing set of event schemas (an array, a `Schema.Union`, or a `Schema.TaggedUnion`) without changing the underlying decoded class:",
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
          text: "Here is how a namespace behaves at every boundary:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                '`on(Finance)` matches every event in `Finance`, and `on(Finance.Approve)` matches only `"Finance/Approve"`. Pass `[Finance, Legal]` (or individual members like `Finance.Approve`) in `accepts`.',
              lead: "In rules and `accepts`:",
            },
            {
              detail:
                '`"Finance/Approve"` and `"Compliance/Legal/Approve"` are distinct wire `_tag`s. When decoding, Motive strips the prefix (`"Finance/"` or `"Compliance/Legal/"`) and decodes with `Approve`. Inside your rule, `event` is still a real `Approve` instance: `event._tag` is `"Approve"`, `event instanceof Approve` is `true`, and `event.badge()` works. Encoding back through `Finance` or `Legal` re-attaches that namespace\'s prefix.',
              lead: "On the wire and in decoders:",
            },
            {
              detail: "Slash-qualified addresses turn into nested methods automatically:",
              lead: "On `StatechartClient`:",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "approvals-client.ts",
          language: "ts",
          expand: false,
          code: client,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                'Because a decoded `Approve` instance carries only `_tag: "Approve"`, calling `sim.send(Approve.make({ reviewer: "ada" }))` when both `Finance/Approve` and `Compliance/Legal/Approve` are accepted fails with `AmbiguousEventAddress`. Wrap the decoded value with `Namespace.prepare`:',
              lead: "In `Simulator` and Activity `send`:",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "approvals-simulator.ts",
          language: "ts",
          expand: false,
          code: simulator,
        },
        {
          _tag: "Paragraph",
          text: "`Namespace.prepare(address, value)` checks that `value._tag` matches the address's bare tag (otherwise `EventAddressMismatch`) and returns a `WeakSet`-tracked pair (`Namespace.isPrepared`) that cannot be forged by spreading `{ ...prepared }`.",
        },
        routingLab,
      ],
    },
  ],
})
