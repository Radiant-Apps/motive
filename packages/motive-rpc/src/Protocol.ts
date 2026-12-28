import { Cause, Effect, Exit, Pull, Schema, SchemaGetter, Scope, Stream } from "effect"
import { Rpc } from "effect/rpc"
import { View } from "@radiantops/motive"
import { Identity, Engine, evidence } from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"

export const ChartName = Schema.String.check(Schema.makeFilter((name) => Identity.valid(name, 139)))
export const InstanceId = Schema.String.check(Schema.makeFilter((id) => Identity.valid(id, 255)))
export const Target = Schema.Struct({ chartName: ChartName, instanceId: InstanceId })
export type Target = typeof Target.Type

/** The server never accepts executable selections or a chart supplied by the caller.
 * The RPC tag picks the chart and the view key selects a checked local projector. */
export const Read = Schema.Struct({
  instanceId: InstanceId,
  view: Schema.String,
  after: Schema.optionalKey(
    Schema.Struct({
      chart: Schema.String,
      instance: Schema.String,
      seq: Schema.Finite,
    }),
  ),
})
export type Read = typeof Read.Type

export const Frame = Schema.Struct({
  position: Engine.CommandReceipt.fields.position,
  value: Schema.Union([
    Schema.TaggedStruct("None", {}),
    Schema.TaggedStruct("Some", { value: Schema.Json }),
  ]),
})
export type Frame = typeof Frame.Type
export const Send = Schema.Struct({
  instanceId: InstanceId,
  event: Schema.Record(Schema.String, Schema.Json),
  messageId: Schema.optionalKey(Schema.String),
})
export type Send = typeof Send.Type

export const Handled = Schema.TaggedStruct("Handled", { position: Engine.CommandReceipt.fields.position })
export type Handled = typeof Handled.Type

export class ProviderIdentityHeaderViolation extends Schema.TaggedError<
  ProviderIdentityHeaderViolation,
  { readonly brand: unique symbol }
>()("ProviderIdentityHeaderViolation", {}) {}

export function mismatch(chartName: string, instanceId: string, after?: Engine.Position) {
  return new Engine.PositionMismatch({
    chartName,
    instanceId,
    ...(after && Number.isSafeInteger(after.seq) && { floor: after.seq }),
  })
}

export function validPosition(p: Engine.Position, chartName: string, id: string) {
  return p.chart === chartName && p.instance === id && Number.isSafeInteger(p.seq) && p.seq > 0
}

/** Whether an engine's error is about this machine, or about none. It can also
 * be about another one that the machine needs, such as its parked parent. */
export function concerns(error: Engine.Fault, { chartName, instanceId }: Target) {
  if (!("chartName" in error)) return true
  return error.chartName === chartName && (!("instanceId" in error) || error.instanceId === instanceId)
}

export class AccessDenied extends Schema.TaggedError<AccessDenied, { readonly brand: unique symbol }>()(
  "AccessDenied",
  {},
) {}
/** Code of an author or a host can throw as well as fail. A client gets this package's
 * own error for either, never the exception. Interruption still interrupts. Without
 * an `outcome`, the caller logs what was thrown. */
export function contained<E>(error: (cause: Cause.Cause<unknown>) => E, at: object, outcome?: string) {
  return <A, X, R>(effect: Effect.Effect<A, X, R>): Effect.Effect<A, E, R> =>
    Original.settled(effect, at, (cause) => {
      const failed = Effect.fail(error(cause))
      return outcome !== undefined && Cause.hasDies(cause)
        ? Effect.andThen(Original.report(cause, outcome, at), failed)
        : failed
    })
}
/** Run a host's access check. One that throws grants nothing. */
export function admit<R>(check: () => Effect.Effect<unknown, AccessDenied, R>, at: object) {
  return Original.admitted(check).pipe(
    Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail(new AccessDenied()))),
    contained(() => new AccessDenied(), at, "The access check threw, so the request was denied."),
  )
}
/** Log an exception that no caller gets. A report leaves out an error of Motive's own,
 * because its caller normally gets it, so this names it. */
function tell(cause: Cause.Cause<unknown>, defect: unknown, outcome: string, at: object) {
  return Effect.flatMap(Original.report(cause, outcome, at), (told) =>
    told ? Effect.void : Original.report(new Error("Unexpected", { cause: defect }), outcome, at),
  )
}
/** Effect encodes a reply after the handler has finished. What goes wrong then can
 * hold the server's data. Effect describes an invalid request through the same schema,
 * and nothing tells the two apart. So the log gets the reason of both, and the client
 * gets a fixed text. */
export const makeRpc: typeof Rpc.make = (tag, options) => {
  const outcome = "The RPC server could not complete the request."
  const defect = Schema.Defect().pipe(
    Schema.decodeTo(Schema.Unknown, {
      decode: SchemaGetter.passthrough(),
      encode: SchemaGetter.transformEffect((reason) =>
        Effect.as(
          tell(Cause.die(reason), reason, outcome, { rpc: tag }),
          outcome + " The server's log has the reason.",
        ),
      ),
    }),
  )
  return Rpc.make(tag, { ...options, defect })
}
/** The last step inside a handler. The text of a defect can hold private data, so
 * only the server's log gets it. The client gets a StorageError, because a defect,
 * even one without text, can end the other requests on its connection. Typed errors
 * and interruption go on as they are.
 *
 * Use it on an engine's reply too, before `catchTag`. Effect would take a typed error
 * that came with a defect for a defect there, whatever its tag is. */
export function answered(at: Target & { readonly operation: string }, phase: "Read" | "Unknown") {
  const outcome =
    phase === "Read" ? "The request failed." : "The request failed, and its change may have been saved."
  return <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | Engine.StorageError, R> =>
    // A cancelled request replies too, so its defects also have to stop here.
    Effect.uninterruptibleMask((restore) =>
      Effect.catchCause(restore(effect), (cause) => {
        const died = cause.reasons.find(Cause.isDieReason)
        if (!died) return Effect.failCause(cause)
        const rest = cause.reasons.filter((reason) => !Cause.isDieReason(reason))
        const answer: Cause.Cause<E | Engine.StorageError> = rest.length
          ? Cause.fromReasons(rest)
          : Cause.fail(new Engine.StorageError({ ...at, phase, evidence: evidence(cause) }))
        return Effect.andThen(tell(cause, died.defect, outcome, at), Effect.failCause(answer))
      }),
    )
}
/** The same for a stream, and for the finalizers that run when it ends. */
export function answeredStream(at: Target & { readonly operation: string }) {
  const answer = answered(at, "Read")
  return <A, E, R>(stream: Stream.Stream<A, E, R>) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const scope = yield* Effect.acquireRelease(Scope.make(), (opened, exit) =>
          Effect.ignore(answer(Scope.close(opened, exit))),
        )
        const pull = yield* Scope.provide(Stream.toPull(stream), scope)
        // The end of the stream is no error of the caller's. Close the scope before
        // passing it on, so that a finalizer that fails becomes the answer instead.
        const next = Pull.catchDone(pull, () => Effect.andThen(Scope.close(scope, Exit.void), Cause.done()))
        return Stream.fromPull(Effect.succeed(answer(next)))
      }),
    )
}
export const SendError = Schema.Union([
  Engine.SendError,
  Engine.PositionMismatch,
  View.EventRefused,
  ProviderIdentityHeaderViolation,
  AccessDenied,
])
export type SendError = typeof SendError.Type
export const ReadError = Schema.Union([Engine.ViewError, AccessDenied])
export type ReadError = typeof ReadError.Type
