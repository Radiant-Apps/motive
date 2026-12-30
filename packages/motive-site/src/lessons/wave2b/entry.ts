import { ticketExplorer, timingWorkbench } from "../../demos/entry/Explorables.js"
import { defineLesson } from "../authoring.js"

export const entry = defineLesson({
  id: "actions/entry",
  title: "entry",
  pageLayout: "reference",
  examplePrefix: "entry",
  deck: "Run actions automatically whenever a state becomes active, no matter which route entered it.",
  summary: "Any time that state enters the active configuration, its entry() actions run automatically.",
  keywords: [
    "Ticket",
    "Working",
    "Assigned",
    "initial",
    "lifecycle",
    "parallel",
    "history",
    "mounts",
    "domain",
  ],
  symbols: ["entry", ".update", ".reenter", "Query.option", "Query.gen", "spawn", "invoke", "arm"],
  diagnostics: [
    "EntryExitNeedsActions",
    "GuardNotAllowed",
    "StrictReadRequiresActiveState",
    "UpdateTargetMustBeActive",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "ticket-chart",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If a state can be reached from more than one transition, or on initial birth, attaching setup logic to every incoming `on(...)` edge gets out of sync fast. You put it on the state itself with `entry()`. Any time that state enters the active configuration, its `entry()` actions run automatically.",
        },
        {
          _tag: "Paragraph",
          text: "Here is a ticket state machine that shows all the common cases in one place:",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "entry-ticket.ts",
          expand: true,
          code: `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

export const Claim = Schema.TaggedStruct("Claim", { assignee: Schema.String })
export const Escalate = Schema.TaggedStruct("Escalate", { assignee: Schema.String })
export const AddNote = Schema.TaggedStruct("AddNote", { text: Schema.String })
export const Reassign = Schema.TaggedStruct("Reassign", { assignee: Schema.String })
export const Pause = Schema.TaggedStruct("Pause", {})
export const Resume = Schema.TaggedStruct("Resume", {})
export const Reset = Schema.TaggedStruct("Reset", {})

const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const rules = Rules.of<typeof Ticket>()

export class Ticket extends State.Compound<Ticket>()("Ticket", {
  workingEntries: zero,
  assignedEntries: zero,
  notes: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static states = States.make(() => [Working, Paused])
}

export class Working extends State.Compound<Working>()("Working", {
  round: zero,
}) {
  static states = States.make(() => [Unassigned, Assigned])
  static rules = rules(this, ({ entry, on }) => [
    entry()
      .update(Working, ({ target }) => ({ round: target.round + 1 }))
      .update(Ticket, ({ target }) => ({ workingEntries: target.workingEntries + 1 })),
    on(Pause, Paused),
    on(Reset, Working),
  ])
}

export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Claim, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}

export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
  startedInRound: zero,
}) {
  static rules = rules(this, ({ entry, on }) => [
    entry()
      .update(
        Assigned,
        Query.gen(function* () {
          return { startedInRound: (yield* Working).round }
        }),
      )
      .update(Ticket, ({ target }) => ({ assignedEntries: target.assignedEntries + 1 })),
    on(AddNote).update(Ticket, ({ event, target }) => ({
      notes: [...target.notes, event.text],
    })),
    on(Reassign, Assigned, ({ event }) => ({ assignee: event.assignee })).reenter(),
  ])
}

export class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [
    on(Resume, Working),
    on(Escalate, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}

export const TicketChart = Statechart.make(Ticket, {
  accepts: [Claim, Escalate, AddNote, Reassign, Pause, Resume, Reset],
})`,
        },
        {
          _tag: "Paragraph",
          text: "Trace five moves on that state machine and the whole rule clicks into place:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Startup (birth):",
              detail:
                "Starting `TicketChart` enters `Ticket -> Working -> Unassigned` before step #1 is published. `Working`'s `entry()` already ran, so `workingEntries` starts at `1` and `Working.round` is `1`. `Assigned` has not entered yet, so `assignedEntries` is `0`.",
            },
            {
              lead: "Sibling transition (`Claim` from `Unassigned` to `Assigned`):",
              detail:
                "`Working` is the enclosing compound state, so `Working` stays active and skips its `entry()`. `Unassigned` exits, `Assigned` enters, and `Assigned`'s `entry()` bumps `assignedEntries` to `1` and reads `Working.round` (`1`).",
            },
            {
              lead: "Targetless `on` (`AddNote` while in `Assigned`):",
              detail:
                "`on(AddNote).update(...)` has no target, so nothing exits and nothing enters. The note is appended, and `Assigned`'s `entry()` is skipped (`assignedEntries` stays `1`).",
            },
            {
              lead: "Explicit `.reenter()` (`Reassign` while in `Assigned`):",
              detail:
                "Calling `.reenter()` exits `Assigned`, constructs a fresh `Assigned` instance with the new `assignee`, and runs `Assigned`'s `entry()` again (`assignedEntries` becomes `2`). `Working` still stays active, so `workingEntries` stays `1`.",
            },
            {
              lead: "Multi-level arrival (`Pause`, then `Escalate` directly to `Assigned`):",
              detail:
                "`Pause` leaves both `Assigned` and `Working`. When `Escalate` targets `Assigned`, both `Working` and `Assigned` enter together, outermost first. `Working`'s `entry()` bumps `workingEntries` to `2` and `Working.round` to `1` on the fresh `Working` instance, and then `Assigned`'s `entry()` bumps `assignedEntries` to `3`.",
            },
          ],
        },
        ticketExplorer,
      ],
    },
    {
      id: "entry-set",
      heading: "When entry() runs (and when it does not)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every transition in Motive computes a **domain** (the nearest enclosing compound state that stays active across the move). Everything below that domain exits; everything along the target path below that domain enters. `entry()` fires if and only if its state is in that entry set.",
        },
        { _tag: "Paragraph", text: "**`entry()` runs on:**" },
        {
          _tag: "List",
          items: [
            {
              lead: "Initial birth:",
              detail:
                "Every initially active state from the root down through initial children and all parallel regions runs `entry()` during startup before step #1 commits.",
            },
            {
              lead: "Any transition from outside the state:",
              detail:
                "Whether triggered by `on(...)`, `always(...)`, state completion (`State.done(...)` / `State.error(...)`), or a timer, activity, or child outcome.",
            },
            {
              lead: "History restoration and history fallback:",
              detail:
                "Returning through `ShallowHistory` or `DeepHistory` enters the restored states (or the fallback target when no history record exists yet) and runs their `entry()` actions. If a missing-record `HistoryDefault` also declares actions, those run at the history owner right after the owner's `entry()` (or before the fallback target enters if the owner stayed active).",
            },
            {
              lead: "Explicit `.reenter()`:",
              detail:
                "`on(Reassign, Assigned, ...).reenter()` lifts the domain above the source state, so the state exits, builds fresh data, runs `entry()`, and re-arms its work.",
            },
          ],
        },
        { _tag: "Paragraph", text: "**`entry()` is skipped on:**" },
        {
          _tag: "List",
          items: [
            { lead: "Targetless `on(Event)` handlers:", detail: "They exit nothing and enter nothing." },
            {
              lead: "Retained compound parents:",
              detail:
                "Moving between siblings (`Unassigned -> Assigned`) keeps `Working` active, so `Working` keeps its fields, its mounted work, and skips both `exit()` and `entry()`.",
            },
            {
              lead: "Self-targets without `.reenter()`:",
              detail:
                "On an atomic state, `on(E, Self)` retains `Self` and skips `entry()`. On a compound state, `on(Reset, Working)` keeps `Working` active (skipping `Working`'s `entry()`), exits the active child, and enters `Working`'s initial child `Unassigned` fresh. If you want `Working` itself to re-run `entry()`, add `.reenter()`.",
            },
            {
              lead: "Live migration `restore()`:",
              detail:
                "Restoring an existing instance onto a new schema version places its configuration without replaying `entry()` actions.",
            },
          ],
        },
      ],
    },
    {
      id: "entry-order",
      heading: "Nested and parallel entry order",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Entering states always run **outermost to innermost** (parent before child), and across parallel regions in **document order** (the tuple order declared in `States.make`).",
        },
        {
          _tag: "Paragraph",
          text: "Because each state is installed and finishes its `entry()` before its children enter, a child's `entry()` can strictly read its newly entered parent via `Query.gen`, including any patches the parent's own `entry()` just applied. That is why `Assigned`'s `entry()` above can read `(yield* Working).round` and see `1` even though `Working.round` started at `0` before `Working`'s `entry()` ran.",
        },
        {
          _tag: "Paragraph",
          text: "Notice how that differs from transition data producers (`on(Go, Leaf, [[Parent, makeParent], [Leaf, makeLeaf]])`). All transition producers run **before** any state enters, so `makeLeaf` cannot read the newly created `Parent`. When a child's field depends on the newly entered parent, give the child field a default and populate it in the child's `entry()`, or transition from an initial child with `always`.",
        },
        {
          _tag: "Paragraph",
          text: "**Watch out for parallel peers during `entry()`.** Suppose `Both` is a `Parallel` state with `States.make(() => [Left, Right])`. TypeScript treats parallel peers as active together in steady state, so a strict `yield* Right` inside `Left`'s `entry()` will typecheck and assemble, then fail at runtime:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "At birth:",
              detail:
                "`Both` enters, then `Left`, then `Right`. While `Left`'s `entry()` runs, `Right` is not installed yet. A strict `yield* Right` throws `StrictReadRequiresActiveState` (and `entry().update(Right, ...)` throws `UpdateTargetMustBeActive`). `Query.option(Right)` returns `Option.none()`.",
            },
            {
              lead: "On re-entry of the parallel state:",
              detail:
                "Departed state data is only cleared after the entry loop finishes. While `Left`'s `entry()` runs before `Right` has been overwritten, reading `Right` (even via `Query.option(Right)`) sees the **departing** `Right` instance, including any patch `Right`'s `exit()` wrote, not the fresh `Right` that is about to enter.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If `Left` genuinely depends on `Right` on entry, put `Right` first in `States.make(() => [Right, Left])` or move the cross-region read to a post-entry `always` rule (or the last region's `entry()`).",
        },
      ],
    },
    {
      id: "entry-actions",
      heading: "What you can read, mutate, and chain inside entry()",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Because `entry()` can fire on birth, `always`, completion, history, or any incoming event, it has **no triggering event**. Its callbacks receive `{ state, meta }` (plus `target` on `.update` and `to` on family `.send`). Reading `Query.event(...)` inside `entry()` is rejected at compile time.",
        },
        {
          _tag: "Paragraph",
          text: "You can chain any combination of Motive's seven state actions on `entry()`, in written order:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`.update(target, producer)`:",
              detail:
                "Patch `this` state or any provably active state (such as an ancestor). Later actions in the chain see earlier patches immediately.",
            },
            {
              lead: "`.raise(event, producer?)`:",
              detail:
                "Queue an internal event for the current macrostep (processed after `always` edges settle, in FIFO arrival order alongside non-root completions). Requires a listener somewhere in the state machine.",
            },
            {
              lead: "`.emit(event, producer?)`:",
              detail:
                'Record an outward notification with `origin.phase: "entry"` to publish after the macrostep commits. Local listeners do not receive emits.',
            },
            {
              lead: "`.send(childEventRef, producer?)`:",
              detail:
                "Send an event to a live child state machine mounted on this state or an ancestor, including a child spawned by this very state.",
            },
            {
              lead: "`.restart(site, selector?)`:",
              detail:
                "Restart a singular `Timer` or an open `.each` `Timer`/`Activity` family member mounted on this state or an ancestor.",
            },
            {
              lead: "`.cancel(site, selector?)`:",
              detail:
                "Cancel a singular `Timer` or an open `.each` `Timer`/`Activity` family member mounted on this state or an ancestor.",
            },
            {
              lead: "`.acknowledge(resourceSite, producer)`:",
              detail:
                "Acknowledge a `Resource.eraseOnAcknowledged` key on a provider mounted on this state or an ancestor.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "You can also put **multiple `entry()` declarations** in the same `static rules` array. Motive flattens them into a single list in written order, and later declarations see updates written by earlier ones.",
        },
        { _tag: "Paragraph", text: "Three things are intentionally disallowed on `entry()`:" },
        {
          _tag: "List",
          items: [
            {
              lead: "No guards (`.when()`):",
              detail:
                "Entry actions are unconditional. TypeScript rejects `.when()` on `entry()` (even after chaining another action), and compilation rejects it with `GuardNotAllowed`. Branch inside the producer or follow up with a guarded `always` edge instead.",
            },
            {
              lead: "No `.reenter()` and no `.escalate()`:",
              detail: "Neither makes sense without a transition target or a failure cause.",
            },
            {
              lead: "No bare `entry()`:",
              detail:
                "Because `entry()` has neither a trigger nor a target, calling `entry()` without chaining at least one action does nothing. It fails at `Statechart.make(...)` with `EntryExitNeedsActions` pointing at the state's path. Every separate `entry()` row in `static rules` must chain at least one action.",
            },
          ],
        },
      ],
    },
    {
      id: "entry-timing",
      heading: "Exact timing with child spawns, timers, and activities",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When a state enters during a microstep, the kernel runs its work in a fixed order around `entry()`:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Install state data:",
              detail:
                "Store the supplied seed/producer instance, or construct defaults via `node.build()`.",
            },
            {
              lead: "Pre-entry mounts (`beforeEntry`):",
              detail:
                "Open `provide(...)` Resource providers, initialize `.each` open families (evaluating their initial rosters), and capture inputs and arm **single and `.batch` child state machines** (`spawn(...)`).",
            },
            {
              lead: "Run `entry()` actions:",
              detail: "Execute all `entry()` declarations on this state in written order.",
            },
            {
              lead: "Run history fallback actions:",
              detail:
                "If this state is a history owner taking an unrecorded default, run its `HistoryDefault` actions.",
            },
            {
              lead: "Post-entry mounts (`afterEntry`):",
              detail:
                "Capture inputs and arm **singular timers** (`arm(T, ...)`) and **single or `.batch` Activities** (`invoke(A, ...)`).",
            },
            {
              lead: "Reserve completion position:",
              detail:
                "If this state is `Done` or `Error`, record its completion slot in the queue now, before later parallel regions can run `entry().raise(...)`.",
            },
          ],
        },
        timingWorkbench,
        {
          _tag: "Paragraph",
          text: "That split between steps 2 and 5 has three practical consequences you should know before shipping:",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "You can `.send(...)` to a newborn child in `entry()`.",
              detail:
                "Because `spawn(...)` arms in step 2, the child already exists by the time `entry()` runs in step 3:",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "entry-send.ts",
          expand: true,
          code: `static rules = rules(this, ({ spawn, entry }) => [
  spawn(WorkerChart, ({ state }) => ({ jobId: state.jobId })),
  entry().send(WorkerChart.events.Configure, ({ state }) => ({ priority: state.priority })),
])`,
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Updating `this` in `entry()` splits what children and activities see.",
              detail:
                "If a state mounts both `spawn(Worker, ({ state }) => ({ count: state.count }))` (or an `.each` family) and `invoke(Audit, ({ state }) => ({ count: state.count }))` (or a singular `arm(Timeout, ...)`), and its `entry()` increments `state.count` from `0` to `1`: `Worker` (and `.each` families) captured `0` in step 2, while `Audit` and `Timeout` capture `1` in step 5. If both need the updated value, compute it in the incoming transition producer (or `init`) rather than mutating it in `entry()`.",
            },
            {
              lead: "`entry().cancel(T)` and `entry().restart(T)` control the state's own singular timer.",
              detail:
                "Calling `.cancel(T)` inside `entry()` marks `T` as controlled so step 5 skips arming it. Calling `.restart(T)` arms it immediately in step 3 and skips the duplicate arm in step 5.",
            },
          ],
        },
      ],
    },
  ],
})
