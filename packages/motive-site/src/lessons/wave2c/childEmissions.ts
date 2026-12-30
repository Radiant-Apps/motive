import { channelsLab, cursorLab } from "../../demos/emissions/labs.js"
import { defineLesson } from "../authoring.js"
import {
  renderEmissions,
  separateChannels,
  familyEmissions,
  orderedRetryExport,
} from "./emissionSources.js"

export const childEmissions = defineLesson({
  id: "child-charts/child-emissions",
  title: "Child emissions",
  pageLayout: "reference",
  examplePrefix: "child-emissions",
  deck: "Subscribe to a child state machine's `.emit()` facts from its parent with `ChildSite.emits.<Event>` and get strict sequence ordering, duplicate suppression, and retry fencing through `childThrough`.",
  summary:
    "Separate external `toLayer({ emits })` observers from parent `ChildSite.emits.<Event>` subscriptions, compare singular and family payloads, and trace how `childThrough` orders emissions against completion, retries, and child replacement.",
  keywords: [
    "RenderProgress",
    "RenderJob",
    "ExportJob",
    "external observer",
    "parent subscription",
    "childThrough",
    "duplicate",
    "gap",
    "retry",
    "replacement",
  ],
  symbols: [
    ".emit",
    "Renderer.emits.RenderProgress",
    "Renderers.emits.RenderProgress",
    "event.payload.key",
    "event.payload.event",
    "childThrough",
    "toLayer",
    "Statechart.contract",
    "Query.event",
    ".retry",
    ".reenter",
  ],
  diagnostics: [
    "ListenerCannotBeActive",
    "ListenerAlwaysPreempted",
    "UnresolvedReference",
    "AmbiguousInjection",
    "EventTagMustBelongToChartAlphabet",
    "ReservedEventPrefix",
    "ContractEmitsMustMatchClosure",
    "InvalidMemberPhase",
  ],
  beats: [],
  exercises: [],
  opening: [
    "When a child state machine emits an event with `.emit()`, both external handlers bound on the child's `toLayer({ emits })` and parent rules listening to `ChildSite.emits.<Event>` can observe it. They run independently from the same committed child step, and parent subscriptions preserve the order in which each attempt emitted its events.",
  ],
  proseSections: [
    {
      id: "external-vs-parent",
      heading: "External observers vs. parent subscriptions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Take a document export pipeline. `RenderJob` renders a document and emits `RenderProgress` as pages finish, plus a `RenderHeartbeat` for metrics. `ExportJob` spawns `RenderJob` under the occurrence `Renderer`, listens only to `Renderer.emits.RenderProgress`, and transitions to `Published` on `Renderer.Done`.",
        },
        {
          _tag: "Code",
          filename: "render-emissions.ts",
          language: "ts",
          expand: true,
          code: renderEmissions,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "External `emits` handlers are optional.",
              detail:
                "Binding `RenderJobChart.toLayer({ emits: { ... } })` attaches outbox listeners for external systems (logging, metrics, webhooks). Each handler receives `{ event, provenance, origin, stamp: { seq, actionIndex }, idempotencyKey, redelivery }` and returns `Effect.Effect<void, never, R>`. If you omit a key or call `RenderJobChart.toLayer()` with no `emits` object at all, Motive creates no external delivery duty for it.",
            },
            {
              lead: "Parent subscriptions are derived from parent rules.",
              detail:
                "`Statechart.make` collects every `Renderer.emits.<Event>` listener in `ExportJob` into that mount's compiled `subscriptions` list. When `RenderJob` commits an `.emit(RenderProgress, ...)`, the engine schedules a `ChildEmit` duty to `ExportJob` because it subscribed. If `RenderJobChart.toLayer` bound `RenderProgress`, the engine also schedules an independent external `Emit` duty.",
            },
            {
              lead: "Unsubscribed child emits never wake the parent.",
              detail:
                "When `RenderJob` emits `RenderHeartbeat`, the external `RenderHeartbeat` handler runs as usual, while `ExportJob` receives nothing and its sequence number does not advance. Conversely, dropping `RenderProgress` from `RenderJobChart.toLayer({ emits })` stops telemetry without affecting `ExportJob`'s subscription.",
            },
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Forward contracts",
          text: "If you declare the child boundary up front with `Statechart.contract({ name, output, error, accepts, emits: [RenderProgress, RenderHeartbeat] })`, list every event the child will emit in `emits` so the parent can subscribe before the child implementation exists. Closing the contract with `.make(RenderJob)` verifies the set matches and fails with `ContractEmitsMustMatchClosure` if they drift.",
        },
      ],
    },
    {
      id: "distinct-channels",
      heading: "Why child subscriptions never collide with commands or outcomes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose `ExportJob` also accepts `RenderProgress` as a plain external command (say, from an operator override) while still listening to `Renderer.emits.RenderProgress`.",
        },
        {
          _tag: "Code",
          filename: "separate-channels.ts",
          language: "ts",
          expand: true,
          code: separateChannels,
        },
        {
          _tag: "Paragraph",
          text: 'Sending `client.send.RenderProgress({ documentId: "guide", percent: 50 })` to `ExportJob` updates `fromExternal` to `50` and leaves `fromChild` at `0`. Internally, a plain event listener compiles to `e:RenderProgress`, whereas a child emission subscription compiles to a work channel bound to that specific mount (`w:<mount>:Emit:RenderProgress`). An external caller cannot forge a child emission either. Sending a raw tag like `emit.child.Renderer.RenderProgress` fails engine admission with `EventTagMustBelongToChartAlphabet`, and `emit.` is a reserved event prefix (`ReservedEventPrefix`).',
        },
        {
          _tag: "Paragraph",
          text: "The same separation holds even if a child state machine defines an event literally named `Done` (and both accepts and emits it). All three channels stay distinct on the child occurrence.",
        },
        {
          _tag: "Table",
          headers: ["Reference", "Meaning", "Where it is valid", "Payload in parent rule"],
          rows: [
            [
              "`Renderer.Done`",
              "Child entered terminal `State.Done`",
              "`on(Renderer.Done, ...)`",
              "`{ value }` (the child's terminal output)",
            ],
            [
              "`Renderer.events.Done`",
              "Command accepted by the child",
              "`.send(Renderer.events.Done, ...)`",
              "Outbound mail to the child",
            ],
            [
              "`Renderer.emits.Done`",
              "Notification emitted by the child via `.emit(Done, ...)`",
              "`on(Renderer.emits.Done, ...)`",
              "Decoded `Done` event (or `{ payload: { key, event } }` on a family)",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "If a child emits events inside a `Namespace` (such as `Media.Progress`), Motive mirrors that tree on the occurrence as `Renderer.emits.Media.Progress`.",
        },
        channelsLab,
      ],
    },
    {
      id: "singular-vs-family",
      heading: "Singular vs. family subscriptions (.each and .batch)",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'On a singular child (`RenderJobChart` directly or `RenderJobChart.as("Renderer")`), `on(Renderer.emits.RenderProgress)` hands your callback the decoded event directly, so you read `event.documentId` and `event.percent`.',
        },
        {
          _tag: "Paragraph",
          text: "On a child family created with `.each(name)` or `.batch(name)`, Motive needs to tell you which member emitted the event without colliding with any field names on the event itself (such as an event that already has a `key` or `event` property). Family emission listeners therefore receive `{ payload: { key, event } }`.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail: "`event.payload.key` is the string key of the child member that emitted it.",
            },
            {
              detail:
                "`event.payload.event` is the decoded emitted event struct (for example, `event.payload.event.percent`).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'This multi-chapter export uses `.each("Renderers")` to track progress per chapter and collect finished files as each child settles.',
        },
        {
          _tag: "Code",
          filename: "family-emissions.ts",
          language: "ts",
          expand: true,
          code: familyEmissions,
        },
        {
          _tag: "Paragraph",
          text: 'A `.batch("Renderers")` family uses the exact same `event.payload.key` and `event.payload.event` shape (and adds the required aggregate `Renderers.Done` barrier).',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Per-key ordering, cross-key independence.",
              detail:
                'Each member row in the family carries its own `childThrough` cursor. Emissions from `"ch-1"` arrive in strict order relative to `"ch-1"`, and emissions from `"ch-2"` arrive in strict order relative to `"ch-2"`, while `"ch-1"` and `"ch-2"` can interleave freely.',
            },
            {
              lead: "Reusable Queries stay pinned to the exact occurrence.",
              detail:
                "If you extract a helper with `Query.event(Renderer.emits.RenderProgress)` or `Query.event(Renderers.emits.RenderProgress)`, TypeScript ties it to that exact occurrence reference. Neither the bare `RenderProgress` schema, another child site's `emits.RenderProgress`, nor a child command reference can satisfy it.",
            },
          ],
        },
      ],
    },
    {
      id: "cursor",
      heading: "Ordered delivery and the parent emission cursor",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose `RenderJob` emits `40%` (`#1`), emits `80%` (`#2`), and then enters `Rendered`. Without ordering guarantees between a child and its parent, retries and redelivery could cause two problems.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "If `#1` (`40%`) is redelivered after `#2` (`80%`), the parent moves `progress` back from `80%` to `40%`.",
            },
            {
              detail:
                "If `Renderer.Done` arrives before `#2`, the child slot has already settled or been removed, so `#2` is dropped as stale and the parent transitions without ever seeing the final progress event.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Motive prevents both by keeping a per-child-attempt cursor called `childThrough` on the parent's child member record.",
        },
        {
          _tag: "Paragraph",
          text: "When `ExportJob` mounts `Renderer` (or adds a member key to `Renderers`), the member record starts at `attempt: 1` and `childThrough: 0`. Each time the child commits an `.emit(...)` whose address is in the parent mount's compiled `subscriptions` list, the runtime allocates the next 1-based sequence number `n` (`1, 2, 3, ...`) for that child incarnation and attempt and attaches it to the `ChildEmit` delivery packet. Redeliveries of the same duty reuse the same `n`. Unsubscribed emissions like `RenderHeartbeat` do not consume a number.",
        },
        {
          _tag: "Paragraph",
          text: 'When a `ChildEmit` packet `(ref, attempt, n, address, event)` arrives at the parent, the kernel checks `ref`, `attempt`, `status === "Running"`, and `n` against `childThrough`.',
        },
        {
          _tag: "Table",
          headers: ["Incoming `ChildEmit` condition", "Kernel outcome", "Parent commit & state"],
          rows: [
            [
              'Wrong `ref`, wrong `attempt`, `status !== "Running"`, or `n < 1`',
              "`Stale`",
              "No commit. Snapshot and `seq` stay unchanged.",
            ],
            [
              "`n <= childThrough`",
              "`Duplicate`",
              "No commit. Ignored without running the rule or bumping `seq`.",
            ],
            [
              "`n > childThrough + 1`",
              "`Gap`",
              "No commit. Deliver it again after the missing emissions commit.",
            ],
            [
              "`n === childThrough + 1`",
              "`Handled`",
              "Runs the matching `on(Renderer.emits.<Event>)` rule and advances `childThrough` to `n` atomically in one parent commit.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "The same cursor fences completion and retry handoffs.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Completion waits for the full emission prefix.",
              detail:
                "When `RenderJob` finishes without a retry, its `ChildOutcome` packet carries `through`, the total count of subscribed emissions that attempt produced. The parent rejects `ChildOutcome` with `Gap` whenever `through > childThrough` (and `Stale` if `through < childThrough`). `Renderer.Done` or `Renderer.Error` commits only once `through === childThrough`. If the parent stays running after the member settles, a late `ChildEmit` returns `Stale`. Here `Published` ends the parent itself, so further deliveries return `AlreadyTerminal`.",
            },
            {
              lead: "Retries wait for the prefix, then start a fresh cursor at `0`.",
              detail:
                'If the parent attaches `.retry(RetryRender)` to `spawn(Renderer)` and `RenderJob` enters `Disconnected` after emitting `#1`, `ChildRetry` also carries `through: 1` and cannot move the member into `Retrying` until `childThrough === 1`. While waiting on the retry deadline, the member stays in `status: "Retrying"` with `childThrough: 1`. When the retry fires, Motive spawns a new child instance at `attempt: 2` and resets `childThrough` to `0`. Late packets from attempt `1` fail the `attempt` check as `Stale`, and attempt `2` starts numbering its subscribed emissions at `1`.',
            },
            {
              lead: "Replacements allocate a new `ref` at `childThrough: 0`.",
              detail:
                "Re-entering the mounting state with `.reenter()` (or removing and re-adding a key in `.each()`) cancels the old child and creates a fresh incarnation with a new `ref`, `attempt: 1`, and `childThrough: 0`. Any late packet from the retired child fails the `ref` check as `Stale`.",
            },
          ],
        },
        cursorLab,
        {
          _tag: "Code",
          filename: "ordered-retry-export.ts",
          language: "ts",
          expand: true,
          code: orderedRetryExport,
        },
        {
          _tag: "Paragraph",
          text: "The engines preserve this ordering across delivery and recovery.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Shared parent delivery lane.",
              detail:
                'Both the memory engine and Cluster enqueue `ChildEmit` and `ChildOutcome` on the child\'s `"parent"` delivery lane in commit order, so normal execution delivers `#1`, `#2`, and `through: 2` sequentially without even triggering gaps.',
            },
            {
              lead: "Checkpoint and migration safety.",
              detail:
                "Checkpoint validation requires `0 <= childThrough <= frame.seq - member.revision` (rejecting impossible cursors with `InvalidMemberPhase`), because each consumed emission commits a parent step after the child's birth revision. If a live migration removes a subscription while an already-numbered `ChildEmit` is still in flight, the kernel still advances `childThrough` on arrival without running a rule so the remaining stream and `through` barrier stay aligned.",
            },
          ],
        },
      ],
    },
    {
      id: "checks",
      heading: "Reachability and assembly checks",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Unlike `Renderer.Done` and `Renderer.Error`, subscribing to a child's emissions is always optional. A parent that spawns `Renderer` and never writes `on(Renderer.emits.RenderProgress)` assembles cleanly.",
        },
        {
          _tag: "Paragraph",
          text: "Once you do add a child emission listener, `Statechart.make` checks that the subscription names a real mounted occurrence and can actually run.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Shared lifetime.",
              detail:
                "The listening state and the state that mounts `spawn(Renderer)` must be able to be active at the same time. Put `on(Renderer.emits.RenderProgress)` on the mounting state itself (`Exporting`), an ancestor (`ExportJob`), a descendant of `Exporting`, or a parallel peer region. Putting it on a mutually exclusive sibling like a nonterminal `Idle` fails assembly with `ListenerCannotBeActive`.",
            },
            {
              lead: "No dead ancestor listeners.",
              detail:
                "If `Exporting` already has an unconditional `on(Renderer.emits.RenderProgress)` handler and `ExportJob` adds another one for the same occurrence, `Exporting` always preempts `ExportJob`. Assembly rejects the unreachable ancestor rule with `ListenerAlwaysPreempted`. Guarding the nearer handler with `.when(...)` or placing it in only one branch of a choice leaves the ancestor reachable.",
            },
            {
              lead: "Exact occurrence reference.",
              detail:
                'Subscribe through the exact occurrence mounted by `spawn(...)`. If you mount `const Renderer = RenderJobChart.as("Renderer")` and write `on(RenderJobChart.emits.RenderProgress)`, assembly cannot match `RenderJob` to `Renderer` and fails with `UnresolvedReference`. When two `Component` placements both mount a child with the same short name, qualify the subscription with the placement (for example, `Left.children.Renderer.emits.RenderProgress`) to avoid `AmbiguousInjection`.',
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["Mistake", "When caught", "Diagnostic"],
          rows: [
            [
              "Listening to `Renderer.emits.RenderProgress` in a sibling state that cannot be active with `Exporting`",
              "`Statechart.make`",
              "`ListenerCannotBeActive`",
            ],
            [
              "Adding an ancestor `on(Renderer.emits.RenderProgress)` that is always shadowed by an unconditional descendant listener",
              "`Statechart.make`",
              "`ListenerAlwaysPreempted`",
            ],
            [
              'Subscribing to `RenderJobChart.emits.RenderProgress` when `Exporting` mounted `Renderer = RenderJobChart.as("Renderer")`',
              "`Statechart.make`",
              "`UnresolvedReference`",
            ],
            [
              "Referencing an unqualified child occurrence shared across two Component placements",
              "`Statechart.make`",
              "`AmbiguousInjection`",
            ],
            [
              "Closing a `Statechart.contract` whose `emits` list disagrees with the chart's actual `.emit()` calls",
              "`contract.make`",
              "`ContractEmitsMustMatchClosure`",
            ],
            [
              "Sending a raw internal tag like `emit.child.Renderer.RenderProgress` through the engine",
              "Runtime admission",
              "`EventTagMustBelongToChartAlphabet`",
            ],
            [
              "Defining an event schema with a tag starting with `emit.`",
              "Declaration / assembly",
              "`ReservedEventPrefix`",
            ],
            [
              "Restoring a child snapshot with negative or out-of-range `childThrough`",
              "Checkpoint validation",
              "`InvalidMemberPhase`",
            ],
          ],
        },
      ],
    },
  ],
})
