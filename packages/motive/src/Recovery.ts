import { Cause, Clock, Deferred, Effect, Exit, Fiber, type Scope } from "effect"
import * as Incidents from "./Incident.js"
import * as Diary from "./Diary.js"
import type { Cell } from "./Diary.js"
import {
  ParkIncidentConflict,
  type Fault,
  type Incident,
  type ParkRequest,
  type Disposition,
  type Duty,
} from "./Engine.js"
import { evidence } from "./Evidence.js"
import { retryDelay, outbound } from "./Redelivery.js"
import { admitRequest, newIncidentId } from "./KeyLimit.js"
import { outcomes, report, reportChild, workPlace } from "./Original.js"
import type { Identity, Member } from "./Snapshot.js"

type Call<A> = Effect.Effect<A, Fault>
type Coordinates = Omit<Duty, "state" | "attempts" | "failure" | "id">
type Gate = NonNullable<Cell["park"]>
/** Failed work that runs again. It runs each handler in a fiber of its own, so
 * that an operator's interrupt can stop it. The call that asked for the redrive
 * still gets an answer.
 *
 * Only the work itself is handed this value, and it hands it on to the steps it
 * takes. A handler never gets it. So whatever a handler or one of these steps
 * starts is not part of the redrive, and waits like the rest. */
export interface Redrive {
  /** The incident it may pass. What a machine still owes after its end has none. */
  readonly gate?: Gate
  readonly reclaimed?: boolean
  superseded: boolean
  fiber?: Fiber.Fiber<unknown, unknown>
}
/** The incident that holds this family up. Only a root parks, and nothing below
 * it takes a step before an operator has resolved that. A redrive passes its own. */
export function blockedBy(c: Cell, redrive?: Redrive): Gate | undefined {
  const gate = rootOf(c).park
  return gate === redrive?.gate ? undefined : gate
}
export function afterPark(c: Cell, redrive?: Redrive): Effect.Effect<void> {
  return Effect.suspend(() => {
    const gate = blockedBy(c, redrive)
    return gate ? Effect.andThen(Deferred.await(gate.open), () => afterPark(c, redrive)) : Effect.void
  })
}
export function rootOf(c: Cell): Cell {
  while (c.parent) c = c.parent.owner
  return c
}
interface Pending {
  detail: Duty
  readonly run: (redrive?: Redrive) => Call<unknown>
  readonly release: Effect.Effect<void>
  readonly done: Deferred.Deferred<void>
  readonly destination?: string
  /** Where the failing work is mounted, for the log. */
  readonly place?: object
  /** The child whose failure, already logged, parks this machine. */
  readonly child?: Identity | undefined
  readonly retry?: ((failures: number) => number | undefined) | undefined
  cancelled?: boolean
  fiber?: Fiber.Fiber<void>
}
export function make(
  scope: Scope.Scope,
  get: (name: string, id: string) => Cell | undefined,
  interrupt: (name: string, id: string) => Call<unknown>,
  restart: (
    c: Cell,
    stopped: Fiber.Fiber<unknown, unknown>,
    m: Member,
    redrive: Redrive | undefined,
  ) => Call<void>,
) {
  const parked = new Set<Cell>()
  const pending = new WeakMap<Cell, Map<string, Pending>>()
  const tails = new Map<string, Pending>()
  const laneOf = (who: Identity, destination: string) =>
    JSON.stringify([who.chartName, who.instanceId, destination])
  const incidents = new WeakMap<Cell, Map<string, Incident>>()
  const requests = new WeakMap<Cell, Map<string, { key: string; result: Disposition }>>()
  let serial = 0
  function entries(c: Cell) {
    let m = pending.get(c)
    if (!m) pending.set(c, (m = new Map()))
    return m
  }
  // Pending external calls have their own retry budget and do not belong
  // to the operator's decision replay.
  const deferred = (c: Cell) => [...entries(c).values()].filter((p) => !outbound(p.detail) || !p.retry)
  const details = (c: Cell) => Object.freeze(deferred(c).map((p) => p.detail))
  function current(c: Cell): Incident {
    return Object.freeze({ ...c.park!.incident, duties: details(c) })
  }
  function archive(c: Cell) {
    let log = incidents.get(c)
    if (!log) incidents.set(c, (log = new Map()))
    log.set(c.park!.incident.incidentId, current(c))
  }
  function record(c: Cell, t: Pending, cause: Cause.Cause<unknown>) {
    return Effect.gen(function* () {
      const occurredAt = yield* Clock.currentTimeMillis
      const safe = evidence(cause)
      t.detail = Object.freeze({ ...t.detail, state: "Failed", failure: safe })
      const target = Object.freeze({ chartName: c.chartName, instanceId: c.instanceId })
      const incident: Incident = Object.freeze({
        ...Incidents.context(
          target,
          t.detail.kind,
          t.detail.id,
          t.detail.source === "Held"
            ? c.provenance
            : {
                _tag: "CommittedIntent",
                owner: t.detail.owner,
                seq: t.detail.seq,
                actionIndex: t.detail.actionIndex,
              },
        ),
        target,
        incidentId: newIncidentId(),
        seq: c.head?.seq ?? 0,
        cause: safe,
        duties: details(c),
        occurredAt,
      })
      if (c.park) {
        if (c.park.resolving) {
          // The original evidence was archived when the request was accepted.
          c.park.incident = incident
        }
        return yield* told(c, t, cause)
      }
      const self = yield* Effect.withFiberSucceed((f) => f.id)
      if (c.park) return yield* told(c, t, cause)
      const stopped = new Map<Fiber.Fiber<unknown, unknown>, Member>()
      for (const m of c.head?.activities ?? []) {
        const f = c.act?.fibers.get(m.ref)
        if (m.status === "Running" && f) stopped.set(f, m)
      }
      c.park = { incident, stopped, resolving: false, open: Deferred.makeUnsafe<void>() }
      parked.add(c)
      // All of these run other fibers at once. One of them can let another Activity
      // end, so have the list of all before that.
      if (c.parking) Deferred.doneUnsafe(c.parking, Effect.void)
      delete c.parking
      Diary.notifyParked(c)
      // The one that reports this failure ends by itself.
      for (const f of stopped.keys()) if (f.id !== self) f.interruptUnsafe()
      yield* told(c, t, cause)
    })
  }
  function told(c: Cell, t: Pending, cause: Cause.Cause<unknown>) {
    const { owner, kind, destination } = t.detail
    const { incidentId } = c.park!.incident
    const { child } = t
    const parked = { chartName: c.chartName, instanceId: c.instanceId, incidentId }
    return report(cause, outcomes.parked, {
      chartName: owner.chartName,
      instanceId: owner.instanceId,
      ...(owner.instanceId !== c.instanceId && {
        parkedChartName: c.chartName,
        parkedInstanceId: c.instanceId,
      }),
      incidentId,
      kind,
      destination,
      ...t.place,
    }).pipe(Effect.flatMap((told) => (told || !child ? Effect.void : reportChild(child, parked))))
  }
  function finish(c: Cell, t: Pending) {
    return Effect.suspend(() => {
      if (!entries(c).delete(t.detail.id)) return Effect.void
      if (t.destination && tails.get(t.destination) === t) tails.delete(t.destination)
      Deferred.doneUnsafe(t.done, Effect.void)
      return t.release
    })
  }
  function apart(redrive: Redrive, run: Call<unknown>) {
    return Effect.gen(function* () {
      const fiber = (redrive.fiber = yield* Effect.forkChild(Effect.interruptible(run)))
      // Then none of the handlers after the one that was stopped starts either.
      if (redrive.superseded) fiber.interruptUnsafe()
      return yield* Effect.interruptible(Fiber.join(fiber)).pipe(
        Effect.onInterrupt(() => Fiber.interrupt(fiber)),
      )
    })
  }
  /** Reserve the action before forking. A destination's successor waits for
   * successful completion, including a later operator retry, not fiber exit. */
  function execute(c: Cell, t: Pending, redrive?: Redrive): Effect.Effect<void> {
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        if (t.cancelled) return yield* finish(c, t)
        t.detail = Object.freeze({ ...t.detail, state: "Running", attempts: t.detail.attempts + 1 })
        const run = Effect.suspend(() => t.run(redrive))
        const result = yield* Effect.exit(redrive ? apart(redrive, run) : restore(run))
        if (Exit.isSuccess(result) || t.cancelled || scope.state._tag === "Closed")
          return yield* finish(c, t)
        if (redrive?.superseded && Cause.hasInterruptsOnly(result.cause)) {
          t.detail = Object.freeze({ ...t.detail, state: "Failed" })
          return
        }
        if (t.retry && outbound(t.detail)) {
          const delay = t.retry(t.detail.attempts)
          if (delay !== undefined) {
            yield* restore(Effect.sleep(delay))
            return yield* execute(c, t, { reclaimed: true, superseded: false })
          }
          yield* Effect.ignoreCause(
            report(result.cause, "Outbound delivery exhausted", {
              ...t.detail.owner,
              duty: t.detail.id,
              kind: t.detail.kind,
            }),
          )
          return yield* finish(c, t)
        }
        yield* record(c, t, result.cause)
      }),
    )
  }
  function reserve(
    owner: Cell,
    coords: Coordinates,
    run: Pending["run"],
    release: Effect.Effect<void>,
    ordered = false,
    delivered?: () => boolean,
  ) {
    const c = rootOf(owner)
    const { owner: who, seq, actionIndex, destination } = coords
    const id = JSON.stringify([who.chartName, who.instanceId, seq, actionIndex, destination])
    const lane = ordered ? laneOf(who, destination) : undefined
    const prior = lane ? tails.get(lane) : undefined
    const item: Pending = {
      detail: Object.freeze({ ...coords, id, state: "Deferred", attempts: 0 }),
      run,
      release,
      done: Deferred.makeUnsafe<void>(),
      ...(lane && { destination: lane }),
      get retry() {
        return delivered?.()
          ? undefined
          : (failures: number) => retryDelay(owner.reg.options.redelivery, failures)
      },
    }
    entries(c).set(id, item)
    if (lane) tails.set(lane, item)
    const initial = execute(c, item)
    const launch = Effect.gen(function* () {
      item.fiber = yield* Effect.forkIn(
        Effect.gen(function* () {
          if (prior) yield* Deferred.await(prior.done)
          if (!outbound(coords)) yield* afterPark(c)
          yield* initial
        }),
        scope,
      )
    })
    return {
      launch,
      run: initial,
      cancel: Effect.uninterruptible(
        Effect.suspend(() => {
          item.cancelled = true
          item.fiber?.interruptUnsafe()
          return finish(c, item)
        }),
      ),
    }
  }
  /** A step that is not a duty of an earlier one. */
  function fold(c: Cell, kind: string, run: Pending["run"], place: object, child?: Identity) {
    const item: Pending = {
      detail: Object.freeze({
        id: "held-" + ++serial,
        source: "Held",
        owner: { chartName: c.chartName, instanceId: c.instanceId },
        seq: c.head?.seq ?? 0,
        destination: kind,
        kind,
        actionIndex: -1,
        state: "Running",
        attempts: 0,
      }),
      place,
      child,
      run,
      release: Effect.void,
      done: Deferred.makeUnsafe<void>(),
    }
    entries(rootOf(c)).set(item.detail.id, item)
    return item
  }
  function failed(
    c: Cell,
    kind: string,
    cause: Cause.Cause<unknown>,
    replay: Pending["run"],
    place: object,
    child?: Identity,
  ) {
    const item = fold(c, kind, replay, place, child)
    item.detail = Object.freeze({ ...item.detail, attempts: 1 })
    return record(rootOf(c), item, cause)
  }
  function resolve(request: ParkRequest, interrupting: boolean): Call<Disposition> {
    return Effect.uninterruptible(
      Effect.andThen(admitRequest(request.target, request.requestId), () => {
        const { chartName: name, instanceId: id } = request.target
        const c = get(name, id)
        const requestId = request.requestId ?? "request-" + ++serial
        const key = JSON.stringify([request.expectedIncidentId, request.dutyId, interrupting])
        const prior = c && requests.get(c)?.get(requestId)
        const conflict = () =>
          Effect.fail(
            new ParkIncidentConflict({
              chartName: name,
              instanceId: id,
              expected: request.expectedIncidentId,
              ...(c?.park && { current: c.park.incident.incidentId }),
            }),
          )
        if (prior) return prior.key === key ? Effect.succeed(prior.result) : conflict()
        if (c?.park?.incident.incidentId !== request.expectedIncidentId) return conflict()
        const gate = c.park
        if (gate.resolving)
          return interrupting && gate.supersede && request.dutyId === undefined
            ? Effect.andThen(Effect.interruptible(gate.supersede), resolve(request, true))
            : conflict()
        const tasks = [...entries(c).values()].filter(
          (t) => t.detail.state === "Failed" && (!request.dutyId || request.dutyId === t.detail.id),
        )
        if (!tasks.length || (interrupting && request.dutyId !== undefined)) return conflict()
        let log = requests.get(c)
        if (!log) requests.set(c, (log = new Map()))
        const disposition = (
          outcome: Disposition["outcome"],
          pending = deferred(c).map((p) => p.detail.id),
        ): Disposition => {
          const result = Object.freeze({
            requestId,
            incidentId: request.expectedIncidentId,
            target: gate.incident.target,
            outcome,
            seq: c.head?.seq ?? 0,
            pending: Object.freeze(pending),
          })
          log.set(requestId, { key, result })
          return result
        }
        archive(c)
        gate.resolving = true
        disposition("Queued")
        const redrive: Redrive = { gate, superseded: false }
        const ended = Deferred.makeUnsafe<void>()
        if (!interrupting)
          gate.supersede = Effect.suspend(() => {
            redrive.superseded = true
            redrive.fiber?.interruptUnsafe()
            return Deferred.await(ended)
          })
        const failing = () => [...entries(c).values()].filter((t) => t.detail.state === "Failed")
        /** Close the incident. Call this at once after looking at what has failed,
         * so that no failure in between goes with it. */
        const reopen = () => {
          delete c.park
          parked.delete(c)
          Deferred.doneUnsafe(gate.open, Effect.void)
        }
        const work = Effect.gen(function* () {
          if (interrupting) {
            const attempt = yield* Effect.exit(interrupt(name, id))
            if (Exit.isFailure(attempt)) {
              disposition("StillParked")
              return yield* Effect.failCause(attempt.cause)
            }
            // Other work can have failed while the interrupt waited for its turn.
            const left = failing()
            reopen()
            for (const t of left) {
              const { source, kind } = t.detail
              if (source === "Held" || ["ChildOutcome", "ChildEmit", "Send"].includes(kind))
                yield* finish(c, t)
              // The machine has ended, but still owes this. If it fails again, it parks it again.
              else t.fiber = yield* Effect.forkIn(execute(c, t, { superseded: false }), scope)
            }
            return disposition("Interrupted", [])
          }
          for (const t of tasks) yield* execute(c, t, redrive)
          // To start a stopped Activity again takes a step, which can fail too.
          // Keep the incident open until then, so that the failure joins it.
          for (const [worker, m] of gate.stopped) {
            if (failing().length) break
            const place = workPlace(c.reg.program, c.reg.program.mounts[m.mount]!)
            yield* execute(
              c,
              fold(c, "Progress", (redrive) => restart(c, worker, m, redrive), place),
              redrive,
            )
          }
          if (failing().length)
            return redrive.superseded && gate.incident.incidentId === request.expectedIncidentId
              ? disposition("Superseded", [])
              : disposition("StillParked")
          reopen()
          return disposition("ReplayCommitted")
        })
        return Effect.ensuring(
          work,
          Effect.sync(() => {
            gate.resolving = false
            delete gate.supersede
            Deferred.doneUnsafe(ended, Effect.void)
          }),
        )
      }),
    )
  }
  return {
    reserve,
    awaitLane: (who: Identity, destination: string) => {
      const tail = tails.get(laneOf(who, destination))
      return tail ? Deferred.await(tail.done) : Effect.void
    },
    failed,
    listParked: (name: string) =>
      Effect.sync(() => Object.freeze([...parked].filter((c) => c.chartName === name).map(current))),
    incident: (target: Identity, id: string) =>
      Effect.sync(() => {
        const c = get(target.chartName, target.instanceId)
        return c?.park?.incident.incidentId === id ? current(c) : c && incidents.get(c)?.get(id)
      }),
    disposition: (target: Identity, id: string) =>
      Effect.sync(() => {
        const c = get(target.chartName, target.instanceId)
        return c && requests.get(c)?.get(id)?.result
      }),
    interruptParked: (request: ParkRequest) => resolve(request, true),
    redriveParked: (request: ParkRequest) => resolve(request, false),
  }
}
