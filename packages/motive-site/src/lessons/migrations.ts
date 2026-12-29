import { bench, treeUpgrade } from "../demos/migrations/MigrationsExplorables.js"
import { playgroundSummary } from "../playground/PlaygroundExamples.js"
import type { PlaygroundExample } from "../contracts.js"
import type { PublishedLesson } from "./authoring.js"
import { defineLesson } from "./authoring.js"
import { exhibits } from "../scenarios/exhibits.js"
import { sources } from "./sources/migrations.js"
import { AccountV1 } from "./charts/account.js"

const { lesson } = defineLesson({
  id: "versioning-and-migrations/migrations",
  title: "Migrations",
  pageLayout: "hub",
  examplePrefix: "migrations",
  deck: "Upgrade running machines in place: construct valid V2 snapshots without replaying entry actions, account for every live timer, activity, child, and Resource, and coordinate parent-child trees with fences and receipts.",
  summary:
    "Live instance migration in Motive: CheckpointIncompatible, Migration.make, to.restore, obligation dispositions, typed rejections, receipts, AlreadyMigrated, and bottom-up tree upgrades with migrateTree.",
  keywords: [
    "migration",
    "Migration.make",
    "restore",
    "dispositions",
    "retain",
    "cancel",
    "replace",
    "release",
    "publish",
    "CheckpointIncompatible",
    "ManifestMismatch",
    "AlreadyMigrated",
    "migrateTree",
    "fences",
    "receipts",
  ],
  symbols: [
    "Migration.make",
    "Migration.source",
    "Migration.prepare",
    "Migration.retain",
    "Migration.cancel",
    "Migration.replace",
    "Migration.release",
    "Migration.publish",
    "Migration.History.clear",
    "Migration.History.carry",
    "StatechartMigration.migrate",
    "StatechartMigration.migrateTree",
    "BrowserMigration.migrate",
    "BrowserMigration.migrateTree",
  ],
  diagnostics: [
    "CheckpointIncompatible",
    "MigrationSourceTimerMustBeDispositioned",
    "MigrationRunningActivityCannotReplace",
    "MigrationWaitingActivityMismatch",
    "MigrationBoundOutputObligationRequiresItsLiveAttempt",
    "MigrationHistoryMustMatchSource",
    "MigrationHistoryMustMatchDestination",
    "MigrationFenceActive",
    "SnapshotParentMustBeActive",
    "SnapshotParallelMustSelectEveryRegion",
  ],
  beats: [],
  exercises: [],
  proseSections: [
    {
      id: "when-you-actually-need-one",
      heading: "When you actually need a migration",
      blocks: [
        {
          _tag: "Paragraph",
          text: "If you deploy a new build whose manifest (including any release and build lineage) still matches stored checkpoints and whose decoders can still read every stored checkpoint and resume plan, you do not need a migration step at all. Existing instances wake up on the new runner and keep going.",
        },
        {
          _tag: "Paragraph",
          text: "The moment you make an incompatible change (renaming a persisted field, splitting a compound choice into parallel regions, changing a timer's input schema, reshaping a state tree, or bumping the chart's release or build lineage), an unmigrated checkpoint cannot open directly on the new release. Instead of silently corrupting state or dropping live timers, the engine refuses it with `CheckpointIncompatible`, naming the `chartName`, `instanceId`, `seq`, `artifact` (such as `ManifestMismatch` when the stored manifest or release lineage differs, even if the schemas themselves could still decode), and `phase`.",
        },
        { _tag: "Paragraph", text: "Pay attention to `phase`:" },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "",
              detail:
                "`BeforeCommit` or `Read` means nothing was written. The stored V1 checkpoint and its work are completely untouched.",
            },
            {
              lead: "",
              detail:
                "`Reply` means the step already committed on another release and only decoding the response failed on this caller. Never blindly retry an unkeyed send after a `Reply` mismatch; retry only with the original event key so deduplication hands back the committed answer.",
            },
          ],
        },
        { _tag: "Paragraph", text: "For an incompatible rollout, the sequence is straightforward:" },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "",
              detail:
                "Pass the V1 chart registration in `migrationSources` when configuring `ClusterStatechartEngine.layerSingle` or `BrowserStatechartEngine.layer`. That supplies V1 decoders so the new runner can read unmigrated V1 checkpoints and resume plans while V2 is the active release.",
            },
            { lead: "", detail: "Declare the transformation with `Migration.make`." },
            {
              lead: "",
              detail:
                "Run `StatechartMigration.migrate` or `StatechartMigration.migrateTree` on SQL hosts (or `BrowserMigration.migrate` and `BrowserMigration.migrateTree` on browser IndexedDB) to promote live instances onto V2.",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "Keep `migrationSources` and `readsMessagesFrom` distinct. `migrationSources` installs prior chart decoders so the new runner can open unmigrated checkpoints during migration. `readsMessagesFrom` installs no decoders; it declares which older sender release and build lineages the V2 release's own decoders are expected to read for stamped in-flight messages (`Birth`, `Send`, `ChildEmit`, `ChildOutcome`). If an incoming message from an unlisted sender build fails to decode, the runner refuses delivery with `CheckpointIncompatible` so the sender can retry after deployment. Keep old `migrationSources` and compatible `readsMessagesFrom` entries in place until live upgrades, delayed deliveries, and rollbacks have drained; a live migration transforms persisted instances, not messages already sitting on the wire.",
        },
      ],
    },
    {
      id: "reshaping-a-live-decision",
      heading: "Reshaping a live Decision from V1 to V2",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Take a concrete rollout. You have a review pipeline where `Graph` spawns a `Node`, and each `Node` spawns a `Decision` for an active review card.",
        },
        {
          _tag: "Paragraph",
          text: "In V1, a `Decision` inside `Working` has a compound `Ready` state: a card is either `InInbox` or `Deferred`. `Working` arms a 30-minute `ReviewSla` timer and runs an `EnrichCard` activity that pulls context for the reviewer. `Working` also keeps a `LastWorking` deep history bookmark so pausing and resuming a card brings back whether it was in the inbox or deferred.",
        },
        {
          _tag: "Paragraph",
          text: "Now product wants fact verification to run alongside review. A reviewer should be able to defer a card while fact verification keeps running. So in V2, `Ready` changes from a `State.Compound` into a `State.Parallel` with two regions:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { lead: "", detail: "`Review`: `InInbox | Deferred`" },
            { lead: "", detail: "`FactVerification`: `FactIdle | Verifying | Verified`" },
          ],
        },
        {
          _tag: "Paragraph",
          text: "And V2 bumps the default `ReviewSla` duration for brand-new cards from 30 minutes to 60 minutes.",
        },
        {
          _tag: "Paragraph",
          text: "Here is the real question for every card already sitting in production:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "",
              detail:
                "A deferred card has a `ReviewSla` ticking down to `10:30 UTC`. Upgrading at `10:12 UTC` should keep that `10:30` deadline, not hand the card a fresh hour.",
            },
            {
              lead: "",
              detail:
                "`Working` has an `entry()` action that tracks lifecycle counters or kicks off work. Upgrading a live card must land it directly in V2 without replaying `entry()` as if the card just entered `Working` for the first time.",
            },
            {
              lead: "",
              detail:
                "A card currently `Paused` has a `LastWorking` bookmark pointing at V1's `Ready.Deferred`. That path no longer exists under V2's parallel `Ready`.",
            },
            {
              lead: "",
              detail:
                "Some cards might not even be eligible for this migration yet (say, an uninitialized round `0` draft). Rejecting them should leave them running on V1, untouched.",
            },
          ],
        },
        { _tag: "Paragraph", text: "That is what `Migration.make` models directly." },
        { _tag: "Code", language: "ts", filename: "decisionV1.ts", code: sources.decisionV1 },
        { _tag: "Code", language: "ts", filename: "decisionV2.ts", code: sources.decisionV2 },
        {
          _tag: "Code",
          language: "ts",
          filename: "decision-migration.ts",
          expand: true,
          code: `import { Migration, Selection } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"
import * as V1 from "./decisionV1.js"
import * as V2 from "./decisionV2.js"

const MigrationRejected = Schema.TaggedStruct("MigrationRejected", {
  reason: Schema.NonEmptyString,
})

const v1Root = V1.DecisionV1Chart.select()

export const DecisionMigration = Migration.make({
  migrationId: "decision-v2-parallel-verification",
  from: V1.DecisionV1Chart,
  to: V2.DecisionV2Chart,
  rejection: MigrationRejected,
  migrate: (source) =>
    Effect.gen(function* () {
      const root = Option.getOrThrow(Selection.option(v1Root, source.snapshot)).state
      if (root.round < 1) {
        return yield* Effect.fail(
          MigrationRejected.make({ reason: "Cards on round 0 cannot migrate yet" }),
        )
      }

      // Paused cards have no live ReviewSla or EnrichCard, but they do carry a history bookmark.
      const paused = source.snapshot.at(V1.Paused)
      if (Option.isSome(paused)) {
        return yield* V2.DecisionV2Chart.restore({
          _tag: "Running",
          configuration: [
            new V2.Decision({ cardId: root.cardId, round: root.round }),
            new V2.Paused({ reason: paused.value.reason }),
          ],
          history: Migration.History.clear(source.history),
        })
      }

      const sla = source.timer(V1.ReviewSla)
      const enrich = source.activity(V1.EnrichCard)
      if (Option.isNone(sla)) {
        return yield* Effect.fail(
          MigrationRejected.make({ reason: "Working card is missing ReviewSla" }),
        )
      }

      const isDeferred = Option.isSome(source.snapshot.at(V1.Deferred))

      return yield* V2.DecisionV2Chart.restore({
        _tag: "Running",
        configuration: [
          new V2.Decision({ cardId: root.cardId, round: root.round }),
          new V2.Working(),
          new V2.Ready(),
          new V2.Review(),
          isDeferred ? new V2.Deferred() : new V2.InInbox(),
          new V2.FactVerification(),
          new V2.FactIdle(),
        ],
        history: Migration.History.clear(source.history),
        dispositions: {
          sla: Migration.retain(sla.value, V2.ReviewSlaV2),
          ...(Option.isSome(enrich) ? { enrich: Migration.retain(enrich.value, V2.EnrichCardV2) } : {}),
        },
      })
    }),
})`,
        },
        {
          _tag: "Paragraph",
          text: "A few details in that declaration matter more than they look at first glance:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "`from.name` and `to.name` must match.",
              detail:
                'If you renamed the root state class (say `Account` to `Ledger`), keep the chart\'s durable identity aligned with `.pipe(Statechart.named("Account"))` so `Migration.make` recognizes them as two releases of the same chart.',
            },
            {
              lead: "`to.restore` skips entry actions.",
              detail:
                "Construct every active destination state instance explicitly, even states whose fields have defaults. Motive normalizes them into document order and validates every constructor input and codec without running `entry()` rules. Omit an enclosing parent (such as leaving out `FactVerification` while keeping `FactIdle`) and restoration dies with `SnapshotParentMustBeActive`. Omit an entire parallel region (both `FactVerification` and `FactIdle`) and it dies with `SnapshotParallelMustSelectEveryRegion`.",
            },
            {
              lead: "Terminal targets work too.",
              detail:
                'Besides `"Running"`, `to.restore` accepts `"Done"` (with `value`), `"Error"` (with modeled `cause`), `"Escalated"` (with boundary or defect `cause`), `"Interrupted"`, and `"Cancelled"`. Each still requires a matching `configuration`.',
            },
            {
              lead: "Typed rejection vs. restoring `Error`.",
              detail:
                'Failing inside `migrate` with `MigrationRejected` aborts preparation and leaves the instance running on V1 with its sequence unchanged. Returning `to.restore({ _tag: "Error", ... })` commits the migration and ends the instance on V2. Pick rejection when an instance is not ready to move yet; pick terminal restoration when moving it to a failed V2 state is the business decision.',
            },
            {
              lead: "Reading source state.",
              detail:
                "Inside `migrate(source)`, you can read individual states with `source.snapshot.at(V1.Paused)` or reuse existing V1 Selections with `Selection.option(v1Root, source.snapshot)`. Because `migrate` returns an `Effect`, it can also call Effect services to compute destination fields or decide whether to reject.",
            },
          ],
        },
      ],
    },
    {
      id: "accounting-for-live-work",
      heading: "Accounting for every live obligation",
      blocks: [
        {
          _tag: "Paragraph",
          text: "Most schema migration tools only transform JSON blobs. That breaks down the second a running machine owns a ticking timer, an in-flight async job, a Resource grant, or a child machine.",
        },
        {
          _tag: "Paragraph",
          text: "Motive forces you to account for every live obligation on the source snapshot before a migration can prepare. Look up each live item with the token helpers on `source`:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            { lead: "", detail: "`source.timer(site, key?)`" },
            { lead: "", detail: "`source.activity(site, key?)`" },
            { lead: "", detail: "`source.child(site, key?)`" },
            { lead: "", detail: "`source.resourceProvider(site)`" },
            { lead: "", detail: "`source.resourceGrant(site, grant)`" },
            {
              lead: "",
              detail: "`source.publications` (each committed publication requires `Migration.publish`)",
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "For every token present on the source, pass exactly one disposition into `to.restore({ ..., dispositions })`. If you forget one, claim the same token twice, point two tokens at the same destination mount and member key (family members with distinct keys can share a mount), or pass a token borrowed from a different preparation, local validation in `Migration.prepare` refuses the migration before any child cancellation or destination checkpoint commit runs.",
        },
        bench,
        {
          _tag: "Table",
          headers: ["Live obligation", "Allowed dispositions", "What it guarantees"],
          rows: [
            [
              "Timer",
              "`retain`, `cancel`, `replace`",
              "`retain` keeps the original absolute deadline and Ref, even across a renamed occurrence (an alias routes late firings for the old address to the retained Ref). `cancel` drops the deadline and suppresses re-arming during restore. `replace` requires a Running destination that actually arms the timer and resolves a fresh deadline via `resolveTimer`.",
            ],
            [
              "Running Activity",
              "`retain`, `cancel`",
              "`retain` preserves compatible identity, input, invocation ID, attempt count, retry journal, and Resource uses across runners or renamed sites. `cancel` schedules a `Stop` intent for the old fiber, unless outstanding bound Output authority still requires the live attempt (in which case cancellation fails with `MigrationBoundOutputObligationRequiresItsLiveAttempt`). Direct `replace` fails (`MigrationRunningActivityCannotReplace`).",
            ],
            [
              "Retrying Activity",
              "`retain`, `cancel`, `replace`",
              "`retain` keeps the committed retry deadline and journal. `cancel` drops the wait without stopping a fiber. `replace` starts a fresh invocation at attempt 1 with an empty journal.",
            ],
            [
              "Waiting Activity",
              "`retain`, `cancel`",
              "Waiting attempts hold no partial set of other permits while queued at the waiting provider. `retain` keeps the exact address, queue position, admission contract, input, and bound output delegations. `cancel` withdraws ungranted requests, releases existing grants as `Cancelled`, and ignores stale wakes. Direct `replace` is refused (`MigrationWaitingActivityMismatch`).",
            ],
            [
              "Publishing Activity",
              "`retain`, `cancel`, `replace` (plus `Migration.publish` for every committed path)",
              "`retain` at the exact address delivers the saved outcome without running the handler again. `cancel` or `replace` suppresses delivery of that outcome. Across all three choices (including cancellation and replacement), every already-committed publication path still requires an explicit `Migration.publish` disposition so committed publications finish.",
            ],
            [
              "Resource Provider & Grants",
              "`retain` (and `release` for grants on a cancelled child subtree)",
              "`retain` preserves the provider's ledger identity, contract, pending publications, detached expiry timers, and scheduling coordinates. Tree migration can move or rename a retained provider without changing its ledger (fixed mount in 0.1.2; movable on SQL in post-0.1.2 releases). Native IndexedDB requires a fixed mount address and rejects moves or renames when it migrates the provider's owner. `Migration.release(grant)` is only valid after acknowledged cancellation of the child subtree holding that grant.",
            ],
            [
              "Child Chart",
              "`retain` (optional revised input), `cancel`, `replace`",
              '`retain` leaves the child\'s own checkpoint alone while preserving its identity, attempt, and retry state. `cancel` and `replace` on an active child require an idempotent `cancelChild` callback returning durable subtree cancellation acknowledgement (`{ status: "cancelled", birth }`).',
            ],
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Subtle traps worth catching early",
          text: "Use the exact handle you passed to `spawn`. If a parent spawned a forward contract with `spawn(peers.Step)`, call `source.child(peers.Step)`. Passing the closed `StepChart` implementation can share the same chart name and still return `Option.none()`.\n\nDo not copy `source.history`. `Migration.History.clear(source.history)` checks the exact reference issued for that preparation. Passing `[...source.history]` fails with `MigrationHistoryMustMatchSource`. When you want to preserve a compatible bookmark across compatible paths, use `Migration.History.carry(id, V2.LastWorking)`; if the underlying subtree changed shape (like `Ready` becoming Parallel), carrying fails with `MigrationHistoryMustMatchDestination` so a broken bookmark cannot crash a future `Resume`.\n\nCancelled single mounts stay quiet. Cancelling a single timer or activity that still exists on the destination state suppresses re-arming during restore. If you want a fresh timer, or a fresh attempt on a Retrying or Publishing Activity, use `Migration.replace` instead (Running and Waiting Activities cannot be replaced in place).",
        },
      ],
    },
    {
      id: "commits-receipts-and-idempotency",
      heading: "Atomic commits, receipts, and AlreadyMigrated",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Migration.prepare` is driver-independent, effectful preparation. It runs your effectful `migrate` transform, validates the restoration and local obligations, resolves any new or replacement timers once via `resolveTimer`, and runs `cancelChild` durable subtree cancellation acknowledgements only after local checks pass, returning a complete `Migration.Prepared` decision. Because `cancelChild` acts on live child subtrees before the parent commits, a cancelled child can remain cancelled if the parent later fails to commit; repeating the migration must recognize that cancelled birth.",
        },
        {
          _tag: "Paragraph",
          text: "On a durable host, `StatechartMigration.migrate` (from `@radiantops/motive-storage`) or `BrowserMigration.migrate` (from `@radiantops/motive-browser`) coordinates with the live migration participant and storage:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "",
              detail:
                "It reads the current head and receipt together so a concurrent migration cannot look like a fresh V1 instance.",
            },
            {
              lead: "",
              detail:
                'If the current head already carries a matching receipt for this `migrationId`, it returns `{ _tag: "AlreadyMigrated", migrationId, sourceSeq, seq, epoch }` without writing anything.',
            },
            {
              lead: "",
              detail:
                "Otherwise it fences the instance, decodes V1 via `migrationSources`, runs `Migration.prepare`, stops retiring fibers on the active owner, and commits five things in one storage transaction: the new V2 checkpoint, a `Migrate` step at `seq + 1`, outbox duties, a migration receipt keyed by `(instance, migrationId, sourceSeq)`, and fence closure.",
            },
            {
              lead: "",
              detail:
                "Once committed, it wakes the migrated instance so retained timers, retries, and handlers resume on V2.",
            },
          ],
        },
        {
          _tag: "Code",
          language: "ts",
          filename: "upgrade-one.ts",
          code: `import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartMigration, StatechartStorage } from "@radiantops/motive-storage"
import { Effect } from "effect"
import * as V1 from "./decisionV1.js"
import * as V2 from "./decisionV2.js"
import { DecisionMigration } from "./decision-migration.js"

export const upgradeOne = (instanceId: string) =>
  Effect.gen(function* () {
    const handlers = {
      activities: { EnrichCard: () => Effect.void },
      retries: { EnrichRetry: () => ({ times: 2 }) },
    }
    const v1Source = yield* V1.DecisionV1Chart.registration(
      { ...handlers, timers: { ReviewSla: () => 1_800_000 } },
      { lineage: { release: "1", build: "decision-v1" } },
    )

    const runner = ClusterStatechartEngine.layerSingle({
      migrationSources: [v1Source],
    })

    return yield* Effect.gen(function* () {
      yield* V2.DecisionV2Chart.register(
        { ...handlers, timers: { ReviewSla: () => 3_600_000 } },
        {
          lineage: {
            release: "2",
            build: "decision-v2",
            readsMessagesFrom: [{ release: "1", build: "decision-v1" }],
          },
        },
      )

      // First run commits seq -> seq + 1 and writes the receipt.
      // For a spawned child whose ancestors are not already fenced, pass reserveAncestors: true.
      const first = yield* StatechartMigration.migrate({
        declaration: DecisionMigration,
        instanceId,
        reserveAncestors: true,
      })
      // Retrying while that migration step is still head returns AlreadyMigrated.
      const retry = yield* StatechartMigration.migrate({
        declaration: DecisionMigration,
        instanceId,
        migrationEpoch: first.epoch,
        reserveAncestors: true,
      })

      return { first, retry }
    }).pipe(Effect.provide(runner))
  }).pipe(Effect.provide(StatechartStorage.layerSqlite({ filename: "decisions.sqlite" })))`,
        },
        {
          _tag: "Paragraph",
          text: "If an instance is parked (`MigrationParkedInstance`) or its sequence moved while you prepared (`MigrationSourceChanged`), storage rejects the commit and leaves the live head intact. When upgrading a child without migrating its ancestors, `reserveAncestors: true` tells storage to fence the ownership path for that single call and close the ancestor fences when it finishes.",
        },
        {
          _tag: "Paragraph",
          text: "One nuance on idempotency: single-instance `migrate` only returns `AlreadyMigrated` when the current head still carries a matching receipt for that `migrationId`. Once the migrated instance advances to a subsequent ordinary step, calling single-instance `migrate` again fails with `CheckpointIncompatible` whenever the source and destination releases are distinguishable (for example, distinct `lineage` versions or incompatible schemas). If two releases share identical unversioned manifests, storage cannot tell them apart and a repeated migration can reapply. Use `migrateTree` with distinct `lineage` releases when retries must stay safe after later steps or for machines born directly on V2. And if you later roll an instance back to V1 with a reverse migration, running the forward `migrationId` again will legitimately apply because the instance is back on V1.",
        },
      ],
    },
    {
      id: "fencing-and-migrating-trees",
      heading: "Fencing parent-child trees and committing bottom-up",
      blocks: [
        {
          _tag: "Paragraph",
          text: "When `Graph` owns `Node` and `Node` owns `Decision`, migrating one machine at a time is error-prone: a running parent can deliver a V1 child send while the child is mid-upgrade, or a partial crash halfway through leaves you guessing which descendants already moved.",
        },
        {
          _tag: "Paragraph",
          text: "`StatechartMigration.migrateTree` (and `BrowserMigration.migrateTree` for browser IndexedDB) handles the whole hierarchy under one deterministic epoch derived from `(root, sourceSeq, migrationId)`:",
        },
        {
          _tag: "List",
          ordered: true,
          items: [
            {
              lead: "Walk the tree and reserve fences top-down (`Graph` -> `Node` -> `Decision`).",
              detail:
                "It walks running and retrying descendants, checks for parked machines (`MigrationParkedInstance`), ownership cycles (`MigrationCycleDetected`), and mismatched declarations, and opens fences top-down (after locking the discovered tree on SQL) so ordinary commits cannot interleave across the hierarchy.",
            },
            {
              lead: "Verify participant decoding under the fences.",
              detail:
                "Before committing the first migrated checkpoint, every selected participant verifies that it can decode its source checkpoint while the fences hold the tree still.",
            },
            {
              lead: "Commit bottom-up (`Decision` -> `Node` -> `Graph`).",
              detail:
                "Each machine commits its V2 checkpoint, receipt, and fence closure atomically. Because leaves commit first, a parent never points at a V2 child contract while its child is still stuck on V1.",
            },
          ],
        },
        { _tag: "Code", language: "ts", filename: "migrationV1.ts", code: exhibits.migrationV1 },
        { _tag: "Code", language: "ts", filename: "migrationV2.ts", code: exhibits.migration },
        {
          _tag: "Code",
          language: "ts",
          filename: "migrate-tree.ts",
          code: `import { StatechartMigration } from "@radiantops/motive-storage"
import { Option } from "effect"
import { DecisionMigration, GraphMigration, NodeMigration } from "./migrationV2.js"

export const upgradeTree = (rootId: string) =>
  StatechartMigration.migrateTree({
    declaration: GraphMigration,
    rootId,
    child: (candidate) => {
      if (candidate.chartName === "Node") {
        return Option.some(StatechartMigration.child(NodeMigration))
      }
      if (candidate.chartName === "Decision") {
        return Option.some(StatechartMigration.child(DecisionMigration))
      }
      return Option.none()
    },
  })`,
        },
        {
          _tag: "Paragraph",
          text: "What if the process crashes right after `Decision` commits, before `Node` and `Graph` finish?",
        },
        {
          _tag: "Paragraph",
          text: "`Decision` stays on V2 with its migration receipt recorded under that epoch. When you run `upgradeTree(rootId)` again:",
        },
        {
          _tag: "List",
          ordered: false,
          items: [
            {
              lead: "",
              detail:
                "Tree planning sees `Decision`'s matching receipt under the same epoch (or its distinct V2 release lineage) and counts it as already upgraded.",
            },
            { lead: "", detail: "Only `Node` and `Graph` run and commit." },
            {
              lead: "",
              detail:
                'The returned `{ root, epoch, committed }` lists only the newly committed instances (`Node` and `Graph`), and running `upgradeTree(rootId)` a third time returns `{ root: { _tag: "AlreadyMigrated", ... }, committed: [] }`.',
            },
          ],
        },
        {
          _tag: "Paragraph",
          text: "If a migration fails cleanly in-process, `migrateTree` closes every fence it opened. After a hard process crash mid-flight, fence recovery depends on the driver: on SQL, abandoned fences block retries with `MigrationFenceActive` until an operator confirms the epoch is idle and clears them with `StatechartMigration.abort({ epoch })` or `StatechartMigration.recoverOrphaned`. On browser IndexedDB, only one resident worker owns the database at a time, so `BrowserStatechartEngine.layer` automatically recovers abandoned fence reservations during startup before `beforeReady` runs, with no manual abort needed.",
        },
        treeUpgrade,
        {
          _tag: "Callout",
          tone: "warning",
          title: "Select every ancestor on the path",
          text: "`migrateTree` only descends to upgrade beneath parents you selected. If your `child` callback returns `Option.none()` for `Node`, it skips `Node`'s `Decision` children too (though planning still inspects declined branches for parked instances and cycles).\n\n`child` visits only live `Running` descendants. For a `Retrying` child, the parent keeps the retry deadline without invoking `child`. During a rolling deploy where old and new runners overlap, give each release a distinct version with `lineage` and re-run `migrateTree` after old runners drain. Without distinct release versions, identical manifests cannot distinguish which release saved a machine, risking double migration or migrating a child born on V2.",
        },
        {
          _tag: "Paragraph",
          text: "For a standalone Node + SQLite runnable script that exercises `ClusterStatechartEngine.layerSingle({ migrationSources })`, `StatechartMigration.migrate`, and `findMigrationReceipt`, see `migration-commit-01` in the [Playground](/playground?example=migration-commit-01).",
        },
      ],
    },
  ],
})

// Keep the published Playground URLs independent of the lesson's old beat numbers.
export const migrations: PublishedLesson = {
  lesson,
  examples: [
    "Inspect the v1 state and timer",
    "Restore v2 without replaying entry actions",
    "Retain the original deadline",
  ].map((title, index) => {
    const example: PlaygroundExample = {
      id: "account-0" + (index + 1),
      title: "Migrations · " + title,
      filename: "account.ts",
      mode: "browser",
      lessonId: lesson.id,
      chart: AccountV1,
      summary: "",
      sourceCode: sources.account,
    }
    return { ...example, summary: playgroundSummary(example) }
  }),
}
