import { Simulator } from "@radiantops/motive"
import { ResourceProtocol } from "@radiantops/motive/driver"
import { Cause, Deferred, Effect, Exit, Fiber, Option, Result, Schema } from "effect"
import { defineLesson, demonstration, excerpt } from "./authoring.js"
import { Cancel, Counted, ReadDraft, chart, count, draftHooks, type DraftCall } from "./charts/draft.js"
import { Publish, Revision, RevisionChart } from "./charts/publication.js"
import { action, evidence, experiment, readout, valueOf } from "./runtime.js"
import { sources } from "./sources/resources.js"

interface Reading {
  readonly run: Simulator.Simulator<typeof chart>
  readonly calls: readonly DraftCall[]
  readonly finish?: (cancel: boolean) => Reading
}

function describe(call: DraftCall) {
  switch (call._tag) {
    case "acquire":
      return call._tag
    case "release":
      return `release (${call.characters} characters)`
    case "releaseGrant":
      return `releaseGrant (${call.disposition})`
  }
}

// A Simulator plans work but never calls a provider. Exercise the actual local
// hooks against its claim, then apply the Release intent from its decision.
function read({ run, finish }: Reading, id: string): Reading {
  if (finish) return finish(id === "cancel")
  const claim = run.snapshot.activities[0]?.claims?.[0]
  const provider = claim && run.snapshot.facets.providers[claim.provider]
  if (!claim || !provider) throw new Error("No draft grant")
  const request = {
    ...ResourceProtocol.acquisition(provider, claim),
    provenance: { _tag: "ExternalAdmission" as const, admissionId: claim.owner },
    key: Schema.decodeUnknownSync(Schema.NonEmptyString)(claim.key),
    profile: undefined,
  }
  const calls: DraftCall[] = []
  const files = new Map<string, string>()
  if (id !== "missing") files.set("draft-42", "One short draft")
  const hooks = draftHooks(files, (call) => calls.push(call))
  // Only the learner can resume the handler. The value stays inside the
  // acquired scope while the simulator still owns the admitted grant.
  const resume = Deferred.makeUnsafe<void>()
  const fiber = Effect.runFork(
    Effect.acquireUseRelease(
      hooks.acquire(request),
      (value) => Effect.andThen(Deferred.await(resume), () => count(value)),
      (value, exit) => hooks.release({ ...request, value, exit }),
    ),
  )
  const settle = (cancel: boolean): Reading => {
    const cancelled = cancel ? run.send(Cancel.make({})) : undefined
    if (cancelled) Effect.runSync(Fiber.interrupt(fiber))
    else Effect.runSync(Deferred.succeed(resume, undefined))
    const result = Effect.runSync(Fiber.await(fiber))
    const operation =
      cancelled ??
      (Exit.isSuccess(result)
        ? run.resolve<typeof ReadDraft>(ReadDraft, result.value)
        : run.reject<typeof ReadDraft>(ReadDraft, result.cause))
    const next = Result.getOrThrow(operation)
    const decision = next.trace.at(-1)?.step
    if (!decision?.committed) throw new Error("Expected a committed draft outcome")
    for (const [index, intent] of decision.plan.entries()) {
      if (intent._tag !== "Release" || intent.acquisition.grant.id !== claim.grant.id) continue
      Effect.runSync(
        hooks.releaseGrant({
          ...request,
          disposition: intent.disposition,
          commit: ResourceProtocol.commit(next.snapshot, next.snapshot.seq, index),
        }),
      )
    }
    return { run: next, calls }
  }
  return fiber.pollUnsafe() ? settle(false) : { run, calls, finish: settle }
}

const readRuntime = experiment<Reading>(
  () => ({ run: Effect.runSync(Simulator.make(chart)), calls: [] }),
  ({ run, calls, finish }) => {
    const claim = run.snapshot.activities[0]?.claims?.[0]
    const release = run.trace.at(-1)?.step?.plan.find((item) => item._tag === "Release")
    const grant = calls.find((call) => call._tag === "releaseGrant")
    const local = calls.find((call) => call._tag === "release")
    const active = !!finish
    return evidence(
      run,
      [
        active
          ? action("resolve", "Complete read", "resolve")
          : action("start", "Start read", "send", !!claim),
        action("cancel", "Cancel read", "send", active),
        action("missing", "Missing file", "reject", !!claim && !active),
      ],
      [
        readout(
          "DraftFile key",
          Schema.decodeUnknownSync(Schema.NonEmptyString)(claim?.key ?? release?.acquisition.key ?? "None"),
        ),
        readout(
          "Local handle",
          active ? "Acquired" : local ? "Released" : "Absent",
          active ? "active" : "neutral",
        ),
        readout("Durable grant", grant ? "Closed" : "Open"),
        readout("Release exit", local?.exit ?? "None"),
        readout("Grant commit", grant ? "#" + grant.commit.seq + " · " + grant.disposition : "Pending"),
        readout("Provider calls", calls.map(describe).join(" → ") || "Awaiting read"),
        readout("Local releases", local ? 1 : 0),
        readout("releaseGrant disposition", grant?.disposition ?? "Pending"),
        readout("chart.resourceRequirements", chart.resourceRequirements.length, "ok"),
        readout(
          "snapshot.at(Counted)",
          Option.match(run.snapshot.at(Counted), {
            onNone: () => "None",
            onSome: (state) => String(state.value),
          }),
        ),
      ],
      { resolve: "ReadDraft.Done", reject: "ReadDraft.Error" },
    )
  },
  read,
  ({ finish }) => finish?.(true),
)

function publish(run: Simulator.Simulator<typeof RevisionChart>, id: string) {
  const op =
    id === "success"
      ? run.resolve(Publish, { document: "revision-1" })
      : run.reject(Publish, Cause.fail({ rejection: "refusal-1" }))
  return Result.getOrThrow(op)
}

const publishRuntime = experiment(
  () => Effect.runSync(Simulator.make(RevisionChart)),
  (run) => {
    const active = run.snapshot.activities.some((a) => a.status === "Running")
    const revision = Option.getOrThrow(run.snapshot.at(Revision))
    return evidence(
      run,
      [
        action("success", "Publish revision", "resolve", active),
        action("error", "Publish rejection", "reject", active),
      ],
      [
        readout("Revision.key", revision.key ?? "None", revision.key ? "ok" : "neutral"),
        readout("Publication confirmations", run.trace.filter((t) => t.op === "Published").length),
      ],
      { resolve: "Publish.Done", reject: "Publish.Error" },
    )
  },
  publish,
)

const draft = { ...demonstration(chart, readRuntime), program: sources.draft }
export const resources = defineLesson({
  id: "resource-boundaries/scoped-acquisition-and-release",
  title: "Scoped Acquisition & Release",
  examplePrefix: "draft",
  companionScenario: "send",
  deck: "Separate an in-memory file handle from its durable grant so crash recovery can clean up safely.",
  summary:
    "Read a draft, cancel mid-read, or simulate a missing file to compare local Effect finalizers against durable grant release.",
  keywords: ["Resource", "external value", "grant", "provider", "scope", "settlement", "draft"],
  symbols: [
    "Resource.make",
    "DraftFile.Input",
    "Resource.Output",
    "provide",
    "chart.resourceRequirements",
    "acquire",
    "release",
    "releaseGrant",
  ],
  diagnostics: ["ResourceRequirementsNotClosed", "WorkOutcomeNeedsHandler"],
  boundaryCards: [
    {
      title: "Two lifecycles per attempt",
      columns: [
        {
          title: "Process-local scope",
          items: [
            "acquire → handler → release",
            "The provider opens the handle and an Effect scope closes it when the handler succeeds, fails, or is interrupted.",
          ],
        },
        {
          title: "Durable grant",
          items: [
            "grant admitted → releaseGrant",
            "The committed grant tracks the attempt across crashes so recovery still runs `releaseGrant` even if the process dies.",
          ],
        },
      ],
      caption:
        "A crash can skip local cleanup, but recovery still delivers `releaseGrant` to the provider.",
    },
  ],
  applicationsHeading: "Settlement ordering",
  applications: [
    {
      eyebrow: "Late deliveries",
      title: "Ordering out-of-order settlements",
      body: "A delayed `settle` call can erase a republished key or overwrite a newer receipt. Store `order` alongside mutable rows and apply updates only when the incoming `order` is higher.",
      href: "/docs/capacity-and-settlement/expiration-and-acknowledgement#settlement-order",
    },
  ],
  beats: [
    {
      ...draft,
      source: excerpt(sources.draft, "import", "// The provider"),
      focus: ["Resource.make", "DraftFile.Input", "provide(DraftFiles)", "chart.resourceRequirements"],
      title: "Request a resource by key",
      body: "`DraftFile.acquire` stores only a serializable key in durable state; the Activity receives the live value in memory after admission. Providing `DraftFiles` on the parent leaves zero open resource requirements.",
    },
    {
      ...draft,
      source: excerpt(sources.draft, "// The provider"),
      focus: ["acquire:", "release:", "releaseGrant:"],
      title: "Close the local handle and the durable grant",
      body: "Run the provider hooks against the simulator’s grant. Both a normal read and a cancellation call `release` with the local value, while `releaseGrant` receives the outcome from the committed step.",
      note: "Try `Missing file`: acquisition fails before any handle opens, so `release` never runs, while `releaseGrant` still closes the grant.",
    },
    {
      ...demonstration(RevisionChart, publishRuntime),
      source: sources.publication,
      focus: ["success: Schema.Struct", "error: Schema.Struct", "on(Publish.Error)"],
      title: "Stage outputs on both success and error",
      body: "`Resource.Output` works on both success and modeled error paths. Whether the handler returns a document key or a rejection key, the provider stages and confirms it before the state reads it.",
      note: "The simulator confirms publication automatically. On a durable host, bind `prepare`, `abandon`, and `settle`.",
      filename: "revision.ts",
    },
  ],
  proseSections: [
    {
      id: "recovering-a-grant",
      heading: "Recovering after a process crash",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A replacement worker can reacquire a committed grant using its grant and commit IDs to deduplicate cleanup. Retries receive a fresh attempt. Neither `release` nor `releaseGrant` authorizes deleting the source file.",
        },
      ],
    },
    {
      id: "when-a-resource-belongs-in-the-chart",
      heading: "Keys, live values, and staged output material",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Use a `Resource` when the lifetime, capacity, or disposal of something outside the chart depends on a committed decision. An Activity handler returns before the outcome commits. The handler alone cannot tell whether it’s safe to erase a submission.",
        },
        {
          _tag: "Paragraph",
          text: "The example uses `Submission` for private text and `Transcript` for published revisions. Each resource separates the durable key from the values a handler uses.",
        },
        {
          _tag: "List",
          items: [
            {
              lead: "`key`",
              detail:
                "The chart saves this handle in state and in claims. Keep the private text out of keys, errors, and evidence.",
            },
            {
              lead: "`resource`",
              detail:
                "The provider’s `acquire` hook supplies a live value to the handler. A scoped `release` closes the local handle after the attempt.",
            },
            {
              lead: "`material`",
              detail:
                "For a `Resource.Output` field, the handler returns material. The provider stages it in `prepare` and returns a key. Once the chart commits the key, `settle` publishes the result.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "send-resources.ts",
          language: "ts",
          caption:
            "`Write` receives text through `Submission.Input` and returns an append through `Transcript.Output`.",
          code: `import { Activity, Resource } from "@radiantops/motive"
import { Schema } from "effect"

const Unreadable = Schema.TaggedStruct("Unreadable", {
  key: Schema.String,
})
const Conflict = Schema.TaggedStruct("Conflict", {
  at: Schema.Int,
})

export const Submission = Resource.make("Submission", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
  acquisitionError: Unreadable,
})
  .attenuate({
    scope: Schema.Struct({
      prefix: Schema.NonEmptyString,
    }),
    allows: ({ claim, scope }) =>
      claim.key.startsWith(scope.prefix),
    narrows: ({ parent, child }) =>
      child.prefix.startsWith(parent.prefix),
  })
  .pipe(
    Resource.eraseOnAcknowledged(
      Schema.Struct({
        editId: Schema.String,
        messageId: Schema.String,
      }),
    ),
  )

export const Transcript = Resource.make("Transcript", {
  key: Schema.Int,
  resource: Schema.Struct({
    paragraphs: Schema.Array(Schema.String),
  }),
  material: Schema.Struct({
    append: Schema.String,
    base: Schema.Int,
  }),
  preparationError: Conflict,
})

export const Write = Activity.make("Write", {
  input: Schema.Struct({
    text: Submission.Input,
    base: Schema.Int,
    editId: Schema.NonEmptyString,
  }),
  success: Schema.Struct({
    head: Transcript.Output,
  }),
})`,
        },
      ],
    },
    {
      id: "publication-and-erasure",
      heading: "Crash-safe publication and authorized erasure",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When `Write` returns an append, `Transcript` stages a revision under a stable key. If the runner crashes before commit, recovery can retry or abandon the staged revision. Once the chart commits that key, the provider still publishes it even if the caller disconnects or the runner restarts.",
        },
        {
          _tag: "Paragraph",
          text: "Once the provider confirms publication, the live attempt can deliver `Write.Done`. The rule advances the transcript head and calls `.acknowledge(Submission, ...)` in the same step, naming the exact pending submission so publishing one message cannot erase a newer draft.",
        },
        {
          _tag: "Code",
          filename: "acknowledge-step.ts",
          caption:
            "Completion rule inside `Sending` that advances the head and acknowledges only the published submission.",
          language: "ts",
          code: `on(Write.Done, Ready)
  .acknowledge(Submission, ({ state, meta }) => ({
    key: state.pending.submission,
    evidence: {
      editId: state.pending.editId,
      messageId: meta.messageId,
    },
  }))
  .update(Send, ({ event, target }) => ({
    head: event.value.head,
    queue: target.queue.slice(1),
  }))`,
        },
        {
          _tag: "Callout",
          tone: "warning",
          title: "Acquisition and release never authorize erasure",
          text: "Running `release` only closes a local handle. A provider needs a committed `Consume`, `Acknowledge`, or `Expire` decision to erase staged material.",
        },
      ],
    },
    {
      id: "retrying-a-delivery",
      heading: "Retrying delivery of a published report",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Suppose a report should disappear after delivery. The provider’s `prepare` stages the text and returns a key. Once the key commits, `settle` receives `Publish`. Only after publication does `Generate.Done` hand the key to `Sending`.",
        },
        {
          _tag: "Code",
          filename: "report-delivery.ts",
          language: "ts",
          code: `import { Activity, Resource, Retry, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Report = Resource.make("Report", {
  key: Schema.String,
  resource: Schema.String,
}).pipe(Resource.consumeOnSuccess)
const Generate = Activity.make("Generate", {
  success: Schema.Struct({ report: Report.Output }),
})
const Deliver = Activity.make("Deliver", {
  input: Schema.Struct({ text: Report.Input.pipe(Resource.wait) }),
  success: Schema.Void,
  error: Schema.Literal("Offline"),
})
const Again = Retry.make("Again")
const rules = Rules.of<typeof Delivery>()
class Delivery extends State.Compound<Delivery>()("Delivery") {
  static states = States.make(() => [Generating, Sending, Sent, Failed])
  static rules = rules(this, ({ provide }) => [provide(Report, { exclusive: true })])
}
class Generating extends State.Atomic<Generating>()("Generating") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Generate),
    on(Generate.Done, Sending, ({ event }) => ({ key: event.value.report })),
    on(Generate.Error, Failed),
  ])
}
class Sending extends State.Atomic<Sending>()("Sending", { key: Schema.String }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Deliver, ({ state }) => ({ text: Report.acquire(state.key) })).retry(Again),
    on(Deliver.Done, Sent),
    on(Deliver.Error, Failed),
  ])
}
class Sent extends State.Done<Sent>()("Sent") {}
class Failed extends State.Error<Failed>()("Failed") {}
export const DeliveryChart = Statechart.make(Delivery)`,
        },
        {
          _tag: "Paragraph",
          text: "Bind `Again` to retry `Offline` once. If another attempt holds that key, `Resource.wait` queues the claim. On admission the handler gets the report text. A failed attempt releases its grant and leaves the report intact. The retry acquires a fresh grant for the same key, so it skips generation and publication. Only success commits `Consume`. If deletion needs a separate receipt, use the acknowledgement policy above instead.",
        },
      ],
    },
    {
      id: "admission-fairness-and-attenuation",
      heading: "Capacity limits, scheduling policies, and narrowed child scopes",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Mount a provider with `provide(R, { capacity, discipline, exclusive })`. A claim that does not wait receives `Busy` if its permits or its key are taken, or if a request before it is still waiting for its own. Use `R.Input.pipe(Resource.wait)` to queue a claim. At zero capacity the queue pauses. Classified resources can use `fifo`, `strictPriority`, `boundedPriority`, or `weightedFair` scheduling.",
        },
        {
          _tag: "Paragraph",
          text: "`weightedFair` shares permits across classes. `boundedPriority` limits how often a higher class can overtake a waiter. Both govern who runs next when capacity opens. Ten permits can serve hundreds of fast requests per second. Use a separate rate limiter to cap starts at ten per second.",
        },
        {
          _tag: "Paragraph",
          text: "Give each reader a separate prefix at spawn. The `legal` member can claim `thread-42/legal/edit-1`. A claim for `thread-42/editorial/edit-1` fails with `ResourceUnavailable` and reason `Unauthorized`. The policy checks each claim with `allows` and each further delegation with `narrows`.",
        },
        {
          _tag: "Code",
          filename: "reader.ts",
          language: "ts",
          caption:
            "The child contract needs only `Submission.Input`. Bind a matching reader implementation before starting the parent.",
          code: `import { Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
import { Submission } from "./send-resources.js"

const Reader = Statechart.contract({
  name: "Reader",
  input: Schema.Struct({ thread: Schema.String }),
  resources: [Submission.Input],
  output: Schema.Never,
  error: Schema.Never,
})
const Readers = Reader.each("Readers")

const rules = Rules.of<typeof Thread>()
class Thread extends State.Atomic<Thread>()("Thread") {
  static rules = rules(this, ({ provide, spawn }) => [
    provide(Submission),
    spawn(Readers, () => ({
      legal: { thread: "thread-42" },
      editorial: { thread: "thread-42" },
    })).attenuate(Submission, ({ member }) => ({
      prefix: member.input.thread + "/" + member.key + "/",
    })),
  ])
}

export const ThreadChart = Statechart.make(Thread)`,
        },
        {
          _tag: "Paragraph",
          text: 'When a child needs a named pool, declare `const Inbox = Submission.slot("Inbox")`, use `invoke(Write, input).using(Inbox)`, and bind the slot at the spawn site. Apply the policy to that slot with `.attenuate(Child.Inbox, scopeQuery)`.',
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-2",
      prompt: "Cancel a read after acquisition.",
      expected: "The local release runs and the grant disposition is `Cancelled`.",
      check: (s) =>
        valueOf(s, "Release exit") === "Interrupted" &&
        valueOf(s, "releaseGrant disposition") === "Cancelled" &&
        valueOf(s, "Grant commit") === "#" + s.seq + " · Cancelled",
    },
    {
      beatId: "beat-3",
      prompt: "Record the rejection key from a failed publication.",
      expected: "The modeled failure stores `refusal-1` on `Revision.key`.",
      check: (s) => valueOf(s, "Revision.key") === "refusal-1",
    },
  ],
})
