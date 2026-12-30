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
    "When you want a state machine or a nested phase to actually finish with a typed output, reach for `State.Done`. The whole mechanism comes down to where that `State.Done` leaf sits in the tree. Put it directly under the root, and entering it ends the whole instance. Put it inside a nested compound state like `Publishing`, and only `Publishing` settles, handing its result to `State.done(this)` in the exact same commit so the parent can decide what happens next.",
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
          text: "Start with a tiny `Report` state machine that starts in `Drafting` and transitions on `Finish` to `Completed`.",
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
          text: "This is where `State.Done` visibly diverges from an ordinary `State.Atomic` leaf, and it is worth watching both runtimes side by side.",
        },
        {
          _tag: "Paragraph",
          text: "Try hitting `Finish` a second time in the lab above after `Report` reaches `Done`:",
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
          text: "Send `Finish` once and watch `seq` in the lab below. It goes from `1` to `2`, not `1` to `3`. Inside that single commit:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                'Microstep 1 (`Finish`) exits `Publishing.Drafting`, enters `Publishing.Completed` with `"Q4 summary"`, and queues `State.done(Publishing)`.',
            },
            {
              detail:
                'Microstep 2 (`Publishing.Done`) runs `on(State.done(this), Archived, ...)`, exits `Publishing.Completed` and `Publishing`, and enters `Archived` with `{ summary: "Q4 summary" }`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "External subscribers, `client.observe(...)`, and `client.changes` never see the intermediate `Publishing.Completed` configuration. From the outside, `Report` moves atomically from `Publishing.Drafting` at `seq: 1` to `Archived` at `seq: 2`.",
        },
        {
          _tag: "Subheading",
          text: "Reacting to `State.done(this)`: archive, stay in place, or end the root",
        },
        {
          _tag: "Paragraph",
          text: "Toggle the disposition switch in the lab below and watch both the synced code and commit `#2` change together:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "**Transition to a running sibling (`Archived` as `State.Atomic`)**: `Publishing` exits, `Archived` stores `event.value` in `Archived.summary`, and `Report` stays `Running`. A later `Finish` is `Refused` (no rule on `Archived`).",
            },
            {
              detail:
                '**Consume completion in place (`on(State.done(this))`)**: A targetless handler acknowledges `Publishing`\'s completion without exiting anything. `Publishing.Completed` stays active holding `"Q4 summary"`, while `Report` stays `Running` with `Report.value: None`. Only an immediate terminal child of the root ends the root; a settled grandchild consumed in place leaves the outer state machine alive.',
            },
            {
              detail:
                '**Cascade into a root `State.Done` (`Archived` as `State.Done`)**: If `Archived` itself extends `State.Done<Archived>()("Archived", Schema.String)` and the `State.done(this)` rule returns `event.value`, then one `Finish` command settles `Publishing`, enters `Archived`, runs terminal exits, and ends `Report` with `Status: Done` and `Report.value: "Q4 summary"` in that same `seq: 1 -> 2` commit. Try sending `Finish` again in this mode and you are right back to `AlreadyTerminal` / `InstanceEnded`.',
            },
          ],
        },
        nestedLab,
      ],
    },
    {
      id: "completion-checks",
      heading: "Guardrails, multiple outcomes, and parallel joins",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Compile-time and assembly checks catch completion wiring mistakes early:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Every completable nested state needs an unconditional handler (`StateCompletionNeedsHandler`)**: If you delete `on(State.done(this))` from `Publishing` (or leave only a guarded `.when(...)` edge with no fallback), both TypeScript and `Statechart.make` reject the state machine with `StateCompletionNeedsHandler`. Toggle **Omit handler** in the lab above to see the live assembly violation.",
            },
            {
              detail:
                "**No listening to the root (`CompletionNeedsMountedNonRootState`)**: The root consumes its own terminal child directly, so `on(State.done(Report))` is rejected by TypeScript with `CompletionNeedsMountedNonRootState` (and `ListenerNeedsProducer` at assembly).",
            },
            {
              detail:
                "**No listening to a state that cannot finish (`StateCannotComplete`)**: Passing a state with no `State.Done` child (or a `Parallel` with an open, incompletable region) to `State.done(X)` fails immediately with `StateCannotComplete`.",
            },
            {
              detail:
                "**Multiple `State.Done` children**: A nested `Compound` can have more than one `State.Done` leaf (for example `Published` with a URL and `Skipped` with a reason). Use `on(State.done(this), ({ match }) => match.when(Published, ...).orElse(...))` to branch by which leaf settled and narrow `event.value` in each arm. You can also test whether a nested state is currently settled inside a guard with `Guard.done(Publishing)`.",
            },
            {
              detail:
                "**Inside a completable `Parallel` state**: When every region of a `Parallel` can settle, you do **not** have to write individual `State.done(Region)` handlers on each region. The `Parallel` collects its regions' outcomes structurally and fires a single `State.done(Parallel)` once all regions have settled (even if one region ended in `State.Error`), delivering a record of `{ [regionTag]: Exit.Exit<Success, Failure> }` on `event.value`.",
            },
          ],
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
