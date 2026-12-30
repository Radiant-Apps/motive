import { migrationExampleId } from "../playground/PlaygroundExamples.js"
import { releaseActivation } from "../demos/versioning/ReleaseActivation.js"
import { rollingRelease } from "../demos/versioning/RollingRelease.js"
import { defineLesson } from "./authoring.js"

export const versioningOverview = defineLesson({
  id: "versioning-and-migrations/overview",
  title: "Versioning & Migrations",
  pageLayout: "hub",
  examplePrefix: "versioning-and-migrations-overview",
  deck: "Check whether V2 can open a V1 checkpoint, migrate a running state machine, and see which messages can still reach their recipients during a rollback.",
  summary:
    "Compare compiled manifests and live checkpoint activation across six Order state machine revisions, verify bidirectional V1/V2 message compatibility during rolling upgrades and rollbacks, and map CheckpointIncompatible and StorageError phases to safe recovery steps.",
  keywords: [
    "release",
    "codec",
    "rollback",
    "rolling upgrade",
    "stableId",
    "lineage",
    "migrationSources",
    "readsMessagesFrom",
    "checkpoint",
  ],
  symbols: [
    "Migration.formatVersion",
    "Migration.Manifest",
    "Migration.Lineage",
    "Migration.versioned",
    "Migration.canonical",
    "Migration.readsMessages",
    "Migration.make",
    "Migration.prepare",
    "check",
    "BrowserMigration.migrate",
    "StatechartMigration.migrate",
    "StatechartMigration.migrateTree",
  ],
  diagnostics: [
    "CheckpointIncompatible",
    "StorageError",
    "StateIdentityConflict",
    "InvalidReleaseLineage",
    "UnknownProvider",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "ship-or-migrate",
      heading: "1. When can you ship V2 directly?",
      blocks: [
        {
          _tag: "Paragraph",
          text: "To deploy V2 without a migration, first check that it can open the checkpoints V1 saved.",
        },
        {
          _tag: "Paragraph",
          text: "Cluster on SQLite or PostgreSQL and the resident browser SharedWorker on IndexedDB both check two things before taking the next step.",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Manifest equality.",
              detail:
                "The stored canonical manifest (`Migration.canonical(stored)`) must match the canonical manifest of the registered state machine (`Migration.canonical(registered)`), including any `lineage` stamp.",
            },
            {
              lead: "Full checkpoint decoding.",
              detail:
                "The new release's codecs and snapshot validator must decode the active states, fields, history bookmarks, mounted work, resource ledgers, and resume plan cleanly.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Both checks must pass. A handler fix or a new guard can leave the manifest unchanged. A new field decoder must also accept the values V1 actually saved.",
        },
        {
          _tag: "Paragraph",
          text: "If either check fails, direct activation stops with `CheckpointIncompatible`. Declare a migration with `Migration.make`, which validates and freezes the declaration. To apply it to a live instance, run `StatechartMigration.migrate` on Cluster or `BrowserMigration.migrate` in the browser.",
        },
        {
          _tag: "Table",
          headers: [
            "Change in V2",
            "Canonical manifest",
            "Direct activation on V1 checkpoint",
            "What you need",
          ],
          rows: [
            [
              "Edit rules, guards, actions, or handler code without changing manifest outputs or subscriptions (same `lineage`)",
              "Same (`ruleDigest` can change)",
              "Succeeds",
              "Ship directly. No migration.",
            ],
            [
              "Widen a field decoder (same field name and `lineage`)",
              "Same",
              "Succeeds if V1 bytes decode cleanly",
              "Ship directly after testing decode against real V1 checkpoints.",
            ],
            [
              "Change a field's type incompatibly (`Int` to `String`, same name and `lineage`)",
              "Same (only field names are recorded)",
              "Fails with `CheckpointIncompatible`",
              "Declare a migration and bump `lineage`.",
            ],
            [
              "Rename a state **with** `static stableId`",
              "Changed (`state.id` and mount IDs stay pinned, `state.path` changes)",
              "Fails with `CheckpointIncompatible`",
              "Declare a migration. Keep the existing state and mount IDs.",
            ],
            [
              "Rename a state **without** `static stableId`",
              "Changed (`path`, `state.id`, and mount IDs all change)",
              "Fails with `CheckpointIncompatible`",
              "Declare a migration. Retained work needs aliases for the new mount IDs.",
            ],
            [
              "Rename a persisted field, add/remove states, change `Atomic` to `Compound`/`Parallel`, or change mounts",
              "Changed",
              "Fails with `CheckpointIncompatible`",
              "Declare a migration. Restore the V2 configuration and account for live work.",
            ],
            [
              "Bump `lineage` (`release`, `build`, `readsMessagesFrom`, or `providers`)",
              "Changed (`lineage` is part of the manifest)",
              "Fails with `CheckpointIncompatible`",
              "Declare a migration and supply V1 in `migrationSources`.",
            ],
          ],
        },
        {
          _tag: "Paragraph",
          text: "Try six representative V1 → V2 changes below. Each preset compares the compiled manifests and opens a saved `Order` checkpoint in IndexedDB. If V2 refuses to open it, run the migration and check what happened to the timer.",
        },
        releaseActivation,
      ],
    },
    {
      id: "lineage",
      heading: "2. Manifests, stableId, and release lineage",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Migration.formatVersion` is `1` in Motive 0.1.3. Calling `check(chart).manifest` returns the compiled `Migration.Manifest` that durable engines persist alongside every checkpoint (deduplicated by SHA-256 digest in SQL's `manifests` table).",
        },
        { _tag: "Paragraph", text: "A `Migration.Manifest` records:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`name` and `formatVersion`:",
              detail:
                "the durable state machine name (from the root state tag or `Statechart.named`) and format version `1`.",
            },
            {
              lead: "`lineage`:",
              detail:
                "`null` for an unversioned registration, or the `Migration.Lineage` object supplied at registration.",
            },
            {
              lead: "`states`:",
              detail:
                "every state in compiled document order (`id`, `path`, `kind`, `parent`, `initial`, sorted `fields` names, and `history` depth/target).",
            },
            {
              lead: "`mounts`:",
              detail:
                "every Timer, Activity, Child, and Resource Provider (`id`, `owner`, `kind`, `mode`, `name`, `definition`, `retry`, `retryVersion`, sorted `resources`, and sorted `subscriptions`).",
            },
            {
              lead: "`slots`, `accepts`, and `emits`:",
              detail: "sorted Resource slot names and sorted event addresses.",
            },
          ],
        },
        { _tag: "Paragraph", text: "Two omissions matter when you plan a deploy:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Rules and handlers are excluded.",
              detail:
                "Adding a guard or reordering rules can change `ruleDigest` (used to validate trace indexes) without changing `Migration.Manifest`. Editing a function body or updating an Activity handler alone leaves both unchanged. See [Determinism, Canonical IR, and Identity](/docs/understand/determinism-canonical-ir-and-identity) for how `ruleDigest` and occurrence references behave.",
            },
            {
              lead: "Field schemas are excluded.",
              detail:
                "`states[i].fields` stores sorted property names only, not the Schema types or refinements behind them. A matching `Migration.canonical` check proves structural identity, not codec compatibility. Always test decoding real stored V1 checkpoints whenever you tighten or change a field's Schema.",
            },
          ],
        },
        { _tag: "Subheading", text: "What `static stableId` actually buys you" },
        {
          _tag: "Paragraph",
          text: 'By default, compiling a state machine builds each state\'s durable `id` from the state machine name and its dot-path (`"state:Order/Packed"`), and each mount\'s `id` from its owning state ID, kind space (`"Timer"`, `"Provider"`, or `"Activity"` for both Activities and Children), and site name (`"mount:state:Order%2fPacked/Timer/PackTimeout"`).',
        },
        {
          _tag: "Paragraph",
          text: 'Adding `static stableId = "parcel"` to `Packed` pins `state.id` to `"parcel"` and anchors its mounts to `"mount:parcel/Timer/PackTimeout"`. Duplicate state IDs in the same state machine fail compilation with `StateIdentityConflict`.',
        },
        {
          _tag: "Paragraph",
          text: "Rename `Packed` to `Boxed` and keep `static stableId` on both. The state and timer IDs stay the same, but `state.path` changes. Direct activation still fails with `CheckpointIncompatible`, so the rename needs a migration.",
        },
        {
          _tag: "Subheading",
          text: "Stamping releases with `Migration.versioned` and `Migration.Lineage`",
        },
        {
          _tag: "Paragraph",
          text: "Passing `{ lineage }` to `chart.register`, `chart.toLayer`, or `chart.registration` (or calling `Migration.versioned(manifest, lineage)` directly) attaches a `Migration.Lineage`:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`release` and `build`:",
              detail:
                'non-empty strings identifying this deployment (for example `{ release: "2", build: "order-2" }`).',
            },
            {
              lead: "`readsMessagesFrom`",
              detail:
                "(defaults to `[]`): peer `{ release, build }` stamps whose messages this release's decoders are expected to read. Motive sorts the list canonically and rejects self-references or duplicates with `InvalidReleaseLineage`.",
            },
            {
              lead: "`providers`",
              detail:
                "(defaults to `{}`): optional contract version strings keyed by Provider mount ID (`Record<mountId, version>`). Every key must name a Provider mount in the manifest, or `Migration.versioned` fails with `UnknownProvider`. Tagging a Provider with a contract version lets a migration retain its ledger across a compatible replacement `Resource` definition carrying the same version. Without a version, retention requires the exact same `Resource` object.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Compare the two releases with `Migration.canonical`, which serializes the manifest with sorted object keys. Distinct lineage stamps let `migrateTree` recognize instances already on V2. Here both releases keep the same printer contract, and V2 declares that it can read messages from V1.",
        },
        {
          _tag: "Code",
          filename: "order-revisions.ts",
          foldLabel: "Keep the timer ID when Packed becomes Boxed",
          language: "ts",
          code: `import { Resource, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const units = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(2)))
const Dispatch = Schema.TaggedStruct("Dispatch", {})
const PackTimeout = Timer.relative("PackTimeout")
const LabelPrinter = Resource.make("LabelPrinter", {
  key: Schema.String,
  resource: Schema.String,
})

function buildOrderV1() {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Packed, Shipped, Expired])
    static rules = rules(this, ({ provide }) => [provide(LabelPrinter)])
  }
  class Packed extends State.Atomic<Packed>()("Packed", { units }) {
    static stableId = "parcel"
    static rules = rules(this, ({ arm, on }) => [
      arm(PackTimeout),
      on(PackTimeout.Done, Expired),
      on(Dispatch, Shipped, ({ state }) => state.units),
    ])
  }
  class Shipped extends State.Done<Shipped>()("Shipped", Schema.Int) {}
  class Expired extends State.Atomic<Expired>()("Expired") {}
  return Statechart.make(Order, { accepts: [Dispatch] })
}

function buildOrderV2() {
  const rules = Rules.of<typeof Order>()
  class Order extends State.Compound<Order>()("Order") {
    static states = States.make(() => [Boxed, Shipped, Expired])
    static rules = rules(this, ({ provide }) => [provide(LabelPrinter)])
  }
  class Boxed extends State.Atomic<Boxed>()("Boxed", { units }) {
    static stableId = "parcel"
    static rules = rules(this, ({ arm, on }) => [
      arm(PackTimeout),
      on(PackTimeout.Done, Expired),
      on(Dispatch, Shipped, ({ state }) => state.units),
    ])
  }
  class Shipped extends State.Done<Shipped>()("Shipped", Schema.Int) {}
  class Expired extends State.Atomic<Expired>()("Expired") {}
  return Statechart.make(Order, { accepts: [Dispatch] })
}

export const OrderV1 = buildOrderV1()
export const OrderV2 = buildOrderV2()`,
        },
        {
          _tag: "Code",
          filename: "release-check.ts",
          expand: true,
          language: "ts",
          code: `import { Migration, check } from "@radiantops/motive"
import { OrderV1, OrderV2 } from "./order-revisions.js"

const v1 = check(OrderV1).manifest
const v2 = check(OrderV2).manifest
const printer = v1.mounts.find((m) => m.kind === "Provider")!
const providers = { [printer.id]: "printer-v1" }
const stamp = { release: "1", build: "order-1" }

export const v1Manifest = Migration.versioned(v1, { ...stamp, providers })
export const v2Manifest = Migration.versioned(v2, {
  release: "2", build: "order-2", providers, readsMessagesFrom: [stamp],
})`,
        },
      ],
    },
    {
      id: "rollback",
      heading: "3. Rolling upgrades, rollbacks, and readsMessagesFrom",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Upgrading checkpoints is only half of a zero-downtime deploy. While V1 and V2 runners overlap in production (or while you roll back from V2 to V1), parent and child state machines on different builds still exchange durable messages.",
        },
        {
          _tag: "Paragraph",
          text: "When a versioned runner (`manifest.lineage !== null`) enqueues a cross-machine application message (`Birth`, `Send`, `ChildEmit`, or `ChildOutcome`), Motive stamps `sender: { release, build }` onto the queued duty. When the recipient processes that duty, both Cluster and Browser engines follow the exact same rule:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Try the recipient's own decoder first.",
              detail:
                "If the payload decodes cleanly, delivery proceeds immediately, even if the sender is not listed in `readsMessagesFrom`.",
            },
            {
              lead: "If decoding fails, check `Migration.readsMessages(recipientManifest, sender)`.",
              detail:
                "It returns `true` when the recipient is versioned and `sender` matches either the recipient's own `(release, build)` or an entry in `readsMessagesFrom`.",
            },
            {
              lead: "A message from an unlisted build waits.",
              detail:
                'When both sides are versioned and `Migration.readsMessages` returns `false`, the recipient reports `CheckpointIncompatible` with `phase: "BeforeCommit"`. Delivery retries without parking. For `ChildOutcome`, the child has already ended. Its outcome stays pending and the parent keeps running. The delay in milliseconds is `min(60_000, 100 * 2 ** attempt)`, starting at attempt 1.',
            },
            {
              lead: "Other decode failures follow normal error handling.",
              detail:
                "If the sender is listed, the builds match, or either side is unversioned, the failure signals a contract bug. For a running recipient, a child escalates `ChildContractMismatch` and a root parks.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Control and cleanup duties (`Stop` / `Cancel`, Resource wakes and releases, and key `Expiry`) are never stamped for `readsMessagesFrom` gating. Cancelling a child or expiring a key must never block waiting on an application decoder that may never be deployed.",
        },
        { _tag: "Subheading", text: "Keep `migrationSources` and `readsMessagesFrom` separate" },
        {
          _tag: "Paragraph",
          text: "These two options solve different problems and you usually need both during a breaking rollout:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`migrationSources`",
              detail:
                "supplies the old registration to the Cluster or browser engine. V2 can use it to migrate a live V1 instance or to `interrupt` it. An ordinary V2 `snapshot` still uses the active registration. Even after the interrupt, reading the incompatible V1 checkpoint fails with `CheckpointIncompatible` in phase `Read`.",
            },
            {
              lead: "`readsMessagesFrom`",
              detail:
                "(inside `{ lineage }` on `chart.register` / `chart.toLayer`) installs **no** decoders at all. It is a declaration telling Motive which sender builds your V2 decoders already handle, so decode failures from *unlisted* builds defer cleanly instead of parking instances.",
            },
          ],
        },
        { _tag: "Subheading", text: "Planning a safe rolling upgrade and rollback" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "Rolling forward (V1 to V2):",
              detail:
                "Deploy V2 with V1 in `migrationSources`, V1 in `readsMessagesFrom`, and V2 event/child decoders able to accept any V1 payloads still in flight. Run `StatechartMigration.migrate` or `migrateTree` (or `BrowserMigration.migrate` / `migrateTree` in the browser) to move live instances onto V2. Keep V1 in `migrationSources` and `readsMessagesFrom` until all V1 runners have stopped and delayed retries have drained.",
            },
            {
              lead: "Rolling back (V2 to V1):",
              detail:
                "In this example `Migration.readsMessages(v1Manifest, v2Manifest.lineage)` is `false`. V1 can still accept any payload it decodes. A V2-only message waits for a compatible recipient and blocks later messages in that queue. Check for those messages before rolling back. Any checkpoint already on V2 needs a reverse migration before V1 can open it. To avoid a gap in delivery, deploy readers that handle both formats before writers send the new format.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Test how wire payloads, `Migration.readsMessages`, and recipient decoding interact across rolling upgrades, rollbacks, unlisted senders, and control duties below.",
        },
        rollingRelease,
        {
          _tag: "Code",
          filename: "rolling-runner.ts",
          foldLabel: "Register V2 with readsMessagesFrom and migrationSources",
          expand: false,
          language: "ts",
          code: `import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartStorage } from "@radiantops/motive-storage"
import { Effect } from "effect"
import { OrderV1, OrderV2 } from "./order-revisions.js"
import { v1Manifest, v2Manifest } from "./release-check.js"

const timers = { PackTimeout: () => "30 minutes" as const }

export const bootRollingV2Runner = Effect.gen(function* () {
  // Preserve the provider versions recorded in the V1 checkpoint.
  const v1Source = yield* OrderV1.registration({ timers }, { lineage: v1Manifest.lineage })
  const runner = ClusterStatechartEngine.layerSingle({ migrationSources: [v1Source] })

  return yield* Effect.gen(function* () {
    yield* OrderV2.register({ timers }, { lineage: v2Manifest.lineage })
    // Hold the runner open until the host interrupts this Effect.
    return yield* Effect.never
  }).pipe(Effect.provide(runner))
}).pipe(Effect.provide(StatechartStorage.layerSqlite({ filename: "orders.sqlite" })))`,
        },
      ],
    },
    {
      id: "error-phases",
      heading: "4. Reading CheckpointIncompatible and StorageError phases",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Before you retry a command, check the error’s `phase`. For `StorageError` in phase `AfterCommit`, check `operation` too. A missing reply can leave the outcome unknown.",
        },
        { _tag: "Subheading", text: "`CheckpointIncompatible.phase`" },
        {
          _tag: "Paragraph",
          text: '`CheckpointIncompatible` reports `{ chartName, instanceId, seq, artifact, phase, evidence }`. On Cluster, a stored manifest mismatch sets `artifact: "ManifestMismatch"` while a schema decode failure sets `artifact: "Head"`. On Browser IndexedDB, both report `artifact: "Head"` with the underlying cause in `evidence`.',
        },
        {
          _tag: "Table",
          headers: ["`phase`", "Did this attempt commit?", "When it happens", "Safe next action"],
          rows: [
            [
              "`Read`",
              "No",
              "`snapshot`, `changes`, `timeline`, `readView`, or `resourceLedger` cannot match the manifest or decode the checkpoint.",
              "Inspect with `StatechartInspect`, deploy a compatible release, or migrate the instance.",
            ],
            [
              "`BeforeCommit`",
              "No (though a repeated keyed request may have committed earlier)",
              "A write could not open the checkpoint (`ManifestMismatch` / `Head`), or an incoming message from an unlisted build failed to decode.",
              "For checkpoints, migrate or route to a compatible runner. For cross-machine messages, let delivery retry while the compatible release rolls out.",
            ],
            [
              "`Reply`",
              "**Yes**",
              'Another runner committed the step on a different release, and only decoding the returned snapshot or decision plan (`artifact: "Snapshot"` / `"Plan"` / `"Head"`) failed on this caller.',
              "**Never** retry an unkeyed send. For keyed sends (`PrimaryKey` / `messageId`), retry only with the exact original key and payload so receipt deduplication returns the committed answer.",
            ],
          ],
        },
        { _tag: "Subheading", text: "`StorageError.phase`" },
        {
          _tag: "Paragraph",
          text: "`StorageError` reports `{ chartName, instanceId, operation, phase, evidence }`.",
        },
        {
          _tag: "Table",
          headers: ["`phase`", "Did this attempt commit?", "Safe next action"],
          rows: [
            ["`Read`", "No", "Check database or IndexedDB availability and retry the read."],
            [
              "`BeforeCommit`",
              "No",
              "Check the storage log (for example lock contention, `StaleEpochOrSequence`, or `MigrationFenceActive`). Safe to retry once the condition clears.",
            ],
            [
              "`AfterCommit` with a readback failure such as `ReplyHistoryPruned`",
              "**Yes.** The change committed, but readback failed.",
              "Recover the receipt or read the committed head with `StatechartInspect`. Do not repeat an unkeyed send.",
            ],
            [
              "`AfterCommit` with `ReplyUnavailable`",
              "**Unknown.** The reply is gone.",
              "Inspect `headCheckpoint` and `steps`, or replay within the receipt window using the original `PrimaryKey` and identical encoded bytes.",
            ],
            [
              "`Unknown`",
              "Uncertain",
              "The connection or transaction outcome was lost mid-commit. Inspect `headCheckpoint` and `steps` before issuing a new command, or retry a keyed send with its exact original key and payload.",
            ],
          ],
        },
        {
          _tag: "Code",
          filename: "phase-recovery.ts",
          foldLabel: "Recover a keyed DispatchOrder after a lost reply",
          language: "ts",
          code: `import { Rules, State, Statechart, States } from "@radiantops/motive"
import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect, PrimaryKey, Schema } from "effect"

export class DispatchOrder extends Schema.TaggedClass<DispatchOrder>()("DispatchOrder", {
  orderId: Schema.NonEmptyString,
  requestId: Schema.NonEmptyString,
}) {
  [PrimaryKey.symbol]() {
    return \`\${this.orderId}:\${this.requestId}\`
  }
}

const rules = Rules.of<typeof Order>()
class Order extends State.Compound<Order>()("Order") {
  static states = States.make(() => [Packed, Shipped])
}
class Packed extends State.Atomic<Packed>()("Packed") {
  static rules = rules(this, ({ on }) => [on(DispatchOrder, Shipped)])
}
class Shipped extends State.Done<Shipped>()("Shipped") {}

export const KeyedOrderChart = Statechart.make(Order, { accepts: [DispatchOrder] })

export const dispatchSafely = (orderId: string, requestId: string) =>
  Effect.gen(function* () {
    const client = (yield* KeyedOrderChart.client)(Statechart.id(orderId))
    const payload = { orderId, requestId }

    return yield* client.send.DispatchOrder(payload).pipe(
      Effect.catchTags({
        CheckpointIncompatible: (error) => {
          if (error.phase === "Reply") {
            // The step already committed on another release. Retry only with the exact same key.
            return Effect.succeed({
              action: "retry-keyed" as const,
              reason: error.message,
              seq: error.seq,
            })
          }
          // BeforeCommit or Read: this attempt wrote nothing.
          return Effect.succeed({
            action: "migrate-or-reroute" as const,
            reason: error.message,
            phase: error.phase,
          })
        },
        StorageError: (error) =>
          Effect.gen(function* () {
            if (error.phase === "BeforeCommit" || error.phase === "Read") {
              return { action: "safe-to-retry" as const, reason: error.message }
            }
            // AfterCommit or Unknown: inspect cold storage before acting again.
            const inspect = yield* StatechartInspect
            const head = yield* inspect.headCheckpoint({
              chartName: KeyedOrderChart.name,
              instanceId: orderId,
            })
            return {
              action: "reconcile-from-head" as const,
              reason: error.message,
              observedSeq: head?.seq ?? 0,
            }
          }),
      }),
    )
  })`,
        },
        { _tag: "Subheading", text: "Where to go next" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "[Migrations](/docs/versioning-and-migrations/migrations):",
              detail:
                "Build a full `Migration.make` transformation, restore V2 configurations without replaying `entry()` actions, disposition live timers, activities, children, history bookmarks, and Resources, and coordinate parent-child upgrades with `StatechartMigration.migrateTree` and `BrowserMigration.migrateTree` (plus `" +
                migrationExampleId +
                "` in the [Playground](/playground?example=" +
                migrationExampleId +
                ")).",
            },
            {
              lead: "[Operations](/docs/operations/overview):",
              detail:
                "Run cold storage triage with `StatechartInspect`, inspect open migration fences with `openFences`, clear stranded epochs with `StatechartMigration.recoverOrphaned` or `abort`, and retire completed instance trees safely with `Purge.purgeEndedTree`.",
            },
            {
              lead: "[Determinism, Canonical IR, and Identity](/docs/understand/determinism-canonical-ir-and-identity):",
              detail:
                "See how `ruleDigest`, `stableId`, `Statechart.named`, child IDs, and `PrimaryKey` receipts derive their durable identities.",
            },
          ],
        },
      ],
    },
  ],
})
