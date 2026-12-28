import { Effect, Schema } from "effect"
import { Incident } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { admitRequest } from "@radiantops/motive/internal"
import type { Failure, Storage, Target } from "@radiantops/motive-storage/internal"
import type { Command } from "./Commit.js"
import type { Result } from "./Transport.js"
import { checkAwait, json, operation, parse, protect, reject, type Call } from "./Runtime.js"

export function disposition(store: Storage, who: Target, id: string) {
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const [row] = yield* sql<{
      command_json: string
      disposition_json: string
    }>`SELECT command_json,disposition_json FROM ${db.table("park_dispositions")}
      WHERE chart_name=${who.chartName} AND instance_id=${who.instanceId} AND request_id=${json(id)}`
    if (!row) return
    return {
      command: row.command_json,
      value: yield* Schema.decodeUnknownEffect(Engine.Disposition)(parse<unknown>(row.disposition_json)),
    }
  })
}
function incidents(store: Storage, name: string, lookup?: { who: Target; id: string }) {
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const join = lookup
      ? sql.literal("")
      : sql`JOIN ${db.table("heads")} AS h ON h.chart_name=i.chart_name AND h.instance_id=i.instance_id AND h.incident_id=i.incident_id`
    const filter = lookup
      ? sql` AND i.instance_id=${lookup.who.instanceId} AND i.incident_id=${lookup.id}`
      : sql` AND NOT EXISTS(SELECT 1 FROM ${db.table("births")} b
        WHERE b.child_chart=i.chart_name AND b.child_instance=i.instance_id)`
    const unresolved = lookup
      ? sql.literal("")
      : sql` AND EXISTS(SELECT 1 FROM ${db.table("duties")} AS current_duty
      WHERE current_duty.id=d.duty_id AND current_duty.chart_name=d.chart_name AND current_duty.instance_id=d.instance_id)`
    const rows = yield* sql<{
      instance_id: string
      incident_id: string
      seq: number
      occurred_at: number
      cause_json: string
      duty_json: string | null
    }>`
      SELECT i.instance_id,i.incident_id,i.seq,i.occurred_at,i.cause_json,d.duty_json FROM ${db.table("park_incidents")} AS i ${join}
      LEFT JOIN ${db.table("park_duties")} AS d ON d.chart_name=i.chart_name AND d.instance_id=i.instance_id AND d.incident_id=i.incident_id${unresolved}
      WHERE i.chart_name=${name}${filter} ORDER BY i.occurred_at,i.incident_id,d.seq,d.action_index`
    const records = new Map<string, Engine.Incident & { duties: Engine.Duty[] }>()
    for (const r of rows) {
      let incident = records.get(r.incident_id)
      if (!incident) {
        const target = { chartName: name, instanceId: r.instance_id }
        const saved = parse<unknown>(r.cause_json)
        const detail = yield* Schema.decodeUnknownEffect(
          Schema.Struct({ ...Incident.Context.fields, cause: Engine.Incident.fields.cause }),
        )(
          Array.isArray(saved)
            ? { ...Incident.context(target, "Engine", r.incident_id), cause: saved }
            : saved,
        )
        incident = {
          ...detail,
          target,
          incidentId: r.incident_id,
          seq: r.seq,
          occurredAt: r.occurred_at,
          duties: [],
        }
        records.set(r.incident_id, incident)
      }
      if (r.duty_json)
        incident.duties.push(yield* Schema.decodeUnknownEffect(Engine.Duty)(parse<unknown>(r.duty_json)))
    }
    return Array.from(records.values())
  })
}
export function makeOps(
  store: Storage,
  request: (who: Target, command: Command) => Call<Result>,
  wake: (
    target: Target,
    deliver: Effect.Effect<boolean, Failure>,
  ) => Effect.Effect<void, Engine.ResolveError>,
): Engine.Ops {
  const inspect = operation(Engine.InspectError)
  const resolve = (input: Engine.ParkRequest, interrupt: boolean) =>
    operation(Engine.ResolveError)(
      Effect.gen(function* () {
        // Check it here too, because the request to the runner saves it.
        yield* admitRequest(input.target, input.requestId)
        const { answer } = yield* request(input.target, {
          kind: "Resolve",
          request: { ...input, requestId: input.requestId ?? crypto.randomUUID() },
          interrupt,
        })
        return answer.type === "Disposition" ? answer.disposition : reject("MissingDisposition")
      }),
    )
  function read<A, E>(who: Target, name: string, body: Effect.Effect<A, E>) {
    return inspect(protect(who, Effect.andThen(checkAwait(store.db, who, name), body), "Read"))
  }
  return {
    redriveOutbox: (chartName, instanceId, ids) => {
      const target = { chartName, instanceId }
      return operation(Engine.ResolveError)(
        protect(
          target,
          Effect.gen(function* () {
            yield* checkAwait(store.db, target, "RedriveOutbox")
            yield* wake(target, store.duties.redrive(target, ids))
          }),
        ),
      )
    },
    listParked: (name) => read({ chartName: name, instanceId: "" }, "ListParked", incidents(store, name)),
    disposition: (who, id) =>
      read(
        who,
        "Disposition",
        Effect.map(disposition(store, who, id), (d) => d?.value),
      ),
    incident: (who, id) =>
      read(
        who,
        "Incident",
        Effect.map(incidents(store, who.chartName, { who, id }), (all) => all[0]),
      ),
    redriveParked: (input) => resolve(input, false),
    interruptParked: (input) => resolve(input, true),
  }
}
