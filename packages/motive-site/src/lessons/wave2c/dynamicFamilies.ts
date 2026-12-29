import { explorables } from "../../demos/DynamicFamiliesExplorables.js"
import { defineLesson } from "../authoring.js"

export const dynamicFamilies = defineLesson({
  id: "multiplicity/dynamic-families",
  title: "Dynamic Families with .each",
  pageLayout: "hub",
  examplePrefix: "dynamic-families",
  deck: "Keep a keyed set of activities, timers, or child machines synced to your state as it changes, without exiting the state to restart the whole group.",
  summary:
    "How .each reconciles live keyed membership as each macrostep stabilizes, why retained keys keep their captured input across mapping drift, how Settled differs from Empty, how .restart/.cancel and Query.each/Query.option work, and when the 4,096 occurrence cap applies.",
  keywords: [
    "each",
    "dynamic families",
    "reconciliation",
    "MemberAdded",
    "MemberRemoved",
    "MemberDone",
    "MemberError",
    "MemberDefect",
    "Settled",
    "Empty",
    "restart",
    "cancel",
    "Query.each",
    "Query.option",
    "delivery queue",
    "earliest deadline",
    "maximumDynamicOccurrencesPerInstance",
  ],
  symbols: [
    "Activity.make",
    "Timer.relative",
    "Timer.absolute",
    ".each",
    ".batch",
    ".as",
    "MemberAdded",
    "MemberRemoved",
    "MemberDone",
    "MemberError",
    "MemberDefect",
    "Settled",
    "Empty",
    ".restart",
    ".cancel",
    "Query.each",
    "Query.option",
    "Query.optionEach",
    "StepDefect",
    "maximumDynamicOccurrencesPerInstance",
  ],
  diagnostics: [
    "DuplicateMember",
    "FamilyNeedsMembership",
    "FamilyNeedsStringKey",
    "InvalidFamilyMapping",
    "StaleMember",
    "MemberAlreadySettled",
    "StrictReadMustBeProvablyActive",
    "StrictEachReadRequiresMountedSite",
    "MicrostepLimitExceeded",
    "KeyTooLong",
    "DynamicOccurrenceLimitExceeded",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "when-to-pick-each",
      heading: "When fixed mounts and .batch stop fitting",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`.as` fixes every slot when you write the chart. `.batch` captures a roster once on state entry and joins when every member finishes.",
        },
        {
          _tag: "Paragraph",
          text: "Neither fits work whose roster keeps changing while the state stays active. Think of open document watchers in an editor, per-thread outbound deliveries in a browser worker, or a rolling set of expiration timers. You do not want to exit and reenter the state just because one new key showed up or one old key closed, tearing down every healthy worker halfway through an HTTP call.",
        },
        {
          _tag: "Paragraph",
          text: "That is what `.each` is for. Call `.each(name)` on a definition from `Activity.make`, `Timer.relative`, `Timer.absolute`, or a child chart, then mount that family on a state with a pure mapping from current state to the keys that should exist. On entry and at macrostep stabilization, once enabled `always` edges settle, Motive diffs the desired keys against the mounted cohort: new keys start, dropped keys cancel, and untouched keys keep running. A key removed and restored before the next reconciliation pass keeps its original `ref` and captured input. If you restore it in a `MemberRemoved` handler, the next pass allocates a fresh `ref` and captures the new input, even within the same macrostep.",
        },
        {
          _tag: "Table",
          headers: ["Mode", "Works on", "When keys are captured", "Completion channel", "Best fit"],
          rows: [
            [
              "`.as(name)`",
              "Activity, Timer, Child",
              "Compile time (fixed single slot)",
              "`Done` (required when reachable)",
              "Named concurrent slots like `Hero` and `Thumbnail`",
            ],
            [
              "`.batch(name)`",
              "Activity, Child (not Timer)",
              "Once on state entry or `.reenter()`",
              "Aggregate `Done` with `Record<string, Exit>`",
              "Fan-out/fan-in cohorts with a join barrier",
            ],
            [
              "`.each(name)`",
              "Activity, Timer, Child",
              "Reconciled on entry and at macrostep stabilization",
              "No aggregate `Done`; `Settled` and `Empty` instead",
              "Long-lived rosters that grow, shrink, or shift in place",
            ],
          ],
        },
        {
          _tag: "Code",
          filename: "workers.ts",
          language: "ts",
          code: `import { Activity, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const SetDesired = Schema.TaggedStruct("SetDesired", {
  desired: Schema.Record(Schema.String, Schema.String),
})
const Pause = Schema.TaggedStruct("Pause", {})
const Resume = Schema.TaggedStruct("Resume", {})

const SyncItem = Activity.make("SyncItem", {
  input: Schema.Struct({ revision: Schema.String }),
  success: Schema.String,
  error: Schema.String,
})
const Workers = SyncItem.each("Workers")

const rules = Rules.of<typeof Workspace>()

class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Syncing, Paused])
}

class Syncing extends State.Atomic<Syncing>()("Syncing", {
  desired: Schema.Record(Schema.String, Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed({ alpha: "v1", beta: "v1" })),
  ),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Workers, ({ state }) =>
      Object.entries(state.desired).map(
        ([key, revision]) => [key, { revision }] as const,
      ),
    ),
    on(SetDesired).update(Syncing, ({ event }) => ({ desired: event.desired })),
    on(Pause, Paused),
    on(Workers.MemberDone),
    on(Workers.MemberError),
  ])
}

class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Syncing)])
}

export const WorkspaceChart = Statechart.make(Workspace, {
  accepts: [SetDesired, Pause, Resume],
})`,
          expand: true,
        },
      ],
    },
    {
      id: "how-reconciliation-runs",
      heading: "How keyed reconciliation works",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Your membership producer can return a plain record, a `Map`, or any iterable of `[key, input]` pairs, or an iterable of string keys for inputless work. Motive checks that every key is a string (`FamilyNeedsStringKey`), rejects duplicates before commit (`DuplicateMember`), preserves unusual keys like `""` and `"__proto__"`, and sorts keys in ascending order so every run produces the same transitions. Keep keys concise: any key whose JSON encoding exceeds 1,100 bytes fails with `KeyTooLong` to stay within SQL index bounds.',
        },
        {
          _tag: "Paragraph",
          text: "Reconciliation runs in passes after enabled `always` edges settle, repeating until every live `.each` mapping stabilizes. On each pass, every family reads the same frozen view of the previous roster, so one `.each` family can derive its keys from another without declaration order deciding which generation it sees. If two families or transition handlers keep ping-ponging keys without settling, Motive stops at the 256-microstep limit with `MicrostepLimitExceeded` and rolls the step back cleanly.",
        },
        {
          _tag: "Paragraph",
          text: "During a pass, added keys are armed and dropped keys are cancelled, releasing any held Resource grants too. Mixed `MemberAdded` and `MemberRemoved` events enqueue in ascending key order. Leaving the mounting state cancels every live member in the family and drops the cohort.",
        },
        explorables.rosterLab,
      ],
    },
    {
      id: "channels-settled-empty",
      heading: "Member channels, Settled, and Empty",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because an `.each` family stays open, it has no aggregate `.Done` or aggregate `.Error`. Instead it exposes per-member events and two zero-crossing signals:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`MemberAdded` and `MemberRemoved`:",
              detail:
                "Carry `{ key }`. Both are optional. Useful for counters, audit trails, or reacting when a reconciliation pass changes the roster.",
            },
            {
              lead: "`MemberDone`:",
              detail:
                "Carries `{ key, value }`. For timers, `value` is `void`; child charts whose output is `Schema.Never` omit this channel. Optional.",
            },
            {
              lead: "`MemberError`:",
              detail:
                "Carries `{ key, error, cause }`. Required whenever the Activity or child chart can fail with a modeled error, including Resource acquisition or preparation errors. Omitted on timers and errorless child charts.",
            },
            {
              lead: "`MemberDefect`:",
              detail:
                "Carries `{ key, incident, defect }`. Optional supervision hook for unexpected crashes, omitted on timers.",
            },
            {
              lead: "`Settled` and `Empty`:",
              detail:
                "Payloadless and optional. `Settled` fires when the count of non-settled members drops from nonzero to zero. `Empty` fires when the count of mounted keys drops from nonzero to zero.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The split between `Settled` and `Empty` matters because finished members stay in the mounted cohort until your mapping removes their keys. A member can finish or be cancelled and stay visible in the family with its `Exit` recorded. Seven cases show how those signals diverge:",
        },
        {
          _tag: "Table",
          headers: ["What changed", "Signals enqueued"],
          rows: [
            [
              "Key added or removed while others stay running",
              "`MemberAdded` or `MemberRemoved` in ascending key order",
            ],
            [
              "Last running member finishes (`MemberDone` / `MemberError` / `MemberDefect`)",
              "Member outcome, then `Settled` (key stays mounted)",
            ],
            [
              "Last running member cancelled with `.cancel(F, key)`",
              "`Settled` (key stays mounted with `Exit.interrupt()`)",
            ],
            ["Last running member removed while settled keys remain", "`MemberRemoved`, then `Settled`"],
            [
              "Only mounted member removed while still running",
              "`MemberRemoved`, then `Settled`, then `Empty`",
            ],
            ["Only mounted member removed after already settling", "`MemberRemoved`, then `Empty`"],
            ["State entered with an empty mapping", "Neither `Settled` nor `Empty`"],
          ],
        },
        {
          _tag: "Paragraph",
          text: "If your `.each` family spawns child charts, you also get keyed mail and scoped subscriptions on the same handle: send to a specific live child with `.send(Workers.events.Ping, ({ to }) => to(key, payload))`, and subscribe to child emissions with `on(Workers.emits.Progress)`, where `event.payload` gives you `{ key, event }`.",
        },
      ],
    },
    {
      id: "retained-keys-and-controls",
      heading: "Retained keys, .restart, and .cancel",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Here is the rule that surprises people once and then makes total sense forever: **a retained key keeps its captured input and outcome even if your mapping function starts returning a different value for that key.**",
        },
        {
          _tag: "Paragraph",
          text: 'Suppose `"alpha"` was armed with `{ revision: "v1" }`. On the next step, your state changes so the mapping returns `{ alpha: { revision: "v2" } }`. Because `"alpha"` is still in the key set, Motive treats it as the same logical member: it does not interrupt the running handler, does not swap the input underneath it, and does not clear an already-recorded `Exit`. If `"alpha"` is already settled, it stays settled until you either explicitly restart it or drop its key.',
        },
        {
          _tag: "Paragraph",
          text: "When you want to act on one mounted member in place, open Activity and Timer `.each` families support `.restart(F, selector)` and `.cancel(F, selector)` on the arming state or any descendant. The selector can be a string key, `{ ref }`, a callback, or a `Query`.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`.cancel(F, selector)`:",
              detail:
                "Stops a running, waiting, or retrying attempt, releases its Resource grants, and writes `Exit.interrupt()` into that key's slot without removing the key. Targeting a missing key or outdated `{ ref }` fails the step with `StaleMember`; targeting a settled or `Publishing` member fails with `MemberAlreadySettled` because its `Exit` is already recorded.",
            },
            {
              lead: "`.restart(F, selector)`:",
              detail:
                "Supersedes the member whether running or settled, allocates a fresh `ref` at attempt `1`, and reruns the work using the **originally captured input**. It does not re-read drifted mapping inputs.",
            },
            {
              lead: "Remove and re-add the key:",
              detail:
                'When you actually want the new `"v2"` input, drop the key from the mapping so Motive retires the old incarnation, then include it again or switch to a key that identifies the new revision. Late deliveries from the old `ref` are fenced automatically as `Stale`.',
            },
          ],
        },
        {
          _tag: "Code",
          filename: "controls.ts",
          language: "ts",
          code: `import { Activity, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const RetryWorker = Schema.TaggedStruct("RetryWorker", { key: Schema.String })
const StopWorker = Schema.TaggedStruct("StopWorker", { key: Schema.String })
const StopExact = Schema.TaggedStruct("StopExact", { ref: Schema.String })

const SyncItem = Activity.make("SyncItem", {
  input: Schema.Struct({ revision: Schema.String }),
  success: Schema.String,
  error: Schema.String,
})
const Workers = SyncItem.each("Workers")
const rules = Rules.of<typeof Syncing>()

class Syncing extends State.Atomic<Syncing>()("Syncing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Workers, () => ({ alpha: { revision: "v1" } })),
    on(RetryWorker).restart(Workers, ({ event }) => event.key),
    on(StopWorker).cancel(Workers, ({ event }) => event.key),
    // A stale click cannot cancel a replacement.
    on(StopExact).cancel(Workers, ({ event }) => ({ ref: event.ref })),
    on(Workers.MemberError),
  ])
}

export const SyncChart = Statechart.make(Syncing, {
  accepts: [RetryWorker, StopWorker, StopExact],
})`,
          expand: true,
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Which families support .restart and .cancel",
          text: "Only open `.each` Activity and Timer families, plus singular Timers without a selector, expose `.restart` and `.cancel`. Fixed `.batch` cohorts do not support per-member controls, and `.each` child charts are controlled by sending them events or removing their key from the mapping. See [Keys and Incarnation Identity](/docs/multiplicity/keys-and-incarnation-identity) for the full generation and ref coordinates.",
        },
      ],
    },
    {
      id: "reading-families-with-queries",
      heading: "Reading a family: Query.each vs. Query.option",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Inside guards, transitions, or UI selections, you read a mounted family by yielding it directly (`yield* Workers`) or calling `Query.each(Workers)`. You get back a readonly record keyed by member string, where each entry holds `{ ref, exit: Option<Exit<A, E>> }`. That `exit` is `Option.none()` while the member is running, waiting on a Resource, or retrying, and `Option.some(exit)` once its outcome is recorded, including while it is `Publishing` Resource outputs before settlement. Because the `Exit` is already recorded during `Publishing`, calling `.cancel` on a publishing member returns `MemberAlreadySettled`.",
        },
        {
          _tag: "Paragraph",
          text: "`Query.each(Workers)` is a strict read (`StrictReadMustBeProvablyActive`). TypeScript checks strict selection perspectives at compile time, and chart assembly checks statically visible family reads inside chart declarations. If you bypass the type check, evaluating the read against an unmounted site fails with `StrictEachReadRequiresMountedSite`. When you read from a parent state like `Workspace` that could be in `Paused` instead of `Syncing`, use `Query.option(Workers)`, which is equivalent to `Query.optionEach(Workers)`. It keeps all three cases distinct:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`Option.none()`:",
              detail:
                "The mounting state is inactive, or the instance was interrupted and its live mounts were torn down even though the root configuration is retained.",
            },
            {
              lead: "`Option.some({})`:",
              detail: "The mounting state is active and currently maps zero keys.",
            },
            {
              lead: "`Option.some({ alpha: { ref, exit } })`:",
              detail:
                "The mounting state is active with mounted members, each carrying its own `Option<Exit>`.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "selections.ts",
          language: "ts",
          code: `import {
  Activity, Query, Rules, State, Statechart, States,
} from "@radiantops/motive"
import { Schema } from "effect"

const Pause = Schema.TaggedStruct("Pause", {})
const Resume = Schema.TaggedStruct("Resume", {})

const SyncItem = Activity.make("SyncItem", {
  input: Schema.Struct({ revision: Schema.String }),
  success: Schema.String,
  error: Schema.String,
})
const Workers = SyncItem.each("Workers")
const rules = Rules.of<typeof Workspace>()

class Workspace extends State.Compound<Workspace>()("Workspace") {
  static states = States.make(() => [Syncing, Paused])
}

class Syncing extends State.Atomic<Syncing>()("Syncing") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Workers, () => ({ alpha: { revision: "v1" } })),
    on(Pause, Paused),
    on(Workers.MemberError),
  ])
}

class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Syncing)])
}

const WorkspaceChart = Statechart.make(Workspace, { accepts: [Pause, Resume] })

// Valid because Syncing mounts Workers:
export const activeWorkers = WorkspaceChart.at(Syncing).select(
  Query.gen(function* () {
    // Record<string, { ref: string; exit: Option<Exit<string, string>> }>
    return yield* Workers
  }),
)

// Safe from the root even while Paused or interrupted:
export const optionalWorkers = WorkspaceChart.at(Workspace).select(
  Query.option(Workers),
)`,
          expand: true,
        },
      ],
    },
    {
      id: "choosing-keys-in-real-systems",
      heading: "Choosing keys: per-thread queues and earliest-deadline timers",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because retained keys keep their captured input, **what you choose as the key** is the real design lever with `.each`. Two production patterns come up constantly:",
        },
        {
          _tag: "Paragraph",
          text: '**1. Head-of-line delivery queues: key by work item, not by thread.** Suppose a browser worker maintains an ordered outbox per conversation thread and must run at most one outbound send per thread at a time. If you keyed `Deliveries` by `threadId`, finishing message 1 and shifting message 2 to the head would leave the `"thread-a"` key retained and settled, so message 2 would never launch. Instead, map `[head.submissionId, head]` for every thread with a non-empty queue, keeping a blocked delivery head mapped in place after `MemberError`. Because its key stays retained with a settled failure `Exit`, it will not loop on its own, other threads keep moving, and a later retry can call `.restart(Deliveries, head.submissionId)` on the existing member. Filtering blocked heads out of the mapping would retire the member and make `.restart` fail with `StaleMember`. Once a delivery succeeds and pops the queue, reconciliation removes `msg-1` and arms `msg-2` in the same commit.',
        },
        {
          _tag: "Paragraph",
          text: "**2. Earliest-deadline timers: key by the winning deadline.** Suppose you hold dozens of acknowledged receipts expiring at different timestamps, and you only want one armed timer tracking whichever expires next. Key a `Timer.absolute` `.each` family by the earliest receipt's identity and deadline, such as `${receiptId}@${expiresAt}`. When an earlier deadline arrives, or when the oldest receipt is cleared early, the mapping emits the new winning key. Reconciliation cancels the old deadline and arms the new one in place, without leaving the state or duplicating timer-reset logic across transitions.",
        },
        explorables.keyedPatterns,
      ],
    },
    {
      id: "occurrence-cap-and-scale",
      heading: "The 4,096 occurrence cap and when to partition",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every engine enforces `maximumDynamicOccurrencesPerInstance`, which defaults to **4,096** and is configurable on memory and cluster engines. That cap counts **all** keyed Activity, Timer, and child chart members across `.batch` and `.each` families combined inside a single instance.",
        },
        {
          _tag: "Paragraph",
          text: 'If a step tries to add members that push the instance past the cap, the whole step fails before commit with a `StepDefect` reporting `law: "DynamicOccurrenceLimitExceeded"` and payload-free evidence, leaving the previous snapshot intact. Lowering the configured limit on an existing instance does not break it: live members stay mounted and removals still succeed, while only new additions above the limit are refused.',
        },
        {
          _tag: "Paragraph",
          text: "That ceiling is deliberate, not arbitrary. Every `.each` reconciliation evaluates the full mapping and checkpoints the cohort on the owning instance. For tens, hundreds, or a couple thousand concurrent members that keeps reasoning and recovery dead simple. Once you need tens of thousands of simultaneously active items, stop putting them in one mapping: partition them across separate root instances or sharded child parents so each commit stays small and mailboxes stay uncontended.",
        },
        {
          _tag: "Paragraph",
          text: "From here, look at [Keys and Incarnation Identity](/docs/multiplicity/keys-and-incarnation-identity) for how `ref`, `revision`, `microstep`, `ordinal`, and `attempt` fence late replies, or [Dynamic Family Views](/docs/multiplicity/dynamic-family-views) for deriving live summaries from `Query.each` and `Query.option`.",
        },
      ],
    },
  ],
})
