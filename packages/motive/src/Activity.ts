import type { MalformedEvent } from "./Errors.js"
import type { Arguments as RuntimeArguments } from "./Runtime.js"
import type { Effect, Schema } from "effect"
import type * as Ev from "./Event.js"
import type * as R from "./Resource.js"
import * as Occurrence from "./Occurrence.js"
import { plan } from "./Projection.js"
import { fail, type IsUnion, type Problem } from "./Types.js"

export interface Spec {
  readonly input?: Schema.Constraint
  readonly success: Schema.Constraint
  readonly error?: Schema.Constraint
  readonly sends?: readonly Ev.Event[]
  readonly emits?: readonly Ev.Event[]
}
export interface Any {
  readonly kind: "Activity"
  readonly name: string
  readonly tag: string
  readonly mode?: Occurrence.Mode
  readonly spec: Spec
}
export function isActivity(u: unknown): u is Any {
  return typeof u === "object" && u !== null && Occurrence.original(u)?.kind === "Activity"
}
export type Input<D> = D extends { readonly input: infer S extends Schema.Constraint } ? S : never
export type ErrorSchema<D> = D extends { readonly error: infer S extends Schema.Constraint } ? S : never
export type Sends<D> = D extends { readonly sends: readonly (infer E extends Ev.Event)[] } ? E : never
export type Emits<D> = D extends { readonly emits: readonly (infer E extends Ev.Event)[] } ? E : never
type Value<S> = S extends Schema.Constraint ? S["Type"] : never
export type Markers<D extends Spec> = R.MarkersOf<Input<D> | D["success"] | ErrorSchema<D>>
type ResourceErrorSchemas<M> =
  M extends R.Placement<infer B, infer K>
    ? K extends "Input"
      ? Extract<B["spec"]["acquisitionError"], Schema.Constraint> | R.UnavailableSchema<B>
      : Extract<B["spec"]["preparationError"], Schema.Constraint> | R.PublicationRefusedSchema<B>
    : never
export type FailureSchemas<D extends Spec> =
  | R.DurableSchemaOf<ErrorSchema<D>>
  | ResourceErrorSchemas<Markers<D>>
export type Failure<D extends Spec> = Value<FailureSchemas<D>>
export type Success<D extends Spec> = R.DurableSchemaOf<D["success"]>["Type"]
export type ActivityInputOf<A extends Any> = [Input<A["spec"]>] extends [never]
  ? undefined
  : R.HandlerSchemaOf<Input<A["spec"]>>["Type"]
export type ActivityProducerInputOf<A extends Any> = R.ProducerSchemaOf<Input<A["spec"]>>["~type.make.in"]
export type ActivityDurableInputOf<A extends Any> = R.DurableSchemaOf<Input<A["spec"]>>["Type"]
export type ActivitySuccessOf<A extends Any> = R.HandlerSchemaOf<A["spec"]["success"]>["Type"]
export type ActivityCompletionSuccessOf<A extends Any> = Success<A["spec"]>
type Notification<E extends Ev.Event> = Ev.Of<E> | import("./Namespace.js").Prepared<E>
export interface Emit<E extends Ev.Event> {
  (event: Notification<E>): Effect.Effect<void, MalformedEvent>
  <K extends E>(
    ref: K,
    ...args: {} extends Ev.Input<K> ? [input?: Ev.Input<K>] : [input: Ev.Input<K>]
  ): Effect.Effect<void, MalformedEvent>
}
export interface Send<E extends Ev.Event> {
  (event: Notification<E>): Effect.Effect<{ readonly outcome: "Handled" | "Refused" }, MalformedEvent>
  (event: Notification<E>, opts: { readonly discard: true }): Effect.Effect<void, MalformedEvent>
  <K extends E>(
    ref: K,
    ...args: {} extends Ev.Input<K> ? [input?: Ev.Input<K>] : [input: Ev.Input<K>]
  ): Effect.Effect<{ readonly outcome: "Handled" | "Refused" }, MalformedEvent>
  <K extends E>(
    ref: K,
    input: Ev.Input<K>,
    opts: { readonly discard: true },
  ): Effect.Effect<void, MalformedEvent>
}
export interface Arguments<D extends Spec> extends RuntimeArguments {
  readonly input: [Input<D>] extends [never] ? undefined : R.HandlerSchemaOf<Input<D>>["Type"]
  readonly send: Send<Sends<D>>
  readonly emit: Emit<Emits<D>>
  /** Names this work to an outside system, such as a payment provider. It stays
   * the same when the Activity is retried, runs again after a restart or on
   * another runner, or is kept by a migration. With `includeAttempt`, each
   * declared attempt has its own. On a durable engine no later start of the same
   * instance ID repeats it, and only a copy of the database does. Treat it as
   * opaque. */
  readonly idempotencyKey: string
}
export type Handler<D extends Spec, Services> = (
  args: Arguments<D>,
) => Effect.Effect<
  R.HandlerSchemaOf<D["success"]>["Type"],
  Value<R.HandlerSchemaOf<ErrorSchema<D>>> | MalformedEvent,
  Services
>

export type Family<
  Tag extends string,
  D extends Spec,
  N extends string,
  M extends "batch" | "each",
> = Occurrence.Family<N, M, Success<D>, Failure<D>, "Activity", FailureSchemas<D>> & {
  readonly kind: "Activity"
  readonly spec: D
  readonly tag: Tag
}
export interface Single<Tag extends string, D extends Spec, N extends string> extends Any {
  readonly tag: Tag
  readonly name: N
  readonly spec: D
  readonly Done: Ev.WorkOutcome<N, "Done", Success<D>>
  readonly Error: Ev.WorkOutcome<N, "Error", Failure<D>, FailureSchemas<D>>
  readonly Defect: Ev.WorkOutcome<N, "Defect", Occurrence.Defect>
}
type FromPort<P extends string> = [P] extends [never] ? {} : { readonly port: P }
export interface Binding<D extends Spec, R> {
  readonly handler: Handler<D, R>
  readonly includeAttempt?: boolean
}
export interface Definition<Tag extends string, D extends Spec, P extends string = never> extends Single<
  Tag,
  D,
  Tag
> {
  as<const N extends string>(name: N & Occurrence.Name<N, Tag>): Single<Tag, D, N> & FromPort<P>
  batch<const N extends string>(name: N & Occurrence.Name<N, Tag>): Family<Tag, D, N, "batch"> & FromPort<P>
  each<const N extends string>(name: N & Occurrence.Name<N, Tag>): Family<Tag, D, N, "each"> & FromPort<P>
  readonly name: Tag
  readonly spec: D
  readonly Done: Ev.WorkOutcome<Tag, "Done", Success<D>>
  readonly Error: Ev.WorkOutcome<Tag, "Error", Failure<D>, FailureSchemas<D>>
  of<Services>(f: Handler<D, Services>): Handler<D, Services>
  of<Services>(options: Binding<D, Services>): Binding<D, Services>
}
type WaitingTags<D> = R.ResourceOf<Extract<R.MarkersOf<Input<D>>, { readonly contention: "Wait" }>>["tag"]
type Check<D extends Spec> = (true extends IsUnion<WaitingTags<D>>
  ? Problem<"MultipleWaitingResourceAuthorities">
  : unknown) &
  R.DirectionCheck<Input<D>, "Input"> &
  R.DirectionCheck<D["success"] | ErrorSchema<D>, "Output">
/** Declare work with `const Save = Activity.make("Save", { success: Schema.Void })`.
 * Bind its handler at registration and handle each possible outcome of `invoke(Save)`. */
export function make<const Tag extends string, const D extends Spec>(
  name: Tag,
  spec: D & Record<Exclude<keyof D, keyof Spec>, never> & NoInfer<Check<D>>,
): Definition<Tag, D>
export function make(name: string, spec: Spec): unknown {
  return define(name, spec)
}
/** @internal Port members use the same occurrence factory, including aliases. */
export function define(name: string, spec: Spec, port?: string) {
  if (!name) fail("ActivityNeedsName")
  if (spec.input) plan(spec.input, "Input")
  plan(spec.success, "Output")
  if (spec.error) plan(spec.error, "Output")
  for (const k of Object.keys(spec))
    if (!["input", "success", "error", "sends", "emits"].includes(k)) fail("InvalidActivityOption", k)
  return Object.freeze(
    Occurrence.decorate({
      kind: "Activity" as const,
      name,
      tag: name,
      spec,
      ...(port !== undefined && { port }),
      of: (f: unknown) => f,
    }),
  )
}
