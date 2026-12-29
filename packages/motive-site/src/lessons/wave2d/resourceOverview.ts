import { defineLesson, type PublishedLesson } from "../authoring.js"
import { ThreadChart } from "./charts/overview01.js"
import { CrashSeam } from "./CrashSeamView.js"
import { overview01 } from "./overviewSource.js"

const exampleId = "resource-boundaries-01"
const { lesson } = defineLesson({
  id: "resource-boundaries/overview",
  title: "Resource Boundaries",
  pageLayout: "reference",
  deck: "An Activity handler is already an Effect. For stateless HTTP calls, database queries, or metrics, use an ordinary Effect service. Reach for a Motive `Resource` whenever an external object's lifetime, visibility, capacity, or cleanup has to stay in lockstep with a **committed state machine decision**, not just with whether one worker fiber happened to finish without crashing.",
  summary:
    "A live attempt can repeat prepare after a crash. Cancelling at Prepared calls abandon. After commit, publication is still owed.",
  keywords: ["checkpoint", "SIGKILL", "grant", "Effect service", "staging", "idempotent", "cleanup"],
  symbols: [
    "Resource.make",
    "Submission.Input",
    "Transcript.Output",
    "Resource.eraseOnAcknowledged",
    "Resource.orderedSettlement",
    "releaseGrant",
  ],
  diagnostics: ["ResourceRequirementsNotClosed"],
  examplePrefix: "resource-boundaries",
  proseSections: [
    {
      id: "overview-boundary",
      heading: "Step through a crash on either side of commit",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Picture a chat thread appending message A ("Meet at 5pm") while B waits its turn. Stop the worker at Prepared, then boot a replacement. Try the same thing one step later, at Committed, or cancel Appending on either side of the commit.',
        },
        {
          _tag: "Explorable",
          title: "Crash-Seam Workbench",
          render: (h, key) => CrashSeam(h, { key, props: {} }),
          outcome:
            "On a durable Cluster runner, losing a process before commit leaves a live attempt free to acquire the same grant and repeat prepare under the same identity. Cancelling at Prepared calls abandon. After commit the provider owes Publish. Once publication is confirmed, a still-live attempt delivers Done and the state machine can acknowledge the exact submission. The workbench uses a simulated checkpoint and in-memory provider stores.",
        },
      ],
    },
    {
      id: "effect-service",
      heading: "Where a plain Effect service runs out of road",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose the handler encrypts A, writes `rev-42` to object storage and returns. Two milliseconds before the state machine saves the new head, the process dies. Readers can see a revision the thread knows nothing about. A retry could publish a duplicate.",
        },
        {
          _tag: "Paragraph",
          text: "Now put the cleanup in `Effect.acquireRelease`. A `SIGKILL` skips the finalizer, so a lock in an external system can outlive the process. If the finalizer runs and erases `sub-a` before the commit, a crash can leave you with no message to retry. The handler can’t know yet whether the state machine will accept its result.",
        },
        {
          _tag: "Paragraph",
          text: "You could build a recovery protocol into the service. A `Resource` lets the state machine record the key, the right to use it and the work the provider still owes. The provider keeps private text, open handles and staged bytes out of the checkpoint.",
        },
        {
          _tag: "Table",
          headers: ["What you need", "Reach for", "Why"],
          rows: [
            [
              "Query a database, call a stateless API or log a metric",
              "An Effect service",
              "No external lifetime depends on the commit.",
            ],
            [
              "Read private text or open a live browser session",
              "`Resource.Input`",
              "A replacement can reopen the value from the key and grant.",
            ],
            [
              "Publish a blob or transcript revision after commit",
              "`Resource.Output`",
              "The provider stages it privately. Committing the key makes publication due.",
            ],
            [
              "Share GPU slots or enforce a per-key lock",
              "A provider with capacity or exclusivity",
              "One ledger tracks grants and waiters across restarts.",
            ],
            [
              "Erase a submission once the thread accepts it",
              "`Resource.eraseOnAcknowledged`",
              "The transition records the exact key and evidence for cleanup.",
            ],
          ],
        },
      ],
    },
    {
      id: "three-shapes",
      heading: "One Resource, three shapes",
      blocks: [
        {
          _tag: "List",
          items: [
            {
              lead: "`key`",
              detail:
                "is the small, serializable pointer that moves between states. Keep secrets and bearer tokens out of keys. They’re durable data.",
            },
            {
              lead: "`resource`",
              detail:
                "is the live value the handler gets when it claims an input, like decrypted text or a pooled client.",
            },
            {
              lead: "`material`",
              detail:
                "is what the handler returns for an output, like an in-memory buffer. Omit it and it defaults to `resource`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Look at `submission: Submission.Input` and `head: Transcript.Output`. You declare each field once. Motive projects its TypeScript type and runtime schema into three views.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "The rule",
              detail:
                "passes an inert claim from `Submission.acquire(state.submission)`. Making the claim doesn’t open the text.",
            },
            {
              lead: "The checkpoint",
              detail:
                'stores the input as `{ key: "sub-a", permits: 1, contention: "FailFast" }`. Once the output commits, it records the revision key.',
            },
            {
              lead: "The handler",
              detail:
                "reads `input.submission.text` and returns material in `head`. When `AppendMessage.Done` reaches the state machine, `event.value.head` is the key `rev-42`.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "thread.ts",
          code: overview01,
          expand: true,
          caption: "[Open in Playground →](/playground?example=" + exampleId + ")",
        },
        {
          _tag: "Paragraph",
          text: "Resource errors join `AppendMessage.Error` by direction: `Submission.Input` adds `Submission`'s `acquisitionError` and `Resource.Unavailable(Submission)`, while `Transcript.Output` adds `Transcript`'s `preparationError` and `Resource.PublicationRefused(Transcript)`. Your usual error handling and retry rules cover them.",
        },
      ],
    },
    {
      id: "two-lifetimes",
      heading: "Why release and releaseGrant are separate",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If you know `Effect.acquireRelease`, the first thing that looks odd in an input provider is seeing two release hooks.",
        },
        {
          _tag: "Paragraph",
          text: "`acquire` opens a live value using the key and grant ID. When the handler returns or gets interrupted, its Effect scope closes. `release` gets the value and the `Exit`. A hard crash can skip that call entirely.",
        },
        {
          _tag: "Paragraph",
          text: "The grant has a longer life. If the worker dies mid-handler, a replacement calls `acquire` with the same grant ID and gets a fresh handle. When the state machine commits the release, the ledger frees the permit and the durable runner schedules `releaseGrant` with the disposition and commit stamp. That hook needs no handle from the dead process. Make it safe to repeat.",
        },
      ],
    },
    {
      id: "publication",
      heading: "What a crash changes on either side of commit",
      blocks: [
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "`prepare` stages the bytes.",
              detail:
                "The provider writes the material somewhere normal readers can’t see and returns `rev-42`. If the process dies here and the attempt is still live, the replacement repeats `prepare` under the same preparation identity. Reuse the staged revision.",
            },
            {
              lead: "`abandon` clears a cancelled or failed attempt.",
              detail:
                "If the state exits before commit, or a second output fails to prepare, the provider can discard staging for that attempt. The call covers all its paths and needs no output key. A crash alone doesn’t cancel the attempt.",
            },
            {
              lead: "`settle` with `Publish` makes the revision visible.",
              detail:
                "Once the key commits, publication is owed even if the state exits or the process dies. A replacement can retry publication without running the handler again. Only after every path confirms publication can a still-live attempt deliver `AppendMessage.Done`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "The Done transition advances the thread head and calls `.acknowledge(Submission, ...)` in the same step. That commit authorizes `settle` with `Acknowledge` to erase `sub-a`. A late callback for A has no authority to erase B.",
        },
        {
          _tag: "Paragraph",
          text: "Settlement calls can arrive twice or out of order. Each provider assigns its own increasing `order`. Apply `Resource.orderedSettlement` inside the store’s transaction and save the order with the value, even after deletion. A [late retry](/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order) can then leave the newer decision alone.",
        },
      ],
    },
    {
      id: "provider",
      heading: "Why provide belongs on a state",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A Layer like `Submission.toLayer(hooks)` supplies the implementation. Putting `provide(Submission)` on `Thread` tells Motive when the provider is active, who can reach it and who shares its ledger.",
        },
        {
          _tag: "Paragraph",
          text: 'Motive checks which providers are guaranteed active whenever the Activity can run. Look at `ThreadChart.resourceRequirements` for uses still open. A child can name a slot like `RenderPool.slot("Pool")` for its parent to bind. A root must close its requirements before it can start.',
        },
        {
          _tag: "Paragraph",
          text: "Each provider site can have its own capacity, exclusivity and queue. When the state exits, it closes the site to new requests. Publication and cleanup already committed still have to finish.",
        },
      ],
    },
  ],
  beats: [],
  exercises: [],
})

export const resourceOverview: PublishedLesson = {
  lesson,
  examples: [
    {
      id: exampleId,
      lessonId: lesson.id,
      title: lesson.title + " · " + ThreadChart.name,
      summary: lesson.summary,
      filename: "thread.ts",
      mode: "browser",
      chart: ThreadChart,
      sourceCode: overview01,
    },
  ],
}
