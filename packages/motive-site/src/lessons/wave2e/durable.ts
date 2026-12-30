import { sources as migrationSources } from "../sources/migrations.js"

export const migrationCommit = `import { Engine } from "@radiantops/motive/driver"
import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartMigration, StatechartStorage } from "@radiantops/motive-storage"
${migrationSources.account.replace(
  'const ReviewV2 = Timer.relative("Review")',
  'const ReviewV2 = Review.as("BalanceReview")',
)}

// Run once in a fresh directory. Both registrations use the same SQL store.
const target = { chartName: AccountV1.name, instanceId: "42" }
const { instanceId, chartName } = target
const commit = Effect.gen(function* () {
  const original = yield* AccountV1.registration(
    { timers: { Review: () => 1_800_000 } },
    { lineage: previous },
  )
  const before = yield* Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    yield* engine.register(original)
    yield* engine.start(chartName, instanceId)
    return yield* engine.snapshot(chartName, instanceId)
  }).pipe(Effect.provide(ClusterStatechartEngine.layerSingle(), { local: true }))

  const sourceSeq = before.seq
  const { migrationId } = upgrade
  const epoch = StatechartMigration.deriveEpoch({
    root: target, sourceSeq, migrationId,
  })
  const lookup = StatechartMigration.findMigrationReceipt({
    target, migrationId, sourceSeq,
  })
  const successor = ClusterStatechartEngine.layerSingle({
    migrationSources: [original],
  })
  return yield* Effect.gen(function* () {
    yield* AccountV2.register({ timers: { Review: () => 3_600_000 } }, { lineage })
    const request = { declaration: upgrade, instanceId }
    const first = yield* StatechartMigration.migrate(request)
    const receipt = yield* lookup
    const retry = yield* StatechartMigration.migrate({
      ...request, migrationEpoch: epoch,
    })
    const confirmed = yield* lookup
    const engine = yield* Engine.StatechartEngine
    const after = yield* engine.snapshot(chartName, instanceId)
    const ledger = Option.getOrThrow(after.at(Ledger))
    const balance = Option.getOrThrow(before.at(Account)).balance
    const deadline = before.timers[0]?.deadline
    const timer = after.timers[0]
    const retained = timer?.deadline
    if (first._tag !== "Migrated" || retry._tag !== "AlreadyMigrated" ||
        sourceSeq !== 1 || after.seq !== 2 || !receipt ||
        [first, retry, receipt].some(r => r.epoch !== epoch || r.sourceSeq !== 1 ||
          r.seq !== 2 || r.migrationId !== migrationId) ||
        JSON.stringify(receipt) !== JSON.stringify(confirmed) ||
        balance !== 125 || ledger.availableBalance !== balance ||
        ledger.currency !== "USD" || ledger.entries !== 0 ||
        deadline === undefined || deadline !== retained ||
        !timer || before.timers[0]?.ref !== timer.ref ||
        after.program.mounts[timer.mount]?.name !== "BalanceReview") {
      throw new Error("Upgrade mismatch")
    }
    return { balance, ledger, deadline, retained, first, receipt, retry, confirmed }
  }).pipe(Effect.provide(successor, { local: true }))
}).pipe(Effect.provide(StatechartStorage.layerSqlite({ filename: "account.sqlite" })))

const result = await Effect.runPromise(commit.pipe(Effect.timeout("20 seconds")))
console.log(JSON.stringify(result))
`
