import { StatechartEngine as Engine, type View } from "@radiantops/motive"
import { Clock, Effect, type Layer, Predicate, Queue, Schedule, Schema, Stream } from "effect"
import { RpcClientError } from "effect/rpc"
import { Query } from "effect/ui"
import type { Lost } from "./Render.js"

type Result<A, Chart extends string, Id extends string> = View.Positioned<A, Chart, Id>
type After<Chart extends string, Id extends string> = View.Coordinate<Chart, Id>
type Free = Query.Service.NoServices
export interface ViewService {
  readonly "@radiantops/motive-ui-effect/View": unique symbol
}

type Sends<H> = H extends { readonly send: infer S extends object } ? S : {}
export interface ViewSource<Chart extends string, Id extends string, A, E, H extends object> {
  readonly _tag: "ViewSource"
  readonly send: Sends<H>
  readonly query: Query.StreamService<
    ViewService,
    string,
    Schema.Struct<{}>,
    Schema.Codec<Result<A, Chart, Id> | Lost<E>, unknown>,
    Schema.Codec<E, unknown>
  >
  readonly args: () => {}
  readonly restore: false
  readonly dropPrevious: true
  readonly layer: Layer.Layer<ViewService>
  readonly readAfter: (position: After<Chart, Id>) => Effect.Effect<Result<A, Chart, Id>, E>
}

// A handle normally lives for one session. Replacing it on reconnect can
// retain just positions by passing the same session object to both bindings.
interface Entry {
  readonly schema: Free
  readonly error: Free
  readonly fault: Free
  highest?: number
  query?: object
}
const sessions = new WeakMap<object, Map<string, Entry>>()
function entryFor(session: object, key: string, spec: View.Spec<Free, Free>, fault: Free): Entry {
  let entries = sessions.get(session)
  if (!entries) sessions.set(session, (entries = new Map()))
  let entry = entries.get(key)
  if (!entry) {
    entry = { schema: spec.schema, error: spec.error, fault }
    entries.set(key, entry)
  } else if (entry.schema !== spec.schema || entry.error !== spec.error || entry.fault !== fault) {
    throw new TypeError("Conflicting Motive view codecs for " + key)
  }
  return entry
}

// Tapping the handle's own commands also covers a disconnect between a
// successful mutation and its next (possibly suppressed) View frame.
function track<Chart extends string, Id extends string>(
  tree: object,
  remember: (position: After<Chart, Id>) => void,
): object {
  function wrap<Args extends readonly unknown[], E, R>(
    run: (...args: Args) => Effect.Effect<View.Handled<View.Identity<Chart>, Id>, E, R>,
  ) {
    return (...args: Args) =>
      Effect.tap(run(...args), (receipt) => Effect.sync(() => remember(receipt.position)))
  }
  return Object.fromEntries(
    Object.entries(tree).map(([key, leaf]) => [
      key,
      typeof leaf === "function" ? wrap(leaf) : track(leaf, remember),
    ]),
  )
}

// Only failures that can clear up by themselves reopen a View. Everything else
// is an answer, and hides the last value: a refusal, a View error, bad data.

// Going away, connection lost, a request that was too large, restarting, try
// again later and bad gateway. The request was another call's, never a View's.
const closes = [1001, 1006, 1009, 1012, 1013, 1014]
const statuses = [408, 429, 502, 503, 504]
// The SQL reasons that Effect marks as retryable.
const reads = [
  "SQL/ConnectionError",
  "SQL/DeadlockError",
  "SQL/SerializationError",
  "SQL/LockTimeoutError",
  "SQL/StatementTimeoutError",
]
const cuts = ["ECONNRESET", "EPIPE", "ETIMEDOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET"]

function dropped(error: unknown): boolean {
  if (error instanceof Engine.StorageError) return reads.includes(error.operation)
  if (
    error instanceof Engine.GenerationDisconnected ||
    error instanceof Engine.RuntimeStopped ||
    error instanceof Engine.RequestRoutingUnavailable ||
    error instanceof Engine.RequestCapacityExceeded
  )
    return true
  if (!(error instanceof RpcClientError.RpcClientError)) return false
  const { reason } = error
  switch (reason._tag) {
    case "SocketCloseError":
      return closes.includes(reason.code)
    case "SocketOpenError":
    case "SocketReadError":
    case "SocketWriteError":
    // Effect starts a crashed worker again.
    case "WorkerReceiveError":
      return true
    case "HttpError":
      return droppedHttp(reason.kind, reason.cause)
    default:
      return false
  }
}
function droppedHttp(kind: string, cause: unknown): boolean {
  if (kind === "TransportError") return true
  if (!Predicate.hasProperty(cause, "response") || !Predicate.hasProperty(cause.response, "status"))
    return false
  const { status } = cause.response
  // A response that stops partway fails while its body is being read, after a
  // successful status. Its cause tells that apart from a body with bad data.
  if (kind === "DecodeError")
    return status === 200 && Predicate.hasProperty(cause, "cause") && cut(cause.cause)
  return typeof status === "number" && statuses.includes(status)
}
/** Fetch reports a lost body as a TypeError. Node adds the socket's error. */
function cut(error: unknown): boolean {
  const inner = Predicate.hasProperty(error, "cause") ? error.cause : undefined
  if (error instanceof TypeError) return inner === undefined || cut(inner)
  return Predicate.hasProperty(error, "code") && typeof error.code === "string" && cuts.includes(error.code)
}
/** A response that ended before the call did, as a proxy's time limit ends it.
 * Effect names the unanswered request as the cause. Bad data has another one. */
function unfinished(error: unknown): boolean {
  if (!(error instanceof RpcClientError.RpcClientError)) return false
  const { reason } = error
  return reason._tag === "RpcClientDefect" && Predicate.isTagged(reason.cause, "Request")
}

/** How long the last value stays on screen once its connection is known to be
 * lost. A browser cannot tell a refused connection from a lost one, so this also
 * limits how long a value can outlive the permission to see it. */
const STALE_LIMIT_MILLIS = 30_000
/** A connection that lasted this long starts the retry delays over. */
const STABLE_MILLIS = 10_000
const delayMillis = (tries: number) => Math.min(500 * 1.5 ** tries, 5_000)

interface Outage<E> extends Lost<E> {
  readonly at: number
}
/** Every value this client was sent, with its outage once it is out of date. A
 * refresh keeps the value but starts a new stream, which looks here for both. A
 * value from server HTML is absent, so the first failure hides it. */
const outageOf = new WeakMap<object, Outage<unknown> | undefined>()

type Views = Readonly<Record<string, View.Spec>>
type Accepted = View.Source["accepts"][number]

/** One Query entry per chart, instance and view. The first frame is encoded
 * with its position so hydration can reopen the stream at that floor. */
export function fromView<
  const Chart extends string,
  const N extends string,
  D extends Views & Readonly<Record<N, View.Spec<Free, Free>>>,
  const Id extends string,
  A extends Accepted,
  F extends Free = Schema.Never,
  Mode extends "local" | "remote" = "local" | "remote",
  ES = never,
>(
  surface: { readonly chart: View.Identity<Chart>; readonly views: D; readonly send: readonly A[] },
  handle: View.Bound<
    Chart,
    NoInfer<D>,
    NoInfer<A>,
    Id,
    Engine.ViewClientError | NoInfer<F["Type"]>,
    ES,
    Mode
  >,
  name: N,
  options?: {
    readonly session?: object
    readonly scope?: string
    readonly fault?: F
  },
): ViewSource<
  Chart,
  Id,
  D[N]["schema"]["Type"],
  D[N]["error"]["Type"] | Engine.ViewClientError | F["Type"],
  typeof handle
> {
  type Error = D[N]["error"]["Type"] | Engine.ViewClientError | F["Type"]
  type H = typeof handle
  type Source = ViewSource<Chart, Id, D[N]["schema"]["Type"], Error, H>
  const chart = surface.chart.name
  const id = handle.id
  const spec = surface.views[name]
  if (!spec) throw new TypeError("Unknown Motive view " + name)
  const key = JSON.stringify([chart, id, name, options?.scope])
  const session = options?.session ?? handle
  const entry = entryFor(session, key, spec, options?.fault ?? Schema.Never)
  function floor(): After<Chart, Id> | undefined {
    const seq = entry.highest
    return seq === undefined ? undefined : { chart, instance: id, seq }
  }
  function remember(position: After<Chart, Id>) {
    if (valid(position) && position.seq > (entry.highest ?? -1)) entry.highest = position.seq
  }
  const valid = (position: After<Chart, Id>) =>
    position.chart === chart &&
    position.instance === id &&
    Number.isSafeInteger(position.seq) &&
    position.seq > 0
  const mismatch = (seq: number) =>
    new Engine.PositionMismatch({
      chartName: chart,
      instanceId: id,
      ...(Number.isSafeInteger(seq) && { floor: seq }),
    })
  const readAfter = (position: After<Chart, Id>) =>
    Effect.suspend(() => {
      if (!valid(position)) return Effect.fail(mismatch(position.seq))
      // A caller can supply a future coordinate. Only a confirmed result
      // may advance the floor shared by subsequent subscriptions.
      const latest = floor()
      const after = latest && latest.seq > position.seq ? latest : position
      return handle.read(name, { after, positioned: true }).pipe(
        Effect.flatMap((frame) => {
          const min = Math.max(after.seq, entry.highest ?? 0)
          if (!valid(frame.position) || frame.position.seq < min) return Effect.fail(mismatch(min))
          remember(frame.position)
          return Effect.succeed(frame)
        }),
      )
    })

  // Query treats a second definition with the same name as an application
  // error. Reuse the definition, never a fetcher bound to a particular user.
  let query = entry.query as Source["query"] | undefined
  if (!query) {
    const success = Schema.Struct({
      position: Schema.Struct({
        chart: Schema.Literal(chart),
        instance: Schema.Literal(id),
        seq: Schema.Int.check(Schema.isGreaterThan(0)),
      }),
      value: Schema.Option(spec.schema),
    })
    // At zero idle TTL a hydrated query can be evicted before its first
    // watcher opens. Capture just the validated position when effect/ui
    // decodes the response, even if peek() would already be Initial.
    const positioned = success.pipe(
      Schema.middlewareDecoding((decode) =>
        Effect.tap(decode, (result) =>
          Effect.sync(() => {
            if (result._tag === "Some") remember(result.value.position)
          }),
        ),
      ),
    )
    const error = Schema.Union([spec.error, Engine.ViewError, options?.fault ?? Schema.Never])
    const frame = Schema.Union([positioned, Schema.Struct({ lost: error })])
    query = Query.StreamService<ViewService>()("@radiantops/motive-ui-effect/View/" + key, {
      success: Schema.make<Schema.Codec<Result<D[N]["schema"]["Type"], Chart, Id> | Lost<Error>, unknown>>(
        frame.ast,
      ),
      error: Schema.make<Schema.Codec<Error, unknown>>(error.ast),
      idleTimeToLive: 0,
    })
    entry.query = query
  }
  const service = query
  // The View's own error wins, even when its type can also mean a lost
  // connection. The two look the same here, and a refusal must hide the value.
  const declared = Schema.is(spec.error)
  const layer = service.toLayer(() =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Only the newest outage can still hide the value. A connection that keeps
        // dropping replaces the one waiting here, and the one already counting down
        // ends before it, because it began earlier.
        const outages = yield* Queue.sliding<Outage<Error>>(1)
        const kept = yield* service.peek({})
        let shown: object | undefined =
          kept._tag === "Success" && outageOf.has(kept.value) ? kept.value : undefined
        let outage = shown ? (outageOf.get(shown) as Outage<Error> | undefined) : undefined
        if (outage) Queue.offerUnsafe(outages, outage)
        let tries = 0
        // When this connection delivered its first frame.
        let since: number | undefined
        // An unfinished response is a lost connection only if it had delivered.
        // Otherwise it can be an error page.
        const reopens = (error: Error) =>
          shown !== undefined &&
          !declared(error) &&
          (dropped(error) || (since !== undefined && unfinished(error)))
        const frames = Stream.suspend(() => {
          const after = floor()
          since = undefined
          // A receipt or read can overtake the only changed frame in flight.
          // Apply the session floor on open, then advance with this stream alone.
          let min = after?.seq ?? 0
          return handle.observe(name, after ? { after, positioned: true } : { positioned: true }).pipe(
            // A driver can send one object to two pages, and only one may be cut off.
            Stream.map((frame) => ({ ...frame })),
            Stream.filterEffect((frame) => {
              if (!valid(frame.position)) return Effect.fail(mismatch(min))
              if (frame.position.seq < min) return Effect.succeed(false)
              min = frame.position.seq
              shown = frame
              outageOf.set(frame, undefined)
              outage = undefined
              remember(frame.position)
              return Effect.map(Clock.currentTimeMillis, (now) => {
                since ??= now
                return true
              })
            }),
          )
        }).pipe(
          // Watchers keep the last value, marked waiting, until the next frame. A
          // stream that never delivered one reports its failure instead.
          Stream.tapError((error) =>
            reopens(error)
              ? Effect.flatMap(Clock.currentTimeMillis, (at) => {
                  if (!outage && shown) {
                    outage = { lost: error, at }
                    // The outage replaces the value later, and a refresh can follow that too.
                    outageOf.set(shown, outage).set(outage, outage)
                    Queue.offerUnsafe(outages, outage)
                  }
                  return Query.reconnecting
                })
              : Effect.void,
          ),
          Stream.retry(
            Schedule.forever.pipe(
              Schedule.modifyDelay(() =>
                Effect.map(Clock.currentTimeMillis, (now) => {
                  if (since !== undefined && now - since >= STABLE_MILLIS) tries = 0
                  return delayMillis(tries++)
                }),
              ),
              Schedule.jittered,
              Schedule.while(({ input }) => reopens(input)),
            ),
          ),
          // A stream that ends sends nothing more. If it ends before a value has
          // confirmed the old one, that one goes now.
          Stream.concat(Stream.suspend(() => (outage ? Stream.make(outage) : Stream.empty))),
        )
        // This runs beside the retries, so neither a retry nor a connection that
        // never answers can extend an outage.
        const expired = Stream.fromQueue(outages).pipe(
          Stream.tap(({ at }) =>
            Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sleep(at + STALE_LIMIT_MILLIS - now)),
          ),
        )
        return Stream.merge(frames, expired, { haltStrategy: "left" }).pipe(
          Stream.filter((item) => !("lost" in item) || item === outage),
        )
      }),
    ),
  )
  return {
    _tag: "ViewSource",
    query: service,
    args: () => ({}),
    layer,
    readAfter,
    dropPrevious: true,
    restore: false,
    send: ("send" in handle ? track(handle.send, remember) : {}) as Sends<H>,
  }
}
