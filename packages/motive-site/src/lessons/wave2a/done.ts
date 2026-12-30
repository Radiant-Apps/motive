import { boundaryLab, nestedLab } from "../../demos/done/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import * as atomic from "./charts/reportAtomic.js"
import * as terminal from "./charts/reportTerminal.js"
import * as archive from "./charts/reportNested.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "completion-and-history/done",
  title: "Done",
  pageLayout: "reference",
  examplePrefix: "done",
  deck: "If you name an atomic state `Completed`, nothing actually stops. Motive just sees a regular leaf with no outgoing transitions. Your `Report` stays `Running`, `client.awaitTerminal` waits forever, and another `Finish` event comes back `Refused`.",
  opening: [
    "Use `State.Done` to finish with a typed result. As a direct child of a `Compound` root, it ends the instance. Inside a nested compound state like `Publishing`, it finishes that phase instead. A rule on `State.done(this)` can use the result in the same commit.",
  ],
  summary: "Naming a state `Completed` vs ending with `State.Done`",
  keywords: ["Report", "Publishing", "Completed", "Archived", "Finish", "terminal value"],
  symbols: [
    "State.Done",
    "State.done",
    "Guard.done",
    "event.value",
    "snapshot.value",
    "client.awaitTerminal",
  ],
  diagnostics: [
    "StateCompletionNeedsHandler",
    "InstanceEnded",
    "AlreadyTerminal",
    "SendTargetMustBeRunning",
    "CompletionNeedsMountedNonRootState",
    "RootCompletionBelongsToChart",
    "ListenerNeedsProducer",
    "StateCannotComplete",
    "InertStateCannotDeclareRules",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "who-finished",
      heading: "Naming a state Completed vs ending with State.Done",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Start with a `Report` state machine with a `Compound` root. It starts in `Drafting` and transitions on `Finish` to `Completed`.",
        },
        {
          _tag: "Paragraph",
          text: 'If `Completed` extends `State.Atomic`, sending `Finish` moves the active leaf to `Completed`, and that is it. The snapshot\'s `_tag` is still `"Running"`, `snapshot.value` is `undefined`, and if you send `Finish` a second time the engine runs rule selection on `Completed`, finds no matching rule, and answers `Refused`.',
        },
        {
          _tag: "Paragraph",
          text: 'Now change `Completed` to `State.Done<Completed>()("Completed", Schema.String)` and return `"Q4 summary"` from the `Finish` rule:',
        },
        {
          _tag: "Code",
          language: "ts",
          code: `export class Drafting extends State.Atomic<Drafting>()("Drafting") {
  static rules = rules(this, ({ on }) => [on(Finish, Completed, () => "Q4 summary")])
}
export class Completed extends State.Done<Completed>()("Completed", Schema.String) {}`,
        },
        {
          _tag: "Paragraph",
          text: 'Notice the producer returns `"Q4 summary"` directly, not `{ value: "Q4 summary" }`. Every `State.Done` leaf owns a single field named `value` backed by the schema you pass. If you omit the schema (`State.Done<Completed>()("Completed")`), `value` defaults to `Schema.Void` with `undefined`, so you can write `on(Finish, Completed)` without a producer at all.',
        },
        {
          _tag: "Paragraph",
          text: "Because `Completed` is a direct child of the root `Report`, entering it terminates the instance right away. In that step:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { detail: '`snapshot._tag` flips from `"Running"` to `"Done"`.' },
            { detail: '`snapshot.value` holds `"Q4 summary"`, typed from `Completed`\'s schema.' },
            {
              detail:
                'The final configuration stays intact on the snapshot, so `snapshot.at(Completed)` still gives you `Option.some(Completed { value: "Q4 summary" })`.',
            },
            {
              detail:
                "`State.Done` is inert: TypeScript rejects `static rules` on it with `InertStateCannotDeclareRules`. Once you land there, the state never listens for events or mounts work.",
            },
            {
              detail:
                "Any `exit()` actions on the active states still run during terminal teardown, after `snapshot.value` has already been captured. So an `exit()` patch on the root can update retained root fields without changing the terminal result.",
            },
            {
              detail:
                'Callers waiting on `yield* report.awaitTerminal` wake up with the terminal snapshot, where narrowing `if (end._tag === "Done")` gives them `end.value` as `string`.',
            },
          ],
        },
        boundaryLab,
        { _tag: "Subheading", text: "What happens if someone sends `Finish` again?" },
        {
          _tag: "Paragraph",
          text: "Send `Finish` twice with **Root State.Done** selected. The second send leaves the snapshot unchanged, but each runtime reports the result differently.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                'In **`Simulator`**, `sim.send(Finish.make({}))` succeeds cleanly without throwing, keeps the exact same `snapshot` and `seq`, skips rule selection entirely (`microsteps: 0`), and appends a trace row with `outcome: "AlreadyTerminal"`. Calling `sim.interrupt()` on a finished simulator does the same thing. That makes it easy to assert post-end idempotency in tests without wrapping every call in error handling.',
            },
            {
              detail:
                'Through **`StatechartClient` or `StatechartEngine`** (both in-memory and Cluster), `client.send.Finish()` fails in the Effect error channel with **`InstanceEnded`**, carrying `{ chartName: "Report", instanceId, status: "done" }`. Over HTTP, that maps to a `409 Conflict`. Once an instance ends, it never accepts fresh commands; start a new instance ID if you want another run.',
            },
            {
              detail:
                "One related error name trips people up when working with child state machines: **`SendTargetMustBeRunning`**. You will not get that from `client.send.Finish()`. You hit `SendTargetMustBeRunning` inside a parent state machine when a transition action `.send(childSite.events.Finish)` tries to mail a spawned child whose slot is no longer `Running` (for instance, a child that already settled into `State.Done` while the parent kept the slot open).",
            },
          ],
        },
      ],
    },
    {
      id: "consume-completion",
      heading: "Nested State.Done and State.done(this)",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Now push `Drafting` and `Completed` one level down inside a compound state called `Publishing`, with `Report` owning `[Publishing, Archived]`.",
        },
        {
          _tag: "Paragraph",
          text: 'When `Drafting` handles `Finish` and enters `Publishing.Completed`, `Report` does **not** end. Only `Publishing` has a direct `State.Done` child, so only `Publishing` settles. Motive queues an internal completion signal for `Publishing` carrying `"Q4 summary"` on `event.value`, and drains it inside the exact same macrostep.',
        },
        {
          _tag: "Paragraph",
          text: "That means `Publishing` (or a guaranteed active ancestor like `Report`) must tell Motive what to do when `Publishing` finishes:",
        },
        {
          _tag: "Code",
          language: "ts",
          code: `export class Publishing extends State.Compound<Publishing>()("Publishing") {
  static states = States.make(() => [Drafting, Completed])
  static rules = rules(this, ({ on }) => [
    on(State.done(this), Archived, ({ event }) => ({ summary: event.value })),
  ])
}`,
        },
        { _tag: "Subheading", text: "Inside the single commit" },
        {
          _tag: "Paragraph",
          text: "Send `Finish` once with **Archive sibling** selected and follow the two microsteps from `seq: 1` → `2`. The trace labels the internal `State.done(Publishing)` signal `Publishing.Done`.",
        },
        nestedLab,
        { _tag: "Subheading", text: "Reacting to `State.done(this)`" },
        {
          _tag: "Paragraph",
          text: "Switch handlers to see which configuration reaches `client.observe(...)` and `client.changes`. Subscribers see only the committed snapshot, even when the trace shows two microsteps.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Archive sibling.** The handler copies `event.value` to `Archived.summary`. Subscribers see `Publishing.Drafting` → `Archived` and never see the intermediate `Publishing.Completed`. The atomic sibling keeps `Report` running.",
            },
            {
              detail:
                "**Consume in place.** With no target, `on(State.done(this))` leaves `Publishing.Completed` active. A `Compound` root settles only when its immediate child is terminal, so this grandchild can retain the result while `Report` keeps running.",
            },
            {
              detail:
                "**Cascade to root Done.** Make `Archived` a `State.Done` and return `event.value` from the handler. The same commit now ends `Report` with that result. Send `Finish` again to compare `AlreadyTerminal` with `InstanceEnded`.",
            },
          ],
        },
      ],
    },
    {
      id: "completion-checks",
      heading: "Completion rules",
      blocks: [
        { _tag: "Subheading", text: "Guardrails" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Missing handler** (`StateCompletionNeedsHandler`). Select **Omit handler** to see why TypeScript and `Statechart.make` reject `Publishing`. A nested state that can finish needs an unconditional handler on itself or a guaranteed active ancestor. A guarded rule alone leaves a gap. Regions whose parent `Parallel` can collect all outcomes are exempt.",
            },
            {
              detail:
                "**Root listener.** The root settles the instance directly. TypeScript rejects `on(State.done(Report))` with `CompletionNeedsMountedNonRootState`. At assembly, `Statechart.make` throws `RootCompletionBelongsToChart`.",
            },
            {
              detail:
                "**Impossible completion.** TypeScript reports `StateCannotComplete` for `State.done(X)` when `X` cannot succeed, as with an atomic state or a `Parallel` with a region that cannot settle. At runtime, `State.done(X)` still creates a descriptor for a genuine state class. A listener for that impossible completion on a mounted non-root state fails at assembly with `ListenerNeedsProducer`.",
            },
          ],
        },
        { _tag: "Subheading", text: "Multiple outcomes and parallel joins" },
        {
          _tag: "Paragraph",
          text: "Suppose `Publishing` has two `State.Done` children, `Published` with a URL and `Skipped` with a reason. In a `State.done(this)` handler, `match.when(Published, ...)` narrows `event.value` to the URL in that arm. The `.orElse(...)` arm keeps the original union. Add `.when(Skipped, ...)` to narrow the reason too. Use `Guard.done(Publishing)` to test whether the phase is currently complete.",
        },
        {
          _tag: "Paragraph",
          text: "A `Parallel` waits for every region to settle. It collects one `Exit.Exit<Success, Failure>` per region tag, so a region ending in `State.Error` contributes a failed exit to the record. A nested `Parallel` delivers the record on `event.value` through its `State.done(...)` signal. A root `Parallel` ends the instance as `Done` with the record in `snapshot.value`.",
        },
        {
          _tag: "Paragraph",
          text: "For modeling expected failures with `State.Error` and `State.error(Parent)` (and escalating a `Cause` out of a nested phase), continue to [Error](/docs/completion-and-history/error).",
        },
      ],
    },
  ],
})

export const doneLesson: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "done-01",
      lessonAnchor: "beat-1",
      lessonId: lesson.id,
      title: "Done · An atomic state named Completed keeps running",
      filename: "done.ts",
      mode: "browser",
      chart: atomic.ReportChart,
      sourceCode: sources.reportAtomic,
      summary: "Send Finish and use Diff to see what changed in Report.",
    },
    {
      id: "done-02",
      lessonAnchor: "beat-2",
      lessonId: lesson.id,
      title: "Done · End the chart with State.Done",
      filename: "done.ts",
      mode: "browser",
      chart: terminal.ReportChart,
      sourceCode: sources.reportTerminal,
      summary: "Send Finish and use Diff to see what changed in Report.",
    },
    {
      id: "done-03",
      lessonAnchor: "beat-3",
      lessonId: lesson.id,
      title: "Done · Handle completion of a nested state",
      filename: "done.ts",
      mode: "browser",
      chart: archive.ReportChart,
      sourceCode: sources.reportNested,
      summary: "Send Finish and use Diff to see what changed in Report.",
    },
  ],
}
