import { Effect, Exit } from "effect"
import { Statement } from "effect/sql"
import { expect, it } from "vitest"
import { Delivery, ResourceProtocol } from "@radiantops/motive/driver"
import { Purge, type Database, type Failure, driverStorage } from "@radiantops/motive-storage/internal"
import { database, plansAmongMany, postgres, readsAll } from "./backend.js"

const { purgeEndedTree, purgeExpiredReceiptTombstones } = Purge
const root = { chartName: "Parent", instanceId: "root" }
const leaf = { chartName: "Job", instanceId: "child-0" }
const elsewhere = { chartName: "Other", instanceId: "root" }
const padding = "-".repeat(20)
/** A start ID is as long as a real one, and no two machines share it. */
const startOf = ({ chartName, instanceId }: typeof root) =>
  (chartName + "/" + instanceId + padding).slice(0, 20)
const zero = { purgedInstances: 0, purgedSteps: 0, purgedReceipts: 0 }

function inStore(name: string, run: (db: Database) => Effect.Effect<void, Failure>) {
  return Effect.runPromise(
    Effect.flatMap(driverStorage, (store) => run(store.db)).pipe(
      Effect.provide(database({ prefix: "purge_" + name })),
    ),
  )
}

// Every addressed table has a row for each member, plus two unrelated rows
// sharing either the chart or the instance. The grandchild uses a third chart.
function seed(db: Database, count = 1, deep = false) {
  const { sql } = db
  const children = Array.from({ length: count }, (_, i) => ({
    parent_chart: root.chartName,
    parent_instance: root.instanceId,
    child_chart: leaf.chartName,
    child_instance: "child-" + i,
  }))
  if (deep)
    children.push({
      parent_chart: leaf.chartName,
      parent_instance: leaf.instanceId,
      child_chart: "Task",
      child_instance: "child-nested",
    })
  const links = db.rows(children, {
    parent_chart: "text",
    parent_instance: "text",
    child_chart: "text",
    child_instance: "text",
  })
  const heads = db.table("heads")
  const identity = sql`chart_name,instance_id`
  return sql.batch([
    sql`INSERT INTO ${db.table("births")}
      SELECT b.*, 'mount','key','ref',1,'{}','{}','[]',1,1 FROM (${links}) b`,
    sql`INSERT INTO ${heads}(chart_name,instance_id,start_id,seq,epoch,status,manifest_digest,head_json,updated_at)
      SELECT child_chart,child_instance,substr(child_chart || '/' || child_instance || ${padding},1,20),2,1,'cancelled','chart','{}',10
        FROM ${db.table("births")}
      UNION ALL SELECT 'Parent','root',${startOf(root)},2,1,'done','chart','{}',10
      UNION ALL SELECT 'Parent','other',${startOf({ chartName: "Parent", instanceId: "other" })},2,1,'running','chart','{}',11
      UNION ALL SELECT 'Other','root',${startOf(elsewhere)},2,1,'running','chart','{}',10`,
    sql`INSERT INTO ${db.table("manifests")} VALUES ('chart','{}')`,
    sql`INSERT INTO ${db.table("steps")}
      SELECT ${identity},1,1,'{}','{}','[]','[]',NULL FROM ${heads}
      UNION ALL SELECT ${identity},2,2,'{}','{}','[]','[]',NULL FROM ${heads}`,
    sql`INSERT INTO ${db.table("receipts")} SELECT ${identity},'Run','r','hash',2,NULL FROM ${heads}`,
    sql`INSERT INTO ${db.table("head_fields")} SELECT ${identity},'digest','{}' FROM ${heads}`,
    sql`INSERT INTO ${db.table("members")} SELECT ${identity},'m','k','{}',NULL FROM ${heads}`,
    sql`INSERT INTO ${db.table("member_fields")} SELECT ${identity},'m','k','digest','{}' FROM ${heads}`,
    sql`INSERT INTO ${db.table("ownership")} SELECT ${identity},'g',1,0 FROM ${heads}`,
    sql`INSERT INTO ${db.table("provider_fences")} SELECT ${identity},1,start_id FROM ${heads}`,
    sql`INSERT INTO ${db.table("park_incidents")} SELECT ${identity},'p',1,1,'[]' FROM ${heads}`,
    sql`INSERT INTO ${db.table("park_duties")} SELECT ${identity},'p','d',1,0,'{}' FROM ${heads}`,
    sql`INSERT INTO ${db.table("park_dispositions")} SELECT ${identity},'r','p','{}','{}' FROM ${heads}`,
    sql`INSERT INTO ${db.table("provider_ledgers")}
      SELECT chart_name || '/' || instance_id, ${identity},1,'{}' FROM ${heads}`,
    sql`INSERT INTO ${db.table("provider_changes")} SELECT provider_id,1,'[]' FROM ${db.table("provider_ledgers")}`,
  ])
}

const addressed = [
  "heads",
  "head_fields",
  "receipts",
  "members",
  "member_fields",
  "ownership",
  "provider_fences",
  "park_incidents",
  "park_duties",
  "park_dispositions",
  "provider_ledgers",
]
const tables = [
  ...addressed,
  "retired",
  "provider_changes",
  "provider_entries",
  "provider_obligations",
  "publication_obligations",
  "preparations",
  "duties",
  "births",
  "steps",
  "manifests",
]
function contents(db: Database) {
  const { sql } = db
  const plain = (_: string, value: unknown) => (typeof value === "bigint" ? Number(value) : value)
  return Effect.map(sql.batch(tables.map((table) => sql`SELECT * FROM ${db.table(table)}`)), (results) =>
    Object.fromEntries(
      tables.map((name, i) => [name, results[i]!.map((r) => JSON.stringify(r, plain)).sort()]),
    ),
  )
}

function refused(db: Database, reason: string, target = root) {
  return Effect.gen(function* () {
    const before = yield* contents(db)
    const result = yield* Effect.result(purgeEndedTree(db, target))
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "StorageError", operation: reason, phase: "BeforeCommit", ...target },
    })
    expect(yield* contents(db)).toEqual(before)
  })
}

it("erases exactly the ended tree and tolerates a corrupt cycle and a repeated request", () =>
  inStore("ended", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      yield* seed(db, 3, true)
      yield* sql.batch([
        sql`UPDATE ${db.table("heads")} SET status='interrupted' WHERE instance_id='child-1'`,
        sql`UPDATE ${db.table("heads")} SET status='error' WHERE instance_id='child-2'`,
        sql`UPDATE ${db.table("heads")} SET status='escalated' WHERE instance_id='child-nested'`,
        sql`INSERT INTO ${db.table("births")} VALUES ('Task','child-nested','Parent','root','m','key','ref',1,'{}','{}','[]',1,1)`,
        sql`INSERT INTO ${db.table("publication_obligations")} VALUES ('Other/root','foreign',${JSON.stringify({ owner: elsewhere })})`,
        sql`INSERT INTO ${db.table("provider_changes")} VALUES ('Other/root',2,'[]')`,
        // The provider or the publisher is in the tree, or neither is.
        sql`INSERT INTO ${db.table("preparations")} VALUES
          ('own','Parent/root','/','Committed',${ResourceProtocol.commit(root, 2, 0, startOf(root)).id}),
          ('received','Job/child-0','/','Committed',${ResourceProtocol.commit(elsewhere, 2, 0, startOf(elsewhere)).id}),
          ('given','Other/root','/','Committed',${ResourceProtocol.commit(leaf, 2, 0, startOf(leaf)).id}),
          ('kept','Other/root','/','Committed',${ResourceProtocol.commit(elsewhere, 2, 1, startOf(elsewhere)).id}),
          ('similar','Other/root','/','Committed',${ResourceProtocol.commit({ ...root, instanceId: "root-2" }, 2, 0, startOf(root)).id}),
          ('unknown','Other/root','/','Committed','Parent/root'),
          ('open','Other/root','/','Preparing',NULL)`,
      ])
      expect(yield* purgeEndedTree(db, root)).toEqual({
        purgedInstances: 5,
        purgedSteps: 10,
        purgedReceipts: 5,
      })
      const remaining = yield* contents(db)
      for (const table of addressed) {
        expect(remaining[table]).toHaveLength(2)
        expect(remaining[table]!.map((row) => JSON.parse(row))).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ chart_name: "Parent", instance_id: "other" }),
            expect.objectContaining({ chart_name: "Other", instance_id: "root" }),
          ]),
        )
      }
      expect(remaining.retired).toHaveLength(5)
      expect(remaining.steps).toHaveLength(4)
      expect(remaining.births).toHaveLength(0)
      // Other machines still need the description of their chart.
      expect(remaining.manifests).toHaveLength(1)
      expect(remaining.provider_changes).toHaveLength(3)
      expect(remaining.publication_obligations).toHaveLength(1)
      expect(remaining.preparations!.map((row) => JSON.parse(row).run_id)).toEqual([
        "kept",
        "open",
        "similar",
        "unknown",
      ])
      expect(yield* purgeEndedTree(db, root)).toEqual(zero)
      expect(yield* contents(db)).toEqual(remaining)
    }),
  ))

it("refuses child requests and leaves a queued birth intact even when the root is missing", () =>
  inStore("roots", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      yield* seed(db)
      yield* refused(db, "PurgeRequiresRootInstance", leaf)
      yield* sql`DELETE FROM ${db.table("heads")} WHERE instance_id='child-0'`
      yield* refused(db, "TreeInstanceNotEnded")
      yield* sql`DELETE FROM ${db.table("heads")} WHERE chart_name='Parent' AND instance_id='root'`
      const before = yield* contents(db)
      expect(yield* purgeEndedTree(db, root)).toEqual(zero)
      expect(yield* contents(db)).toEqual(before)
    }),
  ))

it("refuses incidents, resolution, parked status, running and unborn members independently", () =>
  inStore("status", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      const heads = db.table("heads")
      yield* seed(db, 1, true)
      yield* sql`UPDATE ${heads} SET incident_id='incident' WHERE instance_id='child-nested'`
      yield* refused(db, "TreeInstanceParked")
      yield* sql`UPDATE ${heads} SET incident_id=NULL,resolving='"active"' WHERE instance_id='child-nested'`
      yield* refused(db, "TreeInstanceParked")
      yield* sql`UPDATE ${heads} SET resolving=NULL,status='parked' WHERE instance_id='child-nested'`
      yield* refused(db, "TreeInstanceParked")
      yield* sql`UPDATE ${heads} SET status='running' WHERE instance_id='child-nested'`
      yield* refused(db, "TreeInstanceStillRunning")
      yield* sql`UPDATE ${heads} SET status='unborn' WHERE instance_id='child-nested'`
      yield* refused(db, "TreeInstanceStillRunning")
      yield* sql`UPDATE ${heads} SET status='done' WHERE instance_id='child-nested'`
      yield* refused(db, "TreeInstanceStillRunning", elsewhere)
      expect((yield* purgeEndedTree(db, root)).purgedInstances).toBe(3)
    }),
  ))

it("refuses any remaining duty regardless of its delivery status", () =>
  inStore("duties", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      yield* seed(db)
      yield* sql`INSERT INTO ${db.table("duties")}
      (id,chart_name,instance_id,seq,action_index,kind,source,destination,payload_json,status)
      VALUES ('task','Job','child-0',2,0,'Release','Step','Other/root','{}','pending')`
      yield* refused(db, "TreeHasPendingDuties")
      yield* sql`UPDATE ${db.table("duties")} SET status='exhausted'`
      yield* refused(db, "TreeHasPendingDuties")
      yield* sql`DELETE FROM ${db.table("duties")}`
      expect((yield* purgeEndedTree(db, root)).purgedInstances).toBe(2)
    }),
  ))

it("refuses an open publication obligation before deleting any tree row", () =>
  inStore("publication", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      yield* seed(db)
      yield* sql`INSERT INTO ${db.table("publication_obligations")} VALUES ('Job/child-0','open','{}')`
      const before = yield* contents(db)
      const result = yield* Effect.result(purgeEndedTree(db, root))
      expect(result, "purge must refuse an open publication obligation").toMatchObject({
        _tag: "Failure",
        failure: { _tag: "StorageError", operation: "OpenPublicationObligation", ...root },
      })
      expect(yield* contents(db)).toEqual(before)
    }),
  ))

it("protects a consumer on another provider by its real settlement, Activity and payload identities", () =>
  inStore("consumer", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      const publications = db.table("publication_obligations")
      // PostgreSQL refuses to read a field of JSON that has the escape of a NUL or of half an emoji.
      const text = "a\0b\ud83d"
      yield* seed(db)
      const commit = ResourceProtocol.commit(leaf, 2, 0)
      yield* sql`INSERT INTO ${publications} VALUES ('Other/root',${commit.id},'{}')`
      yield* refused(db, "OpenPublicationObligation")
      const ref = Delivery.ref(leaf.chartName, leaf.instanceId, "Mount", undefined, 1, 1, 0)
      yield* sql`UPDATE ${publications} SET obligation_id='external',
      payload_json=${JSON.stringify({ kind: "Settlement", operation: { owner: ref } })}`
      yield* refused(db, "OpenPublicationObligation")
      yield* sql`UPDATE ${publications} SET payload_json=${JSON.stringify({ confirmation: { header: { packet: { ref } } } })}`
      yield* refused(db, "OpenPublicationObligation")
      yield* sql`UPDATE ${publications} SET payload_json=${JSON.stringify({ consumer: root })}`
      yield* refused(db, "OpenPublicationObligation")
      yield* sql`UPDATE ${publications} SET payload_json=${JSON.stringify({ owner: leaf, key: text })}`
      yield* refused(db, "OpenPublicationObligation")
      yield* sql`UPDATE ${publications} SET payload_json=${JSON.stringify({ owner: elsewhere, key: { ...leaf, text } })}`
      expect((yield* purgeEndedTree(db, root)).purgedInstances).toBe(2)
    }),
  ))

it("refuses outstanding provider duties, staged material and grant entries", () =>
  inStore("resources", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      yield* seed(db)
      yield* sql`INSERT INTO ${db.table("provider_obligations")} VALUES ('Job/child-0','release','Release','{}',NULL)`
      yield* refused(db, "OpenProviderObligation")
      yield* sql`DELETE FROM ${db.table("provider_obligations")}`
      yield* sql`INSERT INTO ${db.table("preparations")} VALUES ('run','Parent/root','/','Preparing',NULL)`
      yield* refused(db, "OpenResourcePreparation")
      yield* sql`UPDATE ${db.table("preparations")} SET disposition='Abandoning',obligation_id='held'`
      yield* refused(db, "OpenResourcePreparation")
      // The publisher is parked with the confirmation. Its migration reads both.
      yield* sql`UPDATE ${db.table("preparations")} SET disposition='Committed'`
      yield* sql`INSERT INTO ${db.table("duties")}
        (id,chart_name,instance_id,seq,action_index,kind,source,destination,payload_json,status)
        VALUES ('held','Other','root',2,0,'Publish','Held','Parent/root','{}','held')`
      yield* refused(db, "OpenResourcePreparation")
      yield* sql`DELETE FROM ${db.table("duties")}`
      yield* sql`INSERT INTO ${db.table("provider_entries")} VALUES ('Job/child-0','grant','{}')`
      yield* refused(db, "OpenResourceGrant")
      yield* sql`DELETE FROM ${db.table("provider_entries")}`
      yield* sql`INSERT INTO ${db.table("migration_fences")}
        VALUES ('Parent','root','epoch-1','Parent','root','mig-1','open',10,10),
               ('Other','root','epoch-2','Other','root','mig-2','open',10,10)`
      yield* sql`INSERT INTO ${db.table("migration_receipts")}
        VALUES ('Parent','root','mig-1',1,2,'epoch-1',10),
               ('Other','root','mig-2',1,2,'epoch-2',10)`
      yield* refused(db, "OpenMigrationFence")
      yield* sql`UPDATE ${db.table("migration_fences")} SET status='closed' WHERE chart_name='Parent'`
      expect((yield* purgeEndedTree(db, root)).purgedInstances).toBe(2)
      expect(yield* sql`SELECT chart_name FROM ${db.table("migration_fences")}`).toEqual([
        { chart_name: "Other" },
      ])
      expect(yield* sql`SELECT chart_name FROM ${db.table("migration_receipts")}`).toEqual([
        { chart_name: "Other" },
      ])
    }),
  ))
it("rolls back every deletion if the final statement fails", () =>
  inStore("rollback", (db) =>
    Effect.gen(function* () {
      yield* seed(db)
      const before = yield* contents(db)
      let injected = false
      const breakHeadDelete: Statement.Transformer = (statement, sql) =>
        Effect.sync(() => {
          const text = statement.compile()[0]
          if (!text.startsWith("DELETE FROM") || !text.includes(db.prefix + "_heads")) return statement
          injected = true
          return sql`DELETE FROM ${db.table("missing_table")}`
        })
      const result = yield* purgeEndedTree(db, root).pipe(
        Effect.provideService(Statement.CurrentTransformer, breakHeadDelete),
        Effect.exit,
      )
      expect(injected).toBe(true)
      expect(Exit.isFailure(result)).toBe(true)
      expect(yield* contents(db)).toEqual(before)
    }),
  ))

function measure(count: number, statements: string[]) {
  return inStore("count_" + count, (db) =>
    Effect.gen(function* () {
      yield* seed(db, count)
      const capture: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          statements.push(statement.compile()[0])
          return statement
        })
      const result = yield* purgeEndedTree(db, root).pipe(
        Effect.provideService(Statement.CurrentTransformer, capture),
      )
      expect(result).toEqual({
        purgedInstances: count + 1,
        purgedSteps: (count + 1) * 2,
        purgedReceipts: count + 1,
      })
      expect(statements.filter((query) => query.includes("WITH RECURSIVE tree"))).toHaveLength(1)
      expect(statements.filter((query) => query.startsWith("DELETE FROM"))).toHaveLength(19)
      expect(statements.join(" ")).not.toMatch(/\bOFFSET\b/i)
      expect(
        statements.some((query) => /ORDER BY h.chart_name, h.instance_id FOR UPDATE/i.test(query)),
      ).toBe(postgres)
    }),
  )
}

it("performs the same fixed set of SQL statements for one child and ten children", async () => {
  const small: string[] = []
  const wide: string[] = []
  await measure(1, small)
  await measure(10, wide)
  expect(wide.map((query) => query.replaceAll("purge_count_10", "purge_count_1"))).toEqual(small)
})

it("finds what a tree published without reading the publications of other machines", () =>
  inStore("plan", (db) =>
    Effect.gen(function* () {
      yield* seed(db, 3)
      yield* db.sql`INSERT INTO ${db.table("preparations")} VALUES
        ('given','Other/root','/','Committed',${ResourceProtocol.commit(leaf, 2, 0, startOf(leaf)).id})`
      const { result, plans } = yield* plansAmongMany(db, purgeEndedTree(db, root))
      expect(result.purgedInstances).toBe(4)
      expect(yield* db.sql`SELECT 1 FROM ${db.table("preparations")} WHERE run_id='given'`).toEqual([])
      expect(plans).toHaveLength(3)
      for (const plan of plans) expect(plan).not.toMatch(readsAll)
    }),
  ))

it("removes only expired and old orphaned or idle tombstones, preserving permanent and live receipts", () =>
  inStore("receipts", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      const receipts = db.table("receipts")
      yield* seed(db)
      yield* sql`INSERT INTO ${receipts} VALUES
      ('Parent','root','A','expired','hash',1,9),
      ('Parent','root','A','boundary','hash',1,10),
      ('Parent','root','A','future','hash',1,11),
      ('Parent','root','A','old',NULL,NULL,NULL),
      ('Parent','other','A','fresh',NULL,NULL,NULL),
      ('Parent','absent','A','orphan',NULL,NULL,NULL),
      ('Parent','absent','A','permanent','hash',1,NULL),
      ('Other','root','A','unselected','hash',1,2)`
      const statements: string[] = []
      const capture: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          statements.push(statement.compile()[0])
          return statement
        })
      expect(
        yield* purgeExpiredReceiptTombstones(db, { chartName: "Parent", beforeMs: 10 }).pipe(
          Effect.provideService(Statement.CurrentTransformer, capture),
        ),
      ).toBe(4)
      const queries = statements.filter((q) => q.includes(db.prefix + "_receipts"))
      expect(queries).toHaveLength(1)
      expect(queries[0]).toContain("ORDER BY r.chart_name,r.instance_id,r.address,r.receipt_key LIMIT")
      expect(queries[0]).not.toMatch(/\bOFFSET\b/i)
      const survivors = yield* sql<{
        receipt_key: string
      }>`SELECT receipt_key FROM ${receipts} ORDER BY receipt_key`
      expect(survivors.map((r) => r.receipt_key)).toEqual([
        "fresh",
        "future",
        "permanent",
        "r",
        "r",
        "r",
        "r",
        "unselected",
      ])
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 10 })).toBe(1)
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 10 })).toBe(0)
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 11 })).toBe(2)
      expect(yield* sql`SELECT * FROM ${receipts}`).toHaveLength(5)
    }),
  ))

it("paginates deterministically by the complete key even at equal deadlines", () =>
  inStore("order", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      const receipts = db.table("receipts")
      yield* sql`INSERT INTO ${receipts} VALUES
      ('B','1','a','first','hash',1,0),
      ('A','2','a','first','hash',1,0),
      ('A','1','b','first','hash',1,0),
      ('A','1','a','second','hash',1,0),
      ('A','1','a','first','hash',1,0)`
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 0, limit: 1 })).toBe(1)
      expect(
        yield* sql`SELECT receipt_key FROM ${receipts} WHERE chart_name='A' AND instance_id='1' AND address='a'`,
      ).toEqual([{ receipt_key: "second" }])
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 0, limit: 2 })).toBe(2)
      expect(yield* sql`SELECT chart_name,instance_id FROM ${receipts} ORDER BY chart_name`).toEqual([
        { chart_name: "A", instance_id: "2" },
        { chart_name: "B", instance_id: "1" },
      ])
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 0, limit: 1 })).toBe(1)
      expect(yield* sql`SELECT chart_name FROM ${receipts}`).toEqual([{ chart_name: "B" }])
    }),
  ))

it("rejects invalid bounds without modifying data and clamps large batches to ten thousand", () =>
  inStore("bounds", (db) =>
    Effect.gen(function* () {
      const { sql } = db
      const keys = db.rows(
        Array.from({ length: 11001 }, (_, i) => ({ k: String(i) })),
        { k: "text" },
      )
      yield* sql`INSERT INTO ${db.table("receipts")}
      SELECT 'Parent','root','A',k,'hash',1,0 FROM (${keys}) AS inputs`
      const invalid = (request: Purge.PurgeReceiptsRequest) =>
        Effect.orDie(Effect.flip(purgeExpiredReceiptTombstones(db, request)))
      expect(yield* invalid({ beforeMs: NaN })).toMatchObject({ operation: "InvalidPurgeBeforeMs" })
      expect(yield* invalid({ beforeMs: Infinity })).toMatchObject({ operation: "InvalidPurgeBeforeMs" })
      expect(yield* invalid({ beforeMs: -Infinity })).toMatchObject({ operation: "InvalidPurgeBeforeMs" })
      expect(yield* invalid({ beforeMs: 1, limit: 0 })).toMatchObject({ operation: "InvalidPurgeLimit" })
      expect(yield* invalid({ beforeMs: 1, limit: -1 })).toMatchObject({ operation: "InvalidPurgeLimit" })
      expect(yield* invalid({ beforeMs: 1, limit: 1.5 })).toMatchObject({ operation: "InvalidPurgeLimit" })
      expect(yield* invalid({ beforeMs: 1, limit: Infinity })).toMatchObject({
        operation: "InvalidPurgeLimit",
      })
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 1 })).toBe(1000)
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 1, limit: 50000 })).toBe(10000)
      expect(yield* purgeExpiredReceiptTombstones(db, { beforeMs: 1 })).toBe(1)
    }),
  ))
