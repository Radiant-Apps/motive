import type { Effect, Schema } from "effect"
import type * as Activity from "./Activity.js"
import type * as Component from "./Component.js"
import type * as Child from "./Child.js"
import type * as Ev from "./Event.js"
import type * as Resource from "./Resource.js"
import type * as Rules from "./Rules.js"
import type * as State from "./State.js"
import type * as Timer from "./Timer.js"
import type * as Retry from "./Retry.js"
import type * as Top from "./Topology.js"
import type { IfBad, IsUnion, Problem, Same } from "./Types.js"

type Table = Top.Table
type Fact = State.Fact
type Slot = Resource.Slot
type Source = Slot | Resource.Site
type Bound = readonly [slot: Slot, source: Source]
type Unit = Activity.Any | Timer.Timer | Child.Any
export interface Mount<
  A extends Unit = Unit,
  Slots = never,
  Bindings = never,
  Narrowed = never,
  RetryPolicy = never,
  Prefix extends string = "",
> {
  readonly unit: A
  readonly slots: Slots
  readonly bindings: Bindings
  readonly narrowed: Narrowed
  readonly prefix: Prefix
  readonly retry: RetryPolicy
}
export type AnyMount = Mount<Unit, unknown, unknown, unknown, unknown, string>
export interface Provider<S extends Resource.Site = Resource.Site> {
  readonly provider: S
}
type Use<M> = Rules.Use<never, never, M>
type FailureOf<A> = A extends Activity.Any
  ? Activity.Failure<A["spec"]>
  : A extends Child.Any
    ? A["spec"]["error"]["Type"]
    : never
type Input<D> = D extends { readonly input: infer I extends Schema.Constraint }
  ? Resource.ProducerSchemaOf<I>["~type.make.in"]
  : never
type Args<S extends Fact> = Omit<Rules.Args<S, never>, "event">
type MemberArgs<S extends Fact, A extends Unit> = Args<S> &
  (A extends { readonly mode: "batch" | "each" }
    ? {
        readonly member: {
          readonly key: string
          readonly input: A extends Activity.Any
            ? Activity.ActivityProducerInputOf<A>
            : A["spec"] extends { readonly input: infer I extends Schema.Constraint }
              ? I["Type"]
              : undefined
        }
      }
    : {})
type InputCheck<D, P> = D extends { readonly input: Schema.Constraint }
  ? [P] extends [undefined]
    ? {} extends Input<D>
      ? unknown
      : Problem<"MountNeedsInput">
    : unknown
  : [P] extends [undefined]
    ? unknown
    : Problem<"InputlessMountCannotTakeProducer">
type Producer<T extends Table, S extends Fact, P, D> = [P] extends [undefined]
  ? unknown
  : Rules.Check<T, S, never, P, Input<D>>
type Retryable<
  T extends Table,
  S extends Fact,
  A extends Unit,
  Slots,
  B,
  N,
  Y,
  Reads extends Rules.AnyUse,
> = [FailureOf<A>] extends [never]
  ? {}
  : [Y] extends [never]
    ? {
        retry<const R extends Retry.Retry>(
          retry: R & NoInfer<InputCheck<R["spec"], undefined>>,
        ): Pending<T, S, A, Slots, B, N, R, Reads>
        retry<const R extends Retry.Retry, const P extends Rules.Producer<MemberArgs<S, A>> | undefined>(
          retry: R & NoInfer<InputCheck<R["spec"], P>>,
          producer: P & {} & NoInfer<Producer<T, S, P, R["spec"]>>,
        ): Pending<T, S, A, Slots, B, N, R, Reads | Rules.ReadsOf<P, Top.Active<T, S>>>
      }
    : {}
type Uses<A> = A extends Activity.Any ? Activity.Markers<A["spec"]> : never
type UsedSources<Slots> = Slots extends Slot ? Slots["source"] : never
type CanUse<A, Chosen, K extends Slot> =
  K["source"] extends Resource.ResourceOf<Uses<A>>
    ? K["source"] extends UsedSources<Chosen>
      ? Problem<"ActivitySlotAlreadySelected", K["source"]["tag"]>
      : unknown
    : Problem<"ActivityMustUseSlotResource", K["name"]>
type SlotOf<A> = A extends Child.Any ? Child.Slots<A["spec"]>["slot"] : never
type BoundSlots<B> = B extends Bound ? B[0] : never
type Origin<B> = B extends Bound ? B[1] : never
type CanBind<A, B, K extends Slot> =
  K extends SlotOf<A>
    ? K extends BoundSlots<B>
      ? Problem<"ChildSlotAlreadyBound", K["name"]>
      : unknown
    : Problem<"ChildSlotUnknown", K["name"]>
type Matches<K extends Slot, R extends Source> =
  Same<R["source"], K["source"]> extends true
    ? unknown
    : Problem<"BindingNeedsMatchingResource", K["source"]["tag"]>
type ScopeKey<K extends Source> = K extends Slot ? K["name"] : K["source"]["tag"]
type Scoped<M> =
  M extends Resource.Placement<infer R, "Input">
    ? R["scope"] extends Schema.Constraint
      ? R["tag"]
      : never
    : never
type ScopedSlot<C> = C extends Child.SlotDeclaration
  ? [Scoped<C["resources"][number]>] extends [never]
    ? never
    : C["slot"]["name"]
  : never
type ScopeNames<A> = A extends Child.Any
  ? Scoped<Child.Free<A["spec"]>> | ScopedSlot<Child.Slots<A["spec"]>>
  : never
type ChildTarget<A> = A extends Child.Any
  ? SlotOf<A> | Resource.Site<Resource.ResourceOf<Child.Free<A["spec"]>>>
  : never
type Scope<K extends Source> = K["source"]["scope"] extends Schema.Constraint
  ? K["source"]["scope"]["Type"]
  : never
type Policy<A, N, K extends Source> = [Scope<K>] extends [never]
  ? Problem<"ResourceNeedsAttenuationPolicy", K["name"]>
  : ScopeKey<K> extends N
    ? Problem<"AlreadyAttenuated", K["name"]>
    : [K] extends [ChildTarget<A>]
      ? ScopeKey<K> extends ScopeNames<A>
        ? unknown
        : Problem<"OnlyChildInputsCanBeAttenuated", K["name"]>
      : Problem<"AttenuationNeedsMatchingResource", K["name"]>
type Methods<
  T extends Table,
  S extends Fact,
  A extends Unit,
  Slots,
  B,
  N,
  Y,
  Reads extends Rules.AnyUse,
> = A extends Activity.Any
  ? {
      using<const K extends Slot>(
        slot: K & NoInfer<CanUse<A, Slots, K>>,
      ): Pending<T, S, A, Slots | K, B, N, Y, Reads>
    }
  : A extends Child.Any
    ? {
        bind<const K extends Slot, const R extends Source>(
          slot: K & NoInfer<CanBind<A, B, K>>,
          site: R & NoInfer<Matches<K, R>>,
        ): Pending<T, S, A, Slots, B | readonly [K, R], N, Y, Reads>
        attenuate<
          const K extends Source,
          const V extends Scope<K> | Rules.Producer<MemberArgs<S, A>> | undefined,
        >(
          target: K & NoInfer<Policy<A, N, K>>,
          scope: V & {} & NoInfer<Rules.Check<T, S, never, V, Scope<K>>>,
        ): Pending<T, S, A, Slots, B, N | ScopeKey<K>, Y, Reads | Rules.ReadsOf<V, Top.Active<T, S>>>
      }
    : {}
type UnitFacts<A> = A extends Child.Any
  ? Child.Reference<A["spec"], A["name"], Exclude<A["mode"], undefined>>
  : A
export type Pending<
  T extends Table,
  S extends Fact,
  A extends Unit,
  Slots = never,
  B = never,
  N = never,
  Y = never,
  Reads extends Rules.AnyUse = never,
> = Rules.Item<Use<Mount<UnitFacts<A>, Slots, B, N, Y>> | Reads> &
  Methods<T, S, UnitFacts<A>, Slots, B, N, Y, Reads> &
  Retryable<T, S, UnitFacts<A>, Slots, B, N, Y, Reads>

export type Roster<D> = D extends { readonly input: Schema.Constraint }
  ? Readonly<Record<string, Input<D>>> | Iterable<readonly [string, Input<D>]>
  : Readonly<Record<string, unknown>> | Iterable<string>
type IsFamily<A> = A extends { readonly mode: "each" | "batch" } ? true : false
interface Maker<T extends Table, S extends Fact, U extends Unit> {
  <const A extends U>(
    site: A &
      NoInfer<
        IsFamily<A> extends true ? Problem<"FamilyNeedsMembership"> : InputCheck<A["spec"], undefined>
      >,
  ): Pending<T, S, A>
  <const A extends U, const P extends Rules.Producer<Args<S>> | undefined>(
    site: A & NoInfer<IsFamily<A> extends true ? unknown : InputCheck<A["spec"], P>>,
    producer: P & {} & NoInfer<
        undefined extends P
          ? unknown
          : IsFamily<A> extends true
            ? Top.Reads<T, S, Rules.Returns<P>, never, "rule"> &
                ([Rules.Output<P>] extends [Roster<A["spec"]>] ? unknown : Problem<"InvalidFamilyMapping">)
            : Producer<T, S, P, A["spec"]>
      >,
  ): Pending<T, S, A, never, never, never, never, Rules.ReadsOf<P, Top.Active<T, S>>>
}
/** A parent only depends on the child's declared contract. Inferring the
 * entire assembled chart here recursively pulls its own handler graph into
 * the parent's rule context. */
interface Spawn<T extends Table, S extends Fact> {
  <const B extends Child.Spec, const N extends string>(
    site: Child.Reference<B, N, "single"> & NoInfer<InputCheck<B, undefined>>,
  ): Pending<T, S, Child.Reference<B, N, "single">>
  <
    const B extends Child.Spec,
    const N extends string,
    const M extends import("./Occurrence.js").Mode,
    const P extends Rules.Producer<Args<S>> | undefined,
  >(
    site: Child.Reference<B, N, M> & NoInfer<M extends "single" ? InputCheck<B, P> : unknown>,
    producer: P & {} & NoInfer<
        undefined extends P
          ? unknown
          : M extends "single"
            ? Producer<T, S, P, B>
            : Top.Reads<T, S, Rules.Returns<P>, never, "rule"> &
                ([Rules.Output<P>] extends [Roster<B>] ? unknown : Problem<"InvalidFamilyMapping">)
      >,
  ): Pending<T, S, Child.Reference<B, N, M>, never, never, never, never, Rules.ReadsOf<P, Top.Active<T, S>>>
}
export interface Context<T extends Table, S extends Fact> {
  readonly invoke: Maker<T, S, Activity.Any>
  readonly arm: Maker<T, S, Timer.Timer>
  readonly spawn: Spawn<T, S>
  provide<const R extends Resource.Site, const C extends Rules.Producer<Args<S>> | number | undefined>(
    this: void,
    site: R,
    ...options: ProviderOptions<R, { readonly capacity?: C & {} & NoInfer<Capacity<T, S, C>> }>
  ): Rules.Item<Use<Provider<R>> | Rules.ReadsOf<C, Top.Active<T, S>>>
}
type Capacity<T extends Table, S extends Fact, C> = undefined extends C
  ? unknown
  : Top.Reads<T, S, Rules.Returns<C>, never, "rule"> &
      ([Rules.Output<C>] extends [number] ? unknown : Problem<"InvalidCapacity">)
type Provided<R extends Resource.Site, O> = {
  readonly exclusive?: boolean
} & O &
  (R["source"] extends {
    readonly classification: import("./Scheduling.js").Classes<infer C extends string>
  }
    ? {
        readonly discipline: import("./Scheduling.js").Discipline<C>
      }
    : { readonly discipline?: never }) &
  (R["source"]["spec"] extends { profile: infer P extends Schema.Constraint }
    ? P["~type.constructor.default"] extends "with-default"
      ? { readonly profile?: P["~type.make.in"] }
      : {} extends P["~type.make.in"]
        ? { readonly profile?: P["~type.make.in"] }
        : undefined extends P["~type.make.in"]
          ? { readonly profile?: P["~type.make.in"] }
          : { readonly profile: P["~type.make.in"] }
    : { readonly profile?: never })
type ProviderOptions<R extends Resource.Site, O> =
  {} extends Provided<R, O> ? [options?: Provided<R, O>] : [options: Provided<R, O>]
type KeyOf<R extends Resource.Site> = R["source"]["spec"]["key"]["Type"]
type Ack<R extends Resource.Site> = R["source"]["evidence"] extends infer E extends Schema.Constraint
  ? { readonly key: KeyOf<R>; readonly evidence: E["Type"] }
  : never
type Destination<V> = { readonly key: string; readonly input: {} extends V ? V | undefined : V }
type SendArgs<S extends Fact, E, L, V> = Rules.Args<S, E> &
  (L extends "single"
    ? {}
    : {
        readonly to: (key: string, ...input: {} extends V ? [value?: V] : [value: V]) => Destination<V>
      })
type Controlled = Timer.Timer | (Activity.Any & { readonly mode: "each" })
type Selected = string | { readonly ref: string }
interface Control<
  T extends Table,
  S extends Fact,
  E,
  G,
  U extends Rules.AnyUse,
  Proof,
  M extends Rules.Mode,
> {
  <const A extends Controlled>(
    site: A & NoInfer<A extends { readonly mode: "each" } ? Problem<"FamilyControlNeedsMember"> : unknown>,
  ): Rules.Arm<T, S, E, G, U, Proof, M, true>
  <
    const A extends Controlled & { readonly mode: "each" },
    const P extends Selected | Rules.Producer<Rules.Args<S, E>> | undefined,
  >(
    site: A,
    selector: P & {} & NoInfer<
        undefined extends P
          ? unknown
          : Top.Reads<T, S, Rules.Returns<P>, Ev.Members<E>, Rules.Action, Proof> &
              ([Rules.Output<P>] extends [Selected] ? unknown : Problem<"InvalidFamilyMember">)
      >,
  ): Rules.Arm<T, S, E, G, U | Rules.ReadsOf<P, Proof>, Proof, M, true>
}
export interface Actions<
  T extends Table,
  S extends Fact,
  E,
  G,
  U extends Rules.AnyUse,
  Proof,
  M extends Rules.Mode,
  HasAction extends boolean,
> {
  send<const D extends Ev.Event, const L extends import("./Occurrence.js").Mode>(
    event: Child.EventRef<D, L> &
      NoInfer<
        L extends "single"
          ? {} extends Ev.Input<D>
            ? unknown
            : Problem<"EventNeedsProducer", Ev.Name<D>>
          : Problem<"FamilySendNeedsDestination">
      >,
  ): Rules.Arm<T, S, E, G, U, Proof, M, true>
  send<
    const D extends Ev.Event,
    const L extends import("./Occurrence.js").Mode,
    const P extends Rules.Producer<SendArgs<S, E, L, Ev.Input<D>>> | undefined,
  >(
    event: Child.EventRef<D, L>,
    produce: P & {} & NoInfer<
        Rules.Check<
          T,
          S,
          E,
          P,
          L extends "single" ? Ev.Input<D> : Destination<Ev.Input<D>>,
          Proof,
          Rules.Action
        >
      >,
  ): Rules.Arm<T, S, E, G, U | Rules.ReadsOf<P, Proof>, Proof, M, true>
  restart: Control<T, S, E, G, U, Proof, M>
  cancel: Control<T, S, E, G, U, Proof, M>
  escalate(
    this: HasAction extends true
      ? Problem<"EscalationMustBeOnlyAction">
      : [E] extends [never]
        ? Problem<"EscalationRequiresCause">
        : [Ev.Members<E>] extends [{ kind: "Error" | "Defect" | "MemberError" | "MemberDefect" }]
          ? [G] extends [never]
            ? unknown
            : Problem<"EscalationCannotHaveTarget">
          : Problem<"EscalationRequiresCause">,
  ): Rules.Item<U | Rules.Escapes<E>>
  acknowledge<const R extends Resource.Site, const P extends Rules.Producer<Rules.Args<S, E>> | undefined>(
    site: R & ([Ack<R>] extends [never] ? Problem<"EraseOnAcknowledgedRequired"> : unknown),
    producer: P & {} & NoInfer<Rules.Check<T, S, E, P, Ack<R>, Proof, Rules.Action>>,
  ): Rules.Arm<T, S, E, G, U | Rules.ReadsOf<P, Proof>, Proof, M, true>
}
type MissingSlots<M extends AnyMount> = Exclude<SlotOf<M["unit"]>, BoundSlots<M["bindings"]>>["name"]
type PendingCheck<M> = M extends { readonly freshSource: infer Tag }
  ? Problem<"TransitionPropsTargetMustBeEntered", Tag>
  : M extends AnyMount
    ? [MissingSlots<M>] extends [never]
      ? [Exclude<ScopeNames<M["unit"]>, M["narrowed"]>] extends [never]
        ? never
        : Problem<"ChildInputMustBeAttenuated", Exclude<ScopeNames<M["unit"]>, M["narrowed"]>>
      : Problem<"ChildResourceSlotMustBeBound", MissingSlots<M>>
    : never
type BadUse<U> = U extends Rules.AnyUse ? PendingCheck<U["work"]> : never
export type CheckList<L extends readonly Rules.Item[]> = {
  [K in keyof L]: [BadUse<Rules.Used<L[K]>>] extends [never] ? unknown : BadUse<Rules.Used<L[K]>>
}

type WorkOf<R> = Rules.TableOf<R> extends infer U ? (U extends Rules.AnyUse ? U["work"] : never) : never
export type Mounts<R> = Extract<WorkOf<R>, AnyMount>
type Around<S extends State.Ref> = S extends Component.PlacementPrefix<infer P> ? P : State.Meta<S>["scope"]
type WithOwner<S extends State.Ref, U> = U extends Rules.AnyUse
  ? { readonly owner: State.Meta<S>; readonly around: Around<S>; readonly use: U }
  : never
type Located<R> = R extends State.Ref
  ? WithOwner<R, Rules.Declared<R> | Component.OriginUse<R>> | Located<State.ExecutableOf<R>>
  : never
type FilterMount<X> = X extends { use: infer U extends Rules.AnyUse }
  ? [Extract<U["work"], AnyMount>] extends [never]
    ? never
    : X
  : never
type AtMount<R> = FilterMount<Located<R>>
/** Index declarations by owner path, so a lookup costs its active paths rather than the whole chart. */
type ByOwner<T extends Table, Rows> = {
  readonly [X in Rows as X extends { owner: infer F extends Fact } ? Top.Path<T, F> : never]: X extends {
    use: infer U extends Rules.AnyUse
  }
    ? U
    : never
}
type At<M, K> = M[K & keyof M]
type Available<T extends Table, Rows, F extends Fact> = At<ByOwner<T, Rows>, Top.Active<T, F>>
export type FamilyRead = {
  readonly read: import("./Occurrence.js").AnyFamilyFact
  readonly proof: unknown
}
type FamilyOwners<T extends Table, Row, F extends FamilyRead["read"]> = Row extends {
  owner: infer O extends Fact
  around: infer Scope extends string
  use: { work: infer M extends AnyMount }
}
  ? M["unit"] extends F["family"]
    ? {
        readonly path: Top.Path<T, O>
        readonly around: Scope
        readonly of: M["prefix"] extends `${infer P}/` ? P : ""
      }
    : never
  : never
// Mirror compile().locate. A host can mount work on a placed state, so the
// placements around the state and those declaring the work can differ.
type Within<P extends string> = P extends "" ? string : P | `${P}/${string}`
type Parent<P extends string> = P extends `${infer Head}/${infer Tail}`
  ? Tail extends `${string}/${string}`
    ? `${Head}/${Parent<Tail>}`
    : Head
  : ""
type Unique<X> = true extends IsUnion<X> ? never : X
// At the first level with matches, a lone copy wins. Multiple copies
// require one declared here and no competitor added by an outer scope.
type NearestOwner<
  All,
  Scope extends string,
  Near = Extract<All, { around: Within<Scope> }>,
  Own = Unique<Extract<Near, { of: Scope }>>,
> = [Near] extends [never]
  ? Scope extends ""
    ? never
    : NearestOwner<All, Parent<Scope>>
  : [Near] extends [{ of: Within<Scope> }]
    ? [Own] extends [never]
      ? Near
      : Own
    : Near
type LocalOwner<
  All,
  Scope extends string,
  Outer extends string = Scope extends `${infer Head}/${string}` ? Head : Scope,
  Local = Unique<Extract<All, { around: Within<Outer> }>>,
> = true extends IsUnion<All> ? ([Local] extends [never] ? NearestOwner<All, Scope> : Local) : All
type FamilyPath<All, F extends FamilyRead["read"], Scope extends string> = At<
  F["placement"] extends "" ? LocalOwner<All, Scope> : Extract<All, { of: F["placement"] }>,
  "path"
>
// A placement root belongs to its enclosing identity scope. Walk up from
// the rule source until we leave the definition, never matching tag suffixes.
type PlacementRoot<T extends Table, Path extends string, Scope extends string> = Path extends T["root"]
  ? Path
  : Top.At<T, Path>["fact"]["scope"] extends Scope
    ? PlacementRoot<T, Top.At<T, Path>["parent"], Scope>
    : Path
// Each proven path also guarantees its ancestors and mandatory peers in the host.
type PlacedPath<T extends Table, Proof, Root extends string> = string extends Proof
  ? string
  : Proof extends string
    ? Top.Active<T, Top.At<T, Proof extends `${string}/${infer Tail}` ? `${Root}/${Tail}` : Root>["fact"]>
    : never
type RuleReads<T extends Table, Row> = Row extends {
  owner: infer O extends Fact
  around: infer Scope extends string
  use: { work: infer W }
}
  ? W extends FamilyRead
    ? {
        read: W["read"]
        around: Scope
        proof: W extends { placedAt: infer P extends string }
          ? PlacedPath<T, W["proof"], PlacementRoot<T, Top.Path<T, O>, P>>
          : W["proof"]
      }
    : never
  : never
type FamilyError<
  R extends State.Ref,
  Read,
  At extends string,
  Scope extends string,
> = Read extends FamilyRead
  ? FamilyPath<
      FamilyOwners<Top.Layout<R>, AtMount<R>, Read["read"]>,
      Read["read"],
      Read extends { around: infer P extends string } ? P : Scope
    > extends infer Paths
    ? [Paths] extends [never]
      ? Problem<"ReadMustBelongToChart", Read["read"]["family"]["name"]>
      : true extends IsUnion<Paths>
        ? Problem<"AmbiguousFamilyRead", Read["read"]["family"]["name"]>
        : [Paths] extends [Read["proof"]]
          ? never
          : Top.StrictReadMustBeProvablyActive<Read["read"]["family"]["name"], At>
    : never
  : never
export type FamilyCheck<
  R extends State.Ref,
  Reads,
  Phase extends string,
  Scope extends string = Around<R>,
  Bad = FamilyError<R, Reads, Phase, Scope>,
> = [Bad] extends [never] ? unknown : Bad
type Sites<U> = U extends Rules.AnyUse ? Extract<U["work"], Provider>["provider"] : never
type Local<M> = M extends AnyMount
  ? M["unit"] extends Activity.Any
    ? Uses<M["unit"]>
    : M["unit"] extends Child.Any
      ? Child.Free<M["unit"]["spec"]>
      : never
  : never
type Direct<M> = M extends AnyMount
  ? Exclude<Local<M>, Resource.Placement<UsedSources<M["slots"]>, Resource.Direction>>
  : never
type Unresolved<T extends Table, Rows, Member> = Member extends {
  owner: infer F extends Fact
  use: { work: infer M extends AnyMount }
}
  ? Exclude<Direct<M>, Resource.Placement<Sites<Available<T, Rows, F>>["source"], Resource.Direction>>
  : never
export type Unprovided<R extends State.Ref> = Unresolved<Top.Layout<R>, Located<R>, AtMount<R>>
type PublicMarker<U> = U extends Resource.Placement<infer R, infer D> ? Resource.Marked<R, D> : never
type SelectedSlot<S, U> = S extends Slot
  ? {
      readonly slot: S
      readonly resources: import("./Types.js").NonEmpty<
        PublicMarker<Extract<U, Resource.Placement<S["source"], Resource.Direction>>>
      >
    }
  : never
type ForwardedSlot<B, C> = B extends Bound
  ? C extends Child.SlotDeclaration
    ? C["slot"] extends B[0]
      ? SelectedSlot<B[1], C["resources"][number]>
      : never
    : never
  : never
type OpenSlot<M> = M extends AnyMount
  ? | SelectedSlot<M["slots"], Local<M>>
    | (M["unit"] extends Child.Any ? ForwardedSlot<M["bindings"], Child.Slots<M["unit"]["spec"]>> : never)
  : never
export type PublicSlots<R> = OpenSlot<Mounts<R>>
export type ResourceSpec<R extends State.Ref> = [Mounts<R>] extends [never]
  ? {}
  : {
      readonly slots: readonly PublicSlots<R>[]
      readonly resources: readonly PublicMarker<Unprovided<R>>[]
    }
type SlotUse<K, Ms> = K extends Slot
  ? Ms extends Resource.Placement<K["source"], Resource.Direction>
    ? `${K["name"]}:${Resource.AddressOf<Ms>}`
    : never
  : never
type Forward<B, C> = B extends Bound
  ? C extends Child.SlotDeclaration
    ? C["slot"] extends B[0]
      ? SlotUse<B[1], C["resources"][number]>
      : never
    : never
  : never
type SlotAddresses<M> = M extends AnyMount
  ? | SlotUse<M["slots"], Local<M>>
    | (M["unit"] extends Child.Any ? Forward<M["bindings"], Child.Slots<M["unit"]["spec"]>> : never)
  : never
type Promised<C> = C extends Child.SlotDeclaration ? SlotUse<C["slot"], C["resources"][number]> : never
type Mismatch<A, B> = Exclude<A, B> | Exclude<B, A>
export type ContractCheck<R extends State.Ref, B extends Child.Spec> = IfBad<
  Mismatch<Resource.AddressOf<Unprovided<R>>, Resource.AddressOf<Child.Free<B>>>,
  "ContractResourcesMustMatchClosure"
> &
  IfBad<Mismatch<SlotAddresses<Mounts<R>>, Promised<Child.Slots<B>>>, "ContractSlotsMustMatchClosure">

type Handled<U> = U extends Ev.WorkOutcome<infer N, infer K> ? `${N}.${K}` : never
type Required<U> = U extends { readonly name: infer N extends string; readonly mode: "batch" }
  ? N extends string
    ? `${N}.Done`
    : never
  : U extends { readonly name: infer N extends string; readonly mode: "each" }
    ? [FailureOf<U>] extends [never]
      ? never
      : `${N}.MemberError`
    : U extends Activity.Any
      ? | ([Activity.Success<U["spec"]>] extends [never] ? never : `${U["name"]}.Done`)
        | ([FailureOf<U>] extends [never] ? never : `${U["name"]}.Error`)
      : U extends Timer.Timer
        ? `${U["name"]}.Done`
        : U extends Child.Any
          ? | ([U["spec"]["output"]["Type"]] extends [never] ? never : `${U["name"]}.Done`)
            | ([FailureOf<U>] extends [never] ? never : `${U["name"]}.Error`)
          : never
type Listeners<U> = U extends Rules.AnyUse ? U["listens"] : never
export type Sends<M> = M extends AnyMount
  ? M["unit"] extends Activity.Any
    ? Ev.Placed<Activity.Sends<M["unit"]["spec"]>, M["prefix"]>
    : never
  : never
export type Emits<M> = M extends AnyMount
  ? M["unit"] extends Activity.Any
    ? Ev.Placed<Activity.Emits<M["unit"]["spec"]>, M["prefix"]>
    : never
  : never
type Total<U> = U extends { readonly total: true } ? U : never
type MissingOutcome<T extends Table, Rows, Member> = Member extends {
  owner: infer F extends Fact
  use: { work: infer M extends AnyMount }
}
  ? Exclude<Required<M["unit"]>, Handled<Listeners<Total<Available<T, Rows, F>>>>>
  : never
type MissingProvider<T extends Table, Rows, Member> = Member extends {
  owner: infer F extends Fact
  use: { work: infer M extends AnyMount }
}
  ? Exclude<Extract<Origin<M["bindings"]>, Resource.Site>, Sites<Available<T, Rows, F>>>["name"]
  : never
type RequiredCompletion<S extends State.Ref, Parent extends State.Ref> = State.Meta<S>["kind"] extends
  | "Compound"
  | "Parallel"
  ? State.Meta<Parent>["kind"] extends "Parallel"
    ? [State.Success<Parent>] extends [never]
      ? Channels<S>
      : never
    : Channels<S>
  : never
type Channels<S extends State.Ref> =
  | ([State.Success<S>] extends [never]
      ? never
      : { readonly fact: State.Meta<S>; readonly channel: "Done" })
  | ([State.Failure<S>] extends [never]
      ? never
      : { readonly fact: State.Meta<S>; readonly channel: "Error" })
type Obligations<R extends State.Ref, S = State.Immediate<R>> = S extends State.Ref
  ? RequiredCompletion<S, R> | Obligations<S>
  : never
type StateListener<T extends Table, L> =
  L extends State.Completion<infer R, infer K> ? `${Top.CompletionPath<T, State.Meta<R>, L>}.${K}` : never
type MissingCompletion<T extends Table, Rows, O> = O extends {
  fact: infer F extends Fact
  channel: infer K extends string
}
  ? Exclude<`${Top.Path<T, F>}.${K}`, StateListener<T, Listeners<Total<Available<T, Rows, F>>>>>
  : never
type IllegalCompletion<T extends Table, L> =
  L extends State.Completion<infer R, infer K>
    ? [Top.CompletionPath<T, State.Meta<R>, L>] extends [never]
      ? `${State.Tag<R>}.${K}`
      : Top.CompletionPath<T, State.Meta<R>, L> extends T["root"]
        ? `${State.Tag<R>}.${K}`
        : never
    : never
type CompletionCoverage<R extends State.Ref, H> = IfBad<
  MissingCompletion<Top.Layout<R>, Located<R>, Obligations<R>>,
  "StateCompletionNeedsHandler"
> &
  IfBad<IllegalCompletion<Top.Layout<R>, H>, "CompletionNeedsMountedNonRootState">
/** An exclusive sibling cannot cover a timer or supply a bound site. A mandatory peer can. */
export type Coverage<
  R extends State.Ref,
  U = Mounts<R>["unit"],
  H = Listeners<Rules.TableOf<R>>,
> = CompletionCoverage<R, H> &
  FamilyCheck<R, RuleReads<Top.Layout<R>, Located<R>>, "rule"> &
  ([U] extends [never]
    ? unknown
    : IfBad<MissingOutcome<Top.Layout<R>, Located<R>, AtMount<R>>, "WorkOutcomeNeedsHandler"> &
        IfBad<MissingProvider<Top.Layout<R>, Located<R>, AtMount<R>>, "BoundProviderMustBeActive"> &
        IfBad<Exclude<Ev.Name<Sends<Mounts<R>>>, Ev.Name<H>>, "ActivitySendNeedsListener">)
type Group<Name extends string, Set, Data> = [Set] extends [never] ? {} : { readonly [K in Name]: Data }
type Activities<U> = Exclude<Extract<U, Activity.Any>, { readonly port: string }>
type Timers<U> = Extract<U, Timer.Timer>
type Expiration<S> = S extends { readonly source: { readonly expiration: infer T extends Timer.Timer } }
  ? T
  : never
export type TimersOf<R> = Timers<Mounts<R>["unit"]> | Expiration<Providers<R>>
type Attempts<M> = M extends { retry: infer Y extends Retry.Retry } ? Y : never
/** Distribute over policy choices within each mount. An unretried mount has no choices. */
type Errors<M, Y> = M extends { retry: infer R; unit: infer A }
  ? R extends Y
    ? FailureOf<A>
    : never
  : never
export type Providers<R> = Sites<Rules.TableOf<R>>
type BoundUses<B, S> = B extends readonly [infer K extends Slot, Resource.Site]
  ? S extends { slot: K; resources: readonly (infer M)[] }
    ? M
    : never
  : never
type ProviderUses<M> = M extends AnyMount
  ? | Direct<M>
    | (M["unit"] extends Child.Any ? BoundUses<M["bindings"], Child.Slots<M["unit"]["spec"]>> : never)
  : never
type HooksFor<R extends Resource.Base, Uses> =
  | Resource.Lifecycle<R>
  | ([Extract<Uses, Resource.Placement<R, "Input">>] extends [never] ? never : Resource.Inputs)
  | ([Extract<Uses, Resource.Placement<R, "Output">>] extends [never] ? never : Resource.Outputs)
type ProviderService<S, Uses> = S extends {
  readonly provider: { readonly source: infer R extends Resource.Base }
}
  ? | ([HooksFor<R, Uses>] extends [never] ? never : Resource.Service<R["tag"], HooksFor<R, Uses>>)
    | Codecs<R["spec"]["key"] | R["evidence"]>
  : never
type Emission<E extends Ev.Event> = (args: {
  readonly event: Ev.Of<E>
  readonly provenance: import("./Engine.js").Provenance
  readonly origin: import("./Decision.js").ActionOrigin | import("./Delivery.js").LegacyOrigin
  readonly stamp: { readonly seq: number; readonly actionIndex: number }
  /** The same for every delivery of this event. Treat it as opaque. */
  readonly idempotencyKey: string
  readonly redelivery: "fresh" | "reclaimed" | "redriven"
}) => Effect.Effect<void, never, unknown>
type EmitGroup<E extends Ev.Event> = [E] extends [never]
  ? {}
  : {
      readonly emits?: Partial<
        Ev.Tree<{
          readonly [K in E as Ev.Name<K>]: Emission<K>
        }>
      >
    }
export type Handlers<
  R,
  M extends AnyMount = Mounts<R>,
  A extends Activity.Any = Activities<M["unit"]>,
  T extends Timer.Timer = TimersOf<R>,
  Y extends Retry.Retry = Attempts<M>,
> = Group<
  "activities",
  A,
  {
    readonly [D in A as D["tag"]]:
      | Activity.Handler<D["spec"], unknown>
      | Activity.Binding<D["spec"], unknown>
  }
> &
  Group<"timers", T, { readonly [D in T as D["tag"]]: Timer.Handler<D, unknown> }> &
  Group<"retries", Y, { readonly [D in Y as D["name"]]: Retry.Handler<D, Errors<M, D>> }> &
  (R extends State.Ref
    ? EmitGroup<Exclude<import("./Statechart.js").Emitted<R>, { readonly port: string }>>
    : {})
type Encapsulated<A> =
  A extends Effect.Effect<infer Value, unknown, infer Env>
    ? Env | Encapsulated<Value>
    : A extends import("effect/Schedule").Schedule<unknown, never, never, infer Env>
      ? Env
      : A extends { readonly schedule?: infer S; readonly until?: infer U; readonly while?: infer W }
        ? Encapsulated<S> | Services<U> | Services<W>
        : never
// Defer recursion per key. Recursing over the whole union eagerly expands
// generic handlers when Layer.provideMerge compares chart bindings.
type Services<H> =
  H extends Effect.Effect<infer A, unknown, infer Env>
    ? Env | Services<A>
    : H extends (...args: never[]) => infer Success
      ? Encapsulated<Success>
      : H extends object
        ? { [K in keyof H]-?: Services<H[K]> }[keyof H]
        : never
export type ActivationRequirements =
  | import("./Engine.js").CurrentInstance
  | import("./Engine.js").CurrentAttempt
  | import("effect/Scope").Scope
export type BindingServices<H> = Exclude<Services<H>, ActivationRequirements>
type Codecs<S> = S extends Schema.Constraint ? S["DecodingServices"] | S["EncodingServices"] : never
type ActivityCodecs<A extends Activity.Any> =
  | Codecs<Resource.DurableSchemaOf<Activity.Input<A["spec"]>>>
  | Codecs<Resource.DurableSchemaOf<A["spec"]["success"]>>
  | Codecs<Resource.DurableSchemaOf<Activity.ErrorSchema<A["spec"]>>>
  | Codecs<Ev.SchemaOf<Activity.Emits<A["spec"]> | Activity.Sends<A["spec"]>>>
type Dependencies<U> = U extends Activity.Any
  ? | ActivityCodecs<U>
    | (U extends { readonly port: infer Name extends string } ? import("./Port.js").Service<Name> : never)
  : U extends Child.Any
    ? Codecs<U["spec"]["input"] | U["spec"]["output"] | U["spec"]["error"]>
    : U extends Timer.Timer
      ? Codecs<U["spec"]["input"]>
      : never
type PortService<E> = E extends { readonly port: infer N extends string }
  ? import("./Port.js").Service<N>
  : never
type FieldsOf<N> = N extends Top.Row ? N["fact"]["fields"][keyof N["fact"]["fields"]] : never
export type Requirements<R extends State.Ref, I, H> =
  | import("./Engine.js").StatechartEngine
  | ProviderService<WorkOf<R>, ProviderUses<Mounts<R>>>
  | PortService<import("./Statechart.js").Emitted<R>>
  | BindingServices<H>
  | Codecs<I>
  | Codecs<FieldsOf<Top.Walk<R>>>
  | Dependencies<Mounts<R>["unit"]>
  | Codecs<Ev.SchemaOf<Listeners<Rules.TableOf<R>>>>
export type ExactHandlers<H, Spec> = Record<Exclude<keyof H, keyof Spec>, never> & {
  [K in keyof H]: K extends keyof Spec
    ? Record<Exclude<keyof H[K], keyof NonNullable<Spec[K]>>, never>
    : never
}
export interface RuntimeMount {
  readonly prefix?: string
  readonly unit: Unit | Resource.Site
  readonly slots: readonly Slot[]
  readonly bindings: readonly Bound[]
  readonly attenuation: readonly { readonly ref: Source; readonly value: unknown }[]
  retry?: Retry.Retry
  retryInput?: unknown
}
export function mount(unit: Unit | Resource.Site, producer?: unknown) {
  const slots: Slot[] = [],
    bindings: Bound[] = [],
    attenuation: Array<RuntimeMount["attenuation"][number]> = []
  const mounted: RuntimeMount = { unit, slots, bindings, attenuation }
  return {
    mounted,
    producer,
    guarded: false,
    reentry: false,
    actions: [],
    branches: [],
    patterns: [],
    using(slot: Slot) {
      slots.push(slot)
      return this
    },
    bind(slot: Slot, source: Source) {
      bindings.push([slot, source])
      return this
    },
    attenuate(ref: Source, value: unknown) {
      attenuation.push({ ref, value })
      return this
    },
    retry(policy: Retry.Retry, input?: unknown) {
      mounted.retry = policy
      mounted.retryInput = input
      return this
    },
  }
}
