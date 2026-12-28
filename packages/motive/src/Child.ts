import type { Schema } from "effect"
import * as Occurrence from "./Occurrence.js"
import * as Query from "./Query.js"
import * as Ev from "./Event.js"
import type * as R from "./Resource.js"
import { fail } from "./Types.js"
import type { NonEmpty, Problem, Distinct } from "./Types.js"

export interface SlotDeclaration {
  readonly slot: R.Slot
  readonly resources: NonEmpty<R.AnyMarker>
}
export interface Member {
  readonly input?: Schema.Constraint
  readonly output: Schema.Constraint
  readonly error: Schema.Constraint
  readonly accepts?: readonly Ev.Event[]
  readonly emits?: readonly Ev.Event[]
  readonly slots?: readonly SlotDeclaration[]
  readonly resources?: readonly R.AnyMarker[]
}
export interface Spec extends Member {
  readonly name: string
  readonly recursive?: { readonly maximumDepth: number }
}
export interface Any {
  readonly kind: "Child"
  readonly name: string
  readonly mode?: Occurrence.Mode
  readonly spec: Spec
}
/** Rules need a child contract, never the handle's generic closure method. */
export interface Reference<
  B extends Spec,
  N extends string = B["name"],
  M extends Occurrence.Mode = "single",
> extends Any {
  readonly name: N
  readonly mode: M
  readonly spec: B
}
export type Slots<B> = B extends { readonly slots: readonly (infer C extends SlotDeclaration)[] }
  ? C
  : never
export type Free<B> = B extends { readonly resources: readonly (infer M extends R.AnyMarker)[] } ? M : never
export type Accepted<B> = B extends { readonly accepts: readonly (infer E extends Ev.Event)[] } ? E : never
export type Emitted<B> = B extends { readonly emits: readonly (infer E extends Ev.Event)[] } ? E : never
export type Input<B> = B extends { readonly input: infer I extends Schema.Constraint } ? I : undefined
export interface EventRef<E extends Ev.Event = Ev.Event, M extends Occurrence.Mode = Occurrence.Mode> {
  readonly channel: "ChildEvent"
  readonly address: E
  readonly mode: M
}
export type EventRefs<B extends Spec, M extends Occurrence.Mode> = Ev.Tree<{
  readonly [E in Accepted<B> as Ev.Name<E>]: EventRef<E, M>
}>
type EmitRefs<B extends Spec, N extends string, M extends Occurrence.Mode> = Ev.Tree<{
  readonly [E in Emitted<B> as Ev.Name<E>]: Ev.WorkOutcome<
    N,
    "Emit",
    M extends "single" ? Ev.Of<E> : { readonly payload: { readonly key: string; readonly event: Ev.Of<E> } }
  >
}>
export type Named<B extends Spec, N extends string, M extends Occurrence.Mode> = {
  readonly kind: "Child"
  readonly name: N
  readonly spec: B
  readonly mode: M
  readonly events: EventRefs<B, M>
  readonly emits: EmitRefs<B, N, M>
} & {
  readonly [C in Slots<B> as C["slot"]["name"]]: C["slot"]
} & (M extends "single"
    ? { readonly Defect: Ev.WorkOutcome<N, "Defect", Occurrence.Defect> } & ([B["output"]["Type"]] extends [
        never,
      ]
        ? {}
        : { readonly Done: Ev.WorkOutcome<N, "Done", B["output"]["Type"]> }) &
        ([B["error"]["Type"]] extends [never]
          ? {}
          : { readonly Error: Ev.WorkOutcome<N, "Error", B["error"]["Type"], B["error"]> })
    : Occurrence.Family<
        N,
        Extract<M, "each" | "batch">,
        B["output"]["Type"],
        B["error"]["Type"],
        "Child",
        B["error"]
      >)
export type Site<B extends Spec> = Named<B, B["name"], "single"> & {
  as<const N extends string>(name: N & Occurrence.Name<N, B["name"]>): Named<B, N, "single">
  each<const N extends string>(name: N & Occurrence.Name<N, B["name"]>): Named<B, N, "each">
  batch<const N extends string>(name: N & Occurrence.Name<N, B["name"]>): Named<B, N, "batch">
  readonly depth: Query.Of<number>
}
export function isEventRef(value: unknown): value is EventRef {
  return (
    typeof value === "object" &&
    value !== null &&
    "channel" in value &&
    value.channel === "ChildEvent" &&
    Occurrence.site(value)?.kind === "Child"
  )
}
export function create(spec: Spec, slots: Record<string, unknown> = {}) {
  for (const key of Object.keys(slots))
    if (
      [
        "kind",
        "name",
        "mode",
        "spec",
        "events",
        "emits",
        "input",
        "make",
        "recursive",
        "depth",
        "as",
        "each",
        "batch",
        "Defect",
      ].includes(key) ||
      (key === "Done" && spec.output.ast._tag !== "Never") ||
      (key === "Error" && spec.error.ast._tag !== "Never")
    )
      fail("ReservedContractSlot", key)
  const base: Any = { kind: "Child", name: spec.name, spec, ...slots }
  return Object.assign(
    Occurrence.decorate(
      base,
      (unit) => {
        const fields = (events: readonly Ev.Event[], input: boolean) => {
          const out: Record<string, unknown> = Object.create(null)
          for (const address of events) {
            const key = Ev.name(address)
            const ref = input
              ? { channel: "ChildEvent", address, mode: unit.mode }
              : { channel: "Work", name: unit.name, kind: "Emit", address }
            const parts = key.split("/")
            let parent = out
            for (const part of parts.slice(0, -1))
              parent = (parent[part] ??= Object.create(null)) as Record<string, unknown>
            const label = parts.at(-1)!
            if (Object.hasOwn(parent, label)) throw new TypeError("DuplicateEvent (" + key + ")")
            parent[label] = Occurrence.reference(ref, unit)
          }
          return Object.freeze(out)
        }
        Object.assign(unit, {
          events: fields(spec.accepts ?? [], true),
          emits: fields(spec.emits ?? [], false),
        })
      },
      { done: spec.output.ast._tag !== "Never", error: spec.error.ast._tag !== "Never" },
    ),
    { depth: Query.read<number>("depth", spec) },
  )
}
type SlotChecks<C extends readonly SlotDeclaration[], Names = never> = C extends readonly [
  infer First extends SlotDeclaration,
  ...infer Tail extends readonly SlotDeclaration[],
]
  ? First["slot"]["name"] extends
      | Names
      | keyof Any
      | "input"
      | "events"
      | "emits"
      | "make"
      | "recursive"
      | "as"
      | "each"
      | "batch"
      | "Defect"
      | "depth"
    ? Problem<"ContractSlotNamesMustBeUnique", First["slot"]["name"]>
    : R.Requirements<First["resources"], never, First["slot"]["source"]> &
        SlotChecks<Tail, Names | First["slot"]["name"]>
  : unknown
type Names<Events extends readonly Ev.Event[]> = { [K in keyof Events]: Ev.Name<Events[K]> }
export type Check<B> = (B extends { readonly slots: infer L extends readonly SlotDeclaration[] }
  ? SlotChecks<
      L,
      | (B extends { output: { Type: never } } ? never : "Done")
      | (B extends { error: { Type: never } } ? never : "Error")
    >
  : unknown) &
  (B extends { readonly resources: infer L extends readonly R.AnyMarker[] } ? R.Requirements<L> : unknown) &
  (B extends { readonly accepts: infer E extends readonly Ev.Event[] } ? Distinct<Names<E>> : unknown) &
  (B extends { readonly emits: infer E extends readonly Ev.Event[] } ? Distinct<Names<E>> : unknown)
