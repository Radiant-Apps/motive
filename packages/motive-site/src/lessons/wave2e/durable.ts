import { sources as migrationSources } from "../sources/migrations.js"
import { sources } from "./sources.js"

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

const reader = `import { StatechartInspect } from "@radiantops/motive-storage"
import { Effect } from "effect"

const prefix = "orders"
export const inspection = StatechartInspect.layerWith({ prefix })
const target = { chartName: "Fulfillment", instanceId: "42" }
`
export const checkpoint =
  reader +
  `
// Supply an existing SqlClient with read access to this namespace.
export const read = Effect.gen(function* () {
  const inspect = yield* StatechartInspect
  return yield* inspect.headCheckpoint(target)
}).pipe(Effect.provide(inspection))
`

const projections = `const report = Effect.gen(function* () {
  const inspect = yield* StatechartInspect
  const head = yield* inspect.headCheckpoint(target)
  const members = yield* inspect.members(target)
  const steps = yield* inspect.steps({ ...target, fromSeq: 1, toSeq: head?.seq ?? 1 })
  const pending = yield* inspect.outboxPending({ ...target, limit: 1 })
  const last = pending.at(-1)
  const more = last && (yield* inspect.outboxPending({
    ...target, after: [last.seq, last.actionIndex],
  }))
  const fleet = yield* inspect.instancesByStatus({
    chartName: target.chartName, status: "parked",
  })
  const journal = yield* inspect.parkJournal(target)
  return { head, members, steps, pending, more, fleet, journal }
})
`
export const inspectAll =
  reader +
  projections +
  `export const read = report.pipe(Effect.provide(inspection))
`

const park = `import { Engine } from "@radiantops/motive/driver"
import { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { StatechartInspect, StatechartStorage } from "@radiantops/motive-storage"
import { Layer, Schedule } from "effect"
${sources.fulfillment}
${projections}
const lab = Effect.gen(function* () {
  let repaired = false
  const attempt = () => repaired ? Effect.void : Effect.die(new Error("synthetic failure"))
  yield* FulfillmentChart.register({
    emits: { Pick: attempt, Label: attempt },
    activities: { Check: attempt },
  }, { redelivery: { maxAttempts: 1 } })
  const client = (yield* FulfillmentChart.client)(Statechart.id(target.instanceId))
  yield* client.start()
  const ops = yield* Engine.StatechartOps
  const [current] = yield* ops.listParked(target.chartName).pipe(
    Effect.repeat({
      until: rows => rows[0]?.duties.some(d => d.state === "Failed") === true,
      schedule: Schedule.spaced(10),
    }),
  )
  if (!current) throw new Error("Expected a parked order")
`
const diagnose = `  const incident = yield* ops.incident(target, current.incidentId)
  const prior = yield* ops.disposition(target, "check-again")
  const inspection = StatechartInspect.layerWith({ prefix: "orders" })
  const rows = yield* report.pipe(Effect.provide(inspection), Effect.repeat({
    until: r => r.pending[0]?.status === "exhausted" && r.more?.[0]?.status === "exhausted",
    schedule: Schedule.spaced(10),
  }))
  const blocked = yield* Effect.flip(client.snapshot)
`
const resolve = `  repaired = true
  const expectedIncidentId = current.incidentId
  const [pick] = rows.pending
  const [label] = rows.more ?? []
  yield* ops.redriveOutbox(target.chartName, target.instanceId, [pick!.id, label!.id])
  const outstanding = yield* report.pipe(Effect.provide(inspection), Effect.repeat({
    until: r => !r.pending.length,
    schedule: Schedule.spaced(10),
  }))
  const conflict = yield* Effect.flip(ops.redriveParked({
    target, expectedIncidentId: "older", requestId: "stale",
  }))
  const requestId = "check-again"
  const queued = yield* ops.redriveParked({ target, expectedIncidentId, requestId })
  const settled = yield* ops.disposition(target, requestId).pipe(
    Effect.repeat({ until: d => !!d && d.outcome !== "Queued", schedule: Schedule.spaced(10) }),
  )
  const frame = yield* client.snapshot
  const remaining = yield* ops.listParked(target.chartName)
  return { current, incident, prior, rows, blocked: blocked._tag, outstanding,
    conflict: conflict._tag, queued, settled, remaining, active: frame.configuration }
`
const run = `})
const storage = StatechartStorage.layerSqlite(
  { filename: ":memory:" }, { prefix: "orders" },
)
const host = ClusterStatechartEngine.layerSingle().pipe(Layer.provideMerge(storage))
const result = await Effect.runPromise(
  lab.pipe(Effect.provide(host), Effect.timeout("20 seconds")),
)
console.log(JSON.stringify(result))
`
export const list = park + "  return current\n" + run
export const details = park + diagnose + "  return { incident, prior, rows, blocked: blocked._tag }\n" + run
export const repair = park + diagnose + resolve + run
