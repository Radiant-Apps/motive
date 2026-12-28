import { record } from "./SnapshotCodec.js"
import type { ProviderLedgerRow, Target } from "./StorageContract.js"

/** One piece of a pool's ledger: the ledger itself, one of its requests, or one key that it retains. */
export interface Part {
  readonly kind: "Ledger" | "Entry" | "Retention"
  readonly id: string
  readonly valueJson: string
}
interface Rest {
  readonly revision: number
  readonly updatedAt: number
  /** How many rows each list has. */
  readonly entries: number
  readonly retention: number
  readonly ledger: object
}

function rows(kind: Part["kind"], list: unknown, field: string): Part[] {
  if (!Array.isArray(list)) throw new Error("Invalid ledger")
  const parts = new Map<string, Part>()
  for (const item of list) {
    const id: unknown = record(item) ? item[field] : undefined
    if (typeof id !== "string" || parts.has(id)) throw new Error("Invalid ledger")
    parts.set(id, { kind, id, valueJson: JSON.stringify(item) })
  }
  return [...parts.values()]
}

export function split({ revision, updatedAt, ledgerJson }: ProviderLedgerRow): Part[] {
  const { entries, retention, ...ledger } = JSON.parse(ledgerJson)
  const requests = rows("Entry", entries, "id")
  const keys = rows("Retention", retention, "keyId")
  const rest: Rest = { revision, updatedAt, entries: requests.length, retention: keys.length, ledger }
  return [{ kind: "Ledger", id: "", valueJson: JSON.stringify(rest) }, ...requests, ...keys]
}

function rest({ valueJson }: Part): Rest {
  const saved = JSON.parse(valueJson)
  if (!Number.isSafeInteger(saved?.revision)) throw new Error("Invalid ledger")
  return saved
}

/** How often a pool has changed, from the current part that holds the ledger itself. */
export function revision(part: Part | undefined): number {
  if (!part) throw new Error("Incomplete ledger")
  return rest(part).revision
}

/** Requests come back in the order in which they were made. Retained keys have no order of their own, so they come back
 * sorted. */
export function join(owner: Target, providerId: string, parts: readonly Part[]): ProviderLedgerRow {
  const values = (kind: Part["kind"]) =>
    parts.filter((p) => p.kind === kind).map((p) => JSON.parse(p.valueJson))
  const [saved] = parts.filter((p) => p.kind === "Ledger").map(rest)
  const entries = values("Entry").sort((a, b) => a.order - b.order)
  const retention = values("Retention").sort((a, b) => (a.keyId < b.keyId ? -1 : 1))
  if (saved?.entries !== entries.length || saved.retention !== retention.length)
    throw new Error("Incomplete ledger")
  const { ledger, revision, updatedAt } = saved
  const { chartName, instanceId } = owner
  return {
    chartName,
    instanceId,
    providerId,
    revision,
    updatedAt,
    ledgerJson: JSON.stringify({ ...ledger, entries, retention }),
  }
}
