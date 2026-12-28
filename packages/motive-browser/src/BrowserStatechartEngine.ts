import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Layer,
  Option,
  Schema,
  Queue,
  Stream,
  Fiber,
  Scope,
} from "effect"
import { BrowserMigrationParticipant } from "./BrowserMigration.js"
import * as Original from "@radiantops/motive/internal"
import { Engine } from "@radiantops/motive/driver"
import { encodeFault, record } from "./BrowserCodec.js"
import { BeforeOpen, nameOf, beginRequest, dropLeftPages, onReleased, takeLock } from "./Locks.js"
import * as Inspect from "./InspectCodec.js"
import * as Protocol from "./Protocol.js"
import { makeBrowserRuntime, type BrowserRuntime, type RuntimeOptions, whoOf } from "./BrowserRuntime.js"
import {
  BrowserInspect,
  IndexedDbStorageService,
  IndexedDbStoreAccessError,
  IndexedDbStoreShapeError,
  RecoveryReadiness,
} from "./StorageContract.js"
import {
  BrowserWireVersion,
  type ClientWireMessage,
  type WorkerWireMessage,
  type PortLike,
  type PortMessageEvent,
  type SharedWorkerHostLike,
  type SharedWorkerConnectEvent,
  type LockManagerLike,
  type WireRequestOp,
  type WireStreamOp,
} from "./WireContract.js"

export class GenerationRuntime extends Context.Service<GenerationRuntime, BrowserRuntime>()(
  "@radiantops/motive-browser/Generation",
) {}
/** The generation owns both the runtime and migration authority. The
 * BrowserGeneration tag still yields the runtime used by runResident. */
export const BrowserGeneration = GenerationRuntime
export type BrowserGeneration = GenerationRuntime | BrowserMigrationParticipant
export type GenerationServices =
  | Engine.StatechartEngine
  | Engine.StatechartOps
  | BrowserInspect
  | RecoveryReadiness
  | GenerationRuntime
  | BrowserMigrationParticipant
export interface BrowserOptions<E, R> extends RuntimeOptions {
  readonly beforeReady: Effect.Effect<unknown, E, R>
}

/** Each generation owns an independent registration memo map. Recovery sees
 * the complete vocabulary, and only a ready, sealed generation admits tabs. */
export function layer<ROut, E, RIn, EReady = never, RReady = never>(
  registrations: Layer.Layer<ROut, E, RIn> &
    ([Engine.StatechartEngine] extends [NoInfer<RIn>]
      ? unknown
      : {
          readonly BrowserLayerMustRequireStatechartEngine: "Pass an open chart.toLayer() registration. The resident worker supplies the engine."
        }),
  options: BrowserOptions<EReady, RReady>,
): Layer.Layer<
  GenerationServices | ROut,
  E | EReady | Engine.StorageError | Engine.GenerationProtocolFailure,
  | IndexedDbStorageService
  | Exclude<RIn, GenerationServices>
  | Exclude<Exclude<RReady, GenerationServices | ROut | IndexedDbStorageService>, Scope.Scope>
> {
  return Layer.effectContext(
    Effect.gen(function* () {
      const store = yield* IndexedDbStorageService
      if (globalThis.isSecureContext === false || typeof globalThis.crypto?.randomUUID !== "function")
        return yield* new Engine.GenerationProtocolFailure({ reason: "SecureBrowserContextRequired" })
      // One worker has the store at a time, so whoever left a reservation open has ended.
      if (store.migration) yield* store.migration.recover(Infinity, yield* Clock.currentTimeMillis)
      const runtime = yield* makeBrowserRuntime(store, options, true)
      const services = Context.make(Engine.StatechartEngine, runtime.driver).pipe(
        Context.add(Engine.StatechartOps, runtime.ops),
        Context.add(BrowserInspect, store.inspect),
        Context.add(RecoveryReadiness, { awaitReady: runtime.awaitReady }),
        Context.add(BrowserGeneration, runtime),
        Context.add(BrowserMigrationParticipant, runtime.migration),
      )
      const installed = yield* Layer.buildWithMemoMap(
        registrations,
        yield* Layer.makeMemoMap,
        yield* Effect.scope,
      ).pipe(Effect.provideContext(services))
      const generation = Context.merge(installed, services)
      yield* runtime.awaitReady
      yield* Effect.provideContext(
        options.beforeReady,
        Context.add(generation, IndexedDbStorageService, store),
      )
      runtime.sealVocabulary()
      return generation
    }),
  )
}

function serve(runtime: BrowserRuntime, op: WireRequestOp): Effect.Effect<unknown, Engine.Fault> {
  const { driver, ops, inspect } = runtime
  switch (op.op) {
    case "Start":
      return driver.start(op.chartName, op.instanceId, op.input)
    case "Send":
      return runtime.wireSend(op, op.event, op)
    case "Snapshot":
      return runtime.wireSnapshot(whoOf(op))
    case "ResourceLedger":
      return runtime.wireLedger(whoOf(op))
    case "Timeline":
      return driver.timeline(op.chartName, op.instanceId, op.options)
    case "Interrupt":
      return runtime.wireInterrupt(whoOf(op))
    case "RedriveOutbox":
      return Effect.as(ops.redriveOutbox(op.chartName, op.instanceId, op.rowIds), null)
    case "ListParked":
      return ops.listParked(op.chartName)
    case "RedriveParked":
      return ops.redriveParked(op.request)
    case "InterruptParked":
      return ops.interruptParked(op.request)
    case "Disposition":
      return ops.disposition(op.target, op.requestId)
    case "Incident":
      return ops.incident(op.target, op.incidentId)
    case "InspectHeadCheckpoint":
      return Effect.map(inspect.headCheckpoint(op.target), (head) =>
        Option.match(head, {
          onNone: () => null,
          onSome: Schema.encodeSync(Inspect.WireHead),
        }),
      )
    case "InspectMembers":
      return Effect.map(inspect.members(op.target), Schema.encodeSync(Schema.Array(Inspect.Member)))
    case "InspectSteps":
      return Effect.map(inspect.steps({ ...op, ...op.target }), (rows) =>
        rows.map(({ rules, ...row }) =>
          Schema.encodeSync(Inspect.WireStep)({ ...row, ...(rules != null && { rules }) }),
        ),
      )
    case "InspectOutboxPending":
      return Effect.map(inspect.outboxPending({ ...op, ...op.target }), (rows) =>
        rows.map((row) => Schema.encodeSync(Inspect.WireDuty)(row)),
      )
    case "InspectInstancesByStatus":
      return Effect.map(
        inspect.instancesByStatus({
          chartName: op.chartName,
          status: op.status,
          ...Inspect.cursor(op.after),
          ...(op.limit !== undefined && { limit: op.limit }),
        }),
        (rows) => rows.map((row) => Schema.encodeSync(Inspect.WireSummary)(row)),
      )
    case "InspectParkJournal":
      return Effect.map(
        inspect.parkJournal({
          ...op.target,
          ...Inspect.cursor(op.after),
          ...(op.limit !== undefined && { limit: op.limit }),
        }),
        (rows) => rows.map((row) => Schema.encodeSync(Inspect.WireParkEntry)(row)),
      )
  }
}
function watch(runtime: BrowserRuntime, op: WireStreamOp): Stream.Stream<unknown, Engine.Fault> {
  return op.op === "Changes"
    ? runtime.wireChanges(whoOf(op), op.after)
    : runtime.wireObserveLedger(whoOf(op))
}

export interface ResidentOptions {
  readonly worker: SharedWorkerHostLike
  /** The browser's own Web Locks unless given. Without any, the worker fails. */
  readonly locks?: LockManagerLike | undefined
  /** Defaults to a unique name for the database and namespace. Keep any
   * existing override until all generations agree on the same name. */
  readonly lockName?: string
  readonly onRetire?: Effect.Effect<void>
  readonly retireTimeoutMs?: number
  /** How many requests one tab can have unanswered. A request beyond these is
   * answered at once with `RequestCapacityExceeded`. Defaults to 1,024. */
  readonly maximumRequestsPerTab?: number
  /** How many streams one tab can have open. Defaults to 256. */
  readonly maximumStreamsPerTab?: number
  /** How many messages from all tabs wait for the worker to read them.
   * Defaults to 4,096. */
  readonly inboxCapacity?: number
}
const limit = (value: number | undefined, fallback: number, name: string) => {
  const chosen = value ?? fallback
  if (!Number.isSafeInteger(chosen) || chosen < 1)
    throw new RangeError(name + " must be a positive integer, not " + String(value))
  return chosen
}

interface Peer {
  readonly port: PortLike
  readonly streams: Map<string, Fiber.Fiber<void>>
  /** Requests this tab is waiting for. */
  requests: number
  readonly close: () => void
  /** Close a port whose tab may still be listening. */
  readonly drop: () => void
  readonly post: (message: WorkerWireMessage) => void
  clientId?: string
  unwatch?: () => void
}
interface Inbound {
  readonly peer: Peer
  readonly message: ClientWireMessage
}
type Addressed = WireRequestOp | WireStreamOp
/** Whom a refused request was for. Only the operator's list has no instance. */
function addressOf(op: Addressed) {
  if ("target" in op) return whoOf(op.target)
  if ("request" in op) return whoOf(op.request.target)
  return { chartName: op.chartName, instanceId: "instanceId" in op ? op.instanceId : "" }
}
const refusal = (op: Addressed, capacity: number) =>
  encodeFault(new Engine.RequestCapacityExceeded({ ...addressOf(op), capacity }))

/** Why a worker could not start, in the app's own terms. */
function startFailure(cause: Cause.Cause<unknown>) {
  for (const { error } of cause.reasons.filter(Cause.isFailReason)) {
    if (
      error instanceof IndexedDbStoreAccessError ||
      error instanceof IndexedDbStoreShapeError ||
      error instanceof Engine.GenerationProtocolFailure
    )
      return error.reason
    if (record(error) && typeof error._tag === "string" && error._tag) return error._tag
  }
  return undefined
}

/** Answer every tab at once, and queue its Hello. Neither a pending Web Lock nor
 * a long recovery pass lets a page bypass beforeReady. The worker closes when
 * this ends, because the browser would keep sending new tabs to it. */
export function runResident<E = never, R = never>(
  source: Layer.Layer<BrowserGeneration, E, R>,
  options: ResidentOptions,
) {
  return runWithRuntime(source, options)
}

/** @internal Adapter tests can also attach a generation they have already built. */
export function runWithRuntime<E = never, R = never>(
  source: Layer.Layer<BrowserGeneration, E, R> | BrowserRuntime,
  options: ResidentOptions,
): Effect.Effect<void, E | Engine.GenerationProtocolFailure, Exclude<R, Scope.Scope>> {
  return Effect.suspend(() => {
    const { worker } = options
    const maximumRequests = limit(options.maximumRequestsPerTab, 1024, "maximumRequestsPerTab")
    const maximumStreams = limit(options.maximumStreamsPerTab, 256, "maximumStreamsPerTab")
    const inboxCapacity = limit(options.inboxCapacity, 4096, "inboxCapacity")
    const locks: LockManagerLike | undefined = options.locks ?? globalThis.navigator?.locks
    let alive: ReturnType<typeof beginRequest> | undefined
    const serveTabs = Effect.gen(function* () {
      const inbox = yield* Queue.bounded<Inbound>(inboxCapacity)
      const drained = yield* Deferred.make<void>()
      const visited = yield* Deferred.make<void>()
      const peers = new Map<PortLike, Peer>()
      const awaiting = new Set<Peer>()
      const greeting = {
        __motiveBrowser: BrowserWireVersion,
        kind: "Greeting",
        versions: [BrowserWireVersion],
      } as const
      // Undefined until this worker holds the lock it is about to name.
      let status: { status: string; lock?: string; reason?: string } | undefined
      let retiring: string | undefined
      function greet(peer: Peer) {
        if (status) peer.post({ ...greeting, ...status })
      }
      function announce(next: { status: string; reason?: string }) {
        status = { ...status, ...next }
        for (const peer of peers.values()) greet(peer)
      }
      function acknowledge(peer: Peer) {
        if (awaiting.delete(peer) && awaiting.size === 0) Deferred.doneUnsafe(drained, Effect.void)
      }
      function hello(peer: Peer, message: Extract<ClientWireMessage, { kind: "Hello" }>) {
        // A tab uses one port at a time. This Hello can also be a late one from a
        // port the tab gave up on, so tell the other port that it is closed.
        for (const other of peers.values())
          if (other !== peer && other.clientId === message.clientId) other.drop()
        peer.clientId = message.clientId
        peer.unwatch?.()
        if (message.lock !== undefined && locks)
          peer.unwatch = onReleased(locks, message.lock, peer.close, peer.drop)
      }
      function attach(port: PortLike) {
        if (peers.has(port)) return
        const streams = new Map<string, Fiber.Fiber<void>>()
        function message({ data: raw }: PortMessageEvent) {
          const parsed = Protocol.parseClientWireMessage(raw)
          if (parsed._tag === "Ignore") return
          if (parsed._tag === "Malformed") return refuse(raw)
          const data = parsed.message
          if (data.kind === "Hello") hello(peer, data)
          if (retiring !== undefined) {
            if (data.kind === "RetireAck" && data.generation === retiring) acknowledge(peer)
            return
          }
          if (!Queue.offerUnsafe(inbox, { peer, message: data })) overflow(data)
        }
        // The worker is so far behind that it has no room for this message.
        // Answer a request or stream at once. Anything else would be lost, so the
        // tab has to connect again.
        function overflow(data: ClientWireMessage) {
          if (data.kind !== "Request" && data.kind !== "StreamOpen") return drop()
          const error = refusal(data.op, inboxCapacity)
          const reply = { __motiveBrowser: BrowserWireVersion, generation: data.generation } as const
          if (data.kind === "Request")
            return peer.post({ ...reply, kind: "Response", requestId: data.requestId, ok: false, error })
          peer.post({ ...reply, kind: "StreamEnd", streamId: data.streamId, error })
        }
        // A newer tab can ask for something this release does not have. Answer
        // that request alone, so the tab keeps its other work.
        function refuse(raw: unknown) {
          if (!record(raw) || typeof raw.generation !== "string" || !raw.generation) return drop()
          const reply = { __motiveBrowser: BrowserWireVersion, generation: raw.generation } as const
          const error = Protocol.encodeWireFault(
            Protocol.protocolFailure("UnsupportedRequest", raw.generation),
          )
          if (raw.kind === "Request" && typeof raw.requestId === "string" && raw.requestId)
            return peer.post({ ...reply, kind: "Response", requestId: raw.requestId, ok: false, error })
          if (raw.kind === "StreamOpen" && typeof raw.streamId === "string" && raw.streamId)
            return peer.post({ ...reply, kind: "StreamEnd", streamId: raw.streamId, error })
          drop()
        }
        function close() {
          if (!peers.delete(port)) return
          peer.unwatch?.()
          port.removeEventListener("message", message)
          port.removeEventListener("messageerror", drop)
          for (const fiber of streams.values()) fiber.interruptUnsafe()
          streams.clear()
          acknowledge(peer)
          port.close()
        }
        // No browser tells a tab that its port was closed. Without a lock to
        // wait for, `closing` means connect again now.
        function drop() {
          if (!peers.has(port)) return
          try {
            port.postMessage({ ...greeting, status: "closing" } satisfies WorkerWireMessage)
          } catch {
            // The tab has gone.
          }
          close()
        }
        const peer: Peer = {
          port,
          streams,
          requests: 0,
          close,
          drop,
          post(data) {
            if (!peers.has(port)) return
            try {
              port.postMessage(data)
            } catch {
              drop()
            }
          },
        }
        peers.set(port, peer)
        port.addEventListener("message", message)
        port.addEventListener("messageerror", drop)
        port.start?.()
        // Do not wait for the Hello. A worker that is about to end must first
        // name the lock that this tab has to wait for.
        greet(peer)
        Deferred.doneUnsafe(visited, Effect.void)
      }
      function connect(event: SharedWorkerConnectEvent) {
        for (const port of event.ports) attach(port)
      }
      function closeAll() {
        for (const peer of peers.values()) peer.close()
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => worker.addEventListener("connect", connect)),
        () =>
          Effect.sync(() => {
            worker.removeEventListener("connect", connect)
            closeAll()
          }),
      )
      const start = Effect.gen(function* () {
        const failed = new Engine.GenerationProtocolFailure({ reason: "ResidentLockUnavailable" })
        if (typeof locks?.request !== "function") return yield* failed
        if (options.lockName !== undefined && !options.lockName.trim())
          return yield* Protocol.protocolFailure("A lock name is required")
        const lock = "motive-browser/worker/" + globalThis.crypto.randomUUID()
        const held = yield* Deferred.make<void, Engine.GenerationProtocolFailure>()
        alive = yield* Effect.try({
          try: () => beginRequest(locks, lock, held, failed),
          catch: () => failed,
        })
        yield* Deferred.await(held)
        status = { status: "waiting", lock }
        announce({ status: "waiting" })
        const scope = yield* Effect.scope
        let acquired: string | undefined
        const acquire = (name: string) =>
          Effect.gen(function* () {
            if (acquired === name) return
            if (acquired !== undefined) return yield* failed
            yield* Effect.raceFirst(takeLock(locks, name), dropLeftPages(locks)).pipe(
              Effect.provideService(Scope.Scope, scope),
            )
            acquired = name
            announce({ status: "starting" })
          })
        if (options.lockName !== undefined) yield* acquire(options.lockName)
        const runtime =
          "driver" in source
            ? source
            : Context.get(
                yield* Layer.build(source).pipe(
                  Effect.provideService(BeforeOpen, acquired ? undefined : acquire),
                ),
                BrowserGeneration,
              )
        if (!acquired) yield* acquire(nameOf(runtime))
        if (!runtime.isSealed())
          return yield* new Engine.GenerationProtocolFailure({ reason: "UnsealedGeneration" })
        return runtime
      })
      const runtime = yield* start.pipe(
        Effect.onError((cause) =>
          Effect.gen(function* () {
            if (Cause.hasInterruptsOnly(cause)) return announce({ status: "closing" })
            // A real worker exists because a page connected. Wait for that page,
            // or it never learns why.
            if (worker.close) yield* Effect.timeoutOption(Deferred.await(visited), "1 second")
            const reason = startFailure(cause)
            announce({ status: "failed", ...(reason && { reason }) })
          }),
        ),
      )
      status = { ...status, status: "ready" }
      const { generation } = runtime
      const base = { __motiveBrowser: BrowserWireVersion, generation } as const
      const scope = yield* Effect.scope
      /** A tab waits until it is answered, so also answer when the app's code
       * interrupts itself or throws what no engine error describes. */
      function outcome<A, R>(request: Effect.Effect<A, Engine.Fault, R>) {
        const message = "A tab's request ended without an answer"
        return request.pipe(
          Effect.catchCause((cause) => {
            const failed = cause.reasons.find(Cause.isFailReason)
            // The reply has room for one error.
            if (failed)
              return Effect.andThen(
                Original.reportUnseen(cause, Original.outcomes.unseen, {}),
                Effect.fail(failed.error),
              )
            return Original.report(cause, message, {}).pipe(
              // A thrown value can change or throw when read again, even after a type guard.
              Effect.flatMap((told) => (told ? Effect.void : Effect.ignoreCause(Effect.logError(message)))),
              Effect.andThen(Effect.fail(Protocol.protocolFailure("RequestStopped", generation))),
            )
          }),
          Effect.result,
        )
      }
      function dispatch({ peer, message: m }: Inbound) {
        return Effect.gen(function* () {
          if (!peers.has(peer.port) || retiring !== undefined) return
          if (m.kind !== "Hello" && m.generation !== generation) return peer.drop()
          switch (m.kind) {
            case "Hello":
              return peer.post({
                ...base,
                kind: "Welcome",
                charts: runtime.registeredChartNames(),
                storeId: runtime.storeId,
              })
            case "Heartbeat":
              yield* runtime.nudgeDeadlines
              return peer.post({ ...base, kind: "HeartbeatAck" })
            case "RetireAck":
              return
            case "Request": {
              const { requestId } = m
              if (peer.requests >= maximumRequests)
                return peer.post({
                  ...base,
                  kind: "Response",
                  requestId,
                  ok: false,
                  error: refusal(m.op, maximumRequests),
                })
              peer.requests++
              const reply = Effect.gen(function* () {
                const result = yield* outcome(serve(runtime, m.op))
                if (retiring !== undefined || !peers.has(peer.port)) return
                peer.post({
                  ...base,
                  kind: "Response",
                  requestId,
                  ...(result._tag === "Failure"
                    ? { ok: false, error: encodeFault(result.failure) }
                    : { ok: true, value: result.success }),
                })
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    peer.requests--
                  }),
                ),
              )
              yield* Effect.forkIn(reply, scope)
              return
            }
            case "StreamOpen": {
              const { streamId } = m
              if (peer.streams.has(streamId)) return peer.drop()
              if (peer.streams.size >= maximumStreams)
                return peer.post({
                  ...base,
                  kind: "StreamEnd",
                  streamId,
                  error: refusal(m.op, maximumStreams),
                })
              const consume = Effect.gen(function* () {
                const result = yield* outcome(
                  Stream.runForEach(watch(runtime, m.op), (frame) =>
                    Effect.sync(() => {
                      if (retiring === undefined && peer.streams.has(streamId))
                        peer.post({ ...base, kind: "StreamFrame", streamId, frame })
                    }),
                  ),
                )
                if (!peer.streams.delete(streamId)) return
                peer.post({
                  ...base,
                  kind: "StreamEnd",
                  streamId,
                  ...(result._tag === "Failure" && { error: encodeFault(result.failure) }),
                })
              })
              const fiber = yield* Effect.forkIn(consume, scope)
              peer.streams.set(streamId, fiber)
              return
            }
            case "StreamClose": {
              const fiber = peer.streams.get(m.streamId)
              peer.streams.delete(m.streamId)
              if (fiber) yield* Fiber.interrupt(fiber)
              return
            }
          }
        })
      }
      yield* Effect.forkIn(Effect.forever(Effect.flatMap(Queue.take(inbox), dispatch)), scope)
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          retiring = generation
          status = { ...status, status: "closing" }
          for (const peer of peers.values()) awaiting.add(peer)
          for (const peer of peers.values()) peer.post({ ...base, kind: "Retiring" })
          if (awaiting.size)
            yield* Effect.timeoutOrElse(Deferred.await(drained), {
              duration: options.retireTimeoutMs ?? 250,
              orElse: () => Effect.void,
            })
          closeAll()
        }),
      )
      yield* Effect.raceAllFirst([
        options.onRetire ?? Effect.never,
        // Every later read and write would fail.
        Effect.andThen(runtime.storeClosed, Effect.logWarning("Browser database closed")),
      ])
    })
    return Effect.scoped(serveTabs).pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          // Ending the worker releases its lock. Releasing it by hand would tell
          // tabs to connect while the browser still sends them to this worker.
          if (!worker.close) return alive?.close ?? Effect.void
          worker.close()
          return Effect.void
        }),
      ),
    )
  })
}
export const BrowserStatechartEngine = { layer, runResident }
