import { epochLab } from "../../demos/epochs/panel.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import * as single from "./charts/epochs01.js"
import * as guarded from "./charts/epochs02.js"
import { sources } from "./sources.js"

const wake = `export class Drained extends State.Atomic<Drained>()("Drained") {
  static rules = rules(this, ({ on }) => [
    on(Enqueue, Working).update(JobQueue, ({ target, event }) => ({
      queue: [...target.queue, event.job],
    })),
  ])
}`

const { lesson } = defineLesson({
  id: "multiplicity/membership-epochs",
  title: "Membership Epochs",
  examplePrefix: "membership-epochs",
  pageLayout: "reference",
  deck: "Say you have five indexing jobs and room to run two at a time. How do you make sure the other three get a turn?",
  summary:
    "Drain a queue in bounded waves with guarded reentry. Compare a live window, resize it mid-flight and recover unfinished jobs after a crash.",
  keywords: [
    "JobQueue",
    "indexing",
    "width",
    "guard",
    "reentry",
    "cohort",
    "sliding window",
    "ownerEpoch",
    "recovery",
    "Stale",
    "Refused",
  ],
  symbols: [
    "IndexJob.batch",
    "IndexJob.each",
    "Query.gen",
    "Query.option",
    "Jobs.MemberDone",
    "Jobs.Done",
    "Jobs.Settled",
    "Jobs.Empty",
    ".reenter",
    ".when",
    "sim.crash",
    "maximumDynamicOccurrencesPerInstance",
  ],
  diagnostics: ["MicrostepLimitExceeded", "WorkOutcomeNeedsHandler", "DynamicOccurrenceLimitExceeded"],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "premature-drained",
      headingAlias: "beat-1",
      heading: "Why Drained can still have jobs left",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Click `Index A`, then `Index B`. Switch to `Single .batch` and try again. What happens to `C`?",
        },
        epochLab,
        {
          _tag: "Paragraph",
          text: 'The queue lives on the parent, `JobQueue`. When `Working` enters, `IndexJob.batch("Jobs")` captures `queue.slice(0, width)` once. That gives you a **membership epoch**, one pass over a fixed set of keys. Here it’s `A` and `B`. While they run, `Enqueue` can append another job and `Resize` can change the width on `JobQueue`. Neither changes the captured pair.',
        },
        {
          _tag: "Paragraph",
          text: "Each `Jobs.MemberDone` removes its key from the parent queue. By the time `Jobs.Done` runs, the queue holds `C`, `D` and `E`. All `Done` tells you is that everyone you captured on entry has settled. Go straight to `Drained` here and those three jobs never start.",
        },
        {
          _tag: "Code",
          filename: "single-batch.ts",
          language: "ts",
          foldLabel: "Full source",
          code: sources.epochs01,
          excerpt: sources.epochs01
            .slice(sources.epochs01.indexOf("    on(Jobs.MemberDone"), sources.epochs01.indexOf("  ])\n}"))
            .replace(/^    /gmu, ""),
          caption: "[Open in Playground](/playground?example=membership-epochs-01)",
        },
      ],
    },
    {
      id: "sealed-epochs",
      headingAlias: "beat-2",
      heading: "Capture the next slice with guarded reentry",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Keep the rule that goes to `Drained`. Put a guarded self-transition just above it so `Working` gets another turn if there’s work left.",
        },
        {
          _tag: "Code",
          filename: "guarded-epochs.ts",
          language: "ts",
          foldLabel: "Full source",
          code: sources.epochs02,
          excerpt: sources.epochs02
            .slice(
              sources.epochs02.indexOf("    on(Jobs.Done, Working)"),
              sources.epochs02.indexOf("  ])\n}"),
            )
            .replace(/^    /gmu, ""),
          caption: "[Open in Playground](/playground?example=membership-epochs-02)",
        },
        {
          _tag: "Paragraph",
          text: "Why is it safe to read the queue there? Follow `B` through its last macrostep.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "Motive records the `Exit` for `B` and queues `Jobs.MemberDone`. With nobody still running, it queues `Jobs.Done` behind it, tagged with the cohort’s token.",
            },
            {
              detail:
                "The targetless `MemberDone` rule removes `B` from the queue. The `Done` guard reads that updated queue in the same macrostep.",
            },
            {
              detail:
                "If jobs remain, `.reenter()` exits `Working` and enters it again. The old token and member refs retire. The membership query reads the current width and captures a fresh cohort with a new token. If the queue is empty, the guard declines and the fallback takes you to `Drained`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Try [guarded epochs](#premature-drained) again. Finish `A`, enqueue `F` and resize to one while `B` is running. The new width leaves `B` alone. Once it finishes, you get `C`, then `D`, `E` and `F`, one at a time. Your epoch sizes read `2 → 1 → 1 → 1 → 1`. Leave the original queue and width alone and you get `2 → 2 → 1`.",
        },
        { _tag: "Subheading", text: "What if a job arrives after the drain?" },
        {
          _tag: "Paragraph",
          text: "Try enqueueing one more job. You get `Refused` because only `Working` handles `Enqueue`. That’s fine for a one-shot drain. For a long-lived worker, let `Drained` append the job and wake `Working` back up.",
        },
        {
          _tag: "Code",
          filename: "reopen-queue.ts",
          language: "ts",
          foldLabel: "Full source",
          excerpt: wake,
          code: sources.epochs02.replace(
            'export class Drained extends State.Atomic<Drained>()("Drained") {}',
            wake,
          ),
        },
      ],
    },
    {
      id: "batch-vs-each-and-recovery",
      heading: "A sealed batch or a live window?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If `B` takes ten minutes, do you really want `C` waiting for it? Switch to [Live .each window](#premature-drained) and finish `A`. The same slice now contains `B` and `C`, so `C` starts right away. That’s a good fit for independent jobs. You give up the `Record<string, Exit>` that `Jobs.Done` gives you for a whole wave.",
        },
        { _tag: "Subheading", text: "How Settled can cancel the next job" },
        {
          _tag: "Paragraph",
          text: "Reset the live window and resize to one. That immediately drops `B` from the slice and cancels it. Its key stays in the queue. Now finish `A` with the guard off.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "The running count drops to zero. Motive queues `Jobs.MemberDone` followed by `Jobs.Settled`.",
            },
            {
              detail:
                "Removing `A` exposes `B`. Before taking the next signal, the kernel reconciles the live window and arms a new `B`.",
            },
            {
              detail:
                "The queued `Settled` still fires. Going straight to `Drained` cancels that new `B` before it ever starts. Open Signal history to see when the queued member notifications arrive.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Reset, turn on `Guard Settled` and repeat. Checking `queue.length === 0` keeps `B` running. You still get a sliding window, so shrinking it can still cancel a running job.",
        },
        { _tag: "Subheading", text: "What survives a crash?" },
        {
          _tag: "Paragraph",
          text: "In [guarded epochs](#premature-drained), finish `A`, enqueue `F`, resize to one and click `Crash & Recover`. Watch the two different epochs. The runner’s `ownerEpoch` advances. The membership token stays put.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "Sealed batch.",
              detail:
                "The committed snapshot still holds the successful `Exit` for `A`. Only `B` needs a new delivery. It keeps its input and ref, so a handler using the default `idempotencyKey` sees the same key. The new width and `F` wait for the next capture.",
            },
            {
              lead: "Live window.",
              detail:
                "Finishing `A` already brought in `C`, and resizing already cancelled it. Recovery picks up the running keys in the committed window. Here that leaves just `B`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The lab calls `sim.crash()` and commits a fresh `Begin` for each running member. Deliver the pre-crash result for `B`. Its delivery epoch belongs to the previous owner, so you get `Stale` and the snapshot number stays put. In the guarded batch, finish the current `B` to let `C` start.",
        },
      ],
    },
    {
      id: "convergence",
      heading: "Preventing infinite empty-batch loops",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Switch to [Unguarded .reenter()](#premature-drained) and click `Index A`. It’s the only job. Removing it leaves an empty queue, but the rule sends you right back into `Working`.",
        },
        {
          _tag: "Paragraph",
          text: "An empty `.batch` has nobody to wait for. It queues `Jobs.Done` with an empty result record in the same macrostep. That reenters `Working`, captures another empty batch and queues another `Done`. Exceeding the 256-microstep limit raises `MicrostepLimitExceeded`. The whole step rolls back. Even `A` is still running in the last committed snapshot.",
        },
        {
          _tag: "Paragraph",
          text: "Make sure each pass advances the queue before testing `queue.length > 0`. Keep the unguarded fallback so `Jobs.Done` is covered even when the guard declines. Without unconditional coverage, you’ll get `WorkOutcomeNeedsHandler`.",
        },
        {
          _tag: "Paragraph",
          text: "Size the wave for the work you can run. The default `maximumDynamicOccurrencesPerInstance` is 4,096 keyed members across the instance’s families. A backlog of 50,000 jobs can stay on the parent while you mount just two at a time.",
        },
        {
          _tag: "Paragraph",
          text: "See [Fixed Families with .batch](/docs/multiplicity/fixed-families) for duplicate keys and mixed results, or [Dynamic Families with .each](/docs/multiplicity/dynamic-families) for reconciliation, restart and cancellation.",
        },
      ],
    },
  ],
})

export const membershipEpochs: PublishedLesson = {
  lesson,
  examples: [
    {
      id: "membership-epochs-01",
      lessonAnchor: "premature-drained",
      title: "Single batch",
      summary: "Finish A and B and inspect the jobs left behind in Drained.",
      chart: single.QueueChart,
      sourceCode: sources.epochs01,
    },
    {
      id: "membership-epochs-02",
      lessonAnchor: "sealed-epochs",
      title: "Guarded reentry",
      summary: "Change the width mid-batch and drain the remaining queue in waves.",
      chart: guarded.QueueChart,
      sourceCode: sources.epochs02,
    },
  ].map((example) => ({
    ...example,
    lessonId: lesson.id,
    title: lesson.title + " · " + example.title,
    filename: "membership-epochs.ts",
    mode: "browser",
  })),
}
