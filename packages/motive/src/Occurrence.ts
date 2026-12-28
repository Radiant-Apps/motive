import type { Exit, Option, Schema } from "effect"
import type * as Ev from "./Event.js"
import type * as Query from "./Query.js"
import type { Problem } from "./Types.js"
import { fail } from "./Types.js"

export type Mode = "single" | "batch" | "each"
export interface Unit {
  readonly name: string
  readonly kind: "Child" | "Timer" | "Activity"
  readonly spec: object
  readonly mode?: Mode
}
export type Name<N extends string, Tag extends string> = N extends "" | Tag | `${string}.${string}`
  ? Problem<"InvalidOccurrenceName", N>
  : unknown
export type Evidence = import("./Incident.js").Evidence
export type Defect = { readonly incident: Evidence; readonly defect: unknown }
export type Ref = string
export type Members<A, E> = Readonly<
  Record<string, { readonly ref: Ref; readonly exit: Option.Option<Exit.Exit<A, E>> }>
>
/** Keep only the declared identity of a family, never its iterator or its child chart. */
export interface AnyFamilyFact {
  readonly family: Unit
  readonly placement: string
}
export type FamilyFact<F extends Unit> = {
  readonly family: Pick<F, "kind" | "name" | "mode" | "spec"> &
    (F extends { readonly tag: infer T } ? { readonly tag: T } : {})
  readonly placement: F extends { readonly [Placement]: infer P extends string } ? P : ""
}
export declare const Placement: unique symbol
export interface Readable<A = unknown, E = unknown> extends Unit {
  readonly mode: "batch" | "each"
  [Symbol.iterator](): Generator<Query.Instruction<Members<A, E>, FamilyFact<this>>, Members<A, E>, unknown>
}
export type ReadOf<F> = F extends Readable<infer A, infer E> ? Members<A, E> : never
type Key = { readonly key: string }
export type Family<
  N extends string,
  M extends "batch" | "each",
  A,
  E,
  K extends Unit["kind"],
  ErrorCodec extends Schema.Constraint = never,
> = Readable<A, E> & {
  readonly name: N
  readonly mode: M
} & ([K, A] extends ["Child", never] ? {} : { readonly MemberDone: Ev.WorkOutcome<N, "MemberDone", A> }) &
  (K extends "Timer"
    ? {}
    : {
        readonly MemberDefect: Ev.WorkOutcome<N, "MemberDefect", Defect>
      } & ([K, E] extends ["Child", never]
        ? {}
        : { readonly MemberError: Ev.WorkOutcome<N, "MemberError", E, ErrorCodec> })) &
  (M extends "batch"
    ? {
        readonly Done: Ev.WorkOutcome<N, "Done", Readonly<Record<string, Exit.Exit<A, E>>>>
      }
    : {
        readonly MemberAdded: Ev.WorkOutcome<N, "MemberAdded", Key>
        readonly MemberRemoved: Ev.WorkOutcome<N, "MemberRemoved", Key>
        readonly Empty: Ev.WorkOutcome<N, "Empty", void>
        readonly Settled: Ev.WorkOutcome<N, "Settled", void>
      })

const origins = new WeakMap<object, Unit>()
const sites = new WeakMap<object, Unit>()
export function origin(unit: Unit): Unit {
  return origins.get(unit) ?? unit
}
export function original(value: object): Unit | undefined {
  return origins.get(value)
}
export function isSite(value: object) {
  return origins.has(value)
}
export function site(channel: object): Unit | undefined {
  return sites.get(channel)
}
export function reference<T extends object>(ref: T, owner: Unit): T {
  sites.set(ref, owner)
  return Object.freeze(ref)
}
/** Scope a reference to one Component placement while retaining the original
 * implementation, address vocabulary and family query subject. */
export function project(unit: Unit): Unit {
  const placed: Unit = Object.create(unit)
  origins.set(placed, origin(unit))
  function channels(group: object): object {
    const table = Object.create(null)
    for (const [key, value] of Object.entries(group)) {
      table[key] = site(value) === unit ? reference({ ...value }, placed) : channels(value)
    }
    return Object.freeze(table)
  }
  for (const [key, value] of Object.entries(unit)) {
    if (site(value) === unit)
      Object.defineProperty(placed, key, { value: reference({ ...value }, placed), enumerable: true })
    else if (unit.kind === "Child" && (key === "events" || key === "emits"))
      Object.defineProperty(placed, key, { value: channels(value), enumerable: true })
  }
  if (unit.mode !== "single")
    Object.defineProperty(placed, Symbol.iterator, {
      value: function* (): Generator<Query.Step, unknown, unknown> {
        return yield { kind: "each", subject: placed }
      },
    })
  return Object.freeze(placed)
}
export function decorate<U extends Unit>(
  unit: U,
  extend?: (target: U) => void,
  channels = { done: true, error: true },
) {
  function create(base: U, mode: Mode, name: string): U {
    if (!name || ((mode !== "single" || name !== unit.name) && (name.includes(".") || name === unit.name)))
      fail("InvalidOccurrenceName", name)
    const target = Object.assign(base, { name, mode })
    origins.set(target, unit)
    function put(kind: Ev.Channel) {
      Object.defineProperty(target, kind, {
        enumerable: true,
        value: reference({ channel: "Work", kind, name }, target),
      })
    }
    if (mode === "single") {
      if (channels.done) put("Done")
      if (unit.kind !== "Timer") {
        if (channels.error) put("Error")
        put("Defect")
      }
    } else {
      Object.defineProperty(target, Symbol.iterator, {
        value: function* (): Generator<Query.Step, unknown, unknown> {
          return yield { kind: "each", subject: target }
        },
      })
      if (channels.done) put("MemberDone")
      if (unit.kind !== "Timer") {
        if (channels.error) put("MemberError")
        put("MemberDefect")
      }
      if (mode === "batch") put("Done")
      else {
        put("MemberAdded")
        put("MemberRemoved")
        put("Settled")
        put("Empty")
      }
    }
    extend?.(target)
    return target
  }
  const base = { ...unit }
  const copy = (mode: Mode) => (name: string) => {
    if (name === unit.name) fail("OccurrenceNameReserved", name)
    return Object.freeze(create({ ...base }, mode, name))
  }
  return Object.assign(create(unit, "single", unit.name), {
    as: copy("single"),
    batch: copy("batch"),
    each: copy("each"),
  })
}
