import { bench } from "../../demos/publication/panel.js"
import { defineLesson, excerpt, type PublishedLesson } from "../authoring.js"
import { chart as single } from "./charts/output01.js"
import { chart as pair } from "./charts/output02.js"
import { chart as session } from "./charts/output03.js"
import { token, store, simulate } from "./outputSources.js"
import { sources } from "./sources.js"

const prefix = "durable-publication-with-resource-output"
const { lesson } = defineLesson({
  id: "resource-boundaries/durable-publication-with-resource-output",
  title: "Durable Publication with Resource.Output",
  pageLayout: "reference",
  examplePrefix: prefix,
  deck: "Your Activity just signed a token. How do you keep the bytes out of the checkpoint and still publish the token if the process crashes?",
  summary:
    "Stage private material, commit the keys and confirm each publication before delivering Done or Error.",
  keywords: ["publication", "manifest", "token evidence", "settlement", "recovery", "staging", "redrive"],
  symbols: [
    "Resource.Output",
    "TokenEvidence.Output",
    "prepare",
    "abandon",
    "settle",
    "Publication.manifest",
    "confirmPublication",
  ],
  diagnostics: [
    "BoundOutputAuthorityConflict",
    "PublicationRequired",
    "ResourceMarkerWrongDirection",
    "DefectCannotCarryOutputs",
    "ResourcePublicationRefused",
  ],
  beats: [],
  exercises: [],
  opening: [
    "Suppose `IssueToken` writes the token straight to a visible store. If the process crashes before the state machine records the result, someone can already use the token. On recovery, Motive can still see `IssueToken` running and issue the token again.",
    "With `Resource.Output`, the handler returns **material** to a provider. The provider stages it privately and returns a **key**. Once the state machine commits the list of keys, called the **manifest**, the provider owes publication.",
  ],
  proseSections: [
    {
      id: "material-and-keys",
      heading: "What the handler returns",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In `Session`, the `Issuing` state mounts `EvidenceStore` and invokes `IssueToken`. The handler returns the signed token in `evidence` and a second copy in `audit` by default.",
        },
        {
          _tag: "Code",
          filename: "token.ts",
          language: "ts",
          code: token,
          excerpt: excerpt(token, "export const TokenEvidence", "const rules"),
          foldLabel: "Full state machine",
        },
        {
          _tag: "Table",
          headers: ["Where you read evidence", "What you get"],
          rows: [
            [
              "Handler · `Resource.HandlerSchemaOf`",
              'The material is `{ rawToken: "signed-payload" }`. If you omit `material`, it defaults to `resource`.',
            ],
            [
              "Checkpoint · `Resource.DurableSchemaOf`",
              'The same field holds a string. Once publication finishes, `event.value.evidence` in `IssueToken.Done` is `"evidence-1"`.',
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Even without an explicit `error` schema, `IssueToken.Error` can receive `PreparationFailed` or `Resource.PublicationRefused(TokenEvidence)`. The latter tells you whether the request was `Unauthorized` or the provider was `Closed`.",
        },
      ],
    },
    {
      id: "publish-token",
      heading: "From private staging to Done",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Prepare both outputs, then commit the manifest. Settle `evidence` and look at `IssueToken` before you settle `audit`. What’s it still waiting for?",
        },
        bench,
        {
          _tag: "Paragraph",
          text: "The lab runs the Activity and provider in memory. It pauses before commit and lets you deliver each settlement. The scan counts the `rawToken` field and the sample token strings in the serialized state machine data. An ordinary field or a log can still leak whatever you copy into it.",
        },
      ],
    },
    {
      id: "output-boundary",
      heading: "Before and after the manifest commit",
      blocks: [
        {
          _tag: "Paragraph",
          text: "For each output, Motive calls `prepare` with the material, path and grant. Your provider stages the bytes under `(grant.id, path)` and returns a key. Motive checks that key against the schema and encodes it with the provider’s codec.",
        },
        {
          _tag: "Paragraph",
          text: "**Before commit**, only the provider knows what it staged. If the attempt fails or gets cancelled, Motive calls `abandon` once for the grant.",
        },
        {
          _tag: "Paragraph",
          text: '**At commit**, Motive saves the outcome with its keys and the manifest. The same step moves the Activity from `Running` to `Publishing`, releases any input grants and schedules a call to `settle` with `_tag: "Publish"` for each path.',
        },
        {
          _tag: "Paragraph",
          text: "**After commit**, recovery repeats `settle` for each unconfirmed path. If the handler returned an empty collection such as `{ created: [] }`, there are no paths to publish. Motive delivers the result without calling `prepare`, `abandon` or `settle`.",
        },
      ],
    },
    {
      id: "beat-2",
      heading: "Why abandon gets no keys",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Try [Before commit](#publication-failure) in the lab. Motive visits the fields in key order, so `audit` stages first. Now let `prepare` fail on `evidence`. The store has a staged row, but the state machine never got a complete list of keys. What could it ask the store to delete?",
        },
        {
          _tag: "Paragraph",
          text: "Both calls used the same `grant.id`. Motive asks that provider to abandon the attempt in one call, with no key and an empty `path`. The provider clears every staged path on that grant.",
        },
        {
          _tag: "Code",
          filename: "store.ts",
          language: "ts",
          code: store,
          excerpt: excerpt(store, "abandon:", "    settle:"),
          foldLabel: "Full provider",
        },
        {
          _tag: "Paragraph",
          text: "Motive can now deliver `PreparationFailed` to `IssueToken.Error` or retry with a fresh grant. It never tries to prepare the preparation error. If the process crashes before commit, Motive can repeat `prepare` with the same grant and path. Reuse the staged row on a repeat call. Sending `Leave` after recovery cancels the attempt and triggers `abandon`.",
        },
      ],
    },
    {
      id: "same-key",
      heading: "What if both paths have the same key?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In [Happy path](#publication-success), keep **Keys: Same** and confirm `evidence` twice. Motive matches each reply by provider, path and key. The second reply for `evidence` is a `Duplicate`. Even though `audit` has the same key, `IssueToken` stays in `Publishing` until the store confirms `audit` too.",
        },
        {
          _tag: "Paragraph",
          text: "The state machine can still take other events. Two independent providers can make their results visible at different times. If both artifacts must appear together, publish one composite Resource in a single store transaction.",
        },
        {
          _tag: "Paragraph",
          text: "Inspect the [two output fields in the Playground](/playground?example=durable-publication-with-resource-output-02). All three legacy Playground helpers delete only the supplied path on `abandon`. Motive passes `path: []`, so cancellation leaves staged rows behind. For production cleanup, follow [store.ts](#beat-2) and clear every path on the grant.",
        },
      ],
    },
    {
      id: "beat-1",
      heading: "When a rejection needs a receipt",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Suppose a denial needs a signed receipt of its own. In [Error or defect](#publication-error), prepare the rejection. The paths are now relative to the Effect `Cause`. Both `["cause", 0, "rejection"]` and `["cause", 0, "audit"]` belong to the first failure reason. Each additional `Fail` keeps its own index.',
        },
        {
          _tag: "Paragraph",
          text: "After both paths confirm, `IssueToken.Error` can read `event.error.rejection` as a key. If a `.retry(...)` policy selected this failure, Motive finishes publishing the error outputs first, then enters `Retrying` with the committed deadline.",
        },
        {
          _tag: "Paragraph",
          text: "Now reset and throw a defect with `Effect.die`. Even with a `Fail` in the same cause, Motive skips preparation and redacts the output-bearing failure before routing `IssueToken.Defect`. Pairing a defect with output keys gives `DefectCannotCarryOutputs`.",
        },
        {
          _tag: "Paragraph",
          text: "Try the [single rejection receipt in the Playground](/playground?example=durable-publication-with-resource-output-01). Its `abandon` deletes only one path. Use [store.ts](#beat-2) for grant-wide cleanup.",
        },
      ],
    },
    {
      id: "beat-3",
      heading: "What if the reply gets lost?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In [Lost reply](#publication-lost), settle `evidence` and drop the reply. The token is already visible. The checkpoint still says `Publishing`. Recovery replays the very same settlement, with the same `commit.id` and `order`. It skips the handler, `prepare` and `abandon`.",
        },
        {
          _tag: "Paragraph",
          text: "Save the commit ID with the write in one transaction. When you see that ID again, return success without writing a second copy. The state machine can now count the confirmation.",
        },
        {
          _tag: "Paragraph",
          text: "An older decision can still arrive after a newer one with a different ID. If your store overwrites values or reuses deleted keys, check the provider’s increasing `order` with [Resource.orderedSettlement](/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order).",
        },
      ],
    },
    {
      id: "owner-exit",
      heading: "Leaving while audit is still due",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Try [Owner exit](#publication-leave) in the lab. Confirm `evidence`, then send `Leave`. The state machine moves to `Closed`, the provider closes to new requests and `IssueToken` retires. Who still owes the audit record?",
        },
        {
          _tag: "Paragraph",
          text: "The store does. Finish the last settlement. The store publishes `audit`, but the late reply is `Stale`. There’s no `Issuing` left to receive `Done`. Interrupting the instance also leaves committed publication due.",
        },
        {
          _tag: "Paragraph",
          text: "Send [Leave in the Playground](/playground?example=durable-publication-with-resource-output-03) to inspect the change of state. Its `abandon` deletes only one path, so staged rows survive cancellation. Follow [store.ts](#beat-2) to clear the whole grant.",
        },
      ],
    },
    {
      id: "manual-publication",
      heading: "Testing a crash with Simulator",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'Pass `publication: "manual"` to pause at the committed manifest. In the simulator, `resolve` and `reject` take durable keys and skip provider I/O. You can fork after the first confirmation and try a crash or an exit with exactly the same pending path.',
        },
        { _tag: "Code", filename: "simulate.ts", language: "ts", code: simulate },
        {
          _tag: "Paragraph",
          text: "After `crash()`, only the outstanding path remains in `pendingPublications`. Confirm it and inspect `done.snapshot` to see what `Issuing` received.",
        },
      ],
    },
  ],
})

export const outputs: PublishedLesson = {
  lesson,
  examples: [
    {
      title: "Publish a Resource.Output on a modeled error",
      summary: "Inspect evidence on success and rejection on failure.",
      chart: single,
      sourceCode: sources.output01,
    },
    {
      title: "Abandon before commit vs. confirm each path after commit",
      summary: "Inspect the two output fields on the same provider.",
      chart: pair,
      sourceCode: sources.output02,
    },
    {
      title: "Deduplicate a replayed settle() after a lost reply",
      summary: "Send Leave while Issuing is active to close the provider.",
      chart: session,
      sourceCode: sources.output03,
    },
  ].map((example, index) => ({
    ...example,
    summary:
      example.summary +
      " This legacy helper deletes only one path on abandon. Motive passes an empty path, so staged rows remain. For production cleanup, clear the whole grant as in the lesson’s store.ts.",
    id: prefix + "-0" + (index + 1),
    lessonId: lesson.id,
    lessonAnchor: "beat-" + (index + 1),
    title: lesson.title + " · " + example.title,
    filename: prefix + ".ts",
    mode: "browser",
  })),
}
