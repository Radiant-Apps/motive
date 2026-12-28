import {
  Cause,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Pull,
  References,
  Schedule,
  Schema,
  Scope,
} from "effect"
import type { Stimulus } from "./Decision.js"
import { MalformedEvent, StepDefect } from "./Errors.js"
import { malformedEvent } from "./Malformed.js"
import { evidence, executionContext } from "./Evidence.js"
import { outcomes, read, report, reportMessages, settled, withOriginal, workPlace } from "./Original.js"
import { stopped } from "./Registry.js"
import * as Runtime from "./Runtime.js"
import type { Host, Activation } from "./Runtime.js"

import type { Claim, LedgerTable, Output, Provider } from "./ResourceProtocol.js"
import * as Delivery from "./Delivery.js"
import { pathFor } from "./Publication.js"
import type { Identity, Member, RetryJournal } from "./Snapshot.js"
import * as Protocol from "./ResourceProtocol.js"
import type { Plan, Path } from "./Projection.js"
import type { Fault } from "./Engine.js"
import { address as eventAddress, declaredName, type Event } from "./Event.js"
import { digest } from "./Identity.js"
import { resourceKeyId } from "./KeyLimit.js"
import * as Namespace from "./Namespace.js"
import { eventValue } from "./Workset.js"
import { useKey } from "./Compile.js"
import { fail, isRecord } from "./Types.js"

type Failure = Runtime.FailureValue
type Attempt = Exit.Exit<unknown, Failure>
type HandlerContext = Context.Context<Runtime.Services>
export interface AcquisitionError {
  readonly _tag: "AcquisitionError"
  readonly resource: string
  readonly path: Path
  readonly error: Failure
}
export interface PreparationError {
  readonly _tag: "PreparationError"
  readonly resource: string
  readonly path: Path
  readonly error: Failure
}
type ResourceFailure = AcquisitionError | PreparationError
const phases = new WeakSet<object>()
function resourceFailure(
  _tag: ResourceFailure["_tag"],
  provider: Provider,
  path: Path,
  error: Failure,
): ResourceFailure {
  const failure = { _tag, resource: provider.resource.tag, path, error }
  phases.add(failure)
  return Object.freeze(failure)
}
function isPhase(value: unknown): value is ResourceFailure {
  return isRecord(value) && phases.has(value)
}
function unwrap(value: Failure): Failure {
  return isPhase(value) ? value.error : value
}
function provide(host: Host, id: string) {
  const p = host.providers()[id] ?? fail("ResourceProviderUnavailable", id)
  return { p, act: host.bindings(p) }
}
export function hook(act: Activation, p: Provider, name: string, args: object) {
  const f = Runtime.handler(act.resources[p.resource.tag], name)
  if (!f) return Effect.die(new TypeError("Missing " + p.resource.tag + "." + name))
  return Runtime.call(f, args, act.context)
}
function validate(schema: Schema.Constraint | undefined, value: unknown) {
  if (!schema) return fail("UndeclaredResourceFailure")
  return Schema.make<Schema.Top>(schema.ast).make(value)
}
/** A machine that released a grant and still owes its cleanup. */
export interface Holder extends Identity {
  readonly provider: string
}
/** Wait until the slots a member was granted are really free. A release grants
 * them to the next machine when it commits, while the old handler may still be
 * cleaning up. `occupied` reads the holders that a claim cannot start beside,
 * and `alarm` subscribes to the end of a cleanup before that read. Returns
 * whether it had to wait. */
export function vacancy<E>(
  owner: Identity,
  member: Member,
  book: LedgerTable,
  occupied: (claims: readonly Claim[]) => Effect.Effect<readonly Holder[], E>,
  alarm: () => (millis: number) => Effect.Effect<void>,
): Effect.Effect<boolean, E> {
  const claims = (member.refusal === undefined && member.claims ? member.claims : []).filter((c) => {
    const ledger = book[c.provider]?.ledger
    return ledger && (ledger.exclusive || ledger.capacity !== Infinity)
  })
  if (!claims.length) return Effect.succeed(false)
  return Effect.gen(function* () {
    let since: number | undefined
    let warned = false
    for (let millis = 50; ; millis = Math.min(millis * 2, 1000)) {
      const freed = alarm()
      const holders = yield* occupied(claims)
      if (!holders.length) return since !== undefined
      since ??= yield* Clock.currentTimeMillis
      yield* freed(millis)
      if (warned || (yield* Clock.currentTimeMillis) - since < 5000) continue
      warned = true
      yield* Effect.logWarning("Still waiting for a resource to be cleaned up").pipe(
        Effect.annotateLogs({ chartName: owner.chartName, instanceId: owner.instanceId, holders }),
      )
    }
  })
}
/** Wait for the first run of a grant that runs again. The second run stands for
 * the first, so it must not end before it. Fork it as uninterruptible. Stopping
 * it also stops the first, so a scope that closes the newest fiber first never
 * waits for one that nobody stopped. */
export function after(first: Fiber.Fiber<unknown, unknown>) {
  return Effect.interruptible(Fiber.await(first)).pipe(Effect.onInterrupt(() => Fiber.interrupt(first)))
}
function acquired(host: Host) {
  const { member, mount } = host
  return Effect.gen(function* () {
    if (member.refusal !== undefined) return yield* Effect.fail(member.refusal)
    if (!member.claims?.length) return member.input
    const values = new Map<string, unknown>()
    for (const c of member.claims) {
      if (host.closed?.()) return yield* Effect.interrupt
      const { p, act } = provide(host, c.provider)
      const request = { ...Protocol.acquisition(p, c), provenance: host.provenance }
      const result = yield* Effect.acquireRelease(
        hook(act, p, "acquire", request).pipe(
          Effect.mapError((error) => {
            validate(p.resource.spec.acquisitionError, error)
            return resourceFailure("AcquisitionError", p, c.path, error)
          }),
        ),
        (value, exit) => Effect.orDie(hook(act, p, "release", { ...request, value, exit })),
        { interruptible: true },
      )
      const value = validate(p.resource.spec.resource, result)
      values.set(JSON.stringify(c.path), value)
      for (const path of c.aliases ?? []) values.set(JSON.stringify(path), value)
    }
    // Correlate by the exact projected paths captured at admission. The
    // provider's encoded key may differ from both native representations.
    return mount.inputPlan!.map(member.input, "durable", "handler", (_marker, path) => {
      const address = JSON.stringify(path)
      if (!values.has(address)) return fail("MissingResourceAcquisition")
      return values.get(address)
    })
  })
}
function message(events: readonly Event[], args: readonly unknown[]) {
  const [first, second, third] = args
  const declared = events.find((event) => event === first)
  const { reference, event } = declared
    ? { reference: declared, event: second }
    : Namespace.resolve(events, first, declaredName)
  return {
    reference,
    input: event,
    address: declaredName(reference),
    options: declared ? third : second,
  }
}
const transient = ["StorageError", "InstanceParked", "RequestCapacityExceeded", "RequestRoutingUnavailable"]
function progress(host: Host, scope: Scope.Scope) {
  const { member, mount } = host
  if (mount.site.kind !== "Activity") return fail("ActivityRequired")
  const { sends, emits } = mount.site.spec
  const cursor = member.delivery!
  const { ref, epoch, attempt, delivery } = cursor
  const owner = { chartName: host.act.reg.program.chart.name, instanceId: host.meta.instanceId }
  let sent = cursor.through
  let stuck = false
  let pending: Effect.Effect<unknown, Fault> = Effect.void
  // A message that can never arrive stops this run, including a handler that
  // discarded it and is now doing something unrelated.
  const lost = Deferred.makeUnsafe<never, Fault>()
  const mistakes = new WeakSet<object>()
  const ready =
    host.ready?.pipe(
      Effect.tapError((error) => Effect.sync(() => mistakes.add(error))),
      Effect.orDie,
    ) ?? Effect.void
  const tell = reportMessages(() => placeOf(host))

  // Construction and encoding may fail. Until both succeed the handler can
  // correct the message or send another one without skipping a number.
  function checked(events: readonly Event[], args: readonly unknown[]) {
    return Effect.gen(function* () {
      yield* ready
      const { reference, input, address, options } = message(events, args)
      const payload = yield* settled(
        Effect.gen(function* () {
          const event = eventValue(reference, input)
          const wire = host.encode ? yield* host.encode(eventAddress(reference).schema, event) : undefined
          return { event, address, ...(wire !== undefined && { wire }) }
        }),
        placeOf(host),
        (cause) => {
          const error = withOriginal(malformedEvent(owner, address, cause), cause)
          mistakes.add(error)
          return Effect.andThen(tell(Cause.fail(error)), Effect.fail(error))
        },
        (cause) => Effect.andThen(tell(cause), Effect.failCause(sanitized(cause))),
      )
      return { payload, discard: isRecord(options) && options.discard === true }
    })
  }
  function submit(stimulus: Stimulus, needsAnswer: () => boolean) {
    return Effect.gen(function* () {
      let retry: Cause.Cause<Fault> | undefined
      let warnAt = -Infinity
      for (let delay = 50; host.current(); delay = Math.min(5000, delay * 2)) {
        const closed = host.closed?.()
        if (closed) return yield* stopped(closed)
        const result = yield* Effect.exit(host.submit(stimulus))
        if (Exit.isSuccess(result)) {
          stuck = false
          if (!host.current()) return yield* Effect.interrupt
          const { committed, outcome } = result.value
          if (committed) return { outcome }
          // Only the machine knew whether it handled or refused the original.
          // If the caller still needs that answer, let the host run it anew.
          if (retry && outcome === "Duplicate") {
            if (needsAnswer()) return yield* Effect.failCause(retry)
            return
          }
          return yield* Effect.interrupt
        }
        const { cause } = result
        if (
          !cause.reasons.every(
            (r) => Cause.isFailReason(r) && transient.includes(r.error._tag) && !host.permanent?.(r.error),
          )
        ) {
          yield* tell(cause)
          return yield* Effect.failCause(cause)
        }
        if (!host.current()) return yield* Effect.interrupt
        const ended = host.closed?.()
        if (ended) return yield* stopped(ended, cause)
        stuck = true
        retry = cause
        const now = yield* Clock.currentTimeMillis
        if (now >= warnAt) {
          warnAt = now + 60_000
          yield* tell(cause, true)
        }
        yield* Effect.sleep(delay)
      }
      return yield* Effect.interrupt
    })
  }
  // Queue before yielding. A timeout ends only this caller's wait. The next
  // message and the final outcome still have to follow the committed cursor.
  function deliver(packet: (n: number) => Stimulus, discard = false) {
    return Effect.uninterruptibleMask((restore) => {
      const stimulus = packet(++sent)
      let waits = !discard && stimulus._tag === "Progress"
      const work = Effect.andThen(
        pending,
        submit(stimulus, () => waits),
      )
      const done = Deferred.makeUnsafe<unknown, Fault>()
      const answer = Deferred.await(done)
      pending = answer
      return Effect.flatMap(Effect.forkIn(work, scope, { startImmediately: !discard }), (fiber) => {
        fiber.addObserver((exit) => {
          if (Exit.isFailure(exit)) Deferred.doneUnsafe(lost, Exit.failCause(exit.cause))
          Deferred.doneUnsafe(done, exit)
        })
        if (discard && !stuck) return Effect.undefined
        // Reporting a delivery failure belongs to the host, outside Activity.Error.
        return restore(Effect.catchCause(answer, () => Effect.interrupt)).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              waits = false
            }),
          ),
          Effect.map((value) => (discard ? undefined : value)),
        )
      })
    })
  }
  const send = (...args: readonly unknown[]) =>
    Effect.flatMap(checked(sends ?? [], args), ({ payload, discard }) =>
      deliver(
        (n) => ({
          ...member,
          _tag: "Progress",
          packet: { ref, epoch, attempt, delivery, _tag: "Send", n },
          ...payload,
        }),
        discard,
      ),
    )
  const emit = (...args: readonly unknown[]) =>
    Effect.flatMap(checked(emits ?? [], args), ({ payload }) =>
      Effect.asVoid(
        deliver((n) => ({
          ...member,
          _tag: "ActivityEmit",
          packet: { ...Delivery.finish(cursor), _tag: "Emit", through: n - 1, n },
          ...payload,
        })),
      ),
    )
  return {
    watch: (handler: Effect.Effect<Attempt>) =>
      sends?.length || emits?.length ? Effect.raceFirst(handler, Deferred.await(lost)) : handler,
    settled: (exit: Attempt) =>
      Effect.gen(function* () {
        yield* pending
        if (Exit.isSuccess(exit)) return
        const mistake = exit.cause.reasons.some((reason) => {
          if (Cause.isInterruptReason(reason)) return false
          const value = Cause.isFailReason(reason) ? reason.error : reason.defect
          return (
            isRecord(value) && (mistakes.has(value) || read(() => value instanceof MalformedEvent) === true)
          )
        })
        if (mistake)
          return yield* withOriginal(
            new StepDefect({ ...owner, phase: "Export", evidence: evidence(exit.cause) }),
            exit.cause,
          )
      }),
    callbacks: { ...(sends?.length && { send }), ...(emits?.length && { emit }) },
    finish: () => Delivery.finish({ ...cursor, through: sent }),
  }
}
function placeOf({ act, meta, mount }: Host) {
  return {
    chartName: act.reg.program.chart.name,
    instanceId: meta.instanceId,
    ...workPlace(act.reg.program, mount),
  }
}
interface Watch {
  readonly enter: Effect.Effect<Member>
  readonly failed: () => void
  /** Where the work is now. A migration can move it before it enters. */
  readonly place: () => ReturnType<typeof placeOf>
}
function runHandler(host: Host, callbacks: object, { enter, failed, place }: Watch) {
  const { mount, act } = host
  return Effect.suspend(() => {
    const scope = Scope.makeUnsafe()
    const work = Effect.gen(function* () {
      const input = yield* acquired(host)
      const member = yield* enter
      const context = executionContext(act.context, host.provenance).pipe(
        Context.add(Runtime.CurrentAttempt, member.attempt),
        Context.add(Scope.Scope, scope),
      )
      const binding = act.handlers.activities![mount.tag]!
      const f = typeof binding === "function" ? binding : binding.handler
      const idempotencyKey = digest(
        typeof binding !== "function" && binding.includeAttempt
          ? JSON.stringify([member.ref, member.attempt])
          : member.ref,
      )
      const params = {
        ...Runtime.args(act.reg.program, member, host.meta, host.provenance),
        input,
        idempotencyKey,
        ...callbacks,
      }
      if (host.closed?.()) return yield* Effect.interrupt
      return yield* Runtime.call(f, params, context)
    })
    const watched = Effect.tapCause(Effect.provideService(work, Scope.Scope, scope), () =>
      Effect.sync(failed),
    )
    return watched.pipe(
      Effect.onExit((exit) => {
        const cleanup = Scope.close(scope, exit)
        // The cleanup of a closed service must not hide the failure before it.
        return Exit.isFailure(exit)
          ? Effect.catchCauseIf(
              cleanup,
              () => !!host.closed?.(),
              (cause) => report(cause, outcomes.closed, place(), "Warn"),
            )
          : cleanup
      }),
      Effect.tapCause(() => Effect.sync(failed)),
    )
  })
}
function policy(
  schedule: unknown,
): schedule is Schedule.Schedule<unknown, Failure, never, Runtime.Services> {
  return Schedule.isSchedule(schedule)
}
function stepper(config: unknown, context: HandlerContext) {
  return Effect.gen(function* () {
    const opts = isRecord(config) ? config : {}
    const clock = policy(config) ? config : opts.schedule
    const step = policy(clock) ? yield* Runtime.capture(Schedule.toStep(clock), context) : undefined
    let count = 0
    const test = (f: unknown, input: unknown, defaultValue: boolean) => {
      if (typeof f !== "function") return Effect.succeed(defaultValue)
      return Effect.orDie(Runtime.call(f as Runtime.Handler, input, context))
    }
    return (now: number, error: unknown) =>
      Effect.gen(function* () {
        if (typeof opts.times === "number" && count >= opts.times) return
        if (!(yield* test(opts.while, error, true)) || (yield* test(opts.until, error, false))) return
        count++
        if (!step) return 0
        const next = yield* Runtime.capture(
          step(now, error as Failure).pipe(Pull.catchDone(() => Effect.undefined)),
          context,
        )
        return next ? Duration.toMillis(next[1]) : undefined
      })
  })
}
/** Build once in a live activation. A new owner can reconstruct exactly the
 * same policy state from the successful evaluations, never rescheduling a
 * previously committed wait. */
export function reconstruct(host: Host, firstFailure: unknown) {
  return Effect.gen(function* () {
    const { member, mount, act } = host
    const retry = mount.declaration.retry ?? fail("RetryNotDeclared", mount.name)
    const f = act.handlers.retries?.[retry.name] ?? fail("MissingRetryBinding", retry.name)
    const context = executionContext(act.context, host.provenance)
    const result = yield* Effect.orDie(
      Runtime.call(
        f,
        {
          ...Runtime.args(act.reg.program, member, host.meta, host.provenance),
          error: firstFailure,
          input: member.retryInput,
        },
        context,
      ),
    )
    return yield* replay(result, context, member.retryJournal)
  })
}
export function replay(config: unknown, context: HandlerContext, journal?: RetryJournal) {
  return Effect.gen(function* () {
    const next = yield* stepper(config, context)
    for (const evaluation of journal?.evaluations ?? []) {
      if ((yield* next(evaluation.at, evaluation.error)) === undefined)
        return fail("RetryReconstructionDiverged", journal!.policy)
    }
    return next
  })
}
function evaluate(host: Host, exit: Exit.Exit<unknown, unknown>): Effect.Effect<RetryJournal | undefined> {
  return Effect.gen(function* () {
    const { member, mount, act } = host
    const r = mount.declaration.retry
    if (!r || Exit.isSuccess(exit) || Cause.hasDies(exit.cause)) return
    const reason = exit.cause.reasons.find(Cause.isFailReason)
    if (!reason) return
    const previous = member.retryJournal
    const firstFailure = previous ? previous.firstFailure : reason.error
    const cached = act.retries.get(member.ref)
    const next = cached?.attempt === member.attempt ? cached.next : yield* reconstruct(host, firstFailure)
    // Never use a speculative step as an evaluation of the same attempt.
    act.retries.delete(member.ref)
    const at = yield* Clock.currentTimeMillis
    const delay = yield* next(at, reason.error)
    if (delay === undefined || !host.current()) return
    const deadline = at + delay
    act.retries.set(member.ref, { attempt: member.attempt + 1, next })
    return Object.freeze({
      policy: r.name,
      version: r.spec.version ?? "1",
      firstFailure,
      evaluations: Object.freeze([
        ...(previous?.evaluations ?? []),
        Object.freeze({ at, error: reason.error }),
      ]),
      deadline,
    })
  })
}
export function retryChild(host: Host, exit: Exit.Exit<unknown, unknown>, through: number) {
  return Effect.gen(function* () {
    const journal = yield* evaluate(host, exit)
    if (!journal) return false
    yield* host.submit({ ...host.member, _tag: "ChildRetry", through, journal })
    return true
  })
}
function stage(host: Host, plan: Plan, input: unknown, staged: Map<string, Provider>, reason?: number) {
  const { member, mount } = host
  const materials: Array<{ provider: string; path: Path; value: unknown }> = []
  // Walk once for paths, then again to rebuild classes with the prepared keys.
  plan.map(input, "handler", "handler", (marker, path, value) => {
    const use = mount.uses.find((u) => u.direction === "Output" && u.source === marker.resource)!
    materials.push({
      provider: member.bindings![useKey(use)]!.provider,
      path: pathFor(path, reason),
      value,
    })
    return value
  })
  return Effect.gen(function* () {
    const outputs: Output[] = []
    for (const { provider, path, value } of materials) {
      const { p, act } = provide(host, provider)
      staged.set(p.id, p)
      const op = Protocol.operation(p, member, path)
      const result = yield* hook(act, p, "prepare", {
        ...op,
        material: value,
        provenance: host.provenance,
      }).pipe(
        Effect.mapError((error) => {
          validate(p.resource.spec.preparationError, error)
          return resourceFailure("PreparationError", p, path, error)
        }),
      )
      const key = validate(p.resource.spec.key, result)
      // Validate the returned key under its provider before committing any
      // path. Simulated injections start at the decoded side of this boundary.
      const json = yield* Effect.orDie(Runtime.encodeKey(p.resource, key, act.context))
      const keyId = resourceKeyId(p.resource.tag, json)
      outputs.push(Object.freeze({ provider, path, key, keyId }))
    }
    let index = 0
    const value = plan.map(input, "handler", "durable", () => outputs[index++]!.key)
    return { outputs: Object.freeze(outputs), value }
  })
}
function abandon(host: Host, staged: Map<string, Provider>) {
  // The finalizer also visits this map if cleanup fails or is interrupted.
  const providers = [...staged.values()]
  staged.clear()
  return Effect.forEach(
    providers,
    (p) => {
      const args = { ...Protocol.operation(p, host.member, []), provenance: host.provenance }
      return host.abandon
        ? host.abandon(p, args)
        : Effect.asVoid(Effect.orDie(hook(host.bindings(p), p, "abandon", args)))
    },
    { discard: true },
  )
}
/** No material or annotations from a failed codec or output-bearing defect
 * may reach an incident. Preserve the reason positions without inventing keys. */
function sanitized(cause: Cause.Cause<unknown>) {
  return Cause.fromReasons<never>(
    cause.reasons.map((r) =>
      Cause.isInterruptReason(r)
        ? Cause.makeInterruptReason(r.fiberId)
        : Cause.makeDieReason({
            _tag: Cause.isFailReason(r) ? "RedactedActivityFailure" : "ActivityHandlerDefect",
          }),
    ),
  )
}
function redacted(cause: Cause.Cause<unknown>) {
  return Exit.failCause(withOriginal(sanitized(cause), cause))
}
function project(host: Host, attempt: Attempt, staged: Map<string, Provider>, outputs: Output[]) {
  const { member, mount } = host
  function prepare(plan: Plan, value: unknown, reason?: number) {
    return Effect.gen(function* () {
      const payload = plan.handler.make(value)
      if (!plan.uses.length) return payload
      const result = yield* stage(host, plan, payload, staged, reason)
      outputs.push(...result.outputs)
      return result.value
    })
  }
  return Effect.gen(function* () {
    if (Exit.isSuccess(attempt)) return Exit.succeed(yield* prepare(mount.successPlan!, attempt.value))
    const { cause } = attempt
    if (Cause.hasDies(cause) && mount.errorPlan?.uses.length) return redacted(cause)
    const reasons: Cause.Reason<unknown>[] = []
    for (const [index, r] of cause.reasons.entries()) {
      if (!Cause.isFailReason(r)) reasons.push(r)
      else if (member.refusal !== undefined || isPhase(r.error))
        reasons.push(Cause.makeFailReason(unwrap(r.error)))
      else if (!mount.errorPlan)
        return Exit.failCause(withOriginal(Cause.die({ _tag: "UndeclaredActivityFailure" }), cause))
      else reasons.push(Cause.makeFailReason(yield* prepare(mount.errorPlan, r.error, index)))
    }
    return Exit.failCause(Cause.fromReasons(reasons))
  })
}
export function run(started: Host): Effect.Effect<void, Fault> {
  let host = started
  const { member, act } = host
  const { nodes, mounts } = act.reg.program
  const place = () => ({
    "motive.activity.occurrence": host.mount.name,
    "motive.activity.state": nodes[host.mount.owner]!.path,
  })
  // A failure to enter is the engine's own. Keep it from the handler's outcome.
  let entry: Exit.Exit<Member | undefined, Fault> = Exit.succeed(member)
  const enter = Effect.gen(function* () {
    if (!host.enter) return member
    entry = yield* Effect.exit(host.enter)
    if (Exit.isFailure(entry) || !entry.value) return yield* Effect.interrupt
    host = { ...host, member: entry.value, mount: mounts[entry.value.mount]! }
    yield* Effect.annotateCurrentSpan(place())
    return entry.value
  })
  // What the work threw, until the machine is told. Stopping an Activity
  // interrupts its fiber, so only a finalizer can still report it. The machine
  // is never told of a run that could not enter.
  let unsettled: Exit.Exit<unknown, unknown> | undefined
  const late = Effect.suspend(() =>
    unsettled &&
    (Exit.isFailure(entry) || !entry.value || !host.current()) &&
    Exit.isFailure(unsettled) &&
    Cause.hasDies(unsettled.cause)
      ? report(unsettled.cause, outcomes.late, placeOf(host))
      : Effect.void,
  )
  // A failure from before the close counts, also if the cleanup ends later.
  let counts = false
  const unlessClosed = (exit: Exit.Exit<unknown, unknown>) =>
    Effect.suspend(() => {
      const who = Exit.isFailure(exit) && host.closed?.()
      if (!who) return Effect.void
      return Effect.fail(stopped(who, exit.cause))
    })
  return Effect.gen(function* () {
    const scope = yield* Scope.fork(host.scope, "parallel")
    const io = progress(host, scope)
    const handler = runHandler(host, io.callbacks, {
      enter,
      failed: () => {
        counts ||= !host.closed?.()
      },
      place: () => placeOf(host),
    }).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          unsettled = exit
        }),
      ),
    )
    const attempt: Attempt = yield* io.watch(Effect.exit(handler)).pipe(
      // Effect adds a stack frame even when stack capture is disabled. It
      // must not annotate the handler's Cause with an instrumentation frame.
      Effect.provideService(References.CurrentStackFrame, undefined),
      Effect.withSpan(
        "Statechart.activity",
        {
          attributes: {
            "motive.chart.name": act.reg.program.chart.name,
            "motive.instance.id": host.meta.instanceId,
            "motive.activity.tag": host.mount.tag,
            "motive.activity.attempt": member.attempt,
            ...place(),
          },
        },
        { captureStackTrace: false },
      ),
      Effect.provideService(References.TracerSpanAnnotations, {}),
      Effect.tap(io.settled),
      Effect.onExit((exit) => Scope.close(scope, exit)),
    )
    if (Exit.isFailure(entry) || !entry.value) return yield* Effect.asVoid(entry)
    if (!host.current()) return
    if (!counts) yield* unlessClosed(attempt)
    const staged = new Map<string, Provider>(),
      outputs: Output[] = []
    let committed = false
    yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const result = yield* Effect.exit(restore(project(host, attempt, staged, outputs)))
        if (Exit.isFailure(result) && Cause.hasDies(result.cause)) unsettled = result
        if (!host.current()) return
        const exit = Exit.isSuccess(result)
          ? result.value
          : Cause.hasDies(result.cause)
            ? redacted(result.cause)
            : Exit.mapError(result, unwrap)
        if (Exit.isFailure(result)) {
          outputs.length = 0
          yield* abandon(host, staged)
        }
        yield* unlessClosed(result)
        const journal = yield* restore(evaluate(host, exit))
        if (!host.current()) return
        unsettled = undefined
        const finish = io.finish()
        if (outputs.length) {
          const d = yield* host.submit({
            ...member,
            _tag: "Publish",
            finish,
            outputs: Object.freeze(outputs),
            exit,
            ...(journal && { journal }),
          })
          committed = d.committed
        } else if (journal) yield* host.submit({ ...member, _tag: "WaitRetry", journal, finish })
        else yield* host.submit({ ...member, _tag: "Outcome", exit, finish })
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() => (committed || !staged.size ? Effect.void : abandon(host, staged))),
        ),
      ),
    )
  }).pipe(Effect.ensuring(late))
}
