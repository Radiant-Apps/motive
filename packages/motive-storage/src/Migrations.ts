import { Effect } from "effect"
import { type Failure, type Database, type Target, failure } from "./Database.js"

// ASCII MOT and one byte for the SQL generation, independent of chart and wire versions.
const format = 0x4d4f5401
const address = "chart_name TEXT NOT NULL, instance_id TEXT NOT NULL"
const owner = "chart_name,instance_id"
const slot = "mount_id TEXT NOT NULL, member_key TEXT NOT NULL"
const member = owner + ",mount_id,member_key"
/** The type of a number that grows with every step. PostgreSQL's INTEGER ends at
 * 2,147,483,647, and its driver does not return a BIGINT as a number. A double
 * keeps every whole number that JavaScript does. */
const count = "COUNT"
const typed = (db: Database, ddl: string) => ddl.replaceAll(count, db.pg ? "DOUBLE PRECISION" : "INTEGER")
const schema = {
  version: "version INTEGER PRIMARY KEY",
  cluster: "id INTEGER PRIMARY KEY CHECK(id=1), prefix TEXT NOT NULL",
  retired:
    "address_digest TEXT PRIMARY KEY, epoch INTEGER NOT NULL CHECK(epoch>0), next_start TEXT NOT NULL",
  heads: `${address}, seq ${count} NOT NULL CHECK(seq>=0), epoch INTEGER NOT NULL CHECK(epoch>0),
    start_id TEXT NOT NULL, status TEXT NOT NULL, manifest_digest TEXT, head_json TEXT NOT NULL,
    updated_at DOUBLE PRECISION NOT NULL, birth_digest TEXT, incident_id TEXT, resolving TEXT, through ${count} NOT NULL DEFAULT 0,
    fields_json TEXT, PRIMARY KEY(${owner})`,
  head_fields: `${address}, digest TEXT NOT NULL, value_json TEXT NOT NULL, PRIMARY KEY(${owner},digest)`,
  manifests: "digest TEXT PRIMARY KEY, manifest_json TEXT NOT NULL",
  members: `${address}, ${slot}, member_json TEXT NOT NULL, fields_json TEXT, PRIMARY KEY(${member})`,
  member_fields: `${address}, ${slot}, digest TEXT NOT NULL, value_json TEXT NOT NULL, PRIMARY KEY(${member},digest)`,
  receipts: `${address}, address TEXT NOT NULL, receipt_key TEXT NOT NULL, content_digest TEXT,
    position_seq ${count}, expires_at DOUBLE PRECISION, PRIMARY KEY(${owner},address,receipt_key),
    CHECK((content_digest IS NULL) = (position_seq IS NULL))`,
  births: `parent_chart TEXT NOT NULL, parent_instance TEXT NOT NULL, child_chart TEXT NOT NULL, child_instance TEXT NOT NULL,
    ${slot}, generation TEXT NOT NULL, attempt INTEGER NOT NULL, delegations_json TEXT NOT NULL,
    input_json TEXT NOT NULL, ancestors_json TEXT NOT NULL, depth INTEGER NOT NULL, parent_seq ${count} NOT NULL,
    PRIMARY KEY(child_chart,child_instance)`,
  ownership: `${address}, generation TEXT NOT NULL, attempt INTEGER NOT NULL, open INTEGER NOT NULL, PRIMARY KEY(${owner})`,
  // Every decision about a shared provider advances its revision.
  provider_ledgers: `provider_id TEXT PRIMARY KEY, ${address}, revision BIGINT NOT NULL, ledger_json TEXT NOT NULL`,
  provider_changes: `provider_id TEXT NOT NULL, revision BIGINT NOT NULL, undo_json TEXT NOT NULL, PRIMARY KEY(provider_id,revision)`,
  provider_entries: `provider_id TEXT NOT NULL, grant_id TEXT NOT NULL, entry_json TEXT NOT NULL, PRIMARY KEY(provider_id,grant_id)`,
  provider_obligations: `provider_id TEXT NOT NULL, obligation_id TEXT NOT NULL, kind TEXT NOT NULL, payload_json TEXT NOT NULL,
    next_deliver_at DOUBLE PRECISION, PRIMARY KEY(provider_id,obligation_id)`,
  publication_obligations: `provider_id TEXT NOT NULL, obligation_id TEXT NOT NULL, payload_json TEXT NOT NULL,
    PRIMARY KEY(provider_id,obligation_id)`,
  preparations: `run_id TEXT NOT NULL, provider_id TEXT NOT NULL, path_id TEXT NOT NULL,
    disposition TEXT NOT NULL CHECK(disposition IN ('Preparing','Committed','Abandoning')), obligation_id TEXT,
    CHECK((disposition='Preparing')=(obligation_id IS NULL)), PRIMARY KEY(run_id,provider_id,path_id)`,
  provider_fences: `${address}, epoch INTEGER NOT NULL CHECK(epoch>0), start_id TEXT NOT NULL, PRIMARY KEY(${owner})`,
  duties: `id TEXT PRIMARY KEY, ${address}, seq ${count} NOT NULL, action_index INTEGER NOT NULL, kind TEXT NOT NULL,
    source TEXT NOT NULL, destination TEXT NOT NULL, lane TEXT, payload_json TEXT NOT NULL, origin_json TEXT, status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, claim_epoch INTEGER, next_deliver_at DOUBLE PRECISION,
    failures INTEGER NOT NULL DEFAULT 0, redriven INTEGER NOT NULL DEFAULT 0, last_error TEXT,
    UNIQUE(${owner},seq,action_index)`,
  park_incidents: `${address}, incident_id TEXT NOT NULL, seq ${count} NOT NULL, occurred_at DOUBLE PRECISION NOT NULL,
    cause_json TEXT NOT NULL, PRIMARY KEY(${owner},incident_id)`,
  park_duties: `${address}, incident_id TEXT NOT NULL, duty_id TEXT NOT NULL, seq ${count} NOT NULL, action_index INTEGER NOT NULL,
    duty_json TEXT NOT NULL, PRIMARY KEY(${owner},incident_id,duty_id)`,
  park_dispositions: `${address}, request_id TEXT NOT NULL, incident_id TEXT NOT NULL, command_json TEXT NOT NULL,
    disposition_json TEXT NOT NULL, PRIMARY KEY(${owner},request_id)`,
  step_providers: `${address}, seq ${count} NOT NULL, provider_id TEXT NOT NULL, revision BIGINT NOT NULL,
    PRIMARY KEY(${owner},seq,provider_id)`,
  steps: `${address}, seq ${count} NOT NULL, occurred_at DOUBLE PRECISION NOT NULL, event_json TEXT NOT NULL,
    provenance_json TEXT NOT NULL, trace_json TEXT NOT NULL, undo_json TEXT NOT NULL, rules TEXT, PRIMARY KEY(${owner},seq)`,
  migration_fences: `${address}, migration_epoch TEXT NOT NULL, root_chart TEXT NOT NULL, root_instance TEXT NOT NULL,
    migration_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','closed')),
    created_at DOUBLE PRECISION NOT NULL, updated_at DOUBLE PRECISION NOT NULL, PRIMARY KEY(${owner})`,
  migration_receipts: `${address}, migration_id TEXT NOT NULL, source_seq ${count} NOT NULL CHECK(source_seq>0),
    target_seq ${count} NOT NULL CHECK(target_seq=source_seq+1), migration_epoch TEXT NOT NULL,
    committed_at DOUBLE PRECISION NOT NULL, PRIMARY KEY(${owner},migration_id,source_seq)`,
} as const
const indexes = {
  by_status: "heads(chart_name,status,updated_at,instance_id)",
  by_parent: "births(parent_chart,parent_instance,child_chart,child_instance)",
  provider_pins: "step_providers(provider_id,revision)",
  live_work: "duties(chart_name,instance_id,seq,action_index) WHERE status IN ('pending','delivering')",
  ordered_work: "duties(chart_name,instance_id,lane,seq,action_index) WHERE lane IS NOT NULL",
  held: "duties(chart_name,instance_id,action_index) WHERE source='Held'",
  by_batch: "duties(chart_name,instance_id,seq,next_deliver_at) WHERE next_deliver_at IS NOT NULL",
  wake: "duties(next_deliver_at,chart_name,instance_id) WHERE next_deliver_at IS NOT NULL",
  expiry:
    "provider_obligations(next_deliver_at,provider_id,obligation_id) WHERE next_deliver_at IS NOT NULL",
  retained:
    "receipts(expires_at,chart_name,instance_id) WHERE expires_at IS NOT NULL AND content_digest IS NOT NULL",
  provider_book: "provider_ledgers(chart_name,instance_id,provider_id)",
  received: "preparations(provider_id)",
  published: "preparations(obligation_id)",
  incident_order: "park_incidents(chart_name,instance_id,occurred_at,incident_id)",
  incident_tasks: "park_duties(chart_name,instance_id,incident_id,seq,action_index)",
  // Birth keeps the original mount_id after a rename. Locate the same keyed
  // child under its current mount without scanning the entire parent roster.
  members_by_key: "members(chart_name,instance_id,member_key)",
  fences_by_epoch: "migration_fences(migration_epoch,status)",
  fences_by_root: "migration_fences(root_chart,root_instance)",
  migrations_by_epoch: "migration_receipts(migration_epoch)",
  migrations_by_target: "migration_receipts(chart_name,instance_id,target_seq)",
}
/** Indexes that PostgreSQL needs in another form. */
const postgres: Readonly<Record<string, string>> = {
  by_status: "(chart_name,status,updated_at,instance_id) INCLUDE (seq,incident_id)",
  // A purge looks for the start of an ID, whatever the collation.
  published: "(obligation_id text_pattern_ops)",
}
// Derive the column inventory from the same static declarations used to install it.
const columns = Object.entries(schema).map(([name, ddl]) => ({
  name,
  key: /PRIMARY KEY\(([^)]+)\)/.exec(ddl)?.[1] ?? ddl.split(" ")[0],
  shape: Array.from(
    ddl.matchAll(/(\w+) (TEXT|INTEGER|BIGINT|COUNT|DOUBLE PRECISION)/g),
    ([column]) => column,
  ),
}))

/** The columns that this release knows. On PostgreSQL a prepared statement that asks for all columns fails once a later
 * release has added one, so a running server names them. */
export function columnsOf(db: Database, table: keyof typeof schema, column = (name: string) => name) {
  const { shape } = columns.find(({ name }) => name === table)!
  return db.sql.literal(shape.map((declared) => column(declared.split(" ")[0]!)).join(","))
}

/** Only a new store may be initialized. A matching number alone
 * cannot make a partial installation safe to open. Inspection never writes. */
export function checkFormat(db: Database, reader?: Target) {
  const { sql, prefix } = db
  const names = sql.in(columns.map(({ name }) => prefix + "_" + name))
  return Effect.gen(function* () {
    type Table = {
      name: string
      shape: string | null
      pk: string | null
      namespace?: string
      shadow?: boolean | number
    }
    const tables = db.pg
      ? yield* sql<Table>`SELECT c.relname AS name, n.nspname AS namespace, c.relnamespace=pg_my_temp_schema() AS shadow,
          string_agg(a.attname, ',' ORDER BY array_position(k.conkey,a.attnum))
            FILTER (WHERE a.attnum=ANY(k.conkey)) AS pk,
          string_agg(a.attname || ' ' || upper(format_type(a.atttypid,a.atttypmod)), ',' ORDER BY a.attname COLLATE "C") AS shape
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
        LEFT JOIN pg_constraint k ON k.conrelid=c.oid AND k.contype='p'
        WHERE c.relname IN ${names} AND ${
          // Install only where CREATE TABLE writes. An inspector may resolve a
          // store farther down the search path, but never across two schemas.
          reader
            ? sql`pg_table_is_visible(c.oid)`
            : sql`(n.nspname=current_schema() OR (c.relnamespace=pg_my_temp_schema() AND pg_table_is_visible(c.oid)))`
        }
        GROUP BY c.oid,n.nspname`
      : yield* sql<Table>`SELECT m.name, group_concat(p.name, ',' ORDER BY p.pk) FILTER (WHERE p.pk>0) AS pk,
          group_concat(p.name || ' ' || upper(p.type), ',' ORDER BY p.name) AS shape, 0 AS shadow
        FROM sqlite_schema m JOIN pragma_table_info(m.name, 'main') p
        WHERE m.type IN ('table','view') AND m.name COLLATE NOCASE IN ${names} GROUP BY m.name
        UNION ALL SELECT name,NULL,NULL,1 FROM sqlite_temp_schema WHERE name COLLATE NOCASE IN ${names}`
    const ambiguous = tables.some((t) => t.shadow || t.namespace !== tables[0]!.namespace)
    const found = new Map(tables.map((table) => [table.name, table]))
    // A later release can add a column. This one neither reads nor writes it.
    const incompatible = ({ name, shape, key }: (typeof columns)[number]) => {
      const table = found.get(prefix + "_" + name)
      const actual = new Set(table?.shape?.split(","))
      return table?.pk !== key || shape.some((column) => !actual.has(typed(db, column)))
    }
    // ProviderFence.initialize can prepare its own table before the store opens.
    if (!reader && !ambiguous && tables.length <= 1) {
      const fence = columns.find(({ name }) => name === "provider_fences")!
      if (!tables.length || !incompatible(fence)) return false
    }
    // The first generation of this format had no high-water marks. An
    // inspector can still read it. Writers add the table under the installer lock.
    const legacy = !found.has(prefix + "_retired")
    const needsPins = !found.has(prefix + "_step_providers")
    const delivery = ["failures INTEGER", "redriven INTEGER", "last_error TEXT"]
    const dutyColumns = found.get(prefix + "_duties")?.shape?.split(",") ?? []
    // Upgrade only the complete preceding layout. Partial or mistyped columns fail closed.
    const needsDelivery = !delivery.some((field) =>
      dutyColumns.some((actual) => actual.split(" ")[0] === field.split(" ")[0]),
    )
    const mismatch = columns.find(
      (column) =>
        (!legacy || column.name !== "retired") &&
        (!needsPins || column.name !== "step_providers") &&
        incompatible(
          needsDelivery && column.name === "duties"
            ? { ...column, shape: column.shape.filter((field) => !delivery.includes(field)) }
            : column,
        ),
    )
    // An unknown SQLite marker can exceed the driver's safe integer range.
    const markers = found
      .get(prefix + "_version")
      ?.shape?.split(",")
      .includes("version INTEGER")
      ? yield* sql<{ version: string }>`SELECT CAST(version AS TEXT) AS version
            FROM ${db.table("version")} v ORDER BY v.version`.unprepared
      : []
    if (markers.length === 1 && markers[0]!.version === String(format) && !mismatch && !ambiguous)
      return { legacy, needsPins, needsDelivery }
    const actual = markers.map(({ version }) => version).join(", ") || "no marker"
    const issue = ambiguous
      ? " Ambiguous namespace."
      : mismatch
        ? ` Missing or incompatible table ${prefix}_${mismatch.name}.`
        : ""
    const message = `Motive storage "${prefix}" expected ${format}, found ${actual}.${issue} Check the prefix or open the database with the Motive release that wrote it. This release cannot convert it.`
    const error = failure(
      reader ?? { chartName: "", instanceId: "" },
      "UnknownFormat",
      actual,
      reader ? "Read" : "BeforeCommit",
    )
    // Keep the serializable evidence payload-free, but give the operator a local diagnostic.
    Object.defineProperty(error, "message", { value: message })
    yield* Effect.logError(message)
    return yield* error
  })
}

/** A provider with a database of its own needs only this table. In the store's
 * database it can exist before the store opens. */
export function createProviderFences(db: Database) {
  return db.sql`CREATE TABLE IF NOT EXISTS ${db.table("provider_fences")} (${db.sql.literal(schema.provider_fences)})`
}

export function migrate(db: Database): Effect.Effect<void, Failure> {
  const { sql, prefix } = db
  const version = db.table("version")
  const run = Effect.gen(function* () {
    // Serialize only concurrent installers. Ordinary decisions never take this lock.
    // Use DDL-appropriate timeouts rather than the 250ms OLTP lock_timeout so a
    // second replica starting concurrently on a cold database waits cleanly.
    if (db.pg) {
      yield* db.readCommitted
      yield* sql.batch([sql`SET LOCAL statement_timeout = '30s'`, sql`SET LOCAL lock_timeout = '15s'`])
      yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${"motive/" + prefix},0))`
    } else yield* db.claimNamespace()
    const installed = yield* checkFormat(db)
    if (installed) {
      if (installed.needsDelivery) {
        yield* sql`ALTER TABLE ${db.table("duties")} ADD COLUMN failures INTEGER NOT NULL DEFAULT 0`
        yield* sql`ALTER TABLE ${db.table("duties")} ADD COLUMN redriven INTEGER NOT NULL DEFAULT 0`
        yield* sql`ALTER TABLE ${db.table("duties")} ADD COLUMN last_error TEXT`
      }
      if (installed.legacy) yield* sql`CREATE TABLE ${db.table("retired")} (${sql.literal(schema.retired)})`
      if (installed.needsPins) {
        yield* sql`CREATE TABLE ${db.table("step_providers")} (${sql.literal(typed(db, schema.step_providers))})`
        yield* sql`CREATE INDEX ${db.table("provider_pins")} ON ${db.table("step_providers")}(provider_id,revision)`
      }
      return
    }
    yield* sql.batch([
      ...Object.entries(schema).map(([name, ddl]) =>
        name === "provider_fences"
          ? createProviderFences(db)
          : sql`CREATE TABLE ${db.table(name)} (${sql.literal(typed(db, ddl))})`,
      ),
      ...Object.entries(indexes).map(([name, ddl]) => {
        const at = ddl.indexOf("(")
        const columns = (db.pg && postgres[name]) || ddl.slice(at)
        return sql`CREATE INDEX IF NOT EXISTS ${db.table(name)} ON ${db.table(ddl.slice(0, at))}${sql.literal(columns)}`
      }),
      sql`INSERT INTO ${version}(version) VALUES(${format})`,
    ])
  })
  return db.pg ? sql.withTransaction(run) : db.transaction(run)
}
