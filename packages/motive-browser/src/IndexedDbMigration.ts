import { Array as Arr, Effect, Equal, Option, Schema } from "effect"
import { reportRefused } from "@radiantops/motive/internal"
import {
  birthIdentity,
  indexMembers,
  isTerminal,
  listedMembers,
  stopsChild,
} from "./BrowserMigrationTree.js"
import { Identity, ResourceProtocol as Protocol } from "@radiantops/motive/driver"
import { failure, headStores, key, type SavedHead, type Store, type Transaction } from "./IndexedDbStore.js"
import type {
  BirthRow,
  HeadRow,
  MemberRow,
  OwnershipRow,
  MigrationCommit,
  MigrationFenceRow,
  MigrationReceiptRow,
  MigrationStore,
  StepCommitInput,
  Target,
} from "./StorageContract.js"

const id = (target: Target) => JSON.stringify(key(target))
const same = (a: Target, b: Target) => a.chartName === b.chartName && a.instanceId === b.instanceId
const absent = { chartName: "", instanceId: "" }
// The body always holds which work is listed, and its attempts. Only the large values are kept apart.
const listing = (row: SavedHead) => ({ ...row, headJson: row.bodyJson })
/** Members without their large values, to read who they are. */
function* memberList(tx: Transaction, prefix: readonly string[]) {
  return (yield* tx.scan("members", prefix)).map((row) => ({ ...row, memberJson: row.bodyJson }))
}

/** Avoid repeatedly waking for an overdue timer that cannot commit yet.
 * During ordinary execution the open-fence index is empty. */
export function* blocked(tx: Transaction) {
  const open = yield* tx.scan("migration_fences", ["open"], { index: "by_status" })
  const owners = new Set(open.map(id))
  if (owners.size) {
    const children = Arr.groupBy(yield* tx.scan("ownership", []), (row) =>
      id({ chartName: row.parentChartName, instanceId: row.parentInstanceId }),
    )
    for (const owner of owners) for (const child of children[owner] ?? []) owners.add(id(child))
  }
  return (target: Target) => owners.has(id(target))
}

const decodeAncestry = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      ancestors: Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String })),
    }),
  ),
)
function lineage(
  target: Target,
  edges: ReadonlyMap<string, OwnershipRow>,
  cleanup: boolean,
  retrying = false,
) {
  const chain: Target[] = []
  const seen = new Set([id(target)])
  let current = target
  while (current.instanceId.startsWith("child-")) {
    const edge = edges.get(id(current))
    if (!edge || (!cleanup && !edge.open && !(retrying && chain.length === 0)))
      throw failure(target, "OwnershipFenceClosed", "MissingOwnership")
    current = { chartName: edge.parentChartName, instanceId: edge.parentInstanceId }
    if (seen.has(id(current))) throw failure(target, "OwnershipFenceClosed", "CyclicAncestry")
    seen.add(id(current))
    chain.push(current)
  }
  return chain.reverse()
}

/** Verify the complete chain in the head transaction. A closed edge still
 * has ancestry when cancellation drains through it. Raw storage clients can
 * supply just ownership, without a chart birth. */
function* ancestry(
  tx: Transaction,
  target: Target,
  cleanup: boolean,
  migration?: MigrationCommit,
  requested = false,
) {
  if (!target.instanceId.startsWith("child-")) return []
  const birth = yield* tx.get("births", key(target))
  const path = birth && Option.getOrUndefined(decodeAncestry(birth.ancestryJson))
  const rows = path
    ? yield* tx.getMany("ownership", [target, ...path.ancestors].map(key))
    : yield* tx.scan("ownership", [])
  const edges = new Map(rows.flatMap((r) => (r ? [[id(r), r] as const] : [])))
  const chain = lineage(target, edges, cleanup, !!migration)
  if (!cleanup) {
    const parents = yield* tx.getMany("heads", chain.map(key))
    for (const parent of parents)
      // A parent that passes with an open redrive still runs below its incident:
      // one that has ended closed the link to its child in its last step, and
      // `lineage` refused that above.
      if (parent && stopsChild(parent, requested))
        throw failure(target, "OwnershipFenceClosed", parent.status)
    if (migration) {
      const original = birth && birthIdentity(birth)
      const parent = parents.at(-1)
      if (
        !original ||
        !parent ||
        !Equal.equals(chain, original.ancestry.slice(0, -1)) ||
        parents.some((p) => !p?.seq)
      )
        throw failure(target, "ChildMigrationAcknowledgementMismatch", target)
      // A retry closes its failed attempt's edge. Only that exact attempt
      // can migrate a terminal checkpoint while the parent waits.
      if (!edges.get(id(target))?.open || migration.input.status === "running") {
        const members = yield* memberList(tx, key(parent))
        const entry = listedMembers(listing(parent), members)?.get(original.ref)
        if (
          !entry ||
          entry.attempt !== original.attempt ||
          entry.status !== (migration.input.status === "running" ? "Running" : "Retrying") ||
          (migration.input.status === "running" && !edges.get(id(target))?.open)
        )
          throw failure(target, "MigrationChildNotActive", target)
      }
    }
  }
  return chain
}

function ancestors(
  target: Target,
  chain: readonly Target[],
  open: Map<string, MigrationFenceRow>,
  epoch: string,
) {
  const root = chain[0] ?? target
  for (const parent of chain) {
    const row = open.get(id(parent))
    if (!row) throw failure(target, "MissingAncestorFence", parent)
    if (
      row.epoch !== epoch ||
      row.rootChartName !== root.chartName ||
      row.rootInstanceId !== root.instanceId
    )
      throw failure(target, "StaleMigrationEpoch", epoch)
  }
  return root
}

function ready(target: Target, head: SavedHead | HeadRow | undefined, seq: number) {
  if (!head?.seq) throw failure(target, "MigrationSourceNotFound", seq)
  if (head.incidentId !== null || head.status === "parked")
    throw failure(target, "MigrationParkedInstance", seq)
  if (head.seq !== seq) throw failure(target, "MigrationSourceChanged", seq)
}

export function* authorize(
  tx: Transaction,
  head: SavedHead,
  input: StepCommitInput,
  expiry: boolean,
  migration?: MigrationCommit,
  requested?: boolean,
) {
  const { target, cleanupEpoch } = input
  const cancelling = target.instanceId.startsWith("child-") && input.status === "cancelled"
  const chain = yield* ancestry(tx, target, !migration && (cancelling || expiry), migration, requested)
  // An upgrade can give a child another input while its first step is prepared.
  if (chain.length && input.birthDigest !== undefined && !cancelling) {
    const birth = yield* tx.get("births", key(target))
    if (birth && Identity.digest(Protocol.canonical(JSON.parse(birth.inputJson))) !== input.birthDigest)
      throw failure(target, "StaleEpochOrSequence", "BirthInputChanged")
  }
  const own = yield* tx.get("migration_fences", key(target))
  const root = chain[0] ?? target
  const family = yield* tx.getMany("migration_fences", chain.map(key))
  const open = new Map(family.flatMap((f) => (f?.status === "open" ? [[id(f), f] as const] : [])))
  if (!migration) {
    const blocking = chain.flatMap((t) => open.get(id(t)) ?? [])
    const acknowledged =
      cleanupEpoch &&
      cancelling &&
      input.step.eventJson === '{"_tag":"Cancel"}' &&
      blocking.length &&
      blocking.every((f) => f.epoch === cleanupEpoch)
    if (own?.status === "open" || (blocking.length && !expiry && !acknowledged))
      throw failure(target, "MigrationFenceActive", own?.epoch ?? blocking[0]?.epoch)
    if (cleanupEpoch && !acknowledged) throw failure(target, "StaleMigrationEpoch", cleanupEpoch)
    return
  }
  const { epoch, migrationId } = migration
  ready(target, head, input.previousSeq)
  ancestors(target, chain, open, epoch)
  if (
    own?.status !== "open" ||
    own.epoch !== epoch ||
    own.migrationId !== migrationId ||
    own.sourceSeq !== head.seq ||
    own.rootChartName !== root.chartName ||
    own.rootInstanceId !== root.instanceId
  )
    throw failure(target, "StaleMigrationEpoch", epoch)
  if (chain.length && input.status === "running" && head.status !== "running")
    throw failure(target, "MigrationChildNotActive", head.seq)
  if (
    input.duties?.some((d) => d.seq !== input.step.seq || !same(d, target)) ||
    !input.lineageJson ||
    input.step.eventJson !== JSON.stringify({ _tag: "Migrate", migrationId, sourceSeq: head.seq, epoch })
  )
    throw failure(target, "MigrationSourceChanged", head.seq)
  const addresses = migration.children.map((c) => key(c.target))
  const births = yield* tx.getMany("births", addresses)
  const heads = yield* tx.getMany("heads", addresses)
  const ownership = yield* tx.getMany("ownership", addresses)
  for (const [index, item] of migration.children.entries()) {
    const row = births[index]
    const child = heads[index]
    const edge = ownership[index]
    const birth = row && birthIdentity(row)
    if (
      !row ||
      !birth ||
      !Equal.equals(birth.ancestry.slice(0, -1), [...chain, target]) ||
      !edge ||
      edge.parentChartName !== target.chartName ||
      edge.parentInstanceId !== target.instanceId ||
      row.parentChartName !== target.chartName ||
      row.parentInstanceId !== target.instanceId ||
      row.generation !== item.ref ||
      row.attempt !== item.attempt ||
      Identity.child(item) !== item.target.instanceId ||
      // The new parent would wait forever for a child that an upgrade cancelled.
      (item.cancelled ? !isTerminal(child?.status) : !edge.open)
    )
      throw failure(target, "ChildMigrationAcknowledgementMismatch", item.target)
    // The upgrade can have given it another input.
    if (item.inputJson !== undefined && !child?.seq) tx.put("births", { ...row, inputJson: item.inputJson })
  }
  for (const { providerId, revision } of migration.revisions)
    if ((yield* tx.ledgerRevision(providerId)) !== revision)
      throw failure(target, "MigrationProviderChanged", providerId)
  const retiring = yield* tx.getMany(
    "duties",
    migration.retire.map((id) => [id]),
  )
  for (const [i, jobId] of migration.retire.entries()) {
    const job = retiring[i]
    if (job && same(job, target) && ["Timer", "Retry", "Activity"].includes(job.kind))
      tx.delete("duties", [jobId])
    else throw failure(target, "MigrationSourceChanged", jobId)
  }
  const committedAt = input.step.occurredAt
  tx.put(
    "migration_receipts",
    { ...target, epoch, migrationId, sourceSeq: head.seq, seq: input.step.seq, committedAt },
    "add",
  )
  tx.put("migration_fences", { ...own, status: "closed", updatedAt: committedAt })
}

const familyStores = [
  ...headStores,
  "births",
  "ownership",
  "members",
  "migration_receipts",
  "migration_fences",
] as const

export function make(store: Store, commitMigration: MigrationStore["commitMigration"]): MigrationStore {
  // The application calls most of these itself, so nobody else would tell the log.
  const run: Store["run"] = (...args) => Effect.tapError(store.run(...args), reportRefused)
  return {
    commitMigration: (input) => Effect.tapError(commitMigration(input), reportRefused),
    // The worker tries this again until it succeeds.
    releaseStopped: (target, jobs) =>
      store.run(target, "releaseStopped", "readwrite", ["duties"], function* (tx) {
        const claims = yield* tx.getMany(
          "duties",
          jobs.map((job) => [job.id]),
        )
        for (const [index, duty] of claims.entries()) {
          const job = jobs[index]!
          if (
            duty?.kind === "Activity" &&
            duty.status === "delivering" &&
            same(duty, target) &&
            duty.claimEpoch === job.claimEpoch &&
            duty.attempts === job.attempts
          )
            tx.put("duties", { ...duty, status: "pending", claimEpoch: null })
        }
      }),
    family: (root) =>
      run(root, "migrationFamily", "readonly", familyStores, function* (tx) {
        const heads: HeadRow[] = []
        const births: BirthRow[] = []
        const ownership: OwnershipRow[] = []
        const members: MemberRow[] = []
        const receipts: MigrationReceiptRow[] = []
        const fences: MigrationFenceRow[] = []
        const birth = yield* tx.get("births", key(root))
        const above = yield* tx.get("ownership", key(root))
        if (birth) births.push(birth)
        if (above) ownership.push(above)
        const seen = new Set([id(root)])
        const pending = [root]
        for (const target of pending) {
          const head = yield* tx.head(target)
          if (!head) continue
          heads.push(head)
          receipts.push(...(yield* tx.scan("migration_receipts", key(target))))
          const fence = yield* tx.get("migration_fences", key(target))
          if (fence?.status === "open") fences.push(fence)
          const rows = yield* tx.scan("births", key(target), { index: "by_parent" })
          if (!rows.length) continue
          const listed = yield* memberList(tx, key(target))
          members.push(...listed)
          const entries = listedMembers(head, listed)
          const edges = yield* tx.getMany("ownership", rows.map(key))
          for (const [i, row] of rows.entries()) {
            const edge = edges[i]
            births.push(row)
            if (edge) ownership.push(edge)
            const entry = entries?.get(row.generation)
            // The edge of a failed attempt closes while its parent waits to retry it.
            const waits = entry?.status === "Retrying" && entry.attempt === row.attempt
            if ((!edge?.open && !waits) || seen.has(id(row))) continue
            seen.add(id(row))
            pending.push(row)
          }
        }
        return { heads, births, ownership, members, receipts, fences }
      }),
    resume: (target, holders) =>
      run(
        target,
        "migrationResume",
        "readonly",
        ["duties", "births", "publication_obligations"],
        function* (tx) {
          const children = yield* tx.scan("births", key(target), { index: "by_parent" })
          const below = yield* tx.getMany("births", holders.map(key))
          return {
            duties: yield* tx.scan("duties", key(target), { index: "by_position" }),
            births: [...children, ...below.filter((birth) => birth !== undefined)],
            publications: yield* tx.scan("publication_obligations", key(target), { index: "by_instance" }),
          }
        },
      ),
    current: (target, migrationId, sourceSeq) =>
      run(target, "currentMigration", "readonly", [...headStores, "migration_receipts"], function* (tx) {
        const head = yield* tx.head(target)
        const seq = sourceSeq ?? (head?.seq ?? 0) - 1
        const receipt =
          seq > 0 ? yield* tx.get("migration_receipts", [...key(target), migrationId, seq]) : undefined
        return { head, receipt }
      }),
    reserve: (requests, now, supplied = false, visited = []) =>
      run(
        requests[0]?.target ?? absent,
        "beginMigrationFence",
        "readwrite",
        ["heads", "ownership", "births", "members", "migration_fences"],
        function* (tx) {
          // Preflight runs the selector outside IndexedDB. Recheck even the
          // declined descendants before publishing any reservation.
          const targets = [...requests.map((r) => r.target), ...visited]
          const heads = yield* tx.getMany("heads", targets.map(key))
          for (const [i, prior] of visited.entries()) {
            const current = heads[requests.length + i]
            ready(prior, current, prior.seq)
            if (current?.epoch !== prior.epoch) throw failure(prior, "MigrationSourceChanged", prior.seq)
          }
          const edges = requests.some((r) => r.target.instanceId.startsWith("child-"))
            ? new Map((yield* tx.scan("ownership", [])).map((r) => [id(r), r]))
            : new Map<string, OwnershipRow>()
          // Read parent attempts in bulk only when a closed edge may be a retry.
          const closed = requests.filter(({ target }) => edges.get(id(target))?.open === false)
          const retrying = new Set<string>()
          if (closed.length) {
            const births = yield* tx.getMany(
              "births",
              closed.map((r) => key(r.target)),
            )
            const parents = yield* tx.getMany(
              "heads",
              births.flatMap((row) => (row ? [[row.parentChartName, row.parentInstanceId]] : [])),
            )
            const entries = indexMembers(yield* memberList(tx, []))
            const listed = new Map(
              parents.flatMap((h) =>
                h?.status === "running" && h.incidentId === null
                  ? [[id(h), entries(listing(h))] as const]
                  : [],
              ),
            )
            for (const row of births) {
              const original = row && birthIdentity(row)
              if (!original) continue
              const entry = listed.get(id(original.parent))?.get(original.ref)
              if (entry?.status === "Retrying" && entry.attempt === original.attempt)
                retrying.add(id(original.child))
            }
          }
          const chains = requests.map(({ target }) =>
            lineage(target, edges, false, retrying.has(id(target))),
          )
          const pending = yield* tx.getMany(
            "migration_fences",
            [...requests.map((r) => r.target), ...chains.flat()].map(key),
          )
          const open = new Map(pending.flatMap((f) => (f?.status === "open" ? [[id(f), f] as const] : [])))
          let acquired = false
          for (const [i, { target, migrationId, epoch, sourceSeq, root: expected }] of requests.entries()) {
            ready(target, heads[i], sourceSeq)
            const chain = chains[i]!
            const root = ancestors(target, chain, open, epoch)
            if (expected && !same(expected, root)) throw failure(target, "StaleMigrationEpoch", epoch)
            const own = open.get(id(target))
            if (own) {
              if (!supplied) throw failure(target, "MigrationFenceActive", own.epoch)
              if (own.epoch !== epoch || own.migrationId !== migrationId || own.sourceSeq !== sourceSeq)
                throw failure(target, "StaleMigrationEpoch", epoch)
              continue
            }
            if (supplied && !chain.length) throw failure(target, "StaleMigrationEpoch", epoch)
            if (!epoch || !migrationId) throw failure(target, "MigrationDeclarationMismatch", sourceSeq)
            const row: MigrationFenceRow = {
              ...target,
              epoch,
              migrationId,
              sourceSeq,
              rootChartName: root.chartName,
              rootInstanceId: root.instanceId,
              status: "open",
              createdAt: now,
              updatedAt: now,
            }
            tx.put("migration_fences", row)
            open.set(id(target), row)
            acquired = true
          }
          return acquired
        },
      ),
    close: (target, epoch, now) =>
      run(target, "closeMigrationFence", "readwrite", ["migration_fences"], function* (tx) {
        const row = yield* tx.get("migration_fences", key(target))
        if (row?.epoch !== epoch) throw failure(target, "StaleMigrationEpoch", epoch)
        tx.put("migration_fences", { ...row, status: "closed", updatedAt: now })
      }),
    abort: (epoch, now) =>
      run(absent, "abortMigration", "readwrite", ["migration_fences"], function* (tx) {
        const rows = yield* tx.scan("migration_fences", [epoch, "open"], { index: "by_epoch" })
        for (const row of rows) tx.put("migration_fences", { ...row, status: "closed", updatedAt: now })
        return rows.length
      }),
    recover: (beforeMs, now) =>
      run(
        absent,
        "recoverOrphaned",
        "readwrite",
        ["migration_fences", "migration_receipts"],
        function* (tx) {
          const open = yield* tx.scan("migration_fences", ["open"], { index: "by_status" })
          // Every worker asks when it starts, and almost none finds any.
          if (!open.length) return []
          const all = yield* tx.scan("migration_fences", [])
          const receipts = yield* tx.scan("migration_receipts", [])
          const stale = new Set(open.map((row) => row.epoch))
          for (const row of all) if (row.updatedAt >= beforeMs) stale.delete(row.epoch)
          for (const row of receipts) if (row.committedAt >= beforeMs) stale.delete(row.epoch)
          for (const row of open)
            if (stale.has(row.epoch))
              tx.put("migration_fences", { ...row, status: "closed", updatedAt: now })
          return Array.from(stale).sort()
        },
      ),
  }
}
