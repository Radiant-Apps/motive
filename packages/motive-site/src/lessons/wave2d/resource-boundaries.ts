import { attemptLifetimesCutaway, boundaryCrossingPlate } from "../../demos/resource-boundaries/plates.js"
import { defineLesson, type PublishedLesson } from "../authoring.js"

const resourcesCode = `import { Activity, Resource } from "@radiantops/motive"
import { Schema } from "effect"

export const Evidence = Schema.Struct({
  revision: Schema.NonEmptyString,
})

export const SubmissionMissing = Schema.TaggedStruct("SubmissionMissing", {
  key: Schema.NonEmptyString,
})

export const RevisionUnreadable = Schema.TaggedStruct("RevisionUnreadable", {
  head: Schema.NonEmptyString,
})

export const RevisionConflict = Schema.TaggedStruct("RevisionConflict", {
  expectedHead: Schema.NonEmptyString,
})

export const Revision = Schema.Struct({
  head: Schema.NonEmptyString,
  body: Schema.String,
})

export const AppendMaterial = Schema.Struct({
  parentHead: Schema.NonEmptyString,
  text: Schema.String,
})

export const Submission = Resource.make("Submission", {
  key: Schema.NonEmptyString,
  resource: Schema.NonEmptyString,
  acquisitionError: SubmissionMissing,
}).pipe(Resource.eraseOnAcknowledged(Evidence))

export const Transcript = Resource.make("Transcript", {
  key: Schema.NonEmptyString,
  resource: Revision,
  material: AppendMaterial,
  acquisitionError: RevisionUnreadable,
  preparationError: RevisionConflict,
})

export const AppendRevision = Activity.make("AppendRevision", {
  input: Schema.Struct({
    parentHead: Schema.NonEmptyString,
    text: Submission.Input,
  }),
  success: Schema.Struct({
    head: Transcript.Output,
  }),
})`

const threadCode = `import { Query, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"
import { AppendRevision, Submission, Transcript } from "./resources.js"

export const Submit = Schema.TaggedStruct("Submit", {
  submissionKey: Schema.NonEmptyString,
})

export const RetryAppend = Schema.TaggedStruct("RetryAppend", {})

const rules = Rules.of<typeof Thread>()

export class Thread extends State.Compound<Thread>()("Thread", {
  head: Schema.NonEmptyString,
  queue: Schema.Array(Schema.NonEmptyString),
}) {
  static states = States.make(() => [Idle, Appending, Blocked])
  static rules = rules(this, ({ on, provide }) => [
    provide(Submission),
    provide(Transcript, { exclusive: true }),
    on(Submit).update(Thread, ({ target, event }) => ({
      queue: [...target.queue, event.submissionKey],
    })),
  ])
}

class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ always }) => [
    always(
      Appending,
      Query.gen(function* () {
        return { pendingKey: (yield* Thread).queue[0]! }
      }),
    ).when(
      Query.gen(function* () {
        return (yield* Thread).queue.length > 0
      }),
    ),
  ])
}

class Appending extends State.Atomic<Appending>()("Appending", {
  pendingKey: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ entry, invoke, on }) => [
    entry().update(Thread, ({ target }) => ({
      queue: target.queue.slice(1),
    })),
    invoke(
      AppendRevision,
      Query.gen(function* () {
        return {
          parentHead: (yield* Thread).head,
          text: Submission.acquire((yield* Appending).pendingKey),
        }
      }),
    ),
    on(AppendRevision.Done, Idle)
      .update(Thread, ({ event }) => ({ head: event.value.head }))
      .acknowledge(Submission, ({ state, event }) => ({
        key: state.pendingKey,
        evidence: { revision: event.value.head },
      })),
    on(AppendRevision.Error, Blocked, ({ state, event }) => ({
      pendingKey: state.pendingKey,
      reason: event.error._tag,
    })),
  ])
}

class Blocked extends State.Atomic<Blocked>()("Blocked", {
  pendingKey: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
}) {
  static rules = rules(this, ({ on }) => [
    on(RetryAppend, Idle).update(Thread, ({ state, target }) => ({
      queue: [state.pendingKey, ...target.queue],
    })),
  ])
}

export const ThreadChart = Statechart.make(Thread, {
  input: Schema.Struct({ head: Schema.NonEmptyString }),
  accepts: [Submit, RetryAppend],
  init: ({ input }) => [new Thread({ head: input.head, queue: [] })],
})`

const providersCode = `import { Resource, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
import {
  AppendRevision,
  Submission,
  SubmissionMissing,
  Transcript,
} from "./resources.js"
import { ThreadChart } from "./thread.js"

const stagedSubmissions = new Map<string, string>()
const stagedRevisions = new Map<string, { readonly head: string; readonly body: string }>()
const revisionCells = new Map<string, Resource.SettlementCell<{ readonly head: string; readonly body: string }>>()

const SubmissionLayer = Submission.toLayer(
  Submission.of({
    acquire: ({ key }) =>
      Effect.suspend(() => {
        const text = stagedSubmissions.get(key)
        return text !== undefined
          ? Effect.succeed(text)
          : Effect.fail(SubmissionMissing.make({ key }))
      }),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
    settle: ({ _tag, key }) =>
      Effect.sync(() => {
        if (_tag === "Acknowledge") stagedSubmissions.delete(key)
      }),
  }),
)

const TranscriptLayer = Transcript.toLayer(
  Transcript.of({
    prepare: ({ grant, material }) =>
      Effect.sync(() => {
        const head = \`rev-\${grant.arming}-\${grant.attempt}\`
        stagedRevisions.set(grant.id, {
          head,
          body: \`\${material.parentHead}\\n\${material.text}\`,
        })
        return head
      }),
    abandon: ({ grant }) =>
      Effect.sync(() => {
        stagedRevisions.delete(grant.id)
      }),
    settle: (operation) =>
      Effect.sync(() => {
        const next = Resource.orderedSettlement(
          revisionCells.get(operation.key),
          operation,
          () => stagedRevisions.get(operation.grant.id)!,
        )
        revisionCells.set(operation.key, next)
        if (operation._tag === "Publish") stagedRevisions.delete(operation.grant.id)
      }),
  }),
)

export const ThreadLive = ThreadChart.toLayer({
  activities: {
    AppendRevision: AppendRevision.of(({ input }) =>
      Effect.succeed({
        head: { parentHead: input.parentHead, text: input.text },
      }),
    ),
  },
}).pipe(
  Layer.provideMerge(SubmissionLayer),
  Layer.provideMerge(TranscriptLayer),
  Layer.provideMerge(StatechartEngine.layerMemory),
)`

const authorityCode = `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const ScopedSubmission = Resource.make("ScopedSubmission", {
  key: Schema.NonEmptyString,
  resource: Schema.NonEmptyString,
}).attenuate({
  scope: Schema.NonEmptyString,
  allows: ({ scope, claim }) => claim.key.startsWith(scope),
  narrows: ({ parent, child }) => child.startsWith(parent),
})

const FastPool = Resource.make("ModelClient", {
  key: Schema.NonEmptyString,
  resource: Schema.NonEmptyString,
})

const FastSite = FastPool.as("Fast")
const PoolSlot = FastPool.slot("Pool")

const Summarize = Activity.make("Summarize", {
  input: Schema.Struct({
    draft: ScopedSubmission.Input,
    client: FastPool.Input,
  }),
  success: Schema.Struct({ summary: Schema.NonEmptyString }),
})

const workerRules = Rules.of<typeof Worker>()

class Worker extends State.Compound<Worker>()("Worker", {
  key: Schema.NonEmptyString,
}) {
  static states = States.make(() => [Working, Finished])
  static rules = workerRules(this, ({ invoke, on }) => [
    invoke(Summarize, ({ state }) => ({
      draft: ScopedSubmission.acquire(state.key),
      client: FastPool.acquire("default"),
    })).using(PoolSlot),
    on(Summarize.Done, Finished, ({ event }) => event.value),
    on(Summarize.Error, Finished, () => ({ summary: "failed" })),
  ])
}

class Working extends State.Atomic<Working>()("Working") {}
class Finished extends State.Done<Finished>()(
  "Finished",
  Schema.Struct({ summary: Schema.NonEmptyString }),
) {}

const WorkerChart = Statechart.make(Worker, {
  input: Schema.Struct({ key: Schema.NonEmptyString }),
  init: ({ input }) => [new Worker(input)],
})

const hostRules = Rules.of<typeof Host>()

class Host extends State.Atomic<Host>()("Host", {
  prefix: Schema.NonEmptyString,
  key: Schema.NonEmptyString,
}) {
  static rules = hostRules(this, ({ on, provide, spawn }) => [
    provide(ScopedSubmission),
    provide(FastSite, { capacity: 4 }),
    spawn(WorkerChart, ({ state }) => ({ key: state.key }))
      .bind(WorkerChart.Pool, FastSite)
      .attenuate(ScopedSubmission, ({ state }) => state.prefix),
    on(WorkerChart.Done),
  ])
}

// Cross-root sharing: authorize on an independent provider chart and route a slot on the consumer.
const poolRules = Rules.of<typeof Pool>()

class Pool extends State.Atomic<Pool>()("Pool") {
  static rules = poolRules(this, ({ provide }) => [
    provide(FastSite, { capacity: 4 }),
  ])
}

const PoolChart = Statechart.make(Pool)
const SharedFast = PoolChart.resource(FastSite)

const RunPrompt = Activity.make("RunPrompt", {
  input: Schema.Struct({ client: FastPool.Input }),
  success: Schema.Struct({ text: Schema.NonEmptyString }),
})

const remoteRules = Rules.of<typeof RemoteWorker>()

class RemoteWorker extends State.Compound<RemoteWorker>()("RemoteWorker") {
  static states = States.make(() => [Running, Complete])
  static rules = remoteRules(this, ({ invoke, on }) => [
    invoke(RunPrompt, () => ({ client: FastPool.acquire("default") })).using(PoolSlot),
    on(RunPrompt.Done, Complete, ({ event }) => event.value),
    on(RunPrompt.Error, Complete, () => ({ text: "unavailable" })),
  ])
}

class Running extends State.Atomic<Running>()("Running") {}
class Complete extends State.Done<Complete>()(
  "Complete",
  Schema.Struct({ text: Schema.NonEmptyString }),
) {}

const RemoteWorkerChart = Statechart.make(RemoteWorker)

export const SharedProviderLayer = PoolChart.toLayer(undefined, {
  access: [
    SharedFast.authorize({
      input: ({ claimant, permits }) => claimant.chartName === "RemoteWorker" && permits <= 2,
    }),
  ],
})

export const SharedConsumerLayer = RemoteWorkerChart.toLayer(
  {
    activities: {
      RunPrompt: RunPrompt.of(({ input }) => Effect.succeed({ text: input.client })),
    },
  },
  {
    slots: { Pool: SharedFast.instance(Statechart.id("primary-pool")) },
  },
)`

const policiesCode = `import { Activity, Resource, Timer } from "@radiantops/motive"
import { Schema } from "effect"

const Classes = Resource.ServiceClass.make(["Urgent", "Routine"])

const ExpiryTimer = Timer.relative("DraftExpiry", {
  input: Schema.NonEmptyString,
}).each("DraftExpiries")

export const ClassifiedPool = Resource.make("ClassifiedPool", {
  key: Schema.NonEmptyString,
  resource: Schema.NonEmptyString,
})
  .classify(Classes)
  .pipe(Resource.consumeOnSuccess, Resource.expires(ExpiryTimer))

export const QueuedWork = Activity.make("QueuedWork", {
  input: Schema.Struct({
    lease: ClassifiedPool.Input.pipe(Resource.wait),
  }),
  success: Schema.Void,
})

// Mount on a provider state with an explicit fairness discipline:
// provide(ClassifiedPool, {
//   capacity: 4,
//   discipline: Resource.Discipline.weightedFair({
//     weights: { Urgent: 3, Routine: 1 },
//   }),
// })
//
// Claim with weight and class inside invoke(QueuedWork, ...):
// ClassifiedPool.acquire("shard-1", { permits: 2, serviceClass: "Urgent" })`

const { lesson } = defineLesson({
  id: "resource-boundaries/overview",
  title: "Resource Boundaries",
  examplePrefix: "resource-boundaries",
  pageLayout: "reference",
  deck: "Keep secrets, live handles, and large payloads out of durable checkpoints while tying their grants, publication, and erasure to committed state machine decisions.",
  summary:
    "Architectural overview of Motive Resources: when to choose a Resource over an ordinary Effect service, the three Schema projections of Input and Output fields, scoped acquisition vs durable settlement across crashes, provider closure, slots, attenuation, fairness disciplines, and key lifecycle policies.",
  keywords: [
    "resource",
    "resource boundary",
    "durable key",
    "claim",
    "acquire",
    "release",
    "releaseGrant",
    "prepare",
    "abandon",
    "settle",
    "orderedSettlement",
    "provide",
    "slot",
    "attenuate",
    "acknowledge",
    "eraseOnAcknowledged",
    "consumeOnSuccess",
    "expires",
    "fairness",
  ],
  symbols: [
    "Resource.make",
    "Resource.Unavailable",
    "Resource.PublicationRefused",
    "Resource.ProducerSchemaOf",
    "Resource.DurableSchemaOf",
    "Resource.HandlerSchemaOf",
    "Resource.wait",
    "Resource.retain",
    "Resource.consumeOnSuccess",
    "Resource.eraseOnAcknowledged",
    "Resource.expires",
    "Resource.orderedSettlement",
    "Resource.ServiceClass",
    "Resource.Discipline",
    "Resource.Capacity",
    "Activity.make",
    "Rules.of",
  ],
  diagnostics: [
    "ResourceMarkerWrongDirection",
    "ResourceConstructorDefaultRequiresProjectionSemantics",
    "ResourceRequirementsNotClosed",
    "ChildResourceSlotMustBeBound",
    "ChildInputMustBeAttenuated",
    "ResourceProviderDisciplineRequired",
    "MultipleWaitingResourceAuthorities",
    "EraseOnAcknowledgedRequired",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "overview-boundary",
      heading: "When a key belongs in the state machine",
      blocks: [
        {
          _tag: "Paragraph",
          text: "An Activity can call any ordinary Effect service directly. Reach for a Motive `Resource` whenever an external object's lifetime, secrecy, capacity, publication, or erasure authority must agree with a committed state machine decision.",
        },
        {
          _tag: "Paragraph",
          text: "A handler running in memory acts too early to know whether the state machine will commit its result, retry after a crash, or be superseded by another transition. Separating a serializable key inside the state machine from the live value on the provider side of the boundary lets checkpoints, timelines, and views carry only opaque keys while the provider enforces grants, staging, publication, and erasure.",
        },
        boundaryCrossingPlate,
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Use a plain Effect service:",
              detail:
                "Stateless HTTP clients, clocks, loggers, or pure computations whose handles carry no per-attempt capacity, secret payload, or commit-bound cleanup obligation.",
            },
            {
              lead: "Use a Motive Resource:",
              detail:
                "Private user submissions, bearer tokens, encrypted transcript revisions, browser tabs or screenshot sessions, lazily loaded route modules, and rate-limited or exclusive model clients.",
            },
            {
              lead: "Durable checkpoints stay clean:",
              detail:
                "Secrets, file descriptors, and large blobs never enter persisted snapshots, timeline entries, or remote Views. Only canonical keys, permit counts, and grant ledgers cross the durable store.",
            },
          ],
        },
      ],
    },
    {
      id: "three-views",
      heading: "Three views of one field",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Declare a Resource with `Resource.make(tag, { key, resource, material?, acquisitionError?, preparationError?, profile? })`. Its `R.Input` and `R.Output` markers sit inside normal Effect Schemas on an Activity's `input`, `success`, or `error` fields, and Motive projects that single Schema into three distinct views.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "resources.ts",
          expand: true,
          code: resourcesCode,
        },
        {
          _tag: "Table",
          headers: [
            "Projection",
            "For `R.Input` (e.g. `Submission.Input`)",
            "For `R.Output` (e.g. `Transcript.Output`)",
          ],
          rows: [
            [
              "`Resource.ProducerSchemaOf`",
              "Inert `ResourceClaim` created by `R.acquire(key, options?)` inside `invoke(...)`.",
              "Not produced by rules; the Activity handler produces `material`.",
            ],
            [
              "`Resource.DurableSchemaOf`",
              "Serializable `{ key, permits, contention, serviceClass? }` saved in checkpoints and ledgers.",
              "Serializable prepared `key` saved in checkpoints and delivered to `on(Activity.Done)`.",
            ],
            [
              "`Resource.HandlerSchemaOf`",
              "Live in-memory `resource` value (for example the private submission text) supplied to the handler.",
              "Output `material` (defaults to `resource`) returned by the handler and passed to `prepare`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Projection traverses classes, structs, records, tuples, arrays, unions, and `Resource.recursive(...)`, preserving field refinements and rejecting wrong-direction markers or constructor defaults on Input fields at compile time and assembly. Key equality uses canonical RFC 8785 encoding so object member order never creates duplicate grants.",
        },
        {
          _tag: "Paragraph",
          text: "Every `R.Input` automatically adds `acquisitionError` and `Resource.Unavailable(R)` (`Busy`, `ExceedsCapacity`, `Expired`, `Unauthorized`, `Closed`) to the Activity's `Error` channel. Every `R.Output` adds `preparationError` and `Resource.PublicationRefused(R)` (`Unauthorized`, `Closed`). Even an Activity with no custom `error` Schema must handle or retry those outcomes.",
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "thread.ts",
          expand: true,
          code: threadCode,
        },
        {
          _tag: "Paragraph",
          text: "In `Thread`, arriving submissions queue on the root while `Appending` holds only `pendingKey`. When `AppendRevision.Done` commits, `Thread` advances `head`, calls `.acknowledge(Submission, ...)` for `state.pendingKey` with the committed revision as evidence, and drains the next queued submission in the same macrostep. A failure enters `Blocked` without acknowledging, so the original submission stays available for `RetryAppend` while later submissions keep their place in `queue`.",
        },
      ],
    },
    {
      id: "acquisition-and-publication",
      heading: "Input acquisition and Output publication",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Each Activity attempt spans two distinct lifetimes: a process-scoped lifetime for live memory handles, and a durable lifetime recorded in checkpoints and outbox rows that survives runner crashes. Bind provider hooks beneath the state machine with `R.toLayer(R.of({ acquire, release, releaseGrant, prepare, abandon, settle }))`.",
        },
        attemptLifetimesCutaway,
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Input acquisition (`acquire`, `release`, `releaseGrant`):",
              detail:
                "Admission happens before the handler runs. `acquire` receives the decoded `key`, `path`, `profile`, `provider`, `owner`, and `grant: { id, arming, attempt }`. Partial failure unwinds already acquired values and skips the handler. Scoped `release` runs with the live value and `Exit` when the fiber stops, while durable `releaseGrant` runs from the outbox after commit with `commit` and `disposition` (`Succeeded`, `Failed`, `Interrupted`, `Cancelled`, or `Superseded`) so cleanup finishes even if a crash skipped `release`.",
            },
            {
              lead: "Output publication (`prepare`, `abandon`, `settle`):",
              detail:
                "When the handler succeeds with `material`, `prepare` stages it invisibly and returns a key. If staging fails or the attempt cancels before commit, Motive runs keyless `abandon` for that attempt scope across all paths. Once the state machine commits the key manifest, `settle` publishes the staged material even across runner restarts or state exit. Only after every path confirms `ResourcePublished` does `Activity.Done` reach the live attempt.",
            },
            {
              lead: "Out-of-order and repeated settlement (`Settlement.order`):",
              detail:
                "Durable delivery guarantees at-least-once settlement, so an older `Publish`, `Consume`, `Acknowledge`, or `Expire` can arrive late. Use `Resource.orderedSettlement(currentCell, operation, publish)` inside a provider transaction to gate every mutation on the monotonic `operation.order` watermark.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "providers.ts",
          expand: true,
          code: providersCode,
        },
        {
          _tag: "Callout",
          tone: "guarantee",
          title: "Crash safety at the commit boundary",
          text: "Before commit, `prepare` can be repeated or discarded by keyless `abandon` without leaking a revision key into state. After commit, `prepare` never runs again for that outcome and `settle` stays owed until publication succeeds.",
        },
      ],
    },
    {
      id: "providers-and-authority",
      heading: "Provider closure, slots, and attenuation",
      blocks: [
        {
          _tag: "Paragraph",
          text: 'A state machine only gains access to a Resource through an active `provide(R, options?)` mount (or named site `const Fast = R.as("Fast")`). Each provider occurrence owns its own capacity, exclusivity flag, profile, and durable ledger (`client.read(Chart.resource(site).ledger)`).',
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Automatic local closure:",
              detail:
                "A provider guaranteed active on an ancestor or parallel peer closes an Activity's Resource use automatically. Two guaranteed candidates fail assembly as `Ambiguous`, and an unclosed use stays listed in `chart.resourceRequirements` until a parent closes it. Starting a root with open requirements fails with `ResourceRequirementsNotClosed`.",
            },
            {
              lead: "Explicit slots with `.using(...)` and `.bind(...)`:",
              detail:
                'Declare `const Pool = R.slot("Pool")` and attach `.using(Pool)` to `invoke(...)` so a reusable child exposes `Worker.Pool` as an explicit parameter. Parents bind it with `spawn(Worker, ...).bind(Worker.Pool, Fast)` or forward their own slot.',
            },
            {
              lead: "Narrowing Inputs with `.attenuate(...)`:",
              detail:
                "Define `R.attenuate({ scope, allows, narrows })` to restrict which keys, permits, or service classes a child subtree may claim. Parents pass a scope value or Query via `spawn(Worker, ...).attenuate(target, scope)`, and `narrows` prevents any child from widening its parent's scope. Outputs cannot be attenuated because keys do not exist before `prepare`.",
            },
            {
              lead: "Cross-root sharing:",
              detail:
                "Expose an independent root's provider via `const P = PoolChart.resource(Fast)`, authorize callers with `PoolChart.toLayer(undefined, { access: [P.authorize({ input, output })] })`, and route consumer slots with `WorkerChart.toLayer(handlers, { slots: { Pool: P.instance(route) } })`. Attenuated Resources cannot cross independent roots.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "authority.ts",
          expand: true,
          code: authorityCode,
        },
      ],
    },
    {
      id: "capacity-and-lifecycle",
      heading: "Capacity, fairness, and key erasure",
      blocks: [
        {
          _tag: "Paragraph",
          text: "By default, a provider grants unlimited permits and rejects blocked claims immediately with `Busy` (`FailFast`). Configure `capacity` (a nonnegative integer via `Resource.Capacity`, or a Query/producer) and `exclusive: true` on `provide(...)`, and request multi-permit weights with `R.acquire(key, { permits })`. Mark an Activity field `R.Input.pipe(Resource.wait)` to queue durably in the provider ledger instead of failing fast; one Activity may wait on at most one Resource.",
        },
        {
          _tag: "Paragraph",
          text: 'When claims carry priorities, classify the Resource with `R.classify(Resource.ServiceClass.make(["Urgent", "Routine"]))`. Classified providers require an explicit `Resource.Discipline` (`fifo`, `strictPriority`, `boundedPriority({ maximumOvertakes })`, or `weightedFair({ weights })`), and Motive persists exact rational scheduling coordinates so crash recovery preserves queue order and overtake counts.',
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "policies.ts",
          expand: true,
          code: policiesCode,
        },
        {
          _tag: "Table",
          headers: ["Lifecycle policy", "Committed settlement trigger", "Behavior"],
          rows: [
            [
              "`Resource.retain` (default)",
              "None on success",
              "Published keys remain readable under future grants until explicitly removed.",
            ],
            [
              "`Resource.consumeOnSuccess`",
              "`Consume` on `Activity.Done`",
              "Single-use keys (such as one-time tokens) settle `Consume` at the granting provider only when the Activity succeeds.",
            ],
            [
              "`Resource.eraseOnAcknowledged(Evidence)`",
              "`Acknowledge` via `.acknowledge(site, producer)`",
              "Authorizes durable erasure only when a transition on the provider's state or a descendant commits typed `evidence`. Acquisition and release never authorize erasure.",
            ],
            [
              "`Resource.expires(TimerFamily)`",
              "`Expire` when the keyed `.each` timer fires",
              "Attaches a durable deadline per published key that survives provider exit and termination. For expiring keys, the first committed `Consume`, `Acknowledge`, or `Expire` wins.",
            ],
          ],
        },
      ],
    },
    {
      id: "next-guides",
      heading: "Where to read next",
      blocks: [
        {
          _tag: "Table",
          headers: ["Topic", "Guide"],
          rows: [
            [
              "Keeping private payloads, credentials, and handles out of checkpoints",
              "[Confidential & External Data](/docs/resource-boundaries/confidential-and-external-data)",
            ],
            [
              "Claim projections, `R.Input`, `R.acquire`, and `Resource.Unavailable`",
              "[Durable Keys and Resource.Input](/docs/resource-boundaries/durable-keys-and-resource-input)",
            ],
            [
              "`acquire`, scoped `release`, and durable `releaseGrant` across crashes",
              "[Scoped Acquisition & Release](/docs/resource-boundaries/scoped-acquisition-and-release)",
            ],
            [
              "Staging with `prepare`, keyless `abandon`, commit manifests, and `settle`",
              "[Durable Publication with Resource.Output](/docs/resource-boundaries/durable-publication-with-resource-output)",
            ],
            [
              "`provide`, named sites, `.using(slot)`, `.bind`, and cross-root access",
              "[Providers and Requirement Closure](/docs/resource-boundaries/providers-and-requirement-closure)",
            ],
            [
              "Scope schemas, `allows`, and `narrows` across child spawns",
              "[Delegating Resource Authority with Attenuation](/docs/resource-boundaries/delegating-resource-authority-with-attenuation)",
            ],
            [
              "`Resource.wait`, permit weights, service classes, and fairness disciplines",
              "[Contention and Weighted Capacity](/docs/capacity-and-settlement/contention-and-weighted-capacity)",
            ],
            [
              "`retain`, `consumeOnSuccess`, `Settlement.order`, and `Resource.orderedSettlement`",
              "[Resource Settlement and Retention](/docs/capacity-and-settlement/resource-settlement-and-retention)",
            ],
            [
              "`Resource.expires`, `.acknowledge`, and first-commit-wins erasure",
              "[Expiration and Acknowledgement](/docs/capacity-and-settlement/expiration-and-acknowledgement)",
            ],
            [
              "Declaring and forwarding Resource slots on recursive contracts",
              "[Recursive Resource Propagation](/docs/recursive-systems/recursive-resource-propagation)",
            ],
          ],
        },
      ],
    },
  ],
})

export const resourceBoundaries: PublishedLesson = {
  lesson,
  examples: [],
}
