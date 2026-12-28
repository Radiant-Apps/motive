import { Clock, Effect } from "effect"
import { Incident } from "@radiantops/motive"
import { Engine, ResourceProtocol as Protocol } from "@radiantops/motive/driver"
import { admitRequest, newIncidentId } from "@radiantops/motive/internal"
import {
  Births,
  coordinateColumns,
  coordinates,
  MessageSize,
  stale,
  type Head,
  type Job,
  type Listed,
  type Target,
} from "@radiantops/motive-storage/internal"
import type { Command, Session } from "./Commit.js"
import { load } from "./Checkpoint.js"
import { afterCommit } from "./Confirm.js"
import { disposition } from "./Ops.js"
import { defined, json, nameOf, parse, whoOf } from "./Runtime.js"
import { taskOf } from "./Plan.js"

type Resolve = Extract<Command, { kind: "Resolve" }>
type Claim = Extract<Command, { kind: "Fault" }>
function conflict(env: Session, head: Head, expected: string) {
  return new Engine.ParkIncidentConflict({
    ...env.owner,
    expected,
    ...(head.incident_id && { current: head.incident_id }),
  })
}
function scope(env: Session) {
  const { db } = env.store
  const { sql } = db
  return sql`chart_name=${env.owner.chartName} AND instance_id=${env.owner.instanceId}`
}
function update(env: Session, result: Engine.Disposition) {
  const { db } = env.store
  const { sql } = db
  return sql`UPDATE ${db.table("park_dispositions")} SET disposition_json=${json(result)} WHERE ${scope(env)} AND request_id=${json(result.requestId)}`
}
function overlay(
  env: Session,
  status: string,
  incident: string | null,
  resolving: string | null,
  seq: number,
) {
  const { db } = env.store
  const { sql } = db
  return Effect.gen(function* () {
    const [row] =
      yield* sql`UPDATE ${db.table("heads")} SET status=${status},incident_id=${incident},resolving=${resolving === null ? null : json(resolving)}
      WHERE ${scope(env)} AND epoch=${env.epoch} AND seq=${seq} RETURNING seq`
    if (!row) return yield* stale(env.owner)
    yield* afterCommit(db, env.notify)
  })
}
/** The action index of a held Stop. Other held deliveries count up from here,
 * past every index that a step can use. */
const front = 1000000000
/** What an event would overtake: work in line, or a migration of the machine or
 * of one above it. Once a step has locked all of them, no migration can start
 * before it commits. */
export function ahead(env: Session, above: readonly Target[]) {
  const { db } = env.store
  const { sql } = db
  const targets = coordinates([...above, env.owner])
  // As in openFences, the count keeps PostgreSQL on the index.
  const count = db.pg ? sql` LIMIT ${targets.length}` : sql.literal("")
  return sql<{ held: string | null; fence: string | null }>`SELECT
    (SELECT id FROM ${db.table("duties")} WHERE ${scope(env)} AND source='Held' LIMIT 1) AS held,
    (SELECT migration_epoch FROM ${db.table("migration_fences")} WHERE status='open'
      AND (chart_name,instance_id) IN (${db.rows(targets, coordinateColumns)}${count}) LIMIT 1) AS fence`.pipe(
    Effect.map(([row]) => ({ queued: row!.held !== null, fence: row!.fence })),
  )
}
/** Hold a delivery in line. The result is for `journal`. */
export function defer(env: Session, row: Head, job: Job, failed: boolean) {
  const { db } = env.store
  const { sql } = db
  const { owner } = env
  return Effect.gen(function* () {
    const [last] = yield* sql<Pick<Job, "action_index">>`SELECT action_index FROM ${db.table("duties")}
      WHERE ${scope(env)} AND source='Held' ORDER BY action_index DESC LIMIT 1`
    // Restore a failed head to its own place. A new delivery cannot pass
    // either a failed predecessor or the suffix still draining behind one.
    const task = yield* taskOf(job, owner)
    // Only the owning parent can close this incarnation. Its Stop goes
    // ahead of the held suffix even when the suffix spans several steps.
    const position =
      task.kind === "Cancel"
        ? front
        : job.source === "Held"
          ? job.action_index
          : (last?.action_index ?? front) + 1
    // The provider call already succeeded. A held Publish confirmation
    // must never run that operation again under the recipient's position.
    const payload =
      task.kind === "Settlement" && task.confirmation
        ? json({ kind: "Deliver", target: owner, message: task.confirmation })
        : job.payload_json
    const origin =
      job.origin_json ??
      json({
        _tag: "CommittedIntent",
        owner: { chartName: job.chart_name, instanceId: job.instance_id },
        seq: job.seq,
        actionIndex: job.action_index,
      })
    const { id, kind, destination, attempts } = job
    const status = failed ? "failed" : row.incident_id ? "deferred" : "pending"
    yield* sql`INSERT INTO ${db.table("duties")}(id,chart_name,instance_id,seq,action_index,source,kind,destination,lane,payload_json,origin_json,status,attempts)
      VALUES(${id},${owner.chartName},${owner.instanceId},${row.seq},${position},'Held',${kind},${destination},
        ${position === front ? null : "deferred"},${payload},${origin},${status},${attempts})`
    const held: Listed = {
      id,
      kind,
      destination,
      attempts,
      status,
      seq: row.seq,
      action_index: position,
      source: "Held",
    }
    return held
  })
}

/** List these duties in the incident. */
export function journal(
  env: Session,
  incidentId: string,
  jobs: readonly Listed[],
  cause?: Engine.Evidence,
  failedId?: string,
) {
  const { store, owner } = env
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const records = jobs.map((j) => {
      const duty: Engine.Duty = {
        id: j.id,
        kind: j.kind,
        source: j.source,
        owner,
        seq: j.seq,
        actionIndex: j.action_index,
        destination: j.destination,
        state: j.status === "failed" ? "Failed" : j.status === "delivering" ? "Running" : "Deferred",
        attempts: j.attempts,
        ...(cause && j.id === failedId && { failure: cause }),
      }
      return { duty_id: j.id, seq: j.seq, action_index: j.action_index, duty_json: json(duty) }
    })
    if (records.length)
      yield* sql`INSERT INTO ${db.table("park_duties")}(chart_name,instance_id,incident_id,duty_id,seq,action_index,duty_json)
      SELECT ${owner.chartName},${owner.instanceId},${incidentId},b.* FROM (
        ${db.rows(records, { duty_id: "text", seq: "double precision", action_index: "integer", duty_json: "text" })}) AS b WHERE true
      ON CONFLICT(chart_name,instance_id,incident_id,duty_id) DO UPDATE SET duty_json=excluded.duty_json
        WHERE excluded.duty_id=${failedId ?? ""}`
  })
}

/** Concurrent failures share an incident and never overwrite a sibling's
 * evidence. A failed replay opens a fresh incident with its own CAS token. */
export function park(env: Session, row: Head, cause: Engine.Evidence, id: string) {
  const { store, owner } = env
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const incidentId = (!row.resolving && row.incident_id) || newIncidentId()
    if (row.incident_id !== incidentId) {
      const [job] = yield* sql<
        Pick<Job, "kind" | "origin_json" | "seq" | "action_index">
      >`SELECT kind,origin_json,seq,action_index FROM ${db.table("duties")} WHERE ${scope(env)} AND id=${id}`
      const provenance = job?.origin_json
        ? parse<Engine.Provenance>(job.origin_json)
        : job
          ? { _tag: "CommittedIntent" as const, owner, seq: job.seq, actionIndex: job.action_index }
          : undefined
      const context = Incident.context(owner, job?.kind ?? "Engine", id, provenance)
      yield* sql`INSERT INTO ${db.table("park_incidents")}
      (chart_name,instance_id,incident_id,seq,occurred_at,cause_json)
      VALUES(${owner.chartName},${owner.instanceId},${incidentId},${row.seq},${yield* Clock.currentTimeMillis},${json({ ...context, cause })})`
    }
    yield* store.duties.park(owner, id)
    if (row.resolving && row.incident_id) {
      // An unselected sibling's failure survives a failed selective replay.
      yield* sql`INSERT INTO ${db.table("park_duties")}(chart_name,instance_id,incident_id,duty_id,seq,action_index,duty_json)
        SELECT p.chart_name,p.instance_id,${incidentId},p.duty_id,p.seq,p.action_index,p.duty_json
        FROM ${db.table("park_duties")} AS p JOIN ${db.table("duties")} AS d ON d.id=p.duty_id
        WHERE p.chart_name=${owner.chartName} AND p.instance_id=${owner.instanceId} AND p.incident_id=${row.incident_id}
          AND d.status='failed' AND d.id<>${id}`
    }
    const jobs = yield* store.duties.parked(owner)
    yield* journal(env, incidentId, jobs, cause, id)
    if (row.resolving) {
      const prior = defined(yield* disposition(store, owner, row.resolving), "MissingDisposition")
      yield* update(env, { ...prior.value, outcome: "StillParked", pending: jobs.map((j) => j.id) })
    }
    // Steps below that are under way end first, and later ones see the incident.
    // Such a step takes a duty of this machine first, and locks this machine after
    // that. Keep that order, or the two could wait for each other.
    if (row.incident_id === null) yield* Births.lockBelow(db, owner)
    yield* overlay(env, "parked", incidentId, null, row.seq)
    // A surviving handler may wait forever. Suspend the current delivery
    // only after the duty and incident are recoverable. Scope cleanup can
    // finish outside the transaction before the new delivery starts.
    // Log first, because pausing also stops the work that reported this, and it
    // would then log the failure without its incident. Pause in any case.
    yield* afterCommit(db, Effect.ensuring(env.parked(incidentId), env.pauseActivities))
    return incidentId
  })
}
export function active(env: Session, claim: Pick<Claim, "id" | "epoch" | "attempt">) {
  const { db } = env.store
  const { sql } = db
  return sql`SELECT id FROM ${db.table("duties")} WHERE ${scope(env)} AND id=${claim.id}
    AND claim_epoch=${claim.epoch} AND attempts=${claim.attempt} AND status='delivering' AND kind='Activity'`.pipe(
    Effect.map((rows) => claim.epoch === env.epoch && !!rows.length),
  )
}
export function workerFailed(env: Session, row: Head, cmd: Claim) {
  const { store, registry, act, owner } = env
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const [job] = yield* sql`SELECT id FROM ${db.table("duties")} WHERE ${scope(env)} AND id=${cmd.id}
      AND attempts=${cmd.attempt} AND claim_epoch=${cmd.epoch} AND status IN ('delivering','deferred')`
    if (!job || cmd.epoch !== env.epoch) return
    // Refuse to park a machine this release cannot open. The incident would
    // outlive a rollback and silence its timers. An existing one still records
    // every failure.
    if (!row.incident_id) yield* load(store, registry, act.reg, owner, row, false, {}, env.resident)
    yield* park(env, row, cmd.cause, cmd.id)
  })
}
/** Answer a redrive that selects work this release cannot run. Leaving it
 * queued would refuse every later request for the incident. All of the selected
 * work stays failed, so the operator can select it again. */
export function refuse(env: Session, row: Head, cause: Engine.Evidence, held: readonly Pick<Job, "id">[]) {
  const { store, owner } = env
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    if (!row.resolving) return false
    const { value } = defined(yield* disposition(store, owner, row.resolving), "MissingDisposition")
    const stuck = held.find((job) => value.pending.includes(job.id))
    if (!stuck) return false
    yield* sql`UPDATE ${db.table("duties")} SET status='failed' WHERE ${scope(env)}
      AND id IN (${db.rows(
        value.pending.map((id) => ({ id })),
        { id: "text" },
      )})`
    yield* park(env, row, cause, stuck.id)
    return true
  })
}
/** An interrupt drops the accepted events in line. Their senders have been told
 * that they are saved, so name the first ones, without their data. */
export function dropping(env: Session) {
  const { db } = env.store
  const { sql } = db
  return Effect.gen(function* () {
    // Another server can have saved an event that is too large to read here. The JSON
    // functions of PostgreSQL would refuse text that Motive saves, such as half an emoji.
    const max = MessageSize.room(db)
    const saved =
      max === undefined
        ? sql.literal("payload_json AS text,NULL AS start")
        : sql`CASE WHEN octet_length(payload_json)<=${max} THEN payload_json END AS text,
            CASE WHEN octet_length(payload_json)>${max} THEN substr(payload_json,1,4000) END AS start`
    const rows = yield* sql<{ text: string; start: string | null; total: number }>`SELECT ${saved},
      CAST(COUNT(*) OVER () AS INTEGER) AS total FROM ${db.table("duties")}
      WHERE ${scope(env)} AND source='Held' AND kind='Send' AND payload_json LIKE '{"kind":"Discard",%'
      ORDER BY action_index LIMIT 20`
    const [first] = rows
    if (!first) return
    // The recovery scan can be in a long pause, if it could not read the first.
    yield* env.enqueue(env.owner)
    const events = rows.map(({ text, start }) =>
      start === null
        ? nameOf(parse<{ raw: unknown }>(text).raw)
        : /^\{"kind":"Discard","raw":\{"_tag":"([^"\\]+)"/.exec(start)?.[1],
    )
    yield* afterCommit(
      db,
      Effect.ignoreCause(
        Effect.annotateLogs(Effect.logWarning("Dropped accepted events with their interrupted machine"), {
          ...whoOf(env.owner),
          count: first.total,
          events,
        }),
      ),
    )
  })
}
export function resolve(
  env: Session,
  row: Head,
  cmd: Resolve,
  interrupt: () => Effect.Effect<number, Engine.Fault>,
) {
  const { store, owner } = env
  const { db } = store
  const { sql } = db
  const { expectedIncidentId: incidentId, dutyId } = cmd.request
  const requestId = defined(cmd.request.requestId, "RequestIdRequired")
  return Effect.gen(function* () {
    // A request can come from the Mailbox too, which has not checked it.
    yield* admitRequest(owner, requestId)
    const command = Protocol.canonical(cmd)
    const prior = yield* disposition(store, owner, requestId)
    if (prior) {
      if (prior.command !== command) return yield* conflict(env, row, incidentId)
      return prior.value
    }
    if (incidentId !== row.incident_id || (row.resolving && !cmd.interrupt))
      return yield* conflict(env, row, incidentId)
    const jobs = yield* store.duties.listed(owner)
    const pending = jobs
      .filter((j) => j.status === "failed" && (!dutyId || j.id === dutyId))
      .map((j) => j.id)
    if (cmd.interrupt ? dutyId !== undefined : !pending.length) return yield* conflict(env, row, incidentId)
    let seq = row.seq
    if (cmd.interrupt) {
      if (row.resolving) {
        const { value } = defined(yield* disposition(store, owner, row.resolving), "MissingDisposition")
        yield* update(env, { ...value, outcome: "Superseded", pending: [] })
      }
      yield* dropping(env)
      // Name what an interrupt retires. A duty of an unknown kind stays stored,
      // unless a state that the interrupt stops started it. Wakes and messages
      // to a parent are already promised to other machines. Only the ones held
      // for this machine end with it.
      yield* sql`DELETE FROM ${db.table("duties")} WHERE ${scope(env)} AND (kind IN ('Activity','Timer','Retry','Birth','Send')
        OR (source='Held' AND kind IN ('ChildEmit','ChildOutcome','Wake')))`
      // A worker may be delivering one of these for a queued redrive.
      yield* sql`UPDATE ${db.table("duties")} SET status='pending',claim_epoch=NULL WHERE ${scope(env)} AND status IN ('deferred','failed')`
      // A committed notification can fail after termination. Removing Park
      // must preserve that terminal result and leave external duties payable.
      yield* overlay(env, parseStatus(row.head_json), null, null, row.seq)
      // A Stop already held for this child owns termination. Its parent
      // closed the edge, so an ordinary Interrupt can no longer be admitted.
      if (!jobs.some((j) => j.source === "Held" && j.kind === "Stop")) seq = yield* interrupt()
    } else {
      yield* sql`UPDATE ${db.table("duties")} SET status='pending',claim_epoch=NULL WHERE ${scope(env)}
        AND id IN (${db.rows(
          pending.map((id) => ({ id })),
          { id: "text" },
        )})`
      yield* overlay(env, "parked", incidentId, requestId, row.seq)
    }
    const result: Engine.Disposition = {
      target: owner,
      requestId,
      incidentId,
      seq,
      outcome: cmd.interrupt ? "Interrupted" : "Queued",
      pending: cmd.interrupt ? [] : pending,
    }
    yield* sql`INSERT INTO ${db.table("park_dispositions")}(chart_name,instance_id,request_id,incident_id,command_json,disposition_json)
      VALUES(${owner.chartName},${owner.instanceId},${json(requestId)},${incidentId},${command},${json(result)})`
    // Whatever fails now is new to the operator, and its pauses start again.
    yield* afterCommit(db, env.resetFailures)
    yield* env.enqueue(owner)
    return result
  })
}
/** End a redrive once none of the work it selected remains. */
export function completed(env: Session, request: string) {
  const { store, owner } = env
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    // An acknowledgement from another machine must lock the source and
    // recheck its grant. The status needed by resume is always inline.
    const [row] = yield* sql<
      Pick<Head, "seq" | "resolving" | "incident_id" | "head_json">
    >`SELECT seq,resolving,incident_id,head_json FROM ${db.table("heads")}
        WHERE ${scope(env)} AND epoch=${env.epoch}${db.lock}`
    if (!row) return yield* stale(owner)
    if (row.resolving !== json(request)) return
    const { value } = defined(yield* disposition(store, owner, request), "MissingDisposition")
    // Every event of a running redrive comes here. Read no payloads.
    const jobs = yield* sql<Pick<Job, "id">>`SELECT id FROM ${db.table("duties")} WHERE ${scope(env)}
      AND id IN (${db.rows(
        value.pending.map((id) => ({ id })),
        { id: "text" },
      )})`
    const remaining = new Set(jobs.map((job) => job.id))
    const pending = value.pending.filter((id) => remaining.has(id))
    if (pending.length) {
      if (pending.length < value.pending.length) yield* update(env, { ...value, pending })
      return
    }
    const failed = yield* sql<Pick<Job, "id">>`SELECT id FROM ${db.table("duties")} WHERE ${scope(env)}
      AND status='failed' ORDER BY seq,action_index`
    if (failed.length) {
      yield* overlay(env, "parked", row.incident_id, null, row.seq)
      yield* update(env, {
        ...value,
        outcome: "StillParked",
        seq: row.seq,
        pending: failed.map((j) => j.id),
      })
      return
    }
    yield* resume(env, row)
    yield* update(env, { ...value, outcome: "ReplayCommitted", seq: row.seq, pending: [] })
  })
}
/** A foreign acknowledgement can retire the last failed expiry, even
 * during its redrive. Serialize this exceptional case on the source head.
 * Ordinary acknowledgements never take another chart's writer lock. */
export function retired(env: Session, rows: readonly import("./Book.js").Retired[]) {
  const { store } = env
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const owners = rows.map(({ chart_name, instance_id }) => ({ chart_name, instance_id }))
    const parked = yield* sql<
      Pick<Head, "chart_name" | "instance_id" | "seq" | "epoch" | "resolving" | "head_json">
    >`SELECT chart_name,instance_id,seq,epoch,resolving,head_json FROM ${db.table("heads")} WHERE incident_id IS NOT NULL AND
      (chart_name,instance_id) IN (${db.rows(owners, { chart_name: "text", instance_id: "text" })})
      ORDER BY chart_name,instance_id${db.lock}`
    for (const head of parked) {
      const owner = { chartName: head.chart_name, instanceId: head.instance_id }
      const source = { ...env, owner, epoch: head.epoch }
      const removed = rows.filter(
        (r) => r.chart_name === head.chart_name && r.instance_id === head.instance_id,
      )
      if (head.resolving) {
        yield* completed(source, parse<string>(head.resolving))
      } else if (
        removed.some((r) => r.status === "failed") &&
        !(yield* store.duties.listed(owner)).some((d) => d.status === "failed")
      ) {
        yield* resume(source, head)
      }
    }
  })
}
function resume(env: Session, row: Pick<Head, "seq" | "head_json">) {
  const { db } = env.store
  const { sql } = db
  return Effect.gen(function* () {
    yield* sql`UPDATE ${db.table("duties")} SET status='pending',claim_epoch=NULL WHERE ${scope(env)} AND status='deferred'`
    yield* overlay(env, parseStatus(row.head_json), null, null, row.seq)
    yield* env.enqueue(env.owner)
  })
}

function parseStatus(input: string) {
  const data: { status: string } = JSON.parse(input)
  return data.status.toLowerCase()
}
