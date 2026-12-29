import {
  Cause,
  Clock,
  Console,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  Metric,
  Option,
  References,
  Schema,
  Scope,
  Semaphore,
  Tracer,
} from "effect"
import {
  ClusterSchema,
  DeliverAt,
  Entity,
  EntityAddress,
  EntityId,
  MessageStorage,
  ShardId,
  Sharding,
} from "effect/cluster"
import { Rpc } from "effect/rpc"
import { Statement } from "effect/sql"
import {
  Engine,
  isRegistration,
  type Activation,
  type Decision,
  type Registration,
} from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import {
  Births,
  MessageSize,
  CurrentGrant,
  failure,
  openFences,
  transient,
  type Reserved,
  type ProviderFence,
  type Storage,
  type Target,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import { ForMachine, afterCommit, outside } from "./Confirm.js"
import { apply, commands, type AlarmSpec, type Answer, type Command, type Session } from "./Commit.js"
import { checkHost, hosts } from "./Host.js"
import { Pulse, prefix, replyGone, wakeups, type RuntimeOptions } from "./TimelySqlMessageStorage.js"
import {
  Clients,
  Registry,
  type Reader,
  checkAwait,
  json,
  keyOf,
  parse,
  protect,
  storageFailure,
  valid,
  whoOf,
  type Call,
} from "./Runtime.js"
import { accept } from "./Packets.js"
import { handled, isReplaced, noted, owed, unattended } from "./Retry.js"
import { workId } from "./Plan.js"
import { needed, runDue } from "./Worker.js"
import * as Expiry from "./Expiry.js"
import { Watch } from "./Watch.js"

const Apply = Rpc.make("Apply", {
  payload: { id: Schema.String, body: Schema.String },
  success: Schema.String,
  error: Engine.Fault,
})
  .annotate(ClusterSchema.Persisted, true)
  .annotate(ClusterSchema.WithTransaction, true)
class Alarm extends Schema.Class<Alarm, { readonly brand: unique symbol }>("Alarm")({
  at: Schema.Finite,
  id: Schema.optionalKey(Schema.String),
  batch: Schema.optionalKey(Schema.Int),
}) {
  [DeliverAt.symbol]() {
    return DateTime.makeUnsafe(this.at)
  }
}
const Perform = Rpc.make("Perform", { payload: {} }).annotate(ClusterSchema.Persisted, true)
// This acknowledgement waits for scoped finalizers. It must never inherit
// Apply's transaction, even when the caller is on this same runner.
// Another runner that has the machine only gets requests that are stored.
const Quiesce = Rpc.make("Quiesce", {
  payload: {
    epoch: Schema.String,
    seq: Schema.Int,
    refs: Schema.Array(Schema.String),
    cancelled: Schema.Boolean,
  },
  success: Schema.Int,
  error: Engine.Fault,
}).annotate(ClusterSchema.Persisted, true)
const Due = Rpc.make("Due", { payload: Alarm, error: Engine.Fault })
  .annotate(ClusterSchema.Persisted, true)
  .annotate(ClusterSchema.WithTransaction, true)
// Entity.keepAlive would save this request for every machine, and load all of
// them again after a restart. Effect also answers it when it is not saved. The
// Effect version is pinned.
// @effect-diagnostics-next-line unstableApiUsage:off
const Stay = Rpc.make(Entity.KeepAliveRpc._tag)
export function entity(chart: string) {
  return Entity.make("Statechart/" + chart, [Apply, Perform, Due, Quiesce, Stay])
}

export interface Options extends RuntimeOptions {
  /** Previous releases may need their own codec services during migration, and
   * when a machine they saved is cancelled or interrupted. */
  readonly migrationSources?: readonly Registration[]
  readonly maximumDynamicOccurrencesPerInstance?: number
  readonly mailboxCapacity?: number | "unbounded"
  readonly recoveryIntervalMillis?: number
  /** Include original exceptions and stacks in parking logs. These may contain
   * sensitive application data. Defaults to false. */
  readonly logParkedCauses?: boolean
  /** Unary View reads with an `after` position fail with PositionMismatch
   * after this many milliseconds (default 30,000). Observations stay open. */
  readonly readAfterTimeoutMillis?: number
  readonly fence?: Pick<ProviderFence, "install">
  readonly onGrant?: (grant: Reserved) => Effect.Effect<void>
  readonly onCommit?: (grant: Reserved, d: Decision) => void
  readonly trace?: boolean
}
/** A failure the stored command only summarizes, and where it happened. */
export interface Failure {
  readonly cause: Cause.Cause<unknown>
  readonly where: object
  /** One delivery is told once, by its worker or by the mailbox. */
  told?: boolean
}
/** What a caller and a handler in one process share beside the stored rows. */
interface Local {
  readonly who: Target
  readonly since: number
  readonly failure?: Failure | undefined
  decision?: Decision
  /** Whether the handlers that the step needs first are made, and the end of the try
   * that makes them. */
  needs?: { readonly ready: () => boolean; readonly tried: Effect.Effect<void> }
  /** The error itself, which still knows what the application threw. */
  error?: Engine.Fault
}
export interface Result {
  readonly answer: Answer
  readonly decision?: Decision
}
export interface Runner extends Session {
  readonly scope: Scope.Scope
  readonly closed: () => boolean
  readonly grant: Reserved
  readonly active: Map<string, Active>
  /** Saved work that this server cannot read. */
  readonly unread: Set<string>
  readonly late: Effect.Effect<void>
  readonly request: (who: Target, cmd: Command, failure?: Failure) => Call<Result>
}
export interface Active {
  readonly attempt?: number
  stopped: boolean
  /** Ends the waits of this work once its machine cannot answer. Deliveries of
   * the same work share it, because a later one can wait for an earlier one. */
  readonly unanswered: Deferred.Deferred<never>
  readonly activity: boolean
  readonly ref: string
  readonly fiber: import("effect").Fiber.Fiber<void>
}
export class Readiness extends Context.Service<
  Readiness,
  { readonly awaitReady: Effect.Effect<void, Engine.StorageError> }
>()("@radiantops/motive-cluster/RecoveryReadiness") {}
export class Mailbox extends Context.Service<
  Mailbox,
  {
    /** Send a command as it is. With `discard`, a `Send` gets the `PrimaryKey` of its
     * event as its `key`. Without, it is a new event each time unless you give a
     * `key`. `engine.send` always fills it in. */
    readonly request: (target: Target, command: Command) => Call<Result>
    readonly quiesce: QuiesceOwner
    /** Nudge the registered owner's ordinary fenced drain. Never reset claims. */
    readonly wake: (target: Target) => Effect.Effect<void, Engine.ResolveError>
  }
>()("@radiantops/motive-cluster/Mailbox") {}
/** Stop work that its machine is about to wait for. A handler cannot be
 * interrupted while it saves its result, and only the same machine answers it. */
function stop(task: Active) {
  task.stopped = true
  Deferred.doneUnsafe(task.unanswered, Exit.interrupt())
}
/** Why Cluster did not send a request. The database can fail after it stored the
 * request, so then nobody knows whether it will still run. */
const unsent = (who: Target, operation: string, error: unknown) =>
  storageFailure(who, Cause.fail(error), "Unknown") ??
  new Engine.RequestRoutingUnavailable({ ...who, operation })
type QuiesceOwner = (
  owner: Target,
  epoch: string,
  seq: number,
  refs: readonly string[],
  cancelled?: boolean,
) => Call<number>

interface Pause {
  readonly wait: number
  readonly until: number
}

/** How an app traces, logs, reports errors and measures. It can add these beside
 * the engine, not under it. What it adds to single spans, log entries or metrics
 * is not here. A request can have its own, and a chart would keep it for good. */
const observability = Context.pick(
  Tracer.Tracer,
  Tracer.MinimumTraceLevel,
  References.TracerEnabled,
  References.TracerTimingEnabled,
  References.CurrentLoggers,
  References.MinimumLogLevel,
  References.UnhandledLogLevel,
  References.LogToStderr,
  Console.Console,
  Metric.MetricRegistry,
  Metric.FiberRuntimeMetrics,
  // The package pins the Effect version that defines these.
  // @effect-diagnostics-next-line unstableApiUsage:off
  ErrorReporter.CurrentErrorReporters,
  // @effect-diagnostics-next-line unstableApiUsage:off
  Statement.SpanNameGenerator,
  // @effect-diagnostics-next-line unstableApiUsage:off
  Statement.SpanPropagationEnabled,
)

export const make = (given: Options = {}) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    // Whoever registers a chart can be in the middle of a request or a
    // transaction, and Cluster would pass that on to every step. The chart's
    // handlers have their services from the registration itself.
    const home = Context.add(yield* Effect.context<never>(), Scope.Scope, scope)
    const atHome = <A, E>(register: Effect.Effect<A, E, Scope.Scope>) =>
      Effect.updateContext(register, (caller: Context.Context<never>) =>
        Context.merge(home, observability(caller)),
      )
    const store = yield* driverStorage
    const { db } = store
    const { sql } = db
    const sharding = yield* Sharding.Sharding
    const messages = yield* MessageStorage.MessageStorage
    // The Cluster that runs this engine decides, and the options need not repeat it.
    const host = hosts.get(sharding)
    if (host) {
      yield* checkHost(db, host)
      db.bindCluster(host.tables)
    }
    const options: Options = { ...given, ...(host && { runnerStorage: host.runnerStorage }) }
    const clientOnly = host?.clientOnly ?? options.shardingConfig?.runnerAddress?._tag === "None"
    const tables = db.clusterPrefix ?? prefix(db, options)
    const locks = options.runnerStorage === "sql" ? tables + "_locks" : undefined
    const addressOf = ({ chartName, instanceId }: Target) => {
      const entityId = EntityId.make(instanceId)
      const shardId = sharding.getShardId(entityId, "default")
      // The package pins the Effect version that defines this.
      // @effect-diagnostics-next-line unstableApiUsage:off
      return EntityAddress.make({ shardId, entityType: get(chartName).type, entityId })
    }
    // The engine closes in reverse order. This scope comes before the charts, so all
    // machines have stopped when it closes what the setup of their handlers has opened.
    const handlers = yield* Scope.fork(scope)
    const shared = new Registry(handlers, Effect.runForkWith(home), outside(db), addressOf)
    const clients = new Clients(shared)
    // Effect routes by assignment before it acquires the lease that hasShardId
    // checks. During a handoff even a seemingly remote send can wait for a local
    // entity manager. Only a client without a runner address is always remote.
    const sender = clientOnly ? clients : shared
    const sources: readonly Registration[] = (options.migrationSources ?? [])
      .filter(isRegistration)
      .map(shared.take)
    const pulse = new Pulse()
    const watch = new Watch(db, options.readAfterTimeoutMillis)
    const notify = (who: Target) => Effect.andThen(pulse.notify, watch.touch(who))
    const freed = new Pulse()
    const timers = new Pulse()
    const installation = yield* Semaphore.make(1)
    const installed = new Set<string>()
    const sessions = new Map<string, Reserved>()
    const recovery = options.recoveryIntervalMillis ?? 2000
    const pause = (now: number, prior?: Pause): Pause => {
      const wait = Math.min(Math.max(recovery, 60_000), prior ? prior.wait * 2 : recovery)
      return { wait, until: now + wait }
    }
    // Machines that refused to run, and the registration that could not read
    // them. The scan retries them less and less often, until another
    // registration of their chart is the newest open one.
    const held = new Map<string, Pause & { readonly reg: Registration }>()
    const rests = (name: string, key: string, now: number) => {
      const found = held.get(key)
      return !!found && found.until > now && found.reg === shared.charts.open(name)
    }
    // Machines that have not looked for work since the scan woke them. One that
    // waits for the database cannot look, and every wake-up is a stored message.
    const woken = new Map<string, Pause>()
    const unreadable = new Set<string>()
    const scan = new Pulse()
    const exclusive = yield* Semaphore.make(1)
    let generation = 0
    const replies = new Map<string, Local>()
    const entities = new Map<string, ReturnType<typeof entity>>()
    const get = (name: string) => {
      let value = entities.get(name)
      if (!value) entities.set(name, (value = entity(name)))
      return value
    }
    function client(who: Target) {
      return Effect.map(sharding.makeClient(get(who.chartName)), (make) => make(who.instanceId))
    }
    function enqueue(who: Target, deadline?: AlarmSpec) {
      return Effect.gen(function* () {
        const send = yield* client(who)
        if (deadline === undefined) yield* send.Perform({}, { discard: true }).pipe(Effect.orDie)
        else yield* send.Due(new Alarm(deadline), { discard: true }).pipe(Effect.orDie)
        yield* afterCommit(db, timers.notify)
      })
    }
    function awaitShard(who: Target) {
      return Effect.gen(function* () {
        if (!clientOnly && options.runnerStorage !== "sql") {
          const shard = sharding.getShardId(EntityId.make(who.instanceId), "default")
          while (!sharding.hasShardId(shard)) {
            if (yield* sharding.isShutdown) return yield* new Engine.RuntimeStopped(who)
            yield* Effect.yieldNow
          }
        }
      })
    }
    const quiesce: QuiesceOwner = (who, epoch, seq, refs, cancelled = false) =>
      protect(
        who,
        Effect.gen(function* () {
          yield* checkAwait(db, who, "Quiesce", true)
          yield* awaitShard(who)
          const send = yield* client(who)
          const stopped = send
            .Quiesce({ epoch, seq, refs, cancelled })
            .pipe(
              Effect.mapError((error) => (Engine.Fault.is(error) ? error : unsent(who, "Quiesce", error))),
            )
          // Cleanup can hang, or the runner that has the machine can be gone. Tell
          // the log from a fiber of its own, so a logger that throws ends only that.
          const tell = Effect.logWarning("A migration still waits for a machine to stop its work").pipe(
            Effect.annotateLogs({ ...who, migrationEpoch: epoch }),
            Effect.ignoreCause,
            Effect.delay("5 seconds"),
          )
          return yield* Effect.acquireUseRelease(Effect.forkChild(tell), () => stopped, Fiber.interrupt)
        }),
      )
    function request(
      who: Target,
      command: Command,
      original?: Failure,
      charts: Reader = shared,
    ): Call<Result> {
      return protect(
        who,
        Effect.gen(function* () {
          valid(who)
          charts.require(who.chartName)
          if (!clientOnly && !installed.has(who.chartName))
            return yield* new Engine.ChartNotRegistered({ chartName: who.chartName })
          // The step reads a stored event by its data alone, so check its ID here,
          // for the engine and for every other caller.
          const body =
            command.kind === "Send" && command.discard
              ? yield* accept(store, charts.open(who), who, command)
              : undefined
          if (body !== undefined && typeof body !== "string")
            return { answer: { type: "Receipt" as const, receipt: body } }
          if (body === undefined)
            yield* checkAwait(
              db,
              who,
              command.kind,
              command.kind === "Send" ||
                command.kind === "Start" ||
                command.kind === "Resolve" ||
                command.kind === "Interrupt",
            )
          yield* awaitShard(who)
          const send = yield* client(who)
          if (body !== undefined) {
            // Somebody has to resolve a parked machine first, so say so. If this
            // read fails, find out by storing the event. A machine that cannot
            // take a stored event holds it.
            const parked = yield* Effect.catch(Births.parked(db, who), () => Effect.undefined)
            if (parked) return yield* parked
            // The caller waits for durable admission only.
            yield* send.Apply({ id: crypto.randomUUID(), body }, { discard: true }).pipe(
              Effect.mapError((error) => unsent(who, "Discard", error)),
              Effect.uninterruptible,
            )
            return { answer: { type: "Deferred" as const } }
          }
          for (let turn = 0; ; turn++) {
            const wait = pulse.alarm()
            const id = crypto.randomUUID()
            const local: Local = { who, since: yield* Clock.currentTimeMillis, failure: original }
            replies.set(id, local)
            const response = yield* send.Apply({ id, body: json(command) }).pipe(
              Effect.mapError((error) =>
                Engine.Fault.is(error)
                  ? local.error?._tag === error._tag
                    ? local.error
                    : error
                  : unsent(who, command.kind, error),
              ),
              Effect.ensuring(
                Effect.sync(() => {
                  replies.delete(id)
                }),
              ),
            )
            const answer = parse<Answer>(response)
            if (answer.type === "Finished")
              return yield* failure(who, replyGone, "The reply was removed", "AfterCommit")
            const { decision } = local
            if (answer.type !== "Draining") return { answer, ...(decision && { decision }) }
            // Never hold the mailbox or its transaction while older work drains.
            // Each turn stores a message, so ask less often when this takes long.
            // Any commit on this runner ends `wait`. That helps a caller whose
            // machine is busy. One whose machine waits for its handlers asks again
            // when the try that makes them ends.
            const pause = Math.min(1000, 50 * 1.2 ** turn)
            // This runner can have a remote machine's handlers for a Resource.
            const shard = sharding.getShardId(EntityId.make(who.instanceId), "default")
            const { needs } = local
            if (!sharding.hasShardId(shard)) yield* Effect.sleep(pause)
            else if (!needs || needs.ready()) yield* wait(pause)
            else
              yield* needs.tried.pipe(Effect.timeoutOrElse({ duration: pause, orElse: () => Effect.void }))
          }
        }),
      )
    }
    /** The answer as it is saved. A caller on another server gets all that the step
     * has emitted, and that can be too much for one row. It then learns that the
     * step is saved. */
    function reply(who: Target, command: string, answer: Answer) {
      const text = json(answer)
      // The row holds this text as JSON, which doubles its quotes at most.
      const over = text.length * 3 > (db.maxMessageSize ?? Infinity) && excess(text)
      if (!over) return Effect.succeed(text)
      return Effect.as(
        afterCommit(
          db,
          Effect.logWarning(
            `The answer to ${MessageSize.describe(command)} for ${keyOf(who)} takes ${over.bytes} bytes. At most ${over.max} fit. The step is saved, and the caller gets ${replyGone}.`,
          ),
        ),
        json({ type: "Finished" } satisfies Answer),
      )
    }
    const excess = (text: string) => MessageSize.excess(db, [JSON.stringify(text)])
    function register(reg: Registration) {
      const name = reg.program.chart.name
      const chart = get(name)
      const build = Effect.gen(function* () {
        const address = yield* Entity.CurrentAddress
        const owner = { chartName: name, instanceId: String(address.entityId) }
        const fence = options.fence ?? store.fence
        const shard = ShardId.toString(address.shardId)
        // Ask Effect for its address. Motive's options need not name the same one, and
        // then this would end messages that Effect saves as answered.
        // @effect-diagnostics-next-line unstableApiUsage:off
        const runner = yield* Entity.CurrentRunnerAddress
        const here = holds(store, locks, shard, `${runner.host}:${runner.port}`, () =>
          sharding.hasShardId(address.shardId),
        )
        const away = Effect.failSync(() => failure(owner, "UnassignedShard", shard))
        const take = (reserved: ReturnType<Storage["reserve"]>) =>
          reserved.pipe(
            Effect.tap((next) => fence.install(next)),
            Effect.tap((next) => options.onGrant?.(next) ?? Effect.void),
          )
        const reserved = yield* take(
          store.reserve(
            owner,
            Effect.flatMap(here, (held) => (held ? Effect.void : away)),
          ),
        ).pipe(
          Effect.catchIf(
            (error) => error._tag === "StorageError" && error.operation === "UnassignedShard",
            () => Effect.undefined,
          ),
          Effect.orDie,
        )
        // The shard has moved. Do not fail: Effect would repeat this for ever, and
        // its one storage read loop, which serves every machine, would wait. Open
        // a machine that does nothing. Effect discards it at once if it knows that
        // the shard has gone. Otherwise the first stored message ends it.
        if (!reserved) {
          // Effect looks at the lock before it answers, and then leaves the message
          // to the new owner. That holds only if the options are those of the Cluster.
          // If nobody can say so, open the machine again until the shard has gone.
          // @effect-diagnostics-next-line unstableApiUsage:off
          const { annotation } = ClusterSchema.Abandon
          const gone = Effect.failCause(Cause.annotate(Cause.interrupt(), annotation))
          // This reads the lock outside of a reservation, and Effect looks again before
          // it saves an answer. The two agree as long as no other live runner has the
          // same address. Otherwise Effect could save this interruption as the answer.
          // A defect opens the machine again and keeps its messages.
          const abandon = Effect.flatMap(Effect.orDie(here), (held) =>
            held || !host ? Effect.orDie(away) : gone,
          )
          return chart.of({
            [Stay._tag]: () => Effect.void,
            Quiesce: () => abandon,
            Apply: () => abandon,
            Perform: () => abandon,
            Due: () => abandon,
          })
        }
        let grant: Reserved = reserved
        // Another machine can still keep the handlers of an earlier one with this ID,
        // because it used a Resource of that one.
        let registry = shared.at(owner, grant.startId)
        const uses = yield* Scope.make()
        yield* Effect.addFinalizer((exit) => Scope.close(uses, exit))
        const key = keyOf(owner)
        sessions.set(key, grant)
        const active = new Map<string, Active>()
        let failures: Session["failures"] = new Map()
        // A reply from before a redrive can still arrive. Its worker keeps
        // the old map, so it cannot hide the first failure after the redrive.
        const resetFailures = Effect.sync(() => {
          failures.clear()
          failures = new Map()
        })
        const unread = new Set<string>()
        const tries = new Map<string, number>()
        const stopped = new Set<string>()
        const workers = yield* Scope.make()
        let closed = false
        yield* Effect.addFinalizer((exit) =>
          Effect.suspend(() => {
            closed = true
            active.forEach(stop)
            if (sessions.get(key) === grant) sessions.delete(key)
            held.delete(key)
            woken.delete(key)
            return Scope.close(workers, exit)
          }),
        )
        // @effect-diagnostics-next-line unstableApiUsage:off
        const latch = Option.getOrThrow(yield* Effect.serviceOption(Entity.KeepAliveLatch))
        const run = Effect.runForkWith(yield* Effect.context())
        /** Wake this machine if it is still there. It can have been purged since, and
         * a purge removes only the wake-ups that it finds. The lock puts one of the
         * two first, so that no wake-up brings back an empty machine. */
        const again = db.transaction(
          Effect.flatMap(store.head(owner, "read"), (row) =>
            row?.epoch === grant.epoch && row.start_id === grant.startId ? enqueue(owner) : Effect.void,
          ),
        )
        const making = new Map<string, { fiber?: Fiber.Fiber<void> }>()
        /** Whether this machine has ended and owes nothing that needs its handlers. */
        let over = false
        /** Counts the machines that have had this ID here. */
        let lives = 0
        let reported = false
        // Handler setup and the check beside it have no waiting caller.
        // Report defects once per activation, leaving cancellation and
        // expected failures such as a registration closing quiet.
        const background = <A, E>(effect: Effect.Effect<A, E>) =>
          Effect.catchCause(effect, (cause) => {
            if (reported || !Cause.hasDies(cause)) return Effect.void
            reported = true
            return Original.reportUnseen(cause, "Could not prepare the machine's handlers.", owner)
          }).pipe(Effect.asVoid)
        let act: Activation | undefined
        /** Stop to wait for handlers that nobody needs here any more. This does not wait
         * until their setup has stopped, because a transaction can be open. */
        const abandon = () => {
          for (const { fiber } of making.values()) fiber?.interruptUnsafe()
          making.clear()
          registry.release(owner, act)
        }
        /** Look beside the machine whether it still needs what is being made. */
        const settle = () => {
          if (!making.size) return
          const mine = lives
          const look = Effect.map(needed({ owner, store, unread }), (still) => {
            // A new machine can have the ID by now.
            if (still || lives !== mine) return
            over = true
            abandon()
          })
          run(Effect.forkIn(background(look), workers))
        }
        /** Make handlers beside this machine. A chart's code can take long or never
         * end, and Effect's one loop that delivers to the machines of this runner
         * waits for each that opens. Tells whether they are ready now. */
        const prepare = (who: Target, from = registry) => {
          if (from.ready(who)) return true
          const other = keyOf(who)
          const own = other === key
          if (making.has(other) || (over && own)) return false
          const task: { fiber?: Fiber.Fiber<void> } = {}
          making.set(other, task)
          let late = false
          const make = (own ? from.make(who, uses) : from.makeOther(who, uses)).pipe(
            // Its registration has closed, and another one can be open.
            Effect.ignore,
            Effect.ensuring(
              Effect.sync(() => {
                if (making.get(other) !== task) return
                making.delete(other)
                if (own) woken.delete(key)
              }),
            ),
            Effect.andThen(Clock.currentTimeMillis),
            // Also if another registration has ended this try, but not after a failure.
            Effect.flatMap((now) => (late && own && registry.rests(owner) <= now ? again : Effect.void)),
            // The next command or scan looks again.
            background,
          )
          run(
            Effect.map(Effect.forkIn(make, workers, { startImmediately: true }), (fiber) => {
              task.fiber = fiber
            }),
          )
          late = true
          if (own) settle()
          return from.ready(who)
        }
        const outdated = () => !!registry.charts.open(name) && !(act && registry.serves(owner, act))
        /** Take the handlers of the newest open registration once they are made. Only
         * the machine's own turn does this, so an older build cannot undo it. */
        const adopt = (from: Registry) =>
          Effect.gen(function* () {
            if (!outdated()) return
            // It can have parked since, and a redrive can need them.
            if (over) over = !(yield* needed({ owner, store, unread }))
            prepare(owner)
            act = (yield* from.getReady(owner, uses)) ?? act
          }).pipe(Effect.ignore)
        yield* adopt(registry)
        /** What a step runs with. An earlier registration does not stand in for a
         * newer one that has not made the handlers, so the machine has none then. */
        const current = () =>
          act && (registry.serves(owner, act) || registry.made(owner))
            ? act
            : Original.idle(registry.require(name))
        let running = false
        let stays = false
        latch.openUnsafe()
        const stay = (now = running) => {
          running = now
          const busy = running || active.size > 0
          if (closed || busy === stays) return
          stays = busy
          if (!busy) return latch.openUnsafe()
          latch.closeUnsafe()
          run(
            Effect.flatMap(client(owner), (send) => send[Stay._tag](undefined, { discard: true })).pipe(
              Effect.ignore,
              Effect.withTracerEnabled(false),
            ),
          )
        }
        const resident: Session["resident"] = {}
        // Do not read the shard's lock in this transaction, because Cluster updates
        // it before it saves the reply. It saves none, and undoes this, if the shard
        // has moved. The next command then finds no such machine and renews again.
        const renew = Effect.suspend(() => {
          if (active.size) return Effect.succeed(false)
          delete resident.current
          failures.clear()
          tries.clear()
          unread.clear()
          // The new machine gets handlers of its own, and those of the old one close.
          act = undefined
          abandon()
          over = false
          lives++
          reported = false
          return Effect.map(take(store.reserve(owner)), (next) => {
            grant = next
            registry = registry.at(owner, next.startId)
            sessions.set(key, next)
            return true
          })
        })
        function session(id: string, requestId?: string): Runner {
          const act = current()
          const told = (outcome: string, incidentId?: string) => {
            const failure = replies.get(id)?.failure
            // A transaction that rolls back never runs what waits for its commit.
            return Effect.suspend(() => {
              if (!failure || failure.told) return Effect.void
              failure.told = true
              // Park already logged the incident. Mark this delivery as told so
              // the interrupted worker cannot log its original error again.
              if (incidentId && options.logParkedCauses !== true) return Effect.void
              return Effect.asVoid(
                Original.report(failure.cause, outcome, {
                  ...failure.where,
                  ...(incidentId && { incidentId }),
                }),
              )
            })
          }
          return {
            owner,
            ...(requestId !== undefined && { requestId }),
            resident,
            caller: replies.get(id),
            sources,
            scope: workers,
            closed: () => closed,
            store,
            registry,
            uses,
            stay,
            renew: Effect.map(renew, (again) => (again ? session(id, requestId) : undefined)),
            grant,
            epoch: grant.epoch,
            active,
            failures,
            resetFailures,
            unread,
            tries,
            stopped,
            request,
            enqueue,
            notify: notify(owner),
            prepare: (other) =>
              Effect.map(registry.meet(db, other), (from) => {
                prepare(other, from)
                const local = replies.get(id)
                // A try that fails is forgotten, maybe before the caller has its answer.
                if (local) local.needs = { ready: () => from.ready(other), tried: from.tried(other) }
              }),
            freed,
            options: {
              startId: grant.startId,
              trace: options.trace ?? true,
              maximumDynamicOccurrencesPerInstance: options.maximumDynamicOccurrencesPerInstance ?? 4096,
            },
            act: { ...act, context: Context.add(act.context, CurrentGrant, grant) },
            pauseActivities: Effect.sync(() => {
              for (const task of active.values())
                if (task.activity) {
                  task.stopped = true
                  task.fiber.interruptUnsafe()
                }
            }),
            logParkedCauses: options.logParkedCauses === true,
            parked: (incidentId) => told(Original.outcomes.parked, incidentId),
            late: Effect.suspend(() => told(Original.outcomes.late)),
            committed: (d, stopped) =>
              Effect.andThen(
                Effect.sync(() => {
                  stay(d.snapshot._tag === "Running")
                  const response = replies.get(id)
                  // A send has its result already, and can start the machine first.
                  if (response) response.decision ??= d
                  options.onCommit?.(grant, d)
                  for (const member of stopped) {
                    failures.delete(workId(member))
                    const current = active.get(member.ref)
                    if (current) {
                      current.stopped = true
                      current.fiber.interruptUnsafe()
                    }
                  }
                }),
                told(d.snapshot._tag === "Escalated" ? Original.outcomes.ended : Original.outcomes.handled),
              ),
          }
        }
        const drain = (used = new Original.Used()) =>
          Effect.gen(function* () {
            // Cluster can refuse what the work has to report while this runner
            // closes, and each wake-up in the queue would run it again. It stays
            // saved, and the next runner's first scan finds it.
            if (scope.state._tag === "Closed") return
            // A wake-up from before a purge can come after it. It needs no handlers.
            if (outdated() && !(yield* store.head(owner))) return
            const tracked = registry.track(used)
            const before = act
            yield* adopt(tracked)
            if (act !== before) yield* pulse.notify
            // Another registration can have come just now, and need no time.
            if (outdated() && prepare(owner)) yield* again
            // Until its handlers are made, the scan need not wake it each time.
            if (!making.has(key)) woken.delete(key)
            const env = session("")
            if (Original.isClosing(env.act.reg)) return
            if ((yield* openFences(db, [owner])).length) return
            yield* runDue({ ...env, registry: tracked.keep(owner, env.act) }, used)
            stay()
            held.delete(key)
          }).pipe(
            Effect.ensuring(Effect.sync(used.end)),
            Effect.catchTag("RuntimeStopped", (error) =>
              Effect.asVoid(Original.report(error, Original.outcomes.closed, owner, "Warn")),
            ),
            // Restarting the entity cannot cure this refusal, and Effect's one
            // storage read loop waits for a restarting entity, which would stop
            // delivery to every other machine on the runner. The refused duties
            // were never claimed, so a matching release, a migration or the next
            // scan resumes them. This is not an incident to resolve.
            // The same goes for a state that only a server with a higher limit reads.
            Effect.catchIf(
              (error) => error._tag === "CheckpointIncompatible" || MessageSize.unreadable(error),
              (error) =>
                Effect.gen(function* () {
                  const { reg } = current()
                  const found = held.get(key)
                  const prior = found?.reg === reg ? found : undefined
                  held.set(key, { ...pause(yield* Clock.currentTimeMillis, prior), reg })
                  if (prior) return
                  if (error._tag !== "CheckpointIncompatible") return yield* store.tellState(owner)
                  // An event that waits for another release has its own warning.
                  if (error.artifact !== "Event")
                    yield* Effect.logWarning("Machine cannot run some of its pending work", error).pipe(
                      Effect.annotateLogs(owner),
                    )
                }),
            ),
            // Anything else can leave a committed claim that no fiber runs, or a
            // stale grant. The restart takes a new epoch and recovers both.
            Effect.orDie,
          )
        return chart.of({
          [Stay._tag]: () => Effect.void,
          Quiesce: ({ payload }) =>
            protect(
              owner,
              Effect.gen(function* () {
                const row = yield* store.head(owner)
                if (
                  !row ||
                  row.seq !== payload.seq ||
                  row.epoch !== grant.epoch ||
                  (payload.cancelled
                    ? row.status !== "cancelled"
                    : (yield* openFences(db, [owner]))[0]?.migration_epoch !== payload.epoch)
                )
                  return yield* failure(owner, "StaleMigrationEpoch", payload.epoch)
                const refs = new Set(payload.refs)
                // Give the claims back before their handlers stop. Only a turn of this
                // machine claims work, so nothing takes it in between. If the database
                // refuses, the migration fails and the work goes on. A claim that has
                // lost its handler is freed too. A successful migration deletes the
                // work before reopening the lane. Otherwise it runs again.
                if (!payload.cancelled && refs.size)
                  yield* sql`UPDATE ${db.table("duties")} SET status='pending',claim_epoch=NULL
                    WHERE chart_name=${owner.chartName} AND instance_id=${owner.instanceId}
                      AND kind='Activity' AND status='delivering' AND claim_epoch=${grant.epoch}
                      AND destination IN (${db.rows(
                        Array.from(refs, (ref) => ({ ref })),
                        { ref: "text" },
                      )})`
                delete resident.current
                const stopping = Array.from(active.values()).filter(
                  (item) => item.activity && (payload.cancelled || refs.has(item.ref)),
                )
                stopping.forEach(stop)
                for (const ref of refs) act?.retries.delete(ref)
                yield* Fiber.interruptAll(stopping.map((item) => item.fiber))
                return grant.epoch
              }).pipe(Effect.uninterruptible),
            ),
          Apply: ({ payload, requestId }) =>
            protect(
              owner,
              Effect.suspend(() => {
                const command = parse<Command>(payload.body)
                if (!Object.hasOwn(commands, command.kind))
                  return failure(owner, "UnknownCommand", command.kind)
                // Whatever this command settled has told its failure by then.
                const work = apply(session(payload.id, String(requestId)), command, payload.id).pipe(
                  Effect.tap(() =>
                    afterCommit(db, Effect.andThen(session(payload.id).late, Effect.sync(settle))),
                  ),
                )
                if (command.kind === "Send" && command.discard)
                  return unattended(owner, command.raw, (log) => afterCommit(db, log), work).pipe(
                    Effect.tapError((error) => noted(owner, payload.id, stopped, error)),
                  )
                return ["Packet", "Work", "Fault"].includes(command.kind) ? owed(work) : work
              }).pipe(
                Effect.flatMap((answer) =>
                  // A caller on this server has the decision, and does not read the answer again.
                  replies.has(payload.id)
                    ? Effect.succeed(json(answer))
                    : reply(owner, payload.body, answer),
                ),
              ),
            ).pipe(
              // The restart reserves the ID again and repeats this command.
              Effect.catchIf(isReplaced, Effect.die),
              Effect.tapCause((cause) => failed(cause, replies.get(payload.id))),
            ),
          Perform: () => Effect.provideService(drain(), ForMachine, false),
          Due: ({ payload }) =>
            protect(
              owner,
              Effect.gen(function* () {
                if (payload.id !== undefined) {
                  const id = crypto.randomUUID()
                  yield* apply(session(id), { kind: "Due", id: payload.id }, id)
                  return
                }
                // A purge can have come since this alarm was read. Do not read the state,
                // because only another server may be able to.
                const [there] = yield* sql`SELECT 1 FROM ${db.table("heads")}
                  WHERE chart_name=${owner.chartName} AND instance_id=${owner.instanceId}${db.share}`
                if (!there) return
                yield* enqueue(owner)
                if (payload.batch !== undefined) {
                  const after = Math.max(payload.at, yield* Clock.currentTimeMillis)
                  const next = yield* store.duties.nextInBatch(owner, payload.batch, after)
                  if (next !== undefined) yield* enqueue(owner, { at: next, batch: payload.batch })
                }
              }),
            ).pipe(
              // Another transaction can hold the machine for long. This alarm also stores
              // the next one, so wait for the database as other owed work does.
              owed,
              Effect.tapCause((cause) => failed(cause)),
            ),
        })
      }).pipe(Effect.provideService(ForMachine, false))
      return installation.withPermits(1)(
        Effect.gen(function* () {
          if (installed.has(name)) {
            yield* scan.notify
            return yield* timers.notify
          }
          yield* sharding
            .registerEntity(chart, build, {
              concurrency: 1,
              // Longer than the longest wait before failed work is tried again.
              maxIdleTime: options.shardingConfig?.entityMaxIdleTime ?? "2 minutes",
              mailboxCapacity: options.mailboxCapacity ?? 4096,
            })
            .pipe(Effect.provideService(ForMachine, true), atHome)
          if (!installed.size && db.clusterPrefix !== undefined)
            yield* sharding
              .registerSingleton("@radiantops/motive-cluster/MessageCleanup", cleanup)
              .pipe(atHome)
          installed.add(name)
          generation++
          yield* scan.notify
          yield* timers.notify
        }).pipe(Effect.uninterruptible),
      )
    }
    // Only a caller polling for its reply still reads a finished message.
    // Receipts recognise repeated commands, and held work has its own rows.
    // Rest between batches, because a batch holds up every write on SQLite.
    const cleanup = Effect.gen(function* () {
      yield* Effect.sleep("1 minute")
      const completedBefore = (yield* Clock.currentTimeMillis) - Duration.toMillis("1 hour")
      for (const name of installed)
        yield* messages
          .deleteProcessed({ entityType: get(name).type, completedBefore, limit: cleanupBatch })
          .pipe(
            Effect.tap(() => Effect.sleep("50 millis")),
            Effect.repeat({ while: (removed) => removed === cleanupBatch }),
          )
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Message cleanup failed", cause)),
      Effect.forever,
    )
    // A registration or reassignment during a pass invalidates the pass.
    // The stock shard poller only knows persisted messages. A claimed
    // Activity can outlive its Perform envelope, so revisit the durable rows.
    const shards = Array.from({ length: options.shardingConfig?.shardsPerGroup ?? 16 }, (_, i) =>
      ShardId.make("default", i + 1),
    )
    const assigned = () => shards.map((shard) => (sharding.hasShardId(shard) ? "1" : "0")).join("")
    const recover = exclusive.withPermits(1)(
      Effect.gen(function* () {
        let token: number, ownership: string
        do {
          token = generation
          ownership = assigned()
          const now = yield* Clock.currentTimeMillis
          const available = new Set(Array.from(installed).filter((name) => shared.charts.open(name)))
          if (available.size)
            yield* Expiry.recover(
              db,
              now,
              (owner) =>
                available.has(owner.chartName) &&
                sharding.hasShardId(sharding.getShardId(EntityId.make(owner.instanceId), "default")),
              (owner, command) =>
                Effect.flatMap(client(owner), (send) =>
                  send
                    .Apply({ id: crypto.randomUUID(), body: json(command) }, { discard: true })
                    .pipe(Effect.orDie),
                ),
              (owner, provider) => {
                if (unreadable.has(provider)) return Effect.void
                unreadable.add(provider)
                return Effect.logWarning("Cannot read a saved expiry").pipe(
                  Effect.annotateLogs({ ...owner, provider }),
                )
              },
            )
          for (const name of available) {
            let last = ""
            while (true) {
              const rows = yield* store.duties.live(name, last, now)
              if (!rows.length) break
              for (const { instance_id: instanceId, oldest } of rows) {
                const shard = sharding.getShardId(EntityId.make(instanceId), "default")
                const owner = { chartName: name, instanceId }
                const key = keyOf(owner)
                if (
                  sharding.hasShardId(shard) &&
                  sessions.get(key)?.epoch !== oldest &&
                  !rests(name, key, now) &&
                  shared.rests(owner) <= now &&
                  (woken.get(key)?.until ?? 0) <= now
                ) {
                  // Note it first, because the machine can look before this returns.
                  woken.set(key, pause(now, woken.get(key)))
                  yield* Effect.onError(enqueue(owner), () => Effect.sync(() => woken.delete(key)))
                }
                last = instanceId
              }
              if (rows.length < 128) break
            }
          }
          yield* sharding.pollStorage
        } while (generation !== token || ownership !== assigned())
      }).pipe(
        // A failed send is a defect here, because a transaction that enqueues
        // must abort. The scan has no transaction, so it reports the failure.
        Effect.catchCause((cause) =>
          Effect.andThen(
            Effect.logWarning("Recovery scan failed", cause),
            Effect.fail(failure({ chartName: "", instanceId: "" }, "RecoveryScan", cause, "Read")),
          ),
        ),
      ),
    )
    // Name the runners whose leases keep a caller here waiting. After a crash
    // that is right until the lease ends, but it looks as if the runner hangs.
    let quiet = 0
    const leases = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const waiting = new Set<string>()
      for (const { who, since } of replies.values()) {
        if (now - since < 5000) continue
        const shard = sharding.getShardId(EntityId.make(who.instanceId), "default")
        if (!sharding.hasShardId(shard)) waiting.add(ShardId.toString(shard))
      }
      if (!waiting.size || now < quiet) return
      const age = sql.literal(
        db.pg
          ? "CAST(EXTRACT(EPOCH FROM now()-acquired_at) AS INTEGER)"
          : "strftime('%s','now')-strftime('%s',acquired_at)",
      )
      const held = yield* sql<{ runner: string; shards: number; seconds: number }>`
        SELECT address AS runner,CAST(COUNT(*) AS INTEGER) AS shards,MAX(${age}) AS seconds
        FROM ${sql(tables + "_locks")} WHERE shard_id IN ${sql.in(Array.from(waiting))} GROUP BY address`
      quiet = now + 60_000
      yield* Effect.logWarning(
        "Requests wait for machines that this runner does not hold. If a runner that holds them has stopped, its lease must end first.",
      ).pipe(
        Effect.annotateLogs({
          leases: held.map(({ runner, shards, seconds }) => ({
            runner,
            shards,
            renewedSecondsAgo: seconds,
          })),
        }),
      )
    })
    if (options.runnerStorage === "sql")
      yield* Effect.forkIn(
        Effect.forever(
          Effect.andThen(Effect.sleep("1 second"), Effect.ignore(Effect.timeout(leases, "5 seconds"))),
        ),
        scope,
      )
    if (db.pg && options.runnerStorage === "sql")
      yield* Effect.forkIn(db.watch(tables + "_wake", timers.notify), scope)
    // The server can close at once. Then this must have begun, or nobody would
    // tell those who wait.
    yield* Effect.forkIn(watch.run, scope, { startImmediately: true })
    yield* Effect.forkIn(wakeups(db, sharding, options, timers), scope)
    yield* Effect.forkIn(
      Effect.gen(function* () {
        let prior = assigned()
        while (true) {
          yield* Effect.sleep(100)
          const next = assigned()
          if (next === prior) continue
          prior = next
          yield* scan.notify
          yield* timers.notify
        }
      }),
      scope,
    )
    yield* Effect.forkIn(
      Effect.forever(
        Effect.gen(function* () {
          const wait = scan.alarm()
          yield* Effect.ignore(recover)
          yield* wait(recovery)
        }),
      ),
      scope,
    )
    return {
      scope,
      store,
      sources,
      registry: shared,
      clients,
      sender,
      submit: (who: Target, command: Command) => request(who, command, undefined, sender),
      watch,
      notify,
      request,
      register,
      recover,
      enqueue,
      quiesce,
    }
  })

/** The reply can only carry a summary. A caller in this process reports the
 * error with what it does next. Nobody else can, so report it here. The storage
 * layer runs a transient abort again. Retry.ts reports what waits or is dropped,
 * and that takes the original out of the error. */
function failed(cause: Cause.Cause<Engine.Fault>, caller?: Local) {
  const reason = cause.reasons.find(Cause.isFailReason)
  if (!reason) return Effect.void
  const { error } = reason
  if (caller) {
    caller.error = error
    return Effect.void
  }
  if (error._tag === "RuntimeStopped")
    return Effect.asVoid(Original.report(error, Original.outcomes.closed, whoOf(error), "Warn"))
  return transient(error) || handled(reason) ? Effect.void : Original.reportRefused(error)
}

const cleanupBatch = 200
/** Whether this runner holds the shard, which it can lose before it knows. */
function holds(
  { db }: Storage,
  locks: string | undefined,
  shard: string,
  runner: string,
  local: () => boolean,
) {
  const { sql } = db
  return Effect.gen(function* () {
    if (!local() || !locks) return local()
    const [lock] = yield* sql<{
      address: string
    }>`SELECT address FROM ${sql(locks)} WHERE shard_id=${shard}${db.share}`
    return lock?.address === runner
  })
}
