import * as Reply from "./Reply.js"
import * as Park from "./Park.js"
import * as Book from "./Book.js"
import * as Expiry from "./Expiry.js"
import * as Staging from "./Staging.js"
import { Cause, Clock, Effect, Exit, Option, Schema } from "effect"
import { Migration } from "@radiantops/motive"
import {
  ActivityHost,
  Delivery,
  Engine,
  evidence,
  Identity,
  readMessage,
  ResourceProtocol as Protocol,
  Snapshot,
  type Decision,
  type Registration,
  type Stimulus,
  type StepMeta,
} from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import {
  ancestry,
  Births,
  failure,
  openFences,
  stale,
  type Head,
  type Job,
  type Storage,
  type Target,
} from "@radiantops/motive-storage/internal"
import { aliasesOf, bindings, convert, type WireFrame } from "./Codec.js"
import { afterCommit, alone } from "./Confirm.js"
import * as Checkpoint from "./Checkpoint.js"
import { fold, routes, type Domain } from "./Fold.js"
import {
  changedKey,
  checkKey,
  previous,
  read,
  readable,
  unpack as decodePacket,
  type Message,
} from "./Packets.js"
import { plan, taskOf, type StoredTask, type Task } from "./Plan.js"
import {
  defined,
  incidentEvidence,
  keyOf,
  nameOf,
  parse,
  position,
  protect,
  reject,
  tooLarge,
  whoOf,
} from "./Runtime.js"
import type { Failure } from "./Transport.js"
import { AlreadyEnded, held, replaced } from "./Retry.js"
import { isFinished, type Pulse } from "./TimelySqlMessageStorage.js"

export const isTerminal = Schema.is(Engine.InstanceEnded.fields.status)
const terminalStatus = Schema.decodeUnknownSync(Engine.InstanceEnded.fields.status)
type Birth = Births.Origin
export type Command =
  | Expiry.Repair
  | { readonly kind: "Start"; readonly input?: Engine.StartInput }
  | {
      readonly kind: "Send"
      readonly raw: unknown
      readonly key?: string
      readonly expectedKey?: string | null
      readonly discard?: true
    }
  | { readonly kind: "Interrupt" }
  | {
      readonly kind: "CancelChild"
      readonly cleanupEpoch: string
      readonly ref: string
      readonly attempt: number
    }
  | {
      readonly kind: "Packet"
      readonly message: Message
      readonly claim?: { readonly id: string; readonly epoch: number; readonly attempt: number }
    }
  | { readonly kind: "Due"; readonly id: string }
  | { readonly kind: "Work"; readonly id: string; readonly epoch: number; readonly attempt: number }
  | {
      readonly kind: "Fault"
      /** The provider published successfully, but applying its confirmation failed. */
      readonly settled?: true
      readonly id: string
      readonly attempt: number
      readonly epoch: number
      readonly cause: Engine.Evidence
    }
  | { readonly kind: "Resolve"; readonly request: Engine.ParkRequest; readonly interrupt: boolean }
/** Every kind that this release can carry out. A server of a later release may send others. */
export const commands: { readonly [K in Command["kind"]]: true } = {
  Start: true,
  Send: true,
  Interrupt: true,
  CancelChild: true,
  Packet: true,
  RepairExpiry: true,
  Due: true,
  Work: true,
  Fault: true,
  Resolve: true,
}
export type Answer =
  | { readonly type: "Started" | "AlreadyStarted" | "Interrupted"; readonly seq: number }
  | {
      readonly type:
        | "NotStarted"
        | "Refused"
        | "Stale"
        | "Expired"
        | "Conflict"
        | "Deferred"
        | "Draining"
        | "Finished"
    }
  | { readonly type: "Receipt"; readonly receipt: Engine.CommandReceipt }
  | { readonly type: "Disposition"; readonly disposition: Engine.Disposition }
  | {
      readonly type: "Step"
      readonly plan?: readonly Reply.WireIntent[]
      readonly meta: StepMeta
      readonly outcome: Decision["outcome"]
      readonly committed: boolean
      readonly family: Decision["family"]
      readonly microsteps: number
      readonly trace: NonNullable<Decision["trace"]>
    }
export interface AlarmSpec {
  readonly at: number
  readonly id?: string
  readonly batch?: number
}
/** What a runner remembers of work that has failed. */
export interface Failures {
  /** How often the database refused to save what its handler did. */
  refused: number
  /** What the log has already. */
  readonly told: Set<string>
}
export interface Session extends Domain {
  readonly cleanupEpoch?: string
  readonly resident: Checkpoint.Resident
  /** The caller of this request, if it waits on this runner. */
  readonly caller?: { decision?: Decision; readonly failure?: Failure | undefined } | undefined
  readonly sources: readonly Registration[]
  /** The Cluster request that carries this command. */
  readonly requestId?: string
  readonly store: Storage
  readonly enqueue: (target: Target, deadline?: AlarmSpec) => Effect.Effect<void>
  readonly notify: Effect.Effect<void>
  /** How often each held event has failed in a way that has a limit. */
  readonly tries: Map<string, number>
  /** By the ID of the work. The worker forgets work that has ended. */
  readonly failures: Map<string, Failures>
  /** Stored events whose step met a closed registration. The next try holds them. */
  readonly stopped: Set<string>
  /** Make the handlers of a machine beside the steps of this one. */
  readonly prepare: (who: Target) => Effect.Effect<void, import("@radiantops/motive-storage").Failure>
  readonly resetFailures: Effect.Effect<void>
  /** Wakes the starts on this runner that wait for a released grant. */
  readonly freed: Pulse
  readonly pauseActivities: Effect.Effect<void>
  /** Keep the machine in memory while it runs or has work here. */
  readonly stay: (running?: boolean) => void
  /** Take the ID again after a purge removed the machine while it was loaded.
   * There is no session while work of the old machine is still ending. */
  readonly renew: Effect.Effect<Session | undefined, import("@radiantops/motive-storage").Failure>
  readonly logParkedCauses: boolean
  readonly committed: (d: Decision, stopped: readonly Snapshot.Member[]) => Effect.Effect<void>
}
type Work = Extract<Command, { kind: "Work" }>
function replayAnswer(receipt: Engine.CommandReceipt | Engine.Conflict | Engine.ReceiptExpired) {
  if ("outcome" in receipt) return { type: "Receipt", receipt } as const
  return { type: receipt._tag === "Conflict" ? "Conflict" : "Expired" } as const
}

export function engineStep(
  env: Session,
  state: Checkpoint.State,
  birth: Birth | undefined,
  d: Decision,
  s: Stimulus | undefined,
  event: unknown,
  provenance: Engine.Provenance,
  birthDigest?: string,
) {
  const { store, registry, epoch, act, owner } = env
  return Effect.gen(function* () {
    if (!d.committed) return
    const { rows, through, stopped } = yield* plan(store, env, d, s, birth, state.row.through, provenance)
    const retired = yield* Checkpoint.write(
      store,
      registry,
      act.reg,
      state,
      epoch,
      d,
      s,
      event,
      provenance,
      through,
      birthDigest,
      env.resident,
      env.cleanupEpoch,
      owner,
    )
    if (retired.length) yield* Park.retired(env, retired)
    // At most two persisted dispatches, even for 10,000 distinct deadlines.
    // A batch advances to its next absolute instant when the first one fires.
    const scheduled = rows.filter((row) => row.next_deliver_at !== null)
    if (rows.length !== scheduled.length) yield* env.enqueue(owner)
    if (scheduled.length) {
      const first = scheduled.reduce((a, b) => (a.next_deliver_at! <= b.next_deliver_at! ? a : b))
      const direct = scheduled.length === 1 && (first.kind === "Timer" || first.kind === "Retry")
      yield* env.enqueue(owner, {
        at: first.next_deliver_at!,
        ...(direct ? { id: first.id } : { batch: d.meta.seq }),
      })
    }
    yield* afterCommit(store.db, Effect.andThen(env.committed(d, stopped), env.notify))
  })
}
function success(d: Decision): Extract<Answer, { type: "Step" }> {
  return {
    type: "Step",
    meta: d.meta,
    committed: d.committed,
    outcome: d.outcome,
    family: d.family,
    microsteps: d.microsteps,
    trace: d.trace ?? [],
  }
}
export function take(env: Session, cmd: Work) {
  const { store, owner } = env
  const { db } = store
  const { sql } = db
  return Effect.gen(function* () {
    const job = yield* store.duties.take(cmd.id, cmd.epoch, cmd.attempt)
    if (!job) return
    const task = yield* taskOf(job, owner)
    const source = { chartName: job.chart_name, instanceId: job.instance_id }
    const target = "target" in task ? task.target : source
    if (keyOf(target) !== keyOf(owner)) return reject("DutyTargetMismatch")
    if (task.kind === "Abandon") {
      yield* Staging.acknowledge(db, job, task.operation)
      yield* sql`DELETE FROM ${db.table("provider_obligations")}
        WHERE provider_id=${task.operation.provider} AND obligation_id=${job.id} AND kind='Abandon'`
    }
    if (task.kind === "Settlement") {
      const table = db.table(task.confirmation ? "publication_obligations" : "provider_obligations")
      yield* sql`DELETE FROM ${table} WHERE provider_id=${task.provider} AND obligation_id=${job.id}`
      if (job.kind === "Release") yield* afterCommit(db, env.freed.notify)
      if (job.kind === "Release" && job.lane?.startsWith("migration/")) {
        // Once every release is durable, all promoted waiters can run in
        // parallel. A slow handler must never serialize other grantees.
        const jobs = db.table("duties")
        yield* sql`UPDATE ${jobs} SET lane=NULL WHERE chart_name=${source.chartName}
          AND instance_id=${source.instanceId} AND lane=${job.lane}
          AND NOT EXISTS(SELECT 1 FROM ${jobs} WHERE chart_name=${source.chartName}
            AND instance_id=${source.instanceId} AND lane=${job.lane} AND kind='Release')`
      }
    }
    if (keyOf(source) !== keyOf(owner)) {
      // The grant is fenced by the claimed row. Do not acquire a second
      // head lock in reverse order for an ordinary acknowledgement.
      const [author] = yield* sql<{ resolving: string | null }>`SELECT resolving FROM ${db.table("heads")}
        WHERE chart_name=${source.chartName} AND instance_id=${source.instanceId} AND epoch=${cmd.epoch}`
      if (!author) return yield* stale(source)
      if (author.resolving)
        yield* Park.completed({ ...env, owner: source, epoch: cmd.epoch }, parse<string>(author.resolving))
    }
    if (job.lane !== null && job.source !== "Held") yield* env.enqueue(source)
    return { job, task }
  })
}
function unpack(
  registry: Session["registry"],
  reg: Session["act"]["reg"],
  frame: Snapshot.Frame,
  message: Message,
) {
  const aliases = aliasesOf(frame)
  if (!aliases.length) return decodePacket(registry, reg, frame, message)
  return Effect.gen(function* () {
    const header = yield* Schema.decodeEffect(Delivery.Header)(message.header)
    const current = Migration.resolve(frame, header, aliases)
    if (!current) return
    return yield* decodePacket(registry, reg, frame, {
      ...message,
      header: { ...header, mountId: reg.program.mounts[current.mount]!.id },
    })
  })
}
export function stimulus(
  env: Session,
  frame: Snapshot.Frame,
  task: Exclude<Task, { kind: "Expiry" }>,
): Effect.Effect<Stimulus | undefined, Schema.SchemaError | Engine.Fault> {
  const { registry, act } = env
  const { reg } = act
  return Effect.gen(function* () {
    switch (task.kind) {
      case "Deliver":
        return yield* unpack(registry, reg, frame, task.message)
      case "Wake":
        return Delivery.resolveWake(frame, task.target, task.refusal)
      case "Send": {
        const decode = defined(reg.decoders[task.address], "InvalidChildAddress")
        return { _tag: "Event" as const, address: task.address, event: yield* decode(task.event) }
      }
      case "Cancel":
        return { _tag: "Cancel" as const }
      case "Settlement":
        return task.confirmation ? yield* unpack(registry, reg, frame, task.confirmation) : undefined
      case "Birth":
      case "Discard":
      case "Emit":
      case "Abandon":
      case "Activity":
        return
    }
  })
}
/** Cleanup may cross a closed edge. The only admissible change is removing
 * this provider's due generation and committing its one settlement. A failed
 * check rolls back consumption, so a malformed duty cannot silently vanish. */
function expire(
  env: Session,
  row: Head,
  birth: Birth | undefined,
  task: Expiry.Repair | Extract<Task, { kind: "Expiry" }>,
  job: Job | undefined,
  now: number,
  id: string,
) {
  const { act, store, owner, registry } = env
  const { provider, generation } = task
  return Effect.gen(function* () {
    const state = yield* Checkpoint.load(store, registry, act.reg, owner, row, true, {}, env.resident)
    env = { ...env, registry: registry.providers(state.book) }
    const frame = defined(state.frame, "MissingHead")
    const p = defined(state.book[provider], "MissingExpiryProvider")
    const dutyId = Expiry.id(provider, generation)
    if (keyOf(p) !== keyOf(owner) || (job && (job.kind !== "Expiry" || job.id !== dutyId)))
      return reject("ExpiryTargetMismatch")
    const held = Object.values(p.retention).find((r) => r.generation === generation)
    if (!held) return { type: "Stale" } as const
    if (task.kind === "RepairExpiry") {
      const { db } = store
      if ((yield* db.sql`SELECT id FROM ${db.table("duties")} WHERE id=${dutyId}`).length)
        return { type: "Stale" } as const
    }
    const key =
      task.kind === "RepairExpiry"
        ? held.key
        : yield* convert(act.reg, "decode", p.resource.spec.key, task.key)
    const s: Stimulus = { _tag: "Expire", provider, generation, key }
    const provenance: Engine.Provenance = job ? origin(job) : { _tag: "ExternalAdmission", admissionId: id }
    const d = yield* fold(env, frame, s, undefined, frame.facets, state.book, now, id, provenance)
    const [settle] = d.plan
    if (
      !d.committed ||
      d.plan.length !== 1 ||
      settle?._tag !== "Settle" ||
      settle.operation._tag !== "Expire" ||
      settle.operation.keyId !== held.keyId ||
      d.book[provider]?.retention[held.keyId]
    )
      return reject("ExpiryGenerationMismatch")
    yield* engineStep(env, state, birth, d, s, { _tag: s._tag }, provenance)
    return success(d)
  })
}

/** Hold an accepted event in line until its machine can take it. */
function hold(env: Session, row: Head, cmd: Extract<Command, { kind: "Send" }>, id: string) {
  const { chartName, instanceId } = env.owner
  const payload: Task = {
    kind: "Discard",
    raw: cmd.raw,
    ...(cmd.key !== undefined && { key: cmd.key }),
  }
  const job: Job = {
    id,
    chart_name: chartName,
    instance_id: instanceId,
    source: "Step",
    action_index: 0,
    seq: row.seq,
    kind: "Send",
    destination: instanceId,
    lane: null,
    status: "pending",
    attempts: 0,
    next_deliver_at: null,
    claim_epoch: null,
    payload_json: JSON.stringify(payload),
    origin_json: JSON.stringify({ _tag: "ExternalAdmission", admissionId: id }),
  }
  return Effect.gen(function* () {
    const stored = yield* Park.defer(env, row, job, false)
    // An interrupt deletes this event, so the operator has to see it first.
    if (row.incident_id) yield* Park.journal(env, row.incident_id, [stored])
    return { type: "Deferred" } as const
  })
}

/** Say once that an event waits, with its name. Motive adds none of its data, but
 * if its schema threw, that error is the app's own and can contain some. Without
 * `found`, the registration closed during the read. */
export function unread(
  env: Pick<Session, "owner" | "registry">,
  id: string,
  raw: unknown,
  found?: Engine.CheckpointIncompatible,
) {
  return Effect.suspend(() => {
    const { unread: seen } = env.registry
    // A later registration can be open and still unable to read the same event.
    const key = (found ? "incompatible" : "closed") + id
    if (seen.has(key)) return Effect.void
    seen.add(key)
    if (seen.size > 1000) seen.delete(seen.keys().next().value!)
    const text = found
      ? "Cannot read an accepted event. It stays saved and waits for a release that can."
      : "A registration closed while reading an accepted event. It stays saved."
    const at = { ...whoOf(env.owner), event: nameOf(raw) }
    return Effect.gen(function* () {
      if (found && (yield* Original.report(found, text, at, "Warn"))) return
      yield* Effect.annotateLogs(Effect.logWarning(text), at)
    }).pipe(Effect.ignoreCause)
  })
}
/** Fails if this release cannot read the event. The server that accepted it has
 * checked its key. Do not check it again, because this release can give the event
 * another one, and then the event would wait for ever. A schema can also query the
 * database. On PostgreSQL a query that fails would spoil the whole step. If the
 * registration closes first, this says nothing about the event. */
export const reads = (env: Session, seq: number, id: string, raw: unknown) =>
  alone(
    env.store.db,
    readable(env.owner, seq, read(env.act.reg, env.owner, raw)).pipe(
      Effect.catchCauseIf(
        () => Original.isClosing(env.act.reg),
        () => Effect.andThen(unread(env, id, raw), Effect.fail(Original.stopped(env.owner))),
      ),
    ),
  )

/** Apply an event that waited in line. */
function resend(env: Session, id: string, task: Extract<Task, { kind: "Discard" }>) {
  const { owner, store } = env
  const input = {
    kind: "Send" as const,
    discard: true as const,
    raw: task.raw,
    ...(task.key !== undefined && { key: task.key }),
  }
  return held(
    owner,
    task.raw,
    id,
    env.tries,
    env.stopped,
    (log) => afterCommit(store.db, log),
    // Only the step of the event itself can count towards dropping it.
    alone(store.db, apply(env, input, id, true)),
  )
}

/** Work off the line in this turn. Turns of its own for each delivery would wait
 * behind everything that arrives, and a busy machine would never reach the end.
 *
 * - The first two at any time: a new delivery joins the line, so one would not
 *   shorten it.
 * - None after 100 ms: other machines of the tree wait for the locks of this
 *   turn, and `Database` lets PostgreSQL wait 250 ms for a lock.
 * - At most 16: each can write in two savepoints, and PostgreSQL keeps only 64
 *   of a transaction in memory.
 *
 * Returns the error if this release cannot read the first one. Then everything
 * behind it waits as well. */
function advance(session: Session) {
  const { owner, store, epoch } = session
  // What waits in line needs handlers.
  if (Original.isIdle(session.act)) return Effect.as(session.enqueue(owner), undefined)
  // One wake-up is enough for all of them.
  const env: Session = {
    ...session,
    enqueue: (target, deadline) =>
      deadline || keyOf(target) !== keyOf(owner) ? session.enqueue(target, deadline) : Effect.void,
  }
  return Effect.gen(function* () {
    const since = yield* Clock.currentTimeMillis
    const next = Effect.gen(function* () {
      const job = yield* store.duties.takeFirst(owner, since)
      // Only its own turn uses up the tries of one that keeps failing.
      if (!job || env.tries.get(job.id)) return yield* Effect.fail("Wait" as const)
      const task = yield* taskOf(job, owner)
      if (task.kind === "Discard") return yield* resend(env, job.id, task)
      const cmd = { kind: "Work" as const, id: job.id, epoch, attempt: job.attempts }
      return yield* protect(owner, apply(env, cmd, crypto.randomUUID(), true, { job, task }))
    }).pipe(
      // Work whose step interrupts itself stays in line. Keep what this turn has
      // done so far. When the runner stops the turn, this does not run.
      Effect.catchCauseIf(Cause.hasInterruptsOnly, () => Effect.fail("Wait" as const)),
    )
    for (let i = 0; i < 16; i++) {
      // Each of them is a step of its own, so a newer registration takes over.
      if (!env.registry.serves(owner, env.act)) break
      if (i > 1 && (yield* Clock.currentTimeMillis) - since > 100) break
      const ran = yield* Effect.result(alone(store.db, next))
      if (ran._tag === "Success") continue
      const error = ran.failure
      if (!i && typeof error === "object" && error._tag === "CheckpointIncompatible") return error
      break
    }
    yield* session.enqueue(owner)
  })
}

function start(
  env: Session,
  row: Head,
  birth: Birth | undefined,
  cmd: Command,
  task: StoredTask | undefined,
  provenance: Engine.Provenance,
  now: number,
  id: string,
) {
  const { owner, act, store, registry } = env
  const { reg } = act
  const schema = reg.program.chart.input
  return Effect.gen(function* () {
    const cancel = task?.kind === "Cancel" || cmd.kind === "Interrupt"
    const supplied = cmd.kind === "Start" ? cmd.input : undefined
    // `requireOpen` has locked the birth. Before that, an upgrade of the parent can
    // still save another input.
    const raw = birth ? parse(yield* Births.input(store.db, owner)) : supplied?.input
    const digest = cancel && !birth ? undefined : Identity.digest(Protocol.canonical(raw))
    if (!cancel && !birth && (!!schema !== !!supplied || (supplied && supplied._tag !== "Input")))
      return yield* new Engine.MalformedInput(owner)
    const read = Effect.suspend(() =>
      schema
        ? Schema.decodeUnknownEffect(
            Schema.make<Schema.Codec<unknown, unknown, object, object>>(schema.ast),
          )(raw).pipe(
            Effect.provideContext(reg.context),
            Effect.mapError((error) => Original.malformedInput(owner, schema, error)),
          )
        : Effect.void,
    )
    if (row.seq) {
      if (!birth && row.birth_digest !== digest) {
        // As in the client, input has to be valid before it can be other input.
        yield* read
        // An interrupt before the first start saves no digest, so there is no
        // earlier input to compare, also after a migration.
        if (row.birth_digest !== null) return yield* new Engine.InputMismatch(owner)
      }
      return { type: "AlreadyStarted", seq: row.seq } satisfies Answer
    }
    const decode = <A>(from: Birth, codec: Effect.Effect<A, Schema.SchemaError>) =>
      Effect.gen(function* () {
        const result = yield* readMessage(reg, owner, row.seq, task?.sender, codec)
        if (Exit.isSuccess(result)) return result.value
        // An upgrade of the parent encodes this again. Then it is not from the
        // release that stored the duty, but from the one that saved the parent last.
        const parent = defined(yield* store.head(Births.parent(from)), "MissingParent")
        const { lineage } = parse<Migration.Manifest>(parent.lineage_json)
        return yield* Effect.flatten(readMessage(reg, owner, row.seq, lineage ?? undefined, result))
      })
    const input = cancel
      ? undefined
      : birth
        ? yield* decode(birth, convert(reg, "decode", schema, raw))
        : yield* read
    const delegations = cancel
      ? {}
      : birth
        ? yield* decode(
            birth,
            bindings(reg, "decode", reg.program.requirements, parse(birth.delegations_json)),
          )
        : yield* Book.pin(store.db, routes(reg, owner))
    const facets = {
      ancestors: birth ? parse<Target[]>(birth.ancestors_json) : [],
      depth: birth?.depth ?? 0,
      delegations,
    }
    const state = yield* Checkpoint.load(store, registry, reg, owner, row, true, delegations)
    env = { ...env, registry: registry.providers(state.book) }
    const s: Stimulus | undefined = cancel ? { _tag: birth ? "Cancel" : "Interrupt" } : undefined
    const d = yield* fold(env, undefined, s, input, facets, state.book, now, id, provenance)
    yield* engineStep(env, state, birth, d, s, { _tag: s?._tag ?? "Start" }, provenance, digest)
    return { type: cancel ? "Interrupted" : "Started", seq: 1 } satisfies Answer
  })
}
/** Deliveries that only settle or stop work. */
const ends = new Set<Task["kind"]>(["Emit", "Abandon", "Settlement", "Cancel"])
/** What a command does while its machine has no handlers. It "Runs" if it needs
 * none, and "Waits" if it is the machine's own work. A "Call" waits until a try has
 * failed. Work that another machine "Owes" also gives up when a try takes long,
 * because each question is a stored message, and it can come back later. */
function without({ store, owner }: Session, row: Head, cmd: Command) {
  const { db } = store
  const { sql } = db
  const lives = !row.seq || row.status === "running"
  return Effect.gen(function* () {
    // Nothing that reaches an ended machine needs handlers. A parked one refuses or
    // holds what comes, except for the work that a redrive repeats.
    if (!lives && !(row.resolving && (cmd.kind === "Work" || cmd.kind === "Packet"))) return "Runs"
    if (cmd.kind === "Start" || cmd.kind === "Send") return "Call"
    if (cmd.kind === "Interrupt" || cmd.kind === "Resolve" || cmd.kind === "CancelChild") return "Runs"
    if (cmd.kind !== "Work") return "Waits"
    const [job] = yield* sql<
      Pick<Job, "id" | "chart_name" | "instance_id" | "seq" | "kind" | "payload_json">
    >`SELECT id,chart_name,instance_id,seq,kind,payload_json
      FROM ${db.table("duties")} WHERE id=${cmd.id}`
    const task = job && (yield* taskOf(job, owner))
    if (!task || (ends.has(task.kind) && !("confirmation" in task))) return "Runs"
    if (job.chart_name === owner.chartName && job.instance_id === owner.instanceId) return "Waits"
    return lives ? "Owes" : "Runs"
  })
}
/** Work that this turn has taken from the line itself. */
interface Taken {
  readonly job: Job
  readonly task: StoredTask
}
/** Run one step. If a registration that it uses closes first, a failure does not
 * count. The step is undone and stays saved. */
export function apply(session: Session, cmd: Command, id: string, draining = false, taken?: Taken) {
  const { act, owner } = session
  return Effect.suspend(() => {
    const used = new Original.Used()
    const env = { ...session, registry: session.registry.track(used).keep(owner, act) }
    return Original.whileOpen(used.closed, protect(owner, step(env, used, cmd, id, draining, taken))).pipe(
      // `whileOpen` keeps the name of a StorageError. This one does not come from the
      // database, and by its name an event would be dropped, or a child would park.
      Effect.mapError((error) =>
        tooLarge(error) && Original.isClosing(act.reg) ? Original.stopped(owner, Cause.fail(error)) : error,
      ),
      Effect.ensuring(Effect.sync(used.end)),
    )
  })
}
function step(
  session: Session,
  used: Original.Used,
  cmd: Command,
  id: string,
  draining: boolean,
  taken: Taken | undefined,
): Effect.Effect<Answer, Engine.Fault | Schema.SchemaError | import("@radiantops/motive-storage").Failure> {
  const { store, owner } = session
  return Effect.gen(function* () {
    let env = session
    if (Option.isNone(yield* Effect.serviceOption(store.db.sql.transactionService)))
      return reject("JointTransactionRequired")
    const now = yield* Clock.currentTimeMillis
    const found = yield* store.head(owner, "write")
    // Succeed here. If the first reply is still stored, saving this answer
    // conflicts with it, and Cluster tries again until it can read that reply.
    // It saves a failure only once, which could leave the caller waiting. Ask
    // before the epoch, because a purge can remove a machine whose change was saved.
    if (!draining && env.requestId !== undefined && (yield* isFinished(store.db, env.requestId)))
      return { type: "Finished" } as const
    // An alarm can be read before a purge and arrive after it. Do not reserve the
    // machine again for it.
    if (!found && cmd.kind === "Due") return { type: "Stale" } as const
    // A purge removed the machine while it was loaded. Work that is still ending
    // has the names that the new machine would use.
    if (!found) {
      const again = yield* env.renew
      if (!again) return yield* stale(owner)
      env = { ...again, registry: again.registry.track(used) }
    }
    const row = found ?? (yield* store.head(owner, "write"))
    // A new start after a purge needs fresh handlers too, even on this runner.
    if (!row || row.start_id !== env.options.startId) return yield* failure(owner, replaced, id)
    if (row.epoch !== env.epoch) return yield* stale(owner)
    env.stay(row.status === "running")
    /** Nobody waits for this event, so hold it if the machine cannot take it now. */
    const accepted = cmd.kind === "Send" && cmd.discard && !draining ? cmd : undefined
    const outdated = !draining && !env.registry.serves(owner, env.act)
    if (outdated) yield* env.prepare(owner)
    // The drain gives the machine the handlers of the newest open registration
    // once they are made.
    const made = env.registry.made(owner)
    const waits = outdated && (made || !row.seq || row.status === "running")
    const again = accepted && env.stopped.has(id)
    // Until this step is saved, nobody else sees a new machine. Its setup can end
    // before that, and could not wake it then.
    if ((outdated && (made || !found)) || again) yield* env.enqueue(owner)
    const closing = Original.isClosing(env.act.reg)
    const holds = accepted && (waits || again || closing)
    // Nobody waits for a discarded event, so it can wait for the release that saved
    // this machine. Another one can make the key of another event from it.
    const otherRelease =
      cmd.kind === "Send" && cmd.discard && row.seq && row.lineage_json !== Checkpoint.lineage(env.act.reg)
    // Check the submitted identity before waiting. A retained refusal also
    // settles the request, even if a later release would pick a free key.
    const repeated =
      cmd.kind === "Send" &&
      cmd.key !== undefined &&
      (cmd.discard || cmd.expectedKey === undefined || cmd.expectedKey === cmd.key)
        ? previous(store, owner, cmd.raw, cmd.key, now)
        : Effect.undefined
    if (holds || otherRelease || outdated) {
      const answer = yield* repeated
      // An awaited request still needs admission by the open registration
      // unless its exact bytes are already known to have passed it.
      if (answer && cmd.kind === "Send") {
        if ("outcome" in answer || cmd.discard) return replayAnswer(answer)
        const reg = outdated && env.registry.charts.open(owner.chartName)
        if (reg) {
          const decoded = yield* read(reg, owner, cmd.raw)
          if (!changedKey(cmd.key, decoded.derived, cmd.expectedKey))
            yield* checkKey(owner, decoded, cmd.key, cmd.expectedKey)
          return replayAnswer(answer)
        }
      }
    }
    if (holds) return yield* hold(env, row, accepted, id)
    if (outdated) {
      const does = made ? "Waits" : yield* without(env, row, cmd)
      if (does !== "Runs") {
        const refusal = does === "Waits" ? undefined : env.registry.refusal(owner, now, does === "Owes")
        return refusal ? yield* refusal : ({ type: "Draining" } as const)
      }
    }
    if (closing) {
      // Its handlers get nothing new, but the results of work that already runs
      // are still saved. The scan finds what is due once a registration is open.
      if (cmd.kind === "RepairExpiry" || cmd.kind === "Due") return { type: "Stale" } as const
      if (draining || Original.isIdle(env.act) || cmd.kind === "Start" || cmd.kind === "Send")
        return yield* Original.stopped(owner)
    }
    if (cmd.kind === "Resolve") {
      const disposition = yield* Park.resolve(env, row, cmd, () =>
        protect(
          owner,
          Effect.map(apply(env, { kind: "Interrupt" }, id), (answer) =>
            answer.type === "Interrupted" ? answer.seq : reject("InvalidInterruptReply"),
          ),
        ),
      )
      return { type: "Disposition", disposition } as const
    }
    const birth = yield* Births.lookup(store.db, owner)
    let publication: Taken | undefined
    if (cmd.kind === "Fault" && cmd.settled) {
      // Consume the exact claim and its publication obligation in the same
      // transaction as the child's escalation or the root's held confirmation.
      publication = yield* take(env, { ...cmd, kind: "Work" })
      if (!publication) return { type: "Stale" } as const
      const { job, task } = publication
      if (job.kind !== "Publish" || task.kind !== "Settlement" || !task.confirmation)
        return yield* failure(owner, "PublicationClaimMismatch", cmd.id)
      if (!birth) {
        yield* Park.defer(env, row, job, true)
        yield* Park.park(env, row, cmd.cause, job.id)
        return { type: "Deferred" } as const
      }
    } else if (cmd.kind === "Fault") {
      if (!birth) {
        yield* Park.workerFailed(env, row, cmd)
        return { type: "Deferred" } as const
      }
      // A child reports an unhandled Activity fault through its ordinary
      // outcome. A failed transport or cleanup still belongs to the sender.
      if (!(yield* Park.active(env, cmd))) return yield* failure(owner, "ChildDutyUnconfirmed", cmd.id)
    }
    if (cmd.kind === "CancelChild") {
      if (!birth || birth.generation !== cmd.ref || birth.attempt !== cmd.attempt)
        return yield* failure(owner, "ChildMigrationAcknowledgementMismatch", row.seq)
      const fences = yield* openFences(store.db, parse<Target[]>(birth.ancestors_json))
      if (!fences.length || fences.some((f) => f.migration_epoch !== cmd.cleanupEpoch))
        return yield* failure(owner, "StaleMigrationEpoch", cmd.cleanupEpoch)
      if (row.status === "cancelled") return { type: "Stale" } as const
      env = { ...env, cleanupEpoch: cmd.cleanupEpoch }
    }
    let unknown: Engine.CheckpointIncompatible | undefined
    const decoded =
      cmd.kind === "Send" && !otherRelease
        ? yield* cmd.discard
            ? Effect.catchTag(reads(env, row.seq, id, cmd.raw), "CheckpointIncompatible", (found) => {
                unknown = found
                return Effect.undefined
              })
            : read(env.act.reg, owner, cmd.raw)
        : undefined
    if (unknown) {
      const answer = yield* repeated
      if (answer) return replayAnswer(answer)
    }
    let sentKey: string | undefined
    if (cmd.kind === "Send" && decoded) {
      const { key, expectedKey } = cmd
      const { address, derived } = decoded
      if (
        key !== undefined &&
        (cmd.discard ? derived !== null && key !== derived : changedKey(key, derived, expectedKey))
      ) {
        const answer = yield* repeated
        if (answer) return replayAnswer(answer)
        if (cmd.discard) sentKey = key
      }
      if (!cmd.discard) yield* checkKey(owner, decoded, key, expectedKey)
      // A server from before the limit can have stored a longer key.
      else if (key !== undefined) {
        yield* Original.admitKey(owner, "MessageId", key, address)
        yield* Original.admitKey(owner, "MessageId", derived, address)
      }
    }
    const keyed =
      cmd.kind === "Send" && decoded && cmd.key !== undefined
        ? {
            address: decoded.address,
            key: decoded.derived ?? cmd.key,
            contentDigest: Identity.digest(Protocol.canonical(cmd.raw)),
          }
        : undefined
    if (keyed) {
      const replay = yield* store.receipt(owner, keyed.address, keyed.key, keyed.contentDigest, now)
      if (replay) {
        // A matching submission may already have arrived under this release's
        // key. Bind the accepted key to that same position and expiry too.
        if (sentKey !== undefined && "outcome" in replay)
          yield* store.record(Engine.CommandReceipt.make({ ...replay, key: sentKey }))
        return replayAnswer(replay)
      }
    }
    const claim = cmd.kind === "Packet" ? cmd.claim : cmd.kind === "Fault" && !publication ? cmd : undefined
    if (claim && !(yield* Park.active(env, claim))) return { type: "Stale" } as const
    // A parked machine holds its timers until it goes on. One that is set during a
    // redrive fires on time, because the redrive can wait for it.
    const redriven = row.resolving && (claim || cmd.kind === "Due")
    if (row.incident_id && !draining && cmd.kind !== "Work" && !redriven) {
      if (accepted) return yield* hold(env, row, accepted, id)
      return yield* new Engine.InstanceParked({ ...owner, incidentId: row.incident_id })
    }
    const timer =
      cmd.kind === "Due"
        ? yield* store.duties.takeTimer({ ...owner, epoch: env.epoch }, cmd.id, now)
        : undefined
    const work =
      cmd.kind === "Work"
        ? (taken ?? (yield* take(env, cmd)))
        : timer
          ? { job: timer, task: yield* taskOf(timer, owner) }
          : publication
    if ((cmd.kind === "Work" || cmd.kind === "Due") && !work) return { type: "Stale" } as const
    const task = cmd.kind === "CancelChild" ? { kind: "Cancel" as const, target: owner } : work?.task
    const replay =
      !!row.resolving &&
      (!!claim || (work?.job.chart_name === owner.chartName && work.job.instance_id === owner.instanceId))
    const locked = row
    const request = replay && row.resolving
    const expiry = task?.kind === "Expiry" || cmd.kind === "RepairExpiry"
    if (task?.kind === "Cancel" || cmd.kind === "Interrupt" || (expiry && row.status !== "running")) {
      const registry = Checkpoint.saved(env.registry, env.sources, owner.chartName, row)
      if (registry !== env.registry)
        env = { ...env, registry, act: { ...env.act, reg: registry.require(owner.chartName, owner) } }
    }
    const { act } = env
    const { reg } = act
    const Ended = cmd.kind === "Send" && cmd.discard ? AlreadyEnded : Engine.InstanceEnded
    const deliver = Effect.gen(function* () {
      let row = locked
      if (closing && task && !ends.has(task.kind)) return yield* Original.stopped(owner)
      if (work && task?.kind === "Discard") return yield* resend(env, work.job.id, task)
      const settled =
        task?.kind === "Emit" ||
        task?.kind === "Abandon" ||
        (task?.kind === "Settlement" && !task.confirmation)
      // The external call is already acknowledged. No child decision or
      // access to a live ancestor is required to retire that exact delivery.
      if (settled) return { type: "Stale" } as const
      const above = birth ? ancestry(birth) : []
      // Nothing in line can come before the start of its machine.
      const line =
        work && !replay && row.seq && work.job.source !== "Held" ? yield* Park.ahead(env, above) : undefined
      const behind = !!line && (row.incident_id || line.queued)
      const defer = (job: Job) =>
        Effect.gen(function* () {
          yield* Park.defer(env, row, job, false)
          if (row.incident_id) yield* Park.journal(env, row.incident_id, yield* store.duties.parked(owner))
          else if (!line?.fence) yield* advance(env)
          return { type: "Deferred" } as const
        })
      if (behind && work) {
        // Deferral transfers ownership to the recipient. Check a foreign
        // payload below before committing that transfer to its journal.
        const sender = work.task.sender
        if (
          !sender ||
          !reg.manifest.lineage ||
          Migration.readsMessages(reg.manifest, sender) ||
          (task?.kind !== "Send" && task?.kind !== "Deliver")
        )
          return yield* defer(work.job)
      }
      if (cmd.kind === "RepairExpiry") return yield* expire(env, row, birth, cmd, undefined, now, id)
      if (task?.kind === "Expiry") return yield* expire(env, row, birth, task, work?.job, now, id)
      // A step locks the machines above its own, and a migration waits for that.
      // This event will be held, so look for the migration first.
      if (birth && cmd.kind === "Send" && cmd.discard && row.status === "running") {
        const { fence } = yield* Park.ahead(env, above)
        if (fence)
          return accepted
            ? yield* hold(env, row, accepted, id)
            : yield* failure(owner, "MigrationFenceActive", fence)
      }
      if (birth) {
        const delegations = parse<WireFrame["delegations"]>(birth.delegations_json)
        yield* Book.lock(
          store.db,
          Book.ids(
            owner,
            reg,
            delegations,
            row.seq ? parse<WireFrame>(row.head_json).providers : undefined,
          ),
        )
        // This step ends its own children. Their locks come after those above it.
        if (task?.kind === "Cancel") {
          yield* Births.lockAbove(store.db, above)
          // Resolve the locked providers from the birth. A damaged head still
          // belongs to the checkpoint reader and its diagnostics.
          if (row.seq)
            env = {
              ...env,
              registry: yield* Checkpoint.delegated(store, env.registry, env.sources, delegations),
            }
        }
      }
      const open =
        birth && task?.kind !== "Cancel"
          ? yield* Births.requireOpen(store.db, owner, birth).pipe(
              Effect.as(true),
              Effect.catchIf(
                (e) => e._tag === "StorageError" && e.operation === "OwnershipFenceClosed",
                () => Effect.succeed(false),
              ),
              Effect.catchTag("InstanceParked", (error) =>
                accepted && row.seq ? Effect.undefined : Effect.fail(error),
              ),
            )
          : true
      if (open === undefined) return yield* hold(env, row, accepted!, id)
      if (!open) {
        // A replaying Activity cannot start or finish a new delivery after
        // closure. Retire its exact claim, leaving cancellation to the Stop.
        if (claim) yield* store.duties.take(claim.id, claim.epoch, claim.attempt)
        if (work || cmd.kind === "Packet") return { type: "Stale" } as const
        // Accepting a child's outcome closes the link too, so a finished child keeps
        // its status. Its parent ends any other, even one that is parked or not born.
        const status = isTerminal(row.status) ? row.status : "cancelled"
        return yield* new Ended({ ...owner, status })
      }
      // A decision that fails here leaves no error for a caller to see.
      const ended = (cause: Cause.Cause<unknown>) =>
        afterCommit(
          store.db,
          Effect.asVoid(
            Original.report(cause, Original.outcomes.ended, {
              ...owner,
              ...(work && { duty: work.job.id, kind: work.job.kind }),
            }),
          ),
        )
      const provenance: Engine.Provenance = work
        ? origin(work.job)
        : { _tag: "ExternalAdmission", admissionId: id }
      if (
        cmd.kind === "Start" ||
        task?.kind === "Birth" ||
        (!row.seq && (task?.kind === "Cancel" || cmd.kind === "Interrupt"))
      )
        return yield* start(env, row, birth, cmd, task, provenance, now, id)
      /** Go behind the work that is already in line. */
      const queue = Effect.gen(function* () {
        const { queued, fence } = yield* Park.ahead(env, above)
        if (accepted && (queued || fence)) {
          const answer = yield* hold(env, row, accepted, id)
          // After a migration, its end or the recovery scan wakes the machine.
          if (!fence) yield* advance(env)
          return answer
        }
        if (!queued) return
        if (fence) return yield* failure(owner, "MigrationFenceActive", fence)
        // The caller asks again. An event of its own that fails would undo
        // what this turn has worked off.
        const waits = yield* advance(env)
        return waits ? yield* waits : ({ type: "Draining" } as const)
      })
      if (!row.seq && birth) return yield* new Engine.InstanceNotStarted(owner)
      if (!row.seq && !unknown) {
        if (reg.program.chart.input || !decoded) return { type: "NotStarted" } as const
        const answer = draining ? undefined : yield* queue
        if (answer) return answer
        yield* start(env, row, birth, cmd, task, provenance, now, id)
        row = defined(yield* store.head(owner), "MissingBirth")
      }
      if (row.seq && row.status !== "running" && !behind && !replay && !(draining && row.resolving)) {
        if (cmd.kind === "Interrupt") return { type: "Interrupted", seq: row.seq } as const
        if (decoded)
          return yield* new Ended({
            ...owner,
            status: terminalStatus(row.status),
          })
        return { type: "Stale" } as const
      }
      if (unknown && cmd.kind === "Send") {
        const warn = unread(env, id, cmd.raw, unknown)
        // Another send can reach a held event before the worker does. The event
        // is already saved, and this attempt will roll back.
        if (!accepted) {
          yield* warn
          // If a warning was already logged, the error still has its original.
          // Give the caller a clean copy so it cannot report the codec again.
          return yield* new Engine.CheckpointIncompatible(unknown)
        }
        yield* afterCommit(store.db, warn)
        return yield* hold(env, row, accepted, id)
      }
      const { registry } = env
      const state = yield* Checkpoint.load(store, registry, reg, owner, row, true, {}, env.resident).pipe(
        Effect.catchTag("CheckpointIncompatible", (error) =>
          accepted ? Effect.undefined : Effect.fail(error),
        ),
      )
      if (!state) return yield* hold(env, row, accepted!, id)
      env = { ...env, registry: registry.providers(state.book) }
      if (cmd.kind === "Send" && !draining) {
        const answer = yield* queue
        if (answer) return answer
      }
      const frame = defined(state.frame, "MissingHead")
      let s: Stimulus | undefined
      if (decoded) s = { _tag: "Event", address: decoded.address, event: decoded.event }
      else if (cmd.kind === "Interrupt") s = { _tag: "Interrupt" }
      else if (cmd.kind === "CancelChild") s = { _tag: "Cancel" }
      else if (cmd.kind === "Fault")
        s = { _tag: "Escalate", cause: Cause.die({ _tag: "ChildWorkerFailed" }) }
      else if (cmd.kind === "Packet") {
        s = yield* unpack(env.registry, reg, frame, cmd.message)
        // The Activity may have moved since its handler started. Only the
        // machine that takes its result knows which site it reached.
        if (env.caller?.failure && s && "finish" in s)
          Object.assign(
            env.caller.failure.where,
            Original.workPlace(reg.program, reg.program.mounts[s.mount]!),
          )
      } else if (task && work) {
        // A refusal rolls back take(), including the exact claim and any
        // acknowledgement. Closed edges and stale packets have already won.
        const incoming = yield* used.judge(
          yield* readMessage(reg, owner, row.seq, work.task.sender, stimulus(env, frame, task)),
        )
        if (behind) return yield* defer(work.job)
        if (Exit.isFailure(incoming)) {
          if (birth) {
            s = { _tag: "Escalate", cause: Cause.die({ _tag: "ChildContractMismatch" }) }
            yield* ended(incoming.cause)
          } else {
            const cause = evidence(incoming.cause)
            yield* Park.defer(env, row, work.job, true)
            yield* Park.park(env, row, cause, work.job.id, { cause: incoming.cause, kind: work.job.kind })
            return { type: "Deferred" } as const
          }
        } else s = incoming.value
      }
      if (!s) return { type: "Stale" } as const
      // A published key may need a deadline, which comes from its provider's
      // handlers. A step cannot make them. That can take long, and can need the
      // database, which SQLite gives to one transaction at a time. So the Activity
      // asks again.
      if (s._tag === "Publish")
        for (const { provider } of s.outputs) {
          const p = state.book[provider]
          if (!p?.resource.expiration) continue
          env = { ...env, registry: yield* env.registry.meet(store.db, p) }
          // This step keeps them, also if a newer registration comes meanwhile.
          if (!(yield* env.registry.getReady(p, env.uses))) {
            yield* env.prepare(whoOf(p))
            return { type: "Draining" } as const
          }
        }
      const decide = (step: Stimulus) =>
        fold(env, frame, step, undefined, frame.facets, state.book, now, id, provenance)
      let retried: Decision | undefined
      if (s._tag === "ChildOutcome" && Exit.isFailure(s.exit)) {
        const member = defined(Snapshot.member(frame, s.mount, s.key), "ChildMissing")
        const mount = reg.program.mounts[member.mount]!
        // Rebuild the parent's policy at the last committed evaluation. The
        // journal, absolute deadline and replacement wake share this transaction.
        if (mount.declaration.retry && member.childThrough === s.through) {
          const retry = yield* ActivityHost.retryChild(
            {
              act,
              member,
              mount,
              meta: { instanceId: owner.instanceId, seq: row.seq + 1, receivedAt: now, messageId: id },
              provenance,
              scope: act.scope,
              current: () => true,
              providers: () => state.book,
              bindings: () => reject("ChildPolicyHasNoProviderHooks"),
              submit: (step) =>
                protect(
                  owner,
                  Effect.map(decide(step), (d) => {
                    s = step
                    retried = d
                    return d
                  }),
                ),
            },
            s.exit,
            s.through,
          )
          if (!retry) act.retries.delete(member.ref)
        }
      }
      let d = retried
      if (!d) {
        const result = yield* used.judge(yield* Effect.exit(decide(s)))
        if (Exit.isFailure(result)) {
          if (!work || Cause.hasInterruptsOnly(result.cause)) return yield* Effect.failCause(result.cause)
          if (birth) {
            d = yield* decide({ _tag: "Escalate", cause: Cause.die({ _tag: "ChildDecisionFailed" }) })
            yield* ended(result.cause)
          } else {
            yield* Park.defer(env, row, work.job, true)
            yield* Park.park(env, row, evidence(result.cause), work.job.id, {
              cause: result.cause,
              kind: work.job.kind,
            })
            return { type: "Deferred" } as const
          }
        } else d = result.value
      }
      if (d.outcome === "Gap") return Original.deliveryGap()
      if (
        !birth &&
        d.snapshot._tag === "Escalated" &&
        d.snapshot.cause &&
        Cause.hasDies(d.snapshot.cause) &&
        (claim || work)
      ) {
        if (work) yield* Park.defer(env, row, work.job, true)
        yield* Park.park(
          env,
          row,
          evidence(d.snapshot.cause),
          claim?.id ?? defined(work, "MissingDuty").job.id,
          // A held duty belongs to the parent. Its original sender survives in provenance.
          work && s._tag === "ChildOutcome" && provenance._tag === "CommittedIntent"
            ? { child: provenance.owner }
            : undefined,
        )
        return { type: "Deferred" } as const
      }
      // No commit hook runs for a duplicate. The local Activity still needs
      // to know that the machine has taken its numbered message.
      if (cmd.kind === "Packet" && d.outcome === "Duplicate" && env.caller) env.caller.decision = d
      if (decoded && !d.committed) return { type: "Refused" } as const
      const event =
        cmd.kind === "Send"
          ? cmd.raw
          : cmd.kind === "Packet" && s._tag === "Progress" && s.packet._tag === "Send"
            ? cmd.message.event
            : cmd.kind === "Packet"
              ? { _tag: s._tag, ...cmd.message.header }
              : { _tag: s._tag }
      const write = engineStep(env, state, birth, d, s, event, provenance)
      if (
        work &&
        store.db.pg &&
        (timer ||
          (!birth &&
            (work.job.kind === "ChildOutcome" ||
              work.job.kind === "ChildEmit" ||
              work.job.kind === "Publish")))
      ) {
        // Keep the locked head and consumed stimulus. Only the confirmation
        // goes into the held queue when publication already succeeded.
        const saved = yield* Effect.result(store.db.sql.withTransaction(write))
        if (saved._tag === "Failure") {
          // Once its registration has closed, a failure does not count. The timer runs again.
          if (birth || used.closed() || !tooLarge(saved.failure)) return yield* saved.failure
          yield* Park.defer(env, row, work.job, true)
          yield* Park.park(env, row, incidentEvidence(Cause.fail(saved.failure)), work.job.id)
          return { type: "Deferred" } as const
        }
      } else yield* write
      if (keyed && d.committed) {
        const ttl = store.db.options.receiptTtlMs
        yield* store.record(
          Engine.CommandReceipt.make({
            ...keyed,
            outcome: "Handled",
            position: position(owner, d.snapshot.seq),
            ...(ttl !== undefined && { expiresAt: now + ttl }),
          }),
          sentKey,
        )
      }
      if (cmd.kind === "Interrupt") return { type: "Interrupted", seq: d.snapshot.seq } as const
      if (cmd.kind === "Send" && !cmd.discard) {
        if (!env.caller) {
          const plan = yield* Effect.forEach(d.plan, (intent) => Reply.encode(env.registry, reg, intent))
          return { ...success(d), plan }
        }
        // Tell a caller on this runner before the commit. It can read the reply,
        // which says that the step is saved, before the commit returns here.
        env.caller.decision = d
      }
      return success(d)
    })
    // A failed delivery parks the sender. Include its identity with any
    // warning about a refused checkpoint on a different machine.
    const sender = work?.job
    const foreign =
      sender && (sender.chart_name !== owner.chartName || sender.instance_id !== owner.instanceId)
    const result = yield* foreign
      ? Effect.annotateLogs(deliver, {
          dutyOwner: { chartName: sender.chart_name, instanceId: sender.instance_id },
        })
      : deliver
    if (cmd.kind === "Interrupt" && (!row.seq || row.status === "running")) yield* Park.dropping(env)
    if (cmd.kind === "CancelChild") yield* Births.create(store.db, [], [owner])
    if (work?.job.source === "Held" && !draining) yield* advance(env)
    // Any commit can retire the work a redrive selected, such as a timer that
    // leaves its state. A new incident supersedes the request.
    if (request) yield* Park.completed(env, request)
    return result
  })
}
export function origin(row: Job): Engine.Provenance {
  if (row.origin_json) return parse<Engine.Provenance>(row.origin_json)
  return {
    _tag: "CommittedIntent",
    owner: { chartName: row.chart_name, instanceId: row.instance_id },
    seq: row.seq,
    actionIndex: row.action_index,
  }
}
