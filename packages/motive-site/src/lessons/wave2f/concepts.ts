import { explorables } from "../../demos/CoreConceptsExplorables.js"
import { defineLesson } from "../authoring.js"

export const concepts = defineLesson({
  id: "understand/concepts",
  title: "Core Concepts",
  pageLayout: "hub",
  examplePrefix: "concepts",
  deck: "How statecharts structure complex behavior (hierarchy, parallel regions, history, completion, and run-to-completion steps), and the two guarantees Motive adds: state-scoped typed data and durable atomic commits.",
  summary:
    "Interactive guide to statecharts and Motive: compound hierarchy, state-scoped data and typestate queries, shallow vs. deep history, parallel joins, macrosteps and rollback, state-scoped work and Resources, and runtime portability.",
  keywords: [
    "statecharts",
    "hierarchy",
    "typestate",
    "history",
    "parallel",
    "microsteps",
    "rollback",
    "Resources",
  ],
  symbols: [
    "Statechart.make",
    "Query.gen",
    "Query.option",
    "State.DeepHistory",
    "State.ShallowHistory",
    "State.Parallel",
    "State.Done",
    "State.Error",
    "Timer.relative",
    "Activity.make",
    "Simulator",
  ],
  diagnostics: ["StrictReadMustBeProvablyActive"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "hierarchy",
      heading: "1. Hierarchy: compound states prevent state explosion",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In a flat state machine, cross-cutting features duplicate transitions and multiply states whenever the flat state identity itself has to remember where to return. Adding a `Pause` event to a ticket with `Unassigned` and `Assigned` states requires two `Pause` edges, and two separate paused states when the flat state name alone carries which working phase to resume.",
        },
        {
          _tag: "Paragraph",
          text: "Statecharts nest states in a tree. Wrap `Unassigned` and `Assigned` inside a compound `Working` state. Now one `Pause` rule on `Working` handles every child inside it, `Resume` returns through the `H*` history bookmark to whichever child was active (covered in Section 3), and being in `Assigned` means `Ticket`, `Working`, and `Assigned` are all active at once. See [State Topology and History](/docs/understand/state-topology-and-history) for entry and exit order.",
        },
        {
          _tag: "Explorable",
          ...explorables.hierarchy,
          outcome:
            "Wrapping `Unassigned` and `Assigned` inside a compound `Working` state collapses duplicate `Pause` transitions into one shared rule on `Working`.",
        },
      ],
    },
    {
      id: "state-scoped-data",
      heading: "2. State-scoped data and typestate queries",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In Motive, each state is a typed Effect `Schema` that owns its own fields. Put `assignee` on `Assigned` and `reason` on `Paused` instead of putting nullable fields on the root. Leaving a state drops its data; re-entering constructs it fresh.",
        },
        {
          _tag: "Paragraph",
          text: "Because state membership is known statically from the tree, a `Query` anchored at `Assigned` can read `Ticket.ticketId` and `Assigned.assignee` without null checks, while a strict read of `Paused` fails at compile time. When a query is anchored on a parent like `Working` instead, `Query.option(Assigned)` returns `Option<Assigned>`, leaving the mapped assignee empty while `Unassigned` and populated once `Assigned`. The outer selection returns `Option.none()` only after `Working` exits. See [Data and Facets](/docs/data-and-queries/data-and-facets) and [Typestate Queries](/docs/data-and-queries/query-option).",
        },
        {
          _tag: "Explorable",
          ...explorables.typestate,
          outcome:
            'Assigned owns `assignee` while working and passes it into the terminal result of `Resolved`. Only `Paused` has `reason`. A strict read of `Paused` at `Assigned` fails the type check; anchored at `Working`, `Query.option(Assigned)` maps to `who: Option.none()` in `Unassigned` and `who: Option.some("Sam")` in `Assigned`, while the outer selection becomes `Option.none()` once `Working` exits.',
        },
      ],
    },
    {
      id: "history",
      heading: "3. History: shallow vs. deep bookmarks",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Exiting a compound state normally discards which child was active. Adding a history state inside a compound parent records the active configuration before exit so a later transition can return there instead of starting over.",
        },
        {
          _tag: "Paragraph",
          text: "Shallow history restores only the direct child and follows that child's initial path. Deep history restores every active descendant down to the leaves, including their data. See [Shallow History](/docs/completion-and-history/shallow-history) and [Deep History](/docs/completion-and-history/deep-history).",
        },
        {
          _tag: "Explorable",
          ...explorables.history,
          outcome:
            "Without history, `Resume` starts `Working` at `Intake`. Shallow history restores `Dispatch` and enters its initial child `Unassigned`. Deep history restores `Dispatch` → `Assigned` with Sam.",
        },
      ],
    },
    {
      id: "parallel-and-completion",
      heading: "4. Parallel regions and completion",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When two concerns progress independently, a parallel state runs all of its regions at the same time inside one machine. Two reviewers with three states each need 6 states in parallel instead of 9 flat combinations, and adding a third reviewer takes 9 states instead of 27.",
        },
        {
          _tag: "Paragraph",
          text: "A `Done` or `Error` leaf settles its enclosing compound state. A parallel state completes once every region has settled, even if one region finished with `Error`, raising a completion event whose payload maps each region to its `Exit` value. See [Parallel States](/docs/state-modeling/parallel-states) and [Completion and Terminal Lifecycle](/docs/understand/completion-and-terminal-lifecycle).",
        },
        {
          _tag: "Explorable",
          ...explorables.parallel,
          outcome:
            "Approving `Legal` leaves `Reviewing` active at 1/2 settled; rejecting `Editorial` still completes `Reviewing` with both regional `Exit`s preserved.",
        },
      ],
    },
    {
      id: "macrosteps",
      heading: "5. Run-to-completion: macrosteps, microsteps, and rollback",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive processes one external event completely before looking at the next. Inside a single macrostep, eventless `always` edges and queued internal raises drain until nothing else is enabled, then the whole result commits once as a new immutable snapshot.",
        },
        {
          _tag: "Paragraph",
          text: "Observers never see half-finished intermediate states. If a guard throws or an invalid update fails on microstep 3, the entire macrostep rolls back to the previous snapshot and nothing publishes. See [Macrosteps and Microsteps](/docs/understand/macrostep) and [Atomic Publication and Rollback](/docs/understand/macrosteps-and-atomic-publication).",
        },
        {
          _tag: "Explorable",
          ...explorables.macrostep,
          outcome:
            "`Submit`, `always`, and `Verified` run as three microsteps and commit once at Snapshot #2. If the `Verified` guard throws on microstep 3, observers stay at Snapshot #1.",
        },
      ],
    },
    {
      id: "work-and-resources",
      heading: "6. State-scoped work and Resources",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Timers (`arm`), async Activities (`invoke`), and child state machines (`spawn`) belong to the state that declares them. Entering the state starts the work; leaving the state cancels timers, interrupts activities, and stops children automatically. Below, `Assigned` invokes an `Enrich` activity and arms a 5-second `Reminder` timer. Move `Reminder` up to `Ticket` and its deadline survives `Pause` while `Enrich` is still cancelled. See [Activities and invoke](/docs/side-effects/activities-and-invoke) and [Timers and arm](/docs/time/timers-and-arm).",
        },
        {
          _tag: "Explorable",
          ...explorables["work-and-resources"],
          outcome:
            "`Pause` cancels work on `Assigned`. `Resume` starts it afresh. A reminder on `Ticket` keeps its original deadline and can fire while the ticket is paused.",
        },
        {
          _tag: "Paragraph",
          text: "When an activity needs a secret, a file handle, or a limited permit whose lifetime must match a committed decision, model it as a `Resource`. In this example, an activity reads a staged draft (`draft-42`) and prepares a published revision (`revision-1`). State stores only serializable keys and grant records while the provider supplies live handles in process memory and finishes publication or erasure even after a crash. See [Resource Boundaries](/docs/resource-boundaries/overview).",
        },
        {
          _tag: "Explorable",
          ...explorables["resource-crash"],
          outcome:
            "After a simulated crash, the live attempt reacquires `draft-42` under the same grant and can repeat prepare under the same identity. Once the key-only outcome commits, recovery publishes `revision-1` and then erases `draft-42`.",
        },
      ],
    },
    {
      id: "runtimes",
      heading: "7. One chart definition, three runtimes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "The same chart definition, typestate queries, and transition rules run unchanged across three engines. Only durability, concurrency, and delivery boundaries change. See [Choose an Engine](/docs/run-and-observe/choose-an-engine) and [Testing, Simulation, and Conformance](/docs/understand/testing-simulation-and-conformance).",
        },
        {
          _tag: "Table",
          headers: ["Engine", "Where it runs", "Persistence & recovery", "Best for"],
          rows: [
            [
              "@radiantops/motive (StatechartEngine.layerMemory)",
              "Single process memory",
              "None (lost on process exit)",
              "Unit tests, local UI state, prototyping",
            ],
            [
              "@radiantops/motive-browser (BrowserStatechartEngine)",
              "Browser SharedWorker",
              "IndexedDB per origin; shared across tabs",
              "Offline drafts, multi-tab browser apps",
            ],
            [
              "@radiantops/motive-cluster (ClusterStatechartEngine)",
              "Effect Cluster runners",
              "SQLite or PostgreSQL checkpoints, outbox, timers, and parking",
              "Durable backend workflows and services",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For the formal rules behind these concepts, continue to [Events, Selection, and Refusal](/docs/understand/events-selection-and-refusal), [Determinism, Canonical Form, and Identity](/docs/understand/determinism-canonical-ir-and-identity), [SCXML Conformance](/docs/understand/scxml-conformance), or [Comparing Motive, Effect\u00a0&\u00a0XState](/docs/understand/honest-comparison).",
        },
        {
          _tag: "Paragraph",
          text: "Want to edit the full Ticket chart yourself? [Open Ticket in the Playground](/playground?example=ticket) to modify the TypeScript source and inspect the live topology.",
        },
      ],
    },
  ],
})
