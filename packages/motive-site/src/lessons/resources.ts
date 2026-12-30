import type { DocBlock, PlaygroundExample } from "../contracts.js"
import { grants, publication } from "../demos/scopedDraft/panels.js"
import { playgroundSummary } from "../playground/PlaygroundExamples.js"
import { defineLesson } from "./authoring.js"
import { chart } from "./charts/draft.js"
import { RevisionChart } from "./charts/publication.js"
import { sources } from "./sources/resources.js"

const paragraph = (text: string): DocBlock => ({ _tag: "Paragraph", text })
const code = (filename: string, code: string, foldLabel: string): DocBlock => ({
  _tag: "Code",
  language: "ts",
  filename,
  code,
  foldLabel,
})
const list = (items: [string, string][], ordered = false): DocBlock => ({
  _tag: "List",
  ordered,
  items: items.map(([lead, detail]) => ({ lead, detail })),
})
const table = (headers: string[], rows: string[][]): DocBlock => ({ _tag: "Table", headers, rows })

const article = defineLesson({
  id: "resource-boundaries/scoped-acquisition-and-release",
  title: "Scoped Acquisition & Release",
  pageLayout: "reference",
  examplePrefix: "draft",
  companionScenario: "send",
  deck: "One Activity attempt has two lifetimes. An Effect scope closes the handle with `release`. A committed decision ends the grant with `releaseGrant`, even if the process that opened the handle is gone.",
  summary:
    "Compare local cleanup and durable grant release across success, acquisition failure, cancellation, interruption, supersession and recovery. Stage a revision, publish it and authorize erasure of the draft it used.",
  keywords: [
    "Resource",
    "acquire",
    "release",
    "releaseGrant",
    "grant",
    "scope",
    "disposition",
    "commit",
    "prepare",
    "abandon",
    "settle",
    "orderedSettlement",
    "acknowledge",
    "draft",
  ],
  symbols: [
    "Resource.make",
    "DraftFile.toLayer",
    "Resource.wait",
    "Resource.consumeOnSuccess",
    "Resource.eraseOnAcknowledged",
    "Resource.orderedSettlement",
    "Resource.ServiceClass",
    "Resource.Discipline",
    "Resource.Capacity",
    "DraftFile.Input",
    "PublishedRevision.Output",
    "provide",
    "DraftReviewChart.resourceRequirements",
    "acquire",
    "release",
    "releaseGrant",
    "prepare",
    "abandon",
    "settle",
  ],
  diagnostics: [
    "ResourceRequirementsNotClosed",
    "WorkOutcomeNeedsHandler",
    "ResourceBindingRequired",
    "ResourceHandlersRequired",
    "MissingResourceHooks",
    "ResourceMarkerWrongDirection",
    "EraseOnAcknowledgedRequired",
    "ActionRequiresAncestorMount",
    "ResourceProviderDisciplineRequired",
    "ChildInputMustBeAttenuated",
    "ResourceScopeMustNarrow",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "requesting-a-draft-by-key",
      headingAlias: "beat-1",
      heading: "Request a draft by key",
      blocks: [
        paragraph(
          "If you’ve used `Effect.acquireRelease`, you already know how to tie an open file to a `Scope`. When the scope closes, its finalizer runs even if the fiber failed or was interrupted.",
        ),
        paragraph(
          "What if the process vanishes halfway through the check? No finalizer runs. Meanwhile, the durable checkpoint still says the attempt has access to the file. Another worker may be waiting for that slot.",
        ),
        paragraph(
          'Say you’re checking a confidential editorial draft. You want the checkpoint and timeline to hold the key `"draft-42"` and keep the text private. Let a `Resource` provider open the draft and hand the text to `CheckDraft` in memory.',
        ),
        code("draftReview.ts", sources.draftReview, "Request and check a draft"),
        list([
          [
            "What gets saved?",
            '`DraftFile.acquire("draft-42")` returns a frozen `ResourceClaim`. It requests one permit. The `DraftFile.Input` field defaults to `FailFast`. Only after admission does the provider’s `acquire` hook supply `{ text, handleId }` to the handler.',
          ],
          [
            "Who supplies it?",
            "`provide(DraftFiles)` on `DraftReview` covers `Checking`, so `DraftReviewChart.resourceRequirements` is empty. Remove the provider and a parent could still supply it. Starting that state machine directly would fail with `ResourceRequirementsNotClosed`.",
          ],
          [
            "Why handle an error?",
            "`CheckDraft` declares no error of its own. Its input adds `DraftUnavailable` and `Resource.Unavailable(DraftFile)` to `CheckDraft.Error`. The latter carries the tag `ResourceUnavailable` and a reason of `Busy`, `ExceedsCapacity`, `Expired`, `Unauthorized` or `Closed`. Remove the error rule and you’ll get `WorkOutcomeNeedsHandler`.",
          ],
        ]),
      ],
    },
    {
      id: "two-lifetimes-per-attempt",
      headingAlias: "beat-2",
      heading: "Two lifetimes per attempt",
      blocks: [
        paragraph(
          "Acquire the draft, then cancel mid-check. Compare the exit that `release` sees with the disposition that `releaseGrant` receives. Reset and try a process crash. Which hook still runs?",
        ),
        grants,
        paragraph(
          "The simulator commits the state machine’s decisions. The lab runs the provider hooks and pauses a real Effect fiber inside the check. To simulate process loss it drops the handle, skips the local hook and interrupts the recovered state machine.",
        ),
        table(
          ["Lifetime", "What the provider receives", "After a crash"],
          [
            [
              "Local scope",
              "`acquire` opens the handle. After a successful acquisition, `release` receives the live `value` and the scope’s `exit`.",
              "The process can die before cleanup.",
            ],
            [
              "Durable grant",
              "`releaseGrant` receives the `grant`, `disposition` and `commit`. It never receives the live value.",
              "A durable engine can redeliver the committed release.",
            ],
          ],
        ),
        paragraph(
          "Use `DraftFile.of` to type the hooks and `DraftFile.toLayer` to supply them beneath `DraftReviewChart.toLayer`. Supply all three input hooks together. Both release hooks have error type `never`. The maps below stand in for storage. In production, persist the deduplication record and the cleanup in one transaction.",
        ),
        code("draftProvider.ts", sources.draftProvider, "Bind the provider and handler"),
        list([
          [
            "Complete the check.",
            "The handler counts the characters. The scope closes with `Success`, then the state machine commits `Checked` and releases the grant as `Succeeded`.",
          ],
          [
            "Try a missing draft.",
            "The grant already exists when `acquire` fails. There’s no value to release and the handler never runs. `CheckDraft.Error` leads to `Unavailable` and the grant closes as `Failed`.",
          ],
          [
            "Cancel mid-check.",
            "Leaving `Checking` for `Closed` cancels the attempt. The fiber sees an interruption. The grant records `Cancelled`.",
          ],
          [
            "Simulate a process crash.",
            "The checkpoint still owns the grant. Here recovery interrupts the root. Replay the release and watch the duplicate count rise while the commit stays the same.",
          ],
        ]),
        paragraph(
          "If one Activity needs several inputs, Motive acquires distinct claims in canonical order by provider and key ID inside one scope. If a later acquisition fails, the scope releases the values it already acquired and skips the handler.",
        ),
        { _tag: "Subheading", text: "Which disposition will I see?" },
        table(
          ["Disposition", "What ended the grant"],
          [
            ["`Succeeded`", "The Activity succeeded, including when its output still needs publication."],
            [
              "`Failed`",
              "The attempt failed, including acquisition or preparation failure, a defect or a failure that schedules a retry.",
            ],
            [
              "`Cancelled`",
              "The owner exited, a child was cancelled, or you removed or cancelled an open family member.",
            ],
            ["`Interrupted`", "You interrupted the root state machine."],
            ["`Superseded`", "You restarted an open Activity member with `.restart(...)`."],
          ],
        ),
        paragraph(
          "A waiter that leaves the queue before admission has no grant to release. Motive removes that request without calling `releaseGrant`.",
        ),
      ],
    },
    {
      id: "recovering-a-grant",
      heading: "Recovering after a process crash",
      blocks: [
        paragraph(
          "On a durable engine, treat `releaseGrant` as an at-least-once delivery. A worker can finish the cleanup and disappear before it records the reply.",
        ),
        list([
          [
            "Deduplicate by grant and commit.",
            "The grant carries `id`, `arming` and `attempt`. The commit carries `id`, `chartName`, `instanceId`, `seq` and `actionIndex`. Replaying the same release preserves both IDs.",
          ],
          [
            "Resuming an attempt keeps its grant.",
            "If recovery resumes the check, `acquire` runs again with the same `grant.id` and `grant.attempt`. A `Retry` policy instead closes the failed attempt and gives attempt 2 a fresh grant under the same invocation `idempotencyKey`.",
          ],
          [
            "Account for a late worker.",
            "The ledger can admit a waiter when a release commits. For exclusive or finite capacity, the runtime checks for outstanding cleanup before starting the next handler. A paused worker can still wake up mid-call. Fence or deduplicate at the external service using the grant identity.",
          ],
        ]),
      ],
    },
    {
      id: "when-a-resource-belongs-in-the-chart",
      heading: "When a Resource belongs in the state machine",
      blocks: [
        paragraph(
          "You can call ordinary Effect services directly from an Activity. Reach for a `Resource` when a committed decision controls who may access an object, how many attempts can hold it, or when it becomes visible or safe to erase. A handler returns before it knows whether its result will commit.",
        ),
        paragraph(
          "Now let’s publish the draft. We’ll narrow access to `DraftFile` by prefix and require evidence before erasing it. A second Resource, `PublishedRevision`, holds what we publish.",
        ),
        list([
          [
            "`key`",
            "The serializable reference saved in the checkpoint. Keep private text out of keys, errors and evidence.",
          ],
          ["`resource`", "The live value the handler gets from `acquire` and returns to `release`."],
          [
            "`material`",
            "The payload the handler returns for an output. The provider stages it and returns a key. If you omit this schema it defaults to `resource`.",
          ],
        ]),
        code(
          "draftPublicationResources.ts",
          sources.draftPublicationResources,
          "Declare both output paths",
        ),
        paragraph(
          "Adding `PublishedRevision.Output` widens `PublishDraft.Error` with `RevisionConflict` and `Resource.PublicationRefused(PublishedRevision)`. A `ResourcePublicationRefused` carries the reason `Unauthorized` or `Closed`.",
        ),
      ],
    },
    {
      id: "publication-and-erasure",
      heading: "Crash-safe publication and authorized erasure",
      blocks: [
        paragraph(
          "When `PublishDraft` returns material, the publication manifest separates what the provider can discard from what it owes.",
        ),
        list(
          [
            [
              "Before commit,",
              "`prepare` stages material out of sight and returns a key. Recovery can repeat preparation under the same identity. If the attempt ends without committing the manifest, keyless `abandon` clears its staging across paths at that provider.",
            ],
            [
              "At commit,",
              "the state machine saves the key-only outcome and its paths, releases the input grant and marks the attempt `Publishing`. Even if the owner exits, the provider still owes `settle` with `Publish` for each committed path.",
            ],
            [
              "After confirmation,",
              "the live attempt can deliver `PublishDraft.Done` or `PublishDraft.Error`. The success rule advances the head and acknowledges exactly the draft it used in the same step.",
            ],
          ],
          true,
        ),
        {
          _tag: "Subheading",
          id: "staging-outputs-on-success-and-error",
          headingAlias: "beat-3",
          text: "Staging outputs on success and modeled error",
        },
        paragraph(
          "Publish a rejection first. The provider confirms the rejection before `Blocked` records its key. Both drafts stay put. Now publish the corrected revision and replay the older settlement. Which version survives?",
        ),
        publication,
        paragraph(
          "Try the crash before commit. Recovery sends `Recheck` to replace the unfinished attempt. That replacement lets the lab abandon the old grant’s staging. The crash alone leaves the check eligible to resume.",
        ),
        code(
          "acknowledgeDraftStep.ts",
          sources.acknowledgeDraftStep,
          "Queue drafts and acknowledge success",
        ),
        paragraph(
          "Here the rejection and the corrected revision share a replaceable `rev-1` cell. A replay keeps its `commit.id`. Distinct decisions at one provider have increasing `order` values. Apply `Resource.orderedSettlement` inside an atomic update and keep the highest order even after deletion. Older calls then leave the cell alone.",
        ),
        code("revisionProvider.ts", sources.revisionProvider, "Stage, abandon and settle revisions"),
        {
          _tag: "Callout",
          tone: "warning",
          title: "Acquisition and release never authorize erasure.",
          text: "Closing a handle or ending a grant only says this attempt has finished using the draft. Wait for a committed `Consume`, `Acknowledge` or `Expire` decision. In this example each draft key names one edit. If you reuse keys, verify the evidence against the stored edit before deleting anything.",
        },
        paragraph(
          "See [Durable Publication with Resource.Output](/docs/resource-boundaries/durable-publication-with-resource-output) for the manifest and [Expiration and Acknowledgement](/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order) for settlement order.",
        ),
      ],
    },
    {
      id: "retrying-a-delivery",
      heading: "Retrying delivery of a published draft bundle",
      blocks: [
        paragraph(
          "Suppose you want to render the bundle once and keep it until delivery succeeds. Once publication confirms, `BuildBundle.Done` hands the key to `Delivering`. Its Activity waits for exclusive access and uses a `RetryDelivery` policy.",
        ),
        code("draftDelivery.ts", sources.draftDelivery, "Keep the bundle across retries"),
        paragraph(
          "If attempt 1 fails with `Offline` and the policy schedules a retry, the scope closes and the grant ends as `Failed`. The bundle stays put. At the deadline, attempt 2 acquires the same key under a fresh grant without running `BuildBundle` again.",
        ),
        paragraph(
          "With `Resource.consumeOnSuccess`, success commits a `Succeeded` release and a `Consume` settlement. If deletion depends on a separate receipt, use `Resource.eraseOnAcknowledged` instead. See [Resource Settlement and Retention](/docs/capacity-and-settlement/resource-settlement-and-retention).",
        ),
      ],
    },
    {
      id: "admission-fairness-and-attenuation",
      heading: "Capacity limits, scheduling policies, and narrowed child scopes",
      blocks: [
        paragraph(
          "Set `capacity` and `exclusive` on `provide`. The default `FailFast` reports `Busy` when permits are occupied or `ExceedsCapacity` for a request above a positive limit. Mark the field with `DraftFile.Input.pipe(Resource.wait)` to queue. At zero capacity waiters pause. A permit limit bounds concurrent holders. Use a separate limiter for starts per second.",
        ),
        paragraph(
          'Classify the Resource with `DraftFile.classify(Resource.ServiceClass.make(["Urgent", "Routine"]))`. Each claim now needs a `serviceClass`. Pick a `Resource.Discipline` for the provider from `fifo`, `strictPriority`, `boundedPriority` or `weightedFair`. See [Contention and Weighted Capacity](/docs/capacity-and-settlement/contention-and-weighted-capacity).',
        ),
        paragraph(
          "A child can also have a narrower scope. The policy on `DraftFile` checks each key with `allows` and compares a child’s prefix with its parent’s using `narrows`.",
        ),
        code("draftReaders.ts", sources.draftReaders, "Give each reader its own prefix"),
        paragraph(
          'The legal reader can request `desk-42/legal/draft-42`. Asking for `desk-42/editorial/draft-42` gives `Unauthorized` before admission. For a named pool, declare `DraftFile.slot("EditorialPool")`, select it with `.using(EditorialPool)`, then bind and narrow the child’s slot at the spawn site.',
        ),
        paragraph(
          "See [Durable Keys and Resource.Input](/docs/resource-boundaries/durable-keys-and-resource-input), [Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure) and [Delegating Resource Authority with Attenuation](/docs/resource-boundaries/delegating-resource-authority-with-attenuation).",
        ),
        { _tag: "Subheading", text: "Where a declaration can fail" },
        table(
          ["Diagnostic", "What to check"],
          [
            [
              "`WorkOutcomeNeedsHandler`",
              "Cover the Activity’s widened error channel with an unconditional rule.",
            ],
            [
              "`ResourceRequirementsNotClosed`",
              "Before root start or `Simulator.make`, provide the Resource or bind the open slot.",
            ],
            ["`ResourceBindingRequired`", "Supply the provider binding when installing the state machine."],
            ["`ResourceHandlersRequired`", "An empty provider recipe has no hooks."],
            [
              "`MissingResourceHooks`",
              "Include all three input hooks or all three output hooks as needed. Lifecycle policies also require `settle`.",
            ],
            [
              "`ResourceMarkerWrongDirection`",
              "At `Activity.make`, use `Input` in input and `Output` in success or error.",
            ],
            [
              "`EraseOnAcknowledgedRequired`",
              "Add `Resource.eraseOnAcknowledged` before using `.acknowledge`.",
            ],
            [
              "`ActionRequiresAncestorMount`",
              "Mount the acknowledged provider on the acting state or an ancestor. A parallel peer won’t do.",
            ],
            [
              "`ResourceProviderDisciplineRequired`",
              "Choose a scheduling discipline for the classified provider.",
            ],
            ["`ChildInputMustBeAttenuated`", "Supply the child’s required scope with `.attenuate`."],
            [
              "`ResourceScopeMustNarrow`",
              "At spawn, check that the child’s scope stays inside the parent’s.",
            ],
          ],
        ),
      ],
    },
  ],
})

// Preserve the existing editable programs independently of the new labs.
const examples: PlaygroundExample[] = [
  ...["Request a resource by key", "Close the local handle and the durable grant"].map((title, i) => ({
    id: "draft-0" + (i + 1),
    title: article.lesson.title + " · " + title,
    lessonId: article.lesson.id,
    filename: "draft.ts",
    mode: "browser" as const,
    chart,
    sourceCode: sources.draft,
    summary: article.lesson.deck,
  })),
  {
    id: "draft-03",
    title: "Stage outputs on success and error",
    lessonId: article.lesson.id,
    filename: "revision.ts",
    mode: "browser",
    chart: RevisionChart,
    sourceCode: sources.publication,
    summary: article.lesson.deck,
  },
]
export const resources = {
  lesson: article.lesson,
  examples: examples.map((example) => ({ ...example, summary: playgroundSummary(example) })),
}
