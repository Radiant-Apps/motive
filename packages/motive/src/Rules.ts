import type { Exit, Schema } from "effect"
import type * as Guard from "./Guard.js"
import * as Work from "./Work.js"
import type * as Component from "./Component.js"
import * as Ev from "./Event.js"
import type * as Query from "./Query.js"
import * as State from "./State.js"
import type * as Top from "./Topology.js"
import type { Distinct, Exact, IfBad, Invalid, IsUnion, Multiple, NonEmpty, Problem } from "./Types.js"
import { fail } from "./Types.js"

type Table = Top.Table
type Fact = State.Fact
type Ref = State.Ref
export type Target = Ref | Multiple<Ref>
export type Producer<A> = ((args: A) => unknown) | Query.Any
export type Returns<P> = P extends (...args: never[]) => infer V ? V : P
type Unwrap<A> = A extends Query.Any ? Query.ResultOf<A> : A
export type Output<P> = Unwrap<Returns<P>>
type Pair<A> = readonly [state: Ref, produce: Producer<A>]
type Supply<A> = Producer<A> | NonEmpty<Pair<A>>
type Fields<P> = P extends readonly (readonly [infer U, unknown])[] ? Top.Facts<U> : never
type Given<P, G> = P extends undefined ? never : P extends readonly unknown[] ? Fields<P> : Top.Facts<G>
type Payload<E> = E extends Ev.Event
  ? Ev.Of<E>
  : Ev.Of<E> extends { readonly value: infer V }
    ? V
    : Ev.Of<E> extends { readonly error: infer F }
      ? F
      : never
type TagOf<V> = [V] extends [never]
  ? never
  : [V] extends [{ readonly _tag: infer K extends string }]
    ? string extends K
      ? never
      : K
    : never
type Labels<E> = TagOf<Payload<E>>
type Tagged<E, K> = E extends unknown ? ([Extract<Labels<E>, K>] extends [never] ? never : E) : never
/** Distribute over payloads. One struct or class can cover several labels. */
type WithTag<V, K> = V extends { readonly _tag: K }
  ? V
  : K extends TagOf<V>
    ? V & { readonly _tag: K }
    : never
type SelectCase<E, K, V = WithTag<Payload<E>, K>> = E extends Ev.Event
  ? V
  : Ev.Of<E> extends { readonly value: unknown }
    ? { readonly value: V }
    : Ev.Of<E> extends { readonly cause: infer Cause }
      ? { readonly error: V; readonly cause: Cause }
      : never
/** Keep the label, trigger schema and decoded case together when forwarding a choice. */
export type Cases<E> = {
  [K in Labels<E>]: readonly [tag: K, trigger: Tagged<E, K>, event: SelectCase<Tagged<E, K>, K>]
}[Labels<E>]
type EventAt<E, K> = Extract<Cases<E>, readonly [K, unknown, unknown]>[2]
type Narrowed<E, V> = E & { readonly "~motive.branch.event": V }
type Decoded<E> = [E] extends [never]
  ? never
  : [E] extends [{ readonly "~motive.branch.event": infer V }]
    ? V
    : E extends readonly Ev.Event[]
      ? Cases<E[number]>[2]
      : Ev.Of<E>
export interface Args<S extends Fact, E> {
  readonly state: S["data"]
  readonly event: Decoded<E>
  readonly meta: {
    readonly instanceId: string
    readonly messageId: string
    readonly seq: number
    readonly receivedAt: number
  }
}
// During contextual inference P still includes undefined. The required argument (P & {})
// rules out that sentinel. A hoisted producer with an unknown return must still be checked.
export type Check<
  T extends Table,
  S extends Fact,
  E,
  P,
  B,
  Proof = Top.Active<T, S>,
  Phase extends string = "rule",
> = undefined extends P
  ? unknown
  : Top.Reads<T, S, Returns<P>, Ev.Members<E>, Phase, Proof> & Exact<Output<P>, B>
/** An action is checked with what the guards before it have proved. Say so in its error. */
export type Action = "rule, before any later .when"
type PairChecks<
  T extends Table,
  S extends Fact,
  E,
  P extends readonly unknown[],
  Proof = Top.Active<T, S>,
> = {
  [K in keyof P]: P[K] extends readonly [infer U extends Ref, infer V]
    ? readonly [Top.Belongs<T, Top.Facts<U>>, Check<T, S, E, V, State.Input<State.Meta<U>>, Proof>]
    : never
}
type Repeated<P, Seen = never> = P extends readonly [readonly [infer A extends Ref, unknown], ...infer Rest]
  ? State.Meta<A> extends Seen
    ? State.Tag<A>
    : Repeated<Rest, Seen | State.Meta<A>>
  : never
type WrongResult<G, Value> = G extends Ref ? Invalid<Value, State.Input<State.Meta<G>>> : never
type ForAllTargets<T extends Table, S extends Fact, E, G, P, Proof> = [G] extends [Ref]
  ? Top.Reads<T, S, Returns<P>, Ev.Members<E>, "rule", Proof> &
      IfBad<WrongResult<G, Output<P>>, "ExactConstructorInputRequired">
  : Problem<"ParallelTargetsNeedProducerPairs">
type OneList<
  T extends Table,
  S extends Fact,
  E,
  G,
  P extends readonly unknown[],
  Proof = Top.Active<T, S>,
> = Top.Supplied<T, S, Top.Facts<G>, Given<P, G>> &
  PairChecks<T, S, E, P, Proof> &
  IfBad<Repeated<P>, "DuplicateEntryProducer">
type InvalidLists<T extends Table, S extends Fact, E, G, P> = P extends readonly unknown[]
  ? [P] extends [OneList<T, S, E, G, P>]
    ? never
    : OneList<T, S, E, G, P> extends Problem<infer Law, infer Detail>
      ? readonly [Law, Detail]
      : PairChecks<T, S, E, P>
  : never
type SupplyCheck<T extends Table, S extends Fact, E, G, P, Proof = Top.Active<T, S>> = undefined extends P
  ? unknown
  : [P] extends [readonly unknown[]]
    ? true extends IsUnion<P>
      ? IfBad<InvalidLists<T, S, E, G, P>, "InvalidProducerAlternative">
      : OneList<T, S, E, G, P, Proof>
    : Top.Supplied<T, S, Top.Facts<G>, Given<P, G>> & ForAllTargets<T, S, E, G, P, Proof>
type GoalCheck<T extends Table, S extends Fact, G, P> = [G] extends [Target]
  ? Top.Belongs<T, Top.Facts<G>> &
      Top.Targets<T, G> &
      ([P] extends [undefined] ? Top.Supplied<T, S, Top.Facts<G>, never> : unknown)
  : unknown

export interface Use<
  In = never,
  Out = never,
  Work = never,
  Extension = never,
  Total extends boolean = true,
> {
  readonly total: Total
  readonly listens: In
  readonly emits: Out
  readonly work: Work
  readonly extension: Extension
}
type EscapingSchema<E> =
  E extends State.Completion<infer S, "Error">
    ? Extract<State.Meta<State.OfKind<State.ExecutableOf<S>, "Error">>["result"], Schema.Constraint>
    : E extends Ev.WorkOutcome<string, "Error" | "MemberError", unknown, infer C>
      ? C
      : never
export type Escapes<E> = Use<never, never, { readonly escaped: EscapingSchema<Ev.Members<E>> }>
// Family owners are declarations themselves. Resolve their paths after rule inference
// to avoid a cycle when a state both mounts and reads a family.
type Family = import("./Occurrence.js").AnyFamilyFact
type Requirement<F, Proof> = F extends Family ? { readonly read: F; readonly proof: Proof } : never
export type FamilyReads<Q, Proof> =
  | Requirement<Query.StrictReadsOf<Q>, Proof>
  | Requirement<Query.OptionalReadsOf<Q>, string>
type FamilyUse<Q, Proof> = [FamilyReads<Q, Proof>] extends [never]
  ? never
  : Use<never, never, FamilyReads<Q, Proof>>
export type ReadsOf<P, Proof> = FamilyUse<
  P extends readonly (readonly [Ref, infer V])[] ? Returns<V> : Returns<P>,
  Proof
>
type Clauses<T extends Table, L, Proof, Op> = L extends readonly [infer H, ...infer Rest]
  ? GuardReads<T, H, Proof> | Clauses<T, Rest, Op extends "and" ? Proof | Guard.Proof<T, H> : Proof, Op>
  : never
export type GuardReads<T extends Table, G, Proof> =
  G extends Guard.Group<infer Op, infer L>
    ? Clauses<T, L, Proof, Op>
    : G extends Guard.Negated<infer C>
      ? Guard.Clause extends C
        ? never
        : GuardReads<T, C, Proof>
      : ReadsOf<G, Proof>
export type AnyUse = Use<unknown, unknown, unknown, unknown, boolean>
type Guarded<U> = U extends AnyUse ? Use<U["listens"], U["emits"], U["work"], U["extension"], false> : never
export type TriggerUse<E> =
  E extends State.Completion<infer C, infer K> ? State.Completion<State.Ref<State.Meta<C>>, K> : E
export interface Item<U extends AnyUse = AnyUse> {
  readonly use?: U
}
export type Used<A> = A extends Item<infer U> ? U : never
export interface TableDeclaration<U extends AnyUse> {
  readonly source: Ref
  readonly build: () => readonly RecordEdge[]
  readonly usage?: U
}
export type Declared<S> = S extends { rules: TableDeclaration<infer U> }
  ? U
  : S extends State.Ref<State.Fact<"History">> & {
        default: { readonly emits: readonly (infer E extends Ev.Event)[] }
      }
    ? Use<never, E>
    : never
export type TableOf<S> = S extends Ref
  ? Declared<S> | Component.OriginUse<S> | TableOf<State.ExecutableOf<S>>
  : never

type EventCheck<T extends Table, S extends Fact, E, D extends Ev.Event, P, Proof = Top.Active<T, S>> = [
  P,
] extends [undefined]
  ? {} extends Ev.Input<D>
    ? unknown
    : Problem<"EventNeedsProducer", Ev.Name<D>>
  : Check<T, S, E, P, Ev.Input<D>, Proof, Action>
export type Patch<U extends Ref> = Partial<SchemaPatch<State.Meta<U>>>
type SchemaPatch<M extends Fact> = Pick<M["data"], keyof M["data"] & keyof M["fields"]>
export type Mode = "retained" | "seeded" | "patched" | "reentered"
type SourceMode<T extends Table, S extends Fact, G, P> =
  Top.Path<T, S> extends Top.Path<T, Given<P, G>> ? "seeded" : "retained"
type EnterArm<T extends Table, S extends Fact, E, G, P> = Arm<
  T,
  S,
  E,
  Top.Facts<G>,
  Use<TriggerUse<Ev.Members<E>>> | ReadsOf<P, Top.Active<T, S>>,
  Top.Active<T, S>,
  SourceMode<T, S, G, P>
>
type Armed<S extends Fact, U extends AnyUse, M extends Mode> = M extends "seeded"
  ? U | Use<never, never, { readonly freshSource: S["tag"] }>
  : U
type CheckReset<T extends Table, S extends Fact, G, M extends Mode> = M extends "reentered"
  ? Problem<"ReenterOnce">
  : M extends "patched"
    ? Problem<"UpdateTargetMustRemainActive", S["tag"]>
    : [G] extends [never]
      ? Problem<"ReentryNeedsTarget">
      : [Top.Path<T, G>] extends [Top.Path<T, S> | `${Top.Path<T, S>}/${string}`]
        ? State.Needs<S> extends true
          ? M extends "seeded"
            ? unknown
            : Problem<"ReentryNeedsProducer", S["tag"]>
          : unknown
        : Problem<"ReentryMustTargetSourceOrDescendant">
export interface Arm<
  T extends Table,
  S extends Fact,
  E,
  G = never,
  U extends AnyUse = Use<TriggerUse<Ev.Members<E>>>,
  Proof = Top.Active<T, S>,
  M extends Mode = "retained",
  HasAction extends boolean = false,
>
  extends Item<Armed<S, U, M>>, Work.Actions<T, S, E, G, U, Proof, M, HasAction> {
  update<
    const R extends Ref,
    const P extends Producer<Args<S, E> & { readonly target: State.DataOf<R> }> | undefined,
  >(
    target: R &
      Top.Update<T, S, G, Top.Facts<NoInfer<R>>> &
      NoInfer<
        M extends "seeded" | "reentered"
          ? IfBad<Extract<Top.Path<T, Top.Facts<R>>, Top.Path<T, S>>, "UpdateTargetMustRemainActive">
          : unknown
      >,
    producer: P & {} & NoInfer<Check<T, S, E, P, Patch<R>, Proof, Action>>,
  ): Arm<
    T,
    S,
    E,
    G,
    U | ReadsOf<P, Proof>,
    Proof,
    Top.Path<T, Top.Facts<R>> extends Top.Path<T, S> ? "patched" : M,
    true
  >
  /** Put this before the actions that read a state it proves active. */
  when<const P extends Producer<Args<S, E>> | Guard.Structural | undefined>(
    guard: P & {} & NoInfer<
        false extends U["total"]
          ? Problem<"GuardMayAppearOnce">
          : undefined extends P
            ? unknown
            : [P] extends [Guard.Structural]
              ? Guard.Check<T, S, Ev.Members<E>, P, Proof>
              : Check<T, S, E, P, boolean, Proof>
      >,
  ): Omit<
    Arm<T, S, E, G, Guarded<U | GuardReads<T, P, Proof>>, Proof | Guard.Proof<T, P>, M, HasAction>,
    "when"
  >
  raise<const D extends Ev.Event>(
    event: D & NoInfer<EventCheck<T, S, E, D, undefined>>,
  ): Arm<T, S, E, G, U | Use<never, never, { readonly raised: D }>, Proof, M, true>
  raise<const D extends Ev.Event, const P extends Producer<Args<S, E>> | undefined>(
    event: D,
    produce: P & {} & NoInfer<EventCheck<T, S, E, D, P, Proof>>,
  ): Arm<T, S, E, G, U | ReadsOf<P, Proof> | Use<never, never, { readonly raised: D }>, Proof, M, true>
  emit<const D extends Ev.Event>(
    event: D & NoInfer<EventCheck<T, S, E, D, undefined>>,
  ): Arm<T, S, E, G, U | Use<never, D>, Proof, M, true>
  emit<const D extends Ev.Event, const P extends Producer<Args<S, E>> | undefined>(
    event: D,
    produce: P & {} & NoInfer<EventCheck<T, S, E, D, P, Proof>>,
  ): Arm<T, S, E, G, U | ReadsOf<P, Proof> | Use<never, D>, Proof, M, true>
  reenter(this: CheckReset<T, S, G, M>): Arm<T, S, E, G, U, Proof, "reentered", HasAction>
}

type Parallel = State.Ref<State.Fact<"Parallel">>
type Pin = readonly [region: Ref, outcome: Ref]
type RegionMap<C> = {
  [R in State.Immediate<C> as State.Tag<R>]: readonly [
    region: R,
    outcome: State.OfKind<State.ExecutableOf<R>, "Done" | "Error">,
  ]
}
export type RegionalPairs<C> = RegionMap<C>[keyof RegionMap<C>]
type Claimed<C, Choice> = Choice extends readonly [infer R extends Ref, infer End extends Ref]
  ? readonly [R, End] extends RegionalPairs<C>
    ? State.Tag<R>
    : never
  : Choice extends Ref
    ? Candidate<State.Immediate<C>, Choice>
    : never
/** An unpinned result is ambiguous when two regions can produce its shape, even with distinct brands. */
type Candidate<Region, End extends Ref> = Region extends Ref
  ? State.Meta<End>["kind"] extends "Done"
    ? State.ResultOf<End> extends State.Success<Region>
      ? State.Tag<Region>
      : never
    : State.Meta<End>["kind"] extends "Error"
      ? State.ResultOf<End> extends State.Failure<Region>
        ? State.Tag<Region>
        : never
      : never
  : never
type PinCheck<C, Picks, Seen = never> = Picks extends readonly [infer H, ...infer Tail]
  ? [Claimed<C, H>] extends [never]
    ? Problem<"OutcomeMustBelongToRegion", H>
    : true extends IsUnion<Claimed<C, H>>
      ? Problem<"OutcomeNeedsRegionPin", Claimed<C, H>>
      : Claimed<C, H> extends Seen
        ? Problem<"RegionClaimedTwice", Claimed<C, H>>
        : PinCheck<C, Tail, Seen | Claimed<C, H>>
  : unknown
type EndOf<P> = P extends readonly [Ref, infer End extends Ref] ? End : P extends Ref ? P : never
type Narrow<C, P, R extends Ref> = P extends unknown
  ? State.Tag<R> extends Claimed<C, P>
    ? State.Meta<EndOf<P>>["kind"] extends "Done"
      ? Exit.Success<State.ResultOf<EndOf<P>>>
      : Exit.Failure<never, State.ResultOf<EndOf<P>>>
    : never
  : never
type Pinned<C, Picks extends readonly unknown[]> = {
  readonly value: {
    readonly [R in State.Immediate<C> as State.Tag<R>]: [Narrow<C, Picks[number], R>] extends [never]
      ? Exit.Exit<State.Success<R>, State.Failure<R>>
      : Narrow<C, Picks[number], R>
  }
}
type RemainingEvent<E, K> = [Labels<Ev.Members<E>>] extends [never] ? Ev.Of<E> : EventAt<Ev.Members<E>, K>
type ActionArm<
  T extends Table,
  S extends Fact,
  E,
  V,
  Proof,
  G = never,
  M extends Mode = "retained",
  P = never,
> = Omit<
  Arm<T, S, Narrowed<E, V>, G, Guarded<Use<TriggerUse<Ev.Members<E>>> | ReadsOf<P, Proof>>, Proof, M>,
  "when"
>
export interface TargetThen<T extends Table, S extends Fact, E, V = Ev.Of<E>, Proof = Top.Active<T, S>> {
  <const G extends Target>(
    this: void,
    target: G & NoInfer<GoalCheck<T, S, G, undefined>>,
  ): ActionArm<T, S, E, V, Proof, Top.Facts<G>>
  <
    const G extends Target,
    const P extends Supply<Omit<Args<S, E>, "event"> & { readonly event: V }> | undefined,
  >(
    this: void,
    target: G & NoInfer<GoalCheck<T, S, G, P>>,
    producer: P & {} & NoInfer<SupplyCheck<T, S, E, G, P, Proof>>,
  ): ActionArm<T, S, E, V, Proof, Top.Facts<G>, SourceMode<T, S, G, P>, P>
}
export interface Then<T extends Table, S extends Fact, E, V = Ev.Of<E>, Proof = Top.Active<T, S>>
  extends
    TargetThen<T, S, E, V, Proof>,
    Pick<
      ActionArm<T, S, E, V, Proof>,
      "emit" | "raise" | "update" | "send" | "cancel" | "restart" | "acknowledge" | "escalate"
    > {
  (): ActionArm<T, S, E, V, Proof>
}
type AllowedLabels<Remaining extends string> = Remaining | Multiple<Remaining>
type Names<K> = K extends readonly string[] ? K[number] : K
/** The arm can see any possible label, but only guaranteed labels leave the fallback. */
type Covered<K> =
  true extends IsUnion<K>
    ? never
    : K extends readonly string[]
      ? { [I in keyof K]: true extends IsUnion<K[I]> ? never : K[I] }[number]
      : K
type OnePerTag<K> = K extends readonly string[] ? Distinct<K> : unknown
type RemainingArgs<S extends Fact, E, K> = Omit<Args<S, E>, "event"> & {
  readonly event: RemainingEvent<E, K>
}
export interface Match<
  T extends Table,
  S extends Fact,
  E,
  Remaining extends string = Labels<Ev.Members<E>>,
  U extends AnyUse = never,
> {
  tag<const K extends AllowedLabels<Remaining>, const A extends Item = Item<never>>(
    tag: K & NoInfer<OnePerTag<K>>,
    arm?: (then: Then<T, S, Tagged<Ev.Members<E>, Names<K>>, EventAt<Ev.Members<E>, Names<K>>>) => A,
  ): Match<T, S, E, Exclude<Remaining, Covered<K>>, U | Used<A>>
  when<
    const Picks extends
      | NonEmpty<Pin | Ref>
      | Producer<RemainingArgs<S, E, Remaining>>
      | Guard.Structural
      | Ref,
    const A extends Item = Item<never>,
  >(
    outcomes: Picks &
      NoInfer<
        Picks extends NonEmpty<Pin | Ref>
          ? E extends State.Completion<infer C extends Parallel, "Done">
            ? PinCheck<C, Picks>
            : Problem<"StateDonePatternRequired">
          : Picks extends Ref
            ? E extends State.Completion<infer C, "Done">
              ? Picks extends State.OfKind<State.ExecutableOf<C>, "Done">
                ? unknown
                : Problem<"OutcomeMustBelongToRegion">
              : Problem<"StateDonePatternRequired">
            : Picks extends Guard.Structural
              ? Guard.Check<T, S, Ev.Members<E>, Picks>
              : Check<T, S, E, Picks, boolean>
      >,
    arm?: (
      then: NoInfer<
        Then<
          T,
          S,
          E,
          E extends State.Completion<infer C, "Done">
            ? Picks extends readonly unknown[]
              ? Pinned<C, Picks>
              : Picks extends Ref
                ? { readonly value: State.ResultOf<Picks> }
                : RemainingEvent<E, Remaining>
            : RemainingEvent<E, Remaining>,
          Top.Active<T, S> | Guard.Proof<T, Picks>
        >
      >,
    ) => A,
  ): Match<T, S, E, Remaining, U | Used<A> | GuardReads<T, Picks, Top.Active<T, S>>>
  orElse<const A extends Item = Item<never>>(
    arm?: (then: Then<T, S, E, RemainingEvent<E, Remaining>>) => A,
  ): Item<Use<TriggerUse<Ev.Members<E>>> | U | Used<A>>
  readonly exhaustive: [Remaining] extends [never]
    ? () => Item<Use<TriggerUse<Ev.Members<E>>> | U>
    : Problem<"MatchMustBeExhaustive", Remaining>
}
export interface EventlessMatch<T extends Table, S extends Fact, U extends AnyUse = never> {
  when<const P extends Producer<Args<S, never>> | Guard.Structural, const A extends Item>(
    test: P &
      NoInfer<P extends Guard.Structural ? Guard.Check<T, S, never, P> : Check<T, S, never, P, boolean>>,
    build: (then: Then<T, S, never, never, Top.Active<T, S> | Guard.Proof<T, P>>) => A,
  ): EventlessMatch<T, S, U | Used<A> | GuardReads<T, P, Top.Active<T, S>>>
  orElse<const A extends Item>(build: (then: TargetThen<T, S, never>) => A): Item<U | Used<A>>
}
type MatchFn<T extends Table, S extends Fact, E> = (
  args: NoInfer<{ readonly match: Match<T, S, E> }>,
) => Item
type EventlessFn<T extends Table, S extends Fact> = (
  args: NoInfer<{ readonly match: EventlessMatch<T, S> }>,
) => Item
type TriggerId<E> = E extends Ev.Event
  ? Ev.Name<E>
  : E extends Ev.WorkOutcome<infer N, infer K>
    ? `work:${N}.${K}`
    : E extends State.Completion<infer C, infer K>
      ? `state:${State.Meta<C>["scope"]}:${State.Tag<C>}.${K}`
      : never
type TriggerIds<E extends readonly Ev.Trigger[]> = { [K in keyof E]: TriggerId<E[K]> }
export type TriggerCheck<E> = IfBad<Extract<Ev.Members<E>, Ref>, "StateCannotBeEvent"> &
  (E extends readonly Ev.Trigger[] ? Distinct<TriggerIds<E>> : unknown)
type UnionTrigger<E> = E extends { readonly members: readonly Ev.SchemaEvent[] }
  ? E extends { readonly cases: object }
    ? false
    : true
  : false
type Complement<E, X extends readonly Ev.Event[]> = Exclude<Ev.Leaves<E>, X[number]>
type Exclusion<E, X extends readonly Ev.Event[]> = Distinct<{ [I in keyof X]: Ev.Name<X[I]> }> &
  ([Complement<E, X>] extends [never] ? Problem<"UnionNeedsRemainingMember"> : unknown)
export interface Except<T extends Table, S extends Fact, E, G = never> {
  except<const X extends NonEmpty<Ev.Leaves<E>>>(
    excluded: X &
      NoInfer<Exclusion<E, X> & ([G] extends [never] ? unknown : GoalCheck<T, S, G, undefined>)>,
  ): Arm<T, S, Complement<E, X>, Top.Facts<G>>
  except<
    const X extends NonEmpty<Ev.Leaves<E>>,
    const P extends Supply<Args<S, Complement<E, X>>> | undefined,
  >(
    excluded: X & NoInfer<Exclusion<E, X>>,
    producer: P & {} & NoInfer<
        [G] extends [never] ? Problem<"TargetRequired"> : SupplyCheck<T, S, Complement<E, X>, G, P>
      >,
  ): EnterArm<T, S, Complement<E, X>, G, P>
}
export interface Export<N extends string = string, X = unknown> {
  readonly name: N
  readonly exports: X
}
export interface Extension<T extends Table, S extends Fact, U extends AnyUse> extends Item<U> {
  readonly build: (
    ctx: NoInfer<Context<T, S>>,
  ) => readonly Item[] | { readonly edges: readonly Item[]; readonly exports: unknown }
  readonly name?: string
}
export function extension<T extends Table, S extends Fact, const L extends NonEmpty<Item>>(
  build: (ctx: NoInfer<Context<T, S>>) => L,
): Extension<T, S, Used<L[number]>>
export function extension<
  T extends Table,
  S extends Fact,
  const N extends string,
  const L extends NonEmpty<Item>,
  const X extends object,
>(
  name: N & (N extends "" ? Problem<"NamedExtensionNeedsName"> : unknown),
  build: (ctx: NoInfer<Context<T, S>>) => { readonly edges: L; readonly exports: X },
): Extension<T, S, Used<L[number]> | Use<never, never, never, Export<N, X>>>
export function extension(first: unknown, build?: unknown): unknown {
  if (typeof first === "function") return { build: first }
  if (!first || typeof build !== "function") return fail("NamedExtensionNeedsBuilder")
  return { name: first, build }
}
type ExportOf<U> = U extends AnyUse ? Extract<U["extension"], Export> : never
type OwnExports<S> = ExportOf<Declared<S> | Component.OriginUse<S>>
export type Exports<S> = { readonly [E in OwnExports<S> as E["name"]]: E["exports"] } & {
  readonly [
    C in State.Immediate<S> as [ExportOf<TableOf<C>>] extends [never] ? never : State.Tag<C>
  ]: Exports<C>
}

type StateActions<T extends Table, S extends Fact> = Omit<
  Arm<T, S, never, never, Guarded<Use<never>>>,
  "when" | "reenter" | "escalate"
>
export interface Context<T extends Table, S extends Fact> extends Work.Context<T, S> {
  extend<U extends AnyUse>(this: void, value: Extension<T, S, U>): Item<U>
  entry(this: void): StateActions<T, S>
  exit(this: void): StateActions<T, S>
  always<const B extends EventlessFn<T, S>>(this: void, build: B): Item<Used<Returns<B>>>
  always<const G extends Target>(
    this: void,
    target: G & NoInfer<GoalCheck<T, S, G, undefined>>,
  ): Arm<T, S, never, Top.Facts<G>>
  always<const G extends Target, const P extends Supply<Args<S, never>> | undefined>(
    this: void,
    target: G & NoInfer<GoalCheck<T, S, G, P>>,
    producer: P & {} & NoInfer<SupplyCheck<T, S, never, G, P>>,
  ): EnterArm<T, S, never, G, P>
  on<const E extends Ev.Triggers>(
    this: void,
    event: E & NoInfer<TriggerCheck<E>>,
  ): UnionTrigger<E> extends true ? Except<T, S, E> : Arm<T, S, E>
  on<const E extends Ev.Triggers, const G extends Target | MatchFn<T, S, E>>(
    this: void,
    event: E & NoInfer<TriggerCheck<E>>,
    target: G & NoInfer<GoalCheck<T, S, G, UnionTrigger<E> extends true ? unknown : undefined>>,
  ): UnionTrigger<E> extends true
    ? Except<T, S, E, G>
    : G extends MatchFn<T, S, E>
      ? Item<Used<Returns<G>>>
      : Arm<T, S, E, Top.Facts<G>>
  on<const E extends Ev.Triggers, const G extends Target, const P extends Supply<Args<S, E>> | undefined>(
    this: void,
    event: E & NoInfer<TriggerCheck<E>>,
    target: G & NoInfer<GoalCheck<T, S, G, P>>,
    producer: P & {} & NoInfer<
        UnionTrigger<E> extends true
          ? Problem<"UnionEdgeProducerBelongsToExcept">
          : SupplyCheck<T, S, E, G, P>
      >,
  ): EnterArm<T, S, E, G, P>
}
export interface For<T extends Table> {
  <const S extends Fact, const L extends NonEmpty<Item>>(
    self: State.Ref<S> &
      NoInfer<
        Top.Belongs<T, S, "SourceMustBelongToChart"> &
          (S["kind"] extends "History" | "Done" | "Error"
            ? Problem<"InertStateCannotDeclareRules", S["tag"]>
            : unknown)
      >,
    build: (context: NoInfer<Context<T, S>>) => L & NoInfer<Work.CheckList<L>>,
  ): TableDeclaration<Used<L[number]>>
}

/** The runtime here collects declarations only. It cannot execute a statechart. */
export interface RecordEdge {
  /** Number of placements enclosing the declaration, excluding a placement the host adds it to. */
  readonly depth?: number
  readonly phase?: "entry" | "exit" | "extension"
  readonly labels?: readonly string[]
  readonly complement?: { readonly all: readonly Ev.Event[]; readonly excluded: readonly Ev.Event[] }
  readonly condition?: unknown
  readonly extension?: Export
  readonly mounted?: Work.RuntimeMount
  readonly trigger?: Ev.Triggers | undefined
  readonly target?: Target | undefined
  readonly producer?: unknown
  readonly actions: { kind: string; ref: unknown; input: unknown }[]
  readonly branches: RecordEdge[]
  readonly patterns: (readonly (Pin | Ref)[])[]
  guarded: boolean
  reentry: boolean
}
function edge(trigger?: Ev.Triggers, target?: Target, producer?: unknown) {
  const record: RecordEdge = {
    trigger,
    target,
    producer,
    actions: [],
    branches: [],
    patterns: [],
    guarded: false,
    reentry: false,
  }
  return Object.assign(record, {
    send(ref: unknown, input: unknown) {
      record.actions.push({ kind: "send", ref, input })
      return this
    },
    restart(ref: unknown, input: unknown) {
      record.actions.push({ kind: "restart", ref, input })
      return this
    },
    cancel(ref: unknown, input: unknown) {
      record.actions.push({ kind: "cancel", ref, input })
      return this
    },
    escalate() {
      record.actions.push({ kind: "escalate", ref: undefined, input: undefined })
      return this
    },
    acknowledge(ref: unknown, input: unknown) {
      record.actions.push({ kind: "acknowledge", ref, input })
      return this
    },
    update(ref: Ref, input: unknown) {
      record.actions.push({ kind: "update", ref, input })
      return this
    },
    raise(ref: Ev.Event, input: unknown) {
      record.actions.push({ kind: "raise", ref, input })
      return this
    },
    emit(ref: Ev.Event, input: unknown) {
      record.actions.push({ kind: "emit", ref, input })
      return this
    },
    when(input: unknown) {
      if (record.guarded) fail("GuardMayAppearOnce")
      record.guarded = true
      record.actions.push({ kind: "when", ref: undefined, input })
      return this
    },
    reenter() {
      record.reentry = true
      return this
    },
  })
}
function on(trigger: Ev.Triggers, target?: Target | ((context: unknown) => unknown), producer?: unknown) {
  if ("members" in trigger && !("cases" in trigger) && Array.isArray(trigger.members)) {
    const all = Ev.vocabulary(trigger)
    if (all.length < 2 || producer !== undefined) fail("UnionEdgeProducerBelongsToExcept")
    return {
      except(excluded: readonly Ev.Event[], supply?: unknown) {
        const keys = new Set(excluded.map(Ev.name))
        if (
          keys.size !== excluded.length ||
          !keys.size ||
          keys.size >= all.length ||
          excluded.some((e) => !all.includes(e))
        )
          fail("InvalidUnionExclusions")
        const remaining = Ev.triggers(all.filter((e) => !keys.has(Ev.name(e))))
        return Object.assign(
          edge(
            remaining,
            typeof target !== "function" || State.isClass(target) ? target : undefined,
            supply,
          ),
          { complement: { all, excluded } },
        )
      },
    }
  }
  trigger = Ev.triggers(trigger)
  if (typeof target !== "function" || State.isClass(target)) return edge(trigger, target, producer)
  return decision(trigger, target)
}
function decision(trigger: Ev.Triggers | undefined, target: (context: unknown) => unknown) {
  const root = edge(trigger)
  let closed = false
  const used = new Set<string>()
  const arm = (make?: (then: typeof branch) => RecordEdge, info: Partial<RecordEdge> = {}) => {
    if (closed) fail("BranchesMustBeTotal")
    const built = make?.(branch) ?? branch()
    if (!built || !Array.isArray(built.actions)) return fail("ExpectedTransitionBranch")
    root.branches.push(Object.assign(built, info))
    return match
  }
  const branch = Object.assign((to?: Target, p?: unknown) => edge(trigger, to, p), {
    update: (ref: Ref, p: unknown) => edge(trigger).update(ref, p),
    emit: (ref: Ev.Event, p?: unknown) => edge(trigger).emit(ref, p),
    raise: (ref: Ev.Event, p?: unknown) => edge(trigger).raise(ref, p),
    send: (ref: unknown, p?: unknown) => edge(trigger).send(ref, p),
    acknowledge: (ref: unknown, p: unknown) => edge(trigger).acknowledge(ref, p),
    restart: (ref: unknown, p?: unknown) => edge(trigger).restart(ref, p),
    cancel: (ref: unknown, p?: unknown) => edge(trigger).cancel(ref, p),
    escalate: () => edge(trigger).escalate(),
  })
  const match = {
    tag: (tag: string | readonly string[], make?: (then: typeof branch) => RecordEdge) => {
      if (!trigger || (typeof tag !== "string" && tag.length < 2)) fail("InvalidMatchTag")
      const labels = typeof tag === "string" ? [tag] : tag
      for (const name of labels) {
        if (used.has(name)) fail("DuplicateMatchTag", name)
        used.add(name)
      }
      return arm(make, { labels })
    },
    when: (test: unknown, make: (then: typeof branch) => RecordEdge) => {
      if (Array.isArray(test)) {
        root.patterns.push(test)
        return arm(make, { patterns: [test] })
      }
      return arm(make, { condition: test })
    },
    orElse(make?: (then: typeof branch) => RecordEdge) {
      if (!root.branches.length) fail("BranchesNeedWhen")
      arm(make)
      if (!trigger && !root.branches.at(-1)?.target) fail("AlwaysNeedsTargetOrGuard")
      closed = true
      return root
    },
    exhaustive() {
      if (closed || !used.size) fail("BranchesMustBeTotal")
      closed = true
      return root
    },
  }
  target({ match })
  if (!closed) fail("BranchesMustBeTotal")
  return root
}
/** Bind the chart root once with `const rules = Rules.of<typeof Ticket>()`.
 * On each state, use `static rules = rules(this, ({ on }) => [on(Pause, Paused)])`
 * so the checker can verify reads and targets against that tree. */
export function of<R extends Ref>(): For<NoInfer<Top.Layout<R>>>
export function of(): unknown {
  return (source: Ref, build: (ctx: unknown) => readonly RecordEdge[]) => ({
    source,
    build() {
      const makers = {
        on,
        entry: () => Object.assign(edge(), { phase: "entry" }),
        exit: () => Object.assign(edge(), { phase: "exit" }),
        always: (target: Target | ((context: unknown) => unknown), producer?: unknown) =>
          typeof target === "function" && !State.isClass(target)
            ? decision(undefined, target)
            : edge(undefined, target, producer),
        invoke: Work.mount,
        spawn: Work.mount,
        arm: Work.mount,
        provide: Work.mount,
        extend: (extension: {
          name?: string
          build: (ctx: unknown) => { edges: RecordEdge[]; exports: unknown } | RecordEdge[]
        }) => {
          const compiled = extension.build(makers)
          const result = Object.assign(edge(), { phase: "extension" })
          result.branches.push(...(Array.isArray(compiled) ? compiled : compiled.edges))
          if (!result.branches.length) fail("NonEmptyTransitionTable")
          if (extension.name && !Array.isArray(compiled))
            Object.assign(result, { extension: { name: extension.name, exports: compiled.exports } })
          return result
        },
      }
      const edges = build(makers)
      if (!edges.length) fail("NonEmptyTransitionTable")
      return edges
    },
  })
}
