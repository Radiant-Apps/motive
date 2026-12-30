import { ledgerLab } from "../../demos/childLifecycle/Bench.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"
import { chart as first } from "./charts/restart01.js"
import { chart as second } from "./charts/restart02.js"
import { chart as third } from "./charts/restart03.js"
import { sources } from "./sources.js"

const jobRunner = `import { Query, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Remove = Schema.TaggedStruct("Remove", {})
export const Add = Schema.TaggedStruct("Add", { file: Schema.String })
export const Fail = Schema.TaggedStruct("Fail", {})
const Ready = Schema.TaggedStruct("Ready", {})
const Again = Retry.make("Again", { version: "r1" })
const Self = Statechart.contract({
  name: "JobRunner",
  input: Schema.Struct({ file: Schema.String }),
  accepts: [Remove, Add, Fail],
  emits: [Ready],
  output: Schema.Never,
  error: Schema.String,
  recursive: { maximumDepth: 1 },
})
export const Jobs: ReturnType<typeof Self.each<"Jobs">> = Self.each("Jobs")

const rules = Rules.of<typeof JobRunner>()
class JobRunner extends State.Compound<JobRunner>()("JobRunner", { file: Schema.String }) {
  static states = States.make(() => [Active, Failed])
}
class Active extends State.Atomic<Active>()("Active", { enabled: Schema.Boolean }) {
  static rules = rules(this, ({ entry, on, spawn }) => [
    entry().emit(Ready),
    spawn(
      Jobs,
      Query.gen(function* () {
        if ((yield* Self.depth) > 0 || !(yield* Active).enabled) {
          return new Map<string, { file: string }>()
        }
        return new Map([["alpha", { file: (yield* JobRunner).file }]])
      }),
    ).retry(Again),
    on(Jobs.emits.Ready),
    on(Jobs.MemberError),
    on(Remove).update(Active, () => ({ enabled: false })),
    on(Add)
      .update(JobRunner, ({ event }) => ({ file: event.file }))
      .update(Active, () => ({ enabled: true })),
    on(Fail, Failed, () => "retry"),
  ])
}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}

export const chart = Self.make(JobRunner, {
  init: ({ input }) => [new JobRunner(input), new Active({ enabled: true })],
})
export const policy = { retries: { Again: () => ({ times: 1 }) } }`

const prefix = "child-lifecycle-and-restart"
const { lesson } = defineLesson({
  id: "recursive-systems/child-lifecycle-and-restart",
  title: "Child Lifecycle & Restart",
  pageLayout: "reference",
  examplePrefix: prefix,
  beats: [],
  exercises: [],
  deck: "When a parent state machine spawns a child and the runner dies halfway through, how does the next runner know whether to reconnect to the old child or boot a new one?",
  summary:
    "Follow a child from birth through cold recovery, modeled retry and key replacement. Check which client still works and what happens to a late emission.",
  keywords: [
    "checkpoint",
    "retry",
    "recovery",
    "generation",
    "incarnation",
    "child ID",
    "child client",
    "backoff",
  ],
  symbols: [
    "Identity.child",
    "Snapshot.validate",
    "ChildRetry",
    "Retry",
    "childThrough",
    "childOption",
    "Protocol.decodeWireSnapshot",
  ],
  diagnostics: ["CheckpointIncompatible", "InstanceEnded", "OwnershipFenceClosed"],
  opening: [
    "The answer lives in the parent's own committed step. Before the child ever starts, the parent writes down a pair of coordinates, `ref` and `attempt`. Keep both and you're talking to the same child. Change either one and you get a new child ID.",
    "[Compare all three cases](/docs/recursive-systems/child-lifecycle-and-restart#restart-boundary) with the same child, or follow it from birth.",
  ],
  proseSections: [
    { id: "beat-1", heading: "", blocks: [] },
    {
      id: "child-identity",
      heading: "How a child's ID is derived before birth",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Let's walk through a recursive state machine called `JobRunner`. At depth zero, `Active` mounts a family called `Jobs` and asks for one child under the key “alpha”. That child gets a file to process. It enters the same `Active` state at depth one, so its own list of jobs is empty.",
        },
        {
          _tag: "Code",
          filename: "job-runner.ts",
          language: "ts",
          code: jobRunner,
          foldLabel: "View full source",
          excerpt: jobRunner
            .slice(jobRunner.indexOf("class Active"), jobRunner.indexOf("class Failed"))
            .trimEnd(),
        },
        {
          _tag: "Paragraph",
          text: "Look at the parent's first commit. The row for `alpha` has a **generation**. Its `revision` is the parent step that armed the slot. Its `microstep` locates the decision within that step, and its `ordinal` distinguishes work created together.",
        },
        {
          _tag: "Paragraph",
          text: "Motive puts those three numbers in `member.ref`, along with the parent's name and ID, the mount ID and the key. You'll see `Activity` in the mount ID because children and Activities share a namespace. Durable references also include a start ID so a purged root can start again under the same name and ID without reusing the old references.",
        },
        {
          _tag: "Paragraph",
          text: "Right next to `ref`, the parent writes `attempt: 1` and `childThrough: 0`. Call `Identity.child(member)` from `@radiantops/motive/driver` and you can predict the exact child ID before the child runs a single line of code.",
        },
        {
          _tag: "Code",
          filename: "child-id.ts",
          language: "ts",
          code: `import type { Frame } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"

export function predict(parent: Frame) {
  const alpha = parent.children.find(m => m.key === "alpha")
  return alpha && Identity.child(alpha)
}`,
        },
        {
          _tag: "Paragraph",
          text: 'The driver takes the UTF-8 bytes of `JSON.stringify(["Child/v1", member.ref, member.attempt])`, hashes them with SHA-256 and prefixes the hex digest with `child-`. That prefix is reserved. `Statechart.id` rejects it for roots. SQL storage derives the ID again when it checks the birth record and rejects a mismatch with `InvalidChildIdentity`.',
        },
      ],
    },
    { id: "beat-2", heading: "", blocks: [] },
    {
      id: "wire-checkpoints",
      heading: "Wire checkpoints and cold validation",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Now let `alpha` boot. Its entry action emits `Ready`. When the parent handles that first emission, it advances `childThrough` from 0 to 1. The parent is at step 2 and the child is still at step 1. Suppose both runners die right there.",
        },
        {
          _tag: "Paragraph",
          text: "The browser adapter’s internal `Protocol.encodeWireSnapshot(frame)` writes a `WireSnapshotPayload` for each state machine. You can inspect both below.",
        },
        {
          _tag: "List",
          items: [
            { lead: "`seq`", detail: "gives the last committed step for this instance." },
            {
              lead: "`headJson`",
              detail:
                "holds the status, active states, history, work, ancestors, depth and delegations. States and mounts use durable string IDs so the next runner can find them in its own program.",
            },
            {
              lead: "`members`",
              detail:
                "holds keyed rows separately. Look inside `memberJson` for the reference, attempt, captured input and how far the parent has read. SQL storage makes a similar split between heads and members.",
            },
            { lead: "`providers`", detail: "carries Resource ledgers. This example has none." },
          ],
        },
        {
          _tag: "Paragraph",
          text: "On a cold start, `Protocol.decodeWireSnapshot` checks the envelope, resolves those IDs and decodes the data through the state machine's Schemas. `Snapshot.validate` checks the rebuilt frame. A bad sequence, a reference that disagrees with its generation or a missing retry journal can stop the read with `CheckpointIncompatible`. The read commits nothing.",
        },
        {
          _tag: "Paragraph",
          text: "Motive validates each frame separately. The lab then compares the two frames. It checks that the child’s ID matches `Identity.child(member)` and that its ancestry leads back to this parent. Restoring the frames runs neither entry action again.",
        },
        {
          _tag: "Paragraph",
          text: "What if the transport tries to deliver `Ready` again? The parent already has emission 1, so it answers `Duplicate`. Emission 3 would get `Gap` because 2 hasn't arrived. Each emission needs a parent commit, so `childThrough` can't exceed `seq - revision`.",
        },
      ],
    },
    { id: "beat-3", heading: "", blocks: [] },
    {
      id: "restart-boundary",
      heading: "Recovery, modeled retry, and key replacement",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Start with the same two checkpoints each time. Switch branches and watch `ref` and `attempt`. Select a row to find the corresponding fields in the wire checkpoint. For a new child, we stop just before its first `Ready` reaches the parent.",
        },
        ledgerLab,
        {
          _tag: "Table",
          headers: ["Operation", "Parent ref", "Attempt", "Child ID", "Old Ready"],
          rows: [
            ["Recover runner", "Same", "1", "Same", "`Duplicate`"],
            ["Modeled retry", "Same", "2", "Fresh", "`Stale`"],
            ["Remove & re-add", "Fresh", "1", "Fresh", "`Stale`"],
          ],
        },
        { _tag: "Subheading", text: "What happens during a modeled retry?" },
        {
          _tag: "Paragraph",
          text: 'Send `Fail` to `alpha` and it ends in `Failed` with the modeled error `"retry"`. The parent owns the retry budget. The binding for `Again` allows one retry. A defect bypasses that policy.',
        },
        {
          _tag: "Paragraph",
          text: "First comes `ChildRetry`. Its `through` has to match `childThrough`, so the failure can't overtake an emission. The parent commits `Retrying` and a journal containing the policy, version, first failure, evaluations and deadline. SQL closes the old attempt's ownership edge here.",
        },
        {
          _tag: "Paragraph",
          text: "Why keep the whole journal? If the runner dies during backoff, its successor can rebuild the schedule from the first failure and step through each recorded time and error. The committed deadline still stands.",
        },
        {
          _tag: "Paragraph",
          text: "The comparison supplies a deadline of 3 ms on a virtual clock. At that instant, `Retry` keeps the reference and the captured file, increments `attempt` and resets `childThrough`. The new child starts at step 1. A late `Ready` from attempt 1 now gets `Stale` because the attempts differ. If attempt 2 fails too, the parent gets `Jobs.MemberError`.",
        },
        { _tag: "Subheading", text: "What if the file changed?" },
        {
          _tag: "Paragraph",
          text: "Remove “alpha” from the roster. The parent drops the row and plans a stop. The old child ends as `Cancelled`. Now add “alpha” back with `b.csv`. The producer runs again, picks up the new file and starts a fresh retry budget. Both children started at attempt 1, but their references differ. That's why the old mail still gets `Stale`.",
        },
      ],
    },
    {
      id: "incarnation-lifetimes",
      heading: "Fresh incarnation lifetimes and client handles",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Suppose you saved `const alphaV1 = yield* root.child(Jobs, "alpha")` while attempt 1 was running. **That handle always names the same child.** If the runner moves and your client stays connected, the recovered child still has `alphaV1.id`.',
        },
        {
          _tag: "Paragraph",
          text: 'After a retry or replacement, look up `root.child(Jobs, "alpha")` again. You get a new ID. Sending to the old handle in Memory fails with `InstanceEnded`. The old child ended in `Error` on retry or `Cancelled` on removal. In SQL, an ordinary write through a closed ownership edge fails with `OwnershipFenceClosed`.',
        },
        {
          _tag: "Paragraph",
          text: "There's a small window between the parent commit and the child's birth. If the first read gets `InstanceNotStarted`, `childOption` waits up to ten seconds while the parent still holds that exact pair. If the row disappears or changes during the wait, you get `Option.none()`. The required lookup, `child`, reports `ChildClientTargetMustExist`.",
        },
        {
          _tag: "Paragraph",
          text: "So let recovery handle a process crash. Use `.retry(Again)` to try the same file again after a transient failure. Remove and re-add the key when you want to give the child a different file or start over with a fresh budget.",
        },
        {
          _tag: "Paragraph",
          text: "In the Playground, you can edit [the basic JobRunner chart](/playground?example=child-lifecycle-and-restart-01), [the version with an Active selection](/playground?example=child-lifecycle-and-restart-02), or [the version with a retry policy](/playground?example=child-lifecycle-and-restart-03). Use the lab above to restore the parent and child from wire checkpoints.",
        },
      ],
    },
    {
      id: "related-pages",
      heading: "Related pages",
      blocks: [
        {
          _tag: "Paragraph",
          text: "[The recursive contract](/docs/recursive-systems/statechart-contract) shows how to declare the child before its implementation exists. [Depth & Recursion Queries](/docs/recursive-systems/depth-and-recursion-queries) explains where to stop spawning children.",
        },
        {
          _tag: "Paragraph",
          text: "[Retry Policies and Exhaustion](/docs/supervision/retry-policies-and-exhaustion) follows a failed attempt through the schedule and its last error.",
        },
      ],
    },
  ],
})

export const childLifecycleAndRestart: PublishedLesson = {
  lesson,
  examples: [
    { title: "Deterministic child ID from parent metadata", chart: first, sourceCode: sources.restart01 },
    { title: "Validate and restore wire checkpoints", chart: second, sourceCode: sources.restart02 },
    { title: "Modeled retry vs. remove and re-add", chart: third, sourceCode: sources.restart03 },
  ].map((example, i) => ({
    ...example,
    id: prefix + "-0" + (i + 1),
    lessonId: lesson.id,
    lessonAnchor: "beat-" + (i + 1),
    title: lesson.title + " · " + example.title,
    filename: prefix + ".ts",
    mode: "browser",
    summary: "Send Remove and use Diff to see what changed in JobRunner.",
  })),
}
