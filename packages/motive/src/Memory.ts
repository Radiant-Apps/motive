import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  PrimaryKey,
  Queue,
  References,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from "effect"
import * as Engine from "./Engine.js"
import { Fault } from "./Engine.js"
import { PrimaryKeyAssertionTypeId } from "./Event.js"
import { evidenceOf, executionContext } from "./Evidence.js"
import { keyMismatch, malformedEvent, malformedInput } from "./Malformed.js"
import { inTimer, outcomes, publicPart, report, settled, withOriginal, workPlace } from "./Original.js"
import * as Provenance from "./Provenance.js"
import * as Recovery from "./Recovery.js"
import { afterPark, type Redrive } from "./Recovery.js"
import * as Diary from "./Diary.js"
import type { Cell, Parent } from "./Diary.js"
import { admitKey, keyRefusal } from "./KeyLimit.js"
import { readAfterTimeout, viewFrames } from "./ViewFrames.js"
import { isSurface, deliver } from "./View.js"
import * as Kernel from "./Kernel.js"
import type { Decision, Intent, Stimulus, StepMeta, Limits } from "./Decision.js"
import { isClosing, Registrations, stopped } from "./Registry.js"
import * as Runtime from "./Runtime.js"
import * as ActivityHost from "./ActivityHost.js"
import * as Ledger from "./ResourceLedger.js"
import * as Protocol from "./ResourceProtocol.js"
import * as Scheduling from "./Scheduling.js"
import * as Snapshot from "./Snapshot.js"
import * as Deadline from "./Deadline.js"
import { isChart } from "./Declaration.js"
import type { Chart } from "./Declaration.js"
import { digest, valid, child as childId } from "./Identity.js"
import { fail, isRecord, Violation } from "./Types.js"

export interface Options extends Limits {
  /** Limit the wait for a unary View read's requested position. Defaults to 30 seconds. */
  readonly readAfterTimeoutMillis?: number
  readonly timelineRetention?: number
  readonly development?: boolean
  readonly receiptLifetimeMillis?: number
  /** How many discarded sends one machine holds before it takes them. A send
   * beyond these fails with `RequestCapacityExceeded`. Defaults to 4,096, as
   * Cluster's `mailboxCapacity` does. */
  readonly mailboxCapacity?: number
}
type Call<A> = Effect.Effect<A, Fault>
/** Work that can fail and then runs again. Only then is it handed the redrive. */
type Again = (redrive?: Redrive) => Call<unknown>
// Capture an external caller before scheduling. Its stable admission ID is
// only available once the fold has produced the actual snapshot sequence.
const external = Effect.map(Provenance.CurrentCorrelation, (correlation) => ({
  _tag: "ExternalAdmission" as const,
  correlation,
}))
type Origin = Engine.Provenance | Effect.Success<typeof external>
function provenance(origin: Origin | undefined, frame: Snapshot.Frame): Engine.Provenance {
  if (!origin) return Diary.provenance(frame)
  return "correlation" in origin
    ? Provenance.attachCorrelation(Diary.provenance(frame), origin.correlation)
    : origin
}
function traced<A>(c: Cell, stimulus: string, origin: Origin | undefined, work: Call<A>): Call<A> {
  return work.pipe(
    Effect.provideService(Provenance.CurrentCorrelation, Option.none()),
    Effect.provideService(References.CurrentStackFrame, undefined),
    Effect.withSpan(
      "Statechart.execute",
      {
        attributes: {
          "motive.chart.name": c.chartName,
          "motive.instance.id": c.instanceId,
          "motive.stimulus": stimulus,
          "motive.causation.type": origin?._tag ?? "ExternalAdmission",
        },
      },
      { captureStackTrace: false },
    ),
    Effect.provideService(References.TracerSpanAnnotations, {}),
  )
}
interface Registered {
  readonly chart: Chart
  readonly instances: Map<string, Cell>
}
const refused = { outcome: "Refused" } as const
const notStarted = { outcome: "NotStarted" } as const
function terminalStatus(status: Snapshot.Status): Engine.InstanceEnded["status"] {
  switch (status) {
    case "Done":
      return "done"
    case "Error":
      return "error"
    case "Interrupted":
      return "interrupted"
    case "Cancelled":
      return "cancelled"
    case "Escalated":
      return "escalated"
    case "Running":
      return fail("InstanceMustBeTerminal")
  }
}
function ack(d: Decision): Engine.StepAck {
  if (d.outcome !== "Handled") return refused
  return Object.freeze({
    outcome: "Handled",
    position: Diary.position(d.snapshot),
    meta: d.meta,
    result: d,
  })
}
function defect(chartName: string, instanceId: string, cause: unknown) {
  const original = Cause.isCause(cause) ? cause : Cause.die(cause)
  return withOriginal(
    new Engine.StepDefect({
      chartName,
      instanceId,
      phase: "Decision",
      ...(cause instanceof Violation && { law: cause._tag }),
      evidence: evidenceOf(original),
    }),
    original,
  )
}
/** A codec or policy can throw as well as fail. Neither may reach a caller. */
function guarded(chartName: string, instanceId: string) {
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    settled(effect, { chartName, instanceId }, (cause) => Effect.fail(defect(chartName, instanceId, cause)))
}
/** The same for code whose own failures the caller already names. */
function thrown(chartName: string, instanceId: string) {
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    settled(effect, { chartName, instanceId }, (cause): Effect.Effect<never, E | Engine.StepDefect> =>
      Cause.hasDies(cause) ? Effect.fail(defect(chartName, instanceId, cause)) : Effect.failCause(cause),
    )
}
function caught(error: unknown, chartName: string, instanceId: string): Fault {
  if (Fault.is(error)) return error
  if (error instanceof Violation) {
    const args = error.context
    if (error._tag === "ChildArmingDefect" && isRecord(args) && typeof args.site === "string")
      return withOriginal(
        new Engine.ChildArmingDefect({
          chartName,
          instanceId,
          site: args.site,
          ...(typeof args.key === "string" && { key: args.key }),
          evidence: evidenceOf(args.cause),
        }),
        args.cause,
      )
    if (error._tag === "ResourceProviderUnavailable")
      return new Engine.ResourceProviderUnavailable({ chartName, instanceId, provider: error.detail })
  }
  return keyRefusal({ chartName, instanceId }, error) ?? defect(chartName, instanceId, error)
}
function attempt<A>(task: () => A, name: string, id: string): Call<A> {
  return Effect.try({ try: task, catch: (error) => caught(error, name, id) })
}
/** A private work failure must not masquerade as a caller-visible refusal.
 * Check the operation's codec when crossing out of the shared mailbox. */
function operation<E extends Fault>(schema: Schema.Schema<E>) {
  const accepts = Schema.is(schema)
  return <A>(effect: Call<A>) =>
    effect.pipe(
      Effect.tapError((error) =>
        // A key that is too long tells its caller everything.
        "instanceId" in error && error._tag !== "KeyTooLong"
          ? report(error, outcomes.refused, { chartName: error.chartName, instanceId: error.instanceId })
          : Effect.void,
      ),
      Effect.mapError((error): E => {
        if (accepts(error)) return error
        throw error
      }),
    )
}
/** What went wrong in the application's own work, if this step reports that.
 * A child has already told what went wrong in its own. */
function failureOf(s: Stimulus | undefined) {
  if (s?._tag === "Escalate") return s.cause
  if (s?._tag !== "Outcome" && s?._tag !== "Publish") return
  return Exit.isFailure(s.exit) && Cause.hasDies(s.exit.cause) ? s.exit.cause : undefined
}
/** The child whose failure this step reports. */
function childOf(c: Cell, s: Extract<Stimulus, { _tag: "ChildOutcome" }>) {
  return { chartName: c.reg.program.mounts[s.mount]!.tag, instanceId: childId(s) }
}
/** The same evidence without the child's error, which the child has logged. */
function alreadyTold({ chartName, instanceId }: Cell, cause: Cause.Cause<unknown>) {
  const told = new Engine.StepDefect({
    chartName,
    instanceId,
    phase: "Decision",
    evidence: evidenceOf(cause),
  })
  return Cause.fromReasons(
    cause.reasons.map((reason) => {
      if (Cause.isInterruptReason(reason)) return reason
      return Cause.isFailReason(reason) ? Cause.makeFailReason(told) : Cause.makeDieReason(told)
    }),
  )
}
function placeOfStimulus(c: Cell, s: Stimulus | undefined) {
  if (!s || !("mount" in s)) return {}
  return workPlace(c.reg.program, c.reg.program.mounts[s.mount]!)
}
/** Log the failure that a step delivers, if it delivers one. */
function tell(c: Cell, s: Stimulus | undefined, outcome: string) {
  const failure = failureOf(s)
  return failure
    ? Effect.asVoid(report(failure, outcome, { ...identity(c), ...placeOfStimulus(c, s) }))
    : Effect.void
}
/** Say which events an interrupt has left behind. Their senders have been told
 * that the machine has taken them. */
const leftBehind = (c: Cell, left: readonly Diary.Accepted[]) =>
  Effect.ignoreCause(
    Effect.annotateLogs(Effect.logWarning("Dropped accepted events with their interrupted machine"), {
      ...identity(c),
      count: left.length,
      events: left.slice(0, 20).map(({ event }) => ({ event })),
    }),
  )
const wasInterrupted = (c: Cell) => c.head?._tag === "Interrupted" && !c.cancelled
/** Nobody hears that this event is lost. A logger that throws must not stop the
 * events behind it. */
function dropped(at: object, error: unknown) {
  const lost = "Dropped an accepted command"
  return Effect.flatMap(report(error, lost, at), (told) =>
    told
      ? Effect.void
      : Effect.ignoreCause(Effect.annotateLogs(Effect.logError(lost, publicPart(error)), { ...at })),
  )
}
const starting = operation(Engine.StartError)
const sending = operation(Engine.SendError)
const interrupting = operation(Engine.InterruptError)
const reading = operation(Engine.SnapshotError)
const resolving = operation(Engine.ResolveError)
function protect<A>(c: Cell, task: () => Call<A>): Call<A> {
  const effect = Effect.suspend(task)
  if (!c.reg.fast) return (c.gate ??= Semaphore.makeUnsafe(1)).withPermits(1)(effect)
  // Even a primitive chart can yield between checking a receipt and folding
  // the command. Serialize that entire span. The last caller drops the gate
  // so idle roots do not each retain a mailbox.
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      c.borrowers = (c.borrowers ?? 0) + 1
      return (c.gate ??= Semaphore.makeUnsafe(1))
    }),
    (gate) => gate.withPermits(1)(effect),
    () =>
      Effect.sync(() => {
        if (--c.borrowers! === 0) c.gate = undefined
      }),
  )
}
function identity(c: Cell) {
  return Object.freeze({ chartName: c.chartName, instanceId: c.instanceId })
}
/** The step has parked its machine for this failure itself. A handler can fail
 * with the same kind of error, which it got from another machine. */
function recorded(c: Cell, cause: Cause.Cause<unknown>) {
  return c.park?.refusal !== undefined && c.park.refusal === Cause.squash(cause)
}
function isCurrent(c: Cell, m: Snapshot.Member) {
  return !c.park && owned(c, m)
}
function owned(c: Cell, m: Snapshot.Member) {
  const active = c.head?.work[m.mount]?.rows[Snapshot.slot(m.key)]
  return (
    !c.cancelled &&
    active?.ref === m.ref &&
    active.attempt === m.attempt &&
    active.status === m.status &&
    active.delivery?.delivery === m.delivery?.delivery
  )
}
function birthDigest(input: unknown) {
  return input === undefined ? "" : digest(Protocol.canonical(input))
}
/** Own the encoded tree before decoding. No shared mutable leaves, accessors
 * or class instances in retained wire data. Undefined is valid for Void. */
function encoded(value: unknown): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value
  if (Array.isArray(value)) return Object.freeze(value.map(encoded))
  if (typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    return fail("EncodedDataRequired")
  const copy: Record<string, unknown> = Object.create(null)
  for (const key of Object.keys(value)) copy[key] = encoded(Reflect.get(value, key))
  return Object.freeze(copy)
}
function codec(s: Schema.Constraint) {
  return Schema.make<Schema.Codec<unknown, unknown, Runtime.Services, Runtime.Services>>(s.ast)
}
function resolveTimer(
  a: Runtime.Activation,
  tag: string,
  args: { readonly provenance: Engine.Provenance },
  clock: "relative" | "absolute",
  now: number,
): Effect.Effect<number> {
  const f: unknown = a.handlers.timers?.[tag]
  const result =
    typeof f === "function"
      ? Runtime.call(f as Runtime.Handler, args, executionContext(a.context, args.provenance))
      : Effect.succeed(f)
  return Effect.map(Effect.orDie(result), (when) => Deadline.resolve(now, when as Deadline.When, clock))
}
export function make(scope: Scope.Scope, options: Options = {}): Engine.Driver & Engine.Ops {
  return makeRuntime(scope, options).driver
}

// Kept behind the package boundary. Conformance can submit a previously
// captured firing through the same serialized path as the deadline worker.
export function makeRuntime(scope: Scope.Scope, options: Options = {}) {
  const charts = new Map<string, Registered>()
  const registrations = new Registrations()
  const timeout = readAfterTimeout(options.readAfterTimeoutMillis)
  const retention = options.timelineRetention ?? 100
  if (!Number.isSafeInteger(retention) || retention < 0) fail("InvalidTimelineRetention")
  if (
    options.receiptLifetimeMillis !== undefined &&
    (!Number.isSafeInteger(options.receiptLifetimeMillis) || options.receiptLifetimeMillis < 0)
  )
    fail("InvalidReceiptLifetime")
  const mailboxCapacity = options.mailboxCapacity ?? 4096
  if (!Number.isSafeInteger(mailboxCapacity) || mailboxCapacity < 1) fail("InvalidMailboxCapacity")
  let book: Protocol.LedgerTable = Object.freeze({})
  const get = (name: string, id: string) => charts.get(name)?.instances.get(id)
  // Only instances with a subscriber need to be revisited when another
  // instance changes a delegated grant. A ledger is not a synthetic step.
  const watched = new Set<Cell>()
  let revision = 0
  function ledger(snapshot: Snapshot.Frame): Engine.Ledger {
    const providers = snapshot.program.providers.flatMap((i) => {
      const p = book[Protocol.providerId(snapshot, snapshot.program.mounts[i]!)]
      return p ? [p] : []
    })
    return Object.freeze({ snapshot, providers: Object.freeze(providers), revision })
  }
  function ended(row: Engine.Ledger) {
    return (
      row.snapshot._tag !== "Running" &&
      row.providers.every((p) => !p.ledger.entries.length && !Object.keys(p.retention).length)
    )
  }
  function announce(owner: Cell, previous: Protocol.LedgerTable) {
    if (previous !== book) revision++
    for (const c of watched) {
      if (
        c !== owner &&
        (previous === book ||
          !c.reg.program.providers.some((i) => {
            const key = Protocol.providerId(c, c.reg.program.mounts[i]!)
            return previous[key] !== book[key]
          }))
      )
        continue
      const row = ledger(c.head!)
      const end = ended(row)
      for (const q of c.ledgerListeners ?? []) {
        Queue.offerUnsafe(q, row)
        if (end) Queue.endUnsafe(q)
      }
    }
  }
  function observeLedger(name: string, id: string): Stream.Stream<Engine.Ledger, Engine.SnapshotError> {
    return Stream.callback<Engine.Ledger, Engine.SnapshotError>(
      (q) =>
        Effect.suspend<void, Engine.SnapshotError, Scope.Scope>(() => {
          const c = get(name, id)
          if (!c?.head)
            return Effect.fail(new Engine.InstanceNotStarted({ chartName: name, instanceId: id }))
          if (c.park)
            return Effect.fail(
              new Engine.InstanceParked({
                chartName: name,
                instanceId: id,
                incidentId: c.park!.incident.incidentId,
              }),
            )
          const row = ledger(c.head)
          Queue.offerUnsafe(q, row)
          if (ended(row)) {
            Queue.endUnsafe(q)
            return Effect.void
          }
          ;(c.ledgerListeners ??= new Set()).add(q)
          watched.add(c)
          return Effect.addFinalizer(() =>
            Effect.sync(() => {
              c.ledgerListeners!.delete(q)
              if (!c.ledgerListeners!.size) watched.delete(c)
            }),
          )
        }),
      // Ledger reads have no resume cursor. Keep the latest values for a
      // slow observer, including the final ledger after all cleanup.
      { bufferSize: Diary.observationCapacity, strategy: "sliding" },
    )
  }
  const recovery = Recovery.make(scope, get, (name, id) => interrupt(name, id, true), restart)
  const expiry = new Map<string, Effect.Effect<void>>()
  // Released grants whose cleanup is unfinished, by provider and grant.
  const owed = new Map<string, Map<string, Protocol.Coordinate & ActivityHost.Holder>>()
  /** The workers of Activities whose result waits for its step. A redrive must not
   * run their handlers again. */
  const returned = new WeakSet<Fiber.Fiber<unknown, unknown>>()
  let latch = Deferred.makeUnsafe<void>()
  function freed() {
    const waiting = latch
    latch = Deferred.makeUnsafe<void>()
    Deferred.doneUnsafe(waiting, Effect.void)
  }
  const occupied = (claims: readonly Protocol.Claim[]) =>
    Effect.sync(() =>
      claims.flatMap((c) => {
        const held = [...(owed.get(c.provider)?.values() ?? [])]
        if (Scheduling.vacant(book[c.provider]!.ledger, c.id, held)) return []
        return held.map(({ provider, chartName, instanceId }) => ({ provider, chartName, instanceId }))
      }),
    )
  function alarm() {
    const signal = Deferred.await(latch)
    return (duration: number) => signal.pipe(Effect.timeoutOrElse({ duration, orElse: () => Effect.void }))
  }
  function pin(...cells: (Cell | undefined)[]) {
    const pinned = new Set(cells.filter((c): c is Cell => !!c?.act))
    for (const c of pinned) c.pins = (c.pins ?? 0) + 1
    return Effect.gen(function* () {
      for (const c of pinned) {
        if (--c.pins! || !c.act || !c.head || c.head._tag === "Running") continue
        const act = c.act
        delete c.act
        yield* Effect.forkIn(Scope.close(act.scope, Diary.success), scope)
      }
    })
  }
  /** A machine keeps the registration it started with. Nothing is saved that
   * another one could take over. */
  const serving = (name: string, id: string) => get(name, id)?.reg ?? registrations.get(name)
  function required(name: string): Runtime.Registration {
    const reg = registrations.get(name)
    if (!reg) throw new Engine.ChartNotRegistered({ chartName: name })
    return reg
  }
  function claim(chart: Chart) {
    if (!isChart(chart)) throw new Engine.InvalidRegistrable({ chartName: "", reason: "UnrecognizedChart" })
    const previous = charts.get(chart.name)
    if (previous && previous.chart !== chart)
      throw new Engine.ChartRegistrationConflict({ chartName: chart.name })
    if (previous) return previous
    const item: Registered = { chart, instances: new Map() }
    charts.set(chart.name, item)
    return item
  }
  function obtain(name: string, id: string, parent?: Parent): Cell {
    const reg = required(name)
    const instances = charts.get(name)!.instances
    if (!parent && (!valid(id, 255) || id.startsWith("child-")))
      throw new Engine.InvalidStatechartIdentity({ chartName: name, instanceId: id })
    const existing = instances.get(id)
    if (existing) return existing
    const cell: Cell = {
      chartName: name,
      instanceId: id,
      reg,
      ...(parent && { parent, birth: Deferred.makeUnsafe<Snapshot.Frame, Fault>() }),
    }
    instances.set(id, cell)
    return cell
  }
  // An unborn root is only a rendezvous for racing admissions. Every caller
  // that can become its first writer holds a reference through the decision.
  // On rollback the next independent start must see the latest registration.
  function withCell<A>(
    name: string,
    id: string,
    childAllowed: boolean,
    use: (c: Cell) => Call<A>,
  ): Call<A> {
    return Effect.suspend(() => {
      if (!childAllowed && (!valid(id, 255) || id.startsWith("child-")))
        return Effect.fail(new Engine.InvalidStatechartIdentity({ chartName: name, instanceId: id }))
      const live = get(name, id)
      if (live?.head || live?.parent) return use(live)
      return Effect.acquireUseRelease(
        attempt(
          () => {
            const c = get(name, id) ?? obtain(name, id)
            c.starters = (c.starters ?? 0) + 1
            return c
          },
          name,
          id,
        ),
        use,
        leave,
      )
    })
  }
  const leave = (c: Cell) =>
    Effect.sync(() => {
      if (--c.starters! === 0 && !c.head && !c.parent && !c.park)
        charts.get(c.chartName)!.instances.delete(c.instanceId)
    })
  function parkedAt({ chartName, instanceId, park }: Cell) {
    return new Engine.InstanceParked({ chartName, instanceId, incidentId: park!.incident.incidentId })
  }
  function accessible(c: Cell, allowEnded = false, duringRedrive = false) {
    const root = Recovery.rootOf(c)
    if (root.park && !(duringRedrive && root.park.resolving)) throw parkedAt(root)
    if (!allowEnded && (c.cancelled || (c.head && c.head._tag !== "Running")))
      throw new Engine.InstanceEnded({
        chartName: c.chartName,
        instanceId: c.instanceId,
        status: c.cancelled ? "cancelled" : terminalStatus(c.head!._tag),
      })
  }
  function bindings(p: Protocol.Provider) {
    const provider = get(p.chartName, p.instanceId)?.act
    return provider ?? fail("ResourceProviderUnavailable", p.id)
  }
  function activate(c: Cell): Call<Runtime.Activation> {
    if (c.act) return Effect.succeed(c.act)
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const owned = Scope.forkUnsafe(scope)
        const result = yield* Effect.exit(restore(Runtime.activation(c.reg, identity(c), owned)))
        if (Exit.isFailure(result)) {
          yield* Scope.close(owned, result)
          const error = withOriginal(
            new Engine.InvalidRegistrable({
              chartName: c.chartName,
              reason: "ActivationFailed",
              evidence: evidenceOf(result.cause),
            }),
            result.cause,
          )
          // The error does not name the machine. A child's parent reports it.
          if (!c.parent) yield* report(error, outcomes.refused, identity(c))
          return yield* error
        }
        c.act = result.value
        return result.value
      }),
    )
  }
  function park(
    c: Cell,
    cause: Cause.Cause<unknown>,
    stimulus: Stimulus,
    replay: Again = (redrive) => submit(c, stimulus, undefined, redrive),
    child?: Snapshot.Identity,
    redrive?: Redrive,
  ): Effect.Effect<void> {
    return Effect.gen(function* () {
      if (c.cancelled) return
      if (c.parent && c.head?._tag === "Running") {
        const step: Stimulus = {
          _tag: "Escalate",
          cause: Cause.hasDies(cause) ? cause : withOriginal(Cause.die(Cause.squash(cause)), cause),
        }
        const escalate: Again = (redrive) => submit(c, step, undefined, redrive)
        const escalation = yield* Effect.exit(escalate(redrive))
        if (Exit.isSuccess(escalation)) return
        // The parent parks, but it is this child that must escalate again on
        // redrive. The parent may accept an event of the same name.
        return yield* park(c.parent.owner, escalation.cause, step, escalate, undefined, redrive)
      }
      yield* recovery.failed(c, stimulus._tag, cause, replay, placeOfStimulus(c, stimulus), child)
    })
  }
  function supervised(
    c: Cell,
    effect: Call<unknown>,
    stimulus: Stimulus,
    replay: Again | undefined,
  ): Effect.Effect<void> {
    return Effect.matchCauseEffect(effect, {
      onSuccess: () => Effect.void,
      onFailure: (cause) => {
        // Without a replay this is an Activity, which a parked machine starts again. Record
        // any other work, also if it fails after something else has parked the machine.
        const known = replay ? recorded(c, cause) : c.park
        if (known || Cause.hasInterruptsOnly(cause)) return Effect.void
        return park(c, cause, stimulus, replay ?? (() => Effect.void))
      },
    })
  }
  const abandonment = (provider: string, member: Snapshot.Member) =>
    JSON.stringify([provider, member.ref, member.attempt])
  function host(
    c: Cell,
    member: Snapshot.Member,
    meta: StepMeta,
    provenance: Engine.Provenance,
    redrive?: Redrive,
  ): Runtime.Host {
    const act = c.act!
    const mount = c.reg.program.mounts[member.mount]!
    return {
      act,
      member,
      scope,
      meta,
      provenance,
      mount,
      providers: () => book,
      bindings,
      abandon: (provider, args) =>
        recovery.reserve(
          c,
          {
            owner: identity(c),
            kind: "Abandon",
            source: "Step",
            seq: c.head?.seq ?? meta.seq,
            actionIndex: -1,
            destination: abandonment(provider.id, member),
          },
          () => Effect.orDie(ActivityHost.hook(bindings(provider), provider, "abandon", args)),
          pin(c, get(provider.chartName, provider.instanceId)),
          true,
        ).launch,
      // An Activity stops when its machine parks, and runs again after that. A
      // child has ended and cannot, so what its retry policy answers must stand.
      current: () => (mount.site.kind === "Child" ? owned : isCurrent)(c, member),
      submit: (s) => {
        const step = (redrive?: Redrive) => submit(c, s, provenance, redrive)
        const worker = act.fibers.get(member.ref)
        const result = mount.site.kind === "Activity" && "finish" in s
        // A redrive that already runs this Activity again has another worker here.
        if (worker && result && owned(c, member)) returned.add(worker)
        return Effect.catchCause(step(redrive), (cause) => {
          // Parking stopped an Activity that reports something, and a redrive runs it
          // again. A result has to join the incident, or nobody would learn of it.
          const over = Cause.hasInterruptsOnly(cause) || recorded(c, cause) || (c.park && !result)
          // The incident has any other result now. Keep its mark, because a redrive can
          // be on its way to this Activity.
          if (worker && (over || s._tag === "Publish")) returned.delete(worker)
          if (over) return Effect.failCause(cause)
          // The rule that should have handled this failure failed too. Tell both.
          const handler = failureOf(s)
          if (handler)
            withOriginal(cause, Cause.fromReasons([Cause.makeDieReason(handler), ...cause.reasons]))
          // Until commit the host owns the preparation and abandons it on
          // exit. Replay must start a fresh delivery after that finalizer,
          // never resubmit its keys. The incident already owns this failure.
          const again = s._tag === "Publish" ? () => Effect.void : step
          // The incident or the parent has the failure of a result or a child now. Stop
          // the worker, which would otherwise report it again.
          return Effect.andThen(
            park(c, cause, s, again, undefined, redrive),
            result || c.parent ? Effect.interrupt : Effect.failCause(cause),
          )
        })
      },
    }
  }
  function prepare(c: Cell, d: Decision, provenance: Engine.Provenance): Call<Decision> {
    return Effect.gen(function* () {
      if (!d.plan.length) return d
      const deadlines = new Map<string, number>()
      for (const item of d.plan) {
        if (item._tag === "Start") {
          const member = item.member,
            m = c.reg.program.mounts[member.mount]!
          if (m.site.kind === "Child" && member.status === "Running")
            yield* attempt(() => required(m.tag), c.chartName, c.instanceId)
          if (m.site.kind === "Timer" && member.status === "Running") {
            const a = Deadline.args(c.reg.program, member, d.meta)
            const deadline = yield* resolveTimer(
              c.act!,
              m.tag,
              { ...a, provenance },
              m.site.clock,
              d.meta.receivedAt,
            ).pipe(inTimer(c, m.tag, a))
            deadlines.set(member.ref, deadline)
          }
        } else if (item._tag === "Settle" && item.operation._tag === "Acknowledge") {
          const schema = item.provider.resource.evidence!
          const encoded = yield* Runtime.capture(
            Schema.encodeUnknownEffect(codec(schema))(item.operation.evidence),
            bindings(item.provider).context,
          ).pipe(Effect.mapError((e) => defect(c.chartName, c.instanceId, e)))
          Protocol.canonical(encoded)
        } else if (item._tag === "Expiry") {
          const { provider, retention } = item
          const timer = provider.resource.expiration!
          const a = bindings(provider)
          const args = Deadline.expiration(a.reg.program, provider, retention, d.meta)
          const when = yield* resolveTimer(
            a,
            timer.tag,
            { ...args, provenance },
            timer.clock,
            d.meta.receivedAt,
          ).pipe(inTimer(c, timer.tag, args))
          deadlines.set(retention.generation, when)
        }
      }
      return Deadline.stamp(d, deadlines)
    })
  }
  function parentResult(
    c: Cell,
    frame: Snapshot.Frame,
    origin: Engine.Provenance,
    redrive: Redrive | undefined,
  ): Call<void> {
    return Effect.gen(function* () {
      if (!c.parent || frame._tag === "Running" || frame._tag === "Cancelled") return
      const { owner, member } = c.parent
      yield* afterPark(owner, redrive)
      if (!owned(owner, member)) return
      const site = owner.reg.program.mounts[member.mount]!.site
      if (site.kind !== "Child") return yield* Effect.die("Missing child contract")
      const target = site.spec,
        source = c.reg.program.chart.spec
      const transform = (a: Schema.Constraint, b: Schema.Constraint, v: unknown) =>
        Effect.gen(function* () {
          const encoded = yield* Runtime.capture(Schema.encodeUnknownEffect(codec(a))(v), c.reg.context)
          return yield* Runtime.capture(Schema.decodeUnknownEffect(codec(b))(encoded), owner.reg.context)
        })
      const cause = frame.cause
      let outcome: Exit.Exit<unknown, unknown>
      if (frame._tag === "Done") {
        const value = yield* Effect.exit(transform(source.output, target.output, frame.value))
        if (Exit.isFailure(value)) return yield* defect(owner.chartName, owner.instanceId, value.cause)
        outcome = Exit.succeed(value.value)
      } else if (cause && !Cause.hasDies(cause)) {
        const reasons: Array<Cause.Reason<unknown>> = []
        for (const r of cause.reasons) {
          if (!Cause.isFailReason(r)) {
            reasons.push(r)
            continue
          }
          const result = yield* Effect.exit(transform(source.error, target.error, r.error))
          if (Exit.isFailure(result)) return yield* defect(owner.chartName, owner.instanceId, result.cause)
          reasons.push(Cause.makeFailReason(result.value))
        }
        outcome = Exit.failCause(Cause.fromReasons(reasons))
      } else outcome = Exit.failCause(cause ?? Cause.die({ _tag: "ChildInterruptedWithoutCancellation" }))
      const h = host(
        owner,
        member,
        {
          seq: member.revision,
          receivedAt: owner.time ?? 0,
          instanceId: owner.instanceId,
          messageId: member.ref,
        },
        origin,
        redrive,
      )
      const through = c.parent.sent ?? 0
      if (yield* ActivityHost.retryChild(h, outcome, through)) return
      owner.act!.retries.delete(member.ref)
      yield* submit(owner, { ...member, _tag: "ChildOutcome", through, exit: outcome }, origin, redrive)
    })
  }
  function birthChild(
    c: Cell,
    m: Snapshot.Member,
    provenance: Engine.Provenance,
    redrive: Redrive | undefined,
  ): Call<void> {
    return Effect.gen(function* () {
      if (!owned(c, m)) return
      const name = c.reg.program.mounts[m.mount]!.tag
      const target = obtain(name, childId(m), { owner: c, member: m })
      if (target.head) return
      const start = yield* Effect.exit(
        // The parent can leave the state while this waits for its turn.
        whenOpen(target, redrive, () =>
          owned(c, m) ? birth(target, m.input, birthDigest(m.input), provenance) : Effect.interrupt,
        ),
      )
      if (target.birth) {
        Deferred.doneUnsafe(
          target.birth,
          Exit.isFailure(start) ? Effect.failCause(start.cause) : Effect.succeed(target.head!),
        )
        delete target.birth
      }
      if (Exit.isFailure(start) && owned(c, m)) {
        yield* report(start.cause, outcomes.ended, identity(target))
        yield* submit(
          c,
          { ...m, _tag: "ChildOutcome", through: 0, exit: Exit.die(start.cause) },
          provenance,
          redrive,
        )
      }
    })
  }
  /** The step that a timer or a scheduled retry takes once it is due. */
  function due(m: Snapshot.Member): Stimulus {
    return { ...m, _tag: m.status === "Retrying" ? "Retry" : "Timer" }
  }
  function fire(c: Cell, m: Snapshot.Member, origin?: Engine.Provenance, redrive?: Redrive) {
    return submit(c, due(m), origin, redrive)
  }
  /** A sleep can end a moment early, so sleep for what is left. The kernel would
   * let a timer ring too early. It refuses to expire a retained Resource before
   * its deadline, and nothing would try that again. */
  function sleepUntil(deadline: number) {
    return Effect.gen(function* () {
      let left: number
      while ((left = deadline - (yield* Clock.currentTimeMillis)) > 0) yield* Effect.sleep(left)
    })
  }
  function timer(
    c: Cell,
    m: Snapshot.Member,
    origin: Engine.Provenance,
    redrive: Redrive | undefined,
  ): Call<void> {
    return Effect.gen(function* () {
      yield* sleepUntil(m.deadline!)
      yield* afterPark(c, redrive)
      if (owned(c, m)) yield* fire(c, m, origin, redrive)
    })
  }
  function spawn(
    c: Cell,
    m: Snapshot.Member,
    meta: StepMeta,
    origin: Engine.Provenance,
    prior?: Fiber.Fiber<unknown, unknown>,
    /** The first run of this same grant, which parking stopped. */
    first?: Fiber.Fiber<unknown, unknown>,
  ) {
    const act = c.act!
    const mount = c.reg.program.mounts[m.mount]!
    const child =
      m.status === "Running" && mount.site.kind === "Child"
        ? obtain(mount.tag, childId(m), { owner: c, member: m })
        : undefined
    const waits = m.status === "Retrying" || mount.site.kind === "Timer"
    const work: Again = (redrive) =>
      Effect.gen(function* () {
        if (prior) yield* Fiber.await(prior)
        yield* afterPark(c, redrive)
        // During a redrive the machine is still parked, so ask only whether it needs this.
        if (!owned(c, m)) return
        if (waits) yield* timer(c, m, origin, redrive)
        else if (mount.site.kind === "Child") yield* birthChild(c, m, origin, redrive)
        else {
          // A replay reuses the same preparation identity. Its earlier
          // cleanup must finish before the replacement stages fresh material.
          if (first)
            for (const { provider } of Object.values(m.bindings ?? {}))
              yield* recovery.awaitLane(c, abandonment(provider, m))
          yield* ActivityHost.vacancy(c, m, book, occupied, alarm)
          // The root can park while this waits for its slot.
          yield* afterPark(c)
          if (isCurrent(c, m)) yield* ActivityHost.run(host(c, m, meta, origin))
        }
      })
    return Effect.gen(function* () {
      const replay = m.status === "Running" && mount.site.kind === "Activity" ? undefined : work
      const release = pin(
        c,
        ...Object.values(m.bindings ?? {}).map((b) => {
          const provider = book[b.provider]
          return provider && get(provider.chartName, provider.instanceId)
        }),
      )
      const task = supervised(
        c,
        work(),
        waits ? due(m) : { ...m, _tag: "ChildOutcome", through: 0, exit: Exit.die("WorkerFailed") },
        replay,
      ).pipe(Effect.interruptible)
      const f = yield* Effect.forkIn(
        (first ? Effect.andThen(ActivityHost.after(first), task) : task).pipe(Effect.ensuring(release)),
        act.scope,
        // Install the finalizer even if the owner exits before the first scheduler turn.
        { uninterruptible: true },
      )
      act.fibers.set(m.ref, f)
      f.addObserver(() => {
        if (child?.birth && !child.head) Deferred.doneUnsafe(child.birth, Effect.interrupt)
        if (act.fibers.get(m.ref) === f) act.fibers.delete(m.ref)
      })
    })
  }
  function stop(c: Cell, m: Snapshot.Member, caller: number, origin: Engine.Provenance): Call<void> {
    const live = c.head && Snapshot.member(c.head, m.mount, m.key)
    if (!live || live.ref !== m.ref || live.status === "Settled") c.act?.retries.delete(m.ref)
    const f = c.act?.fibers.get(m.ref)
    if (f && f.id !== caller) f.interruptUnsafe()
    const mount = c.reg.program.mounts[m.mount]!
    if (mount.site.kind !== "Child") return Effect.void
    const target = get(mount.tag, childId(m))
    if (!target) return Effect.void
    if (!target.head) {
      target.cancelled = true
      if (target.birth)
        Deferred.doneUnsafe(
          target.birth,
          Effect.fail(
            new Engine.InstanceEnded({
              chartName: target.chartName,
              instanceId: target.instanceId,
              status: "cancelled",
            }),
          ),
        )
      delete target.birth
      return Effect.void
    }
    if (target.head._tag !== "Running") return Effect.void
    target.cancelled = true
    return Effect.asVoid(submit(target, { _tag: "Cancel" }, origin, undefined))
  }

  function duty(
    c: Cell,
    d: Decision,
    item: Intent,
    index: number,
    provenance: Engine.Provenance,
    redrive: Redrive | undefined,
  ): Call<void> {
    const commit = Protocol.commit(c, d.meta.seq, index)
    if (item._tag === "Release")
      return ActivityHost.hook(bindings(item.provider), item.provider, "releaseGrant", {
        ...item.acquisition,
        provenance,
        disposition: item.disposition,
        commit,
      }).pipe(
        Effect.orDie,
        Effect.andThen(
          Effect.sync(() => {
            const cleanup = owed.get(item.provider.id)
            cleanup?.delete(item.acquisition.grant.id)
            if (!cleanup?.size) owed.delete(item.provider.id)
            freed()
          }),
        ),
      )
    if (item._tag === "Settle")
      return Effect.asVoid(
        Effect.orDie(
          ActivityHost.hook(bindings(item.provider), item.provider, "settle", {
            ...item.operation,
            provenance,
            commit,
          }),
        ),
      )
    if (item._tag === "Wake") {
      const owner = get(item.target.chartName, item.target.instanceId)
      if (!owner) return Effect.void
      return Effect.asVoid(
        submit(
          owner,
          { ...item.target, _tag: "Ready", ...(item.refusal && { refusal: item.refusal }) },
          provenance,
          redrive,
        ),
      )
    }
    if (item._tag === "Expiry")
      return Effect.gen(function* () {
        const p = item.provider
        const target = get(p.chartName, p.instanceId)
        if (!target) return
        const key = item.retention.key
        const deadline = book[p.id]?.retention[item.retention.keyId]?.deadline
        if (deadline === undefined) return
        yield* sleepUntil(deadline)
        yield* submit(
          target,
          {
            _tag: "Expire",
            provider: p.id,
            key,
            generation: item.retention.generation,
          },
          provenance,
          redrive,
        )
      })
    if (item._tag === "Emit" && c.act) {
      const f = Runtime.destination(c.act.handlers.emits, item.address)
      if (f)
        return Effect.asVoid(
          Effect.orDie(
            Runtime.call(
              f,
              {
                event: item.event,
                origin: item.origin,
                stamp: commit,
                idempotencyKey: digest(commit.id),
                provenance,
                redelivery: redrive?.reclaimed ? "reclaimed" : redrive ? "redriven" : "fresh",
              },
              executionContext(c.act.context, provenance),
            ),
          ),
        )
    }
    return Effect.void
  }
  function forward(
    c: Cell,
    origin: Engine.Provenance,
    task: Call<void>,
    redrive: Redrive | undefined,
  ): Call<void> {
    const parent = c.parent!.owner
    if (!parent.parent) return task
    // Incompatible child results escalate at the receiving intermediate
    // instance. The grandparent can supervise the resulting defect.
    return Effect.catchCause(task, (cause) =>
      Effect.asVoid(submit(parent, { _tag: "Escalate", cause: Cause.die(cause) }, origin, redrive)),
    )
  }
  function sendToChild(
    c: Cell,
    item: Extract<Intent, { _tag: "Send" }>,
    origin: Engine.Provenance,
    redrive: Redrive | undefined,
  ): Call<void> {
    return Effect.gen(function* () {
      const m = item.member
      if (!owned(c, m)) return
      const name = c.reg.program.mounts[m.mount]!.tag
      yield* birthChild(c, m, origin, redrive)
      const child = get(name, childId(m))
      if (child?.head?._tag === "Running" && owned(c, m))
        yield* submit(child, { _tag: "Event", event: item.event, address: item.address }, origin, redrive)
    })
  }
  function enact(
    c: Cell,
    d: Decision,
    source: Stimulus | undefined,
    original: Engine.Provenance,
  ): Call<void> {
    return Effect.gen(function* () {
      if (c.act?.retries.size) {
        const alive = new Set(
          [...d.snapshot.activities, ...d.snapshot.children]
            .filter((m) => m.status !== "Settled")
            .map((m) => m.ref),
        )
        for (const ref of c.act.retries.keys()) if (!alive.has(ref)) c.act.retries.delete(ref)
      }
      const caller = yield* Effect.withFiberSucceed((f) => f.id)
      const prior = new Map<string, Fiber.Fiber<unknown, unknown>>()
      const key = (m: Snapshot.Member) => m.mount + ":" + Snapshot.slot(m.key)
      // Reserve the entire commit before a child exit can fail. Run stops
      // inline so a replacement cannot race cancellation. A failed stop
      // parks the root and leaves every reserved successor behind its gate.
      const stops: Call<void>[] = []
      const actions: Effect.Effect<void>[] = []
      const owner = identity(c)
      const intent = (actionIndex: number) =>
        Provenance.inheritCorrelation(
          Object.freeze({ _tag: "CommittedIntent", owner, seq: d.meta.seq, actionIndex }),
          original,
        )
      const enqueue = (
        actionIndex: number,
        destination: string,
        kind: string,
        run: Again,
        ordered = false,
        provider?: Protocol.Provider,
        delivered?: () => boolean,
      ) => {
        const task = recovery.reserve(
          c,
          { owner, actionIndex, seq: d.meta.seq, destination, kind, source: source ? "Step" : "Boot" },
          run,
          pin(c, provider && get(provider.chartName, provider.instanceId)),
          ordered,
          delivered,
        )
        if (kind === "Stop") stops.push(task.run)
        else actions.push(task.launch)
        return task
      }
      const parent = c.parent
      const subscriptions = parent?.owner.reg.program.mounts[parent.member.mount]!.subscriptions

      for (const [index, item] of d.plan.entries()) {
        const origin = intent(index)
        if (item._tag === "Stop") {
          const m = item.member
          const f = c.act?.fibers.get(m.ref)
          if (f) prior.set(key(m), f)
          if (c.reg.program.mounts[m.mount]!.site.kind === "Child")
            enqueue(index, "stop/" + childId(m), "Stop", () => stop(c, m, caller, origin))
          else stops.push(Effect.suspend(() => stop(c, m, caller, origin)))
        } else if (item._tag === "Start") {
          actions.push(spawn(c, item.member, d.meta, origin, prior.get(key(item.member))))
        } else if (item._tag === "Settle" && item.operation._tag === "Publish") {
          if (source?._tag !== "Publish") return fail("MissingPublication", c.chartName)
          const { provider, path, keyId } = item.operation
          const ack = {
            ...source,
            _tag: "Published" as const,
            confirmation: { provider, path, keyId: keyId! },
          }
          let settled = false
          enqueue(
            index,
            JSON.stringify([provider, path]),
            "Publish",
            (redrive) =>
              Effect.gen(function* () {
                if (!settled) {
                  yield* duty(c, d, item, index, origin, redrive)
                  settled = true
                }
                yield* submit(c, ack, origin, redrive)
              }),
            false,
            item.provider,
            () => settled,
          )
        } else if (item._tag === "Send") {
          enqueue(
            index,
            "send/" + item.member.ref,
            "Send",
            (redrive) => sendToChild(c, item, origin, redrive),
            true,
          )
        } else if (item._tag === "Emit") {
          if (c.act && Runtime.destination(c.act.handlers.emits, item.address))
            enqueue(
              index,
              "emit/" + item.address,
              "Emit",
              (redrive) => duty(c, d, item, index, origin, redrive),
              true,
            )
          if (parent && subscriptions?.includes(item.address)) {
            // Allocate once when reserving the committed duty. A redrive
            // reuses this number, as does every attempt to deliver it.
            const n = (parent.sent ?? 0) + 1
            parent.sent = n
            enqueue(
              index,
              "parent",
              "ChildEmit",
              (redrive) =>
                forward(
                  c,
                  origin,
                  Effect.gen(function* () {
                    if (!owned(parent.owner, parent.member)) return
                    yield* submit(
                      parent.owner,
                      { ...parent.member, _tag: "ChildEmit", n, address: item.address, event: item.event },
                      origin,
                      redrive,
                    )
                  }),
                  redrive,
                ),
              true,
            )
          }
        } else if (item._tag === "Expiry") {
          const key = JSON.stringify([item.provider.id, item.retention.keyId])
          const { cancel } = enqueue(
            index,
            key,
            item._tag,
            (redrive) =>
              duty(c, d, item, index, origin, redrive).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    if (expiry.get(key) === cancel) expiry.delete(key)
                  }),
                ),
              ),
            false,
            item.provider,
          )
          expiry.set(key, cancel)
        } else {
          const provider = "provider" in item ? item.provider : undefined
          if (item._tag === "Settle" && item.operation._tag !== "Expire" && item.operation.keyId) {
            const k = JSON.stringify([item.provider.id, item.operation.keyId])
            const cancel = expiry.get(k)
            if (cancel) {
              expiry.delete(k)
              actions.push(cancel)
            }
          }
          const kind = item._tag === "Settle" ? item.operation._tag : item._tag
          const holder =
            item._tag === "Release" ? c.act?.fibers.get(item.acquisition.grant.arming) : undefined
          const run: Again = (redrive) => duty(c, d, item, index, origin, redrive)
          enqueue(
            index,
            provider?.id ?? "wake",
            kind,
            holder ? (redrive) => Effect.andThen(Fiber.await(holder), run(redrive)) : run,
            false,
            provider,
          )
        }
      }
      if (parent && d.snapshot._tag !== "Running" && d.snapshot._tag !== "Cancelled") {
        const origin = intent(d.plan.length)
        enqueue(
          d.plan.length,
          "parent",
          "ChildOutcome",
          (redrive) => forward(c, origin, parentResult(c, d.snapshot, origin, redrive), redrive),
          true,
        )
      }
      for (const stop of stops) yield* stop
      for (const action of actions) yield* action
    }).pipe(Effect.ensuring(pin(c)))
  }
  // External policies may need services. Suspend before changing the book,
  // evaluate once for this proposal, then replay the pure fold with the answer.
  class Ask {
    constructor(
      readonly key: string,
      readonly run: Call<boolean | string>,
    ) {}
  }
  interface Answers {
    readonly values: Map<string, boolean | string>
    readonly encodings?: Map<string, Map<unknown, string>>
  }
  function keyEncoder(
    c: Cell,
    answers: Answers,
    validating = false,
  ): NonNullable<Protocol.Options["keyIdentity"]> {
    // The replay starts from exactly the same head and provider book. Use
    // traversal order to avoid depending on native identity or serialization.
    let ordinal = 0
    if (!validating) answers.encodings?.clear()
    return (resource, value, provider) => {
      if (Protocol.nativeKey(resource)) return Protocol.canonical(value)
      // Validation walks the prepared frame in its own order, including
      // retained claims. Reuse the final fold's answers by provider and key.
      const key = (validating ? "validate/" : "key/") + ordinal++
      let encoded = provider === undefined ? undefined : answers.encodings?.get(provider)
      const known = (validating ? encoded?.get(value) : undefined) ?? answers.values.get(key)
      if (typeof known === "string") {
        if (answers.encodings && provider !== undefined) {
          if (!encoded) answers.encodings.set(provider, (encoded = new Map()))
          encoded.set(value, known)
        }
        return known
      }
      throw new Ask(
        key,
        Runtime.encodeKey(
          resource,
          value,
          provider && book[provider] ? bindings(book[provider]).context : (c.act?.context ?? c.reg.context),
        ).pipe(guarded(c.chartName, c.instanceId)),
      )
    }
  }
  function authorizer(c: Cell, answers: Answers): NonNullable<Protocol.Options["authorize"]> {
    return (p, claimant, use, binding, claim) => {
      const target = binding.foreign
      if (!target) return false
      const registration = serving(target.chartName, target.instanceId)
      const mount = registration?.program.mounts[target.mount]
      if (
        !registration ||
        !mount ||
        mount.site.kind !== "Provider" ||
        mount.site.source !== use.source ||
        Protocol.providerId(target, mount) !== binding.provider ||
        (p && p.mount !== target.mount)
      )
        return false
      const policy = registration.ledger.authorized.get(target.mount)
      const handler = Runtime.handler(policy, claim ? "input" : "output")
      if (!handler) return false
      const key = JSON.stringify([
        binding.provider,
        claimant.ref,
        claimant.attempt,
        use.direction,
        claim?.id,
      ])
      const answer = answers.values.get(key)
      if (typeof answer === "boolean") return answer
      const consumerRoot = c.head?.ancestry[0] ?? c.parent?.owner.head?.ancestry[0] ?? identity(c)
      const args = Object.freeze({
        provider: target,
        consumerRoot,
        claimant,
        ...(claim && {
          key: claim.key,
          permits: claim.permits,
          ...(claim.serviceClass !== undefined && { serviceClass: claim.serviceClass }),
        }),
      })
      throw new Ask(
        key,
        Runtime.call(handler, args, registration.context).pipe(
          guarded(c.chartName, c.instanceId),
          Effect.filterOrFail(
            (value) => typeof value === "boolean",
            () => defect(c.chartName, c.instanceId, new Violation("ResourcePolicyMustReturnBoolean")),
          ),
        ),
      )
    }
  }
  function kernelOptions(c: Cell, now: number, messageId?: string, answers?: Answers): Kernel.Options {
    const parent = c.parent
    const optionsForStep: Kernel.Options = {
      now,
      instanceId: c.instanceId,
      trace: options.trace ?? false,
      beginOnArm: true,
      maximumDynamicOccurrencesPerInstance: options.maximumDynamicOccurrencesPerInstance ?? 4096,
      ...(messageId !== undefined && { messageId }),
      ...(c.reg.program.mounts.length && { book }),
      ...(answers && { authorize: authorizer(c, answers), keyIdentity: keyEncoder(c, answers) }),
      ...(c.delegations && { delegations: c.delegations }),
      ...(parent &&
        !c.head && {
          depth: parent.member.depth ?? 0,
          ancestors: parent.owner.head!.ancestry,
          delegations: parent.member.bindings ?? {},
        }),
    }
    return optionsForStep
  }
  function fold(
    c: Cell,
    stimulus: Stimulus | undefined,
    input: unknown,
    now: number,
    messageId?: string,
    answers?: Answers,
    origin?: Origin,
  ) {
    const p = c.reg.program
    const settings = {
      ...kernelOptions(c, now, messageId, answers),
      ...(origin && !("correlation" in origin) && { provenance: origin }),
    }
    return stimulus ? Kernel.step(p, c.head!, stimulus, settings) : Kernel.boot(p, input, settings)
  }
  type Admission = Diary.Keyed | { readonly digest: string; readonly key?: never }
  function commit(c: Cell, d: Decision, raw: unknown, origin: Engine.Provenance, admission?: Admission) {
    const result = c.reg.program.mounts.length
      ? Object.freeze({ ...d, book: d.snapshot.facets.providers })
      : d
    // Never yield between installing the new head and its lost-reply evidence.
    if (admission) {
      if (admission.key === undefined) c.digest = admission.digest
      else if (result.outcome === "Handled")
        Diary.remember(c, admission, d.snapshot, d.meta.receivedAt, options.receiptLifetimeMillis)
    }
    Diary.commit(c, d, raw, retention, origin)
    return result
  }
  function publish(
    c: Cell,
    d: Decision,
    source: Stimulus | undefined,
    raw: unknown,
    origin: Engine.Provenance,
    admission?: Admission,
  ): Call<Decision> {
    // The book and the head change without a yield. Workers only see committed
    // results, and no handler runs inside a pure decision.
    if (!d.committed) return Effect.succeed(d)
    if (
      !c.parent &&
      d.snapshot._tag === "Escalated" &&
      d.snapshot.cause &&
      Cause.hasDies(d.snapshot.cause) &&
      source &&
      source._tag !== "Escalate"
    ) {
      const child = source._tag === "ChildOutcome" ? childOf(c, source) : undefined
      const cause = child ? alreadyTold(c, d.snapshot.cause) : d.snapshot.cause
      // Redriving the same stimulus must not enqueue a second copy of itself.
      if (c.park) return Effect.fail(defect(c.chartName, c.instanceId, cause))
      return Effect.andThen(park(c, cause, source, undefined, child), () => {
        const gate = c.park!
        const { incidentId } = gate.incident
        gate.refusal = new Engine.InstanceParked({ ...identity(c), incidentId })
        return Effect.fail(gate.refusal)
      })
    }
    const previous = book
    if (c.reg.program.mounts.length) book = d.book
    for (const item of d.plan) {
      if (item._tag !== "Release") continue
      const { id: provider, ledger } = item.provider
      const { chartName, instanceId } = c
      const grant = ledger.entries.find((e) => e.id === item.acquisition.grant.id)!
      let cleanup = owed.get(provider)
      if (!cleanup) owed.set(provider, (cleanup = new Map()))
      cleanup.set(grant.id, { ...grant, provider, chartName, instanceId })
    }
    const result = commit(c, d, raw, origin, admission)
    announce(c, previous)
    const told = tell(c, source, d.snapshot._tag === "Escalated" ? outcomes.ended : outcomes.handled)
    if (!d.plan.length && d.snapshot._tag === "Running") return Effect.as(told, result)
    return Effect.as(Effect.uninterruptible(Effect.andThen(told, enact(c, d, source, origin))), result)
  }
  function resolveInputs<A>(c: Cell, answers: Answers | undefined, decide: () => A): Call<A> {
    if (!answers) return attempt(decide, c.chartName, c.instanceId)
    return Effect.catchIf(
      Effect.try({
        try: decide,
        catch: (error) => (error instanceof Ask ? error : caught(error, c.chartName, c.instanceId)),
      }),
      (error): error is Ask => error instanceof Ask,
      (request) => {
        return Effect.flatMap(request.run, (value) => {
          answers.values.set(request.key, value)
          return resolveInputs(c, answers, decide)
        })
      },
    )
  }
  function apply(
    c: Cell,
    s: Stimulus | undefined,
    input: unknown,
    raw: unknown,
    origin: Origin | undefined,
    admission?: Admission,
  ): Call<Decision> {
    return traced(
      c,
      s?._tag ?? "Start",
      origin,
      execute(c, s, input, raw, origin, admission).pipe(
        Effect.tap((d) =>
          d.committed ? Effect.annotateCurrentSpan("motive.step.seq", d.meta.seq) : Effect.void,
        ),
      ),
    )
  }
  function execute(
    c: Cell,
    s: Stimulus | undefined,
    input: unknown,
    raw: unknown,
    origin: Origin | undefined,
    admission?: Admission,
  ): Call<Decision> {
    const messageId = admission?.key === undefined ? undefined : admission.index
    if (c.reg.fast)
      return Effect.clockWith((clock) =>
        attempt(
          () => {
            const d = fold(c, s, input, clock.currentTimeMillisUnsafe(), messageId)
            if (d.committed) {
              if (options.development) Snapshot.validate(c.reg.program, d.snapshot)
              commit(c, d, raw, provenance(origin, d.snapshot), admission)
              if (c.ledgerListeners?.size) announce(c, book)
            }
            return d
          },
          c.chartName,
          c.instanceId,
        ).pipe(
          Effect.tap((d) =>
            c.parent && d.committed && d.snapshot._tag !== "Running"
              ? enact(c, d, s, provenance(origin, d.snapshot))
              : Effect.void,
          ),
        ),
      )
    return Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const previous = book
      const p = c.reg.program
      const answers: Answers | undefined =
        p.requirements.length || p.providers.length
          ? { values: new Map(), ...(options.development && { encodings: new Map() }) }
          : undefined
      const d = yield* resolveInputs(c, answers, () => fold(c, s, input, now, messageId, answers, origin))
      // The machine can move on while a failure waits for its turn.
      if (!d.committed) return yield* Effect.as(tell(c, s, outcomes.late), d)
      const cause = provenance(origin, d.snapshot)
      const prepared = yield* Effect.exit(prepare(c, d, cause))
      if (Exit.isFailure(prepared)) {
        const failure = Cause.squash(prepared.cause)
        return yield* Fault.is(failure) ? failure : defect(c.chartName, c.instanceId, prepared.cause)
      }
      if (options.development)
        yield* resolveInputs(c, answers, () =>
          Snapshot.validate(
            p,
            prepared.value.snapshot,
            answers && { keyIdentity: keyEncoder(c, answers, true) },
          ),
        )
      if (book !== previous && c.reg.program.mounts.length)
        return yield* execute(c, s, input, raw, origin, admission)
      return yield* publish(c, prepared.value, s, raw, cause, admission)
    })
  }
  function submit(
    c: Cell,
    s: Stimulus,
    origin: Engine.Provenance | undefined,
    redrive: Redrive | undefined,
  ): Call<Decision> {
    const step = () =>
      apply(c, s, undefined, s._tag === "Progress" && s.event ? s.event : { _tag: s._tag }, origin)
    // A machine that stops its child holds its own mailbox until the child has
    // ended. An operator's interrupt needs that mailbox.
    if (s._tag === "Cancel") return protect(c, step)
    const turn = whenOpen(c, redrive, step)
    // The events that this machine has taken come first, also before its timers and
    // before what its own work reports. But they can wait for this redrive, or one
    // of them can be the reason for this Escalate.
    if (redrive || s._tag === "Escalate") return turn
    return Effect.suspend(() => {
      const last = c.line?.at(-1)
      return last ? Effect.andThen(untilClosed(Deferred.await(last.taken)), turn) : turn
    })
  }
  /** Wait for something that never comes once the engine closes. Work that cannot be
   * interrupted, such as the cleanup of a handler or the result of an Activity, can
   * be what waits. Fork the wait, so that closing the engine ends it before it waits
   * for that work. */
  function untilClosed<A>(wait: Effect.Effect<A>): Effect.Effect<A> {
    return Effect.flatMap(Effect.forkIn(wait, scope), Fiber.join)
  }
  /** Take a step once no incident holds this family up. */
  function whenOpen<A extends object>(c: Cell, redrive: Redrive | undefined, step: () => Call<A>): Call<A> {
    // The root can park while this waits for its turn, so look once it has it.
    // Then wait outside the mailbox, because an operator's interrupt needs it.
    const turn = protect<A | undefined>(c, () =>
      Recovery.blockedBy(c, redrive) ? Effect.undefined : step(),
    )
    return Effect.filterOrElse(
      turn,
      (taken) => taken !== undefined,
      () => Effect.andThen(untilClosed(afterPark(c, redrive)), () => whenOpen(c, redrive, step)),
    )
  }
  function birth(c: Cell, input: unknown, digest: string, origin: Origin): Call<Engine.StartAck> {
    if (c.head) {
      if (c.digest !== undefined && digest !== c.digest)
        return Effect.fail(new Engine.InputMismatch({ chartName: c.chartName, instanceId: c.instanceId }))
      return Effect.succeed({ outcome: "AlreadyStarted", position: Diary.position(c.head) })
    }
    if (!c.parent && c.reg.program.requirements.length && !c.delegations) {
      return Effect.flatMap(
        attempt(
          () => Ledger.close(identity(c), c.reg.program.requirements, c.reg.ledger.destinations),
          c.chartName,
          c.instanceId,
        ),
        (bindings) => {
          if (!bindings)
            return Effect.fail(
              new Engine.ResourceRequirementsNotClosed({
                chartName: c.chartName,
                instanceId: c.instanceId,
                requirements: c.reg.program.requirements.map(
                  ({ source, direction, slot, path, candidatePaths, reason }) => ({
                    resource: source.tag,
                    direction,
                    path,
                    candidatePaths,
                    reason,
                    ...(slot !== undefined && { slot }),
                  }),
                ),
              }),
            )
          c.delegations = bindings
          return Effect.onExit(birth(c, input, digest, origin), () =>
            Effect.sync(() => {
              delete c.delegations
            }),
          )
        },
      )
    }
    const start = () =>
      Effect.map(apply(c, undefined, input, { _tag: "Start" }, origin, { digest }), (d) => {
        return { outcome: "Started" as const, position: Diary.position(d.snapshot) }
      })
    if (c.reg.fast) return start()
    return Effect.flatMap(activate(c), start).pipe(
      Effect.onExit((result) => {
        if (c.head || !c.act) return Effect.void
        const act = c.act
        delete c.act
        return Scope.close(act.scope, result)
      }),
    )
  }
  function start(
    name: string,
    id: string,
    origin: Origin,
    input?: Engine.StartInput,
  ): Call<Engine.StartAck> {
    return withCell(name, id, false, (c) => {
      const begin = protect(c, () => {
        // Nothing is saved here, so no later registration could take a machine
        // over. What runs goes on, and only a new start or send is refused.
        if (isClosing(c.reg)) return Effect.fail(stopped(c))
        if (c.park)
          return Effect.fail(
            new Engine.InstanceParked({
              chartName: name,
              instanceId: id,
              incidentId: c.park!.incident.incidentId,
            }),
          )
        const schema = c.reg.program.chart.input
        if (!schema) {
          if (input !== undefined)
            return Effect.fail(new Engine.MalformedInput({ chartName: name, instanceId: id }))
          return birth(c, undefined, "", origin)
        }
        if (!input || input._tag !== "Input")
          return Effect.fail(new Engine.MalformedInput({ chartName: name, instanceId: id }))
        return Effect.flatMap(
          Effect.try({
            try: () => encoded(input.input),
            catch: () => new Engine.MalformedInput({ chartName: name, instanceId: id }),
          }),
          (data) => {
            const key = birthDigest(data)
            // A retry of the same encoded input can outlive its decoder.
            if (c.head && c.digest === key) return birth(c, undefined, key, origin)
            return Runtime.capture(Schema.decodeUnknownEffect(codec(schema))(data), c.reg.context).pipe(
              Effect.mapError((error) =>
                malformedInput({ chartName: name, instanceId: id }, schema, error),
              ),
              thrown(name, id),
              Effect.flatMap((value) => birth(c, value, key, origin)),
            )
          },
        )
      })
      return c.line ? Effect.andThen(behind(c), begin) : begin
    })
  }
  function accept(
    c: Cell,
    event: unknown,
    address: string,
    raw: unknown,
    origin: Origin,
    admission?: Diary.Keyed,
    /** Nobody waits for the answer, so a decision that fails parks the machine. */
    turn?: { decided: boolean },
  ): Call<Engine.SendAck> {
    const stimulus = { _tag: "Event" as const, address, event }
    const decide = () => {
      const step = apply(c, stimulus, undefined, raw, origin, admission)
      return admission && options.receiptLifetimeMillis !== undefined
        ? Effect.ensuring(
            step,
            Effect.suspend(() => (c.receipts ? Diary.sweep(c.receipts, scope) : Effect.void)),
          )
        : step
    }
    // A failure can also come after something else has parked the machine. Then
    // it joins the incident that is open.
    const failed = (cause: Cause.Cause<unknown>) =>
      !turn?.decided || recorded(c, cause) || Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : park(c, cause, stimulus, () => protect(c, decide))
    const work = (stopped?: Engine.InstanceParked) =>
      protect<Engine.SendAck>(c, () =>
        Effect.gen(function* () {
          // The receipt is committed even when delivery of a later duty parks us.
          if (admission && c.receipts) {
            const now = yield* Clock.currentTimeMillis
            const retained = yield* attempt(
              () => Diary.lookupReceipt(c, admission, now),
              c.chartName,
              c.instanceId,
            )
            if (retained) return retained
          }
          if (stopped) return yield* stopped
          yield* attempt(() => accessible(c), c.chartName, c.instanceId)
          if (!c.head) {
            if (c.reg.program.chart.input) return notStarted
            yield* birth(c, undefined, "", origin)
            yield* attempt(() => accessible(c), c.chartName, c.instanceId)
          }
          if (turn) turn.decided = true
          // Park a root before the next send can run. A child escalates by a step
          // of its own, which needs the mailbox this send still holds.
          const step = decide()
          return ack(yield* c.parent ? step : Effect.onError(step, failed))
        }),
      )
    const done = turn || !c.line ? work() : Effect.flatMap(behind(c), work)
    return c.parent ? Effect.onError(done, failed) : done
  }
  /** Wait until the machine has taken the events it accepted before this call. If
   * it parks before that, return the error. A command must not pass those events. */
  function behind(c: Cell): Effect.Effect<Engine.InstanceParked | undefined> {
    const last = c.line?.at(-1)
    const root = Recovery.rootOf(c)
    const wait: Effect.Effect<Engine.InstanceParked | undefined> = Effect.suspend(() => {
      if (!last || !c.line?.includes(last)) return Effect.undefined
      if (root.park) return Effect.succeed(parkedAt(root))
      const parking = Deferred.await((root.parking ??= Deferred.makeUnsafe<void>()))
      return Effect.andThen(Effect.raceFirst(Deferred.await(last.taken), parking), wait)
    })
    return untilClosed(wait)
  }
  /** Take the accepted events in order. They stay while the root is parked, and go
   * if somebody interrupts the machine. */
  function follow(c: Cell, line: Diary.Accepted[]) {
    return Effect.gen(function* () {
      for (let item = line[0]; item; item = line[0]) {
        yield* afterPark(c)
        if (wasInterrupted(c)) {
          const left = line.splice(0)
          yield* leftBehind(c, left)
          for (const { taken } of left) Deferred.doneUnsafe(taken, Effect.void)
          break
        }
        if (yield* item.run) continue
        line.shift()
        Deferred.doneUnsafe(item.taken, Effect.void)
      }
      delete c.line
    }).pipe(Effect.ensuring(leave(c)))
  }
  /** Accept an event for later. Its sender hears only what is known by now. */
  function enqueue(
    c: Cell,
    admission: Diary.Keyed | undefined,
    event: string,
    run: Effect.Effect<boolean>,
  ): Call<void> {
    return Effect.uninterruptible(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const line = yield* attempt(
          () => {
            if (admission && c.receipts && Diary.lookupReceipt(c, admission, now)) return
            accessible(c, false, true)
            const { chartName, instanceId } = c
            if (!c.head && c.reg.program.chart.input)
              throw new Engine.InstanceNotStarted({ chartName, instanceId })
            if (c.line && c.line.length >= mailboxCapacity)
              throw new Engine.RequestCapacityExceeded({ chartName, instanceId, capacity: mailboxCapacity })
            const item = { run, event, taken: Deferred.makeUnsafe<void>() }
            if (c.line) return void c.line.push(item)
            c.starters = (c.starters ?? 0) + 1
            return (c.line = [item])
          },
          c.chartName,
          c.instanceId,
        )
        if (line) yield* Effect.forkIn(follow(c, line), scope)
      }),
    )
  }
  function send(
    name: string,
    id: string,
    raw: unknown,
    options: Engine.DiscardSendOptions,
  ): Effect.Effect<void, Engine.SendError>
  function send(
    name: string,
    id: string,
    raw: unknown,
    options?: Engine.SendOptions,
  ): Effect.Effect<Engine.SendAck, Engine.SendError>
  function send(
    name: string,
    id: string,
    input: unknown,
    sendOptions?: Engine.SendOptions | Engine.DiscardSendOptions,
  ): Effect.Effect<Engine.SendAck | void, Engine.SendError> {
    return sending(
      Effect.gen(function* () {
        const reg = yield* attempt(() => serving(name, id) ?? required(name), name, id)
        if (isClosing(reg)) return yield* stopped({ chartName: name, instanceId: id })
        const raw = yield* Effect.try({
          try: () => encoded(input),
          catch: () => new Engine.MalformedEvent({ chartName: name, instanceId: id }),
        })
        if (!isRecord(raw) || typeof raw._tag !== "string")
          return yield* new Engine.MalformedEvent({ chartName: name, instanceId: id })
        const address = raw._tag
        const schema = reg.program.events[address]
        if (!schema)
          return yield* new Engine.EventTagMustBelongToChartAlphabet({
            chartName: name,
            instanceId: id,
            address,
          })
        const rawId = isRecord(input) ? input[Engine.EventPrimaryKeyTypeId] : undefined
        if (rawId !== undefined && typeof rawId !== "string")
          return yield* new Engine.MalformedEvent({ chartName: name, instanceId: id })
        if (sendOptions?.messageId !== undefined && rawId !== undefined && sendOptions.messageId !== rawId)
          return yield* keyMismatch({ chartName: name, instanceId: id }, address)
        const given = sendOptions?.messageId ?? rawId
        const assertion = isRecord(input) ? input[PrimaryKeyAssertionTypeId] : undefined
        if (assertion !== undefined && assertion !== null && typeof assertion !== "string")
          return yield* new Engine.MalformedEvent({ chartName: name, instanceId: id })
        const payload = address.includes("/") ? { ...raw, _tag: address.split("/").at(-1) } : raw
        // These are the services of the registration, not of the caller. So this
        // code can throw here after it has worked for the caller.
        const { event, keyed, derived } = yield* Effect.suspend(() => reg.decoders[address]!(payload)).pipe(
          Effect.map((event) => {
            const keyed = PrimaryKey.isPrimaryKey(event)
            return { event, keyed, derived: keyed ? PrimaryKey.value(event) : null }
          }),
          (decoding) =>
            settled(decoding, { chartName: name, instanceId: id, address }, (cause) =>
              Effect.fail(
                Cause.hasDies(cause)
                  ? defect(name, id, cause)
                  : malformedEvent({ chartName: name, instanceId: id }, address, cause),
              ),
            ),
        )
        if (keyed && typeof derived !== "string")
          return yield* new Engine.MalformedEvent({ chartName: name, instanceId: id })
        if (assertion !== undefined && derived !== assertion)
          return yield* keyMismatch({ chartName: name, instanceId: id }, address)
        if (derived !== null && given !== undefined && derived !== given)
          return yield* keyMismatch({ chartName: name, instanceId: id }, address)
        const key = derived ?? given
        yield* admitKey({ chartName: name, instanceId: id }, "MessageId", key, address)
        const origin = yield* external
        const admission =
          key === undefined
            ? undefined
            : {
                key,
                address,
                index: digest(JSON.stringify(["Command/v1", address, key])),
                digest: digest(Protocol.canonical(raw)),
              }
        if (!sendOptions?.discard)
          return yield* withCell(name, id, true, (c) => accept(c, event, address, raw, origin, admission))
        if (scope.state._tag === "Closed") return yield* Effect.interrupt
        // The event runs in its sender's context.
        const context = yield* Effect.context<never>()
        return yield* withCell(name, id, true, (c) =>
          enqueue(
            c,
            admission,
            address,
            Effect.suspend(() => {
              const turn = { decided: false }
              return accept(c, event, address, raw, origin, admission, turn).pipe(
                Effect.as(false),
                Effect.catchCause((cause) => {
                  // A decision that failed has parked the machine, or ended the child.
                  if (turn.decided || Cause.hasInterruptsOnly(cause)) return Effect.succeed(false)
                  const error = Cause.squash(cause)
                  // A handler can also have met another machine that is parked.
                  const root = Recovery.rootOf(c)
                  if (
                    error instanceof Engine.InstanceParked &&
                    error.chartName === root.chartName &&
                    error.instanceId === root.instanceId
                  )
                    return Effect.succeed(true)
                  if (wasInterrupted(c)) return Effect.succeed(true)
                  if (c.cancelled || (c.head && c.head._tag !== "Running")) return Effect.succeed(false)
                  return Effect.as(dropped({ ...identity(c), event: address }, error), false)
                }),
              )
            }).pipe(Effect.provideContext(context)),
          ),
        )
      }),
    )
  }
  function interrupt(name: string, id: string, operator = false): Call<Snapshot.Frame> {
    return Effect.flatMap(external, (origin) =>
      withCell(name, id, false, (c) => {
        const stop = protect(c, () => {
          if (c.park && !operator)
            return Effect.fail(
              new Engine.InstanceParked({
                chartName: name,
                instanceId: id,
                incidentId: c.park!.incident.incidentId,
              }),
            )
          if (!c.head)
            return traced(
              c,
              "Interrupt",
              origin,
              Effect.clockWith((clock) => {
                c.head = new Snapshot.Frame(
                  c.reg.program,
                  c.instanceId,
                  1,
                  Object.freeze([]),
                  Object.freeze({}),
                  Snapshot.empty,
                  "Interrupted",
                )
                c.time = clock.currentTimeMillisUnsafe()
                c.event = { _tag: "Interrupt" }
                c.provenance = provenance(origin, c.head)
                return Effect.as(Effect.annotateCurrentSpan("motive.step.seq", 1), c.head)
              }),
            )
          if (c.head._tag !== "Running") return Effect.succeed(c.head)
          return apply(c, { _tag: "Interrupt" }, undefined, { _tag: "Interrupt" }, origin).pipe(
            Effect.onError((cause) => park(c, cause, { _tag: "Interrupt" })),
            Effect.map((d) => d.snapshot),
          )
        })
        return c.line && !operator ? Effect.andThen(behind(c), stop) : stop
      }),
    )
  }

  const changes: Engine.Driver["changes"] = (name, id, opts) =>
    Diary.changes(() => get(name, id), name, id, opts?.after?.seq)
  const views =
    (limit?: number): Engine.Driver["observeView"] =>
    (surface, id, view, opts) => {
      if (!isSurface(surface))
        return Stream.fail(new Engine.UnknownView({ chartName: "", instanceId: id, view }))
      const name = surface.chart.name
      if (!Object.hasOwn(surface.viewIds, view) || charts.get(name)?.chart !== surface.chart)
        return Stream.fail(new Engine.UnknownView({ chartName: name, instanceId: id, view }))
      const frames = Stream.map(changes(name, id), ({ snapshot }) => snapshot)
      return viewFrames(frames, { chartName: name, instanceId: id }, opts?.after, limit).pipe(
        Stream.mapEffect((snapshot) =>
          Runtime.capture(deliver(surface, view, snapshot), get(name, id)!.reg.context).pipe(
            Effect.map((value) => Object.freeze({ position: Diary.position(snapshot), value })),
          ),
        ),
        Stream.changesWith((l, r) => Protocol.same(l.value, r.value)),
      )
    }
  /** Give an Activity that parking stopped its next delivery and a new worker.
   * One that has returned, or that started later, waits and goes on by itself. */
  function restart(
    c: Cell,
    stopped: Fiber.Fiber<unknown, unknown>,
    m: Snapshot.Member,
    redrive: Redrive | undefined,
  ): Call<void> {
    return Effect.gen(function* () {
      if (returned.has(stopped)) return
      const saved = Snapshot.member(c.head!, m.mount, m.key)
      const worker = c.act?.fibers.get(m.ref)
      // The redrive can have ended it, and an earlier one can have started it again.
      if (!saved?.delivery || !owned(c, { ...m, delivery: saved.delivery })) return
      if (worker && worker !== stopped) return
      const packet = { ...saved.delivery, _tag: "Begin" as const, delivery: saved.delivery.delivery + 1 }
      const result = yield* submit(c, { ...saved, _tag: "Progress", packet }, undefined, redrive)
      const current = Snapshot.member(result.snapshot, saved.mount, saved.key)
      if (current && result.committed && owned(c, current))
        yield* Effect.uninterruptible(
          spawn(c, current, result.meta, Diary.provenance(result.snapshot), undefined, stopped),
        )
    })
  }
  const driver: Engine.Driver & Engine.Ops = {
    declare: (chart) =>
      operation(Engine.DeclareError)(
        attempt(
          () => {
            claim(chart)
          },
          chart?.name,
          "",
        ),
      ),
    register: (descriptor: unknown) =>
      Effect.try({
        try: () => {
          if (!Runtime.isRegistration(descriptor))
            throw new Engine.InvalidRegistrable({
              chartName: isChart(descriptor) ? descriptor.name : "",
              reason: isChart(descriptor) ? "MissingBindings" : "UnrecognizedRegistration",
            })
          const chart = descriptor.program.chart
          claim(chart)
          registrations.add(descriptor)
        },
        catch: (cause) =>
          cause instanceof Engine.InvalidRegistrable || cause instanceof Engine.ChartRegistrationConflict
            ? cause
            : withOriginal(
                new Engine.InvalidRegistrable({
                  chartName: Runtime.isRegistration(descriptor) ? descriptor.program.chart.name : "",
                  reason: "InvalidBindings",
                  ...(cause instanceof Violation && { law: cause._tag }),
                  evidence: evidenceOf(cause),
                }),
                cause,
              ),
      }).pipe(
        Effect.tapError((error) =>
          report(error, "The state machine could not be registered.", { chartName: error.chartName }),
        ),
      ),
    start: (name, id, input) =>
      starting(Effect.flatMap(external, (origin) => start(name, id, origin, input))),
    send,
    changes,
    interrupt: (name, id) => interrupting(interrupt(name, id)),
    observeView: views(),
    readView: (surface, id, view, opts) =>
      Effect.flatMap(Stream.runHead(views(timeout)(surface, id, view, opts)), (head) =>
        Effect.mapError(
          Effect.fromOption(head),
          () => new Engine.PositionMismatch({ chartName: surface.chart.name, instanceId: id }),
        ),
      ),
    snapshot: (name, id) =>
      reading(
        Effect.suspend(() => {
          const c = get(name, id)
          return c?.birth && !c.head
            ? Deferred.await(c.birth)
            : attempt(() => Diary.live(c, name, id), name, id)
        }),
      ),
    resourceLedger: (name, id) =>
      reading(attempt(() => ledger(Diary.live(get(name, id), name, id)), name, id)),
    observeLedger,
    awaitTerminal: (name, id) => Diary.terminal(changes(name, id), name, id),
    timeline: (name, id, opts) => Effect.suspend(() => Diary.timeline(get(name, id), retention, opts)),
    redriveOutbox: () => Effect.void,
    listParked: recovery.listParked,
    incident: recovery.incident,
    disposition: recovery.disposition,
    interruptParked: (request) => resolving(recovery.interruptParked(request)),
    redriveParked: (request) => resolving(recovery.redriveParked(request)),
  }
  function deliverTimer(target: Snapshot.Identity, member: Snapshot.Member) {
    return Effect.suspend(() => {
      const c = get(target.chartName, target.instanceId)
      if (!c?.head) return Effect.fail(new Engine.InstanceNotStarted(target))
      return Effect.map(fire(c, member), (d) => d.outcome)
    })
  }
  // The private runtime can report identities without exposing a mutable
  // activation or a schedule closure through the driver.
  const retryRefs = (target: Snapshot.Identity) =>
    Array.from(get(target.chartName, target.instanceId)?.act?.retries.keys() ?? [])
  return { driver, deliverTimer, retryRefs }
}
export function layerMemoryWith(options: Options = {}) {
  return Layer.effectContext(
    Effect.map(Effect.scope, (scope) => {
      const engine = make(scope, options)
      return Context.add(Context.make(Engine.StatechartEngine, engine), Engine.StatechartOps, engine)
    }),
  )
}
export const layerMemory = layerMemoryWith()
