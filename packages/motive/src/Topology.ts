import type * as State from "./State.js"
import type * as Query from "./Query.js"
import type { IfBad, IsAny, IsUnion, Problem, Same } from "./Types.js"

type Ref = State.Ref
type Fact = State.Fact
type Join<A extends string, B extends string> = A extends "" ? B : `${A}/${B}`
type Pretty<Path extends string> = Path extends `${infer A}/${infer B}` ? `${A}.${Pretty<B>}` : Path
type Tags<S> = S extends Ref ? State.Tag<S> : never
type Hints<S> = S extends { states: { initial?: () => infer T } } ? Facts<T> : never
type Next<S> =
  State.ChildTupleOf<S> extends readonly [infer H extends Ref, ...unknown[]] ? State.Tag<H> : never
export type Facts<T> = T extends readonly (infer S)[] ? Facts<S> : T extends Ref ? State.Meta<T> : never

/** The entire recursive projection. Never carry a constructor, builder, or edge through a row. */
export interface Row {
  readonly path: string
  readonly parent: string
  readonly fact: Fact
  readonly first: string
  readonly children: string
  readonly initial: Fact
}
interface Projected<M extends Fact, P extends string, C extends string, F extends string, I extends Fact> {
  readonly path: Join<P, M["tag"]>
  readonly parent: P
  readonly fact: M
  readonly children: C
  readonly first: F
  readonly initial: I
}
export type Walk<S, Parent extends string = ""> = S extends Ref
  ? | Projected<State.Meta<S>, Parent, Tags<State.Immediate<S>>, Next<S>, Hints<S>>
    | Walk<State.ExecutableOf<S>, Join<Parent, State.Tag<S>>>
  : never
export interface Table {
  readonly root: string
  readonly path: Readonly<Record<string, Row>>
  readonly tag: Readonly<Record<string, Row>>
}
export interface Index<Root extends string, U extends Row> {
  readonly root: Root
  readonly path: { readonly [N in U as N["path"]]: N }
  readonly tag: { readonly [N in U as N["fact"]["tag"]]: N }
}
export type Layout<S extends Ref> = Index<State.Tag<S>, Walk<S>>
type ByTag<T extends Table, F extends Fact> = T["tag"][F["tag"]]
export type At<T extends Table, P extends string> = T["path"][P]
type SameIdentity<A extends Fact, B extends Fact> = Same<
  State.IdentityOf<State.Ref<A>>,
  State.IdentityOf<State.Ref<B>>
>
type Matching<R, F extends Fact, Scope extends string> = R extends Row
  ? Same<Scope, R["fact"]["scope"]> extends true
    ? SameIdentity<F, R["fact"]> extends true
      ? R
      : never
    : never
  : never
type Match<T extends Table, F extends Fact, Scope extends string> = Matching<ByTag<T, F>, F, Scope>
export type Path<T extends Table, F, Scope extends string = ""> = F extends Fact
  ? Match<T, F, F["scope"] extends "" ? Scope : F["scope"]>["path"]
  : never

/** Like a rule read, a completion first names the copy inside the declaring component. */
export type CompletionPath<
  T extends Table,
  F extends Fact,
  L,
  Local extends string = L extends { readonly placedAt: infer P extends string }
    ? Match<T, F, F["scope"] extends "" ? P : Join<P, F["scope"]>>["path"]
    : never,
> = [Local] extends [never] ? Path<T, F> : Local

/** Compare only inside a tag bucket. Preserve both paths even when both references have identical facts. */
export interface StateMountsAtMostOnce<Tag, First, Second> extends Problem<
  "StateMountsAtMostOnce",
  readonly [Tag, First, Second]
> {}
type Collision<R, All = R> = R extends Row
  ? Matching<Exclude<All, R>, R["fact"], R["fact"]["scope"]> extends infer Other
    ? Other extends Row
      ? readonly [R["fact"]["tag"], Pretty<R["path"]>, Pretty<Other["path"]>]
      : never
    : never
  : never
type Collisions<T extends Table> = { [K in keyof T["tag"]]: Collision<T["tag"][K]> }[keyof T["tag"]]
export type Mounts<T extends Table, Bad = Collisions<T>> = [Bad] extends [never]
  ? unknown
  : [Bad] extends [readonly [infer Tag, infer A, infer B]]
    ? StateMountsAtMostOnce<Tag, A, B>
    : never

type Ancestors<P extends string, Prefix extends string = ""> = P extends `${infer H}/${infer Rest}`
  ? Join<Prefix, H> | Ancestors<Rest, Join<Prefix, H>>
  : Join<Prefix, P>
type Mandatory<N extends Row> = N["fact"]["kind"] extends "Parallel"
  ? N["children"]
  : true extends IsUnion<N["children"]>
    ? never
    : N["children"]
type Forced<T extends Table, P extends string> = P extends unknown
  ? P | Forced<T, Join<P, Mandatory<At<T, P>>>>
  : never
// A union perspective may select either source. Intersect whole sets of paths, not individual paths.
type ForEachSource<T extends Table, S> = S extends Fact
  ? (paths: Forced<T, Ancestors<Path<T, S>>>) => void
  : never
export type Active<T extends Table, S extends Fact> =
  true extends IsUnion<S>
    ? ForEachSource<T, S> extends (paths: infer Shared) => void
      ? Shared
      : never
    : Forced<T, Ancestors<Path<T, S>>>
type Located<T extends Table, F extends Fact, S extends Fact> = [Path<T, F, S["scope"]>] extends [never]
  ? Path<T, F>
  : Path<T, F, S["scope"]>
type Missing<T extends Table, F, S extends Fact> = F extends Fact
  ? [Located<T, F, S>] extends [never]
    ? F["tag"]
    : never
  : never
type Unsafe<T extends Table, F, S extends Fact, Proof> = F extends Fact
  ? [Located<T, F, S>] extends [Proof]
    ? never
    : F["tag"]
  : never
type WrongEvent<E, Trigger> = E extends { readonly accepts: infer A }
  ? [Trigger] extends [never]
    ? A
    : Exclude<Trigger, A>
  : never
export interface StrictReadMustBeProvablyActive<Tag, Phase> extends Problem<
  "StrictReadMustBeProvablyActive",
  readonly [Tag, Phase]
> {}
type Strict<Bad, Phase> = [Bad] extends [never] ? unknown : StrictReadMustBeProvablyActive<Bad, Phase>
export type Reads<
  T extends Table,
  S extends Fact,
  Q,
  E = never,
  Phase extends string = "perspective",
  Proof = Active<T, S>,
> =
  IsAny<Q> extends true
    ? Problem<"QueryCannotBeAny">
    : [Q] extends [never]
      ? Problem<"QueryCannotBeNever">
      : [Query.StrictReadsOf<Q> | Query.OptionalReadsOf<Q>, Query.EventReadsOf<Q>] extends [
            Fact | import("./Occurrence.js").AnyFamilyFact,
            { readonly accepts: import("./Event.js").Trigger },
          ]
        ? unknown extends Query.StrictReadsOf<Q> | Query.OptionalReadsOf<Q> | Query.EventReadsOf<Q>
          ? Problem<"QueryReadsMustBeKnown">
          : IfBad<
              Missing<T, Query.StrictReadsOf<Q> | Query.OptionalReadsOf<Q>, S>,
              "ReadMustBelongToChart"
            > &
              Strict<Unsafe<T, Query.StrictReadsOf<Q>, S, Proof>, Phase> &
              IfBad<WrongEvent<Query.EventReadsOf<Q>, E>, "QueryEventMustMatchTrigger">
        : Problem<"QueryReadsMustBeKnown">

type Absent<T extends Table, M> = M extends Fact ? ([Path<T, M>] extends [never] ? M["tag"] : never) : never
export type Belongs<T extends Table, M, Law extends string = "TargetMustBelongToChart"> = IfBad<
  Absent<T, M>,
  Law
>
type Inside<P extends string> = `${P}/${string}`
type Below<P extends string> = P extends "" ? string : Inside<P>
type Outer<T extends Table, P extends string, Goals extends string> = P extends ""
  ? ""
  : At<T, P>["fact"]["kind"] extends "Compound"
    ? [Goals] extends [Inside<P>]
      ? P
      : Outer<T, At<T, P>["parent"], Goals>
    : Outer<T, At<T, P>["parent"], Goals>
/** SCXML internal self / Compound-to-descendant, otherwise nearest strict Compound. */
export type Domain<T extends Table, S extends Fact, Goals extends string, P extends string = Path<T, S>> = [
  Goals,
] extends [P]
  ? P
  : S["kind"] extends "Compound"
    ? [Goals] extends [Inside<P>]
      ? P
      : Outer<T, At<T, P>["parent"], Goals>
    : Outer<T, At<T, P>["parent"], Goals>
type Direct<P extends string, G> = G extends `${P}/${infer Tail}`
  ? Tail extends `${infer Head}/${string}`
    ? Head
    : Tail
  : never
type Chosen<N extends Row, G extends string> = N["fact"]["kind"] extends "Parallel"
  ? N["children"]
  : [Direct<N["path"], G>] extends [never]
    ? N["first"]
    : Direct<N["path"], G>
type NextGoals<T extends Table, N extends Row, G extends string> = [Direct<N["path"], G>] extends [never]
  ? Path<T, N["initial"]>
  : G
type Down<T extends Table, P extends string, G extends string> = P extends unknown
  ? P | Children<T, At<T, P>, G>
  : never
type Children<
  T extends Table,
  N extends Row,
  G extends string,
  H extends string = NextGoals<T, N, G>,
> = Down<T, Join<N["path"], Chosen<N, H>>, H>
export type Birth<T extends Table> = string extends T["root"] ? string : Down<T, T["root"], never>
type Enter<T extends Table, D extends string, G extends string> = D extends ""
  ? Down<T, T["root"], G>
  : Children<T, At<T, D>, G>
export type Entered<T extends Table, S extends Fact, G extends string> = [G] extends [never]
  ? never
  : Enter<T, Domain<T, S, G>, G>
type Need<R> = R extends Row ? (State.Needs<R["fact"]> extends true ? R["path"] : never) : never
export type RequiredPaths<T extends Table, P> = Need<At<T, P & string>>
export type Supplied<
  T extends Table,
  S extends Fact,
  Targets,
  SuppliedFacts,
  G extends string = Path<T, Targets>,
  Given extends string = Path<T, SuppliedFacts>,
  Entry = Entered<T, S, G>,
> = [G] extends [never]
  ? unknown
  : IfBad<Pretty<Exclude<RequiredPaths<T, Entry>, Given>>, "EnteredStatesNeedProducers"> &
      IfBad<
        Pretty<Exclude<Given, Entry | (G extends Path<T, S> | Inside<Path<T, S>> ? Path<T, S> : never)>>,
        "TransitionPropsTargetMustBeEntered"
      >
export type Update<
  T extends Table,
  S extends Fact,
  Targets,
  U,
  G extends string = Path<T, Targets>,
> = Belongs<T, U, "UpdateTargetMustBelongToChart"> &
  IfBad<Pretty<Exclude<Path<T, U>, Active<T, S>>>, "UpdateTargetMustBeActive"> &
  IfBad<
    [G] extends [never] ? never : Pretty<Extract<Path<T, U>, Below<Domain<T, S, G>>>>,
    "UpdateTargetMustRemainActive"
  >

type PairValid<T extends Table, A extends string, B extends string, P extends string = A> = P extends ""
  ? false
  : B extends Inside<P>
    ? P extends A
      ? false
      : At<T, P>["fact"]["kind"] extends "Parallel"
        ? true
        : false
    : P extends B
      ? false
      : PairValid<T, A, B, At<T, P>["parent"]>
type BadPeer<T extends Table, A extends string, B> = B extends string
  ? PairValid<T, A, B> extends true
    ? never
    : Pretty<B>
  : never
export type Targets<T extends Table, L> = L extends readonly [infer H extends Ref, ...infer Rest]
  ? IfBad<BadPeer<T, Path<T, State.Meta<H>>, Path<T, Facts<Rest>>>, "TargetsMustBeOrthogonal"> &
      Targets<T, Rest>
  : unknown

type InvalidInitial<T extends Table, N extends Row, M = N["initial"]> = M extends Fact
  ? M["kind"] extends "History"
    ? M["tag"]
    : [Path<T, M>] extends [never]
      ? M["tag"]
      : Path<T, M> extends `${N["path"]}/${string}/${string}`
        ? never
        : M["tag"]
  : never
type InvalidRegion<
  T extends Table,
  N extends Row,
  C = At<T, Join<N["path"], N["children"]>>,
> = C extends Row ? (C["fact"]["kind"] extends "Done" | "Error" ? C["path"] : never) : never
type InvalidNode<T extends Table, N> = N extends Row
  ? N["fact"]["kind"] extends "Compound"
    ? [N["children"]] extends [never]
      ? N["path"]
      : N["first"] extends N["children"]
        ? InvalidInitial<T, N>
        : N["path"]
    : [N["initial"]] extends [never]
      ? N["fact"]["kind"] extends "Parallel"
        ? true extends IsUnion<N["children"]>
          ? InvalidRegion<T, N>
          : N["path"]
        : [N["children"]] extends [never]
          ? never
          : N["path"]
      : N["path"]
  : never
export type Geometry<T extends Table> = IfBad<
  InvalidNode<T, T["path"][keyof T["path"]]>,
  "InvalidStateTopology"
>
