import { queue, priority, tracks } from "../../demos/raise/Explorables.js"
import { program } from "../../demos/raise/programs.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { CheckoutChart as external } from "./charts/raise01.js"
import { CheckoutChart as internal } from "./charts/raise02.js"
import { CheckoutChart as fifo } from "./charts/raise03.js"
import { sources } from "./sources.js"

const fifoProgram = program({ mode: "fifo", reverse: false, listener: "active" })
const priorityProgram = program({ mode: "priority", listener: "Submitted" })
const deck =
  "Queue follow-up internal events with `.raise()` so multi-step handoffs finish inside one atomic commit."
const { lesson } = defineLesson({
  id: "actions/raise",
  title: ".raise",
  examplePrefix: "raise",
  pageLayout: "reference",
  deck,
  summary:
    "Move RecordSubmission inside the state machine with .raise(), compare FIFO ordering, and see what happens when no active state listens.",
  keywords: ["Checkout", "Submit", "RecordSubmission", "internal", "queue", "FIFO", "macrostep"],
  symbols: [".raise", ".update", "accepts", "always", ".emit"],
  diagnostics: [
    "RaisedEventNeedsListener",
    "EventNeedsProducer",
    "ExactConstructorInputRequired",
    "EventTagMustBelongToChartAlphabet",
    "MicrostepLimitExceeded",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "checkout",
      heading: "",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Submit` moves the checkout state machine from `Editing` to `Submitted`. A single `.raise()` lets `Submitted` record the order ID on its parent, `Checkout`, before commit.",
        },
        queue,
        {
          _tag: "Paragraph",
          text: "If you model both steps as separate public commands (`accepts: [Submit, RecordSubmission]`), the caller has to send `Submit`, wait, and then send `RecordSubmission` in a second round trip. Between those two commits, the order is sitting in `Submitted` with an empty `recordedIds` list. If the browser tab closes or the network drops right there, the recording step never happens. Even worse, because `RecordSubmission` is public, any client could send it out of turn to forge a record.",
        },
        {
          _tag: "Paragraph",
          text: "`.raise()` pulls that follow-up step inside the state machine. `Editing` handles `Submit`, moves to `Submitted`, and puts `RecordSubmission` onto an internal FIFO queue. Before the macrostep commits, Motive drains that queue against the newly active states. `Submitted` catches `RecordSubmission`, appends the order ID, and the whole thing commits once. From the outside, `Submit` went in and a recorded `Submitted` snapshot came out. Nobody observing the state machine ever sees the half-finished state in between.",
        },
      ],
    },
    {
      id: "fifo-queue",
      heading: "How the internal FIFO queue drains",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive processes a command in one synchronous fold (`Fold`), with a private first-in, first-out queue shared by `.raise(...)` and non-root state completions (`State.done(...)`, `State.error(...)`). Each queued event runs against the states active at delivery, so later listeners can read earlier writes before the fold commits.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "raise-fifo.ts",
          expand: false,
          code: fifoProgram,
        },
        {
          _tag: "Paragraph",
          text: "Within a microstep, `exit()` raises enqueue first, then the winning transition’s raises in written order, then `entry()` raises as states enter from parent to child.",
        },
        {
          _tag: "Paragraph",
          text: "Because `.raise(...)` runs inside the fold, it constructs the event directly with the Schema's `.make(...)` constructor. You pass typed domain values directly without wire decoding, and any Schema defaults or refinements run right away. If a producer builds a value that fails a Schema refinement, the entire macrostep aborts and rolls back to the previous committed snapshot.",
        },
      ],
    },
    {
      id: "private-events",
      heading: "Private events work without accepts",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Only `Submit` needs to be public. Leave `RecordSubmission` out of `accepts` to keep it private.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "raise-private.ts",
          expand: false,
          code: program({ mode: "single" }),
          excerpt: "export const CheckoutChart = Statechart.make(Checkout, { accepts: Submit })",
        },
        {
          _tag: "Paragraph",
          text: "`accepts` controls the external command vocabulary, including what appears on `client.send` and what the engine allows across its outside boundary. If an external caller tries to send `RecordSubmission` directly to the engine, admission rejects it with `EventTagMustBelongToChartAlphabet` before any rule runs. Inside the state machine, `Submitted` still listens with `on(RecordSubmission)`, and `Editing`'s `.raise(RecordSubmission, ...)` delivers directly to it.",
        },
        {
          _tag: "Paragraph",
          text: "This also works when a state machine omits `accepts` altogether (for example, a worker state machine driven only by `entry()`, timers, or activities). External callers cannot send commands to it, while internal `.raise(...)` handoffs still run normally.",
        },
        {
          _tag: "Paragraph",
          text: "Motive still checks that you did not raise a ghost event. At assembly time, `Statechart.make` checks that every raised event has at least one `on(...)` listener somewhere in the state machine. If nobody listens for it, `Statechart.make` throws `RaisedEventNeedsListener` immediately so dead raises fail before an instance ever starts.",
        },
        {
          _tag: "Paragraph",
          text: "If you omit the producer argument and write bare `.raise(Ping)`, TypeScript checks that `{}` satisfies the event's constructor input. If the event has required fields without defaults, TypeScript stops you at the call site with `EventNeedsProducer`.",
        },
      ],
    },
    {
      id: "unmatched-raises",
      heading: "Unmatched raises are skipped silently",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Assembly only proves that *some* state in the state machine listens for a raised event. It does not prove that the listening state will actually be active when the queue pops that event.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose you accidentally put `on(RecordSubmission)` on `Editing` instead of `Submitted`. `Statechart.make` succeeds because `Editing` is a real listener in the state machine. Then `Submit` arrives, transitions from `Editing` to `Submitted`, and enqueues `RecordSubmission`. By the time the drain loop pops `RecordSubmission`, `Editing` has already exited and `Submitted` is active. No active state has an enabled handler for `RecordSubmission`.",
        },
        {
          _tag: "Paragraph",
          text: "When that happens, Motive skips the raised event silently and moves on to the next item in the queue.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { detail: "It is **not** buffered until `Editing` becomes active again later." },
            { detail: "It does **not** throw an error or roll back the macrostep." },
            { detail: "It does **not** turn the outer `Submit` command into `Refused`." },
            { detail: "It does **not** even record an extra microstep in the trace." },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If a `.when(...)` guard returns `false`, a later rule on the same state can still handle the event. So can a listener on an ancestor or in another active region. Motive skips the raise only if **no enabled listener accepts it**.",
        },
        {
          _tag: "Paragraph",
          text: "An `exit().raise(...)` queues its event before the new states enter, but delivery waits until after entry. The departing state can hear its own raise only if it re-enters before delivery.",
        },
      ],
    },
    {
      id: "always-before-raise",
      heading: "always settles before the queue pops",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If your state machine mixes `always(...)` transitions with `.raise(...)`, the drain loop follows one strict priority rule. **Exhaust all enabled `always` edges first, then pop one item from the internal queue, then check `always` again.**",
        },
        {
          _tag: "Paragraph",
          text: "Say `Checkout` inserts a transient `Validating` state between `Editing` and `Submitted`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "raise-priority.ts",
          expand: false,
          code: priorityProgram,
          excerpt: excerpt(priorityProgram, "export class Editing", "export class Submitted"),
        },
        {
          _tag: "Paragraph",
          text: "When `Submit` arrives, `Editing` enters `Validating` and puts `RecordSubmission` into the internal queue. Before Motive touches that queue, it sees `Validating`'s enabled `always(Submitted)` rule and takes it immediately in microstep 2. Only once the state machine settles in `Submitted` does microstep 3 pop `RecordSubmission`. Because `Submitted` is already active, it catches the raise.",
        },
        {
          _tag: "Paragraph",
          text: "Flip that around and put `on(RecordSubmission)` on `Validating` instead. Now `always(Submitted)` leaves `Validating` before `RecordSubmission` is ever popped, so the raise drops silently. If a handled raise enters another transient state with an `always` rule, that new `always` chain also drains completely before the *next* queued raise gets its turn.",
        },
        priority,
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Termination stops the drain.",
              detail:
                "If any microstep settles the root state machine (`Done`, `Error`, `Escalated`), or if the instance is interrupted, the drain loop stops right away. Any remaining queued raises (including any `.raise(...)` executed inside terminal `exit()` actions) are dropped.",
            },
            {
              lead: "Raise loops hit the 256-microstep limit.",
              detail:
                "Every handled raise counts as a microstep toward the macrostep cap of 256. If a rule unconditionally raises an event that triggers itself (or ping-pongs between two states), the 257th microstep aborts the whole macrostep with `MicrostepLimitExceeded` and rolls back to the prior committed snapshot.",
            },
          ],
        },
      ],
    },
    {
      id: "rule-surfaces",
      heading: "Where .raise() is available (and how it composes)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "You can call `.raise(Event, producer?)` on every rule surface that participates in live microstep execution.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`on(...)` rules (targetless handlers, targeted transitions, and inside `match` arms via `then.raise(...)` or `then(Target).raise(...)`)",
            },
            { detail: "`always(...)` rules (direct targets and eventless `match` arms)" },
            { detail: "`entry()` and `exit()` actions" },
          ],
        },
        {
          _tag: "Paragraph",
          text: "It is intentionally **not** available on `HistoryDefault.make(...)`, which supports `.update(...)`, `.emit(...)`, `.restart(...)`, and `.cancel(...)`.",
        },
        {
          _tag: "Paragraph",
          text: "When you chain `.update(...)` before `.raise(...)` on the same edge, the raise producer sees the updated fields right away (via `state` when updating the acting state, or via `Query.gen` reading `yield* TargetState` when updating an ancestor). Inside reusable components built with `Component.make(({ namespace }) => ...)`, raising a namespaced event like `.raise(e.Recorded, ...)` stays scoped to that placement automatically, so two sibling placements of the same component never collide on each other's internal raises.",
        },
      ],
    },
    {
      id: "internal-delivery",
      heading: "Choosing the right follow-up tool",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When you want follow-up work to happen after a rule fires, pick the narrowest tool that fits the boundary.",
        },
        {
          _tag: "Table",
          headers: [
            "Need",
            "Use",
            "Same commit?",
            "Reaches local `on(...)`?",
            "Appears in `decision.plan`?",
          ],
          rows: [
            [
              "Write fields on an already-active state that stays active",
              "`.update(State, patch)`",
              "Yes",
              "No (direct write)",
              "No",
            ],
            [
              "Hand off an internal event to another active state (or parallel region)",
              "`.raise(Event, producer?)`",
              "Yes",
              "Yes (FIFO internal queue)",
              "No",
            ],
            [
              "Advance automatically with no payload as soon as a state/guard holds",
              "`always(Target)`",
              "Yes",
              "N/A (eventless)",
              "No",
            ],
            [
              "Let an external caller make a separate decision later",
              "Public command in `accepts`",
              "No (separate send)",
              "Yes (on next macrostep)",
              "No",
            ],
            [
              "Notify an outside handler or subscribing parent after commit",
              "`.emit(Event, producer?)`",
              "Recorded at commit, delivered after",
              "**Never**",
              'Yes (`_tag: "Emit"`)',
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "The easiest mix-up is `.raise()` versus `.emit()`, especially when both take an event Schema and a producer with almost identical syntax. They travel on completely different tracks.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`.raise(E, p)` stays inside the state machine.",
              detail:
                "It pushes onto the fold's internal FIFO queue, runs local listeners before commit, and writes nothing to `decision.plan`. External `emits` bindings never see it.",
            },
            {
              lead: "`.emit(E, p)` leaves the state machine.",
              detail:
                "It appends an `Emit` intent to `decision.plan` for delivery after commit. External emit handlers receive an `idempotencyKey` for at-least-once delivery. A parent subscribed with `on(Child.emits.E)` receives the event payload through numbered `ChildEmit` deliveries. The emitting state machine’s own `on(E)` listeners never run for that emission.",
            },
          ],
        },
        tracks,
      ],
    },
    {
      id: "diagnostics",
      heading: "Diagnostics Quick Reference",
      blocks: [
        {
          _tag: "Table",
          headers: ["Diagnostic", "Stage", "Why it happens", "How to fix"],
          rows: [
            [
              "`EventNeedsProducer`",
              "Compile time",
              "Bare `.raise(Event)` called on an event Schema with required fields.",
              "Pass a producer callback or `Query` returning the event's required fields.",
            ],
            [
              "`ExactConstructorInputRequired`",
              "Compile time",
              "The `.raise(...)` producer returned wrong field types, missing fields, or extra keys.",
              "Return only declared fields matching the event Schema.",
            ],
            [
              "`RaisedEventNeedsListener`",
              "Assembly (`Statechart.make`)",
              "A `.raise(Event)` targets an event that no state anywhere in the state machine listens for.",
              "Add an `on(Event, ...)` rule on the state that should handle it, or remove the dead raise.",
            ],
            [
              "`EventTagMustBelongToChartAlphabet`",
              "Engine boundary",
              "An external caller tried to send an internal raised event that was omitted from `accepts`.",
              "Keep it private and trigger it via `.raise(...)`, or add it to `accepts` if external callers should send it.",
            ],
            [
              "`MicrostepLimitExceeded`",
              "Runtime (macrostep rollback)",
              "A cycle of raises (or `always` + raises) exceeded 256 microsteps in one macrostep.",
              "Guard the raise or transition out of the listening state so the queue drains to rest.",
            ],
          ],
        },
      ],
    },
  ],
})

export const raise: PublishedLesson = {
  lesson,
  examples: [
    {
      title: "Two separate public commands",
      chart: external,
      sourceCode: sources.raise01,
      summary: "Send Submit and then RecordSubmission to see two separate commits.",
    },
    {
      title: "Raise an internal event on transition",
      chart: internal,
      sourceCode: sources.raise02,
      summary: "Send Submit to record the order ID in a single commit.",
    },
    {
      title: "FIFO queue order and inactive listeners",
      chart: fifo,
      sourceCode: sources.raise03,
      summary: "Send Submit and compare the order ID and audit ID in Checkout.recordedIds.",
    },
  ].map(({ title, ...example }, i) => ({
    ...example,
    id: "raise-0" + (i + 1),
    title: ".raise · " + title,
    lessonId: lesson.id,
    lessonAnchor: "beat-" + (i + 1),
    filename: "raise.ts",
    mode: "browser",
  })),
}
