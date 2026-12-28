import { Schema, SchemaGetter } from "effect"
import * as Ev from "./Event.js"
import type { Problem } from "./Types.js"
import { fail, isRecord } from "./Types.js"

export const TypeId: typeof Ev.NamespaceTypeId = Ev.NamespaceTypeId
export interface Prepared<E extends Ev.Event = Ev.Event> {
  readonly address: E
  readonly value: Ev.Of<E>
}
const prepared = new WeakSet<object>()
export function prepare<const E extends Ev.Event>(address: E, value: NoInfer<Ev.Of<E>>): Prepared<E> {
  if (value._tag !== Ev.name(address).split("/").at(-1)) return fail("EventAddressMismatch")
  const pair = Object.freeze({ address, value })
  prepared.add(pair)
  return pair
}
export function isPrepared(value: unknown): value is Prepared {
  return isRecord(value) && prepared.has(value)
}
export function resolve(events: readonly Ev.Event[], input: unknown, nameOf = Ev.name) {
  if (isPrepared(input)) {
    // A component's own event can have the name and schema of a global one.
    const e = events.includes(input.address)
      ? input.address
      : events.find(
          (a) =>
            nameOf(a) === nameOf(input.address) &&
            Ev.address(a).schema === Ev.address(input.address).schema,
        )
    if (!e) return fail("EventTagMustBelongToChartAlphabet", Ev.name(input.address))
    return { address: Ev.name(e), event: input.value, reference: e }
  }
  const name = isRecord(input) ? input._tag : undefined
  const candidates = events.filter((e) => Ev.name(e).split("/").at(-1) === name)
  const reference = candidates[0]
  if (!reference) return fail("EventTagMustBelongToChartAlphabet", String(name))
  if (candidates.length !== 1) return fail("AmbiguousEventAddress", String(name))
  return { address: Ev.name(reference), event: input, reference }
}
type Segment<C extends string> = C extends "" | `${string}/${string}`
  ? Problem<"InvalidNamespaceSegment", C>
  : unknown
export type Path<T> = T extends readonly [infer H extends string, ...infer Tail extends string[]]
  ? `${H}/${Path<Tail>}`
  : T extends string
    ? `${T}/`
    : ""
export type SetOf =
  | readonly Ev.SchemaEvent[]
  | { readonly members: readonly Ev.SchemaEvent[] }
  | { readonly cases: Readonly<Record<string, Ev.SchemaEvent>> }
export type UnionOf<E> = E extends readonly (infer A extends Ev.SchemaEvent)[]
  ? A
  : E extends { members: infer M }
    ? UnionOf<M>
    : E extends { cases: infer C }
      ? Extract<C[keyof C], Ev.SchemaEvent>
      : never
export type Namespace<P extends string, U extends Ev.SchemaEvent> = Schema.Codec<
  U["Type"],
  unknown,
  U["DecodingServices"],
  U["EncodingServices"]
> &
  Ev.Manifest<U, P> & { readonly [TypeId]: { readonly members: readonly Ev.Qualify<U, P>[] } }
export type Checked<P> = P &
  NoInfer<P extends string ? Segment<P> : { [K in keyof P]: P[K] extends string ? Segment<P[K]> : unknown }>
export function make<const P extends string | readonly [string, ...string[]], const E extends SetOf>(
  path: Checked<P>,
  events: E,
): Namespace<Path<P>, UnionOf<E>>
export function make(path: string | readonly string[], events: SetOf): unknown {
  const prefix = prefixOf(path)
  const items = eventMembers(events)
  const refs = Ev.manifest(items, prefix)
  const members = Object.freeze(Object.values(refs))
  const union = Schema.Union(items)
  const remap = (input: unknown, add: boolean) => {
    if (!isRecord(input) || typeof input._tag !== "string" || (!add && !input._tag.startsWith(prefix)))
      return fail("EventAddressMismatch")
    return { ...input, _tag: add ? prefix + input._tag : input._tag.slice(prefix.length) }
  }
  const codec = Schema.Unknown.pipe(
    Schema.decodeTo(union, {
      decode: SchemaGetter.transform((u) => remap(u, false)),
      encode: SchemaGetter.transform((u) => remap(u, true)),
    }),
  )
  return Object.assign(codec, refs, { [TypeId]: Object.freeze({ members }) })
}

export function prefixOf(path: string | readonly string[]) {
  const segments = typeof path === "string" ? [path] : path
  if (!segments.length || segments.some((s) => typeof s !== "string" || !s || s.includes("/")))
    return fail("InvalidNamespaceSegment")
  Ev.validateHead(segments[0]!)
  return segments.join("/") + "/"
}
export function eventMembers(events: SetOf) {
  const items =
    "members" in events ? events.members : "cases" in events ? Object.values(events.cases) : events
  if (!items.length) return fail("NamespaceNeedsEvents")
  return items
}
