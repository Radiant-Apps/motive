import { comparison, pool } from "../../demos/CapacityExplorables.js"
import { defineLesson } from "../authoring.js"

export const contention = defineLesson({
  id: "capacity-and-settlement/contention-and-weighted-capacity",
  title: "Contention and Weighted Capacity",
  pageLayout: "reference",
  examplePrefix: "contention-and-weighted-capacity",
  beats: [],
  exercises: [],
  deck: "When multiple Activities, child state machines, or separate root state machines share a scarce pool like GPU workers, database connections, or vendor rate-limit slots, you usually need three controls: a weighted permit budget on work in flight, mutual exclusion on a single key, and a predictable rule for what happens when the pool is full.",
  opening: [
    "In Motive, all three live on the provider mount (`provide(RenderPool, ...)`) and the Activity's input schema (`RenderPool.Input` vs `RenderPool.Input.pipe(Resource.wait)`). Every admission decision commits inside the state machine step before any `acquire` hook runs, so contention rules stay durable across restarts and identical across local, descendant, and cross-root callers.",
  ],
  summary:
    "Compare exclusive keys, permit limits, fail-fast vs. queued claims, and FIFO, strict priority, bounded priority, and weighted fair scheduling.",
  keywords: [
    "wait",
    "FailFast",
    "weighted permits",
    "priority",
    "fairness",
    "GPU",
    "RenderStudio",
    "RenderPool",
    "head-of-line blocking",
  ],
  symbols: [
    "Resource.Capacity",
    "Resource.wait",
    "Resource.ServiceClass.make",
    "Resource.Discipline",
    "Resource.Unavailable",
    "RenderStudioChart.resource(RenderPool).ledger",
    "client.read",
    "client.observe",
  ],
  diagnostics: [
    "ResourceClaimConflict",
    "MultipleWaitingResourceClaims",
    "ResourceWeightsMustCoverClasses",
    "ResourceServiceClassRequired",
    "InvalidCapacity",
    "PositivePermitsRequired",
  ],
  proseSections: [
    {
      id: "permits-and-exclusivity",
      heading: "Permit limits, exclusive keys, and pausing at zero",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A provider controls pool contention through two independent options on `provide(...)`:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**`capacity`** caps total permits granted across the provider at one time. Pass either a non-negative integer or a reactive producer validated with `Resource.Capacity` (`Schema.Int` `>= 0`). If you omit `capacity`, permits are unbounded. Each `RenderPool.acquire(key, { permits })` defaults to `1` permit and requires a positive safe integer (`PositivePermitsRequired`).",
            },
            {
              detail:
                "**`exclusive: true`** adds per-key mutual exclusion on top of permit limits. Even when the pool has plenty of spare permits, at most one granted claim can hold a given canonical key at a time.",
            },
          ],
        },
        {
          _tag: "Code",
          filename: "render-pool.ts",
          language: "ts",
          expand: true,
          code: `import { Activity, Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"

const Resize = Schema.TaggedStruct("Resize", { capacity: Resource.Capacity })
const RenderPool = Resource.make("RenderPool", {
  key: Schema.String,
  resource: Schema.String,
})
const HoldNode = Activity.make("HoldNode", {
  input: Schema.Struct({ slot: RenderPool.Input }),
  success: Schema.Never,
})
const rules = Rules.of<typeof RenderStudio>()
class RenderStudio extends State.Atomic<RenderStudio>()("RenderStudio", {
  capacity: Schema.Int,
}) {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(RenderPool, {
      capacity: ({ state }) => Resource.Capacity.make(state.capacity),
      exclusive: true,
    }),
    invoke(HoldNode, () => ({ slot: RenderPool.acquire("gpu-a", { permits: 2 }) })),
    on(HoldNode.Error),
    on(Resize).update(RenderStudio, ({ event }) => ({ capacity: event.capacity })),
  ])
}
export const RenderStudioChart = Statechart.make(RenderStudio, {
  accepts: [Resize],
  input: Resource.Capacity,
  init: ({ input }) => [new RenderStudio({ capacity: input })],
})`,
          caption:
            'With `exclusive: true`, two claims for `"gpu-a"` collide. A claim for `"gpu-b"` can use the remaining permits.',
        },
        {
          _tag: "Paragraph",
          text: 'Those two checks produce two distinct refusal reasons on `Resource.Unavailable` (`{ _tag: "ResourceUnavailable", resource, key, permits, path, reason }`):',
        },
        {
          _tag: "Table",
          headers: [
            "Refusal `reason`",
            "When Motive returns it",
            "Can waiting fix it at current capacity?",
          ],
          rows: [
            [
              '`"ExceedsCapacity"`',
              "`capacity > 0` and `claim.permits > capacity` (at admission, or when a live resize shrinks capacity below a waiting claim's permits)",
              "No. A 3-permit job will never fit in a 2-permit pool, so even `Resource.wait` claims fail immediately.",
            ],
            [
              '`"Busy"`',
              "A `FailFast` claim cannot be granted right now because free permits are short, the pool is paused at `0`, `exclusive: true` blocks the key, or an earlier waiter sits at the head of the queue",
              "Yes when capacity is above `0` (if the pool is paused at `0`, `Resource.wait` queues cleanly until capacity rises again).",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Capacity `0` is a deliberate special case. Notice the condition above: `ExceedsCapacity` only fires when `capacity > 0`. Setting capacity to `0` pauses the pool cleanly instead of failing every waiter:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Active holders** keep their grants and run to completion. Shrinking capacity never revokes or preempts an active grant (`used > capacity` is valid while holders drain).",
            },
            {
              detail: "**Existing waiters** stay parked in the ledger until capacity goes back above `0`.",
            },
            {
              detail:
                "**New `Resource.wait` claims** queue normally instead of tripping `ExceedsCapacity`.",
            },
            {
              detail: "**New `FailFast` claims** return `Busy` immediately.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: 'By contrast, shrinking capacity from `4` down to a non-zero number like `1` keeps existing holders running, leaves 1-permit waiters queued, and immediately wakes any 2-permit waiter with `ExceedsCapacity`. Exiting the state that mounts `provide(...)` closes the provider: local Activities owned by that exiting state are cancelled (releasing their grants with `Cancelled` rather than delivering a waiter error), while independently owned foreign holders keep running to completion and foreign waiters or fresh claims fail with `reason: "Closed"`.',
        },
      ],
    },
    {
      id: "fail-fast-and-waiting",
      heading: "Fail-fast claims, durable waiting, and input boundaries",
      blocks: [
        {
          _tag: "Paragraph",
          text: "By default, every `Resource.Input` field is `FailFast`. If the provider cannot grant the claim on that step, the Activity does not enter a queue and its `acquire` hook never runs. Instead, Motive produces a modeled `ResourceUnavailable` failure: any `.retry(...)` policy attached to `invoke(...)` runs first, and once retries are absent or exhausted, the final failure routes to `Activity.Error`.",
        },
        {
          _tag: "Paragraph",
          text: "To queue durably until capacity opens up, opt in on the input schema field with `Resource.wait`:",
        },
        {
          _tag: "Code",
          filename: "render-preview.ts",
          language: "ts",
          expand: true,
          code: `import { Activity, Resource, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

const Try = Schema.TaggedStruct("Try", {})
const Queue = Schema.TaggedStruct("Queue", {})
const Cancel = Schema.TaggedStruct("Cancel", {})
const RenderPool = Resource.make("RenderPool", {
  key: Schema.String,
  resource: Schema.String,
})
const FailFast = Activity.make("FailFast", {
  input: Schema.Struct({ slot: RenderPool.Input }),
  success: Schema.Void,
})
const RenderPreview = Activity.make("RenderPreview", {
  input: Schema.Struct({
    slot: RenderPool.Input.pipe(Resource.wait),
  }),
  success: Schema.Void,
})
const rules = Rules.of<typeof RenderStudio>()
class RenderStudio extends State.Compound<RenderStudio>()("RenderStudio", {
  reason: Schema.optionalKey(Schema.String),
}) {
  static states = States.make(() => [Idle, Trying, Queued])
  static rules = rules(this, ({ provide }) => [
    provide(RenderPool, { capacity: 2, exclusive: true }),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Try, Trying), on(Queue, Queued)])
}
class Trying extends State.Atomic<Trying>()("Trying") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(FailFast, () => ({ slot: RenderPool.acquire("gpu-a") })),
    on(FailFast.Done, Idle),
    on(FailFast.Error, Idle).update(RenderStudio, ({ event }) => ({
      reason: event.error.reason,
    })),
  ])
}
class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(RenderPreview, () => ({ slot: RenderPool.acquire("gpu-a") })),
    on(RenderPreview.Done, Idle),
    on(RenderPreview.Error, Idle),
    on(Cancel, Idle),
  ])
}
export const RenderStudioChart = Statechart.make(RenderStudio, {
  accepts: [Try, Queue, Cancel],
})

// primary: gpu-a, 1p Wait + audit: gpu-a, 1p Wait
// One grant with two paths.
// primary: gpu-a, 1p Wait + audit: gpu-a, 2p FailFast
// ResourceClaimConflict
// primary: gpu-a, 1p Wait + audit: gpu-b, 1p Wait
// MultipleWaitingResourceClaims`,
        },
        {
          _tag: "Paragraph",
          text: "When a waiting claim cannot be granted right away, Motive records it in the provider's ledger with `status: \"Waiting\"` and parks the Activity in `Waiting`. No `acquire` hook runs while it waits, and the queue position survives process restarts. Once permits free up (or capacity increases), the ledger flips the winning entry to `Granted` and wakes the Activity. (If an outgoing holder's local `release` or `releaseGrant` cleanup is still finishing, the runtime only delays a replacement handler that needs that capacity or shares the same exclusive key; a different-key claim with free capacity can start right away.)",
        },
        {
          _tag: "Subheading",
          text: "Exiting a waiting state withdraws cleanly",
        },
        {
          _tag: "Paragraph",
          text: "If the state invoking a waiting Activity exits before the grant is issued (for example, the user cancels a queued render or a timeout transitions out of `Queued`), Motive removes the `Waiting` entry from the ledger and reconciles the remaining queue. Because a grant was never issued, neither `release` nor durable `releaseGrant` runs. The Activity simply withdraws with zero cleanup hooks to undo.",
        },
        {
          _tag: "Subheading",
          text: "The single-wait rule and claim conflicts",
        },
        {
          _tag: "Paragraph",
          text: "Two admission checks keep multi-claim Activity inputs free of deadlocks and ambiguity:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**`MultipleWaitingResourceClaims`:** One Activity input can hold at most **one** distinct `Resource.wait` claim (one `(provider, key)` pair marked `Wait`). Mixing one `Resource.wait` claim with one or more `FailFast` claims is allowed: Motive queues the single waiting claim first while holding **zero** other permits, and only after that grant arrives does it acquire the remaining `FailFast` claims atomically (all commit or none do). Allowing an Activity to hold one resource while durably waiting on a second would invite cross-pool deadlocks.",
            },
            {
              detail:
                "**`ResourceClaimConflict`:** If the same `(provider, key)` appears in two fields of one Activity input, Motive coalesces them into a single grant (keeping both field paths) as long as `permits`, `contention` (`FailFast` vs `Wait`), and `serviceClass` all match. Note that coalescing two identical `Resource.wait` fields for the same `(provider, key)` counts as one waiting claim and is valid. If any of those three attributes differ on the same `(provider, key)`, admission fails with `ResourceClaimConflict`.",
            },
          ],
        },
        {
          _tag: "Table",
          headers: ["Two fields on one Activity input", "Admission result"],
          rows: [
            [
              "`primary: gpu-a (1p, Wait)` + `audit: gpu-a (1p, Wait)`",
              "Coalesced into one 1-permit grant with both field paths.",
            ],
            [
              "`primary: gpu-a (1p, Wait)` + `audit: gpu-a (2p, FailFast)`",
              "Rejected with `ResourceClaimConflict` (same key, mismatched permits or contention).",
            ],
            [
              "`primary: gpu-a (1p, Wait)` + `audit: gpu-b (1p, Wait)`",
              "Rejected with `MultipleWaitingResourceClaims` (at most one distinct waiting key per input).",
            ],
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Fail-fast vs wait",
          text: "Use `FailFast` (the default) when you want immediate backpressure, fallback routing, or explicit `.retry(...)` backoff on `Busy`. Use `Resource.wait` when the work should hold a durable place in the provider's queue until capacity opens up or the invoking state exits.",
        },
        pool,
      ],
    },
    {
      id: "capacity-boundary",
      heading: "Scheduling disciplines on a shared provider ledger",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Every claimant bound to the same provider shares one ledger, whether it is a local Activity on the providing state, a descendant child state machine, or a separate root state machine wired through a slot binding (`ProviderChart.resource(RenderPool).instance(targetId)`).",
        },
        {
          _tag: "Paragraph",
          text: "Unclassified resources always schedule in `fifo` order (and passing `discipline` on `provide(...)` is disallowed). To prioritize or weight traffic, declare ordered service classes from highest priority (`index 0`) to lowest priority (`last index`) with `Resource.ServiceClass.make`, then attach them with `.classify(...)`:",
        },
        {
          _tag: "Code",
          filename: "render-classes.ts",
          language: "ts",
          expand: true,
          code: `import { Resource } from "@radiantops/motive"
import { Schema } from "effect"

const RenderClass = Resource.ServiceClass.make(["interactive", "background"])

const RenderPool = Resource.make("RenderPool", {
  key: Schema.String,
  resource: Schema.String,
}).classify(RenderClass)

export const preview = RenderPool.acquire("preview-cut", {
  permits: 2,
  serviceClass: "interactive",
})
export const discipline = Resource.Discipline.weightedFair({
  weights: { interactive: 3, background: 1 },
})`,
        },
        {
          _tag: "Paragraph",
          text: "Once a resource is classified, every `RenderPool.acquire(key, { permits, serviceClass })` must pass a declared class (`ResourceServiceClassRequired`), and every `provide(RenderPool, { discipline, ... })` must choose one of the four `Resource.Discipline` policies:",
        },
        {
          _tag: "Table",
          headers: ["Discipline", "Selection rule", "Trade-off"],
          rows: [
            [
              "`Resource.Discipline.fifo`",
              "Lowest arrival `order` first.",
              "Zero starvation, but urgent jobs wait behind every earlier batch job.",
            ],
            [
              "`Resource.Discipline.strictPriority`",
              "Highest declared class (`ServiceClass.make` order), then arrival `order`.",
              "Active holders are never preempted, so sustained high-priority load can starve lower classes indefinitely.",
            ],
            [
              "`Resource.Discipline.boundedPriority({ maximumOvertakes })`",
              "Same class order as `strictPriority`, until a waiter has been passed `maximumOvertakes` times.",
              "Caps priority inversion. Any waiter with `overtakes >= maximumOvertakes` becomes a hard fence: no younger request may pass it, even if it is blocked.",
            ],
            [
              "`Resource.Discipline.weightedFair({ weights })`",
              "Earliest exact virtual `finish`, then arrival `order`.",
              "Under sustained demand in every active class, each class makes progress proportional to its positive integer weight (`ResourceWeightsMustCoverClasses`). Weights apply to permits, not wall-clock hold time.",
            ],
          ],
        },
        {
          _tag: "Subheading",
          text: "How `weightedFair` computes virtual finishes",
        },
        {
          _tag: "Paragraph",
          text: "Under `weightedFair`, Motive assigns each request an exact reduced `BigInt` rational `finish` (`readonly [numerator: bigint, denominator: bigint]`) **once at admission**, even if the request starts in `Waiting`:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail: "Pick a starting baseline:",
              points: [
                "If the request's `serviceClass` already has at least one live entry in the ledger (`Granted` or `Waiting`), start at the **latest** (`max`) `finish` in that class.",
                "Otherwise (the class has no live entries), start at the **earliest** (`min`) `finish` across **all** live entries in the ledger, including active holders.",
                "If the ledger is completely empty, start at `0`.",
              ],
            },
            {
              detail: "Add the request's weighted permit cost: `permits / weights[serviceClass]`.",
            },
            {
              detail:
                "Pick the waiting request with the smallest `finish`, breaking ties by earlier arrival `order`.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Walk through a concrete 5-job queue on a 2-permit pool with weights `{ interactive: 3, background: 1 }`:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              detail:
                "`transcode-01` (`background`, 2 permits) arrives on an empty pool: `0 + 2/1 = 2`. Granted immediately (holds 2 of 2).",
            },
            {
              detail:
                "`export-4k` (`background`, 2 permits) arrives: same class latest is `2`, so `2 + 2/1 = 4`. Waits (`order 2`).",
            },
            {
              detail:
                "`preview-cut` (`interactive`, 2 permits) arrives: new class, so it anchors at the earliest live finish across the pool (`2`, from the `transcode-01` holder), giving `2 + 2/3 = 8/3`. Waits (`order 3`).",
            },
            {
              detail:
                "`scrub-grade` (`interactive`, 2 permits) arrives: same class latest is `8/3`, so `8/3 + 2/3 = 10/3`. Waits (`order 4`).",
            },
            {
              detail:
                "`playback-qc` (`interactive`, 2 permits) arrives: same class latest is `10/3`, so `10/3 + 2/3 = 12/3 = 4`. Waits (`order 5`).",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Notice two properties that matter in production:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "**Surviving finishes never shift.** Releasing `transcode-01` or cancelling a waiter leaves every remaining entry's `finish` unchanged. When `preview-cut` (`8/3`) and `scrub-grade` (`10/3`) have run, `export-4k` (`4`, `order 2`) ties `playback-qc` (`4`, `order 5`) and wins on arrival order (granting 6 interactive and 4 background permits across this 5-job burst, while converging toward a 3:1 interactive-to-background permit share under sustained demand in both classes).",
            },
            {
              detail:
                "**Permits are weighted, not duration.** A 2-permit `background` job that finishes in 50 ms and one that runs for 5 minutes add the exact same `2 / 1` virtual cost.",
            },
          ],
        },
        {
          _tag: "Subheading",
          text: "Head-of-line blocking applies to all four disciplines",
        },
        {
          _tag: "Paragraph",
          text: "On every reconciliation pass, the scheduler selects the single highest-priority waiting request `head` under the active discipline (stopping at any saturated fence in `boundedPriority`). If `head` cannot be granted right now, either because `used + head.permits > capacity` or because `exclusive: true` blocks `head.key`, reconciliation stops for that pass. Requests behind `head` cannot jump past it to grab leftover permits or unrelated keys.",
        },
        {
          _tag: "Paragraph",
          text: "Within a single priority tier (such as `fifo`, a saturated `boundedPriority` fence, or same-class peers), head-of-line blocking keeps a stream of 1-permit jobs from jumping ahead of a waiting 4-permit job. It does not prevent cross-class starvation under `strictPriority` (where higher-priority arrivals keep winning head selection), and `FailFast` claims cannot bypass a blocked head either (they return `Busy` even when spare permits remain).",
        },
        {
          _tag: "Paragraph",
          text: 'If small jobs should never wait behind large ones, or independent keys should not stall behind one hot exclusive key, split traffic onto separate provider instances (for example, `RenderPool.as("FastPool")` and `RenderPool.as("BatchPool")`).',
        },
        comparison,
      ],
    },
    {
      id: "observing-the-ledger",
      heading: "Observing the shared ledger",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Any caller with a client for the providing state machine can read a snapshot of the pool or stream live updates through `Chart.resource(Provider).ledger`:",
        },
        {
          _tag: "Code",
          filename: "observe-pool.ts",
          language: "ts",
          expand: true,
          code: `import { Resource, Rules, State, Statechart } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const RenderPool = Resource.make("RenderPool", {
  key: Schema.String,
  resource: Schema.String,
})
const rules = Rules.of<typeof RenderStudio>()
class RenderStudio extends State.Atomic<RenderStudio>()("RenderStudio") {
  static rules = rules(this, ({ provide }) => [provide(RenderPool, { capacity: 2 })])
}
const RenderStudioChart = Statechart.make(RenderStudio)
const renderLedger = RenderStudioChart.resource(RenderPool).ledger

export const observePool = Effect.gen(function* () {
  const client = (yield* RenderStudioChart.client)(Statechart.id("studio"))
  const current = yield* client.read(renderLedger)
  const updates = client.observe(renderLedger)
  return { current, updates }
})`,
        },
        {
          _tag: "Paragraph",
          text: "Both return `Option.none()` when the providing state is inactive and `Option.some(projection)` while the provider is mounted. Because `client.observe(...)` subscribes directly to the provider's ledger channel, it tracks descendant and cross-root claims even when the providing state's own fields do not change (delivering current ledger projections, so a slow observer can skip intermediate updates under burst load).",
        },
        {
          _tag: "Paragraph",
          text: "Each `ResourceLedger.Projection` gives you three fields:",
        },
        {
          _tag: "Table",
          headers: ["Field", "Contents"],
          rows: [
            [
              "`provider`",
              "`{ chartName, instanceId, id, statePath, occurrence }` identifying the mounted provider.",
            ],
            ["`group`", "`{ capacity, exclusive, policy, classes }` showing the live pool settings."],
            [
              "`requests`",
              "Ordered list of live `Waiting` and `Granted` entries, each with `{ key, permits, status, serviceClass?, order, overtakes, finish?, path, grant: { id, arming, attempt }, claimant: { chartName, instanceId, ref, attempt, key? } }`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Two field details to keep in mind when building dashboards or alerts on top of `requests`:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              detail:
                "`order` tracks arrival order among `Waiting` entries and grant order among `Granted` entries, so an entry's `order` can bump when it is granted out of arrival order, and numbers can have gaps.",
            },
            {
              detail:
                "`overtakes` only increments under `boundedPriority` (it stays `0` under the other three disciplines), and `finish` is only populated under `weightedFair`.",
            },
          ],
        },
      ],
    },
  ],
})
