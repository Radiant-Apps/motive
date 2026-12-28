import { Cause, Clock, Effect, Exit, Option, Schema, Scope, Semaphore } from "effect"
import { Engine } from "@radiantops/motive/driver"
import { isIdle, outcomes, publicPart, report, stopped, unmade } from "@radiantops/motive/internal"
import { defined, json, record } from "./BrowserCodec.js"
import { isTerminal, key as keyOf } from "./BrowserMigrationTree.js"
import type { Call, Command, Domain, Result, Unmade } from "./BrowserRuntime.js"
import type { DutyRow, HeadRow, Target } from "./StorageContract.js"

/** What is saved for an accepted event, as on Cluster. */
const Saved = Schema.fromJsonString(
  Schema.Struct({
    kind: Schema.Literal("Discard"),
    raw: Schema.Unknown,
    key: Schema.optionalKey(Schema.String),
  }),
)
const readSaved = Schema.decodeUnknownOption(Saved)

/** The accepted events of one machine wait in a line in the store. This is what
 * the worker knows about that line. */
interface Line {
  /** Keeps the commands that wait for this line in their order. */
  readonly commands: Semaphore.Semaphore
  /** This worker numbers the events that it takes. One without a number is older. */
  taken: number
  readonly numbers: Map<string, number>
  /** No event is left up to this number. */
  cleared?: number
  /** A fiber works the line off. */
  followed: boolean
  /** Why the line did not move. Nobody tries again before `until`. */
  failed?: {
    /** The event that was tried. Undefined if it did not get that far. */
    readonly id: string | undefined
    readonly tries: number
    readonly until: number
    readonly error: Engine.Fault
  }
  /** The log says which events an interrupt has left behind. */
  told?: boolean
  /** The event that the log has called unreadable. */
  unread?: string
}
interface Turn {
  readonly row: HeadRow
  /** Whether all events are gone that the caller has to wait for. */
  readonly clear: boolean
}
type Body<A> = (env: Domain, row: HeadRow) => Call<A>

/** How many events a machine applies before other work can have a turn. */
const batch = 16
/** How often this worker tries an event before it gives up. */
const attempts = 100

const isClear = (line: Line) => line.cleared === line.taken
const unreadable = "Cannot read an accepted event. It stays saved and waits for a release that can."
const closedRead = "A registration closed while reading an accepted event. It stays saved."
/** Failures that say nothing about the event itself, however often they come. */
const waits = ({ _tag }: Engine.Fault) => _tag === "CheckpointIncompatible" || _tag === "RuntimeStopped"
/** Failures that leave the event in its line. Any other one is its own. */
const stays = ({ _tag }: Engine.Fault) =>
  [
    "StorageError",
    "CheckpointIncompatible",
    "InstanceParked",
    "InvalidRegistrable",
    "RuntimeStopped",
  ].includes(_tag)
/** Whether this may pass an event that has to stay. */
function passesBy(cmd: Command, error: Engine.Fault) {
  // Only another release or registration can apply the event. Somebody must still
  // be able to end the machine, and to start it, which comes before its first
  // event anyway.
  if (cmd.kind === "Interrupt") return waits(error)
  if (cmd.kind === "Start") return error._tag === "CheckpointIncompatible" && error.artifact === "Event"
  // These report what a handler has done. If they fail, that handler runs again.
  return (
    (cmd.kind === "Deliver" && cmd.job?.kind === "Activity") ||
    (cmd.kind === "Work" && cmd.task.kind === "Settlement")
  )
}
/** A command behind an event has not run, whatever became of the event. */
function notRun(error: Engine.Fault) {
  if (error._tag !== "StorageError" || error.phase === "BeforeCommit") return error
  const { chartName, instanceId, operation, evidence } = error
  return new Engine.StorageError({ chartName, instanceId, operation, evidence, phase: "BeforeCommit" })
}

interface Host {
  readonly store: DatabaseService
  /** The fibers that work off a line run here. */
  readonly scope: Scope.Scope
  /** Wake the scan. */
  readonly notify: Effect.Effect<void>
  readonly protect: <A>(owner: Target, work: Call<A>) => Call<A>
  readonly mailbox: <A>(owner: Target, body: Body<A>) => Call<A>
  /** Run one of several steps of a turn. Each chooses its registrations anew. */
  readonly within: <A>(env: Domain, step: (env: Domain) => Call<A>) => Call<A>
  readonly apply: (env: Domain, row: HeadRow, cmd: Command) => Call<Result | Unmade>
  readonly closed: () => boolean
  /** Fails if this release cannot read the event. */
  readonly decode: (
    env: Domain,
    raw: unknown,
  ) => Effect.Effect<
    { readonly event: unknown; readonly address: string; readonly derived: string | null },
    Engine.Fault
  >
  /** Do the other work of this machine that is due. */
  readonly visit: (owner: Target) => Effect.Effect<unknown, Engine.Fault>
  /** Whether this machine takes no step until it is resolved or upgraded. */
  readonly stands: (row: HeadRow) => boolean
  /** Whether this machine cannot take an event because its handlers are not made. */
  readonly lacks: (row: HeadRow) => boolean
  /** Start to make them, and scan again once they are made or can be tried again. */
  readonly makeHandlers: (owner: Target, now: number) => Effect.Effect<void>
  /** Fails if a parked machine above keeps this one from taking a step. */
  readonly belowParked: (owner: Target) => Call<void>
  /** Whether an operator's redrive waits for this work. */
  readonly redriven: (job: DutyRow) => Call<boolean>
  readonly refused: (error: Engine.CheckpointIncompatible) => Effect.Effect<void>
}

/** Only this file decides who may go past the accepted events of a machine, when
 * one is tried again, and when it is given up. */
export const make = Effect.fnUntraced(function* (host: Host) {
  const { store, mailbox, apply, stands } = host
  // What a caller's fiber carries has nothing to do with the events in line.
  const base = yield* Effect.context<never>()
  /** A logger that throws must not stop the machine. */
  const say = (log: Effect.Effect<void>, at: object) =>
    log.pipe(Effect.annotateLogs({ ...at }), Effect.provideContext(base), Effect.ignoreCause)
  /** Log this with what an application or the database threw. An error of Motive's
   * own, or a word such as "Conflict", stands for itself. */
  const tell = (level: "Error" | "Warn", message: string, why: unknown, at: object) =>
    say(
      Effect.flatMap(
        typeof why === "string" ? Effect.succeed(false) : report(why, message, at, level),
        (told) => (told ? Effect.void : Effect.logWithLevel(level)(message, publicPart(why))),
      ),
      at,
    )
  const lines = new Map<string, Line>()
  /** Each line that is paused, and some that no longer are. */
  const pausing = new Set<Line>()
  // A clock correction must not revive a pause that the scan has retired.
  const isPaused = (line: Line, now: number) =>
    line.failed !== undefined && line.failed.until > now && pausing.has(line)
  function lineOf(owner: Target) {
    const id = keyOf(owner)
    let line = lines.get(id)
    if (!line) {
      line = { commands: Semaphore.makeUnsafe(1), taken: 0, numbers: new Map(), followed: false }
      lines.set(id, line)
    }
    return line
  }

  /** What was saved, and what a log says about it. This leaves out the event's
   * key. Another release can take it from the data, and nobody here would know. */
  function read({ payloadJson }: DutyRow) {
    const saved = Option.getOrUndefined(readSaved(payloadJson))
    return { saved, name: record(saved?.raw) ? { event: saved.raw._tag } : {} }
  }
  /** Say once which events an interrupt has left behind. Their senders have been
   * told that they are saved. */
  function leftBehind(env: Domain, line: Line) {
    return Effect.gen(function* () {
      const left = yield* store.acceptedEvents(env.owner)
      line.told = true
      if (!left.length) return
      yield* say(Effect.logWarning("Dropped accepted events with their interrupted machine"), {
        ...env.owner,
        count: left.length,
        events: left.slice(0, 20).map((event) => read(event).name),
      })
    })
  }
  /** Apply this event, or delete it if it can never be applied. If it has to
   * stay, fail with the reason. */
  function attempt(env: Domain, line: Line, row: HeadRow, event: DutyRow): Call<void> {
    const { owner, epoch } = env
    const failed = line.failed?.id === event.id ? line.failed : undefined
    const remove = store.dropEvent({ ...owner, epoch }, event.id)
    const { saved, name } = read(event)
    const at = { ...owner, ...name }
    function drop(why: unknown) {
      const told = tell("Error", "Dropped an accepted command", why, at)
      return Effect.andThen(
        // The store can delete the event and lose its answer.
        Effect.tapError(remove, ({ phase }) => (phase === "BeforeCommit" ? Effect.void : told)),
        told,
      )
    }
    const work = Effect.gen(function* () {
      if (isTerminal(row.status)) return yield* remove
      // It is still here, so none of the attempts has saved it.
      if (failed && failed.tries >= attempts && !waits(failed.error)) return yield* drop(failed.error)
      const known = saved && (yield* Effect.exit(host.decode(env, saved.raw)))
      const cause = known && Exit.isFailure(known) ? known.cause : undefined
      const who = cause && env.used.closed()
      if (who) {
        // The cause can be a closed service, so it says nothing about the event.
        if (failed?.error._tag !== "RuntimeStopped") yield* say(Effect.logWarning(closedRead), at)
        return yield* stopped(who)
      }
      if (cause && Cause.hasInterruptsOnly(cause)) return yield* Effect.interrupt
      if (!saved || !known || Exit.isFailure(known)) {
        // The worker that took it could read it, so it belongs to another release.
        // Or the codec of this one threw, and only the log can say so.
        const thrown = cause?.reasons.filter(Cause.isDieReason) ?? []
        if (line.unread !== event.id) {
          line.unread = event.id
          yield* say(
            Effect.flatMap(report(Cause.fromReasons(thrown), unreadable, at, "Warn"), (told) =>
              told ? Effect.void : Effect.logWarning(unreadable),
            ),
            at,
          )
        }
        return yield* new Engine.CheckpointIncompatible({
          ...owner,
          seq: row.seq,
          artifact: "Event",
          phase: "BeforeCommit",
          evidence: [],
        })
      }
      const { raw, key } = saved
      // A keyless admission stays keyless. For keyed admissions the step
      // checks the original identity before the one this worker derives.
      const derived = known.value.derived
      const cmd = {
        kind: "Send" as const,
        raw,
        event: known.value.event,
        address: known.value.address,
        accepted: event.id,
        ...(key !== undefined && { key: derived ?? key }),
        ...(key !== undefined && derived !== null && key !== derived && { sentKey: key }),
      }
      const done = yield* apply(env, row, cmd).pipe(
        Effect.catchIf((error) => !stays(error), Effect.succeed),
      )
      // KeyTooLong has a kind too. Handle faults before looking at replies.
      if ("_tag" in done) return yield* done._tag === "InstanceEnded" ? remove : drop(done)
      if (done.kind === "Step") return // The step deleted the event.
      if (done.kind === "Unmade") return yield* unmade(owner.chartName)
      yield* done.kind === "NotStarted" ? drop(done.kind) : remove
    })
    // A handler can interrupt itself, for example when it waits for a queue that
    // has shut down. It would do so again each time. If the worker or a caller
    // stops this fiber, this does not run, and the event stays.
    return Effect.catchCauseIf(work, Cause.hasInterruptsOnly, () =>
      host.closed() ? Effect.interrupt : drop("Interrupted"),
    )
  }

  /** Whoever tries next has to wait, and the count belongs to one event. */
  function pause(owner: Target, line: Line, id: string | undefined, error: Engine.Fault) {
    return Effect.gen(function* () {
      const { _tag } = error
      // These end with a wake-up of their own. But if an event was tried, its
      // handler can have met a parked machine, or a chart whose registration has
      // closed, that has nothing to do with this one.
      if ((_tag === "RuntimeStopped" || _tag === "InstanceParked") && id === undefined) return
      if (_tag === "StorageError" && error.operation === "MigrationFenceActive") return
      const { failed } = line
      // An upgrade can save the machine while the worker applies an event. That is no
      // failure, so do not count or log the first time.
      const first = _tag === "StorageError" && error.operation === "StaleEpochOrSequence" ? 0 : 1
      const tries = failed && failed.id === id && failed.error._tag === _tag ? failed.tries + 1 : first
      const now = yield* Clock.currentTimeMillis
      // An empty line has nothing to try again. A pause would only hold up what comes next.
      if (!isClear(line)) {
        line.failed = { id, tries, until: now + Math.min(60_000, 100 * 2 ** tries), error }
        pausing.add(line)
      }
      yield* host.notify
      if (_tag === "RuntimeStopped") {
        // This has an entry only if something was thrown.
        if (tries === 1) yield* say(Effect.asVoid(report(error, outcomes.closed, owner, "Warn")), owner)
      } else if (_tag !== "CheckpointIncompatible") {
        if (tries === 1) yield* tell("Warn", "Cannot apply accepted events", error, owner)
      } else if (error.artifact !== "Event") yield* host.refused(error)
    })
  }

  /** Apply the first events of the line, but none after number `last`. */
  function advance(env: Domain, first: HeadRow, last = Infinity): Call<Turn> {
    const { owner } = env
    const line = lineOf(owner)
    const later = (id: string) => (line.numbers.get(id) ?? 0) > last
    let id: string | undefined
    const work = Effect.gen(function* () {
      const { taken } = line
      if (first.status === "interrupted" && !line.told) yield* leftBehind(env, line)
      const events = yield* store.acceptedEvents(owner, batch)
      if (events.length) yield* host.belowParked(owner)
      let row = first
      let whole = events.length < batch
      for (const event of events) {
        if (later(event.id)) return { row, clear: true }
        // Without its handlers, the machine takes no event. If making them needs no
        // time, take another turn with them. Otherwise only an interrupt goes on, and
        // another command waits for them itself.
        if (isIdle(env.act) && !isTerminal(row.status)) {
          yield* host.makeHandlers(owner, yield* Clock.currentTimeMillis)
          return { row, clear: host.lacks(row) }
        }
        // Start none once a registration that this turn has used is closed.
        id = undefined
        yield* env.used.open
        id = event.id
        yield* host.within(env, (env) => attempt(env, line, row, event))
        line.numbers.delete(id)
        row = defined(yield* store.head(owner), "MissingHead")
        // A newer registration takes over with the next event, or with the command
        // behind them. That takes another turn.
        if (!env.registry.serves(owner, env.act)) {
          whole = false
          break
        }
      }
      delete line.failed
      if (whole) line.cleared = taken
      return { row, clear: whole }
    })
    return Effect.gen(function* () {
      const { failed } = line
      if (isClear(line) || stands(first) || (failed?.id !== undefined && later(failed.id)))
        return { row: first, clear: true }
      if (failed && isPaused(line, yield* Clock.currentTimeMillis)) return yield* failed.error
      return yield* Effect.tapError(host.protect(owner, work), (error) => pause(owner, line, id, error))
    })
  }

  /** Run a command after the events that were taken before it. If one of these
   * has to stay, the command fails, unless it may pass that event. */
  function behind(
    owner: Target,
    cmd: Command,
    turn: (body: Body<Result | Unmade | undefined>) => Call<Result | Unmade | undefined>,
  ): Call<Result | Unmade> {
    const line = lineOf(owner)
    const last = line.taken
    return Effect.gen(function* () {
      const job = "job" in cmd ? cmd.job : undefined
      // A redrive of the parent and the events of its child would wait for each other.
      const passes = !isClear(line) && !!job && (yield* host.redriven(job))
      const own: Body<Result | Unmade> = (env, row) =>
        Effect.tap(apply(env, row, cmd), () =>
          Effect.sync(() => {
            // A machine that has ended waits for no other release.
            if (cmd.kind === "Interrupt") delete line.failed
          }),
        )
      const next = (env: Domain, row: HeadRow) =>
        Effect.catch(advance(env, row, last), (error): Call<Turn> => {
          if (!passesBy(cmd, error)) return Effect.fail(notRun(error))
          return Effect.map(store.head(owner), (head) => ({
            row: defined(head, "MissingHead"),
            clear: true,
          }))
        })
      const once = turn((env, row) =>
        Effect.flatMap(passes ? Effect.succeed({ row, clear: true }) : next(env, row), (now) =>
          now.clear ? own(env, now.row) : Effect.undefined,
        ),
      )
      const all: Call<Result | Unmade> = Effect.filterOrElse(
        once,
        (result) => result !== undefined,
        () => all,
      )
      return yield* passes ? all : line.commands.withPermits(1)(all)
    })
  }

  /** Apply the events of this machine once it is free. This does not go through
   * the scan, which can wait for another machine. The scan leaves this one alone
   * meanwhile, so do its other work in between. */
  function follow(owner: Target) {
    return Effect.flatMap(Clock.currentTimeMillis, (now) => {
      const line = lineOf(owner)
      if (line.followed || isPaused(line, now)) return Effect.void
      line.followed = true
      const work = Effect.gen(function* () {
        while (true) {
          const { row } = yield* mailbox(owner, (env, row) => advance(env, row))
          yield* host.visit(owner)
          if (isClear(line) || stands(row) || host.lacks(row)) return
        }
      })
      const fiber = work.pipe(
        // `advance` has noted its own failures.
        Effect.catch((error) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            isPaused(line, now) ? Effect.void : pause(owner, line, undefined, error),
          ),
        ),
        // The scan finds what was accepted at the last moment.
        Effect.ensuring(
          Effect.suspend(() => {
            line.followed = false
            return host.notify
          }),
        ),
        Effect.updateContext<never, never>(() => base),
      )
      return Effect.asVoid(Effect.forkIn(fiber, host.scope))
    })
  }

  return {
    behind,
    followed: (owner: Target) => lineOf(owner).followed,
    /** Whether the first event has to stay for now. Nothing that comes behind it can run. */
    paused: (owner: Target, now: number) => isPaused(lineOf(owner), now),
    /** Store an event for a machine that may be busy, and return. */
    accept: (target: Target, event: { raw: unknown; key?: string }, starts: boolean) =>
      Effect.gen(function* () {
        const id = crypto.randomUUID()
        const taken = Effect.suspend(() => {
          const line = lineOf(target)
          line.numbers.set(id, ++line.taken)
          return follow(target)
        })
        const payloadJson = json({ kind: "Discard", ...event } satisfies typeof Saved.Type)
        // The store can save the event and lose its answer.
        const refusal = yield* store
          .acceptEvent({ target, id, payloadJson, starts })
          .pipe(
            Effect.onError((cause) =>
              Option.exists(Cause.findErrorOption(cause), ({ phase }) => phase === "BeforeCommit")
                ? Effect.void
                : taken,
            ),
          )
        if (refusal) return yield* refusal
        yield* taken
      }).pipe(Effect.uninterruptible),
    /** When the first of the pauses ends. The scan has to look again by then, whatever
     * is stored: if this worker could not read a line, it can be empty, and other
     * work or the next event still waits for the end of its pause. */
    nextTry: (now: number) => {
      let next: number | undefined
      for (const line of pausing)
        if (isPaused(line, now)) next = Math.min(next ?? Infinity, line.failed!.until)
        else pausing.delete(line)
      return next
    },
    /** Follow a line that nobody follows, unless it is paused. If its machine has no
     * handlers, only start to make them. */
    resume: (row: HeadRow, now: number) =>
      Effect.gen(function* () {
        const owner = { chartName: row.chartName, instanceId: row.instanceId }
        const line = lineOf(owner)
        if (isClear(line) || line.followed || isPaused(line, now)) return
        const { taken } = line
        const [event] = yield* store.acceptedEvents(owner, 1)
        if (!event) line.cleared = taken
        else if (host.lacks(row)) yield* host.makeHandlers(owner, now)
        else
          yield* Effect.catchTag(
            Effect.andThen(host.belowParked(owner), follow(owner)),
            "InstanceParked",
            () => Effect.void,
          )
      }),
  }
})

type DatabaseService = typeof import("./StorageContract.js").IndexedDbStorageService.Service
