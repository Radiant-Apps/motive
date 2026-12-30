import { channelsLab, cursorLab } from "../../demos/emissions/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import {
  renderEmissions,
  separateChannels,
  familyEmissions,
  orderedRetryExport,
} from "./emissionSources.js"
import Observer from "./charts/emissions01.js"
import Subscriber from "./charts/emissions02.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "child-charts/child-emissions",
  title: "Child emissions",
  pageLayout: "reference",
  examplePrefix: "child-emissions",
  deck: "A child can report progress to its parent and to an external observer. Each decides independently which events to receive.",
  summary:
    "Compare external observers with parent subscriptions, read family payloads and see how `childThrough` orders progress, completion and retries.",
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
  proseSections: [
    {
      id: "external-vs-parent",
      headingAlias: "beat-1",
      heading: "External observers vs. parent subscriptions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "As `RenderJob` renders a document, it calls `.emit()` to report progress and send heartbeats. The parent state machine, `ExportJob`, spawns it as `Renderer` and listens for progress with `on(Renderer.emits.RenderProgress)`. The external observer listens for both events.",
        },
        {
          _tag: "Paragraph",
          text: "Emit progress, then switch the observer to Omitted and emit again. Watch which values change when you send the same event directly to the parent.",
        },
        channelsLab,
        {
          _tag: "Code",
          filename: "render-emissions.ts",
          language: "ts",
          foldLabel: "Child, parent and observer",
          code: renderEmissions,
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "External delivery.",
              detail:
                "Each handler you bind in `RenderJobChart.toLayer({ emits })` receives the decoded event, its origin, provenance, commit stamp, redelivery status and an `idempotencyKey` you can use to deduplicate deliveries. Omit the handler and Motive queues no external duty for that event.",
            },
            {
              lead: "Parent delivery.",
              detail:
                "Motive derives the subscription from the parent state machine’s rules. Committing `RenderProgress` queues a `ChildEmit` duty independently of the external `Emit` duty. A `RenderHeartbeat` leaves the parent’s sequence number unchanged.",
            },
          ],
        },
      ],
    },
    {
      id: "distinct-channels",
      heading: "Why child subscriptions never collide with commands or outcomes",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'The lab imports `Renderer` from `render-emissions.ts` and gives `ExportJob` a second rule for plain commands. Calling `client.send.RenderProgress({ documentId: "guide", percent: 50 })` updates `fromExternal` to `50` and leaves `fromChild` alone.',
        },
        {
          _tag: "Code",
          filename: "separate-channels.ts",
          language: "ts",
          foldLabel: "Separate progress fields",
          code: separateChannels,
        },
        {
          _tag: "Paragraph",
          text: "The command routes to `e:RenderProgress`. The child subscription routes to `w:<mount>:Emit:RenderProgress`, which identifies the mounted renderer. An external caller cannot forge that delivery by sending an internal tag.",
        },
        {
          _tag: "Paragraph",
          text: "A child can even accept and emit an event named `Done`. The reference tells Motive which channel you mean.",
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
      ],
    },
    {
      id: "singular-vs-family",
      heading: "Singular vs. family subscriptions (.each and .batch)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "For a single child, read `event.documentId` and `event.percent` directly. With `.each()` or `.batch()`, `event.payload.key` identifies the member and `event.payload.event` holds the decoded event. This keeps the member key separate even if the event has its own `key` field.",
        },
        {
          _tag: "Paragraph",
          text: 'Here `.each("Renderers")` tracks progress by chapter. Each member has its own cursor, so updates from different chapters can interleave.',
        },
        {
          _tag: "Code",
          filename: "family-emissions.ts",
          language: "ts",
          foldLabel: "Progress by chapter",
          code: familyEmissions,
        },
        {
          _tag: "Paragraph",
          text: "With `.batch()`, the payload stays the same and you also handle `Renderers.Done` when the whole batch settles.",
        },
        {
          _tag: "Paragraph",
          text: "Use `Query.event(Renderer.emits.RenderProgress)` to read the trigger in a reusable Query. TypeScript compares `WorkOutcome` types structurally. Two placements that each expose a `Renderer` with the same emitted payload can satisfy the same Query. At runtime, Motive routes the emission to the occurrence named by the listening rule.",
        },
      ],
    },
    {
      id: "cursor",
      headingAlias: "beat-2",
      heading: "Ordered delivery and the parent emission cursor",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A late 40% update could undo 80% progress, or completion could arrive before the last update. To prevent both, the parent records the last consecutive emission it consumed for this attempt in `childThrough`.",
        },
        cursorLab,
        {
          _tag: "Paragraph",
          text: "Only subscribed emissions get a number `n`, starting at 1. Redelivery keeps the same number. The parent checks each `ChildEmit` against the current child and its cursor, which starts at 0.",
        },
        {
          _tag: "Table",
          headers: ["Incoming `ChildEmit`", "Outcome", "Parent decision"],
          rows: [
            [
              "Wrong `ref` or `attempt`, member no longer running, or `n` outside the positive safe integers",
              "`Stale`",
              "Reject the packet without committing.",
            ],
            ["`n <= childThrough`", "`Duplicate`", "Ignore the replay. The parent’s `seq` stays put."],
            [
              "`n > childThrough + 1`",
              "`Gap`",
              "Wait for the missing emissions, then deliver this packet again.",
            ],
            [
              "`n === childThrough + 1`",
              "`Handled`",
              "Dispatch the subscribed emission and commit any enabled rule’s effects together with `childThrough = n`. The cursor advances even if no rule runs.",
            ],
          ],
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Completion and retry.",
              detail:
                "`ChildOutcome` and `ChildRetry` carry `through`, the attempt’s final count. The parent can settle the child or schedule a retry only when `through === childThrough`. A higher count gives `Gap` and a lower one gives `Stale`. Once `ExportJob` ends, further deliveries return `AlreadyTerminal`.",
            },
            {
              lead: "Retry policy.",
              detail:
                "`spawn(Renderer).retry(RetryRender)` declares retryable work. The policy you bind in `ExportJobChart.toLayer({ retries })` sets the schedule. Attaching `.retry(RetryRender)` requires a `RetryRender` binding when you register the parent. Its policy can decline a retry, in which case the parent receives `Renderer.Error`. The cursor holds its value while the child is `Retrying`. When the retry fires, the same `ref` gets a new attempt with `childThrough` reset to 0.",
            },
            {
              lead: "Replacement.",
              detail:
                "Re-entering `Exporting` with `.reenter()` or removing and re-adding an `.each()` key creates a new `ref` at attempt 1 with a fresh cursor. Packets for the old child are stale.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "ordered-retry-export.ts",
          language: "ts",
          foldLabel: "Retry and replacement rules",
          code: orderedRetryExport,
        },
        {
          _tag: "Subheading",
          id: "checkpoints",
          text: "Delivery across restarts and migrations",
        },
        {
          _tag: "Paragraph",
          text: "The memory engine and Cluster queue emissions and completion in commit order on the child’s parent delivery lane. Checkpoint validation requires `0 <= childThrough <= frame.seq - member.revision` because each consumed emission takes a parent commit.",
        },
        {
          _tag: "Paragraph",
          text: "If a migration removes a subscription while a numbered emission is in flight, the parent still counts it without dispatching it. That keeps later emissions and completion in order.",
        },
        {
          _tag: "Paragraph",
          text: "If you declare the child’s emissions up front in `Statechart.contract({ name, output, error, emits })`, closing it with `.make(RenderJob)` checks that the implementation emits exactly that set.",
        },
      ],
    },
    {
      id: "checks",
      heading: "Reachability and assembly checks",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Subscriptions are optional. If you add one, the listener must be able to run while its child is mounted. Qualify shared names by placement, as in `Left.children.Renderer.emits.RenderProgress`. If a nearer rule would always win, guard it with `.when(...)` to leave the ancestor reachable.",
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
              "Closing a `Statechart.contract` whose `emits` list disagrees with the child’s actual `.emit()` calls",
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

// Keep the original standalone programs available to bookmarked Playground URLs.
export const childEmissions: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "child-emissions-01",
      lessonId: lesson.id,
      title: "Child emissions · External observers vs. parent subscriptions",
      filename: "child-emissions.ts",
      mode: "browser",
      chart: Observer,
      sourceCode: sources.emissions01,
      summary:
        "Inspect the renderer’s progress observer and the parent that spawns it without subscribing.",
    },
    {
      id: "child-emissions-02",
      lessonId: lesson.id,
      title: "Child emissions · Ordered delivery and gap/duplicate handling",
      filename: "child-emissions.ts",
      mode: "browser",
      chart: Subscriber,
      sourceCode: sources.emissions02,
      summary: "Send Restart and inspect the replacement renderer. Open the lesson to reorder deliveries.",
    },
  ],
}
