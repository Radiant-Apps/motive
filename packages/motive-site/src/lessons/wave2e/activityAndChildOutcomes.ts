import { lanes, publication, workers } from "../../demos/outcomes/labs.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { CoordinatorChart, IndexerChart } from "./charts/coordinator.js"
import { workersSource, publicationSource } from "./outcomeSources.js"
import { paragraph } from "./page.js"
import { sources } from "./sources.js"

const { lesson } = defineLesson({
  id: "run-and-observe/activity-and-child-outcomes",
  title: "Activity & Child Outcomes",
  pageLayout: "reference",
  examplePrefix: "activity-and-child-outcomes",
  beats: [],
  exercises: [],
  deck: "When you run a state machine in `Simulator.make(chart, options)`, Motive uses the same compiled kernel as the live engines. You decide how each pending Activity or child state machine finishes.",
  summary:
    "Settle pending work, send a late reply to a retired ref, and confirm a Resource output after a crash.",
  keywords: [
    "Coordinator",
    "mount",
    "attempt",
    "delivery",
    "epoch",
    "keyed workers",
    "ref fencing",
    "manual publication",
  ],
  symbols: [
    "Simulator.make",
    "invoke",
    "spawn",
    "resolve",
    "reject",
    "resolveChild",
    "rejectChild",
    "childThrough",
    "Resource.Output",
    "pendingPublications",
    "confirmPublication",
    "crash",
  ],
  diagnostics: [
    "Stale",
    "Superseded",
    "NotArmed",
    "AmbiguousInjection",
    "UnresolvedReference",
    "SingleCannotHaveKey",
    "InvalidWorkOutcome",
    "InvalidWorkFailure",
    "ExpectedCause",
  ],
  proseSections: [
    {
      id: "beat-1",
      headingAlias: "pending",
      heading: "What’s running before you supply a result?",
      blocks: [
        paragraph(
          "Entering `Fetching` runs `invoke(FetchRecord)`. In parallel, `Delegating` runs `spawn(IndexerSite)`. The kernel records both `Start` intents in `decision.plan`. You’ll see a `Running` row in `snapshot.activities` and another in `snapshot.children`, even though the Simulator never calls a handler or starts the child.",
        ),
      ],
    },
    {
      id: "beat-2",
      heading: "",
      blocks: [
        paragraph(
          "Send **Replace** to re-enter `Fetching`, then **Resolve retired ref**. The old reply adds a `Stale` entry to the trace. Check the sequence number and the new ref, then resolve or reject the live fetch.",
        ),
      ],
    },
    {
      id: "beat-3",
      heading: "",
      blocks: [
        paragraph(
          "You can settle `IndexerSite` at any point. Try rejecting it while `FetchRecord` is still running.",
        ),
        lanes,
        paragraph(
          "Each call returns a `Result`. On success you get a new Simulator and the previous one stays intact. In the example below, `alternatives` tries success, failure, re-entry and child outcomes from the same starting point.",
        ),
        {
          _tag: "Code",
          language: "ts",
          filename: "coordinator.ts",
          foldLabel: "Parallel lanes and independent outcomes",
          code: sources.coordinator,
        },
        paragraph(
          "Open the [Coordinator in the Playground](/playground?example=activity-and-child-outcomes-01) to inspect pending work, send Replace, and watch the diagram update live.",
        ),
      ],
    },
    {
      id: "coordinates",
      heading: "Which running member gets the reply?",
      blocks: [
        paragraph(
          "For an Activity, `key` picks a member and `ref` checks that it’s still the one you meant. For a child, the helper always targets the current instance at that site and key.",
        ),
        {
          _tag: "Table",
          headers: ["Mount", "Success", "Failure"],
          rows: [
            [
              "Single Activity",
              '`sim.resolve(FetchRecord, "record 42", { ref })`',
              '`sim.reject(FetchRecord, Cause.fail("timeout"), { ref })`',
            ],
            [
              "Activity family",
              '`sim.resolve(Workers, 42, { key: "alpha", ref })`',
              '`sim.reject(Workers, cause, { key: "alpha", ref })`',
            ],
            [
              "Single child",
              '`sim.resolveChild(IndexerSite, "indexed")`',
              '`sim.rejectChild(IndexerSite, Cause.fail("offline"))`',
            ],
            [
              "Child family",
              '`sim.resolveChild(Jobs, "alpha", 42)`',
              '`sim.rejectChild(Jobs, "alpha", cause)`',
            ],
          ],
        },
        paragraph(
          "You can omit `{ ref }` on a single Activity. With `.batch()` or `.each()`, you can leave out `key` when only one member is running. Child families take the key as the second argument. Neither child helper accepts `{ ref }`.",
        ),
        { _tag: "Subheading", text: "Why the same score can fail or go stale" },
        paragraph(
          'Here `Score.each("Workers")` starts `alpha` and `beta`. Each score must be a positive integer. Try `-1` on `alpha`, restart it, then send `-1` to its old ref. Watch what changes in the trace and what happens to `beta`.',
        ),
        paragraph(
          "Try **Omit key** before and after giving `alpha` a score of `42`. Once only `beta` is still running, omitting the key stops being ambiguous and resolves `beta` directly.",
        ),
        workers,
        {
          _tag: "Code",
          language: "ts",
          filename: "score-workers.ts",
          foldLabel: "Keyed scores and restart",
          code: workersSource,
        },
        paragraph(
          "The order matters. A failed `Result` leaves you with the original Simulator and no new trace entry. A stale delivery succeeds with the same snapshot and a new trace entry explaining why Motive ignored it.",
        ),
        {
          _tag: "Table",
          headers: ["Check", "What the Simulator does"],
          rows: [
            [
              "Locate the mount",
              "An unmounted reference or the wrong helper gives `UnresolvedReference`. If a shared definition could mean several placements, `AmbiguousInjection` lists the candidate paths. Pass the placement’s own occurrence.",
            ],
            [
              "Match running rows",
              "A key on a single Activity gives `SingleCannotHaveKey`. If several running rows match, you get `AmbiguousInjection` with the matching keys in `context`. Supplying just a ref won’t narrow the search.",
            ],
            [
              "Check the ref",
              "No running match gives `Stale` with `NotArmed`. A different live ref gives `Stale` with `Superseded`. Re-entry, `.restart()` or removing and re-adding a key can all replace a ref.",
            ],
            [
              "Validate the outcome",
              "Only a live match reaches the schema check. A bad success value gives `InvalidWorkOutcome`. An invalid modeled failure gives `InvalidWorkFailure`.",
            ],
          ],
        },
      ],
    },
    {
      id: "settlement",
      heading: "What stays in the snapshot after settlement?",
      blocks: [
        paragraph(
          "A single Activity disappears from `snapshot.activities` even if you handle it in place with `on(FetchRecord.Done)`. A child or family member keeps its `exit` and `Settled` status until the owning state exits, the key leaves an `.each()` mapping, or an explicit `.restart()` replaces a settled Activity member with a fresh running incarnation.",
        ),
        paragraph(
          "You can see this in the `Settled` row for `alpha`. The `MemberDone` rule also saves the score on `Board`. In the Coordinator, settling the child takes the parent out of `Delegating`, so the child row disappears immediately. Either way, a second reply with no running match records `Stale` with `NotArmed`.",
        ),
        paragraph(
          "`resolveChild` and `rejectChild` copy the parent’s current `childThrough` cursor into the `ChildOutcome` stimulus. You don’t have to simulate the child’s [progress emissions](/docs/child-charts/child-emissions#cursor) first.",
        ),
        { _tag: "Subheading", text: "Which failure channel runs?" },
        paragraph(
          "Pass an Effect `Cause` to `reject` or `rejectChild`. Passing a plain value to `rejectChild` fails immediately with `ExpectedCause`.",
        ),
        {
          _tag: "List",
          items: [
            {
              lead: "`Cause.fail(error)`",
              detail: "routes a modeled failure to `.Error` or `.MemberError`.",
            },
            {
              lead: "`Cause.die(defect)`",
              detail:
                "routes to `.Defect`, `.MemberDefect` or `State.defect(scope)` and escalates if unhandled. This works even with `error: Schema.Never`.",
            },
            {
              lead: "`Cause.interrupt()`",
              detail:
                "simulates unexpected self-interruption. The defect channel receives `ActivityInterruptedWithoutCancellation` or `ChildInterruptedWithoutCancellation`.",
            },
          ],
        },
      ],
    },
    {
      id: "publication",
      heading: "What if the owner crashes before publication?",
      blocks: [
        paragraph(
          'In a live engine, an Activity handler returns material for a `Resource.Output` field and the provider’s `prepare` produces the durable key. In the Simulator you inject directly at that decoded key boundary, so Motive commits a `Publish` operation and waits for confirmation before delivering `Done` or `Error`. With the default `publication: "automatic"`, the Simulator supplies those confirmations in the same call.',
        ),
        paragraph(
          'With `publication: "manual"`, resolve `Write` and stop at `Publishing`. Call `crash()` and confirm the revision. Then reset and try replacing `Write` before you confirm.',
        ),
        publication,
        paragraph(
          "The committed publication outlives the Activity. Confirming the old entry removes it from `sim.pendingPublications` and records `Stale` with `Superseded`. The new writer is still waiting for its own result.",
        ),
        paragraph(
          "Pass `ref`, `attempt`, `provider`, `path` and `keyId` to `confirmPublication`. The decoded `key` is there for inspection.",
        ),
        {
          _tag: "Code",
          language: "ts",
          filename: "publish-revision.ts",
          foldLabel: "Confirm after recovery or replacement",
          code: publicationSource,
        },
        paragraph(
          "Calling `crash()` changes the owner epoch and records `Noop`. Virtual time and deadlines stay put. Try crashing while `Write` is still `Running`. When you resolve it, you’ll see a synthetic `Begin` step under the new epoch before the result.",
        ),
      ],
    },
    {
      id: "engine-tests",
      heading: "What still belongs in an engine test?",
      blocks: [
        paragraph(
          "`reject` and `rejectChild` inject the final failure directly. To test how often a [retry policy](/docs/supervision/retry-policies-and-exhaustion) runs and how long it waits, use `StatechartEngine.layerMemory` with a failing handler and `TestClock`.",
        ),
        paragraph(
          "Use an engine with bound Layers to check Activity progress, emit handlers, the order of parent sends and child emissions, or what a Resource provider actually acquires, releases, prepares, abandons and publishes.",
        ),
      ],
    },
  ],
})

const bookmarks = [
  [
    "Pending channels without running real handlers",
    "Inspect pending work, send Replace, and watch the diagram update live.",
  ],
  [
    "Fence a stale Activity ref after reentry",
    "Send Replace, then resolve or reject the current FetchRecord. Compare the two active regions.",
  ],
  [
    "Settle a child independently",
    "You can settle IndexerSite at any point. Try rejecting it while FetchRecord is still running.",
  ],
] as const

export const activityAndChildOutcomes: PublishedLesson = {
  lesson,
  examples: bookmarks.map(([title, summary], i) => {
    const id = lesson.slug + "-0" + (i + 1)
    return {
      id,
      lessonId: lesson.id,
      lessonAnchor: "beat-" + (i + 1),
      title: lesson.title + " · " + title,
      summary,
      filename: id + ".ts",
      mode: "browser" as const,
      chart: CoordinatorChart,
      relatedCharts: [IndexerChart],
      sourceCode: sources.coordinator,
    }
  }),
}
