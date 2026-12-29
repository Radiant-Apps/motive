import { Cause, Clock, Context, Deferred, Effect, Exit, Scope } from "effect"
import type * as Engine from "./Engine.js"
import type { Chart } from "./Declaration.js"
import { ChartNotRegistered, InvalidRegistrable, RuntimeStopped } from "./Errors.js"
import { evidenceOf } from "./Evidence.js"
import { outcomes, reasonOf, report, withOriginal } from "./Original.js"
import { activation, type Activation, type Bindings, type Registration } from "./Runtime.js"
import type { Identity } from "./Snapshot.js"

/** A registration lives as long as the scope it was made in, and so do the
 * services of its handlers. Effect marks a scope as closed before it runs the
 * first finalizer. Without a scope, a registration stays open. */
export const isClosing = (reg: Registration) =>
  Context.getOrUndefined(reg.context, Scope.Scope)?.state._tag === "Closed"
/** The registrations of each chart. */
export class Registrations {
  private readonly all = new Map<string, readonly Registration[]>()
  add(reg: Registration) {
    const { name } = reg.program.chart
    const open = (this.all.get(name) ?? []).filter((other) => other !== reg && !isClosing(other))
    this.all.set(name, [...open, reg])
  }
  names() {
    return Array.from(this.all.keys())
  }
  /** The newest open one. */
  open(name: string) {
    return this.all.get(name)?.findLast((reg) => !isClosing(reg))
  }
  /** Reads still work with the last one after all have closed. */
  get(name: string) {
    return this.open(name) ?? this.all.get(name)?.at(-1)
  }
}
/** The registrations whose code one step or one piece of work uses. */
export class Used {
  private readonly all = new Map<Registration, Identity>()
  private readonly held = new Set<() => void>()
  add(who: Identity, reg: Registration) {
    if (!this.all.has(reg)) this.all.set(reg, { chartName: who.chartName, instanceId: who.instanceId })
  }
  /** The machine whose registration has closed, if there is one. */
  readonly closed = () => {
    for (const [reg, who] of this.all) if (isClosing(reg)) return who
    return
  }
  /** Fails with a failure that does not count, so that nothing acts on it. */
  readonly judge = <A, E>(exit: Exit.Exit<A, E>): Effect.Effect<Exit.Exit<A, E>, E> =>
    Exit.isFailure(exit) && this.closed() ? Effect.failCause(exit.cause) : Effect.succeed(exit)
  /** Fails if one of them has closed. Run it before their code. */
  readonly open = Effect.suspend(() => {
    const who = this.closed()
    return who ? Effect.fail(stopped(who)) : Effect.void
  })
  onEnd(release: () => void) {
    this.held.add(release)
  }
  /** The step or the work is over, so nothing of it runs any more. */
  readonly end = () => {
    for (const release of this.held) release()
    this.held.clear()
  }
}
/** What to answer when a registration has closed. The work stays saved. */
export const stopped = ({ chartName, instanceId }: Identity, cause?: Cause.Cause<unknown>) => {
  const error = new RuntimeStopped({ chartName, instanceId })
  return cause ? withOriginal(error, cause) : error
}
/** What to answer when the handlers of a machine are not made. Without a cause,
 * they are still being made. The author's own error is only for the log. */
export const unmade = (chartName: string, cause?: Cause.Cause<unknown>) =>
  new InvalidRegistrable({
    chartName,
    reason: "ActivationFailed",
    ...(cause && { evidence: evidenceOf(cause) }),
  })
/** A failure after a registration closed can come from a closed service, so it
 * does not count. A failure of the database keeps its own name. */
export const whileOpen = <A, R>(
  closed: () => Identity | undefined,
  body: Effect.Effect<A, Engine.Fault, R>,
): Effect.Effect<A, Engine.Fault, R> =>
  Effect.catchCause(body, (cause) => {
    const who = closed()
    const named = cause.reasons.some(
      (r) => Cause.isFailReason(r) && ["StorageError", "RuntimeStopped"].includes(r.error._tag),
    )
    return who && !named ? Effect.fail(stopped(who, cause)) : Effect.failCause(cause)
  })
const unbuilt: Bindings = Object.freeze({})
/** Stands for a machine without handlers. No registration of its chart is open, or
 * the newest one has not made them yet. The machine can do nothing new. */
export const idle = (reg: Registration): Activation => ({
  reg,
  scope: Scope.makeUnsafe(),
  context: reg.context,
  handlers: unbuilt,
  resources: {},
  fibers: new Map(),
  retries: new Map(),
})
export const isIdle = (act: Activation) => act.handlers === unbuilt
/** Log an event without a handler. A machine without handlers can be interrupted,
 * or its parent can leave it. It then saves every event that it emits, because
 * nobody knows yet which of them have a handler. Most often the author never gave
 * this one a handler. But a release can also have removed it. */
export const unheard = ({ chartName, instanceId }: Identity, event: string) => {
  const text =
    "This release has no handler for an event of an interrupted or cancelled machine. It is dropped."
  return Effect.ignoreCause(Effect.annotateLogs(Effect.logInfo(text), { chartName, instanceId, event }))
}

/** What one registration built for one machine. */
interface Cell {
  readonly who: Identity
  /** Which of the machines that had this address, one after the other. */
  readonly life: string | undefined
  readonly reg: Registration
  readonly load: Effect.Effect<Activation>
  /** Scopes that keep it ready for the next step. */
  readonly residents: Set<Scope.Scope>
  /** What runs with it now. */
  readonly users: Set<object>
  scope?: Scope.Closeable
  /** What `load` has made. It takes no time from then on. */
  made?: Activation
  /** Whether `load` takes long. */
  slow?: boolean
  /** Whether its machine needs it no longer. */
  released?: boolean
  /** Whether `load` has failed. What it had opened can take a while to close. */
  failed?: boolean
  /** Whether the last run of `load` has ended. One that nobody waits for any more can
   * still be going on when the next one starts. */
  over?: Deferred.Deferred<void>
}
type Run = (effect: Effect.Effect<unknown>) => unknown
class Handlers {
  private readonly cells = new Map<string, readonly Cell[]>()
  /** What each of these scopes keeps ready. */
  private readonly homes = new Map<Scope.Scope, Set<Cell>>()
  constructor(
    private readonly scope: Scope.Scope,
    private readonly run: Run,
  ) {}
  private of(who: Identity) {
    return this.cells.get(JSON.stringify([who.chartName, who.instanceId])) ?? []
  }
  private put(who: Identity, cells: readonly Cell[]) {
    const id = JSON.stringify([who.chartName, who.instanceId])
    if (cells.length) this.cells.set(id, cells)
    else this.cells.delete(id)
  }
  private leave(cell: Cell) {
    for (const resident of cell.residents) this.homes.get(resident)?.delete(cell)
    cell.residents.clear()
  }
  private forget(cell: Cell) {
    this.leave(cell)
    this.put(
      cell.who,
      this.of(cell.who).filter((other) => other !== cell),
    )
  }
  /** Take a cell out if nothing needs it, and return what is left to close. */
  private spare(cell: Cell) {
    if (cell.residents.size || cell.users.size) return
    this.forget(cell)
    return cell.scope
  }
  /** Close it beside the step or the work that ended, which may hold a transaction. */
  private closeLater(cell: Cell) {
    const scope = this.spare(cell)
    if (!scope) return
    const close = Effect.catchCause(Scope.close(scope, Exit.void), (cause) =>
      report(cause, "The handlers of an earlier registration failed to close.", cell.who, "Warn"),
    )
    this.run(Effect.forkIn(close, this.scope, { startImmediately: true, uninterruptible: true }))
  }
  find(who: Identity, match: (cell: Cell) => boolean) {
    return this.of(who).find((cell) => !cell.failed && match(cell))
  }
  /** Give nobody else what was built for a machine. Who uses it, or waits for it,
   * keeps it until then. */
  release(who: Identity, keeps: (cell: Cell) => boolean) {
    for (const cell of this.of(who)) {
      if (keeps(cell)) continue
      cell.released = true
      this.forget(cell)
      this.closeLater(cell)
    }
  }
  build(who: Identity, reg: Registration, life?: string) {
    const load: Effect.Effect<Activation> = Effect.runSync(
      Effect.cached(
        Effect.uninterruptibleMask((restore) => {
          // `cached` drops a result if the last waiter leaves right before it comes.
          if (cell.made) return Effect.succeed(cell.made)
          const scope = Scope.forkUnsafe(this.scope)
          const over = Deferred.makeUnsafe<void>()
          cell.scope = scope
          cell.over = over
          // Whoever had chosen the cell can start another run after a failed one.
          cell.failed = false
          const cells = this.of(cell.who)
          if (!cell.released && !cells.includes(cell)) this.put(cell.who, [...cells, cell])
          return restore(Effect.suspend(() => activation(reg, cell.who, scope))).pipe(
            Effect.onExit((exit) => {
              Deferred.doneUnsafe(over, Effect.void)
              // `cached` can have left this run and started another one in the same cell.
              if (cell.scope !== scope) return Scope.close(scope, exit)
              if (Exit.isSuccess(exit)) {
                cell.made = exit.value
                return Effect.void
              }
              // Nobody else gets it from now on, but `release` still has to find it.
              cell.failed = true
              const evict = Effect.sync(() => {
                if (cell.scope === scope) this.forget(cell)
              })
              return Effect.ensuring(Scope.close(scope, exit), evict)
            }),
          )
        }),
      ),
    )
    const cell: Cell = {
      who: { chartName: who.chartName, instanceId: who.instanceId },
      life,
      reg,
      load,
      residents: new Set(),
      users: new Set(),
    }
    this.put(who, [...this.of(who), cell])
    return cell
  }
  use(cell: Cell, user: object) {
    if (cell.users.has(user)) return
    cell.users.add(user)
    const leave = () => {
      cell.users.delete(user)
      this.closeLater(cell)
    }
    return leave
  }
  /** Keep a cell ready for the next step, if that step `wants` it. A newer registration
   * can have come since the cell was chosen, and nobody would look for it again. */
  reside(cell: Cell, resident: Scope.Scope, wants: () => boolean) {
    const keep = Effect.suspend(() => {
      if (!wants() || cell.residents.has(resident)) return Effect.void
      cell.residents.add(resident)
      // The engine's own scope closes all handlers anyway.
      if (resident === this.scope) return Effect.void
      const home = this.homes.get(resident)
      if (home) {
        // At once, because the resident can close before the next instruction.
        home.add(cell)
        return Effect.void
      }
      const cells = new Set([cell])
      this.homes.set(resident, cells)
      // One finalizer for all of them. A machine that never leaves memory would
      // otherwise keep one for every registration it has seen.
      return Scope.addFinalizer(
        resident,
        Effect.suspend(() => {
          this.homes.delete(resident)
          return Effect.flatMap(
            Effect.forEach(Array.from(cells), (cell) => {
              const scope = cell.residents.delete(resident) ? this.spare(cell) : undefined
              return Effect.exit(scope ? Scope.close(scope, Exit.void) : Effect.void)
            }),
            Exit.asVoidAll,
          )
        }),
      )
    })
    // An interrupt in between would leave out the finalizer.
    return Effect.uninterruptible(keep)
  }
  /** Keep no handlers ready that the next step would not use. */
  retire(newest: Registration, who?: Identity) {
    const { name } = newest.program.chart
    for (const cells of who ? [this.of(who)] : Array.from(this.cells.values()))
      for (const cell of cells) {
        if (cell.reg === newest || cell.who.chartName !== name) continue
        this.leave(cell)
        this.closeLater(cell)
      }
  }
}
/** The last time that a registration could not make the handlers of a machine. */
interface Failed {
  readonly error: InvalidRegistrable
  readonly at: number
  readonly wait: number
  /** The start of the author's error, to notice a different one. */
  readonly reason: string
}
const keyOf = (who: Identity) => JSON.stringify([who.chartName, who.instanceId])
/** For this long a caller gets the last failure, also if the next try is due. It
 * can ask only once a second whether a try that it waits for has ended. */
const tells = 2000
/** A failure is forgotten when another one comes this long after it. Work that
 * needs the handlers asks for them at least once a minute. */
const forgets = 300_000
/** The registrations of an engine, and the handlers of the machines in memory.
 * Each step and each piece of work uses the newest open registration of a chart,
 * and keeps it from its beginning to its end. */
export class Registry {
  readonly declared = new Map<string, Chart>()
  readonly charts = new Registrations()
  private readonly handlers: Handlers
  private readonly pins?: Map<string, Registration>
  /** Earlier releases that stand in for the chart, also in each step within. */
  private readonly releases?: ReadonlyMap<string, Registration>
  private readonly used?: Used
  /** Which machine has an address now, where a new one can come after a purge. */
  private readonly lives?: ReadonlyMap<string, string | undefined>
  /** The oldest failure comes first. */
  private readonly failed = new WeakMap<Registration, Map<string, Failed>>()
  constructor(
    readonly scope: Scope.Scope,
    run: Run = Effect.runFork,
  ) {
    this.handlers = new Handlers(scope, run)
  }
  protected copy(change: object): this {
    return Object.assign(Object.create(Object.getPrototypeOf(this)), this, change)
  }
  /** The registry for one step or one piece of work, which ends with `used`. One
   * turn can take several steps, so it leaves out what an earlier one has chosen. */
  track(used: Used) {
    return this.copy({ used, pins: new Map(this.releases) })
  }
  /** The same charts, except for one that an earlier release registered. */
  with(reg: Registration) {
    const { name } = reg.program.chart
    return this.copy({
      pins: new Map(this.pins).set(name, reg),
      releases: new Map(this.releases).set(name, reg),
    })
  }
  /** The same registry for work that has read which machine has this address now. What
   * was built for an earlier one goes to nobody else, also if another machine still
   * keeps it for the Resources that it used. */
  at(who: Identity, life: string | undefined) {
    this.handlers.release(who, (cell) => cell.life === life)
    return this.copy({ lives: new Map(this.lives).set(keyOf(who), life) })
  }
  /** Which machine has an address now, as far as this registry knows. */
  life(who: Identity) {
    return this.lives?.get(keyOf(who))
  }
  private built(who: Identity, match: (cell: Cell) => boolean) {
    const life = this.life(who)
    return this.handlers.find(who, (cell) => cell.life === life && match(cell))
  }
  /** Go on with handlers that the machine already has. */
  keep(who: Identity, act: Activation) {
    this.pins?.set(who.chartName, act.reg)
    this.used?.add(who, act.reg)
    const cell = this.handlers.find(who, ({ scope }) => scope === act.scope)
    if (cell && this.used) this.hold(cell, this.used)
    return this
  }
  private hold(cell: Cell, used: Used) {
    const leave = this.handlers.use(cell, used)
    if (leave) used.onEnd(leave)
  }
  /** The one place that chooses a registration. Name the machine whose code is
   * going to run, because its failure does not count after a close. */
  require(name: string, who?: Identity): Registration {
    const reg = this.pins?.get(name) ?? this.charts.get(name)
    if (!reg) throw new ChartNotRegistered({ chartName: name })
    this.pins?.set(name, reg)
    if (who) this.used?.add(who, reg)
    return reg
  }
  /** The registration that a new start or send needs. */
  open(who: Identity) {
    const reg = this.require(who.chartName)
    if (isClosing(reg)) throw stopped(who)
    return reg
  }
  /** Whether the next step of this machine uses these handlers. */
  serves(who: Identity, act: Activation) {
    const newest = this.charts.open(who.chartName)
    if (newest && (newest !== act.reg || isIdle(act))) return false
    return act.scope.state._tag !== "Closed"
  }
  /** Whether the newest open registration has made the handlers of a machine. */
  made(who: Identity) {
    const newest = this.charts.open(who.chartName)
    return !!newest && !!this.built(who, ({ reg }) => reg === newest)?.made
  }
  /** Whether an open registration still has to make the handlers of a machine. */
  lacks(who: Identity) {
    return !!this.charts.open(who.chartName) && !this.made(who)
  }
  register(reg: Registration) {
    this.charts.add(reg)
    const newest = this.charts.open(reg.program.chart.name)
    if (newest) this.handlers.retire(newest)
  }
  private find(who: Identity) {
    // A resident can stand in when all registrations are closed, but never
    // after this step has chosen a different registration for the chart.
    const pinned = this.pins?.has(who.chartName)
    const reg = this.require(who.chartName)
    const found =
      this.built(who, (other) => other.reg === reg) ??
      (!pinned && isClosing(reg) ? this.built(who, () => !this.charts.open(who.chartName)) : undefined)
    if (found) this.pins?.set(who.chartName, found.reg)
    return { reg, found }
  }
  /** Whether `get` answers without making the handlers. */
  ready(who: Identity) {
    const { reg, found } = this.find(who)
    return found ? !!found.made : isClosing(reg)
  }
  /** The machine needs no handlers but `act` any more: it has ended and owes nothing
   * that runs them, or it was purged. What is still being made for it goes to nobody
   * else, also not to a new machine with the same ID. The caller stops its own wait,
   * and the setup is interrupted once nobody waits for it. */
  release(who: Identity, act?: Activation) {
    this.handlers.release(who, (cell) => !!act && cell.scope === act.scope)
    const newest = this.charts.open(who.chartName)
    if (newest) this.failed.get(newest)?.delete(keyOf(who))
  }
  /** Ends when the try that now makes the handlers of a machine has ended. */
  tried(who: Identity) {
    const { found } = this.find(who)
    return found?.over ? Deferred.await(found.over) : Effect.never
  }
  /** The handlers of a machine. They stay ready until `resident` closes or a
   * newer registration takes over. While no registration is open, a machine in
   * memory keeps what it has, and for others this fails. */
  get(who: Identity, resident = this.scope): Effect.Effect<Activation, RuntimeStopped> {
    return Effect.suspend(() => {
      const cell = this.cell(who)
      return cell ? this.load(cell, resident) : Effect.fail(stopped(who))
    })
  }
  /** The same, but nothing if they still have to be made. This looks and takes them
   * at once. After a separate `ready`, `get` could wait for a newer registration. */
  getReady(who: Identity, resident = this.scope): Effect.Effect<Activation | undefined, RuntimeStopped> {
    return Effect.suspend((): Effect.Effect<Activation | undefined, RuntimeStopped> => {
      if (!this.ready(who)) return Effect.undefined
      const cell = this.cell(who)
      return cell ? this.load(cell, resident) : Effect.fail(stopped(who))
    })
  }
  private cell(who: Identity) {
    const { handlers } = this
    const newest = this.charts.open(who.chartName)
    if (newest) handlers.retire(newest, who)
    const { reg, found } = this.find(who)
    return found ?? (isClosing(reg) ? undefined : handlers.build(who, reg, this.life(who)))
  }
  /** Call this together with `cell`. A step holds the cell from then on, so that a
   * newer registration does not close it before the step has it. */
  private load(cell: Cell, resident: Scope.Scope): Effect.Effect<Activation, RuntimeStopped> {
    const { handlers, used } = this
    const { who } = cell
    used?.add(who, cell.reg)
    // `cell.load` can still wait for what the setup had forked.
    const load = Effect.catchCause(cell.made ? Effect.succeed(cell.made) : cell.load, (cause) =>
      isClosing(cell.reg)
        ? Effect.andThen(report(cause, outcomes.closed, cell.who, "Warn"), Effect.fail(stopped(who)))
        : Effect.failCause(cause),
    )
    const loaded = Effect.tap(load, () => this.recovered(cell))
    const wants = () => !cell.released && (this.charts.open(who.chartName) ?? cell.reg) === cell.reg
    const reside = handlers.reside(cell, resident, wants)
    // Once more after it, because an earlier run that fails takes the cell out.
    const ready = Effect.andThen(
      reside,
      Effect.tap(loaded, () => reside),
    )
    if (used) {
      this.hold(cell, used)
      return ready
    }
    return Effect.acquireUseRelease(
      Effect.sync(() => handlers.use(cell, {})!),
      () => ready,
      (leave) => Effect.sync(leave),
    )
  }
  /** Ends the pause that followed an earlier failure, whoever made the handlers. */
  private recovered({ reg, who, released }: Cell) {
    // A new machine can have this ID by now, and the pause is its own.
    if (released || !this.failed.get(reg)?.delete(keyOf(who))) return Effect.void
    const log = Effect.logInfo("The handlers of a registration are made now.")
    return Effect.ignoreCause(Effect.annotateLogs(log, { ...who }))
  }
  private failure(who: Identity) {
    const newest = this.charts.open(who.chartName)
    return newest && this.failed.get(newest)?.get(keyOf(who))
  }
  /** Until when nothing tries to make the handlers of this machine, because the
   * newest open registration could not make them. */
  rests(who: Identity) {
    const found = this.failure(who)
    return found ? found.at + found.wait : 0
  }
  /** Why a call to this machine fails now. Undefined if the call can wait for a
   * try that runs. An `impatient` caller does not wait for one that takes long. */
  refusal(who: Identity, now: number, impatient = false) {
    const found = this.failure(who)
    if (found && found.at + Math.max(found.wait, tells) > now) return found.error
    const newest = this.charts.open(who.chartName)
    const slow = impatient && this.built(who, ({ reg, made }) => reg === newest && !made)?.slow
    return slow ? unmade(who.chartName) : undefined
  }
  /** Ends once this is no longer the newest open registration of its chart. Runs
   * `slow` if that takes about 10 seconds. */
  private replaced(reg: Registration, slow: Effect.Effect<void>) {
    return Effect.gen({ self: this }, function* () {
      for (let i = 0; this.charts.open(reg.program.chart.name) === reg; i++) {
        if (i === 100) yield* slow
        yield* Effect.sleep(100)
      }
      return undefined
    })
  }
  /** The handlers of a machine, or nothing while its registration cannot make
   * them. An earlier registration does not stand in for it, because that would
   * hide a broken release. The log gets the cause, and later any other cause. */
  make(who: Identity, resident: Scope.Scope): Effect.Effect<Activation | undefined, RuntimeStopped> {
    return Effect.gen({ self: this }, function* () {
      const ready = yield* this.getReady(who, resident)
      if (ready) return ready
      const key = keyOf(who)
      const where = { chartName: who.chartName, instanceId: who.instanceId }
      const reg = this.require(who.chartName)
      const failed = this.failed.get(reg) ?? new Map<string, Failed>()
      this.failed.set(reg, failed)
      const rests = (now: number) => {
        const found = failed.get(key)
        return !!found && found.at + found.wait > now
      }
      if (rests(yield* Clock.currentTimeMillis)) return undefined
      const cell = this.cell(who)
      if (!cell) return yield* stopped(who)
      return yield* this.load(cell, resident).pipe(
        // Once its registration is no longer the newest, an Effect that never ends
        // is interrupted, and leaves no error to log. This waits until it has
        // stopped, so not while it acquires something in `Effect.acquireRelease`.
        Effect.raceFirst(
          this.replaced(
            reg,
            Effect.suspend(() => {
              // Several machines can wait for the same handlers. After a failure,
              // the log says already that this machine waits.
              const told = cell.slow || failed.has(key)
              cell.slow = true
              if (told) return Effect.void
              const text = "The handlers of a registration are not made yet. What needs them waits."
              return Effect.ignoreCause(Effect.annotateLogs(Effect.logWarning(text), where))
            }),
          ),
        ),
        // Effect skips this when the engine stops the machine.
        Effect.catchCauseIf(
          ({ reasons }) => !reasons.some(Cause.isFailReason),
          (cause) =>
            Effect.gen(function* () {
              const now = yield* Clock.currentTimeMillis
              // Somebody else waited for the same handlers and has noted it, or a new
              // machine can have this ID by now.
              if (rests(now) || cell.released) return undefined
              for (const [other, { at }] of failed) {
                if (at + forgets > now) break
                failed.delete(other)
              }
              const prior = failed.get(key)
              const wait = Math.min(10_000, prior ? prior.wait * 2 : 250)
              const reason = reasonOf(cause)
              failed.delete(key)
              failed.set(key, { error: unmade(who.chartName, cause), at: now, wait, reason })
              if (prior?.reason === reason) return undefined
              const outcome = "The handlers of a registration cannot be made. What needs them waits."
              const told = yield* report(cause, outcome, where)
              const log = Effect.annotateLogs(Effect.logError(outcome), where)
              if (!told) yield* Effect.ignoreCause(log)
              return undefined
            }),
        ),
      )
    })
  }
}
