import { Effect, Schema } from "effect"
import {
  ResourceProtocol as Protocol,
  ResourceScheduling as Scheduling,
  type Snapshot,
} from "@radiantops/motive/driver"
import {
  coordinateColumns,
  coordinates,
  type Database,
  type Target,
} from "@radiantops/motive-storage/internal"
import { convert } from "./Codec.js"
import * as Expiry from "./Expiry.js"
import {
  defined,
  json,
  parse,
  providerAddress,
  reject,
  type Codecs,
  type Reader,
  type Registry,
} from "./Runtime.js"

type Provider = Protocol.Provider
type Meta = Omit<Protocol.Ledger, "entries" | "capacity"> & {
  alias?: Provider["alias"]
  totals?: unknown
  capacity: number | null
  open: boolean
  profile: unknown
}
interface Entry {
  readonly provider_id: string
  readonly grant_id: string
  readonly entry_json: string
}
interface Held {
  readonly provider_id: string
  readonly obligation_id: string
  readonly payload_json: string
  readonly next_deliver_at: number | null
}
interface Grant extends Omit<Protocol.Coordinate, "finish"> {
  readonly finish?: readonly [string, string]
  readonly requester: Protocol.Requester
}
/** A new request has more fields in memory. Name each one that is saved, so that none of those comes along. */
function savedGrant(item: Protocol.Coordinate, key: unknown, requester: Protocol.Requester | undefined) {
  const { id, owner, path, keyId, permits, contention, serviceClass, status, order, overtakes } = item
  const saved = {
    id,
    owner,
    path,
    key,
    keyId,
    permits,
    contention,
    serviceClass,
    status,
    order,
    overtakes,
    finish: item.finish && Scheduling.writeFinish(item.finish),
    requester,
  }
  return saved satisfies { readonly [K in keyof Grant]-?: Grant[K] | undefined }
}
function group<T extends { provider_id: string }>(rows: readonly T[]) {
  const grouped = new Map<string, T[]>()
  for (const row of rows) {
    const key = row.provider_id
    const list = grouped.get(key)
    if (list) list.push(row)
    else grouped.set(key, [row])
  }
  return grouped
}
export function ids(
  who: Target,
  reg: Codecs,
  delegations: Snapshot.Facets["delegations"],
  saved?: Readonly<Record<string, number>>,
) {
  const ids = new Set(reg.program.providers.map((i) => Protocol.providerId(who, reg.program.mounts[i]!)))
  for (const binding of Object.values(delegations)) ids.add(binding.provider)
  // After a move the pinned revisions still name the original ledger.
  for (const id of Object.keys(saved ?? {})) {
    if (ids.has(id)) continue
    const p = providerAddress(id)
    if (p.chartName === who.chartName && p.instanceId === who.instanceId) ids.add(id)
  }
  return [...ids].sort()
}
export function local(who: Target, book: Protocol.LedgerTable) {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(book).filter(
        ([, p]) => p.chartName === who.chartName && p.instanceId === who.instanceId,
      ),
    ),
  )
}
/** Only a new independent root starts with authored mount addresses. Resolve
 * those once, before locking its full provider set in the usual ID order.
 * Checkpoint reads then validate the chosen rows under those locks. */
export function pin(db: Database, routes: Snapshot.Facets["delegations"]) {
  const owners = Object.values(routes).flatMap((route) => (route.foreign ? [route.foreign] : []))
  if (!owners.length) return Effect.succeed(routes)
  return Effect.gen(function* () {
    const targets = db.rows(coordinates(owners), coordinateColumns)
    const rows = yield* db.sql<{ provider_id: string; ledger_json: string }>`SELECT provider_id,ledger_json
      FROM ${db.table("provider_ledgers")} WHERE (chart_name,instance_id) IN (${targets})`
    const aliases = new Map<string, string>()
    for (const row of rows) {
      const { alias } = parse<Meta>(row.ledger_json)
      if (!alias) continue
      const owner = providerAddress(row.provider_id)
      const id = Protocol.providerId(owner, { id: alias.destination })
      if (aliases.has(id)) return reject("InvalidProviderAlias")
      aliases.set(id, row.provider_id)
    }
    if (!aliases.size) return routes
    return Object.freeze(
      Object.fromEntries(
        Object.entries(routes).map(([key, binding]) => {
          const provider = aliases.get(binding.provider)
          return [key, provider ? { ...binding, provider } : binding]
        }),
      ),
    )
  })
}
interface Image {
  ledger_json: string
  revision: number
  readonly entries: Map<string, Entry>
  readonly retained: Map<string, Held>
}
export type Images = ReadonlyMap<string, Image>
interface Undo {
  readonly ledger_json: string
  readonly entries: readonly (readonly [string, Entry | null])[]
  readonly retained: readonly (readonly [string, Held | null])[]
}
function decode(registry: Reader, id: string, image: Image, current?: Provider) {
  return Effect.gen(function* () {
    const { ledger_json } = image
    const { open, profile, capacity, alias: savedAlias, totals: saved, ...meta } = parse<Meta>(ledger_json)
    // Rewind the ledger contents, but resolve its stable ID in the reader's
    // program. A child's migration step can predate one or more owner moves.
    const alias = current ? current.alias : savedAlias
    const { reg, source, who, m } = registry.provider(id, alias)
    const owners: Record<string, Protocol.Requester> = Object.create(null)
    const retention: Record<string, Protocol.Retention> = Object.create(null)
    const coordinates: Protocol.Coordinate[] = []
    const key = (value: unknown) => convert(reg, "decode", source.spec.key, value)
    for (const row of image.entries.values()) {
      const { requester, finish, ...item } = parse<Grant>(row.entry_json)
      if (item.id !== row.grant_id) return reject("InvalidGrant")
      owners[item.id] = Object.freeze(requester)
      coordinates.push(
        Object.freeze({
          ...item,
          ...(finish !== undefined && { finish: Scheduling.readFinish(finish) }),
          key: yield* key(item.key),
        }),
      )
    }
    for (const row of image.retained.values()) {
      const item = parse<Protocol.Retention>(row.payload_json)
      if (item.keyId !== row.obligation_id || item.deadline !== row.next_deliver_at)
        return reject("InvalidRetention")
      retention[item.keyId] = Object.freeze({ ...item, key: yield* key(item.key) })
    }
    const unscored = {
      ...meta,
      capacity: capacity ?? Infinity,
      entries: Object.freeze(coordinates.sort((a, b) => a.order - b.order)),
    }
    const ledger = Scheduling.restore(unscored, saved)
    return Object.freeze({
      ...who,
      id,
      mount: m.index,
      ...(alias && { alias: Object.freeze(alias) }),
      resource: source,
      open,
      profile: yield* convert(reg, "decode", source.spec.profile, profile),
      ledger,
      owners: Object.freeze(owners),
      retention: Object.freeze(retention),
    })
  })
}

/** A machine can end a child, or park, while it holds its providers, and then
 * waits for the steps below it. So a step locks its providers before it locks
 * the machines above it, or the two would wait for each other. */
export function lock(db: Database, providerIds: readonly string[]) {
  const wanted = db.pg ? providerIds.map((id) => ({ id })) : []
  return wanted.length
    ? Effect.asVoid(db.sql`SELECT 1 FROM ${db.table("provider_ledgers")}
        WHERE provider_id IN (${db.rows(wanted, { id: "text" })}) ORDER BY provider_id${db.lock}`)
    : Effect.void
}
// Fetch BIGINT as text so even a value outside the JS range reaches the
// provider's own validation, instead of failing the whole SQLite query.
const revisionOf = Schema.decodeEffect(Schema.NumberFromString.check(Schema.isInt()))

/** One lock order for local, delegated and foreign providers. The queue
 * belongs to the granting site. Descendants never update ancestor heads. */
export function read(
  db: Database,
  registry: Reader,
  providerIds: readonly string[],
  write: boolean,
  reading?: (id: string, alias: Provider["alias"]) => boolean,
) {
  const { sql } = db
  return Effect.gen(function* () {
    const book: Record<string, Provider> = Object.create(null)
    const images = new Map<string, Image>()
    let revision = 0
    if (!providerIds.length) return { revision, images, book: Object.freeze(book) }
    const wanted = db.rows(
      providerIds.map((id) => ({ id })),
      { id: "text" },
    )
    const rows = yield* sql<{
      provider_id: string
      ledger_json: string
      revision: string
    }>`SELECT provider_id,ledger_json,CAST(revision AS TEXT) AS revision
      FROM ${db.table("provider_ledgers")} WHERE provider_id IN (${wanted}) ORDER BY provider_id${write ? db.lock : db.share}`
    if (rows.length) {
      const entries = group(
        yield* sql<Entry>`SELECT provider_id,grant_id,entry_json FROM ${db.table("provider_entries")} WHERE provider_id IN (${wanted})`,
      )
      const retained = group(
        yield* sql<Held>`SELECT provider_id,obligation_id,payload_json,next_deliver_at
        FROM ${db.table("provider_obligations")} WHERE provider_id IN (${wanted}) AND kind='Retention'`,
      )
      // A migration validates in declaration order, independently of lock order.
      const byId = reading && new Map(rows.map((row) => [row.provider_id, row]))
      for (const row of byId ? providerIds.map((id) => byId.get(id)) : rows) {
        if (!row) continue
        const { provider_id: id, ledger_json } = row
        if (reading && !reading(id, parse<Meta>(ledger_json).alias)) continue
        const rev = yield* revisionOf(row.revision)
        const image: Image = {
          ledger_json,
          revision: rev,
          entries: new Map(entries.get(id)?.map((e) => [e.grant_id, e])),
          retained: new Map(retained.get(id)?.map((e) => [e.obligation_id, e])),
        }
        images.set(id, image)
        revision += rev
        book[id] = yield* decode(registry, id, image)
      }
    }
    return { book: Object.freeze(book), revision, images }
  })
}
// Release and abandonment can outlive the claimant, so they must also
// resolve a move without opening that machine's checkpoint.
export function addresses(db: Database, ids: readonly string[]) {
  const wanted = db.rows(
    ids.map((id) => ({ id })),
    { id: "text" },
  )
  return Effect.map(
    db.sql<{ provider_id: string; ledger_json: string }>`SELECT provider_id,ledger_json
    FROM ${db.table("provider_ledgers")} WHERE provider_id IN (${wanted})`,
    (rows) =>
      Object.fromEntries(
        rows.map(({ provider_id, ledger_json }) => [provider_id, parse<Meta>(ledger_json)]),
      ),
  )
}

interface Cleanup extends Target {
  readonly provider: string
  readonly payload: string
}
/** The unfinished releases that a start must still wait for. Read the owed
 * cleanup last, so that a grant released in between counts twice, not never. */
export function occupied(db: Database, claims: readonly Protocol.Claim[]) {
  const { sql } = db
  const wanted = db.rows(
    claims.map(({ provider }) => ({ id: provider })),
    { id: "text" },
  )
  const owed = sql<Cleanup>`SELECT o.provider_id AS "provider",o.payload_json AS "payload",
      d.chart_name AS "chartName",d.instance_id AS "instanceId"
    FROM ${db.table("provider_obligations")} AS o JOIN ${db.table("duties")} AS d ON d.id=o.obligation_id
    WHERE o.provider_id IN (${wanted}) AND o.kind='Release'`
  return Effect.gen(function* () {
    if (!(yield* owed).length) return []
    const ledgers = yield* sql<{ provider_id: string; ledger_json: string }>`SELECT provider_id,ledger_json
      FROM ${db.table("provider_ledgers")} WHERE provider_id IN (${wanted})`
    const entries = group(
      yield* sql<Entry>`SELECT provider_id,grant_id,entry_json FROM ${db.table("provider_entries")} WHERE provider_id IN (${wanted})`,
    )
    const cleanup = yield* owed
    return claims.flatMap(({ provider, id }) => {
      const held = cleanup.filter((row) => row.provider === provider)
      const ledger = {
        ...parse<Meta>(
          defined(
            ledgers.find((row) => row.provider_id === provider),
            "MissingProvider",
          ).ledger_json,
        ),
        entries: (entries.get(provider) ?? []).map((row) => parse<Grant>(row.entry_json)),
      }
      const releases = held.map((row) => row.payload)
      if (Protocol.vacant(ledger, id, releases)) return []
      return held.map(({ chartName, instanceId }) => ({ provider, chartName, instanceId }))
    })
  })
}
export function versions(images: Images, previous: Protocol.LedgerTable, next: Protocol.LedgerTable) {
  return Object.fromEntries(
    Object.entries(next).map(([id, p]) => {
      const revision = (images.get(id)?.revision ?? 0) + (previous[id] === p ? 0 : 1)
      if (!Number.isSafeInteger(revision)) return reject("InvalidProviderRevision")
      return [id, revision]
    }),
  )
}

export type Retired = Pick<
  import("@radiantops/motive-storage/internal").Job,
  "id" | "chart_name" | "instance_id" | "status"
>

export function save(
  db: Database,
  registry: Registry,
  previous: Protocol.LedgerTable,
  next: Protocol.LedgerTable,
  images: Images,
) {
  const { sql } = db
  return Effect.gen(function* () {
    const metas: { provider_id: string; chart_name: string; instance_id: string; ledger_json: string }[] =
      []
    const added: Entry[] = [],
      put: Held[] = []
    const retire: { id: string }[] = []
    const removed: Pick<Entry, "provider_id" | "grant_id">[] = [],
      drop: Pick<Held, "provider_id" | "obligation_id">[] = []
    for (const p of Object.values(next)) {
      const old = previous[p.id]
      if (old === p) continue
      const { reg, source } = registry.provider(p.id)
      const key = (value: unknown) => convert(reg, "encode", source.spec.key, value)
      const { entries, capacity, ...meta } = p.ledger
      const previousImage = images.get(p.id)
      const upgrading = previousImage && parse<Meta>(previousImage.ledger_json).totals !== undefined
      metas.push({
        provider_id: p.id,
        chart_name: p.chartName,
        instance_id: p.instanceId,
        ledger_json: json({
          ...meta,
          capacity: capacity === Infinity ? null : capacity,
          open: p.open,
          alias: p.alias,
          profile: yield* convert(reg, "encode", source.spec.profile, p.profile),
        }),
      })
      const remaining = new Map(old?.ledger.entries.map((e) => [e.id, e]))
      for (const item of entries) {
        const last = remaining.get(item.id)
        remaining.delete(item.id)
        if (!upgrading && last === item && p.owners[item.id] === old?.owners[item.id]) continue
        added.push({
          provider_id: p.id,
          grant_id: item.id,
          entry_json: json(savedGrant(item, yield* key(item.key), p.owners[item.id])),
        })
      }
      for (const grant_id of remaining.keys()) removed.push({ provider_id: p.id, grant_id })
      for (const [obligation_id, r] of Object.entries(p.retention)) {
        if (old?.retention[obligation_id] === r) continue
        put.push({
          provider_id: p.id,
          obligation_id,
          payload_json: json({ ...r, key: yield* key(r.key) }),
          next_deliver_at: r.deadline ?? null,
        })
      }
      if (old)
        for (const [obligation_id, held] of Object.entries(old.retention)) {
          const next = p.retention[obligation_id]
          if (held.generation !== next?.generation) retire.push({ id: Expiry.id(p.id, held.generation) })
          if (!next) drop.push({ provider_id: p.id, obligation_id })
        }
    }
    if (metas.length) {
      const grants = group([...added, ...removed])
      const keys = group([...put, ...drop])
      const changes: { provider_id: string; revision: number; undo_json: string }[] = []
      for (const { provider_id: id } of metas) {
        const image = images.get(id)
        if (!image) continue
        const undo: Undo = {
          ledger_json: image.ledger_json,
          entries: (grants.get(id) ?? []).map((e) => [e.grant_id, image.entries.get(e.grant_id) ?? null]),
          retained: (keys.get(id) ?? []).map((e) => [
            e.obligation_id,
            image.retained.get(e.obligation_id) ?? null,
          ]),
        }
        changes.push({ provider_id: id, revision: image.revision + 1, undo_json: json(undo) })
      }
      if (changes.length) {
        yield* sql`INSERT INTO ${db.table("provider_changes")}(provider_id,revision,undo_json)
          ${db.rows(changes, { provider_id: "text", revision: "bigint", undo_json: "text" })}`
        const prune = changes
          .filter((row) => row.revision > db.retention)
          .map((row) => ({ provider_id: row.provider_id, cutoff: row.revision - db.retention }))
        if (prune.length)
          yield* sql`DELETE FROM ${db.table("provider_changes")} AS c
          WHERE provider_id IN (${db.rows(
            prune.map((p) => ({ id: p.provider_id })),
            { id: "text" },
          )}) AND EXISTS(
          SELECT 1 FROM (${db.rows(prune, { provider_id: "text", cutoff: "bigint" })}) AS p
          WHERE c.provider_id=p.provider_id AND c.revision<=p.cutoff)
          AND NOT EXISTS (SELECT 1 FROM ${db.table("step_providers")} AS pin
            WHERE pin.provider_id=c.provider_id AND pin.revision<c.revision)`
      }
    }
    const ledgers = db.table("provider_ledgers")
    if (metas.length)
      yield* sql`INSERT INTO ${ledgers}(provider_id,chart_name,instance_id,ledger_json,revision)
      SELECT batch.*,1 FROM (${db.rows(metas, { provider_id: "text", chart_name: "text", instance_id: "text", ledger_json: "text" })}) AS batch WHERE true
      ON CONFLICT(provider_id) DO UPDATE SET revision=${ledgers}.revision+1,ledger_json=excluded.ledger_json`
    if (removed.length)
      yield* sql`DELETE FROM ${db.table("provider_entries")} WHERE (provider_id,grant_id) IN (
      ${db.rows(removed, { provider_id: "text", grant_id: "text" })})`
    if (added.length)
      yield* sql`INSERT INTO ${db.table("provider_entries")}(provider_id,grant_id,entry_json)
      ${db.rows(added, { provider_id: "text", grant_id: "text", entry_json: "text" })}
      ON CONFLICT(provider_id,grant_id) DO UPDATE SET entry_json=excluded.entry_json`
    // Acknowledgement and consumption win against the exact generation,
    // even if its expiry originated in another chart or was transferred to
    // the provider's parked queue. The transport alarm can still arrive.
    let retired: readonly Retired[] = []
    if (retire.length)
      retired = yield* sql<Retired>`DELETE FROM ${db.table("duties")}
        WHERE kind='Expiry' AND id IN (${db.rows(retire, { id: "text" })}) RETURNING id,chart_name,instance_id,status`
    if (drop.length)
      yield* sql`DELETE FROM ${db.table("provider_obligations")} WHERE (provider_id,obligation_id) IN (
      ${db.rows(drop, { provider_id: "text", obligation_id: "text" })})`
    if (put.length)
      yield* sql`INSERT INTO ${db.table("provider_obligations")}(provider_id,obligation_id,payload_json,next_deliver_at,kind)
      SELECT batch.*,'Retention' FROM (${db.rows(put, { provider_id: "text", obligation_id: "text", payload_json: "text", next_deliver_at: "double precision" })}) AS batch WHERE true
      ON CONFLICT(provider_id,obligation_id) DO UPDATE SET payload_json=excluded.payload_json,next_deliver_at=excluded.next_deliver_at`
    return retired
  })
}

interface Range {
  readonly provider_id: string
  readonly after_revision: number
  readonly through_revision: number
}
interface Change {
  readonly provider_id: string
  readonly revision: unknown
  readonly undo_json: string
}

/** Keep one round trip. A set-returning JSON function has no useful cardinality
 * estimate on PostgreSQL. Bound the scan by the exact locked revision span of
 * each provider so a six-revision rewind doesn't scan the entire diary. */
export function history(db: Database, ranges: readonly Range[]) {
  const { sql } = db
  const keys = db.rows(ranges, {
    provider_id: "text",
    after_revision: "bigint",
    through_revision: "bigint",
  })
  const table = db.table("provider_changes")
  const match = sql`c.provider_id=r.provider_id AND c.revision>r.after_revision AND c.revision<=r.through_revision`
  if (db.pg)
    return sql<Change>`SELECT prior.* FROM (${keys}) AS r CROSS JOIN LATERAL (
    SELECT c.provider_id,c.revision,c.undo_json FROM ${table} AS c WHERE ${match} ORDER BY c.revision DESC LIMIT (r.through_revision-r.after_revision)
  ) AS prior ORDER BY prior.provider_id,prior.revision DESC`
  return sql<Change>`SELECT c.provider_id,c.revision,c.undo_json FROM (${keys}) AS r JOIN ${table} AS c ON ${match}
    ORDER BY c.provider_id,c.revision DESC`
}

/** Rewind each locked provider once, fetching the revision spans for a
 * whole descending page in one statement. A missing revision is a gap.
 * Decoded ledgers are immutable, even as we continue rewinding the images. */
export function reader(db: Database, registry: Reader, head: Images, current: Protocol.LedgerTable) {
  const images = new Map(head)
  const decoded = new Map(Object.entries(current))
  return (
    requests: readonly { readonly seq: number; readonly providers: Readonly<Record<string, number>> }[],
    reading?: (seq: number) => void,
  ) =>
    Effect.gen(function* () {
      const oldest = new Map<string, number>()
      for (const { seq, providers: request } of requests) {
        reading?.(seq)
        if (!request || typeof request !== "object" || Array.isArray(request))
          return reject("InvalidProviderBook")
        for (const [id, revision] of Object.entries(request)) {
          const through = oldest.get(id) ?? images.get(id)?.revision
          if (!through || !Number.isSafeInteger(revision) || revision < 1 || revision > through)
            return reject("InvalidProviderRevision")
          oldest.set(id, revision)
        }
      }
      const ranges: Range[] = []
      for (const [id, revision] of oldest) {
        const image = images.get(id)!
        if (revision === image.revision) continue
        ranges.push({ provider_id: id, after_revision: revision, through_revision: image.revision })
        if (image === head.get(id))
          images.set(id, { ...image, entries: new Map(image.entries), retained: new Map(image.retained) })
      }
      const rows = ranges.length ? group(yield* history(db, ranges)) : new Map<string, Change[]>()
      const offsets = new Map<string, number>()
      const books: Protocol.LedgerTable[] = []
      for (const { seq, providers: request } of requests) {
        reading?.(seq)
        const result: Record<string, Provider> = Object.create(null)
        for (const [id, revision] of Object.entries(request)) {
          const image = images.get(id)!
          if (image.revision !== revision) {
            let offset = offsets.get(id) ?? 0
            while (image.revision > revision) {
              const row = rows.get(id)?.[offset++]
              if (!row || db.integer(row.revision) !== image.revision) return
              const prior = parse<Undo>(row.undo_json)
              image.revision--
              image.ledger_json = prior.ledger_json
              for (const [key, entry] of prior.entries) {
                if (entry) image.entries.set(key, entry)
                else image.entries.delete(key)
              }
              for (const [key, entry] of prior.retained) {
                if (entry) image.retained.set(key, entry)
                else image.retained.delete(key)
              }
            }
            offsets.set(id, offset)
            decoded.set(id, yield* decode(registry, id, image, current[id]))
          }
          result[id] = decoded.get(id)!
        }
        books.push(Object.freeze(result))
      }
      return books
    })
}
