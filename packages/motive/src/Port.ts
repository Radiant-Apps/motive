import { Context, Layer, Schema, Effect } from "effect"
import { original } from "./Occurrence.js"
import * as Activity from "./Activity.js"
import type { BindingServices } from "./Work.js"
import type { IfBad } from "./Types.js"
import { fail } from "./Types.js"

export interface Job<D extends Activity.Spec = Activity.Spec> {
  readonly kind: "Job"
  readonly definition: D
}
export interface Fact<F extends Schema.Struct.Fields = Schema.Struct.Fields> {
  readonly kind: "Fact"
  readonly fields: F
}
type Members = Readonly<Record<string, Job | Fact>>
type Reserved = "_tag" | "name" | "members" | "of" | "toLayer"
export function activity<const D extends Activity.Spec>(definition: D): Job<D> {
  return { kind: "Job", definition }
}
export function emit<const F extends Schema.Struct.Fields>(fields: F): Fact<F> {
  return { kind: "Fact", fields }
}
export type FactOf<N extends string, D, P extends string> =
  D extends Fact<infer F> ? Schema.TaggedStruct<N, F> & { readonly port: P } : never
export type Facts<N extends string, M extends Members> = {
  [K in keyof M & string]: FactOf<`${N}.${K}`, M[K], N>
}[keyof M & string]
export type WithFacts<D extends Activity.Spec, N extends string, M extends Members> = Omit<D, "emits"> & {
  readonly emits: readonly (Activity.Emits<D> | Facts<N, M>)[]
} extends infer S extends Activity.Spec
  ? S
  : never
export type Citizen<N extends string, D, P extends string, M extends Members> =
  D extends Job<infer A>
    ? Activity.Definition<N, WithFacts<A, P, M>, P> & { readonly port: P }
    : FactOf<N, D, P>
export type Citizens<N extends string, M extends Members> = {
  readonly [K in keyof M & string]: Citizen<`${N}.${K}`, M[K], N, M>
}
export type Handlers<N extends string, M extends Members> = {
  readonly [K in keyof M & string]: M[K] extends Job<infer D>
    ? Activity.Handler<WithFacts<D, N, M>, unknown>
    : M[K] extends Fact<infer F>
      ? (args: {
          readonly event: Schema.TaggedStruct<`${N}.${K}`, F>["Type"]
        }) => Effect.Effect<void, never, unknown>
      : never
}
export interface Service<N extends string> {
  readonly name: N
}
export type Port<N extends string, M extends Members> = Citizens<N, M> & {
  readonly name: N
  readonly members: Citizens<N, M>
  of<const H extends Handlers<N, M>>(handlers: H & Record<Exclude<keyof H, keyof M>, never>): H
  toLayer<const H extends Handlers<N, M>, R>(
    handlers: Effect.Effect<H & Record<Exclude<keyof H, keyof M>, never>, never, R>,
  ): Layer.Layer<Service<N>, never, BindingServices<Effect.Effect<H, never, R>>>
  toLayer<const H extends Handlers<N, M>>(
    handlers: H & Record<Exclude<keyof H, keyof M>, never>,
  ): Layer.Layer<Service<N>, never, BindingServices<H>>
}
export interface Descriptor {
  readonly name: string
  readonly members: Readonly<Record<string, object>>
  readonly jobs: readonly string[]
  readonly facts: readonly string[]
}
const owners = new WeakMap<object, Descriptor>()
export function owner(member: object): Descriptor | undefined {
  return owners.get(original(member) ?? member)
}
export function service(name: string) {
  return Context.Service<{ readonly descriptor: Descriptor; readonly build: unknown }>(
    "motive/ports/" + name,
  )
}
export function make<const N extends string, const M extends Members>(
  name: N,
  members: M & NoInfer<IfBad<Extract<keyof M, Reserved>, "ReservedPortMember">>,
): Port<N, M>
export function make(name: string, members: Members): unknown {
  if (!name) fail("PortNeedsName")
  const created: Record<string, object> = Object.create(null)
  const facts: import("./Event.js").Event[] = []
  const jobs: string[] = [],
    labels: string[] = []
  for (const [k, v] of Object.entries(members)) {
    if (["_tag", "name", "members", "of", "toLayer"].includes(k)) fail("ReservedPortMember", k)
    if (v.kind === "Fact") {
      const schema = Object.assign(Schema.TaggedStruct(name + "." + k, v.fields), { port: name })
      created[k] = schema
      facts.push(schema)
      labels.push(k)
    }
  }
  for (const [k, v] of Object.entries(members)) {
    if (v.kind !== "Job") continue
    const emits = Array.from(new Set([...(v.definition.emits ?? []), ...facts]))
    created[k] = Activity.define(name + "." + k, { ...v.definition, emits }, name)
    jobs.push(k)
  }
  const descriptor = Object.freeze({
    name,
    members: Object.freeze(created),
    jobs: Object.freeze(jobs),
    facts: Object.freeze(labels),
  })
  for (const member of Object.values(created)) owners.set(member, descriptor)
  function of(handlers: Record<string, unknown>) {
    if (
      Object.keys(handlers).length !== Object.keys(created).length ||
      Object.keys(created).some((k) => !Object.hasOwn(handlers, k) || typeof handlers[k] !== "function")
    )
      fail("PortRequiresEveryHandler", name)
    return handlers
  }
  return Object.freeze({
    ...created,
    name,
    members: created,
    of,
    toLayer: (handlers: Record<string, unknown> | Effect.Effect<Record<string, unknown>, never, object>) =>
      Layer.succeed(service(name))({
        descriptor,
        build: Effect.isEffect(handlers) ? Effect.map(handlers, of) : of(handlers),
      }),
  })
}
