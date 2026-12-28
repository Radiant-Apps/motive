import { Cause, Effect } from "effect"
import { Engine, evidence, FieldCodec, Identity } from "@radiantops/motive/driver"
import { report, withOriginal } from "@radiantops/motive/internal"
import * as Database from "./IndexedDbDatabase.js"
import { tables as schema, type Table } from "./IndexedDbSchema.js"
import * as LedgerCodec from "./LedgerCodec.js"
import {
  IndexedDbStoreShapeError,
  type BirthRow,
  type Durability,
  type DutyRow,
  type HeadRow,
  type IndexedDbStoreAccessError,
  type MemberPut,
  type MemberRemoval,
  type MemberRow,
  type MigrationFenceRow,
  type MigrationReceiptRow,
  type OwnershipRow,
  type ParkDispositionRow,
  type ParkDutyRow,
  type ParkIncidentRow,
  type ProviderLedgerRow,
  type ProviderObligationRow,
  type PublicationObligationRow,
  type ReceiptRow,
  type StepRow,
  type Target,
} from "./StorageContract.js"

// Builds from before 0.1.0 used 1 to 7, for several formats. Nothing converts them.
// Any change to the rows in `IndexedDbSchema.ts` needs the next number.
export const SCHEMA_VERSION = 9

/** A head as it is saved. `Transaction.head` puts the parts back together. */
export type SavedHead = Omit<HeadRow, "lineageJson" | "headJson"> & {
  readonly manifestDigest: string | null
  readonly bodyJson: string
  readonly fieldsJson: string | null
}

type MemberAddress = Target & MemberRemoval
/** A member as it is saved. `Transaction.members` puts the parts back together. */
type SavedMember = MemberAddress & {
  readonly bodyJson: string
  readonly fieldsJson: string | null
}
interface SavedField {
  readonly digest: string
  readonly valueJson: string
}

/** The digests of the fields that a saved head or member names. */
const named = FieldCodec.digests

function unpack(
  { bodyJson, fieldsJson }: Pick<SavedMember, "bodyJson" | "fieldsJson">,
  fields: readonly (SavedField | undefined)[],
  document: FieldCodec.Document,
) {
  if (fieldsJson === null) return bodyJson
  const saved = fields.flatMap((field) => (field ? [[field.digest, field.valueJson] as const] : []))
  return FieldCodec.unpack(bodyJson, fieldsJson, saved, Identity.digest, document)
}

/** Part of a ledger, and which of the owner's steps saw it. The current part has no end yet. */
interface SavedPart extends LedgerCodec.Part, Target {
  readonly providerId: string
  readonly since: number
  readonly until: number
}
const current = Number.MAX_SAFE_INTEGER

interface Rows {
  heads: SavedHead
  head_fields: Target & SavedField
  manifests: { readonly digest: string; readonly manifestJson: string }
  members: SavedMember
  member_fields: MemberAddress & SavedField
  steps: StepRow
  receipts: ReceiptRow
  migration_fences: MigrationFenceRow
  migration_receipts: MigrationReceiptRow
  duties: DutyRow
  births: BirthRow
  ownership: OwnershipRow
  provider_ledgers: Target & { readonly providerId: string }
  provider_entries: SavedPart
  provider_obligations: ProviderObligationRow
  publication_obligations: PublicationObligationRow
  park_incidents: ParkIncidentRow
  park_duties: ParkDutyRow
  park_dispositions: ParkDispositionRow
  meta: { readonly storeId: string }
}

type StoreName = keyof Rows
/** The stores that hold a complete head. */
export const headStores = ["heads", "head_fields", "manifests"] as const
/** The stores that hold complete members of families. */
export const memberStores = ["members", "member_fields"] as const
/** The stores that hold complete ledgers. */
export const ledgerStores = ["provider_ledgers", "provider_entries"] as const
type Key = readonly IDBValidKey[]

const tables: { [K in StoreName]: Table<Rows[K]> } = schema

export const storeNames: readonly string[] = Object.keys(tables)

export function createStores(db: IDBDatabase): void {
  for (const [name, table] of Object.entries(tables)) {
    const store = db.createObjectStore(name, { keyPath: table.keyPath })
    for (const [key, index] of Object.entries(table.indexes))
      store.createIndex(key, index.keyPath, { unique: index.unique })
  }
}

function samePath(actual: string | string[] | null, expected: string[]) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    actual.every((key, i) => key === expected[i])
  )
}

export function validateNamespace(
  database: string,
  namespace: string,
  options: { readonly indexedDB?: IDBFactory } = {},
): Effect.Effect<void, IndexedDbStoreAccessError | IndexedDbStoreShapeError> {
  const config = { ...options, database, namespace }
  const shape = (reason: string, store?: string, index?: string) =>
    new IndexedDbStoreShapeError({
      database,
      namespace,
      reason,
      ...(store === undefined ? {} : { store }),
      ...(index === undefined ? {} : { index }),
    })
  return Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* Database.openExisting(config).pipe(
        Effect.mapError((error) => (error.reason === "DatabaseMissing" ? shape("DatabaseMissing") : error)),
      )
      for (const name of storeNames)
        if (!handle.db.objectStoreNames.contains(name)) return yield* shape("MissingStore", name)
      yield* Database.transaction(
        handle,
        storeNames,
        "readonly",
        "strict",
        function* (tx) {
          for (const [name, table] of Object.entries(tables)) {
            const store = tx.objectStore(name)
            if (store.autoIncrement || !samePath(store.keyPath, table.keyPath))
              throw shape("InvalidPrimaryKey", name)
            for (const [key, expected] of Object.entries(table.indexes)) {
              if (!store.indexNames.contains(key)) throw shape("MissingIndex", name, key)
              const index = store.index(key)
              if (
                !samePath(index.keyPath, expected.keyPath) ||
                index.multiEntry ||
                index.unique !== expected.unique
              )
                throw shape("InvalidIndex", name, key)
            }
          }
          if (handle.db.version !== SCHEMA_VERSION) throw shape("UnsupportedVersion")
          // Every primary key starts with the namespace. Without a key range,
          // read the other namespaces too and leave their rows alone.
          const rows = globalThis.IDBKeyRange?.bound([namespace], [namespace, []])
          for (const [name, table] of Object.entries(tables)) {
            const cursor = tx.objectStore(name).openCursor(rows)
            for (let row = yield* Database.request(cursor); row; row = yield* Database.request(cursor)) {
              if (row.value.namespace === namespace && !table.valid(row.value))
                throw shape("InvalidRecord", name)
              row.continue()
            }
          }
          const saved = new Transaction(tx, handle)
          for (const head of yield* saved.scan("heads", [])) {
            try {
              yield* saved.join(head)
            } catch {
              throw shape("InvalidCheckpointFields", "heads")
            }
            try {
              yield* saved.members(head)
            } catch {
              throw shape("InvalidCheckpointFields", "members")
            }
          }
          for (const { providerId } of yield* saved.scan("provider_ledgers", [])) {
            try {
              yield* saved.ledger(providerId)
            } catch {
              throw shape("InvalidCheckpointFields", "provider_ledgers")
            }
          }
        },
        (cause) =>
          cause instanceof IndexedDbStoreShapeError
            ? cause
            : Database.accessError(config, "validate", "ReadFailed", cause),
      )
    }),
  ).pipe(
    Effect.tapErrorTag("IndexedDbStoreAccessError", (error) =>
      report(error, "The saved machines could not be checked.", { database, namespace }),
    ),
  )
}

export function failure(
  target: Target,
  operation: string,
  cause: unknown,
  phase: Engine.StorageError["phase"] = "BeforeCommit",
) {
  return new Engine.StorageError({
    chartName: target.chartName,
    instanceId: target.instanceId,
    operation,
    phase,
    evidence: evidence(Cause.fail(cause)),
  })
}

export function key({ chartName, instanceId }: Target) {
  return [chartName, instanceId]
}
const memberPath = (member: MemberAddress) => [...key(member), member.mountId, member.memberKey]

interface Bounds {
  readonly index?: string
  readonly from?: Key | undefined
  readonly after?: Key | undefined
  readonly to?: Key | undefined
  readonly direction?: "next" | "prev"
}

interface Range<Row> extends Bounds {
  readonly limit?: number | undefined
  readonly include?: (row: Row) => boolean
}

function readCursor<A extends IDBCursor>(cursor: IDBRequest<A | null>) {
  return () => Database.request(cursor)
}

/** Namespace is applied here, including to all secondary keys. Decoding
 * removes the physical namespace field before a row reaches the driver. */
export class Transaction {
  constructor(
    private readonly tx: IDBTransaction,
    private readonly handle: Database.Service,
  ) {}

  *get<K extends StoreName>(name: K, key: Key, index?: string): Database.Program<Rows[K] | undefined> {
    const store = this.tx.objectStore(name)
    const source = index === undefined ? store : store.index(index)
    const raw: unknown = yield* Database.request(source.get([this.handle.namespace, ...key]))
    return raw === undefined ? undefined : tables[name].decode(raw)
  }

  /** Issue all requests in one turn. IndexedDB delivers them in order, and
   * an error from any earlier request aborts the whole transaction. */
  *getMany<K extends StoreName>(name: K, keys: readonly Key[]): Database.Program<(Rows[K] | undefined)[]> {
    if (!keys.length) return []
    const store = this.tx.objectStore(name)
    const pending = keys.map((key) => store.get([this.handle.namespace, ...key]))
    yield* Database.request(pending[pending.length - 1]!)
    return pending.map(({ result }) => (result === undefined ? undefined : tables[name].decode(result)))
  }

  private damaged(target: Target, cause: unknown) {
    const phase = this.tx.mode === "readonly" ? "Read" : "BeforeCommit"
    return failure(target, "InvalidCheckpointFields", cause, phase)
  }

  /** A complete head. The transaction must cover `headStores`. */
  *head(target: Target): Database.Program<HeadRow | undefined> {
    const row = yield* this.get("heads", key(target))
    return row && (yield* this.join(row))
  }

  *join({ manifestDigest, bodyJson, fieldsJson, ...row }: SavedHead): Database.Program<HeadRow> {
    let lineageJson = "{}"
    if (manifestDigest !== null) {
      const manifest = yield* this.get("manifests", [manifestDigest])
      if (!manifest || Identity.digest(manifest.manifestJson) !== manifestDigest)
        throw this.damaged(row, "Invalid manifest")
      lineageJson = manifest.manifestJson
    }
    try {
      const ids = Array.from(named(fieldsJson), (digest) => [...key(row), digest])
      const fields = yield* this.getMany("head_fields", ids)
      return { ...row, lineageJson, headJson: unpack({ bodyJson, fieldsJson }, fields, "head") }
    } catch (cause) {
      throw this.damaged(row, cause)
    }
  }

  /** The complete members of a machine's families. The transaction must cover `memberStores`. */
  *members(target: Target): Database.Program<MemberRow[]> {
    const rows = yield* this.scan("members", key(target))
    try {
      const ids = rows.map((row) => Array.from(named(row.fieldsJson), (id) => [...memberPath(row), id]))
      const fields = (yield* this.getMany("member_fields", ids.flat())).values()
      return rows.map(({ bodyJson, fieldsJson, ...row }, i) => {
        const own = ids[i]!.map(() => fields.next().value)
        return { ...row, memberJson: unpack({ bodyJson, fieldsJson }, own, "member") }
      })
    } catch (cause) {
      throw this.damaged(target, cause)
    }
  }

  /** Write only the values that the previous index does not name, and delete the ones that nothing names now. */
  replaceFields(
    owner: Target | MemberAddress,
    previous: string | null,
    { index, fields }: Pick<FieldCodec.Parts, "index" | "fields">,
  ) {
    if (previous === index) return
    const [store, address] =
      "mountId" in owner
        ? (["member_fields", memberPath(owner)] as const)
        : (["head_fields", key(owner)] as const)
    const before = named(previous)
    for (const digest of before) if (!fields.has(digest)) this.delete(store, [...address, digest])
    for (const [digest, valueJson] of fields)
      if (!before.has(digest)) this.put(store, { ...owner, digest, valueJson })
  }

  /** Delete the members that a step removed, and write the ones that it changed. */
  *saveMembers(
    { chartName, instanceId }: Target,
    removed: readonly MemberRemoval[],
    changed: readonly MemberPut[],
  ): Database.Program<void> {
    const address = ({ mountId, memberKey }: MemberRemoval) => ({
      chartName,
      instanceId,
      mountId,
      memberKey,
    })
    const saved = (rows: readonly MemberRemoval[]) =>
      this.getMany(
        "members",
        rows.map((row) => memberPath(address(row))),
      )
    for (const row of yield* saved(removed)) {
      if (!row) continue
      this.replaceFields(row, row.fieldsJson, { index: null, fields: new Map() })
      this.delete("members", memberPath(row))
    }
    const before = yield* saved(changed)
    for (const [i, row] of changed.entries()) {
      const parts = FieldCodec.pack(row.memberJson, Identity.digest, "member")
      this.put("members", { ...address(row), bodyJson: parts.body, fieldsJson: parts.index })
      this.replaceFields(address(row), before[i]?.fieldsJson ?? null, parts)
    }
  }

  *saveManifest(manifestJson: string): Database.Program<string> {
    const digest = Identity.digest(manifestJson)
    const saved = yield* this.get("manifests", [digest])
    if (saved?.manifestJson !== manifestJson) this.put("manifests", { digest, manifestJson })
    return digest
  }

  private joinLedger(owner: Target, providerId: string, parts: readonly SavedPart[]) {
    try {
      return LedgerCodec.join(owner, providerId, parts)
    } catch (cause) {
      throw this.damaged(owner, cause)
    }
  }

  /** A complete ledger. The transaction must cover `ledgerStores`. */
  *ledger(providerId: string): Database.Program<ProviderLedgerRow | undefined> {
    const row = yield* this.get("provider_ledgers", [providerId])
    if (!row) return
    const parts = yield* this.scan("provider_entries", [...key(row), current, providerId])
    return this.joinLedger(row, providerId, parts)
  }

  /** How often a pool has changed, or 0 if it does not exist. This reads none of its requests. The transaction must
   * cover `ledgerStores`. */
  *ledgerRevision(providerId: string): Database.Program<number> {
    const row = yield* this.get("provider_ledgers", [providerId])
    if (!row) return 0
    try {
      const address = [...key(row), current, providerId, "Ledger", ""]
      return LedgerCodec.revision(yield* this.get("provider_entries", address))
    } catch (cause) {
      throw this.damaged(row, cause)
    }
  }

  /** The complete ledgers of the pools that a machine owns. */
  *ledgers(target: Target): Database.Program<ProviderLedgerRow[]> {
    const rows = yield* this.scan("provider_ledgers", key(target), { index: "by_instance" })
    if (!rows.length) return []
    const parts = yield* this.scan("provider_entries", [...key(target), current])
    return rows.map(({ providerId }) =>
      this.joinLedger(
        target,
        providerId,
        parts.filter((p) => p.providerId === providerId),
      ),
    )
  }

  /** The ledgers as each of these steps of their owner left them. */
  *ledgersAt(target: Target, seqs: readonly number[]): Database.Program<ProviderLedgerRow[][]> {
    if (!seqs.length) return []
    const from = seqs.reduce((a, b) => Math.min(a, b))
    const saved = yield* this.scan("provider_entries", key(target), { from: [from] })
    let last: { readonly parts: readonly SavedPart[]; readonly rows: ProviderLedgerRow[] } | undefined
    return seqs.map((seq) => {
      const parts = saved.filter((p) => p.since <= seq && seq <= p.until)
      if (last?.parts.length !== parts.length || last.parts.some((p, i) => p !== parts[i])) {
        const ids = new Set(parts.map((p) => p.providerId))
        const rows = [...ids].sort().map((id) =>
          this.joinLedger(
            target,
            id,
            parts.filter((p) => p.providerId === id),
          ),
        )
        last = { parts, rows }
      }
      return last.rows
    })
  }

  /** Write the parts of a ledger that changed. `seq` is the last step of its owner. While that step is saved, every
   * part that it saw is kept for history. A part that came later is not, because no step has seen it. */
  *saveLedger(row: ProviderLedgerRow, seq: number): Database.Program<void> {
    const { chartName, instanceId, providerId } = row
    const owner = { chartName, instanceId, providerId }
    const address = [chartName, instanceId, current, providerId]
    const slot = (part: LedgerCodec.Part) => JSON.stringify([part.kind, part.id])
    const before = new Map(
      (yield* this.scan("provider_entries", address)).map((part) => [slot(part), part]),
    )
    const last = yield* Database.request(
      this.tx.objectStore("steps").getKey([this.handle.namespace, chartName, instanceId, seq]),
    )
    const retire = (part: SavedPart) => {
      if (last !== undefined && part.since <= seq) this.put("provider_entries", { ...part, until: seq })
    }
    for (const part of LedgerCodec.split(row)) {
      const prior = before.get(slot(part))
      before.delete(slot(part))
      if (prior?.valueJson === part.valueJson) continue
      if (prior) retire(prior)
      this.put("provider_entries", { ...owner, ...part, since: seq + 1, until: current })
    }
    for (const part of before.values()) {
      retire(part)
      this.delete("provider_entries", [...address, part.kind, part.id])
    }
    if (!(yield* this.get("provider_ledgers", [providerId]))) this.put("provider_ledgers", owner)
  }

  put<K extends StoreName>(name: K, row: Rows[K], mode: "put" | "add" = "put") {
    const value = tables[name].decode(row)
    return this.tx.objectStore(name)[mode]({ ...value, namespace: this.handle.namespace })
  }

  delete(name: StoreName, key: Key) {
    this.tx.objectStore(name).delete([this.handle.namespace, ...key])
  }

  *scan<K extends StoreName>(
    name: K,
    prefix: Key,
    options: Range<Rows[K]> = {},
  ): Database.Program<Rows[K][]> {
    const { limit = Infinity, include } = options
    const rows: Rows[K][] = []
    if (limit > 0)
      yield* this.visit(name, prefix, options, (row) => {
        if (include === undefined || include(row)) rows.push(row)
        if (rows.length >= limit) return "stop"
      })
    return rows
  }

  *visit<K extends StoreName>(
    name: K,
    prefix: Key,
    options: Bounds,
    /** Can return the key to go on with, after the prefix. */
    visit: (row: Rows[K]) => "stop" | Key | void,
  ): Database.Program<void> {
    const { factory, namespace } = this.handle
    const { direction = "next" } = options
    const start = [namespace, ...prefix, ...(options.after ?? options.from ?? [])]
    // IndexedDB sorts arrays after numbers and strings, the only suffixes
    // used by these keys. No string sentinel can bound every valid key.
    const end = [namespace, ...prefix, ...(options.to ?? [[]])]
    const order = factory.cmp(start, end)
    if (order > 0 || (order === 0 && options.after)) return
    const store = this.tx.objectStore(name)
    const source = options.index === undefined ? store : store.index(options.index)
    const range = globalThis.IDBKeyRange?.bound(start, end, options.after !== undefined)
    // A standalone injected IDBFactory can lack the realm's IDBKeyRange.
    // Seek over keys in that case and fetch values only inside our bounds.
    const read = range
      ? readCursor(source.openCursor(range, direction))
      : readCursor(source.openKeyCursor(undefined, direction))
    for (let cursor = yield* read(); cursor; cursor = yield* read()) {
      if (!range) {
        const lower = factory.cmp(cursor.key, start)
        const upper = factory.cmp(cursor.key, end)
        if (direction === "next" ? upper > 0 : lower < 0) break
        if (lower < 0 || upper > 0) {
          cursor.continue(direction === "next" ? start : end)
          continue
        }
        if (lower === 0 && options.after) {
          cursor.continue()
          continue
        }
      }
      const value: unknown =
        "value" in cursor ? cursor.value : yield* Database.request(store.get(cursor.primaryKey))
      const next = visit(tables[name].decode(value))
      if (next === "stop") break
      if (next) cursor.continue([namespace, ...prefix, ...next])
      else cursor.continue()
    }
  }

  /** Delete the steps up to `through`, and what only they saw of the ledgers. */
  *pruneSteps(target: Target, through: number) {
    const prefix = key(target)
    if (globalThis.IDBKeyRange) {
      const start = [this.handle.namespace, ...prefix]
      this.tx.objectStore("steps").delete(IDBKeyRange.bound(start, [...start, through]))
      this.tx.objectStore("provider_entries").delete(IDBKeyRange.bound(start, [...start, through, []]))
    } else {
      for (const step of yield* this.scan("steps", prefix, { to: [through] }))
        this.delete("steps", [...prefix, step.seq])
      for (const part of yield* this.scan("provider_entries", prefix, { to: [through, []] }))
        this.delete("provider_entries", [...prefix, part.until, part.providerId, part.kind, part.id])
    }
  }
}

export class Store {
  constructor(
    readonly handle: Database.Service,
    readonly durability: Durability,
  ) {}

  run<A>(
    target: Target,
    operation: string,
    mode: "readonly" | "readwrite",
    stores: readonly StoreName[],
    action: (tx: Transaction) => Database.Program<A>,
  ) {
    return Database.transaction(
      this.handle,
      stores,
      mode,
      this.durability,
      (tx) => action(new Transaction(tx, this.handle)),
      (cause) => {
        if (cause instanceof Engine.StorageError) return cause
        const error = failure(target, operation, cause, mode === "readonly" ? "Read" : "BeforeCommit")
        // A text is Motive's own reason, for example that the database is closed.
        return typeof cause === "string" ? error : withOriginal(error, Cause.fail(cause))
      },
    )
  }
}
