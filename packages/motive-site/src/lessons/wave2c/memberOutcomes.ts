import { rolloutLab } from "../../demos/memberOutcomes/lab.js"
import { playgroundSummary } from "../../playground/PlaygroundExamples.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import mail from "./charts/regions01.js"
import progress from "./charts/regions02.js"
import barrier from "./charts/regions03.js"
import { rolloutSource } from "./rolloutSource.js"
import { sources } from "./sources.js"

const prefix = "member-outcomes-and-aggregate-barriers"
const { lesson } = defineLesson({
  id: "multiplicity/member-outcomes-and-aggregate-barriers",
  title: "Member Outcomes and Aggregate Barriers",
  pageLayout: "reference",
  examplePrefix: prefix,
  deck: "Picture a regional rollout. With `.batch`, you can hear about a quota error right away and still wait for every region before you review the results.",
  summary:
    "Send keyed mail to child state machines, follow each region’s progress and inspect the complete record of Exits at Regions.Done.",
  keywords: ["Rollout", "region", "child", "progress", "cohort", "barrier", "empty batch", "keyed mail"],
  symbols: [
    "RegionChart.batch",
    "Regions.events.Finish",
    "Send.to",
    "MemberDone",
    "MemberError",
    "MemberDefect",
    "Regions.Done",
    "Schema.Exit",
    "Query.each",
  ],
  diagnostics: [
    "WorkOutcomeNeedsHandler",
    "ListenerCannotBeActive",
    "ListenerAlwaysPreempted",
    "DuplicateDefectListener",
    "ChildSendNeedsDestination",
    "ChildSendTargetMustExist",
    "SendTargetMustBeRunning",
    "MicrostepLimitExceeded",
    "RecursiveDepthExceeded",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "keyed-mail-and-member-outcomes",
      headingAlias: "beat-1",
      heading: "Send mail to one region",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Finish `eu-west`, reject `us-east`, then try Defect on `ap-south`. Watch for `Regions.Done`.",
        },
        rolloutLab,
        {
          _tag: "Paragraph",
          text: 'When you enter `RollingOut`, `spawn` starts one child state machine per key. With `const Regions = RegionChart.batch("Regions")`, the parent can talk to one region without touching its siblings.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "regional-rollout.ts",
          foldLabel: "Child and parent rules",
          code: rolloutSource,
          excerpt:
            "on(FinishRegion).send(Regions.events.Finish, ({ event, to }) => to(event.key)),\non(RejectRegion).send(Regions.events.Reject, ({ event, to }) => to(event.key)),",
        },
        {
          _tag: "Paragraph",
          text: "The callback’s `to(event.key)` picks the slot. For an event with required fields, use `to(event.key, payload)`. If you need a `Query` to find the destination, capture that same `to` in the callback and use it inside the query. For a payloadless event you can also use `Send.to(key)`.",
        },
        {
          _tag: "Paragraph",
          text: "Notice how many decisions it takes to finish `eu-west`. The parent commits its `Send` intent. The child processes `Finish` and enters `Ready` in its own commit. Then the parent receives `ChildOutcome` and records the result. The child’s sequence number belongs to the child.",
        },
        {
          _tag: "Paragraph",
          text: "Reset, finish just `eu-west` and try Send again. You can still see its `Exit` while the other two regions deploy. That slot has settled, so `SendTargetMustBeRunning` rejects the step. The parent sequence number stays put. A missing key gives you `ChildSendTargetMustExist` instead.",
        },
      ],
    },
    {
      id: "member-channels-and-order",
      headingAlias: "beat-2",
      heading: "Member listeners run before the barrier",
      blocks: [
        {
          _tag: "Paragraph",
          text: "As each child or Activity settles, Motive looks at its `Exit` and queues a signal for the parent.",
        },
        {
          _tag: "Table",
          headers: ["Channel", "When it fires", "Event fields"],
          rows: [
            ["`Regions.MemberDone`", "The member succeeded.", "`key`, `value`"],
            [
              "`Regions.MemberError`",
              "The cause has a modeled failure and no `Die`.",
              "`key`, `error`, `cause`",
            ],
            [
              "`Regions.MemberDefect`",
              "The cause contains a `Die`, or the member was unexpectedly interrupted without a modeled failure.",
              "`key`, `incident`, `defect`",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Batch member listeners are optional. A quota failure still reaches the aggregate even without a listener. Add one to record progress or react immediately.",
        },
        {
          _tag: "Paragraph",
          text: "The child’s contract determines which channels exist. A child with `output: Schema.Never` has no success channel. A child that can’t return a modeled failure has no error channel.",
        },
        {
          _tag: "Paragraph",
          text: "For a modeled failure, `event.error` gives you the first error and `event.cause` keeps them all.",
        },
        {
          _tag: "Paragraph",
          text: "Try Fail + Die. The quota failure comes first, but the adapter defect routes the whole cause to `MemberDefect`. The squashed value in `event.defect` can still be the quota error. Read `event.incident` for both reasons. A nearer member listener takes priority over an enclosing defect listener.",
        },
        {
          _tag: "Paragraph",
          text: "Settle the last region with Record in Done selected. The member handler updates `Rollout.progress` in the first microstep. `Regions.Done` runs in the second. Both belong to one parent commit, so observers see the final progress and the review together.",
        },
      ],
    },
    {
      id: "aggregate-exit-record",
      headingAlias: "beat-3",
      heading: "What arrives at Regions.Done?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If you’re looking for `Regions.Error`, there isn’t one. Reaching `Regions.Done` means every member settled. A quota refusal and a handled defect can sit right beside a successful deployment.",
        },
        {
          _tag: "Paragraph",
          text: "The parent receives `event.value` as a `Readonly<Record<string, Exit.Exit<A, E>>>`. In the rollout, `A` and `E` are both strings. The transition to `Reviewed` stores the whole record in `results`.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "reviewed.ts",
          code: `import { State } from "@radiantops/motive"
import { Schema } from "effect"

export class Reviewed extends State.Atomic<Reviewed>()("Reviewed", {
  results: Schema.Record(
    Schema.String,
    Schema.Exit(Schema.String, Schema.String, Schema.Defect()),
  ),
}) {}`,
        },
        {
          _tag: "Paragraph",
          text: 'Expand `Reviewed.results` as JSON after finishing one region, rejecting another and trying Fail + Die on the last. You’ll see `"deployed"` on the success, `"quota"` on the modeled failure and both reasons on the mixed failure. `Schema.Defect()` gives the defect a JSON representation for checkpoints.',
        },
        {
          _tag: "Paragraph",
          text: "Compare the keys with `Rollout.progress`. Listeners run in arrival order. Motive captures the roster in ascending UTF-16 code unit order, so `ap-south` comes first in this record even if you finished it last.",
        },
        {
          _tag: "Paragraph",
          text: "With required literal `_tag` fields on member successes or failures, you can branch on those tags with `match.tag` in `MemberDone` or `MemberError`. At `Regions.Done` you have a keyed record. Inspect individual Exits in a guard or in the producer for your target state.",
        },
        {
          _tag: "Paragraph",
          text: "Give `Regions.Done` unconditional coverage. In this state machine you can put it on `RollingOut` or its parent, `Rollout`. A guarded rule alone leaves a gap. Even a batch of Activities with `success: Schema.Never` can complete if you start it empty.",
        },
        { _tag: "Subheading", id: "live-family-barriers", text: "What changes with `.each`?" },
        {
          _tag: "Paragraph",
          text: "A `.batch` fixes its roster on entry. With `.each`, [membership stays open](/docs/multiplicity/dynamic-families#channels-settled-empty), so there’s no aggregate `Done`. Handle modeled failures explicitly with `MemberError`.",
        },
        {
          _tag: "Paragraph",
          text: "Suppose `eu-west` is the only key in an Activity family. Cancel its work and `Settled` fires as the running count drops to zero. The key is still there. Remove `eu-west` and `Empty` fires as the mapped count drops to zero. Neither fires just because the family starts empty.",
        },
      ],
    },
    {
      id: "barrier",
      heading: "What if RollingOut exits first?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Motive gives each cohort a token. When it queues `Regions.Done`, it attaches the mount and token. Just before dispatch, the kernel checks whether the same cohort is still there. Leaving `RollingOut` retires the token. Reentering gives the new batch its own token.",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Abort rollout.",
              detail:
                "Finish `eu-west`, then abort. The parent enters `Aborted` and cancels the two children still running. The finished child keeps its final state. All three slots retire, and any late results are stale.",
            },
            {
              lead: "Halt early.",
              detail:
                "Finish one region, reject another, then switch to Halt early and inject a defect on the last one. `Regions.Done` is already queued behind `Regions.MemberDefect`. The member handler enters `Halted` and retires the token, so the kernel skips `Regions.Done`. There’s no second transition in the trace.",
            },
            {
              lead: "Unhandled.",
              detail:
                "Switching into or out of Unhandled starts a fresh simulation. Without a member or enclosing defect listener, the simulator escalates the rollout and cancels running peers. A live engine can park an unsupervised root before it commits that cleanup.",
            },
            {
              lead: "Empty [].",
              detail:
                "Start with zero regions. `Regions.Done` delivers `{}` in the very commit that enters `RollingOut`. An `always` rule that exits first can suppress even this completion.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "A child batch captures membership before `entry()` actions run, so you can send mail to a newborn child on entry. An Activity batch captures membership afterward, so an entry action can seed the fields its producer reads.",
        },
        {
          _tag: "Paragraph",
          text: "Watch out for `on(Regions.Done, RollingOut).reenter()` with an empty roster. Every entry queues another completion in the same macrostep. Without a guard, the next decision past the 256-microstep limit fails with `MicrostepLimitExceeded`. Check for remaining work first, as in [Membership Epochs](/docs/multiplicity/membership-epochs).",
        },
        { _tag: "Subheading", id: "diagnostics", text: "Which rule should I check?" },
        {
          _tag: "Table",
          headers: ["Diagnostic", "When", "What to check"],
          rows: [
            ["`WorkOutcomeNeedsHandler`", "Assembly", "Cover `Regions.Done` with an unconditional rule."],
            [
              "`ListenerCannotBeActive`",
              "Assembly",
              "Can the listener be active while the batch is mounted?",
            ],
            [
              "`ListenerAlwaysPreempted`",
              "Assembly",
              "Look for a nearer listener that always handles the signal first.",
            ],
            [
              "`DuplicateDefectListener`",
              "Assembly",
              "Combine duplicate defect listeners on one state with `match`.",
            ],
            ["`ChildSendNeedsDestination`", "Step", "Supply the destination with `to(key)`."],
            ["`ChildSendTargetMustExist`", "Step", "Check that the key belongs to the mounted cohort."],
            [
              "`SendTargetMustBeRunning`",
              "Step",
              "Check whether the addressed child has settled or been replaced.",
            ],
            ["`MicrostepLimitExceeded`", "Step", "Guard reentry when a batch can be empty."],
            [
              "`RecursiveDepthExceeded`",
              "Arming",
              "Check the recursive group’s [maximumDepth](/docs/recursive-systems/depth-and-recursion-queries). A refused spawn blocks `Regions.Done`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "For how Motive freezes membership and checks duplicate keys, see [Fixed Families with .batch](/docs/multiplicity/fixed-families). To read each slot’s `Option<Exit>` before the barrier fires, see [Dynamic Family Views](/docs/multiplicity/dynamic-family-views).",
        },
      ],
    },
  ],
})

const programs = [
  ["Address mail to one child key", mail, sources.regions01],
  ["Record per-member outcomes before the barrier", progress, sources.regions02],
  ["Inspect mixed Exits at the aggregate barrier", barrier, sources.regions03],
] as const

export const memberOutcomes: PublishedLesson = {
  lesson,
  examples: programs.map(([title, chart, sourceCode], index) => {
    const example = {
      id: prefix + "-0" + (index + 1),
      lessonId: lesson.id,
      lessonAnchor: lesson.proseSections[index]!.id,
      title: lesson.title + " · " + title,
      mode: "browser",
      filename: prefix + ".ts",
      chart,
      sourceCode,
      summary: lesson.summary,
    } as const
    return { ...example, summary: playgroundSummary(example) }
  }),
}
