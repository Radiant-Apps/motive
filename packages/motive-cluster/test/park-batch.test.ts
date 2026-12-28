import { Effect } from "effect"
import { Statement } from "effect/sql"
import { expect, it } from "vitest"
import { driverStorage, type Target } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import type { Retired } from "../src/Book.js"
import { retired } from "../src/Park.js"
import { disposition } from "../src/Ops.js"

it("recovers parked owners in one batch including selective redrives and duplicate retirements", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* driverStorage
      const { sql } = store.db
      const requestId = 'again\u0000"'
      const removed: Retired[] = []
      // The same instance and request IDs occur under several chart names.
      const owners = ["A", "B", "C", "D", "E", "F"].map((chartName) => ({ chartName, instanceId: "one" }))
      for (const target of owners) {
        const { chartName: name, instanceId } = target
        const resolving = ["C", "D", "E"].includes(name) ? JSON.stringify(requestId) : null
        const snapshot = JSON.stringify({ status: name === "C" ? "Done" : "Running" })
        yield* sql`INSERT INTO ${store.db.table("heads")}(chart_name,instance_id,seq,epoch,start_id,status,head_json,updated_at,incident_id,resolving)
          VALUES(${name},${instanceId},5,1,'start','parked',${snapshot},0,'incident',${resolving})`
        const row: Retired = {
          chart_name: name,
          instance_id: instanceId,
          id: name + "expired",
          status: name === "F" ? "pending" : "failed",
        }
        removed.push(row, { ...row, id: name + "expired2" })
        if (resolving) {
          const saved = JSON.stringify({
            requestId,
            incidentId: "incident",
            target,
            outcome: "Queued",
            pending: name === "E" ? [row.id, "Eselected"] : [row.id],
            seq: 4,
          })
          yield* sql`INSERT INTO ${store.db.table("park_dispositions")} VALUES(${name},${instanceId},${resolving},'incident','{}',${saved})`
        }
        const duty = (index: number, id: string, status: string) =>
          sql`INSERT INTO ${store.db.table("duties")}(id,chart_name,instance_id,seq,action_index,kind,source,destination,payload_json,status)
            VALUES(${id},${name},${instanceId},5,${index},'Send','Held','target','{}',${status})`
        yield* duty(1, name + "held", "deferred")
        if (name === "B" || name === "D") {
          yield* duty(3, name + "second", "failed")
          yield* duty(2, name + "first", "failed")
        }
        if (name === "E") yield* duty(2, "Eselected", "pending")
      }
      const statements: string[] = []
      const capture: Statement.Transformer = (statement) =>
        Effect.sync(() => {
          statements.push(statement.compile()[0])
          return statement
        })
      const wakes: Target[] = []
      let notifications = 0
      const retire = retired(
        {
          store,
          notify: Effect.sync(() => {
            notifications++
          }),
          enqueue: (target) =>
            Effect.sync(() => {
              wakes.push(target)
            }),
        },
        removed,
      )
      const saved = Effect.gen(function* () {
        const heads =
          yield* sql`SELECT status,incident_id,resolving FROM ${store.db.table("heads")} ORDER BY chart_name`
        const duties = yield* sql`SELECT id,status FROM ${store.db.table("duties")} ORDER BY id`
        const records =
          yield* sql`SELECT disposition_json FROM ${store.db.table("park_dispositions")} ORDER BY chart_name`
        return { heads, duties, records }
      })
      const initial = yield* saved
      const injected = new Error("failed after updating heads")
      const failAfterHeads = Effect.gen(function* () {
        const partial = yield* saved
        expect(partial.heads[0]).toMatchObject({ status: "running", incident_id: null })
        expect(partial.records).toEqual(initial.records)
        return yield* Effect.die(injected)
      }).pipe(Effect.orDie)
      const failDisposition: Statement.Transformer = (statement) =>
        statement.compile()[0].includes('UPDATE "retiredowners_park_dispositions"')
          ? failAfterHeads
          : Effect.succeed(statement)
      const failed = yield* Effect.exit(
        store.db.transaction(
          retire.pipe(Effect.provideService(Statement.CurrentTransformer, failDisposition)),
        ),
      )
      expect(failed).toMatchObject({ _tag: "Failure", cause: { reasons: [{ defect: injected }] } })
      expect(yield* saved).toEqual(initial)
      expect(wakes).toEqual([])
      expect(notifications).toBe(0)
      yield* store.db.transaction(retire.pipe(Effect.provideService(Statement.CurrentTransformer, capture)))
      expect(statements).toHaveLength(7)
      expect(wakes).toEqual([owners[0], owners[2]])
      const heads = yield* sql<{
        status: string
      }>`SELECT status FROM ${store.db.table("heads")} ORDER BY chart_name`
      expect(heads.map((r) => r.status)).toEqual([
        "running",
        "parked",
        "done",
        "parked",
        "parked",
        "parked",
      ])
      const pending =
        yield* sql`SELECT id FROM ${store.db.table("duties")} WHERE status='pending' ORDER BY id`
      expect(pending).toEqual([{ id: "Aheld" }, { id: "Cheld" }, { id: "Eselected" }])
      for (const [index, outcome, ids, seq] of [
        [2, "ReplayCommitted", [], 5],
        [3, "StillParked", ["Dfirst", "Dsecond"], 5],
        [4, "Queued", ["Eselected"], 4],
      ] as const) {
        const target = owners[index]!
        expect((yield* disposition(store, target, requestId))?.value).toMatchObject({
          target,
          outcome,
          pending: ids,
          seq,
        })
      }
      const committed = yield* saved
      yield* store.db.transaction(retire)
      expect(yield* saved).toEqual(committed)
      expect(wakes).toEqual([owners[0], owners[2]])
      expect(notifications).toBe(1)
    }).pipe(Effect.provide(database({ prefix: "retiredowners" }))),
  )
})
