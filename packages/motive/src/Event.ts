import { Schema, type Cause } from "effect"
import type * as State from "./State.js"
import { fail, isRecord } from "./Types.js"
export type SchemaEvent = Schema.Constraint & { readonly Type: { readonly _tag: string } }
export type Language = "explicit" | "public" | "private"
export interface Address<
  S extends SchemaEvent = SchemaEvent,
  P extends string = string,
  L extends Language = Language,
> {
  readonly schema: S
  readonly prefix: P
  readonly language: L
}
/** Local references may be nested. Global namespace references never move. */
export interface Relative<S extends SchemaEvent = SchemaEvent, P extends string = string> extends Address<
  S,
  P,
  "explicit"
> {
  readonly relative: true
}
export type Placed<E, P extends string> =
  E extends Relative<infer S, infer Path> ? Relative<S, `${P}${Path}`> : E
export const isRelative = (event: Event): event is Relative =>
  "relative" in event && event.relative === true && "prefix" in event
export function place(event: Event, prefix: string): Event {
  return prefix && isRelative(event) ? Object.freeze({ ...event, prefix: prefix + event.prefix }) : event
}
export type Event = SchemaEvent | Address
export type SchemaOf<E> = E extends Address<infer S> ? S : E extends SchemaEvent ? E : never
export type Tag<E> = SchemaOf<E>["Type"]["_tag"]
export type Prefix<E> = E extends Address ? E["prefix"] : ""
export type Name<E> = E extends Event ? `${Prefix<E>}${Tag<E>}` : never
export type Manifest<U extends Event, P extends string = ""> = {
  readonly [E in U as Tag<E>]: Address<SchemaOf<E>, P, E extends Address ? E["language"] : "explicit">
}
export type Qualify<E, P extends string> = E extends Event
  ? E extends Address
    ? Address<E["schema"], `${P}${E["prefix"]}`, E["language"]>
    : Address<SchemaOf<E>, P, "explicit">
  : never
export type Input<E extends Event> = Omit<Exclude<SchemaOf<E>["~type.make.in"], void>, "_tag">
export type Channel =
  | "Done"
  | "Error"
  | "Defect"
  | "MemberDone"
  | "MemberError"
  | "MemberDefect"
  | "MemberAdded"
  | "MemberRemoved"
  | "Settled"
  | "Empty"
  | "Emit"
export type WorkOutcome<
  Name extends string = string,
  K extends Channel = Channel,
  A = unknown,
  ErrorCodec extends Schema.Constraint = Schema.Constraint,
> = {
  readonly channel: "Work"
  readonly name: Name
  readonly kind: K
  readonly _payload?: A
  readonly _errorCodec?: ErrorCodec
}
export type Trigger = Event | State.Completion<State.Ref, "Done" | "Error"> | WorkOutcome
export type Triggers = Trigger | readonly [Trigger, Trigger, ...Trigger[]]
export const NamespaceTypeId: unique symbol = Symbol.for("@radiantops/motive/Namespace")
/** Driver-only transport assertion of an event's decoded PrimaryKey (string key, or null for unkeyed). */
export const PrimaryKeyAssertionTypeId: unique symbol = Symbol.for("@radiantops/motive/PrimaryKeyAssertion")
export type Vocabulary = Event | readonly Vocabulary[]
/** A namespace's schema decodes to bare classes. Preserve its addressed
 * members here, where public ingress and the listener-source proof meet. */
export type Leaves<T> = [Vocabulary] extends [T]
  ? Event
  : T extends { readonly [NamespaceTypeId]: { readonly members: readonly (infer U extends Event)[] } }
    ? U
    : T extends Address
      ? T
      : T extends SchemaEvent
        ? [T["Type"]] extends [never]
          ? never
          : T extends { readonly cases: infer C }
            ? Extract<C[keyof C], Event>
            : T extends { readonly members: readonly (infer U)[] }
              ? Leaves<U>
              : T
        : T extends readonly (infer U)[]
          ? Leaves<U>
          : never
export type Members<T> = T extends readonly (infer V)[] ? Members<V> : T extends Event ? Leaves<T> : T
type Head<K> = K extends `${infer H}/${string}` ? H : K
type Below<T, P extends string> = {
  readonly [K in keyof T as K extends `${P}/${infer R}` ? R : never]: T[K]
}
export type Tree<T> = {
  readonly [P in Head<keyof T & string>]: P extends keyof T ? T[P] : Tree<Below<T, P>>
}
type Settled<K, A> = K extends "MemberDone"
  ? { readonly key: string; readonly value: A }
  : K extends "MemberError"
    ? { readonly key: string; readonly error: A; readonly cause: Cause.Cause<A> }
    : K extends "MemberDefect"
      ? { readonly key: string } & A
      : K extends "Defect" | "MemberAdded" | "MemberRemoved" | "Emit"
        ? A
        : K extends "Settled" | "Empty"
          ? {}
          : K extends "Done"
            ? { readonly value: A }
            : { readonly error: A; readonly cause: Cause.Cause<A> }
export type Of<E> = E extends Event
  ? SchemaOf<E>["Type"]
  : E extends State.Completion<infer S, infer K>
    ? Settled<K, K extends "Done" ? State.Success<S> : State.Failure<S>>
    : E extends WorkOutcome<string, infer K, infer A>
      ? Settled<K, A>
      : E extends readonly unknown[]
        ? Of<E[number]>
        : never

export function event<S extends SchemaEvent>(schema: S): Address<S, "", "public"> {
  return { schema, prefix: "", language: "public" }
}
export function internal<S extends SchemaEvent>(schema: S): Address<S, "", "private"> {
  return { schema, prefix: "", language: "private" }
}
export function address(value: Event): Address {
  return "prefix" in value ? value : { prefix: "", schema: value, language: "explicit" }
}
export const reservedEventPrefixes = Object.freeze([
  "motive.",
  "done.",
  "error.",
  "defect.",
  "retrying.",
  "memberadded.",
  "memberremoved.",
  "memberdone.",
  "membererror.",
  "memberdefect.",
  "empty.",
  "settled.",
  "emit.",
])
export function validateHead(head: string) {
  if (reservedEventPrefixes.some((prefix) => head.startsWith(prefix))) fail("ReservedEventPrefix", head)
}
export function name(value: Event): string {
  const { schema, prefix } = address(value)
  if (!isRecord(schema) || !isRecord(schema.fields) || !isRecord(schema.fields._tag))
    return fail("SingleLiteralTagRequired")
  const tag = schema.fields._tag
  const literal = tag.literal ?? (isRecord(tag.ast) && tag.ast.literal)
  if (typeof literal !== "string" || !literal || literal.includes("/"))
    return fail("SingleLiteralTagRequired")
  validateHead(prefix.split("/")[0] || literal)
  return prefix + literal
}
/** How an Activity's handler names one of its events. A component's own event
 * ends with a slash, as in "Ring/". A full address ends in a nonempty tag.
 * Only the machine knows the full address after a migration moves the work. */
export function declaredName(event: Event) {
  return "relative" in event && event.relative === true ? name(event) + "/" : name(event)
}
export function manifest(events: readonly Event[], prefix: string): Record<string, Address> {
  const output: Record<string, Address> = Object.create(null)
  for (const event of events) {
    const short = name(event).split("/").at(-1)!
    if (short in output) fail("DuplicateEvent", short)
    output[short] = Object.freeze({ ...address(event), prefix })
  }
  return Object.freeze(output)
}

/** Expand declarations once. A transform that erased union membership is
 * insufficient evidence for selecting a codec at an untrusted boundary. */
function isAddress(u: unknown): u is Address {
  return (
    isRecord(u) &&
    typeof u.prefix === "string" &&
    Schema.isSchema(u.schema) &&
    (u.language === "explicit" || u.language === "private" || u.language === "public")
  )
}
export function vocabulary(value: unknown): readonly Event[] {
  const result: Event[] = []
  const visit = (u: unknown) => {
    if (Array.isArray(u)) {
      for (const item of u) visit(item)
      return
    }
    if (!isRecord(u)) return fail("EventSchemaRequired")
    if (isAddress(u)) {
      result.push(u)
      return
    }
    if (!Schema.isSchema(u)) return fail("EventSchemaRequired")
    const ns = u[NamespaceTypeId]
    if (isRecord(ns) && Array.isArray(ns.members)) {
      visit(ns.members)
      return
    }
    if (u.ast._tag === "Never") return
    if (Array.isArray(u.members)) {
      visit(u.members)
      return
    }
    if (isRecord(u.cases)) {
      visit(Object.values(u.cases))
      return
    }
    if (u.ast._tag === "Union") return fail("EventVocabularyUnionMustRetainMembers")
    const event: SchemaEvent = u as SchemaEvent
    name(event)
    result.push(event)
  }
  visit(value)
  return Object.freeze(result)
}
export function triggers(value: unknown): Triggers {
  const all: Trigger[] = []
  for (const item of Array.isArray(value) ? value : [value]) {
    if (isRecord(item) && (item.channel === "State" || item.channel === "Work")) all.push(item as Trigger)
    else all.push(...vocabulary(item))
  }
  const [one, two, ...rest] = all
  if (!one) return fail("EventListenerNeedsMembers")
  return two ? [one, two, ...rest] : one
}
