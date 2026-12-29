import { Cause, Clock, Context, Deferred, Effect, Exit, Fiber, Option, Schedule, Semaphore } from "effect"
import {
  ActivityHost,
  Delivery,
  Engine,
  Identity,
  Snapshot,
  evidence,
  type Activation,
  type Decision,
  type Host,
  type Stimulus,
} from "@radiantops/motive/driver"
import { Migration } from "@radiantops/motive"
import * as Original from "@radiantops/motive/internal"
import {
  CurrentGrant,
  MessageSize,
  failure as storageError,
  type Head,
  type Job,
  type Target,
} from "@radiantops/motive-storage/internal"
import { load, type State } from "./Checkpoint.js"
import * as Book from "./Book.js"
import * as Park from "./Park.js"
import * as Staging from "./Staging.js"
import { aliasesOf, convert, type WireFrame } from "./Codec.js"
import { isTerminal, origin, reads, unread, type Command } from "./Commit.js"
import { eventOf, header, packet } from "./Packets.js"
import { operation, taskOf, type Task } from "./Plan.js"
import { saveRefused } from "./Retry.js"
import {
  call,
  checkAwait,
  defined,
  handler,
  incidentEvidence,
  keyOf,
  mount,
  parse,
  providerAddress,
  ProviderMountMismatch,
  protect,
  reject,
  tooLarge,
  whoOf,
  type Call,
} from "./Runtime.js"
import type { Active, Failure, Runner } from "./Transport.js"

/** Log a failure that the machine has not logged. The work was stopped before the
 * machine answered, or the machine never learned that its commit was saved. An
 * answer in this process always comes after the machine's own entry. */
function untold(env: Runner, failure: Failure) {
  return Effect.suspend(() => {
    if (failure.told) return Effect.void
    failure.told = true
    // The incident may have committed even though its confirmation never arrived.
    if (!env.logParkedCauses) return Park.logCoordinates(Original.outcomes.unanswered, env.owner)
    return Effect.asVoid(Original.report(failure.cause, Original.outcomes.unanswered, failure.where))
  })
}
/** What one duty runs with. */
interface Work extends Runner {
  readonly used: Original.Used
  /** The handlers of another machine cannot be made now, so this runs later. */
  readonly unmade: () => void
}
function provider(env: Work, id: string, seq: number) {
  const { registry, grant } = env
  return Effect.gen(function* () {
    const p = yield* Effect.try({
      try: () => registry.provider(id),
      catch: (error) => {
        if (!(error instanceof ProviderMountMismatch)) throw error
        return new Engine.CheckpointIncompatible({
          ...env.owner,
          seq,
          artifact: "ManifestMismatch",
          phase: "Read",
          evidence: [],
        })
      },
    })
    const act = yield* (yield* registry.meet(env.store.db, p.who)).makeOther(p.who, env.uses)
    if (!act) {
      env.unmade()
      return yield* Effect.interrupt
    }
    return { ...act, context: Context.add(act.context, CurrentGrant, grant) }
  })
}
function activity(
  env: Work,
  state: State | undefined,
  job: Job,
  task: Extract<Task, { kind: "Activity" }>,
  current: () => boolean,
  silent: () => void,
): Call<void> {
  const { registry, act, grant, owner } = env
  const { reg } = act
  return protect(
    owner,
    Effect.gen(function* () {
      if (!state?.frame) return
      let m = mount(reg, task.mountId)
      let member = Snapshot.member(state.frame, m.index, task.key)
      if (
        !member ||
        member.status !== "Running" ||
        member.ref !== task.ref ||
        member.attempt !== task.attempt
      )
        // One transaction has read the row and the machine, so one is damaged.
        return yield* Effect.logWarning(
          "An Activity cannot run. Its saved row does not match its machine.",
        ).pipe(Effect.annotateLogs({ ...owner, duty: job.id }), Effect.ignoreCause)
      const { db } = env.store
      const waited = yield* ActivityHost.vacancy(
        owner,
        member,
        state.book,
        (claims) => Book.occupied(db, claims),
        () => env.freed.alarm(),
      )
      if (!current()) return
      // A migration can move this work while it waits.
      const moved = (row: Head) =>
        row.lineage_json === state.row.lineage_json
          ? mount(reg, Delivery.site(task.ref, parse<WireFrame>(row.head_json).aliases))
          : m
      if (waited) {
        // The wait can outlast this runner's shard. The next owner takes a new
        // epoch before it claims anything, and then runs this work itself.
        const row = yield* env.store.head(owner)
        if (row?.epoch !== grant.epoch || row.start_id !== grant.startId) return
        // A retry policy gets this place if a Resource cannot be acquired.
        m = moved(row)
        member = { ...member, mount: m.index }
      }
      // ActivityHost's volatile fallback cannot decide whether Apply won.
      // This activation alone delegates cleanup to the durable Stop protocol.
      // Keep any storage fault out of the Activity's modeled error channel.
      let admission: Exit.Exit<boolean, import("@radiantops/motive/driver").Engine.Fault> | undefined
      const ordered = yield* Semaphore.make(1)
      const place = () => ({ ...owner, duty: job.id, ...Original.workPlace(reg.program, m) })
      function submit(s: Stimulus): Call<Decision> {
        return ordered.withPermits(1)(
          protect(
            owner,
            Effect.gen(function* () {
              const message = yield* packet(registry, reg, s)
              const failure: Failure | undefined =
                (s._tag === "Outcome" || s._tag === "Publish") &&
                Exit.isFailure(s.exit) &&
                Cause.hasDies(s.exit.cause)
                  ? { cause: s.exit.cause, where: place() }
                  : undefined
              const reply = yield* Effect.exit(
                env.request(
                  owner,
                  {
                    kind: "Packet",
                    message,
                    claim: { id: job.id, epoch: grant.epoch, attempt: job.attempts },
                  },
                  failure,
                ),
              )
              if (Exit.isFailure(reply)) {
                if (
                  s._tag === "Publish" &&
                  !Cause.hasInterruptsOnly(reply.cause) &&
                  (yield* Staging.committed(env, s, s.outputs))
                ) {
                  silent()
                  return yield* Effect.interrupt
                }
                // Nothing recorded the handler's own failure. Tell both together
                // when this duty is parked or tried again. Nothing does that once
                // the machine has stopped.
                if (failure && !failure.told) {
                  if (!current() || Cause.hasInterruptsOnly(reply.cause)) yield* untold(env, failure)
                  else
                    for (const reason of reply.cause.reasons)
                      if (Cause.isFailReason(reason)) Original.withOriginal(reason.error, failure.cause)
                }
                return yield* Effect.failCause(reply.cause)
              }
              if (failure) yield* untold(env, failure)
              const { answer, decision } = reply.value
              if (decision) return decision
              // A lost confirmation can be resolved by resubmitting the
              // same numbered message, even when only the reply was lost.
              const last = s._tag === "Outcome" || s._tag === "Publish" || s._tag === "WaitRetry"
              if (!last && answer.type === "Step" && answer.committed)
                return yield* storageError(owner, "CommitNotConfirmed", s._tag, "AfterCommit")
              silent()
              return yield* Effect.interrupt
            }),
          ),
        )
      }
      const resourcesOf = (work: Snapshot.Member) =>
        Effect.gen(function* () {
          const providers = new Map<string, Activation>()
          for (const b of Object.values(work.bindings ?? {})) {
            if (providers.has(b.provider)) continue
            const binding = yield* provider(env, b.provider, job.seq)
            const { tag } = registry.provider(b.provider).source
            const recipe = binding.resources[tag]
            if (!recipe?.prepare) {
              providers.set(b.provider, binding)
              continue
            }
            providers.set(b.provider, {
              ...binding,
              resources: {
                ...binding.resources,
                [tag]: {
                  ...recipe,
                  prepare: (args) =>
                    Effect.gen(function* () {
                      const res = yield* Effect.exit(
                        protect(owner, Staging.begin(env, job, work, b.provider, args.path)),
                      )
                      admission = res
                      if (Exit.isFailure(res) || !res.value) {
                        if (Exit.isSuccess(res)) silent()
                        return yield* Effect.interrupt
                      }
                      const source = defined(state.book[b.provider], "MissingPreparationProvider")
                      return yield* ActivityHost.hook(binding, source, "prepare", args)
                    }),
                  abandon: () => Effect.void,
                },
              },
            })
          }
          return providers
        })
      // Make the handlers of the Resources first. Nothing is saved for work that
      // cannot start because one of their registrations has closed.
      yield* resourcesOf(member)
      yield* env.used.open
      const cursor = defined(member.delivery, "MissingDelivery")
      if (!cursor.delivery || cursor.epoch !== grant.epoch || job.attempts > 1) {
        const begin = {
          _tag: "Begin",
          ref: cursor.ref,
          attempt: cursor.attempt,
          epoch: grant.epoch,
          delivery: cursor.delivery + 1,
        } as const
        const { committed, snapshot } = yield* submit({ ...member, _tag: "Progress", packet: begin })
        if (!committed) return
        // A migration can have moved this work since it was read. Its old site
        // can be empty now, or have new work of its own.
        member = defined(
          Migration.resolve(snapshot, header(member, begin), aliasesOf(snapshot)),
          "MissingDelivery",
        )
        m = reg.program.mounts[member.mount]!
      }
      const invocation = member
      // It can also move while its providers open and its Resources are acquired.
      const enter = protect(
        owner,
        Effect.gen(function* () {
          const row = yield* env.store.head(owner)
          if (row?.epoch !== grant.epoch || row.start_id !== grant.startId) return
          m = moved(row)
          return { ...invocation, mount: m.index }
        }),
      )
      const providers = yield* resourcesOf(member)
      const host: Host = {
        act,
        member,
        mount: m,
        meta: task.meta,
        provenance: origin(job),
        scope: env.scope,
        providers: () => state.book,
        bindings: (p) => defined(providers.get(p.id), "MissingProvider"),
        closed: env.used.closed,
        ready: checkAwait(db, owner, "Packet"),
        encode: (schema, event) => convert(reg, "encode", schema, event),
        permanent: (error) => tooLarge(error) || MessageSize.unreadable(error),
        submit,
        current: () => current() && (!admission || (Exit.isSuccess(admission) && admission.value)),
        ...(providers.size && { enter }),
      }
      const outcome = yield* Effect.exit(ActivityHost.run(host))
      if (admission && Exit.isFailure(admission)) return yield* Effect.failCause(admission.cause)
      return yield* outcome
    }),
  )
}

/** Whether the step that emitted this event interrupted or cancelled the machine.
 * Only an expiry can follow that step. The name of a step does not tell, because
 * a chart can have an event with the same name. */
function atItsEnd({ owner, store }: Work, job: Job) {
  const { db } = store
  return Effect.gen(function* () {
    // A previous attempt may already have reached a real handler.
    if (job.attempts !== 1) return false
    const row = defined(yield* store.head(owner), "MissingOwner")
    if (!["Interrupted", "Cancelled"].includes(parse<WireFrame>(row.head_json).status)) return false
    if (job.seq === row.seq) return true
    // A missing step could be the interrupt itself. Preserve the promise.
    const [later] = yield* db.sql<{
      total: number | string
    }>`SELECT COUNT(*) AS total FROM ${db.table("steps")}
      WHERE chart_name=${owner.chartName} AND instance_id=${owner.instanceId}
        AND seq>${job.seq} AND seq<=${row.seq} AND event_json='{"_tag":"Expire"}'`
    return Number(later!.total) === row.seq - job.seq
  })
}

function perform(
  env: Work,
  state: State | undefined,
  job: Job,
  task: Task,
  current: () => boolean,
  silent: () => void,
  confirmed: () => void,
) {
  const { store, grant, owner, act, registry } = env
  return protect(
    owner,
    Effect.gen(function* () {
      if (Option.isSome(yield* Effect.serviceOption(store.db.sql.transactionService)))
        return reject("WorkerInsideTransaction")
      const commit = Object.freeze({ id: job.id, ...owner, seq: job.seq, actionIndex: job.action_index })
      const invoke = (table: unknown, address: string, args: unknown, context: Activation["context"]) =>
        Effect.andThen(
          env.used.open,
          Effect.suspend(() =>
            call(defined(handler(table, address), "MissingBinding/" + address), args, context),
          ),
        )
      if (task.kind === "Activity") return yield* activity(env, state, job, task, current, silent)
      if (task.kind === "Abandon") {
        const op = task.operation
        const binding = yield* provider(env, op.provider, job.seq)
        const { reg, source } = registry.provider(op.provider)
        const profile = yield* convert(reg, "decode", source.spec.profile, op.profile)
        yield* Staging.owed(env, job, op)
        const args = {
          provenance: origin(job),
          provider: op.provider,
          owner: op.owner,
          grant: op.grant,
          path: [],
          profile,
        }
        yield* invoke(binding.resources[source.tag], "abandon", args, binding.context)
      } else if (task.kind === "Settlement") {
        const binding = yield* provider(env, task.provider, job.seq)
        const { source } = registry.provider(task.provider)
        const data = yield* operation(registry, task.provider, "decode", task.operation)
        const name = "disposition" in data ? "releaseGrant" : "settle"
        yield* invoke(
          binding.resources[source.tag],
          name,
          { ...data, commit, provenance: origin(job) },
          binding.context,
        )
        if (task.confirmation) confirmed()
      } else if (
        task.kind === "Emit" &&
        !handler(act.handlers.emits, task.address) &&
        (yield* atItsEnd(env, job))
      ) {
        yield* env.used.open
        yield* Original.unheard(owner, task.address)
      } else if (task.kind === "Emit") {
        const event = yield* convert(
          act.reg,
          "decode",
          eventOf(act.reg.program.chart.published, task.address),
          task.event,
        )
        const args = {
          event,
          origin: Delivery.emitOrigin(task.origin),
          provenance: task.provenance,
          stamp: commit,
          idempotencyKey: Identity.digest(job.id),
          redelivery: job.redriven ? "redriven" : job.attempts === 1 ? "fresh" : "reclaimed",
        }
        yield* invoke(act.handlers.emits, task.address, args, act.context)
      }
      const target = "target" in task ? whoOf(task.target) : owner
      const cmd: Command = { kind: "Work", id: job.id, epoch: grant.epoch, attempt: job.attempts }
      yield* env.request(target, cmd)
    }),
  )
}

/** Whether a duty ends in a decision by its owner. */
function decides(owner: Target, task: Task) {
  if (task.kind === "Settlement") return task.confirmation !== undefined
  if ("target" in task) return task.kind !== "Cancel" && keyOf(whoOf(task.target)) === keyOf(owner)
  return task.kind === "Discard"
}
/** Whether a duty needs its owner's checkpoint, because an Activity reads it or
 * because the duty ends in a decision by the running owner. */
function needsOwner(row: Head, owner: Target, task: Task) {
  if (task.kind === "Activity") return true
  return row.status === "running" && !row.resolving && decides(owner, task)
}
/** Whether a duty needs the handlers of its owner. The rest settles or stops
 * something elsewhere, or gives a result to another machine. A machine that has
 * ended only dismisses what still comes to it, but a redrive repeats a decision. */
function needsHandlers(row: Head, owner: Target, task: Task) {
  if (task.kind === "Activity" || task.kind === "Emit") return true
  return (!row.seq || row.status === "running" || !!row.resolving) && decides(owner, task)
}
type Owner = Pick<Runner, "owner" | "store" | "unread">
/** The work that waits until a machine has its handlers. Of the deliveries in line
 * this is at most the first. The others wait behind it, and there can be many. Work
 * that this server cannot read is left out, because it waits for another server. */
function waiting({ owner, store, unread }: Owner, row: Head) {
  const { db } = store
  const { sql } = db
  const own = sql`FROM ${db.table("duties")}
    WHERE chart_name=${owner.chartName} AND instance_id=${owner.instanceId}`
  return Effect.gen(function* () {
    const jobs = yield* sql<
      Pick<Job, "id" | "seq" | "kind" | "payload_json">
    >`SELECT id,seq,kind,payload_json ${own} AND status<>'exhausted' AND (source<>'Held' OR action_index=(
      SELECT MIN(action_index) ${own} AND source='Held' AND lane IS NOT NULL
        AND status IN ('pending','delivering')))${store.duties.except(unread)}`
    const tasks = yield* Effect.forEach(jobs, (job) => Effect.exit(taskOf(job, owner)))
    return jobs.filter((_, i) => {
      const task = tasks[i]!
      return Exit.isFailure(task) || needsHandlers(row, owner, task.value)
    })
  })
}
/** Whether a machine can still need its handlers. One that has ended needs them only
 * for work that it owes. */
export function needed(env: Owner) {
  return Effect.gen(function* () {
    const row = yield* env.store.head(env.owner)
    return !row || !isTerminal(row.status) || (yield* waiting(env, row)).length > 0
  }).pipe(
    // The next claim finds out which work this server cannot read, and leaves it out.
    Effect.catchIf(MessageSize.unreadable, () => Effect.succeed(true)),
  )
}

/** Load the cohort in a single transaction. Nothing from this transaction is
 * inherited by a handler, and a batch costs one checkpoint read. A refusal
 * rolls the claim back. Pass it in to claim around the duties it stops, so
 * work the machine already owes never waits for its checkpoint. */
function cohort(env: Runner, refusal?: Engine.CheckpointIncompatible) {
  const { owner, store, grant } = env
  return store.db.transaction(
    Effect.gen(function* () {
      const open = (row: Head) =>
        load(store, env.registry, env.act.reg, owner, row, false, {}, env.resident)
      const idle = Original.isIdle(env.act) ? yield* store.head(owner, "write") : undefined
      // The claim finds nothing for a machine that is gone.
      const held: Pick<Job, "id">[] = idle ? yield* waiting(env, idle) : []
      let answered = false
      /** The refusal if the first in line is an event for another release. */
      const waits = (row: Head, first: Job, task: Task) =>
        task.kind === "Discard" && !row.resolving && (!row.seq || row.status === "running")
          ? reads(env, row.seq, first.id, task.raw).pipe(
              Effect.as(undefined),
              // The turn of the event handles a decoder that interrupts itself,
              // also if its cleanup fails. When the runner stops this, it does
              // not run.
              Effect.catchCauseIf(Cause.hasInterrupts, () => Effect.undefined),
              Effect.catchTag("CheckpointIncompatible", (found) => {
                // An earlier try can have failed for another reason. A turn would
                // skip it because of that, and not say that it cannot read it.
                env.tries.delete(first.id)
                return Effect.as(unread(env, first.id, task.raw, found), found)
              }),
            )
          : Effect.undefined
      if (refusal) {
        // A migration can retire the refused work and a purge can follow the rollback.
        const row = yield* store.head(owner, "write")
        if (!row) {
          env.stay(false)
          return { jobs: [], refusal: undefined, redriving: false, state: undefined, addresses: {} }
        }
        const closed = yield* Effect.as(open(row), false).pipe(
          Effect.catchTag("CheckpointIncompatible", () => Effect.succeed(true)),
        )
        // A redrive has selected its duties, also ones behind the first in line.
        const list = yield* row.resolving
          ? store.duties.list(owner, env.unread)
          : store.duties.candidates(owner, env.unread)
        for (const job of list) {
          const task = yield* Effect.exit(taskOf(job, owner))
          if (
            Exit.isFailure(task) ||
            (closed && needsOwner(row, owner, task.value)) ||
            (yield* waits(row, job, task.value))
          )
            held.push(job)
        }
        answered = yield* Park.refuse(env, row, evidence(Cause.fail(refusal)), held)
      }
      const skipped = [...held, ...Array.from(env.unread, (id) => ({ id }))]
      const claimed = yield* store.duties.claim(grant, yield* Clock.currentTimeMillis, 64, skipped)
      // Work can end in many ways, for example in a migration. Forget the
      // failures of all work that is no longer there.
      const failed = Array.from(env.failures.keys(), (id) => ({ id }))
      if (failed.length) {
        const { db } = store
        const rows = yield* db.sql<{ id: string }>`SELECT id FROM ${db.table("duties")}
          WHERE chart_name=${owner.chartName} AND instance_id=${owner.instanceId}
            AND id IN (${db.rows(failed, { id: "text" })})`
        const left = new Set(rows.map(({ id }) => id))
        for (const { id } of failed) if (!left.has(id)) env.failures.delete(id)
      }
      const jobs = yield* Effect.forEach(claimed, (job) =>
        Effect.map(taskOf(job, owner), (task) => ({ job, task })),
      )
      // There can be more. Save this wake-up with the claim, because other machines
      // can finish all these jobs before the turn ends, and then a purge can come.
      if (jobs.length === 64) yield* env.enqueue(owner)
      const batch = { jobs, refusal: held.length && !answered ? refusal : undefined }
      const head = yield* store.head(owner)
      env.stay(head?.status === "running")
      if (!jobs.length) return { ...batch, redriving: false, state: undefined, addresses: {} }
      const row = defined(head, "MissingOwner")
      // Only the first of the line can be claimed.
      for (const { job, task } of jobs) {
        const error = yield* waits(row, job, task)
        if (error) return yield* error
      }
      const redriving = !!row.resolving
      // Refuse here, while the claim can still roll back. Each refused duty
      // would otherwise cost a stored message, and a full batch asks for more.
      const needed = jobs.some(({ task }) => needsOwner(row, owner, task))
      const state = needed ? yield* open(row) : undefined
      const missing = new Set<string>()
      for (const { task } of jobs) {
        const id =
          task.kind === "Settlement"
            ? task.provider
            : task.kind === "Abandon"
              ? task.operation.provider
              : undefined
        if (!id || state?.book[id]) continue
        const { chartName, mountId } = providerAddress(id)
        if (!env.registry.charts.get(chartName)?.program.mounts.some((m) => m.id === mountId))
          missing.add(id)
      }
      const addresses = missing.size
        ? { ...state?.book, ...(yield* Book.addresses(store.db, [...missing])) }
        : (state?.book ?? {})
      return { ...batch, redriving, state, addresses }
    }),
  )
}

/** A server with a higher limit can have saved work that this one cannot read.
 * Leave that out, and go on with the rest. */
function readable<A, E, R>(env: Runner, claim: Effect.Effect<A, E, R>) {
  const { owner, store, unread } = env
  return Effect.catchCause(claim, (cause) =>
    Effect.gen(function* () {
      if (!MessageSize.unreadable(cause)) return yield* Effect.failCause(cause)
      const rows = (yield* store.duties.unread(owner)).filter(({ id }) => !unread.has(id))
      if (!rows.length) return yield* Effect.failCause(cause)
      for (const row of rows) {
        unread.add(row.id)
        yield* MessageSize.tell(store.db, owner, row)
      }
      return yield* claim
    }),
  )
}

export function runDue(env: Runner, turn = new Original.Used()) {
  const { owner, store, grant, active } = env
  return Effect.gen(function* () {
    const { jobs, redriving, refusal, state, addresses } = yield* readable(
      env,
      cohort(env).pipe(
        Effect.catchTag("CheckpointIncompatible", (error) => Effect.andThen(turn.open, cohort(env, error))),
      ),
    )
    for (const { job, task } of jobs) {
      // Work begins here. Waiting for a slot or a cleanup is already part of it.
      const used = new Original.Used()
      const registry = env.registry.track(used).keep(owner, env.act).providers(addresses)
      const run = task.kind === "Activity" ? task.ref : job.id
      const previous = active.get(run)
      // Only a second delivery of the same grant stands for the first one.
      const again = task.kind === "Activity" && previous?.attempt === task.attempt
      // A cancellation can commit while its handler is still unwinding on this
      // runner. Wait for that handler, never for a later retry of the ref.
      const release =
        task.kind === "Settlement" && "disposition" in task.operation ? task.operation : undefined
      const ended = task.kind === "Abandon" ? task.operation.grant : release?.grant
      const holder = ended && active.get(ended.arming)
      const cancelled = release && release.disposition !== "Succeeded" && release.disposition !== "Failed"
      let item: Active | undefined
      // An earlier delivery can still clean up after its waits were ended. This
      // one needs answers, so it does not share a signal that was already given.
      const unanswered =
        previous && !Deferred.isDoneUnsafe(previous.unanswered)
          ? previous.unanswered
          : Deferred.makeUnsafe<never>()
      // A handler can run SQL of its own. Only a failure of the request to the
      // machine can mean that the database refused to save the result.
      let requestError: Engine.Fault | undefined
      // A packet that nobody waits for any more can still arrive. Its claim is
      // over by then, so it changes nothing, and the work is delivered again.
      const request: Runner["request"] = (...args) =>
        Effect.raceFirst(Deferred.await(unanswered), env.request(...args)).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              requestError = error
            }),
          ),
        )
      const work = Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          if (previous && !again) yield* restore(Fiber.await(previous.fiber))
          if (holder && holder.attempt === ended.attempt) {
            // The commit that cancelled this work tells its handler to stop. If the
            // reply to that commit was lost, nobody has told it yet.
            if (cancelled && !holder.stopped) {
              holder.stopped = true
              holder.fiber.interruptUnsafe()
            }
            yield* restore(Fiber.await(holder.fiber))
          }
          let stopQuietly = false
          let settled = false
          let waits = false
          const unmade = () => {
            waits = true
          }
          const current = () => !item?.stopped && !env.closed()
          if (!current()) return
          // Isolate hooks in a child fiber so Fiber.interrupt(self) inside a
          // hook interrupts only the child, leaving this supervisor alive to
          // park the duty or release it on transient faults.
          const hook = yield* Effect.forkChild(
            Effect.interruptible(
              perform(
                { ...env, request, used, registry, unmade },
                state,
                job,
                task,
                current,
                () => {
                  stopQuietly = true
                },
                () => {
                  settled = true
                },
              ),
            ),
          )
          const result = yield* restore(Fiber.await(hook)).pipe(
            Effect.onInterrupt(() => Fiber.interrupt(hook)),
          )
          if (Exit.isSuccess(result)) env.failures.delete(job.id)
          if (Exit.isFailure(result) && current() && !stopQuietly) {
            const errors = result.cause.reasons.filter(Cause.isFailReason).map(({ error }) => error)
            const only = (...tags: readonly Engine.Fault["_tag"][]) =>
              result.cause.reasons.length > 0 &&
              result.cause.reasons.every((r) => Cause.isFailReason(r) && tags.includes(r.error._tag))
            const stopped = !!used.closed() || only("RuntimeStopped")
            const release = (retryAt?: number, lastError?: string) =>
              store.duties.release(grant, job, retryAt, lastError).pipe(
                // A lost connection can also fail the rollback, which is a defect.
                // Only this fiber can release the claim before a restart, so a
                // logger that throws must not end it.
                Effect.sandbox,
                Effect.tapError((cause) =>
                  Effect.ignoreCause(Effect.logWarning("Duty release failed", cause)),
                ),
                Effect.retry(Schedule.spaced("1 second")),
                Effect.orDie,
              )
            const where = { ...owner, duty: job.id, kind: job.kind, destination: job.destination }
            const failures = env.failures.get(job.id) ?? { refused: 0, told: new Set() }
            env.failures.set(job.id, failures)
            // Log each kind of failure once, because the work runs again until it
            // succeeds. `log` returns whether there was anything to tell.
            const once = (kind: string, log: Effect.Effect<boolean>) =>
              Effect.suspend(() =>
                failures.told.has(kind)
                  ? Effect.void
                  : Effect.map(log, (logged) => {
                      if (logged) failures.told.add(kind)
                    }),
              )
            const refused = errors.some((error) => error === requestError && saveRefused(error))
            const failure: Failure = { cause: result.cause, where }
            const again = Effect.suspend(() =>
              failure.told
                ? Effect.void
                : once(
                    refused ? "save" : "work",
                    Original.report(
                      result.cause,
                      "Work failed. It stays saved and will run again.",
                      where,
                      stopped ? "Warn" : "Error",
                    ),
                  ),
            )
            const warned = (log: Effect.Effect<void>) => Effect.as(Effect.ignoreCause(log), true)
            const unrecorded = (error: Engine.Fault) => {
              const outcome = "Failed to record duty incident"
              return once(
                saveRefused(error) ? "incident" : error._tag,
                Effect.flatMap(Original.report(error, outcome, where, "Warn"), (logged) =>
                  logged
                    ? Effect.succeed(true)
                    : warned(Effect.annotateLogs(Effect.logWarning(outcome, error._tag), where)),
                ),
              )
            }
            // Each refusal waits longer, up to a minute, so newer work runs
            // first. A timer keeps its deadline, which a migration verifies.
            const later = (tries: number) =>
              Effect.gen(function* () {
                if (job.kind === "Timer" || job.kind === "Retry") return yield* release()
                const now = yield* Clock.currentTimeMillis
                yield* release(now + Math.min(60_000, 100 * 2 ** tries))
              })
            // The registry of the machine without handlers has logged the cause.
            if (waits || only("InvalidRegistrable")) return yield* restore(later(job.attempts))
            // If the database refuses to save what a handler did, the handler runs
            // again, with all its effects outside. Let that wait longer each time
            // too. `attempts` would also count every restart of healthy work.
            const retry = (saveFailed: boolean) =>
              "target" in task || task.kind === "Discard" || !saveFailed
                ? release()
                : later(++failures.refused)
            // Another worker may have tried this duty before the rollout.
            const wait = (kind: string, warning: Effect.Effect<void>) =>
              Effect.andThen(
                once(kind, warned(Effect.annotateLogs(warning, { ...owner, duty: job.id }))),
                later(job.attempts),
              )
            // The recipient is on another release, which is not a failure here.
            // Parking this machine would refuse its migration and outlive a
            // rollback. A redrive still reports what happened to its operator.
            const [reason] = result.cause.reasons
            if (!redriving && only("CheckpointIncompatible") && reason && Cause.isFailReason(reason)) {
              const { error } = reason
              if (error._tag === "CheckpointIncompatible")
                return yield* restore(
                  wait(
                    "release",
                    Effect.logWarning("Recipient cannot accept work", error.artifact).pipe(
                      Effect.annotateLogs({ recipient: whoOf(error) }),
                    ),
                  ),
                )
            }
            // What this work needs is too large for the server that reads it, and stays so.
            const unread = reason && Cause.isFailReason(reason) && MessageSize.unreadable(reason.error)
            // An unreadable parent cannot receive an escalation. Keep the
            // Activity due for a compatible owner without repeating it here.
            if (unread && job.kind === "Activity" && owner.instanceId.startsWith("child-")) {
              env.unread.add(job.id)
              yield* restore(release())
              return yield* once(
                "unreadable",
                warned(
                  Effect.annotateLogs(
                    Effect.logWarning(
                      "Activity result waits for a server with a larger maxMessageSize",
                      "PostgresMessageExceedsMaxMessageSize",
                    ),
                    where,
                  ),
                ),
              )
            }
            // Running a root Activity again would only repeat what it did, so park below.
            if (unread && job.kind !== "Activity")
              return yield* restore(
                wait(
                  "size",
                  Effect.logError(
                    `Cannot read the saved ${job.kind} for ${keyOf(whoOf(reason.error as Target))}, or the state of that machine or of its parent. It stays saved. To deliver it, raise maxMessageSize on every server and restart them.`,
                  ),
                ),
              )
            const unavailable = only(
              "ChartNotRegistered",
              "RequestCapacityExceeded",
              "RequestRoutingUnavailable",
              "StorageError",
              "InstanceParked",
            )
            if (unavailable && !unread && !errors.some(tooLarge))
              return yield* restore(Effect.andThen(again, retry(refused)))
            // A failure after a registration closed does not count.
            if (stopped) return yield* restore(Effect.andThen(again, later(job.attempts)))
            if (owner.instanceId.startsWith("child-") && job.kind !== "Activity" && !Original.outbound(job))
              return yield* restore(Effect.andThen(again, later(job.attempts)))
            if (Original.outbound(job) && !settled) {
              const delay = Original.retryDelay(env.act.reg.options.redelivery, (job.failures ?? 0) + 1)
              const at = delay === undefined ? undefined : (yield* Clock.currentTimeMillis) + delay
              yield* restore(release(at, JSON.stringify(incidentEvidence(result.cause))))
              if (delay === undefined) {
                env.failures.delete(job.id)
                return yield* Effect.ignoreCause(
                  Original.report(result.cause, "Outbound delivery exhausted", where),
                )
              }
              yield* once(
                "outbound",
                warned(
                  Effect.annotateLogs(
                    Effect.logWarning("Outbound delivery failed. It will be retried."),
                    where,
                  ),
                ),
              )
              return yield* again
            }
            yield* restore(
              env
                .request(
                  owner,
                  {
                    kind: "Fault",
                    ...(settled ? { settled: true as const } : {}),
                    id: job.id,
                    epoch: grant.epoch,
                    attempt: job.attempts,
                    cause: incidentEvidence(result.cause),
                  },
                  failure,
                )
                .pipe(
                  Effect.onExit((exit) =>
                    Exit.isSuccess(exit) || Cause.hasInterrupts(exit.cause)
                      ? untold(env, failure)
                      : Effect.void,
                  ),
                  Effect.catch((e) =>
                    e._tag === "CheckpointIncompatible"
                      ? Effect.andThen(
                          again,
                          wait(
                            "release",
                            Effect.logWarning("Cannot deliver work owed by an incompatible machine"),
                          ),
                        )
                      : Effect.andThen(Effect.andThen(again, unrecorded(e)), retry(saveRefused(e))),
                  ),
                ),
            )
          }
        }),
      )
      const body = Effect.interruptible(work)
      const fiber = yield* Effect.forkIn(
        previous && again ? Effect.andThen(ActivityHost.after(previous.fiber), body) : body,
        env.scope,
        { uninterruptible: true },
      )
      item = {
        fiber,
        ref: run,
        stopped: false,
        unanswered,
        activity: task.kind === "Activity",
        ...(task.kind === "Activity" && { attempt: task.attempt }),
      }
      active.set(run, item)
      fiber.addObserver(() => {
        used.end()
        if (active.get(run) !== item) return
        // Work that is stopped while it waits for an earlier delivery ends first.
        // The machine must still find the earlier one, to end its waits.
        if (previous && !previous.fiber.pollUnsafe()) active.set(run, previous)
        else active.delete(run)
        env.stay()
      })
    }
    if (refusal) return yield* refusal
  })
}
