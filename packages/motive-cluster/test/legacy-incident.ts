import { Effect } from "effect"
import { type Target, driverStorage } from "@radiantops/motive-storage/internal"

/** An older release could leave a child parked. Keep the upgrade and migration
 * guards testable without making a new worker create this state. */
export const legacyIncident = (target: Target) =>
  Effect.gen(function* () {
    const { db, duties } = yield* driverStorage
    const { sql } = db
    const { chartName, instanceId } = target
    const incidentId = "legacy-incident"
    yield* db.transaction(
      Effect.gen(function* () {
        yield* sql`UPDATE ${db.table("heads")} SET status='parked',incident_id=${incidentId}
        WHERE chart_name=${chartName} AND instance_id=${instanceId}`
        yield* sql`INSERT INTO ${db.table("park_incidents")}
        (chart_name,instance_id,incident_id,seq,occurred_at,cause_json)
        SELECT chart_name,instance_id,incident_id,seq,0,'[]' FROM ${db.table("heads")}
        WHERE chart_name=${chartName} AND instance_id=${instanceId}`
        yield* duties.park(target, "legacy")
      }),
    )
  })
