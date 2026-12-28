import { Context, Effect, Layer, Pipeable, Schema } from "effect"
import type { Exit } from "effect"
import type { Timer } from "./Timer.js"
import type { BindingServices } from "./Work.js"
import type { Classes } from "./Scheduling.js"
import * as Projection from "./Projection.js"
export { ServiceClass, Discipline, Capacity } from "./Scheduling.js"
import type { SchemaAST } from "effect"
import { fail, isRecord } from "./Types.js"
import type { IfBad, Problem, Same } from "./Types.js"

/** Failures in provider hooks retain the operation and original typed payload.
 * Activity Error listeners receive the provider's declared value. */
export type { AcquisitionError, PreparationError } from "./ActivityHost.js"
export type Direction = "Input" | "Output"
export type View = "producer" | "durable" | "handler"
export const Marker: unique symbol = Symbol.for("@radiantops/motive/ResourceMarker")
export interface Spec {
  readonly key: Schema.Constraint
  readonly resource: Schema.Constraint
  /** Settings of a provider, which its hooks receive. Keep them small. Each
   * change of the pool saves them again, and history keeps the old copy. */
  readonly profile?: Schema.Constraint
  readonly material?: Schema.Constraint
  readonly acquisitionError?: Schema.Constraint
  readonly preparationError?: Schema.Constraint
}
export interface Base<
  Tag extends string = string,
  D extends Spec = Spec,
  Scope extends Schema.Constraint | undefined = Schema.Constraint | undefined,
  Evidence extends Schema.Constraint | undefined = Schema.Constraint | undefined,
  Class extends string = string,
> {
  readonly tag: Tag
  readonly spec: D
  readonly scope: Scope
  readonly evidence: Evidence
  readonly classification?: Classes<Class> | undefined
  readonly success?: "Retain" | "Consume" | undefined
  readonly expiration?: Timer | undefined
  readonly policy?: object | undefined
}
export interface Slot<R extends Base = Base, N extends string = string> {
  readonly kind: "Slot"
  readonly name: N
  readonly source: R
}
export interface Site<R extends Base = Base, N extends string = string> {
  readonly kind: "Provider"
  readonly name: N
  readonly source: R
}
export interface Policy<R extends Base, S extends Schema.Constraint> {
  readonly scope: S
  readonly allows: (args: { readonly scope: S["Type"]; readonly claim: ClaimOf<R> }) => boolean
  readonly narrows: (args: { readonly parent: S["Type"]; readonly child: S["Type"] }) => boolean
}
export interface Resource<R extends Base> extends Site<R, R["tag"]>, Pipeable.Pipeable {
  readonly tag: R["tag"]
  readonly Input: Input<R>
  readonly Output: Output<R>
  acquire(key: R["spec"]["key"]["Type"], ...args: AcquireOptions<R>): ClaimOf<R>
  classify<const C extends string>(
    classes: Classes<C>,
  ): Resource<R & { readonly classification: Classes<C> }>
  of<const H extends Handlers<R>>(handlers: H & Record<Exclude<keyof H, keyof Handlers<R>>, never>): H
  toLayer<const H extends RecipeOf<R> | Effect.Effect<RecipeOf<R>, never, unknown>>(
    this: void,
    handlers: H,
  ): Layer.Layer<Service<R["tag"], Implemented<H>>, never, BindingServices<H>>
  as<const N extends string>(name: N): Site<R, N>
  slot<const N extends string>(name: N): Slot<R, N>
  attenuate<S extends Schema.Constraint>(
    policy: Policy<R, S>,
  ): Resource<Omit<R, "scope"> & { readonly scope: S }>
}
export interface Placement<R extends Base, D extends Direction> {
  readonly [Marker]: { readonly resource: R; readonly direction: D }
}
type SchemaAt<R extends Base, D extends Direction> = R["spec"][D extends "Input" ? "resource" : "key"]
export interface Marked<R extends Base, D extends Direction, S extends Schema.Constraint = SchemaAt<R, D>>
  extends
    Schema.BottomLazy<
      S["ast"],
      Marked<R, D, S>,
      S["~type.parameters"],
      S["~type.mutability"],
      S["~type.optionality"],
      S["~type.constructor.default"],
      S["~encoded.mutability"],
      S["~encoded.optionality"]
    >,
    Placement<R, D> {
  readonly Type: S["Type"]
  readonly Encoded: S["Encoded"]
  readonly DecodingServices: S["DecodingServices"]
  readonly EncodingServices: S["EncodingServices"]
  readonly "~type.make": S["~type.make"]
  readonly "~type.make.in": S["~type.make.in"]
  readonly Iso: S["Iso"]
}
export type Input<R extends Base> = Marked<R, "Input">
export type Output<R extends Base> = Marked<R, "Output">
export type AnyMarker = Schema.Constraint & Placement<Base, Direction>
export type ResourceOf<M> = M extends Placement<infer R, Direction> ? R : never
export type DirectionOf<M> = M extends Placement<Base, infer D> ? D : never
export type AddressOf<M> = M extends Placement<infer R, infer D> ? `${R["tag"]}.${D}` : never
export const PermitCount = Schema.Int.check(Schema.isGreaterThan(0))
export const ClaimPath = Schema.Array(
  Schema.Union([Schema.String, Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))]),
)
export const UnavailableReason = Schema.Literals([
  "Busy",
  "ExceedsCapacity",
  "Expired",
  "Unauthorized",
  "Closed",
])
export const PublicationRefusalReason = Schema.Literals(["Unauthorized", "Closed"])

/** One refusal schema for the handler boundary and for a state that keeps the full cause. */
export type UnavailableSchema<R extends Base> = Schema.TaggedStruct<
  "ResourceUnavailable",
  {
    readonly resource: Schema.Literal<R["tag"]>
    readonly key: R["spec"]["key"]
    readonly permits: typeof PermitCount
    readonly path: typeof ClaimPath
    readonly reason: typeof UnavailableReason
  }
>
export type PublicationRefusedSchema<R extends Base> = Schema.TaggedStruct<
  "ResourcePublicationRefused",
  {
    readonly resource: Schema.Literal<R["tag"]>
    readonly reason: typeof PublicationRefusalReason
  }
>
export function Unavailable<R extends Base>(resource: Resource<R>): UnavailableSchema<R> {
  return unavailable(resource.source)
}
export function unavailable<R extends Base>(source: R): UnavailableSchema<R> {
  return Schema.TaggedStruct("ResourceUnavailable", {
    resource: Schema.Literal<R["tag"]>(source.tag),
    key: source.spec.key,
    permits: PermitCount,
    path: ClaimPath,
    reason: UnavailableReason,
  })
}
export function PublicationRefused<R extends Base>(resource: Resource<R>): PublicationRefusedSchema<R> {
  return publicationRefused(resource.source)
}
export function publicationRefused<R extends Base>(source: R): PublicationRefusedSchema<R> {
  return Schema.TaggedStruct("ResourcePublicationRefused", {
    resource: Schema.Literal<R["tag"]>(source.tag),
    reason: PublicationRefusalReason,
  })
}
type ClassFields<R extends Base> = R extends { readonly classification: Classes<infer C> }
  ? { readonly serviceClass: Schema.Codec<C> }
  : {}
type AcquireOptions<R extends Base> = R extends { readonly classification: Classes<infer C> }
  ? [options: { readonly permits?: number; readonly serviceClass: C }]
  : [options?: { readonly permits?: number }]
export type ClaimSchemaOf<R extends Base> = Schema.Struct<
  ClassFields<R> & {
    readonly _tag: Schema.Literal<"ResourceClaim">
    readonly resource: Schema.Literal<R["tag"]>
    readonly key: R["spec"]["key"]
    readonly permits: typeof PermitCount
  }
>
export type ClaimOf<R extends Base> = ClaimSchemaOf<R>["Type"]
export type DurableInputOf<R extends Base, C extends "FailFast" | "Wait" = "FailFast"> = Schema.Struct<
  ClassFields<R> & {
    readonly key: R["spec"]["key"]
    readonly permits: typeof PermitCount
    readonly contention: Schema.Literal<C>
  }
>
export type Material<R extends Base> = R["spec"] extends { material: infer S extends Schema.Constraint }
  ? S
  : R["spec"]["resource"]
type Resolve<R extends Base, D extends Direction, V extends View> = D extends "Input"
  ? V extends "producer"
    ? ClaimSchemaOf<R>
    : V extends "durable"
      ? DurableInputOf<R>
      : R["spec"]["resource"]
  : V extends "durable"
    ? R["spec"]["key"]
    : Material<R>

// A suspended self reference has no additional service requirements. Keep the
// actual body in the type so projection can substitute markers before tying the knot.
declare const recursiveBody: unique symbol
export interface Self extends Schema.Codec<unknown> {
  readonly [recursiveBody]: "self"
}
interface Link {
  readonly self: Schema.Constraint
}
export interface Recursive<S extends Schema.Constraint> extends Schema.BottomLazy<
  SchemaAST.Suspend,
  Recursive<S>
> {
  readonly [recursiveBody]: S
  readonly Type: Project<S, { readonly self: Recursive<S> }>["Type"]
  readonly Encoded: Project<S, { readonly self: Recursive<S> }>["Encoded"]
  readonly "~type.make": Project<S, { readonly self: Recursive<S> }>["~type.make"]
  readonly "~type.make.in": Project<S, { readonly self: Recursive<S> }>["~type.make.in"]
  readonly DecodingServices: S["DecodingServices"]
  readonly EncodingServices: S["EncodingServices"]
}
export function recursive<S extends Schema.Constraint>(build: (self: Self) => S): Recursive<S>
export function recursive(build: (self: Self) => Schema.Constraint): Schema.Constraint {
  const suspended: Schema.Top = Schema.suspend(() => body)
  const body = build(suspended as Self)
  if (body === suspended) return fail("RecursiveResourceNeedsBody")
  return suspended
}
type Next<S> = S extends { readonly [recursiveBody]: infer Body extends Schema.Constraint }
  ? Body
  : S extends { fields: infer F }
    ? F[keyof F]
    : S extends { elements: readonly (infer E)[] }
      ? E
      : S extends { members: readonly (infer M)[] }
        ? M
        : S extends { schema: infer Inner; rest: readonly (infer Rest)[] }
          ? Inner | Rest
          : S extends { schema: infer Inner; records: readonly (infer Rest)[] }
            ? Inner | Rest
            : S extends { value: infer Value }
              ? Value
              : S extends { schema: infer Inner }
                ? Inner
                : S extends Schema.suspend<infer Inner>
                  ? Inner
                  : never
/** A visited schema on a recursive back-edge contributes no new placements. */
export type MarkersOf<S, Seen = never> = S extends Schema.Constraint
  ? S extends AnyMarker
    ? S
    : Schema.Constraint extends S
      ? never
      : S extends Seen
        ? never
        : MarkersOf<Next<S>, Seen | S>
  : never
type Fields<F extends Schema.Struct.Fields, V extends View | Link> = { [K in keyof F]: Project<F[K], V> }
type List<C extends readonly Schema.Constraint[], V extends View | Link> = {
  [K in keyof C]: Project<C[K], V>
}
type Records<C extends Schema.StructWithRest.Records, V extends View | Link> = {
  [K in keyof C]: C[K] extends Schema.$Record<infer Key, infer A>
    ? Schema.$Record<Key, Project<A, V>>
    : never
}
type Project<S extends Schema.Constraint, V extends View | Link> = Schema.Constraint extends S
  ? S
  : S extends Self
    ? V extends Link
      ? V["self"]
      : S
    : S extends { readonly [recursiveBody]: infer Body extends Schema.Constraint }
      ? Recursive<Project<Body, V>>
      : S extends Placement<infer R, infer D>
        ? V extends Link
          ? S
          : V extends "durable"
            ? S extends Waiting<R>
              ? DurableInputOf<R, "Wait">
              : Resolve<R, D, V>
            : Resolve<R, D, Extract<V, View>>
        : S extends Schema.optional<infer A>
          ? Schema.optional<Project<A, V>>
          : S extends Schema.optionalKey<infer A>
            ? Schema.optionalKey<Project<A, V>>
            : S extends Schema.mutableKey<infer A>
              ? Schema.mutableKey<Project<A, V>>
              : S extends Schema.Class<unknown, infer Body, unknown>
                ? V extends Link
                  ? S
                  : V extends "handler"
                    ? [Extract<MarkersOf<S>, Placement<Base, "Output">>] extends [never]
                      ? S
                      : Schema.Struct<Fields<Body["fields"], V>>
                    : V extends "durable"
                      ? [Extract<MarkersOf<S>, Placement<Base, "Input">>] extends [never]
                        ? S
                        : Schema.Struct<Fields<Body["fields"], V>>
                      : Schema.Struct<Fields<Body["fields"], V>>
                : S extends Schema.StructWithRest<infer B, infer Rest>
                  ? Schema.StructWithRest<
                      Extract<Project<B, V>, Schema.StructWithRest.Objects>,
                      Records<Rest, V>
                    >
                  : S extends Schema.Struct<infer F>
                    ? Schema.Struct<Fields<F, V>>
                    : S extends Schema.$Record<infer K, infer A>
                      ? Schema.$Record<K, Project<A, V>>
                      : S extends Schema.TupleWithRest<infer B, infer Rest>
                        ? Schema.TupleWithRest<
                            Extract<Project<B, V>, Schema.TupleWithRest.TupleType>,
                            Extract<List<Rest, V>, Schema.TupleWithRest.Rest>
                          >
                        : S extends Schema.Tuple<infer C>
                          ? Schema.Tuple<List<C, V>>
                          : S extends Schema.mutable<infer A>
                            ? Schema.mutable<
                                Extract<
                                  Project<A, V>,
                                  Schema.Constraint & { readonly ast: SchemaAST.Arrays }
                                >
                              >
                            : S extends Schema.NonEmptyArray<infer A>
                              ? Schema.NonEmptyArray<Project<A, V>>
                              : S extends Schema.$Array<infer A>
                                ? Schema.$Array<Project<A, V>>
                                : S extends {
                                      readonly members: infer C extends readonly Schema.Constraint[]
                                    }
                                  ? Schema.Union<List<C, V>>
                                  : S extends Schema.suspend<infer A>
                                    ? Schema.suspend<Project<A, V>>
                                    : S
/** Projection rebuilds the AST, so Struct.fields, union.members, subclass
 * constructors and other reflection methods would be false promises. */
export interface Projected<S extends Schema.Constraint> extends Schema.Codec<
  S["Type"],
  S["Encoded"],
  S["DecodingServices"],
  S["EncodingServices"]
> {
  readonly "~type.make": S["~type.make"]
  readonly "~type.make.in": S["~type.make.in"]
  readonly Rebuild: Projected<S>
}
export type ProducerSchemaOf<S extends Schema.Constraint> = S extends Schema.Constraint
  ? Projected<Project<S, "producer">>
  : never
export type DurableSchemaOf<S extends Schema.Constraint> = S extends Schema.Constraint
  ? Projected<Project<S, "durable">>
  : never
export type HandlerSchemaOf<S extends Schema.Constraint> = S extends Schema.Constraint
  ? Projected<Project<S, "handler">>
  : never

type BadDefault<S, Seen = never> = S extends Schema.Constraint
  ? S extends AnyMarker | Seen
    ? never
    : Schema.Constraint extends S
      ? never
      : S extends { readonly "~type.constructor.default": "with-default" }
        ? MarkersOf<S>
        : BadDefault<Next<S>, Seen | S>
  : never
export type DirectionCheck<S, D extends Direction> = IfBad<
  AddressOf<Exclude<MarkersOf<S>, Placement<Base, D>>>,
  "ResourceMarkerWrongDirection"
> &
  IfBad<AddressOf<BadDefault<S>>, "ResourceConstructorDefaultRequiresProjectionSemantics">
export type Requirements<
  Ms,
  Seen = never,
  Owner extends Base | undefined = undefined,
> = Ms extends readonly [infer Head extends AnyMarker, ...infer Tail]
  ? AddressOf<Head> extends Seen
    ? Problem<"DuplicateResourceRequirement", AddressOf<Head>>
    : Owner extends Base
      ? Same<ResourceOf<Head>, Owner> extends true
        ? Requirements<Tail, Seen | AddressOf<Head>, Owner>
        : Problem<"SlotRequiresMatchingResource", AddressOf<Head>>
      : Requirements<Tail, Seen | AddressOf<Head>, Owner>
  : unknown

export type Waiting<R extends Base> = Input<R> & { readonly contention: "Wait" }
export type Key<R extends Base> = R["spec"]["key"]["Type"]
type Value<R extends Base> = R["spec"]["resource"]["Type"]
type Of<S> = S extends Schema.Constraint ? S["Type"] : never
export type Profile<R extends Base> = "profile" extends keyof R["spec"]
  ? Of<R["spec"]["profile"]>
  : undefined
export interface Grant {
  readonly id: string
  readonly arming: string
  readonly attempt: number
}
export interface Operation<R extends Base> {
  readonly provenance: import("./Engine.js").Provenance
  readonly provider: string
  readonly owner: string
  readonly profile: Profile<R>
  readonly path: Projection.Path
  readonly grant: Grant
}
export interface Acquisition<R extends Base> extends Operation<R> {
  readonly key: Key<R>
  readonly permits: number
  readonly serviceClass?: string
}
export interface Commit {
  readonly id: string
  readonly chartName: string
  readonly instanceId: string
  readonly seq: number
  readonly actionIndex: number
}
export type Disposition = "Succeeded" | "Failed" | "Interrupted" | "Cancelled" | "Superseded"
/** What to do with a key once the decision about it is saved. Calls for one
 * key can arrive late, more than once and out of order. */
export interface Settlement<R extends Base> extends Operation<R> {
  readonly _tag: "Consume" | "Publish" | "Acknowledge" | "Expire"
  readonly key: Key<R>
  /** When this was decided, relative to the provider's other settlements. A
   * later decision has a higher number, whichever machine made it, and a
   * repeated call keeps its number. Numbers are positive safe integers, can
   * have gaps, and cannot be compared between providers.
   *
   * An old call can arrive last and erase or overwrite what a newer one wrote.
   * When a call replaces a value or deletes one that can come back, save
   * `order` with that value and let only a higher one change it, in one atomic
   * step. Keep the number after a delete. The lesson "Expiration and
   * Acknowledgement" covers other writes.
   *
   * The count starts again at 1 if an instance ID is reused after a purge or
   * after its storage is lost. Use a fresh ID, or give the store a namespace
   * that every call carries, such as one in `profile`. */
  readonly order: number
  readonly keyId?: string
  readonly evidence?: Of<R["evidence"]>
  readonly commit: Commit
}
/** Store one cell per provider and canonical key, including after deletion. */
export type SettlementCell<A> =
  | { readonly order: number; readonly _tag: "Published"; readonly value: A }
  | { readonly order: number; readonly _tag: "Deleted" }

/** Apply inside a provider transaction with the value and its watermark.
 * Return the same cell on replay or late delivery. Only a newer Publish
 * reads material. Reclaim any stale staging separately by preparation id. */
export function orderedSettlement<A>(
  current: SettlementCell<A> | undefined,
  operation: Pick<Settlement<Base>, "_tag" | "order">,
  publish: () => A,
): SettlementCell<A> {
  const { order } = operation
  if (!Number.isSafeInteger(order) || order < 1) fail("InvalidSettlementOrder")
  if (current && current.order >= order) return current
  return operation._tag === "Publish"
    ? Object.freeze({ _tag: "Published", order, value: publish() })
    : Object.freeze({ _tag: "Deleted", order })
}

export interface Handlers<R extends Base> {
  readonly acquire?: (
    args: Acquisition<R>,
  ) => Effect.Effect<Value<R>, Of<R["spec"]["acquisitionError"]>, unknown>
  readonly release?: (
    args: Acquisition<R> & { readonly value: Value<R>; readonly exit: Exit.Exit<unknown, unknown> },
  ) => Effect.Effect<void, never, unknown>
  readonly releaseGrant?: (
    args: Acquisition<R> & { readonly disposition: Disposition; readonly commit: Commit },
  ) => Effect.Effect<void, never, unknown>
  readonly prepare?: (
    args: Operation<R> & { readonly material: Material<R>["Type"] },
  ) => Effect.Effect<Key<R>, Of<R["spec"]["preparationError"]>, unknown>
  readonly abandon?: (args: Operation<R>) => Effect.Effect<void, never, unknown>
  /** Calls can arrive late. Before one replaces a value or deletes one that
   * can come back, compare its `order`, as `Settlement.order` explains.
   * `commit.id` identifies a repeated call, not a late one. */
  readonly settle?: (args: Settlement<R>) => Effect.Effect<void, never, unknown>
}
export type Hook = keyof Handlers<Base>
export type Inputs = "acquire" | "release" | "releaseGrant"
export type Outputs = "prepare" | "abandon" | "settle"
export type Lifecycle<R> = R extends
  | { evidence: Schema.Constraint }
  | { expiration: Timer }
  | { success: "Consume" }
  ? "settle"
  : never
type Supplied<H> = H extends Effect.Effect<infer A, never, unknown> ? A : H
type Implemented<H> = {
  [K in Hook]: [Supplied<H>] extends [Record<K, (...args: never[]) => unknown>] ? K : never
}[Hook]
type Group<R extends Base, K extends Hook> = Required<Pick<Handlers<R>, K>>
type OmitGroup<K extends Hook> = { readonly [P in K]?: never }
type RecipeOf<R extends Base> = Handlers<R> &
  Group<R, Lifecycle<R>> &
  (
    | (Group<R, Inputs> & OmitGroup<"prepare" | "abandon">)
    | (Group<R, Outputs> & (Group<R, Inputs> | OmitGroup<Inputs>))
    | (Group<R, "settle"> & OmitGroup<Inputs | "prepare" | "abandon">)
  )
/** Effect subtracts each required service assignable to a supplied service.
 * Carry the exact set of operations available from this recipe. */
export interface Service<N extends string, K extends Hook = Hook> {
  readonly resource: N
  readonly operations: K
}
interface Recipe {
  readonly source: Base
  readonly handlers: object
}
export const service = <N extends string, K extends Hook = Hook>(tag: N) =>
  Context.Service<Service<N, K>, Recipe>("motive/resource/" + tag)
export const inputs = ["acquire", "release", "releaseGrant"] as const
export const outputs = ["prepare", "abandon", "settle"] as const
export function checkHooks(source: Base, handlers: unknown, required: Iterable<Hook>) {
  const hooks = new Set(required)
  if (!isRecord(handlers)) return fail("ResourceBindingRequired", source.tag)
  if (inputs.some((k) => k in handlers)) for (const k of inputs) hooks.add(k)
  if ("prepare" in handlers || "abandon" in handlers) for (const k of outputs) hooks.add(k)
  if (source.success === "Consume" || source.evidence || source.expiration || "settle" in handlers)
    hooks.add("settle")
  if (!hooks.size) fail("ResourceHandlersRequired", source.tag)
  for (const k of hooks)
    if (typeof handlers[k] !== "function") fail("MissingResourceHooks", source.tag + "." + k)
}
function marked<R extends Base, D extends Direction>(
  resource: R,
  direction: D,
  contention: "Wait" | "FailFast",
): Marked<R, D> {
  const from = direction === "Input" ? resource.spec.resource : resource.spec.key
  const ast = Projection.mark(from.ast, resource, direction, contention)
  const schema = Schema.make<Marked<R, D>>(ast as SchemaAt<R, D>["ast"])
  return Object.defineProperties(schema, {
    [Marker]: { value: Object.freeze({ resource, direction }) },
    contention: { value: contention },
  })
}
export function wait<R extends Base>(input: Input<R>): Waiting<R> {
  return marked(input[Marker].resource, "Input", "Wait") as Waiting<R>
}
const definitions = new WeakMap<Base, Readonly<Record<Direction, AnyMarker>>>()
/** @internal Recover the direction marker for an inferred child contract. */
export function requirement(source: Base, direction: Direction): AnyMarker {
  return definitions.get(source)?.[direction] ?? fail("UnknownResource", source.tag)
}
const sites = new WeakSet<object>()
function register<A extends object>(obj: A): A {
  sites.add(obj)
  return Object.freeze(obj)
}
/** @internal A distinct reference to this provider in a component placement. */
export function projectSite<S extends Site>(site: S): S {
  if (!isSite(site)) return fail("ResourceSiteRequired")
  const copy: S = Object.create(site)
  return register(copy)
}
export function isSite(value: unknown): value is Site {
  return (
    typeof value === "object" &&
    value !== null &&
    sites.has(value) &&
    "kind" in value &&
    value.kind === "Provider"
  )
}
export function isResource(value: unknown): value is Resource<Base> {
  return isSite(value) && "tag" in value
}
export function isNamedSite(value: unknown): value is Site {
  return isSite(value) && !isResource(value)
}
export function isSlot(value: unknown): value is Slot {
  return (
    typeof value === "object" &&
    value !== null &&
    sites.has(value) &&
    "kind" in value &&
    value.kind === "Slot"
  )
}
function build<R extends Base>(source: R): Resource<R> {
  const { tag } = source
  function valid<N extends string>(name: N): N {
    return !name || name.includes(".") ? fail("InvalidResourceName", name) : name
  }
  const resource: Resource<R> = {
    source: Object.freeze(source),
    tag,
    name: tag,
    kind: "Provider",
    Input: marked(source, "Input", "FailFast"),
    Output: marked(source, "Output", "FailFast"),
    acquire(key, ...[options]) {
      const permits = options?.permits ?? 1
      if (!Number.isSafeInteger(permits) || permits <= 0) fail("PositivePermitsRequired")
      const serviceClass =
        options && "serviceClass" in options && typeof options.serviceClass === "string"
          ? options.serviceClass
          : undefined
      if (
        source.classification
          ? !source.classification.names.includes(serviceClass ?? "")
          : serviceClass !== undefined
      )
        fail("ResourceServiceClassRequired", tag)
      return Object.freeze({
        _tag: "ResourceClaim",
        resource: tag,
        key,
        permits,
        ...(serviceClass !== undefined && { serviceClass }),
      }) as ClaimOf<R>
    },
    slot: (name) => register({ kind: "Slot", name: valid(name), source }),
    as: (name) =>
      name === tag
        ? fail("ResourceNameReserved", name)
        : register({ kind: "Provider", name: valid(name), source }),
    attenuate: <S extends Schema.Constraint>(policy: Policy<R, S>) =>
      build<Omit<R, "scope"> & { readonly scope: S }>({ ...source, policy, scope: policy.scope }),
    classify: (classification) => build({ ...source, classification }),
    of: (h) => h,
    toLayer: <const H extends RecipeOf<R> | Effect.Effect<RecipeOf<R>, never, unknown>>(handlers: H) => {
      if (!Effect.isEffect(handlers)) checkHooks(source, handlers, [])
      return Layer.succeed(service<R["tag"], Implemented<H>>(tag))({ source, handlers })
    },
    ...Pipeable.Prototype,
  }
  definitions.set(source, resource)
  return register(resource)
}
/** Declare a Resource when a chart decision controls access to a live value.
 *
 * ```ts
 * const Draft = Resource.make("Draft", { key: Schema.String, resource: Schema.String })
 * const input = Schema.Struct({ text: Draft.Input })
 * ```
 *
 * Pass `Draft.acquire(id)` as `text`. The chart saves the key and the Activity
 * receives the text. Mount a provider with `provide(Draft)` and supply its
 * hooks with `Draft.toLayer`. Make durable cleanup safe to repeat after a crash.
 */
export function make<const Tag extends string, const D extends Spec>(
  tag: Tag,
  spec: D & Record<Exclude<keyof D, keyof Spec>, never>,
): Resource<Base<Tag, D, undefined, undefined>> {
  if (!tag || tag.includes(".")) fail("ResourceNeedsName")
  for (const [key, s] of Object.entries(spec))
    if (
      !["key", "resource", "material", "acquisitionError", "preparationError", "profile"].includes(key) ||
      !Schema.isSchema(s)
    )
      fail("InvalidResourceOption", key)
  return build<Base<Tag, D, undefined, undefined>>({ tag, spec, scope: undefined, evidence: undefined })
}
export function eraseOnAcknowledged<E extends Schema.Constraint>(evidence: E) {
  return <R extends Base>(r: Resource<R>): Resource<Omit<R, "evidence"> & { readonly evidence: E }> =>
    build<Omit<R, "evidence"> & { readonly evidence: E }>({ ...r.source, evidence })
}
type Success<R extends Base, S extends "Retain" | "Consume"> = Omit<R, "success"> & { readonly success: S }
export function retain<R extends Base>(r: Resource<R>): Resource<Success<R, "Retain">> {
  return build<Success<R, "Retain">>({ ...r.source, success: "Retain" })
}
export function consumeOnSuccess<R extends Base>(r: Resource<R>): Resource<Success<R, "Consume">> {
  return build<Success<R, "Consume">>({ ...r.source, success: "Consume" })
}
export function expires<T extends Timer & { readonly mode: "each" }>(timer: T) {
  if (timer.kind !== "Timer" || timer.mode !== "each") return fail("ExpiryRequiresTimerFamily")
  return <R extends Base>(
    r: Resource<R> &
      (Same<Of<T["spec"]["input"]>, Key<R>> extends true
        ? unknown
        : Problem<"ExpiryTimerNeedsResourceKey">),
  ): Resource<R & { readonly expiration: T }> => build({ ...r.source, expiration: timer })
}

/** Project marker-bearing schemas once, preserving both codec service channels. */
export function ProducerSchemaOf<S extends Schema.Constraint>(schema: S): ProducerSchemaOf<S>
export function ProducerSchemaOf(schema: Schema.Constraint): Schema.Constraint {
  return Projection.plan(schema).producer
}
export function DurableSchemaOf<S extends Schema.Constraint>(schema: S): DurableSchemaOf<S>
export function DurableSchemaOf(schema: Schema.Constraint): Schema.Constraint {
  return Projection.plan(schema).durable
}
export function HandlerSchemaOf<S extends Schema.Constraint>(schema: S): HandlerSchemaOf<S>
export function HandlerSchemaOf(schema: Schema.Constraint): Schema.Constraint {
  return Projection.plan(schema).handler
}
