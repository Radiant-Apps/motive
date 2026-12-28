import { Effect } from "effect"
import { type Target } from "../src/index.js"
import { IndexedDbStorageService } from "../src/internal.js"

/** An earlier worker could leave an incident at any depth. Use the stored
 * request to exercise recovery without asking the engine to park a child. */
export const legacyIncident = (target: Target, kind?: string) =>
  Effect.gen(function* () {
    const store = yield* IndexedDbStorageService
    const { epoch, seq } = (yield* store.head(target))!
    const job = kind
      ? (yield* store.listDuties(target)).find((j) => j.kind === kind && j.status === "delivering")
      : undefined
    if (kind && !job) return yield* Effect.die(new Error("Missing claimed " + kind))
    const incidentId = "legacy-incident"
    yield* store.commitPark({
      target,
      epoch,
      incident: { ...target, seq, incidentId, occurredAt: 0, causeJson: "[]" },
      ...(job && { failedDuty: job }),
      duties: job
        ? [
            {
              ...target,
              incidentId,
              dutyId: job.id,
              seq: job.seq,
              actionIndex: job.actionIndex,
              dutyJson: JSON.stringify({ ...job, owner: target, state: "Failed", delivery: job }),
            },
          ]
        : [],
    })
    return { target, expectedIncidentId: incidentId, requestId: "resolve" }
  })
