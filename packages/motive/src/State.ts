import { Effect, Schema } from "effect"
import type { Exit } from "effect"
import type { Instruction } from "./Query.js"
import type { Problem } from "./Types.js"
import { fail, isRecord } from "./Types.js"

export const TypeId: unique symbol = Symbol.for("@radiantops/motive/State")
export const VisibleChildrenTypeId: unique symbol = Symbol.for("@radiantops/motive/VisibleChildren")
export type Kind = "Atomic" | "Compound" | "Parallel" | "Done" | "Error" | "History"
export type Fields = Schema.Struct.Fields
export type Shape = Fields | Schema.Struct<Fields>
export type FieldsOf<F extends Shape> = F extends Schema.Struct<infer R> ? R : F extends Fields ? F : never
export type AuthoredTag<N extends string> = N extends `${string}${"/" | "."}${string}` ? never : N

/** No static class side here. In particular, rules cannot reach other rules through a Fact. */
export interface Fact<
  K extends Kind = Kind,
  T extends string = string,
  F extends Fields = Fields,
  I = unknown,
  D = unknown,
  Q extends string = string,
  R extends Schema.Constraint | undefined = Schema.Constraint | undefined,
> {
  readonly kind: K
  readonly tag: T
  readonly fields: F
  readonly identity: I
  readonly data: D
  readonly scope: Q
  readonly result: R
}
export interface Ref<M extends Fact = Fact> {
  readonly [TypeId]: M
}
export type Meta<S extends Ref> = S[typeof TypeId]
export type Tag<S extends Ref> = Meta<S>["tag"]
export type DataOf<S extends Ref> = Meta<S>["data"]
export type PropsOf<S extends Ref> = Schema.Struct.MakeIn<Meta<S>["fields"]>
export type IdentityOf<S extends Ref> = {
  readonly kind: Meta<S>["kind"]
  readonly slot: Schema.Struct.Type<{ readonly _tag: Schema.tag<Tag<S>> } & Meta<S>["fields"]>
} & Meta<S>["identity"]
export type Input<M extends Fact> = M extends {
  kind: "Done" | "Error"
  result: infer R extends Schema.Constraint
}
  ? R["~type.make.in"] | R["Type"]
  : Schema.Struct.MakeIn<M["fields"]>
export type Needs<M extends Fact> = M["kind"] extends "History"
  ? false
  : M extends { kind: "Done" | "Error"; result: infer R extends Schema.Constraint }
    ? undefined extends R["Type"]
      ? false
      : true
    : {} extends Input<M>
      ? false
      : true

export type ChildTupleOf<S> = S extends {
  readonly states: { readonly build: () => infer C extends readonly Ref[] }
}
  ? C
  : readonly []
export type ExecutableOf<S> = ChildTupleOf<S>[number]
export type VisibleChildTupleOf<S> = S extends {
  readonly [VisibleChildrenTypeId]: infer C extends readonly Ref[]
}
  ? C
  : ChildTupleOf<S>
export type ChildUnionOf<S> = VisibleChildTupleOf<S>[number]
export type OfKind<S, K extends Kind> = S extends Ref ? (Meta<S>["kind"] extends K ? S : never) : never
export type Live<S> = S extends Ref ? (Meta<S>["kind"] extends "History" ? never : S) : never
export type Immediate<S> = Live<ExecutableOf<S>>
export type ChildData<S> = DataOf<Immediate<S>>
export type Regions<S> = { readonly [C in Immediate<S> as Tag<C>]: DataOf<C> }

export interface Readable<M extends Fact> extends Ref<M> {
  [Symbol.iterator](): Generator<Instruction<M["data"], M>, M["data"], unknown>
}
export type Class<
  Self,
  K extends Kind,
  T extends string,
  F extends Fields,
  I,
  Q extends string = "",
  R extends Schema.Constraint | undefined = undefined,
  Inherited = I,
> = Schema.Class<Self, Schema.TaggedStruct<T, F>, Inherited> & Readable<Fact<K, T, F, I, Self, Q, R>>
export type History<T extends string, Depth extends "Deep" | "Shallow"> = Ref<
  Fact<"History", T, {}, {}, { readonly _tag: T }, "", undefined>
> & { new (): { readonly _tag: T }; readonly depth: Depth }
export interface MissingSelf<Name extends string> extends Problem<"MissingSelf", Name> {}
type Make<Self, I, K extends Kind> = <const T extends string, const F extends Shape = {}>(
  tag: AuthoredTag<T>,
  fields?: F,
  annotations?: Schema.Annotations.Declaration<Self, readonly [Schema.TaggedStruct<T, FieldsOf<F>>]>,
) => [Self] extends [never] ? MissingSelf<K> : Class<Self, K, T, FieldsOf<F>, I>
type TerminalField<K extends "Done" | "Error", S extends Schema.Constraint | undefined> = {
  readonly [P in K extends "Done" ? "value" : "error"]: S extends Schema.Void | undefined
    ? typeof emptyResult
    : S
}
type Final<Self, I, K extends "Done" | "Error"> = <
  const T extends string,
  R extends Schema.Constraint | undefined = undefined,
>(
  tag: AuthoredTag<T>,
  result?: R,
  annotations?: Schema.Annotations.Declaration<
    Self,
    readonly [Schema.TaggedStruct<T, TerminalField<K, R>>]
  >,
) => [Self] extends [never]
  ? MissingSelf<K>
  : Class<Self, K, T, TerminalField<K, R>, I, "", R extends Schema.Constraint ? R : typeof Schema.Void>

const emptyResult = Schema.Void.pipe(Schema.withConstructorDefault(Effect.undefined))

/** Concrete constructor authority is kept separately from type witnesses. */
export interface Definition {
  readonly kind: Kind
  readonly tag: string
  readonly struct: Schema.Struct<Fields>
  readonly annotations?: Schema.Annotations.Augment | undefined
  readonly result?: Schema.Constraint | undefined
  readonly scope: string
  readonly origin?: Ref | undefined
}
const definitions = new WeakMap<object, Definition>()
export function definition(s: Ref): Definition {
  if (typeof s !== "function") return fail("StateConstructorRequired")
  const def = definitions.get(s) ?? definitions.get(Object.getPrototypeOf(s))
  return def ?? fail("StateConstructorRequired")
}
export function isClass(s: unknown): s is Ref {
  return typeof s === "function" && (definitions.has(s) || definitions.has(Object.getPrototypeOf(s)))
}
function* iterator(this: Ref): Generator<unknown, unknown, unknown> {
  return yield { kind: "strict", subject: this }
}
export function declare(def: Definition, discover?: () => void): Function {
  const { tag, kind, struct, annotations } = def
  if (tag.includes("/")) fail("AuthoredTagsMustNotContainSlash", tag)
  if (tag.includes(".")) fail("AuthoredTagsMustNotContainDot", tag)
  if ("_tag" in struct.fields) fail("ReservedStateField", "_tag")
  const Base =
    kind === "History"
      ? class {
          readonly _tag = tag
        }
      : Schema.TaggedClass<object>()(tag, struct, annotations)
  const ctor = discover
    ? new Proxy(Base, {
        get(target, key, receiver) {
          if (typeof key === "string" && !Reflect.has(target, key)) discover()
          return Reflect.get(target, key, receiver)
        },
        has(target, key) {
          if (typeof key === "string" && !Reflect.has(target, key)) discover()
          return Reflect.has(target, key)
        },
      })
    : Base
  definitions.set(ctor, def)
  Object.defineProperty(Base, TypeId, { value: Object.freeze({ ...def, fields: struct.fields }) })
  if (kind !== "History") Object.defineProperty(Base, Symbol.iterator, { value: iterator })
  return ctor
}
function state(kind: Kind) {
  return (tag: string, shape: Shape = {}, annotations?: Schema.Annotations.Augment) =>
    declare({
      kind,
      tag,
      struct: Schema.isSchema(shape) ? shape : Schema.Struct(shape),
      annotations,
      scope: "",
    })
}
function terminal(kind: "Done" | "Error") {
  return (tag: string, result: Schema.Constraint = Schema.Void, annotations?: Schema.Annotations.Augment) =>
    declare({
      kind,
      tag,
      result,
      struct: Schema.Struct({
        [kind === "Done" ? "value" : "error"]: result === Schema.Void ? emptyResult : result,
      }),
      annotations,
      scope: "",
    })
}
function history<D extends "Deep" | "Shallow">(depth: D) {
  return <const T extends string>(
    tag: AuthoredTag<T>,
    annotations?: Schema.Annotations.Augment,
  ): History<T, D> => {
    const ctor = declare({ tag, kind: "History", struct: Schema.Struct({}), annotations, scope: "" })
    return Object.assign(ctor, { depth }) as History<T, D>
  }
}
/** Declare a leaf with `class Idle extends State.Atomic<Idle>()("Idle") {}`.
 * Pass the class itself as the first type argument. Its fields live until exit. */
export function Atomic<Self = never, Identity = {}>(): Make<Self, Identity, "Atomic"> {
  return state("Atomic") as Make<Self, Identity, "Atomic">
}
export function Compound<Self = never, Identity = {}>(): Make<Self, Identity, "Compound"> {
  return state("Compound") as Make<Self, Identity, "Compound">
}
export function Parallel<Self = never, Identity = {}>(): Make<Self, Identity, "Parallel"> {
  return state("Parallel") as Make<Self, Identity, "Parallel">
}
export function Done<Self = never, Identity = {}>(): Final<Self, Identity, "Done"> {
  return terminal("Done") as Final<Self, Identity, "Done">
}
export function Error<Self = never, Identity = {}>(): Final<Self, Identity, "Error"> {
  return terminal("Error") as Final<Self, Identity, "Error">
}
export function DeepHistory() {
  return history("Deep")
}
export function ShallowHistory() {
  return history("Shallow")
}

export type ResultOf<S> = S extends Ref
  ? Meta<S>["result"] extends infer R extends Schema.Constraint
    ? R["Type"]
    : never
  : never
export type Failure<S> = S extends Ref
  ? Meta<S>["kind"] extends "Error"
    ? ResultOf<S>
    : Meta<S>["kind"] extends "Compound"
      ? ResultOf<OfKind<ExecutableOf<S>, "Error">>
      : never
  : never
type OpenRegion<S> = S extends Ref ? ([Success<S> | Failure<S>] extends [never] ? Tag<S> : never) : never
export type Success<S> = S extends Ref
  ? Meta<S>["kind"] extends "Done"
    ? ResultOf<S>
    : Meta<S>["kind"] extends "Parallel"
      ? [OpenRegion<Immediate<S>>] extends [never]
        ? { readonly [C in Immediate<S> as Tag<C>]: Exit.Exit<Success<C>, Failure<C>> }
        : never
      : ResultOf<OfKind<ExecutableOf<S>, "Done">>
  : never
export interface Completion<S extends Ref, K extends "Done" | "Error"> {
  readonly kind: K
  readonly source: S
  readonly channel: "State"
}
const completions = new WeakSet<object>()
const scopes = new WeakSet<object>()
export function isCompletion(value: unknown): value is Completion<Ref, "Done" | "Error"> {
  return isRecord(value) && completions.has(value)
}
export function isDefectScope(value: unknown): value is DefectScope<Ref> {
  return isRecord(value) && scopes.has(value)
}
function completion<S extends Ref, K extends "Done" | "Error">(source: S, kind: K): Completion<S, K> {
  if (!isClass(source)) return fail("StateCompletionRequiresState")
  const value = Object.freeze({ channel: "State" as const, source, kind })
  completions.add(value)
  return value
}
export function rebaseCompletion(original: Completion<Ref, "Done" | "Error">, source: Ref) {
  if (!isCompletion(original)) return fail("InvalidStateCompletion")
  return completion(source, original.kind)
}
export function done<S extends Ref>(
  source: S &
    NoInfer<
      Meta<S>["kind"] extends "Compound" | "Parallel"
        ? [Success<S>] extends [never]
          ? Problem<"StateCannotComplete", Tag<S>>
          : unknown
        : Problem<"StateCannotComplete", Tag<S>>
    >,
): Completion<S, "Done"> {
  return completion(source, "Done")
}
export function error<S extends Ref>(
  source: S &
    NoInfer<
      Meta<S>["kind"] extends "Compound"
        ? [Failure<S>] extends [never]
          ? Problem<"StateCannotError", Tag<S>>
          : unknown
        : Problem<"StateCannotError", Tag<S>>
    >,
): Completion<S, "Error"> {
  return completion(source, "Error")
}
/** Resolve only after the enclosing declaration has been collected. */
export function initial(s: Ref): readonly Ref[] {
  if (!isRecord(s) || !isRecord(s.states) || typeof s.states.initial !== "function") return []
  const result: unknown = s.states.initial()
  if (isClass(result)) return [result]
  if (!Array.isArray(result) || result.length < 2 || !result.every(isClass))
    return fail("InitialNeedsTarget")
  return result
}
export function children(s: Ref): readonly Ref[] {
  if (isRecord(s) && isRecord(s.states) && typeof s.states.build === "function") return s.states.build()
  return []
}
export type DefectScope<S extends Ref> = import("./Event.js").WorkOutcome<
  string,
  "Defect",
  import("./Occurrence.js").Defect
> & {
  readonly scope: S
}
export function defect<S extends Ref>(scope: S): DefectScope<S> {
  const value = Object.freeze({
    channel: "Work",
    name: definition(scope).tag,
    scope,
    kind: "Defect",
  } as const)
  scopes.add(value)
  return value
}
