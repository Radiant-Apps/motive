import { Effect } from "effect"
import { Identity, ResourceProtocol as Protocol, type Snapshot } from "@radiantops/motive/driver"
import { Births, type Database, type Job } from "@radiantops/motive-storage/internal"
import { convert } from "./Codec.js"
import { defined, json, reject, type Registry } from "./Runtime.js"
import type { Runner } from "./Transport.js"

type Attempt = Pick<Snapshot.Member, "ref" | "attempt">
type Path = Protocol.Output["path"]
type Scope = ReturnType<typeof Protocol.operation>
export interface Abandon {
  readonly kind: "Abandon"
  readonly operation: Scope
}
interface Marker {
  readonly run_id: string
  readonly provider_id: string
  readonly path_id: string
}
export interface Publication extends Marker {
  readonly obligation_id: string
}
interface Disposition extends Publication {
  readonly disposition: "Committed" | "Abandoning"
}

// The arming already binds the owning chart, instance, occurrence and key.
// A new attempt gets a new scope. Neither material nor prepared keys (nor
// arbitrary record field names from a path) belong in this evidence.
const run = (member: Attempt) => Identity.digest(json(["Preparation/v1", member.ref, member.attempt]))
const attempt = (scope: Scope) => ({ ref: scope.grant.arming, attempt: scope.grant.attempt })
const address = (marker: Marker) => json([marker.run_id, marker.provider_id, marker.path_id])
const abandonId = (runId: string, provider: string) =>
  Identity.digest(json(["Abandon/v1", runId, provider]))
export const marker = (member: Attempt, provider: string, path: Path): Marker => ({
  run_id: run(member),
  provider_id: provider,
  path_id: Identity.digest(json(path)),
})

/** Linearize admission to prepare with Stop and Apply on the owner head.
 * Return to the provider only after this short transaction has committed. */
export function begin(env: Runner, job: Job, member: Attempt, provider: string, path: Path) {
  const { store, owner, epoch } = env
  const { db } = store
  const { sql } = db
  const key = marker(member, provider, path)
  return db.transaction(
    Effect.gen(function* () {
      const head = yield* store.head(owner, "write")
      if (!head || head.epoch !== epoch || (head.incident_id && !head.resolving)) return false
      const birth = yield* Births.lookup(db, owner)
      if (birth) yield* Births.requireOpen(db, owner, birth)
      const table = db.table("preparations")
      const [record] = yield* sql`INSERT INTO ${table}(run_id,provider_id,path_id,disposition)
      SELECT ${key.run_id},${key.provider_id},${key.path_id},'Preparing' FROM ${db.table("duties")}
      WHERE id=${job.id} AND chart_name=${owner.chartName} AND instance_id=${owner.instanceId}
        AND kind='Activity' AND status='delivering' AND claim_epoch=${epoch} AND attempts=${job.attempts}
        AND destination=${member.ref}
      ON CONFLICT(run_id,provider_id,path_id) DO UPDATE SET disposition='Preparing'
        WHERE ${table}.disposition='Preparing' RETURNING path_id`
      return !!record
    }),
  )
}

export function manifest(db: Database, runId: string) {
  return db.sql<Marker>`SELECT run_id,provider_id,path_id FROM ${db.table("preparations")}
      WHERE run_id=${runId} AND disposition='Committed'`
}

export function lockPaths(db: Database, ids: Iterable<string>) {
  return db.sql<
    Marker & { disposition: string }
  >`SELECT run_id,provider_id,path_id,disposition FROM ${db.table("preparations")}
      WHERE run_id IN (${db.rows(
        Array.from(ids, (id) => ({ id })),
        { id: "text" },
      )})
      ORDER BY run_id,provider_id,path_id${db.lock}`
}

/** A missing publication obligation proves nothing after settlement. Only a
 * complete, committed manifest can resolve a lost Apply acknowledgement. */
export function committed(env: Runner, member: Attempt, outputs: readonly Protocol.Output[]) {
  const { store, owner } = env
  const { db } = store
  return db.transaction(
    Effect.gen(function* () {
      yield* store.head(owner, "write")
      const rows = yield* manifest(db, run(member))
      const paths = new Set(rows.map(address))
      return (
        paths.size === outputs.length &&
        outputs.every((o) => paths.delete(address(marker(member, o.provider, o.path))))
      )
    }),
  )
}

/** Workset emits Stop once when a Running attempt ends, including on
 * publication, retry and cancellation. Resolve all its paths while holding
 * the same owner lock as begin. An attempt can abandon once per provider,
 * never a subset of paths at a provider that owes publication. */
export function decide(
  db: Database,
  registry: Registry,
  book: Protocol.LedgerTable,
  stopped: readonly Snapshot.Member[],
  publications: readonly Publication[],
) {
  const { sql } = db
  return Effect.gen(function* () {
    const cleanup: { id: string; task: Abandon }[] = []
    if (!stopped.length && !publications.length) return cleanup
    const members = new Map(stopped.map((member) => [run(member), member]))
    if (!members.size) return reject("PublicationWithoutAttempt")
    const paths = yield* lockPaths(db, members.keys())
    const due = new Map(publications.map((item) => [address(item), item.obligation_id]))
    if (due.size !== publications.length) return reject("PreparationManifestMismatch")
    const publishing = new Set(publications.map((item) => abandonId(item.run_id, item.provider_id)))
    const abandoning = new Set<string>()
    const decisions: Disposition[] = []
    for (const { run_id, provider_id, path_id, disposition } of paths) {
      if (disposition !== "Preparing") return reject("PreparationAlreadyDecided")
      const path = { run_id, provider_id, path_id }
      const key = address(path)
      const publication = due.get(key)
      if (publication) {
        due.delete(key)
        decisions.push({ ...path, disposition: "Committed", obligation_id: publication })
        continue
      }
      const id = abandonId(run_id, provider_id)
      if (publishing.has(id)) return reject("PreparationManifestMismatch")
      decisions.push({ ...path, disposition: "Abandoning", obligation_id: id })
      if (abandoning.has(id)) continue
      abandoning.add(id)
      const provider = defined(book[provider_id], "MissingPreparationProvider")
      const member = defined(members.get(run_id), "MissingPreparationOwner")
      const op = Protocol.operation(provider, member, [])
      const { reg, source } = registry.provider(provider_id)
      const profile = yield* convert(reg, "encode", source.spec.profile, op.profile)
      cleanup.push({ id, task: { kind: "Abandon", operation: { ...op, profile } } })
    }
    if (due.size) return reject("PreparationManifestMismatch")
    if (decisions.length) {
      const updated =
        yield* sql`UPDATE ${db.table("preparations")} AS p SET disposition=b.disposition,obligation_id=b.obligation_id
        FROM (${db.rows(decisions, { run_id: "text", provider_id: "text", path_id: "text", disposition: "text", obligation_id: "text" })}) AS b
        WHERE p.run_id=b.run_id AND p.provider_id=b.provider_id AND p.path_id=b.path_id AND p.disposition='Preparing'
        RETURNING 1`
      if (updated.length !== decisions.length) return reject("PreparationAlreadyDecided")
    }
    return cleanup
  })
}

export function acknowledge(db: Database, job: Job, op: Scope) {
  const id = run(attempt(op))
  return Effect.gen(function* () {
    if (job.id !== abandonId(id, op.provider)) return reject("AbandonmentIdentityMismatch")
    const rows = yield* db.sql`DELETE FROM ${db.table("preparations")} WHERE run_id=${id}
      AND provider_id=${op.provider} AND disposition='Abandoning' AND obligation_id=${job.id} RETURNING path_id`
    if (!rows.length) return reject("MissingAbandonment")
  })
}

/** Only an explicitly abandoned scope and the current delivery grant can
 * reach the hook. A paused process also needs the provider's epoch fence. */
export function owed(env: Runner, job: Job, op: Scope) {
  const { db } = env.store
  const id = run(attempt(op))
  const { chartName, instanceId, epoch } = env.grant
  return Effect.gen(function* () {
    if (
      job.id !== abandonId(id, op.provider) ||
      op.grant.arming !== op.owner ||
      op.path.length ||
      op.grant.id !== Protocol.grantId(op.owner, op.grant.attempt, op.provider)
    )
      return reject("AbandonmentIdentityMismatch")
    const [row] = yield* db.sql`SELECT 1 FROM ${db.table("preparations")} AS p
      JOIN ${db.table("duties")} AS d ON d.id=p.obligation_id
      JOIN ${db.table("heads")} AS h ON h.chart_name=d.chart_name AND h.instance_id=d.instance_id
      WHERE p.run_id=${id} AND p.provider_id=${op.provider} AND p.disposition='Abandoning'
        AND d.id=${job.id} AND d.chart_name=${chartName} AND d.instance_id=${instanceId} AND d.status='delivering'
        AND d.attempts=${job.attempts} AND d.claim_epoch=${epoch} AND h.epoch=${epoch} LIMIT 1`
    if (!row) return reject("MissingAbandonmentGrant")
  })
}
