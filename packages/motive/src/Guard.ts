import { Option } from "effect"
import type * as State from "./State.js"
import type * as Query from "./Query.js"
import type * as Top from "./Topology.js"
import { fail } from "./Types.js"
import type { IsUnion, Multiple, Problem } from "./Types.js"

const guards = new WeakSet<object>()
function declare<const G extends object>(g: G): G {
  guards.add(g)
  return Object.freeze(g)
}
export function isGuard(value: unknown): value is Structural {
  return typeof value === "object" && value !== null && guards.has(value)
}
type Fact = State.Fact
type Predicate = Query.Of<boolean, unknown, unknown, unknown, unknown>
export interface Presence<M extends Fact, Expected extends boolean> {
  readonly operator: "present"
  readonly state: State.Ref<M>
  readonly expected: Expected
}
export interface Group<Op extends "and" | "or", Items extends readonly Clause[]> {
  readonly operator: Op
  readonly items: Items
}
export interface Complete<M extends Fact> {
  readonly operator: "done"
  readonly state: State.Ref<M>
}
export interface Negated<C extends Clause> {
  readonly operator: "not"
  readonly clause: C
}
export type Structural =
  | Presence<Fact, boolean>
  | Group<"and" | "or", readonly Clause[]>
  | Complete<Fact>
  | Negated<Clause>
export type Clause = Structural | Predicate
export function active<M extends Fact>(state: State.Ref<M>): Presence<M, true> {
  return declare({ operator: "present", state, expected: true })
}
export function inactive<M extends Fact>(state: State.Ref<M>): Presence<M, false> {
  return declare({ operator: "present", state, expected: false })
}
export function done<S extends State.Ref<State.Fact<"Compound" | "Parallel">>>(
  state: S & NoInfer<[State.Success<S>] extends [never] ? Problem<"StateCannotComplete"> : unknown>,
): Complete<State.Meta<S>> {
  return declare({ operator: "done", state })
}
export function not<C extends Clause>(
  clause: C & NoInfer<C extends Presence<Fact, boolean> ? Problem<"UseActiveOrInactive"> : unknown>,
): Negated<C> {
  if (isGuard(clause) && clause.operator === "present") return fail("UseActiveOrInactive")
  return declare({ operator: "not", clause })
}
export function and<const Items extends Multiple<Clause>>(...items: Items): Group<"and", Items> {
  if (items.length < 2) return fail("GuardNeedsTwoClauses")
  return declare({ operator: "and", items: Object.freeze(items) })
}
export function or<const Items extends Multiple<Clause>>(...items: Items): Group<"or", Items> {
  if (items.length < 2) return fail("GuardNeedsTwoClauses")
  return declare({ operator: "or", items: Object.freeze(items) })
}
type Table = Top.Table
type Shared<T extends Table, List, Common = unknown> = List extends readonly [infer Head, ...infer Rest]
  ? Shared<T, Rest, Common & Proof<T, Head>>
  : Common
/** An alternative may decline, so only paths shared by every successful alternative escape an OR. */
type ProofOf<T extends Table, G> = G extends Presence<infer M, true> | Complete<infer M>
  ? Top.Active<T, M>
  : G extends Group<infer Op, infer Items>
    ? number extends Items["length"]
      ? never
      : Op extends "and"
        ? { [K in keyof Items]: Proof<T, Items[K]> }[number]
        : Shared<T, Items>
    : never
type ForEachGuard<T extends Table, G> = G extends unknown ? (paths: ProofOf<T, G>) => void : never
export type Proof<T extends Table, G> =
  true extends IsUnion<G>
    ? ForEachGuard<T, G> extends (paths: infer Common) => void
      ? Common
      : never
    : ProofOf<T, G>
type Ordered<T extends Table, S extends Fact, E, Items, P, Op> = Items extends readonly [
  infer H,
  ...infer Rest,
]
  ? Check<T, S, E, H, P> & Ordered<T, S, E, Rest, Op extends "and" ? P | Proof<T, H> : P, Op>
  : unknown
export type Check<T extends Table, S extends Fact, E, G, P = Top.Active<T, S>> = G extends Predicate
  ? Top.Reads<T, S, G, E, "guard", P>
  : G extends Complete<infer M>
    ? Top.Belongs<T, M, "GuardMustBelongToChart">
    : G extends Negated<infer C>
      ? Clause extends C
        ? unknown
        : Check<T, S, E, C, P>
      : G extends Presence<infer M, infer Positive>
        ? Top.Belongs<T, M, "GuardMustBelongToChart"> &
            ([Top.Path<T, M>] extends [P]
              ? Problem<
                  Positive extends true ? "ActiveGuardIsVacuous" : "InactiveGuardIsImpossible",
                  M["tag"]
                >
              : unknown)
        : G extends Group<infer Op, infer Items>
          ? Ordered<T, S, E, Items, P, Op>
          : never
export function test(condition: Clause, read: (step: Query.Step) => unknown): boolean {
  if ("run" in condition) return condition.run(read)
  if (condition.operator === "not") return !test(condition.clause, read)
  if (condition.operator === "done") return read({ kind: "done", subject: condition.state }) === true
  if (condition.operator === "present") {
    const value = read({ kind: "optional", subject: condition.state })
    return Option.isOption(value) && Option.isSome(value) === condition.expected
  }
  return condition.operator === "and"
    ? condition.items.every((c) => test(c, read))
    : condition.items.some((c) => test(c, read))
}
