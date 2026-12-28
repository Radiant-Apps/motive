import { exhibits } from "../scenarios/exhibits.js"
import { Migration, type Simulator } from "@radiantops/motive"
import { DateTime, Effect, Option } from "effect"
import { LiveDemo } from "../components/LiveDemo.js"
import { defineLesson, excerpt } from "./authoring.js"
import { Account, AccountV1, AccountV2, Ledger, account, lineage, prepare } from "./charts/account.js"
import { action, evidence, experiment, readout, restoredFrame, valueOf } from "./runtime.js"
import { sources } from "./sources/migrations.js"

interface Run {
  readonly before: Simulator.Simulator<typeof AccountV1>
  readonly decision?: Migration.Prepared<typeof AccountV2>
}
function deadline(at: number | undefined) {
  return at === undefined ? "None" : DateTime.formatIso(DateTime.makeUnsafe(at))
}

const createRuntime = experiment<Run>(
  () => ({ before: Effect.runSync(account) }),
  ({ before, decision }) => {
    const frame = decision?.snapshot ?? before.snapshot
    const balance = Option.getOrThrow(before.snapshot.at(Account)).balance
    const ledger = decision && Option.getOrThrow(decision.snapshot.at(Ledger))
    const initialDue = before.snapshot.timers[0]?.deadline
    const currentDue = frame.timers[0]?.deadline
    const initial = evidence(
      before,
      [action("migrate", "Prepare v2", "advance", !decision)],
      [
        readout("Account.balance (v1)", balance),
        readout(
          "Ledger.availableBalance",
          ledger?.availableBalance ?? "None",
          ledger ? "active" : "neutral",
        ),
        readout("Ledger.currency", ledger?.currency ?? "None"),
        readout(
          "Review deadline",
          deadline(currentDue),
          decision && initialDue === currentDue ? "ok" : "neutral",
        ),
        readout("Original deadline", deadline(initialDue)),
        readout("Entry executions", ledger?.entries ?? "Awaiting v2"),
        readout("Retained obligations", decision?.retained.length ?? 0),
        readout("Destination release", lineage.release),
      ],
    )
    if (!decision) return initial
    if (!decision.committed || decision.outcome !== "Handled") throw new Error("Migration did not prepare")
    return {
      ...initial,
      seq: frame.seq,
      activePaths: frame.configuration,
      trace: [
        ...initial.trace,
        restoredFrame(AccountV2, {
          seq: frame.seq,
          trigger: "Migration.prepare",
          outcome: decision.outcome,
          summary: `Prepared v2 · ${decision.microsteps} microsteps`,
          activePaths: frame.configuration,
        }),
      ],
    }
  },
  ({ before }) => ({ before, decision: Effect.runSync(prepare(before)) }),
)

const program = sources.account
const shared = { runtimeKey: "account", program, chart: AccountV1, createRuntime }
export const migrations = defineLesson({
  id: "versioning-and-migrations/migrations",
  title: "Migrations",
  examplePrefix: "account",
  companionScenario: "migration",
  deck: "Upgrade a running Account chart from v1 to v2 by renaming fields, adding a currency, and keeping its review deadline intact.",
  summary:
    "The review deadline is set for 10:30 UTC. Prepare v2 at 10:12 and verify that the original deadline stays unchanged.",
  keywords: ["Account", "version", "lineage", "retention", "timer", "restore", "migration"],
  symbols: [
    "Migration.Lineage",
    "Migration.make",
    "Migration.source",
    "Migration.retain",
    "Migration.prepare",
    "stableId",
    "migrateTree",
  ],
  diagnostics: ["CheckpointIncompatible"],
  boundaryCards: [
    {
      title: "Three layers of a chart migration",
      columns: [
        {
          title: "Declaration",
          items: ["Migration.make", "Names the migration ID along with the source and target charts."],
        },
        {
          title: "State restoration",
          items: [
            "chart.restore",
            "Builds valid target states and accounts for every active timer, activity, and child.",
          ],
        },
        {
          title: "Storage commit",
          items: [
            "Participant commit",
            "Checks ownership and source sequence, then writes the migrated checkpoint and receipt.",
          ],
        },
      ],
      caption: "A new deployment can keep decoding old checkpoints while instances migrate over time.",
    },
  ],
  beats: [
    {
      ...shared,
      source: excerpt(program, "import", "export const ReviewV2"),
      focus: ["Migration.Lineage", "static stableId", "arm(Review)"],
      title: "Inspect the v1 state and timer",
      body: "Version 1 holds a balance of `125` and a running `Review` timer. `Migration.Lineage` tracks compatible releases, and `stableId` preserves state identity across a rename.",
    },
    {
      ...shared,
      source: excerpt(program, "export const ReviewV2", "export const upgrade"),
      focus: ["availableBalance:", "entry().update", "arm(ReviewV2)"],
      title: "Restore v2 without replaying entry actions",
      body: "Starting a brand-new `Ledger` increments `entries` and arms a fresh timer. Restoring a migrated instance sets the active state directly, so `entries` stays `0` and `availableBalance` stays `125`.",
    },
    {
      ...shared,
      source: excerpt(program, "export const upgrade"),
      focus: ["AccountV2.restore", "Migration.retain", "Migration.prepare"],
      title: "Retain the original deadline",
      body: "Read the v1 timer token and pass it to `Migration.retain` for `ReviewV2`. `Migration.prepare` produces the migrated step locally; on a durable host, storage checks the source sequence before committing.",
      note: "Tree migrations apply the same fencing rules across multi-level parent/child hierarchies, reserving fences top-down and committing leaves-up.",
    },
  ],
  proseSections: [
    {
      id: "successor-registration",
      heading: "Registering the next release on Cluster",
      blocks: [
        {
          _tag: "Paragraph",
          text: "In the SQLite example `migration-commit-01`, build the v1 registration with its original handlers and lineage. Pass it in `migrationSources` to the next runner on the same database. Register v2 as the active release, then call `StatechartMigration.migrate` for account 42. The source lets the runner read v1 while the migration decides what to carry over.",
        },
        {
          _tag: "Paragraph",
          text: "List builds whose messages v2 understands in `lineage.readsMessagesFrom`. That list cannot convert an old checkpoint.",
        },
        {
          _tag: "Paragraph",
          text: 'In the Playground, `ReviewV2` still names a timer called `Review`. The SQLite example uses `Review.as("BalanceReview")` to rename the occurrence itself. Both releases bind `timers.Review`. Check that the migrated timer has the new name, the old reference and the original deadline. Only a fresh timer gets the new one-hour delay.',
        },
      ],
    },
    {
      id: "participant-receipts",
      heading: "Resuming an interrupted tree migration",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A tree migration reserves fences from the root down and commits from the leaves up. A child can already have its new head when the parent fails. Run the same tree migration again to finish. With versioned releases, it keeps machines that the new release saved, even if they have run since, and upgrades one that was rolled back. If a process was lost, it refuses until an operator closes the abandoned fences.",
        },
        {
          _tag: "Demo",
          view: LiveDemo,
          demo: "migration",
          title: "Live tree upgrade",
          question: "V2 gives reviewers a minute. Which deadline governs a card already in review?",
          options: ["The original deadline", "A fresh minute"],
          outcome:
            "ReviewSla keeps its original deadline. Because the stored receipt matches Graph’s current sequence, retrying returns AlreadyMigrated instead of running the migration twice.",
        },
      ],
    },
    {
      id: "explicit-restoration",
      heading: "Restoring target states without entry actions",
      blocks: [
        {
          _tag: "Paragraph",
          text: "A runner that can decode the checkpoint and resume plan can continue without a migration. Here `Ready` changes from a single choice to a parallel state. Use `Migration.make` to keep the current review and start a separate `FactVerification` region.",
        },
        {
          _tag: "Paragraph",
          text: "Read the old state from `source.snapshot` in `migrate(source)`. Return each active destination state to `restore`. Motive checks parentage, region coverage, and constructor inputs, then restores document order without replaying entry actions.",
        },
        {
          _tag: "Code",
          filename: "migrationV1.ts",
          language: "ts",
          caption: "Original v1 chart declaration (`migrationV1.ts`).",
          code: exhibits.migrationV1,
        },
        {
          _tag: "Code",
          filename: "migrationV2.ts",
          language: "ts",
          caption:
            "Target v2 chart declaration (`migrationV2.ts`) adding the parallel `FactVerification` region.",
          code: exhibits.migration,
        },
        {
          _tag: "Code",
          filename: "decision-migration.ts",
          language: "ts",
          caption:
            "Handles working cards with an active `ReviewSla`, mapping `migrationV1.ts` onto `migrationV2.ts`.",
          code: `import { Migration } from "@radiantops/motive"
import { Option, Schema } from "effect"
import * as V1 from "./migrationV1.js"
import * as V2 from "./migrationV2.js"

const MigrationRejected = Schema.TaggedStruct(
  "MigrationRejected",
  {
    reason: Schema.String,
  },
)

export const DecisionMigration = Migration.make({
  migrationId: "decision-v2-parallel-verification",
  from: V1.DecisionV1Chart,
  to: V2.DecisionV2Chart,
  rejection: MigrationRejected,
  migrate: (source) => {
    const root = Option.getOrThrow(
      source.snapshot.at(V1.Decision),
    )
    const sla = Option.getOrThrow(
      source.timer(V1.ReviewSla),
    )
    const deferred = Option.isSome(
      source.snapshot.at(V1.Deferred),
    )

    return V2.DecisionV2Chart.restore({
      _tag: "Running",
      configuration: [
        new V2.Decision({
          cardId: root.cardId,
          round: root.round,
        }),
        new V2.Working(),
        new V2.Ready(),
        new V2.Review(),
        deferred ? new V2.Deferred() : new V2.InInbox(),
        new V2.FactVerification(),
        new V2.FactIdle(),
      ],
      history: Migration.History.clear(source.history),
      dispositions: {
        sla: Migration.retain(sla, V2.ReviewSlaV2),
      },
    })
  },
})`,
        },
      ],
    },
    {
      id: "obligation-accounting",
      heading: "Handling live timers, activities, resources, and children",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`Migration.prepare` checks that each live obligation has exactly one valid disposition. Preparation fails if you omit an armed timer, claim a token twice, or supply a token from another preparation.",
        },
        {
          _tag: "Paragraph",
          text: "Keep the handle you passed to `spawn`. If a parent used a forward contract in `spawn(peers.Step)`, look up the token with `source.child(peers.Step)`. The implementation `StepChart` can have the same name and still give you `None` from `source.child(StepChart)`. Retain the token against the occurrence the new parent spawns.",
        },
        {
          _tag: "Table",
          headers: ["Live obligation", "Valid dispositions", "What preservation guarantees"],
          rows: [
            [
              "Timer",
              "`retain`, `cancel`, `replace`",
              "Retaining keeps the original absolute deadline. A renamed occurrence needs the old address alias and the matching live Ref.",
            ],
            [
              "Running Activity",
              "`retain`, `cancel`",
              "Retaining preserves input, invocation ID, attempt count, and retry journal.",
            ],
            [
              "Retrying Activity",
              "`retain`, `cancel`, `replace`",
              "Retain the chosen deadline or replace the wait with a fresh attempt and journal.",
            ],
            [
              "Waiting Activity",
              "`retain`, `cancel`",
              "Retention keeps the queue position and partial grants.",
            ],
            [
              "Publishing Activity",
              "`retain`, `cancel`, `replace`",
              "Retain at the same address to deliver the saved outcome without running the handler again. Cancel or replace to suppress that outcome. All three choices preserve every committed publication.",
            ],
            [
              "Resource Provider & Grants",
              "`retain` (or `release` for grants on a cancelled subtree)",
              "Retains open publication duties, detached expiry timers, and live scheduling coordinates.",
            ],
            [
              "Child Chart",
              "`retain` (optionally revise input), `cancel`, `replace`",
              "Retention leaves the child checkpoint untouched. Cancellation or replacement requires durable subtree acknowledgement.",
            ],
          ],
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "History bookmarks are explicit",
          text: "`Migration.History.clear(source.history)` drops the source bookmarks. Use `Migration.History.carry(record, DestinationHistory)` to preserve a compatible one. Passing a copy to `clear` fails with `MigrationHistoryMustMatchSource`.",
        },
      ],
    },
    {
      id: "tree-fences-and-receipts",
      heading: "Fencing parent trees and committing bottom-up",
      blocks: [
        {
          _tag: "Paragraph",
          text: "`StatechartMigration.migrateTree` checks for parked members, cycles, and mismatched declarations. It derives one epoch from the root identity, source sequence, and `migrationId`. It reserves fences root first (Graph → Node → Decision) and commits each instance leaves first (Decision → Node → Graph).",
        },
        {
          _tag: "Code",
          filename: "migrate-tree.ts",
          language: "ts",
          code: `import {
  StatechartMigration,
} from "@radiantops/motive-storage"
import { Option } from "effect"
import {
  GraphMigration,
  NodeMigration,
} from "./migrationV2.js"
import {
  DecisionMigration,
} from "./decision-migration.js"

export const runTreeUpgrade = (rootId: string) =>
  StatechartMigration.migrateTree({
    declaration: GraphMigration,
    rootId,
    child: (candidate) => {
      if (candidate.chartName === "Node") {
        return Option.some(
          StatechartMigration.child(NodeMigration),
        )
      }
      if (candidate.chartName === "Decision") {
        return Option.some(
          StatechartMigration.child(DecisionMigration),
        )
      }
      return Option.none()
    },
  })`,
        },
        {
          _tag: "Paragraph",
          text: "Each instance commits its checkpoint, `Migrate` step, outbox, receipt, and fence closure together. If Graph fails after Decision and Node commit, those descendants stay upgraded and only new commits appear in `committed` when you retry. Use distinct release versions for migrations that must not run twice.",
        },
        {
          _tag: "Callout",
          tone: "note",
          title: "Rolling upgrades and descendant selection",
          text: "Select every parent along the path to upgraded descendants; skipping a parent skips its subtree. `child` only visits currently running descendants, so run the upgrade again after old runners stop to pick up children that started during rollout.",
        },
      ],
    },
  ],
  exercises: [
    {
      beatId: "beat-3",
      prompt: "Move the balance without restarting the timer.",
      expected: "Version 2 shows 125 USD, one retained obligation, the same deadline and zero entries.",
      check: (s) =>
        valueOf(s, "Ledger.availableBalance") === "125" &&
        valueOf(s, "Ledger.currency") === "USD" &&
        valueOf(s, "Retained obligations") === "1" &&
        valueOf(s, "Review deadline") === valueOf(s, "Original deadline") &&
        valueOf(s, "Entry executions") === "0",
    },
  ],
})
