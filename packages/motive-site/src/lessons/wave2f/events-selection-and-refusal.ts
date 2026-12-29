import { eventsSelectionExplorable } from "../../demos/EventsSelectionExplorable.js"
import { defineLesson } from "../authoring.js"

export const events = defineLesson({
  id: "understand/events-selection-and-refusal",
  title: "Events, Selection, and Refusal",
  pageLayout: "reference",
  examplePrefix: "events-selection-and-refusal",
  deck: "A valid command can still be refused. Compare what the simulator, client, and View return.",
  summary:
    "Follow an event through Motive's admission gauntlet, leaf-to-root guard evaluation, parallel conflict resolution, and refusal semantics across Simulator, StatechartClient, and View.",
  keywords: [
    "events",
    "accepts",
    "guards",
    "selection",
    "preemption",
    "refusal",
    "MalformedEvent",
    "InstanceEnded",
    "AlreadyTerminal",
    "EventRefused",
  ],
  symbols: [
    "Statechart.make",
    "Rules.of",
    ".when",
    "Guard",
    "Namespace.prepare",
    "simulator.send",
    "StatechartClient",
    "View.make",
    "View.bind",
  ],
  diagnostics: [
    "ListenerMustHaveSource",
    "InternalEventCannotBeAccepted",
    "EventTagMustBelongToChartAlphabet",
    "AmbiguousEventAddress",
    "MalformedEvent",
    "SimulatorDefect",
    "StepDefect",
    "KeyTooLong",
    "Conflict",
    "ReceiptExpired",
    "InstanceParked",
    "NotStarted",
    "InstanceNotStarted",
    "InstanceEnded",
    "AlreadyTerminal",
    "Refused",
    "Unhandled",
    "EventRefused",
    "GuardMustReturnBoolean",
    "UpdateTargetMustRemainActive",
  ],
  beats: [],
  exercises: [],

  proseSections: [
    {
      id: "gauntlet",
      heading: "How the memory engine admits a command",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Send `Return` in `Listening`, then send `Close` and try `Return` again. Why does the result change?",
        },
        {
          _tag: "Explorable",
          ...eventsSelectionExplorable,
          outcome:
            "Toggle Listening's local guard and Receiver's fallback guard, send Probe, Return, Close, or admission probes (bad payload, private tag, unknown tag), and inspect the live leaf-to-root candidate walk beside real Simulator, StatechartClient, and View outcomes.",
        },
        {
          _tag: "Paragraph",
          text: "Choose a state to start a fresh run there. With both guards on, `Probe` stays in `Listening` and commits once. Turn off `local` and send it again to reach `Routed`, where `Return` takes you back to `Listening`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "receiver.ts",
          expand: false,
          code: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Probe = Schema.TaggedStruct("Probe", {
  local: Schema.Boolean,
  fallback: Schema.Boolean,
  note: Schema.NonEmptyString,
})
export const Return = Schema.TaggedStruct("Return", {})
export const Close = Schema.TaggedStruct("Close", {})
export const InternalAudit = Schema.TaggedStruct("InternalAudit", {})

const rules = Rules.of<typeof Receiver>()

export class Receiver extends State.Compound<Receiver>()("Receiver") {
  static states = States.make(() => [Listening, Routed, Closed])
  static rules = rules(this, ({ on }) => [
    on(Probe, Routed).when(({ event }) => event.fallback),
    on(Close, Closed),
    on(InternalAudit),
  ])
}

export class Listening extends State.Atomic<Listening>()("Listening") {
  static rules = rules(this, ({ on }) => [
    on(Probe)
      .when(({ event }) => event.local)
      .raise(InternalAudit),
  ])
}

export class Routed extends State.Atomic<Routed>()("Routed") {
  static rules = rules(this, ({ on }) => [on(Return, Listening)])
}

export class Closed extends State.Done<Closed>()("Closed") {}

export const ReceiverChart = Statechart.make(Receiver, {
  accepts: [Probe, Return, Close],
})`,
        },
        {
          _tag: "Paragraph",
          text: "The typed client and View construct and encode the event with the caller’s services. Raw `engine.send` expects plain encoded data with a string `_tag`. A decoded class instance can fail here with `MalformedEvent`.",
        },
        {
          _tag: "Paragraph",
          text: "For an awaited send, the memory engine checks registration, runtime liveness, and the wire envelope before it looks up the tag. With those checks passed and a valid target ID, admission proceeds in this order.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Public vocabulary.",
              detail:
                "In `ReceiverChart`, `accepts` lists `Probe`, `Return`, and `Close` as public commands. Omit `accepts` and no external commands get in. A private listener can still respond to `.raise(...)` or an Activity’s `sends`. An unknown tag, a reserved prefix such as `done.`, or a private tag fails with `EventTagMustBelongToChartAlphabet` before the payload decoder runs.",
            },
            {
              lead: "Schema.",
              detail:
                "The engine decodes with the registration’s services. A qualified address such as `Legal/Approve` decodes against `Approve`. A schema failure gives `MalformedEvent` with the address and, when known, a field such as `lines.0.quantity`. Motive omits the rejected value and dynamic record keys. If `messageId` disagrees with the event’s primary key, the field is `PrimaryKey.symbol`. A decoder defect gives `StepDefect`.",
            },
            {
              lead: "Key size.",
              detail:
                'The JSON encoding of a `PrimaryKey` or `messageId` can take up to 1,100 UTF-8 bytes. Larger keys fail with `KeyTooLong` (`kind: "MessageId"`) before the command takes a mailbox turn. For a new root, the engine validates the instance ID after checking key size and before looking up a receipt.',
            },
            {
              lead: "Receipt replay.",
              detail:
                "For a keyed command, Motive checks `(address, key)` in the instance’s mailbox before checking its lifecycle. After a commit, resending the same canonical JSON recovers the original `Handled` position. Raw `engine.send` returns a compact `CommandReceipt` without the original `meta` and `result`. Different content under a live key gives `Conflict`. An expired receipt gives `ReceiptExpired`.",
            },
            {
              lead: "Instance lifecycle.",
              detail:
                "A parked instance or ancestor gives `InstanceParked`. A fresh send to a terminal instance gives `InstanceEnded`. If an unstarted state machine declares `input`, an awaited send returns `NotStarted`. Without `input`, the first admitted send starts it at sequence 1, even if the command is then refused or the caller mistyped the ID.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: '`InternalAudit` has a listener on `Receiver` and a source in `Listening`. Leave it out of `accepts` and only the internal raise can reach that listener here. TypeScript excludes private tags from both handles. The private tag probe uses raw `engine.send` for each instance and fails at the first gate. The bad payload probe has a public tag, but `note: ""` fails the schema check. The simulator wraps the constructor exception in `SimulatorDefect`. Both typed handles return `MalformedEvent` with `field: "note"`.',
        },
      ],
    },
    {
      id: "selection",
      heading: "How active states, guards, and parallel regions compete",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive visits active leaves in document order, the tuple order in `States.make`. From each leaf it walks up toward the root. At each state it tries rules for this trigger in the order you wrote them.",
        },
        {
          _tag: "Paragraph",
          text: "For each candidate, Motive checks any `match.tag(...)` filter, required active states such as parallel outcome pins, then the guards in order. Guards read the configuration left by the previous microstep. A false guard lets the next rule on this state try, then the parent.",
        },
        {
          _tag: "Paragraph",
          text: "Motive checks the final result of each guard. A non-boolean result violates `GuardMustReturnBoolean`. Combinators such as `Guard.and` use JavaScript truthiness for their operands. If a guard throws, the macrostep aborts and uncommitted writes roll back.",
        },
        {
          _tag: "Paragraph",
          text: "The first enabled rule stops that walk. With `local` true, `Listening` selects a targetless `on(Probe)`. The parent’s fallback guard never runs. The rule raises `InternalAudit`, which `Receiver` handles in a second microstep. Both microsteps commit together, so `seq` advances once and `Listening` stays active.",
        },
        {
          _tag: "Paragraph",
          text: "Each leaf in a `Parallel` can contribute one candidate. Two candidates conflict when their exit sets overlap. A targetless rule exits nothing, so it can run alongside a transition in another region. If its `.update` would patch a state that the other rule exits, it violates `UpdateTargetMustRemainActive`.",
        },
        {
          _tag: "Paragraph",
          text: "`Simulator` reports either violation directly. With `StatechartEngine.layerMemory`, awaited sends through the engine, `StatechartClient`, and `View` fail with `StepDefect`. Its `law` field names the violation. The last committed sequence stays unchanged.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Descendant beats ancestor.",
              detail:
                "When exit sets overlap, a rule on a descendant preempts an ancestor’s rule even if the descendant was visited second.",
            },
            {
              lead: "Document order breaks sibling ties.",
              detail:
                "If two sibling regions both leave their enclosing `Parallel`, the earlier region in `States.make` wins.",
            },
            {
              lead: "Shared ancestor rules run once.",
              detail:
                "When the walk reaches a shared parallel ancestor, later leaves still check their own branches but stop at the visited ancestor.",
            },
          ],
        },
      ],
    },
    {
      id: "refusal",
      heading: "Refusal vs. failure across Simulator, StatechartClient, and View",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'The first `Return` in the lab reaches rule selection, but only `Routed` listens for it. After `Close`, the same command stops at the lifecycle check. Only the first attempt counts as a refusal. When no rule wins on a running instance, the kernel returns `{ committed: false, outcome: "Refused" }`. The command runs no exit, transition, or entry actions. It leaves `seq` unchanged, adds no timeline row, and publishes no frame to `changes` or `observe`.',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`simulator.send`",
              detail:
                'returns `Result.succeed(next)`. Its trace records `Unhandled` with `step.outcome: "Refused"`. You can keep stepping from the unchanged snapshot. On a terminal snapshot a valid send records `AlreadyTerminal`. Invalid inputs can fail the `Result` before either decision.',
            },
            {
              lead: "`engine.send` and `client.send`",
              detail:
                "succeed with `Refused` for an admitted command with no winner. An awaited send can also succeed with `NotStarted`. A fresh send to a terminal instance fails with `InstanceEnded`, carrying the terminal status.",
            },
            {
              lead: "`view.send`",
              detail:
                'turns `Refused` and `NotStarted` into typed failures, `EventRefused` and `InstanceNotStarted`. A successful send always returns `{ _tag: "Handled", position }`, so you can pass `receipt.position` straight to `view.read("phase", { after: receipt.position })`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Two internal cases differ. An Activity’s ordered progress send still commits its delivery cursor when refused, so the stream can move on. An unmatched `.raise(...)` is skipped while the macrostep drains, preserving earlier microsteps.",
        },
      ],
    },
    {
      id: "matrix",
      heading: "Rejections and outcomes",
      blocks: [
        {
          _tag: "Table",
          headers: ["Layer", "Error / outcome", "What happened and what to check"],
          rows: [
            [
              "Optional static lint",
              "`ListenerMustHaveSource`",
              "Run `motive-lint --unsourced-listeners` to find listeners with no public `accepts` entry, `.raise`, or Activity `sends`.",
            ],
            [
              "State machine assembly",
              "`InternalEventCannotBeAccepted`",
              "`on(internal(X))` makes the listener private. Keep its address out of `accepts`. With plain `on(X)`, listing `internal(X)` in `accepts` alone does not trigger this check.",
            ],
            [
              "Ingress / Simulator send",
              "`EventTagMustBelongToChartAlphabet`",
              "Check the tag and namespace against `accepts`. Only public addresses reach the payload decoder.",
            ],
            [
              "Simulator send",
              "`AmbiguousEventAddress`",
              "Multiple accepted addresses share a bare tag, for example across namespaces or component placements. Choose one with `Namespace.prepare(ref, value)`.",
            ],
            [
              "Client / View / Engine send",
              "`MalformedEvent`",
              "Check the encoded shape, event schema and key assertions. Look for `address` and `field` when available.",
            ],
            [
              "Simulator send",
              "`SimulatorDefect`",
              "Inspect the underlying exception. For example, constructing `Probe` with an empty `note` throws during validation.",
            ],
            [
              "Engine send",
              "`StepDefect`",
              "A decoder or a step failed unexpectedly. Check `law` for a named violation and inspect the last committed snapshot.",
            ],
            [
              "Engine ingress / step",
              "`KeyTooLong`",
              "Event `messageId` / `PrimaryKey`, family key, or Resource key exceeded 1,100 bytes as JSON. Hash or shorten the key.",
            ],
            [
              "Keyed receipt check",
              "`Conflict`",
              "Keyed command reused an existing `(address, key)` with different canonical JSON content. Retry with the original payload or use a new key.",
            ],
            [
              "Keyed receipt check",
              "`ReceiptExpired`",
              "The receipt retention window for `(address, key)` elapsed. Inspect current state before sending a fresh command.",
            ],
            [
              "Lifecycle gate",
              "`InstanceParked`",
              "The instance or an ancestor is parked on an operational incident. Inspect and resolve the incident before sending again.",
            ],
            [
              "Client send",
              "`NotStarted`",
              "Awaited `client.send` or `engine.send` on an unstarted state machine with declared `input`. Call `start(input)` first. Without `input`, the first admitted send starts the state machine at sequence 1.",
            ],
            [
              "View send / discard send",
              "`InstanceNotStarted`",
              "Unstarted state machine with declared `input`. A `View` has no `start` method, and `{ discard: true }` fails immediately instead of returning `NotStarted`.",
            ],
            [
              "Engine send",
              "`InstanceEnded`",
              "The instance already reached `Done`, `Error`, `Escalated`, `Interrupted`, or `Cancelled`. Both `StatechartClient` and `View` fail with `InstanceEnded` carrying `status`.",
            ],
            [
              "Simulator send",
              "`AlreadyTerminal`",
              "`simulator.send` on a terminal snapshot returns `Result.succeed` and records an `AlreadyTerminal` trace row without committing a step.",
            ],
            [
              "Guard / action evaluation",
              "`GuardMustReturnBoolean` / `UpdateTargetMustRemainActive`",
              "Check the guard’s final result or whether a parallel rule exits the update target. `Simulator` returns the violation directly. Awaited memory engine, client, and View sends report it in `StepDefect.law`. Neither failure advances `seq`.",
            ],
            [
              "Rule selection",
              "`Refused` / `Unhandled`",
              'No enabled rule matched in the active states. `StatechartClient` and `engine.send` succeed with `Refused`. `Simulator` records `Unhandled` (`step.outcome: "Refused"`). `seq` is unchanged.',
            ],
            [
              "View send",
              "`EventRefused`",
              "No enabled rule matched in the active states. `View` fails in the Effect error channel with `{ chartName, instanceId, address }` so success always carries a committed `position`.",
            ],
          ],
        },
      ],
    },
  ],
})
