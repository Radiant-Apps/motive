import { Migration, Statechart } from "@radiantops/motive"
import {
  compile,
  Engine,
  isView,
  projectView,
  ResourceProtocol,
  type Declaration,
  type Program,
  type Snapshot,
} from "@radiantops/motive/driver"
import { malformedEvent, reportRefused } from "@radiantops/motive/internal"
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  PrimaryKey,
  Schema,
  Stream,
} from "effect"
import { onReleased, takeLock } from "./Locks.js"
import { startInput } from "./BrowserCodec.js"
import { BrowserInspect, type BrowserInspectApi, type Target } from "./StorageContract.js"
import {
  BrowserWireVersion,
  deriveBrowserEventPrimaryKey,
  type ClientWireMessage,
  type LockManagerLike,
  type SharedWorkerLike,
  type VisibilityTargetLike,
  type WireRequestOp,
  type WireStreamOp,
  type WireSnapshotPayload,
  type WorkerWireMessage,
} from "./WireContract.js"
import * as Inspect from "./InspectCodec.js"
import * as Protocol from "./Protocol.js"

export interface ResidentClientOptions {
  readonly workerUrl: string | URL
  readonly workerName: string
  readonly workerFactory?: (
    url: string | URL,
    options: { readonly name: string; readonly type: "module" },
  ) => SharedWorkerLike
  readonly visibilityTarget?: VisibilityTargetLike
  readonly heartbeatIntervalMs?: number
  readonly maxSuccessionAttempts?: number
}
// In milliseconds. The pause outlasts the moment in which Firefox can connect a
// tab to a worker that has just ended, which leaves the tab unanswered for good.
const REDIAL_PAUSE = 250
const RETRY_PAUSE = 1000
const GREETING_LIMIT = 5000
const SILENCE_LIMIT = 30000
const WAITING_LIMIT = 5000

/** A startup refusal is local to the connection. Its detail is supplied by
 * the worker and can itself be the name of a protocol instruction. */
export class WorkerStartFailed extends Engine.GenerationProtocolFailure.extend<WorkerStartFailed>(
  "WorkerStartFailed",
)({
  reason: Schema.Literal("WorkerStartFailed"),
  detail: Schema.optionalKey(Schema.String),
}) {}

type Failure = Engine.GenerationProtocolFailure
// The worker is ending when `retiring`. When `lost`, only this connection is.
type Phase = "active" | "retiring" | "lost" | "faulted"
type State =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Connecting"; readonly connection: Connection }
  | { readonly _tag: "Active"; readonly connection: Connection }
  | { readonly _tag: "Faulted"; readonly fault: Failure }

type Response = Extract<WorkerWireMessage, { kind: "Response" }>
type Greeting = Extract<WorkerWireMessage, { kind: "Greeting" }>
type StreamMessage = Extract<WorkerWireMessage, { kind: "StreamFrame" | "StreamEnd" }>
interface Subscription {
  readonly connection: Connection
  readonly id: string
  readonly buffer: StreamMessage[]
  ready: Deferred.Deferred<void>
  paused: boolean
}
interface Connection {
  readonly worker: SharedWorkerLike
  /** Settles on every greeting, on Welcome and when the connection ends. */
  news: Deferred.Deferred<void>
  status: "silent" | "starting" | "waiting" | "unanswered"
  /** Why the worker could not start. */
  refusal?: Failure
  /** Set once the worker has named its lock. It settles when the worker ends. */
  lock?: { readonly released: Deferred.Deferred<void>; readonly unwatch: () => void }
  readonly requests: Map<string, Deferred.Deferred<Response | undefined>>
  readonly streams: Map<string, Subscription>
  readonly hangUp: () => void
  phase: Phase
  generation: string
  fault?: Failure
}

const version = { __motiveBrowser: BrowserWireVersion }
// Yielding a generic TaggedError directly widens it to the whole Fault union.
const reject = <E>(error: E) => Effect.fail(error)
type FaultSchema<E extends Engine.Fault> = Schema.Constraint & { readonly Type: E }
type Guard<A> = (value: unknown) => value is A
type Reply<A> = { readonly value: A; readonly connection: Connection }

function uncertain(op: WireRequestOp, generation: string) {
  switch (op.op) {
    case "Send":
      if (op.messageId !== undefined) return
      return new Engine.GenerationOutcomeUnknown({
        chartName: op.chartName,
        instanceId: op.instanceId,
        operation: "Send",
        generation,
      })
    case "Interrupt":
      return new Engine.GenerationOutcomeUnknown({
        chartName: op.chartName,
        instanceId: op.instanceId,
        operation: "Interrupt",
        generation,
      })
    case "RedriveOutbox":
      return new Engine.GenerationOutcomeUnknown({
        chartName: op.chartName,
        instanceId: op.instanceId,
        operation: op.op,
        generation,
      })
    case "RedriveParked":
    case "InterruptParked":
      if (op.request.requestId !== undefined) return
      return new Engine.GenerationOutcomeUnknown({
        ...op.request.target,
        operation: op.op === "RedriveParked" ? "Redrive" : "InterruptParked",
        generation,
      })
    default:
      return
  }
}
const disconnected = (generation: string) =>
  new Engine.GenerationDisconnected({ generation, reason: "Worker connection lost" })
function allowed<E extends Engine.Fault>(
  schema: FaultSchema<E>,
  fault: Engine.Fault,
  generation: string,
): E | Failure {
  return Schema.is(schema)(fault) ? fault : Protocol.protocolFailure("Worker disconnected", generation)
}

function bridge(
  opts: ResidentClientOptions,
  open: NonNullable<ResidentClientOptions["workerFactory"]>,
  locks: LockManagerLike | undefined,
  tabLock: string | undefined,
) {
  const max = opts.maxSuccessionAttempts ?? 16
  const visibility = opts.visibilityTarget ?? globalThis.document
  const clientId = globalThis.crypto.randomUUID()
  let state: State = { _tag: "Idle" }
  let closed = false
  let serial = 0
  // The database that served this tab. Another one knows none of its commands and
  // positions.
  let store: string | undefined
  // The lock of the last worker, which may still be ending. Do not connect until it
  // has.
  let ending: Connection["lock"]

  // Change phase before posting the ack. A synchronous test port, a delayed
  // callback or a second error signal must not close a successor's port.
  function stop(c: Connection, phase: Exclude<Phase, "active">, fault?: Failure) {
    if (c.phase !== "active") return
    c.phase = phase
    if (fault) c.fault = fault
    state = fault ? { _tag: "Faulted", fault } : { _tag: "Idle" }
    if (phase === "retiring" && c.lock) ending = c.lock
    else c.lock?.unwatch()
    try {
      if (phase === "retiring" && c.generation)
        c.worker.port.postMessage({
          ...version,
          kind: "RetireAck",
          generation: c.generation,
        } satisfies ClientWireMessage)
    } catch {
      // The retiring endpoint can already have disconnected.
    } finally {
      c.hangUp()
      Deferred.doneUnsafe(c.news, Effect.void)
      for (const waiter of c.requests.values()) Deferred.doneUnsafe(waiter, Effect.undefined)
      for (const sub of c.streams.values()) {
        sub.buffer.length = 0
        Deferred.doneUnsafe(sub.ready, Effect.void)
      }
      c.requests.clear()
      c.streams.clear()
    }
  }
  function bad(c: Connection, reason: string) {
    const fault = c.fault ?? Protocol.protocolFailure(reason, c.generation)
    stop(c, "faulted", fault)
    return fault
  }
  function post(c: Connection, message: ClientWireMessage) {
    if (c.phase !== "active") return false
    try {
      c.worker.port.postMessage(message)
      return true
    } catch {
      stop(c, "lost")
      return false
    }
  }
  function detachStream(sub: Subscription) {
    const c = sub.connection
    if (c.streams.delete(sub.id))
      post(c, { ...version, kind: "StreamClose", streamId: sub.id, generation: c.generation })
  }
  function greeted(c: Connection, { versions, status, lock, reason }: Greeting) {
    if (!versions.includes(BrowserWireVersion)) return bad(c, "ReloadRequired")
    if (lock !== undefined && locks && !c.lock) {
      const released = Deferred.makeUnsafe<void>()
      const unwatch = onReleased(
        locks,
        lock,
        () => {
          Deferred.doneUnsafe(released, Effect.void)
          stop(c, "retiring")
        },
        () => {
          c.refusal = Protocol.protocolFailure("ResidentLockUnavailable")
          stop(c, "lost")
        },
      )
      c.lock = { released, unwatch }
    }
    if (status === "closing" || status === "failed") {
      // The rest is the app's own word. It must not read as one of ours.
      if (status === "failed")
        c.refusal = new WorkerStartFailed({
          reason: "WorkerStartFailed",
          ...(reason !== undefined && { detail: reason }),
        })
      // Without its lock, the worker is dropping this port and stays alive.
      return stop(c, lock === undefined ? "lost" : "retiring")
    }
    c.status = status === "waiting" ? "waiting" : "starting"
    const { news } = c
    c.news = Deferred.makeUnsafe()
    Deferred.doneUnsafe(news, Effect.void)
  }
  function dispatch(c: Connection, raw: unknown) {
    if (c.phase !== "active") return
    const parsed = Protocol.parseWorkerWireMessage(raw)
    if (parsed._tag === "Ignore") return
    if (parsed._tag === "Malformed") return bad(c, parsed.reason)
    const msg = parsed.message
    if (msg.kind === "Greeting") return greeted(c, msg)
    if (c.generation && c.generation !== msg.generation) return bad(c, "Mismatched generation")
    if (!c.generation && msg.kind !== "Welcome" && msg.kind !== "Retiring") return bad(c, "Missing Welcome")
    c.generation = msg.generation
    switch (msg.kind) {
      case "Welcome": {
        if (state._tag !== "Connecting") return bad(c, "Repeated Welcome")
        // Nothing may be sent again or resumed on a database that does not know it.
        if (store !== undefined && store !== msg.storeId) return bad(c, "StoreLost")
        store = msg.storeId
        state = { _tag: "Active", connection: c }
        Deferred.doneUnsafe(c.news, Effect.void)
        return
      }
      case "HeartbeatAck":
        return
      case "Retiring":
        return stop(c, "retiring")
      case "Response": {
        const waiter = c.requests.get(msg.requestId)
        if (waiter) Deferred.doneUnsafe(waiter, Effect.succeed(msg))
        return
      }
      case "StreamFrame":
      case "StreamEnd": {
        const sub = c.streams.get(msg.streamId)
        if (!sub) return
        sub.buffer.push(msg)
        Deferred.doneUnsafe(sub.ready, Effect.void)
        if (msg.kind === "StreamEnd") c.streams.delete(sub.id)
        // The wire has no credits. Stop the producer at a bounded backlog,
        // drain one frame per pull, then reopen from the delivered cursor.
        else if (sub.buffer.length === 32) {
          sub.paused = true
          detachStream(sub)
        }
        return
      }
      default:
        return msg satisfies never
    }
  }
  function connect() {
    const worker = open(opts.workerUrl, { name: opts.workerName, type: "module" })
    const { port } = worker
    const receive = (event: { readonly data?: unknown }) => {
      dispatch(c, event.data)
    }
    const lost = () => stop(c, "lost")
    const c: Connection = {
      worker,
      phase: "active",
      generation: "",
      news: Deferred.makeUnsafe(),
      status: "silent",
      requests: new Map(),
      streams: new Map(),
      hangUp() {
        port.removeEventListener("message", receive)
        port.removeEventListener("messageerror", lost)
        worker.removeEventListener?.("error", lost)
        port.close()
      },
    }
    state = { _tag: "Connecting", connection: c }
    port.addEventListener("message", receive)
    port.addEventListener("messageerror", lost)
    worker.addEventListener?.("error", lost)
    port.start?.()
    post(c, { ...version, kind: "Hello", clientId, ...(tabLock && { lock: tabLock }) })
    return c
  }
  /** The active connection, or one that was lost while its worker started. */
  function current(): Effect.Effect<Connection, Failure> {
    return Effect.gen(function* () {
      const deadline = (yield* Clock.currentTimeMillis) + SILENCE_LIMIT
      const within = (signal: Deferred.Deferred<void>, ms: number) =>
        Effect.map(Effect.timeoutOption(Deferred.await(signal), Duration.millis(ms)), Option.isSome)
      const silent = () => Protocol.protocolFailure("WorkerNotResponding")
      while (true) {
        if (closed) return yield* Effect.interrupt
        if (state._tag === "Faulted") return yield* state.fault
        if (state._tag === "Active") return state.connection
        if (state._tag === "Idle") {
          const last = ending
          if (last) {
            if (!(yield* within(last.released, SILENCE_LIMIT))) return yield* silent()
            yield* Effect.sleep(Duration.millis(REDIAL_PAUSE))
            if (ending === last) ending = undefined
            continue
          }
          yield* Effect.try({
            try: connect,
            catch: () => Protocol.protocolFailure("Cannot open SharedWorker"),
          })
          continue
        }
        const c = state.connection
        if (c.status === "starting") yield* Deferred.await(c.news)
        else if (c.status === "waiting") {
          if (!(yield* within(c.news, WAITING_LIMIT)))
            return yield* Protocol.protocolFailure("AnotherWorkerActive")
        } else if (!(yield* within(c.news, GREETING_LIMIT))) {
          c.status = "unanswered"
          stop(c, "lost")
        }
        if (c.refusal) return yield* c.refusal
        // Some browsers report a worker script that is missing or broken, and not
        // on every attempt. Give all of them the same time.
        if (c.phase === "lost" && c.status === "silent") c.status = "unanswered"
        // Not a lost generation, so it does not count towards the succession limit.
        if (c.status === "unanswered") {
          if ((yield* Clock.currentTimeMillis) + RETRY_PAUSE >= deadline) return yield* silent()
          yield* Effect.sleep(Duration.millis(RETRY_PAUSE))
          continue
        }
        if (c.phase !== "active") return c
      }
    })
  }
  function request<A, E extends Engine.Fault>(
    op: WireRequestOp,
    errors: FaultSchema<E>,
    guard: Guard<A>,
  ): Effect.Effect<Reply<A>, E | Failure> {
    return Effect.gen(function* () {
      for (let attempt = 0; ; attempt++) {
        const c = yield* current()
        if (closed) return yield* Effect.interrupt
        const generation = c.generation || "connecting"
        const requestId = String(++serial)
        const waiter = Deferred.makeUnsafe<Response | undefined>()
        let posted = false
        const answer = yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            if (c.phase === "active") {
              c.requests.set(requestId, waiter)
              posted = post(c, { ...version, kind: "Request", generation, requestId, op })
            }
          }),
          () => (posted ? Deferred.await(waiter) : Effect.undefined),
          () =>
            Effect.sync(() => {
              c.requests.delete(requestId)
            }),
        )
        if (closed) return yield* Effect.interrupt
        const unknown = posted && !answer ? uncertain(op, generation) : undefined
        if (unknown) return yield* reject(allowed(errors, unknown, generation))
        if (c.fault) return yield* c.fault
        if (answer?.ok) {
          if (!guard(answer.value)) return yield* bad(c, "Malformed " + op.op + " reply")
          return { value: answer.value, connection: c }
        }
        if (answer) {
          const fault = Protocol.decodeWireFaultFor(errors, answer.error, generation)
          if (
            fault instanceof Engine.GenerationOutcomeUnknown &&
            op.op === "Send" &&
            op.messageId !== undefined
          )
            return yield* bad(c, "Worker reported an unknown outcome for a keyed send")
          if (!(fault instanceof Engine.GenerationDisconnected)) return yield* reject(fault)
          stop(c, "lost")
        }
        if (posted) {
          const unknown = uncertain(op, generation)
          if (unknown) return yield* reject(allowed(errors, unknown, generation))
          if (op.op === "Send" && op.discard)
            return yield* reject(allowed(errors, disconnected(generation), generation))
        }
        if (attempt >= max) return yield* reject(allowed(errors, disconnected(generation), generation))
      }
    })
  }
  function subscribe<A, E extends Engine.Fault>(
    operation: () => WireStreamOp,
    errors: FaultSchema<E>,
    guard: Guard<A>,
  ): Stream.Stream<Reply<A>, E | Failure> {
    return Stream.unwrap(
      Effect.gen(function* () {
        let sub: Subscription | undefined
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (sub) detachStream(sub)
          }),
        )
        const pull = Effect.gen(function* () {
          let losses = 0
          while (true) {
            if (closed) return yield* Effect.interrupt
            if (!sub) {
              const c = yield* current()
              if (closed) return yield* Effect.interrupt
              sub = {
                connection: c,
                id: String(++serial),
                ready: Deferred.makeUnsafe(),
                buffer: [],
                paused: false,
              }
              if (c.phase === "active") {
                c.streams.set(sub.id, sub)
                post(c, {
                  ...version,
                  kind: "StreamOpen",
                  streamId: sub.id,
                  generation: c.generation,
                  op: operation(),
                })
              }
            }
            const c = sub.connection
            if (c.fault) return yield* c.fault
            if (c.phase !== "active") {
              if (losses++ >= max)
                return yield* reject(
                  allowed(errors, disconnected(c.generation || "connecting"), c.generation),
                )
              sub = undefined
              continue
            }
            const message = sub.buffer.shift()
            if (!message) {
              if (sub.paused) {
                sub = undefined
                continue
              }
              sub.ready = Deferred.makeUnsafe()
              yield* Deferred.await(sub.ready)
              continue
            }
            if (message.kind === "StreamEnd") {
              if (message.error === undefined) return
              const fault = Protocol.decodeWireFaultFor(errors, message.error, c.generation)
              if (fault instanceof Engine.GenerationDisconnected) {
                stop(c, "lost")
                continue
              }
              return yield* reject(fault)
            }
            if (!guard(message.frame)) return yield* bad(c, "Malformed stream frame")
            return [{ value: message.frame, connection: c }, undefined] as const
          }
        })
        return Stream.unfold(undefined, () => pull)
      }),
    )
  }
  function heartbeat() {
    if (state._tag === "Active") {
      const c = state.connection
      post(c, {
        ...version,
        kind: "Heartbeat",
        generation: c.generation,
        visible: !visibility || visibility.visibilityState === "visible",
      })
    }
  }
  const show = () => {
    if (visibility?.visibilityState === "visible") heartbeat()
  }
  visibility?.addEventListener("visibilitychange", show)
  // WebKit keeps a worker running while a page that has gone still waits for its
  // lock. A new build would then wait for that worker.
  function leave(event: { readonly persisted?: boolean }) {
    if (event.persisted) return
    if (state._tag === "Active" || state._tag === "Connecting") state.connection.lock?.unwatch()
    ending?.unwatch()
  }
  const { window } = globalThis
  window?.addEventListener("pagehide", leave)
  return {
    request,
    subscribe,
    bad,
    heartbeat,
    close() {
      closed = true
      visibility?.removeEventListener("visibilitychange", show)
      window?.removeEventListener("pagehide", leave)
      if (state._tag === "Active" || state._tag === "Connecting") stop(state.connection, "lost")
      ending?.unwatch()
    },
  }
}

interface Local {
  readonly program: Program
  readonly context: Context.Context<object>
}
type Transport = ReturnType<typeof bridge>

// JSON.stringify would drop undefined fields, invoke getters and replace holes
// and non-finite values with null. Copy only own data, keeping the raw symbol
// out of the event and retaining a single immutable value for every attempt.
function frozenJson(value: unknown, seen = new Set<object>(), root = false): unknown {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value
  if (typeof value !== "object" || seen.has(value)) throw new TypeError("Expected JSON")
  seen.add(value)
  const array = Array.isArray(value)
  if (!array && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    throw new TypeError("Expected plain JSON")
  const entries: [string, unknown][] = []
  for (const key of Reflect.ownKeys(value)) {
    if ((root && key === Engine.EventPrimaryKeyTypeId) || (array && key === "length")) continue
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (
      typeof key !== "string" ||
      !field?.enumerable ||
      !("value" in field) ||
      (array && key !== String(entries.length))
    )
      throw new TypeError("Expected own data")
    entries.push([key, frozenJson(field.value, seen)])
  }
  if (array && entries.length !== value.length) throw new TypeError("Sparse array")
  seen.delete(value)
  return Object.freeze(array ? entries.map(([, item]) => item) : Object.fromEntries(entries))
}
function envelope(
  local: Local | undefined,
  target: Target,
  raw: unknown,
  options?: Engine.SendOptions | Engine.DiscardSendOptions,
) {
  const malformed = () => new Engine.MalformedEvent(target)
  return Effect.gen(function* () {
    const { event, key } = yield* Effect.try({
      try: () => {
        const event = frozenJson(raw, new Set(), true)
        const key: unknown = Object.getOwnPropertyDescriptor(raw, Engine.EventPrimaryKeyTypeId)?.value
        return { event, key }
      },
      catch: malformed,
    })
    if (
      !event ||
      typeof event !== "object" ||
      !("_tag" in event) ||
      typeof event._tag !== "string" ||
      (key !== undefined && typeof key !== "string") ||
      (key !== undefined && options?.messageId !== undefined && options.messageId !== key)
    )
      return yield* malformed()
    const address = event._tag
    let messageId = options?.messageId ?? key
    const discard = options?.discard
    let primaryKeyHeader: string | undefined
    const declaration = local?.program.events[address]
    if (local && declaration) {
      const schema = "prefix" in declaration ? declaration.schema : declaration
      const codec = Schema.make<Schema.Codec<unknown, unknown, object, never>>(schema.ast)
      const decoded = yield* Schema.decodeEffect(codec)({ ...event, _tag: address.split("/").at(-1) }).pipe(
        Effect.provideContext(local.context),
        Effect.mapError((error) => malformedEvent(target, address, error)),
      )
      if (PrimaryKey.isPrimaryKey(decoded)) {
        const derived = PrimaryKey.value(decoded)
        if (typeof derived !== "string" || (messageId !== undefined && derived !== messageId))
          return yield* malformed()
        messageId = derived
        primaryKeyHeader = deriveBrowserEventPrimaryKey(address, derived)
      }
    }
    return Object.freeze({
      op: "Send",
      ...target,
      event,
      ...(messageId !== undefined && { messageId }),
      ...(primaryKeyHeader !== undefined && { primaryKeyHeader }),
      ...(discard && { discard }),
    } as const)
  })
}
function arrayOf<A>(is: Guard<A>): Guard<readonly A[]> {
  return (raw): raw is readonly A[] => Array.isArray(raw) && raw.every((item) => is(item))
}
function maybe<A>(is: Guard<A>): Guard<A | undefined | null> {
  return (raw): raw is A | undefined | null => raw === null || raw === undefined || is(raw)
}
function inspection({ request, bad }: Transport): BrowserInspectApi {
  const errors = Schema.Union([Engine.StorageError, Engine.GenerationProtocolFailure])
  function read<A, I>(op: WireRequestOp, codec: Schema.Codec<A, I>) {
    return Effect.flatMap(
      request(op, errors, Schema.is(Schema.toEncoded(codec))),
      ({ value, connection }) =>
        Schema.decodeUnknownEffect(codec)(value).pipe(
          Effect.mapError(() => bad(connection, "Malformed " + op.op + " reply")),
        ),
    )
  }
  return {
    headCheckpoint: (target) =>
      Effect.map(
        read({ op: "InspectHeadCheckpoint", target }, Schema.NullishOr(Inspect.WireHead)),
        Option.fromNullishOr,
      ),
    members: (target) => read({ op: "InspectMembers", target }, Schema.Array(Inspect.Member)),
    steps: ({ chartName, instanceId, ...page }) =>
      Effect.map(
        read(
          { op: "InspectSteps", target: { chartName, instanceId }, ...page },
          Schema.Array(Inspect.WireStep),
        ),
        (rows) => rows.map((row) => ({ chartName, instanceId, ...row })),
      ),
    outboxPending: ({ chartName, instanceId, ...page }) =>
      read(
        { op: "InspectOutboxPending", target: { chartName, instanceId }, ...page },
        Schema.Array(Inspect.WireDuty),
      ),
    instancesByStatus: ({ after, ...args }) =>
      read(
        { op: "InspectInstancesByStatus", ...args, ...(after && { after: Inspect.millis(after)! }) },
        Schema.Array(Inspect.WireSummary),
      ),
    parkJournal: ({ chartName, instanceId, after, ...page }) =>
      read(
        {
          op: "InspectParkJournal",
          target: { chartName, instanceId },
          ...page,
          ...(after && { after: Inspect.millis(after)! }),
        },
        Schema.Array(Inspect.WireParkEntry),
      ),
  }
}
function services(transport: Transport) {
  const { request, subscribe, bad } = transport
  const charts = new Map<string, Local>()
  function install(chart: Declaration, context: Context.Context<object>) {
    const entry = charts.get(chart.name)
    if (entry) return entry.program.chart === chart ? entry : undefined
    const local = { program: compile(chart), context }
    charts.set(chart.name, local)
    for (const { site } of local.program.mounts) {
      if (site.kind !== "Child") continue
      const child = Migration.childChart(site)
      if (child) install(child, context)
    }
    return local
  }
  const declare: Engine.Driver["declare"] = (chart) =>
    Effect.gen(function* () {
      if (!Statechart.isStatechart(chart))
        return yield* new Engine.InvalidRegistrable({ chartName: "", reason: "UnrecognizedChart" })
      if (!install(chart, Context.makeUnsafe<object>((yield* Effect.context()).mapUnsafe)))
        return yield* new Engine.ChartRegistrationConflict({ chartName: chart.name })
    })
  function decode(
    chartName: string,
    instanceId: string,
    payload: WireSnapshotPayload,
    phase: "Read" | "Reply" = "Read",
  ): Effect.Effect<Snapshot.Frame, Engine.ChartNotRegistered | Engine.CheckpointIncompatible> {
    const local = charts.get(chartName)
    if (!local) return Effect.fail(new Engine.ChartNotRegistered({ chartName }))
    return Protocol.decodeWireSnapshot(local.program, instanceId, payload, {
      context: local.context,
      phase,
    }).pipe(Effect.tapError(reportRefused))
  }
  const changes: Engine.Driver["changes"] = (chartName, instanceId, opts) =>
    Stream.suspend(() => {
      // A message carries only whole numbers. Positions start at 1, so the worker
      // answers 0 with a history gap.
      let after = opts?.after && (Number.isSafeInteger(opts.after.seq) ? opts.after : { seq: 0 })
      return subscribe(
        () => ({ op: "Changes", chartName, instanceId, ...(after && { after }) }),
        Engine.ChangesError,
        Protocol.isWireChangeFrame,
      ).pipe(
        Stream.mapEffect(({ connection, value: { cursor, snapshot } }) =>
          Effect.gen(function* () {
            if (snapshot.seq !== cursor.seq || (after !== undefined && cursor.seq !== after.seq + 1))
              return yield* bad(connection, "Non-contiguous changes cursor or mismatched snapshot sequence")
            const frame = yield* decode(chartName, instanceId, snapshot)
            after = Object.freeze({ seq: cursor.seq })
            return { cursor: after, snapshot: frame }
          }),
        ),
        Stream.takeUntil((change) => change.snapshot._tag !== "Running"),
      )
    })
  function ledger(
    chartName: string,
    instanceId: string,
    wire: { readonly revision: number; readonly snapshot: WireSnapshotPayload },
  ) {
    return Effect.map(decode(chartName, instanceId, wire.snapshot), (snapshot) =>
      Object.freeze({
        snapshot,
        revision: wire.revision,
        providers: Object.freeze(Object.values(snapshot.facets.providers)),
      }),
    )
  }
  const observeView: Engine.Driver["observeView"] = (surface, instanceId, view, opts) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const chartName = surface.chart.name
        const target = { chartName, instanceId }
        const floor = opts?.after
        const mismatch = () =>
          new Engine.PositionMismatch({
            ...target,
            ...(floor && Number.isSafeInteger(floor.seq) && { floor: floor.seq }),
          })
        if (
          floor &&
          (floor.chart !== chartName ||
            floor.instance !== instanceId ||
            !Number.isSafeInteger(floor.seq) ||
            floor.seq < 1)
        )
          return yield* mismatch()
        if (
          !isView(surface) ||
          !Statechart.isStatechart(surface.chart) ||
          !Object.hasOwn(surface.viewIds, view)
        )
          return yield* new Engine.UnknownView({ ...target, view })
        const local = install(
          surface.chart,
          Context.makeUnsafe<object>((yield* Effect.context()).mapUnsafe),
        )
        if (!local) return yield* new Engine.UnknownView({ ...target, view })
        return changes(chartName, instanceId).pipe(
          Stream.filterEffect(({ snapshot }) =>
            !floor || snapshot.seq >= floor.seq
              ? Effect.succeed(true)
              : snapshot._tag === "Running"
                ? Effect.succeed(false)
                : Effect.fail(mismatch()),
          ),
          Stream.mapEffect(({ snapshot }) =>
            projectView(surface, view, snapshot).pipe(
              Effect.provideContext(local.context),
              Effect.map((value) => ({
                position: Object.freeze({ chart: chartName, instance: instanceId, seq: snapshot.seq }),
                value,
              })),
            ),
          ),
          Stream.changesWith((a, b) => ResourceProtocol.same(a.value, b.value)),
        )
      }),
    )
  function send(
    chartName: string,
    instanceId: string,
    event: unknown,
    opts: Engine.DiscardSendOptions,
  ): Effect.Effect<void, Engine.SendError>
  function send(
    chartName: string,
    instanceId: string,
    event: unknown,
    opts?: Engine.SendOptions,
  ): Effect.Effect<Engine.SendAck, Engine.SendError>
  function send(
    chartName: string,
    instanceId: string,
    event: unknown,
    opts?: Engine.SendOptions | Engine.DiscardSendOptions,
  ): Effect.Effect<Engine.SendAck | void, Engine.SendError> {
    return Effect.gen(function* () {
      const op = yield* envelope(charts.get(chartName), { chartName, instanceId }, event, opts)
      if (op.discard) {
        yield* request(
          op,
          Engine.SendError,
          (u): u is unknown => u === undefined || u === null || Protocol.isWireSendReply(u),
        )
        return
      }
      const { value, connection } = yield* request(op, Engine.SendError, Protocol.isWireSendReply)
      if (value.kind !== "Step" && value.kind !== "Receipt") return { outcome: value.kind }
      const position = value.kind === "Receipt" ? value.receipt.position : value.position
      if (position.chart !== chartName || position.instance !== instanceId)
        return yield* bad(connection, "Wrong command position")
      if (value.kind === "Receipt") {
        if (
          value.receipt.address !== op.event._tag ||
          (op.messageId !== undefined && value.receipt.key !== op.messageId)
        )
          return yield* bad(connection, "Wrong command receipt")
        return value.receipt
      }
      if (
        value.snapshot.seq !== position.seq ||
        value.meta.seq !== position.seq ||
        value.meta.instanceId !== instanceId ||
        !value.committed ||
        value.outcome !== "Handled"
      )
        return yield* bad(connection, "Invalid command step")
      const snapshot = yield* decode(chartName, instanceId, value.snapshot, "Reply")
      const { plan, book } = yield* Protocol.decodeWirePlan(
        snapshot,
        value,
        charts.get(chartName)!.context,
      ).pipe(Effect.tapError(reportRefused))
      const { meta, outcome, committed, microsteps, trace, family } = value
      return {
        outcome: "Handled" as const,
        position,
        meta,
        result: {
          outcome,
          meta,
          snapshot,
          committed,
          microsteps,
          trace,
          family,
          plan,
          book,
        },
      }
    })
  }
  const driver: Engine.Driver = {
    declare,
    register: () => Effect.fail(Protocol.protocolFailure("Register charts in the resident worker")),
    start: (chartName, instanceId, input) =>
      Effect.gen(function* () {
        const checked = yield* startInput({ chartName, instanceId }, input)
        const { value, connection } = yield* request(
          { op: "Start", chartName, instanceId, ...(checked && { input: checked }) },
          Engine.StartError,
          Protocol.isStartAck,
        )
        if (value.position.chart !== chartName || value.position.instance !== instanceId)
          return yield* bad(connection, "Wrong start position")
        return value
      }),
    send,
    changes,
    snapshot: (chartName, instanceId) =>
      Effect.flatMap(
        request(
          { op: "Snapshot", chartName, instanceId },
          Engine.SnapshotError,
          Protocol.isWireSnapshotPayload,
        ),
        (r) => decode(chartName, instanceId, r.value),
      ),
    interrupt: (chartName, instanceId) =>
      Effect.flatMap(
        request(
          { op: "Interrupt", chartName, instanceId },
          Engine.InterruptError,
          Protocol.isWireSnapshotPayload,
        ),
        (r) => decode(chartName, instanceId, r.value, "Reply"),
      ),
    resourceLedger: (chartName, instanceId) =>
      Effect.flatMap(
        request(
          { op: "ResourceLedger", chartName, instanceId },
          Engine.SnapshotError,
          Protocol.isWireLedgerPayload,
        ),
        (r) => ledger(chartName, instanceId, r.value),
      ),
    observeLedger: (chartName, instanceId) =>
      subscribe(
        () => ({ op: "ObserveLedger", chartName, instanceId }),
        Engine.SnapshotError,
        Protocol.isWireLedgerPayload,
      ).pipe(
        Stream.changesWith(
          (a, b) => a.value.revision === b.value.revision && a.value.snapshot.seq === b.value.snapshot.seq,
        ),
        Stream.mapEffect((r) => ledger(chartName, instanceId, r.value)),
      ),
    awaitTerminal: (chartName, instanceId) =>
      changes(chartName, instanceId).pipe(
        Stream.filter((c) => c.snapshot._tag !== "Running"),
        Stream.runHead,
        Effect.flatMap((o) =>
          Effect.fromOption(o, () => Protocol.protocolFailure("Changes ended before termination")),
        ),
        Effect.map((c) => c.snapshot),
      ),
    timeline: (chartName, instanceId, options) =>
      Effect.map(
        request(
          { op: "Timeline", chartName, instanceId, ...(options && { options }) },
          Engine.TimelineError,
          Protocol.isTimeline,
        ),
        (r) => r.value,
      ),
    observeView,
    readView: (...args) =>
      observeView(...args).pipe(
        Stream.runHead,
        Effect.flatMap((o) =>
          Effect.fromOption(o, () => Protocol.protocolFailure("View ended before delivery")),
        ),
      ),
  }
  const resolve = (op: "RedriveParked" | "InterruptParked") => (input: Engine.ParkRequest) =>
    Effect.map(request({ op, request: input }, Engine.ResolveError, Protocol.isDisposition), (r) => r.value)
  const ops: Engine.Ops = {
    listParked: (chartName) =>
      Effect.map(
        request({ op: "ListParked", chartName }, Engine.InspectError, arrayOf(Protocol.isIncident)),
        (r) => r.value,
      ),
    redriveOutbox: (chartName, instanceId, rowIds) =>
      Effect.asVoid(
        request(
          { op: "RedriveOutbox", chartName, instanceId, ...(rowIds && { rowIds }) },
          Engine.ResolveError,
          (value): value is null => value === null,
        ),
      ),
    redriveParked: resolve("RedriveParked"),
    interruptParked: resolve("InterruptParked"),
    disposition: (target, requestId) =>
      Effect.map(
        request(
          { op: "Disposition", target, requestId },
          Engine.InspectError,
          maybe(Protocol.isDisposition),
        ),
        (r) => r.value ?? undefined,
      ),
    incident: (target, incidentId) =>
      Effect.map(
        request({ op: "Incident", target, incidentId }, Engine.InspectError, maybe(Protocol.isIncident)),
        (r) => r.value ?? undefined,
      ),
  }
  return Context.make(Engine.StatechartEngine, driver).pipe(
    Context.add(Engine.StatechartOps, ops),
    Context.add(BrowserInspect, inspection(transport)),
  )
}

export function layerResident(
  options: ResidentClientOptions,
): Layer.Layer<
  Engine.StatechartEngine | Engine.StatechartOps | BrowserInspect,
  Engine.GenerationProtocolFailure
> {
  return Layer.effectContext(
    Effect.gen(function* () {
      if (!options.workerName?.trim()) return yield* Protocol.protocolFailure("A worker name is required")
      const interval = options.heartbeatIntervalMs ?? 30000
      const attempts = options.maxSuccessionAttempts ?? 16
      if (!Number.isFinite(interval) || interval <= 0 || !Number.isSafeInteger(attempts) || attempts < 0)
        return yield* Protocol.protocolFailure("Invalid heartbeat interval or succession limit")
      if (!options.workerFactory) {
        if (globalThis.isSecureContext === false)
          return yield* Protocol.protocolFailure("A secure context is required")
        if (typeof globalThis.SharedWorker !== "function")
          return yield* Protocol.protocolFailure("SharedWorker is unavailable")
        if (typeof globalThis.navigator?.locks?.request !== "function")
          return yield* Protocol.protocolFailure("Web Locks are unavailable")
      }
      const open = options.workerFactory ?? ((url, init) => new globalThis.SharedWorker(url, init))
      const locks: LockManagerLike | undefined = globalThis.navigator?.locks
      // Held until this tab closes, so that the worker can drop its subscriptions.
      const tabLock = locks && "motive-browser/tab/" + globalThis.crypto.randomUUID()
      if (locks && tabLock) yield* takeLock(locks, tabLock)
      const tab = yield* Effect.acquireRelease(
        Effect.try({
          try: () => bridge(options, open, locks, tabLock),
          catch: () => Protocol.protocolFailure("Could not initialize the tab connection"),
        }),
        (t) => Effect.sync(() => t.close()),
      )
      yield* Effect.forkScoped(
        Effect.forever(Effect.andThen(Effect.sleep(Duration.millis(interval)), Effect.sync(tab.heartbeat))),
      )
      return services(tab)
    }),
  )
}
