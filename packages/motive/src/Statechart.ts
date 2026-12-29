import { Context, Layer, Option, Schema, Pipeable, type PrimaryKey } from "effect"
import { Effect } from "effect"
import * as Migration from "./Migration.js"
import * as Runtime from "./Runtime.js"
import * as Engine from "./Engine.js"
import * as Resource from "./Resource.js"
import * as Ledger from "./ResourceLedger.js"
import { perspective } from "./Configuration.js"
import { check as validateChart } from "./Check.js"
import { compile } from "./Compile.js"
import * as Clients from "./StatechartClient.js"
import { valid } from "./Identity.js"
export { CurrentInstance } from "./Engine.js"
export { id, RootInstanceId, type InstanceId } from "./Identity.js"
export { clientForChart } from "./StatechartClient.js"
import type * as Work from "./Work.js"
export { contract } from "./Contract.js"
export type { Contract, Closed } from "./Contract.js"
import * as Selections from "./Selection.js"
import * as Snapshot from "./Snapshot.js"
import type { Frame } from "./Snapshot.js"
import * as HistoryDefault from "./HistoryDefault.js"
import * as Declaration from "./Declaration.js"
import * as Child from "./Child.js"
import * as Guard from "./Guard.js"
import * as Component from "./Component.js"
import * as State from "./State.js"
import * as Ev from "./Event.js"
import type * as Query from "./Query.js"
import type * as Rules from "./Rules.js"
import type * as Top from "./Topology.js"
import type { Distinct, IfBad, Problem, NonEmpty } from "./Types.js"
import { isRecord, fail } from "./Types.js"

type Ref = State.Ref
export interface Selection<R extends Ref, A, P = never> {
  readonly root: R
  readonly source: Ref
  (snapshot: Selections.SnapshotAt<P>): A
  readonly evaluate: (values: Frame) => Option.Option<A>
}
export type Selected<S> = S extends Selection<Ref, infer A> ? A : never
export type PerspectiveResult<S extends Ref> = State.Meta<S>["kind"] extends "Compound"
  ? { readonly state: State.DataOf<S>; readonly substate: State.ChildData<S> }
  : State.Meta<S>["kind"] extends "Parallel"
    ? { readonly state: State.DataOf<S>; readonly substates: State.Regions<S> }
    : State.DataOf<S>
// A callable selection needs just the source identity. Retaining the full
// constructor here would leak a placement's private statics into consumers.
export interface Presence<R extends Ref, M extends State.Fact> {
  readonly root: R
  readonly source: State.Ref<M>
}
export interface Perspective<R extends Ref, S extends Ref> {
  readonly source: S
  readonly root: R
  readonly presence: Selection<R, Selections.SnapshotAt<Perspective<R, S>>, Perspective<R, S>>
  isPresent(snapshot: Frame): snapshot is Selections.SnapshotAt<Perspective<R, S>>
  select<Q extends Query.Any>(
    query: Q &
      Top.Reads<Top.Layout<R>, State.Meta<S>, NoInfer<Q>> &
      Work.FamilyCheck<
        R,
        Rules.FamilyReads<NoInfer<Q>, Top.Active<Top.Layout<R>, State.Meta<S>>>,
        "perspective",
        S extends Component.PlacementPrefix<infer P> ? P : State.Meta<S>["scope"]
      >,
  ): NoInfer<Selection<R, Query.ResultOf<Q>, Presence<R, State.Meta<S>>>>
  select(): Selection<R, PerspectiveResult<S>, Presence<R, State.Meta<S>>>
}
export interface GuardedPerspective<R extends Ref, G extends Guard.Structural> {
  readonly condition: G
  readonly root: R
  readonly source: R
  readonly presence: Selection<R, Selections.SnapshotAt<GuardedPerspective<R, G>>, GuardedPerspective<R, G>>
  isPresent(snapshot: Frame): snapshot is Selections.SnapshotAt<GuardedPerspective<R, G>>
  select<Q extends Query.Any>(
    query: Q &
      Work.FamilyCheck<
        R,
        Rules.FamilyReads<
          NoInfer<Q>,
          Top.Active<Top.Layout<R>, State.Meta<R>> | Guard.Proof<Top.Layout<R>, G>
        >,
        "perspective"
      > &
      Top.Reads<
        Top.Layout<R>,
        State.Meta<R>,
        NoInfer<Q>,
        never,
        "perspective",
        Top.Active<Top.Layout<R>, State.Meta<R>> | Guard.Proof<Top.Layout<R>, G>
      >,
  ): NoInfer<Selection<R, Query.ResultOf<Q>, GuardedPerspective<R, G>>>
}
export type Listened<R extends Ref> =
  Rules.TableOf<R> extends infer U
    ? U extends Rules.AnyUse
      ? Extract<U["listens"], Ev.Event>
      : never
    : never
/** @deprecated Use the optional unsourced listener rule in `@radiantops/motive-lint`. */
export interface ListenerMustHaveSource<Tag, Remedy> extends Problem<
  "ListenerMustHaveSource",
  readonly [Tag, Remedy]
> {}
type Published<U> = U extends Rules.AnyUse ? Extract<U["emits"], Ev.Event> | Work.Emits<U["work"]> : never
export type Emitted<R extends Ref> = Published<Rules.TableOf<R>>
export type EventDeclarationOf<C> = C extends { readonly accepts: readonly (infer E)[] } ? E : never
export type EmitDeclarationOf<C> = C extends { readonly root: infer R extends Ref } ? Emitted<R> : never
export type EventOf<C> = Ev.Of<EventDeclarationOf<C>>
export type EmitOf<C> = Ev.Of<EmitDeclarationOf<C>>
export type InputOf<C> = C extends { readonly input: infer I } ? Input<I> : never
export type InputMakeInOf<C> = C extends { readonly input: infer I extends Schema.Constraint }
  ? I["~type.make.in"]
  : undefined
type CommandFailure<E extends Ev.Event> = Ev.SchemaOf<E>["Type"] extends PrimaryKey.PrimaryKey
  ? Exclude<Engine.SendError, Engine.GenerationOutcomeUnknown>
  : Engine.SendError
export type Send<E extends Ev.Event> = Ev.Tree<{ readonly [T in E as Ev.Name<T>]: Command<T> }>
export interface Command<E extends Ev.Event> {
  (
    props: Ev.Input<E>,
    options: { readonly discard: true },
  ): Effect.Effect<void, CommandFailure<E>, Ev.SchemaOf<E>["EncodingServices"]>
  (
    ...args: {} extends Ev.Input<E> ? [props?: Ev.Input<E>] : [props: Ev.Input<E>]
  ): Effect.Effect<Clients.SendResult, CommandFailure<E>, Ev.SchemaOf<E>["EncodingServices"]>
}
export interface Binding<R extends Ref, C = unknown> {
  readonly root: R
  readonly chart: C
}
type ScopedExtension = Layer.Layer<never, Runtime.FailureValue, Runtime.Services>
function isScopedExtension(value: unknown): value is ScopedExtension {
  return Layer.isLayer(value)
}
type ExtensionLayer<U> = U extends Rules.AnyUse
  ? U["extension"] extends infer X
    ? X extends {
        readonly exports: { readonly [Component.RuntimeLayerTypeId]: infer L extends Layer.Any }
      }
      ? L
      : never
    : never
  : never
type Installed<R extends Ref> = ExtensionLayer<Rules.TableOf<R>>
type Build<R extends Ref> = Work.Handlers<R> | Effect.Effect<Work.Handlers<R>, never, unknown>
type DefaultBuild<R extends Ref> = {} extends Work.Handlers<R> ? {} : Work.Handlers<R>
type CheckBuild<H, Spec> =
  H extends Effect.Effect<infer A, never, unknown>
    ? Effect.Effect<A & Work.ExactHandlers<A, Spec>, never, unknown>
    : Work.ExactHandlers<H, Spec>
type Install<R extends Ref, H, O> = [keyof Work.Handlers<R>] extends [never]
  ? [handlers?: undefined, options?: O]
  : {} extends Work.Handlers<R>
    ? [handlers?: H & Build<R> & NoInfer<CheckBuild<H, Work.Handlers<R>>>, options?: O]
    : [handlers: H & NoInfer<CheckBuild<H, Work.Handlers<R>>>, options?: O]
type Finals<R extends Ref, K extends "Done" | "Error"> = R extends Ref
  ? State.Meta<R>["kind"] extends K
    ? Extract<State.Meta<R>["result"], Schema.Constraint>
    : State.Meta<R>["kind"] extends "Compound"
      ? Extract<State.Meta<State.OfKind<State.ExecutableOf<R>, K>>["result"], Schema.Constraint>
      : State.Meta<R>["kind"] extends "Parallel"
        ? Finals<State.Immediate<R>, "Done" | "Error">
        : never
  : never
type Codec<Value, S extends Schema.Constraint> = Schema.Codec<
  Value,
  unknown,
  S["DecodingServices"],
  S["EncodingServices"]
>
export type Output<R extends Ref> = Codec<State.Success<R>, Finals<R, "Done">>
export type Failure<R extends Ref> = Codec<State.Failure<R>, Finals<R, "Error">>
type Escaped<U> = U extends Rules.AnyUse
  ? [U["work"]] extends [never]
    ? never
    : U["work"] extends { readonly escaped: infer E extends Schema.Constraint }
      ? E
      : never
  : never
type EscapedCodecs<R extends Ref> = Escaped<Rules.TableOf<R>>
export type BoundaryFailure<R extends Ref> = State.Failure<R> | Schema.Schema.Type<EscapedCodecs<R>>
export type Boundary<R extends Ref> = Codec<BoundaryFailure<R>, Finals<R, "Error"> | EscapedCodecs<R>>
export interface Chart<
  R extends Ref,
  A extends Ev.Event = never,
  I extends Schema.Constraint | undefined = undefined,
  Name extends string = State.Tag<R>,
>
  extends Perspective<R, R>, Pipeable.Pipeable {
  readonly pipe: (<const N extends string>(
    rename: RenameLabel<N>,
  ) => Named<R, this extends { spec: infer B extends Child.Spec } ? B : ResultSpec<R, A, I>, N>) &
    Pipeable.Pipeable["pipe"]
  readonly root: R
  readonly name: Name
  readonly output: Output<R>
  readonly error: Failure<R>
  readonly boundaryError: Boundary<R>
  readonly defectFailure: ReturnType<typeof Schema.Defect>
  readonly result: ReturnType<typeof Snapshot.make<Output<R>, Failure<R>, Boundary<R>>>
  readonly extensions: Rules.Exports<R>
  readonly accepts: readonly A[]
  readonly published: readonly Emitted<R>[]
  readonly input: I
  readonly paths: ReadonlyMap<Ref, string>
  readonly initial: readonly Ref[]
  readonly initialize: (input: Input<I>, instanceId?: string) => readonly object[]
  restore(
    input: Migration.RestoreInput<R>,
  ): Effect.Effect<Migration.Restoration<this>, never, Migration.RestoreServices<R>>
  readonly client: Effect.Effect<Clients.For<R, A, I>, Engine.DeclareError, Engine.StatechartEngine>
  readonly resourceRequirements: readonly import("./Compile.js").Requirement[]
  resource<const S extends Work.Providers<R>>(
    site: S,
  ): S extends import("./Resource.js").Site ? Ledger.Handle<R, S> : never
  toLayer<const H extends Build<R> = DefaultBuild<R>, const O extends Ledger.Options<R> = {}>(
    ...binding: Install<R, H, O>
  ): Layer.Layer<
    Binding<R, this>,
    Layer.Error<Installed<R>>,
    Work.Requirements<R, I, H> | Ledger.Requirements<O> | Layer.Services<Installed<R>>
  >
  registration<const H extends Build<R> = DefaultBuild<R>, const O extends Ledger.Options<R> = {}>(
    ...binding: Install<R, H, O>
  ): Effect.Effect<
    Engine.Registration,
    Engine.InvalidRegistrable,
    Exclude<Work.Requirements<R, I, H>, Engine.StatechartEngine> | Ledger.Requirements<O>
  >
  register<const H extends Build<R> = DefaultBuild<R>, const O extends Ledger.Options<R> = {}>(
    ...binding: Install<R, H, O>
  ): Effect.Effect<void, Engine.RegisterError, Work.Requirements<R, I, H> | Ledger.Requirements<O>>
  when<const G extends Guard.Structural>(
    condition: G &
      NoInfer<
        Guard.Check<Top.Layout<R>, State.Meta<R>, never, G> &
          Work.FamilyCheck<
            R,
            Rules.GuardReads<Top.Layout<R>, G, Top.Active<Top.Layout<R>, State.Meta<R>>>["work"],
            "guard"
          > &
          ([Guard.Proof<Top.Layout<R>, G>] extends [never] ? Problem<"GuardMustProveActiveState"> : unknown)
      >,
  ): GuardedPerspective<R, G>
  at<S extends Ref>(
    source: S &
      Top.Belongs<Top.Layout<R>, Top.Facts<NoInfer<S>>, "PerspectiveMustBelongToChart"> &
      (State.Meta<S>["kind"] extends "History" ? Problem<"HistoryCannotBeActive"> : unknown),
  ): Perspective<R, S>
}
export type Client<
  C extends { root: Ref; accepts: readonly Ev.Event[]; input: Schema.Constraint | undefined },
> = Clients.Root<C["root"], C["accepts"][number], C["input"]>
export type RegistrationChartOf<L> =
  L extends Layer.Layer<infer Out, infer _E, infer _R>
    ? Out extends Binding<Ref, infer C>
      ? C
      : never
    : never
export function registered<C extends Declaration.Chart>(chart: C) {
  return Context.Service<Binding<C["root"], C>>("motive/" + chart.name)
}
type Input<I> = I extends Schema.Constraint ? I["Type"] : undefined
type Addresses<A extends readonly unknown[]> = { [K in keyof A]: Ev.Name<Ev.Leaves<A[K]>> }
type Outside<R extends Ref, A> = (A extends readonly unknown[] ? Distinct<Addresses<A>> : unknown) &
  IfBad<Exclude<Ev.Name<Ev.Leaves<A>>, Ev.Name<Listened<R>>>, "AcceptedEventMustBelongToChart"> &
  IfBad<
    Extract<
      Ev.Name<Ev.Leaves<A>>,
      Ev.Name<Extract<Listened<R>, Ev.Address<Ev.SchemaEvent, string, "private">>>
    >,
    "InternalEventCannotBeAccepted"
  >
type SeedFor<N, D> = N extends Top.Row ? (D extends N["fact"]["data"] ? N["path"] : never) : never
type SeedPath<T extends Top.Table, D> = D extends { readonly _tag: infer K extends string }
  ? SeedFor<T["tag"][K & keyof T["tag"]], D>
  : never
export type SeedsTuple = readonly [] | NonEmpty<object>
type CheckSeeds<
  T extends Top.Table,
  Seeds extends readonly unknown[],
  Seen = never,
> = number extends Seeds["length"]
  ? Problem<"SeedTupleMustBeFixed">
  : Seeds extends readonly [infer H, ...infer Tail]
    ? [SeedPath<T, H>] extends [never]
      ? Problem<"SeedMustBelongToChart", H>
      : [SeedPath<T, H>] extends [Seen]
        ? Problem<"DuplicateSeed", SeedPath<T, H>>
        : [SeedPath<T, H>] extends [Top.Birth<T>]
          ? CheckSeeds<T, Tail, Seen | SeedPath<T, H>>
          : Problem<"SeedMustBeInitiallyEntered", SeedPath<T, H>>
    : IfBad<Exclude<Top.RequiredPaths<T, Top.Birth<T>>, Seen>, "InitiallyEnteredStatesNeedSeeds">
export type RootCheck<R extends Ref> = (State.Meta<R>["kind"] extends "History"
  ? Problem<"HistoryCannotBeRoot">
  : unknown) &
  Top.Mounts<Top.Layout<R>> &
  Top.Geometry<Top.Layout<R>> &
  Work.Coverage<R>
type Initializer<R extends Ref, I, Seeds extends readonly object[]> = (args: {
  readonly input: Input<I>
  readonly instanceId: string
}) => Seeds & NoInfer<CheckSeeds<Top.Layout<R>, Seeds>>
type RequiredInit<R extends Ref> = Top.RequiredPaths<Top.Layout<R>, Top.Birth<Top.Layout<R>>>
export type InitOptions<R extends Ref, I, Seeds extends readonly object[]> = [I] extends [undefined]
  ? [RequiredInit<R>] extends [never]
    ? []
    : [options: Problem<"InitRequiresInput">]
  : [RequiredInit<R>] extends [never]
    ? [options?: { readonly init?: Initializer<R, I, Seeds> }]
    : [options: { readonly init: Initializer<R, I, Seeds> }]
type Options<
  R extends Ref,
  A extends Ev.Vocabulary,
  I extends Schema.Constraint | undefined,
  Seeds extends readonly object[],
> = {
  readonly accepts?: A & NoInfer<Outside<R, A>>
  readonly input?: I
  readonly init?: Initializer<R, I, Seeds> &
    NoInfer<[I] extends [undefined] ? Problem<"InitRequiresInput"> : unknown>
} & ([RequiredInit<R>] extends [never]
  ? unknown
  : { readonly init: Initializer<R, I, Seeds>; readonly input: Schema.Constraint })
export interface RuntimeOptions {
  readonly init?: (args: { readonly input: unknown; readonly instanceId: string }) => readonly object[]
}
export type ResultSpec<R extends Ref, A extends Ev.Event, I> = {
  readonly name: State.Tag<R>
  readonly accepts: readonly A[]
  readonly emits: readonly Emitted<R>[]
  readonly output: Output<R>
  readonly error: Boundary<R>
} & Work.ResourceSpec<R> &
  ([I] extends [Schema.Constraint] ? { readonly input: I } : {})
export type AssembledStatechart<
  R extends Ref,
  A extends Ev.Event = never,
  I extends Schema.Constraint | undefined = undefined,
> = Chart<R, A, I> & Child.Site<ResultSpec<R, A, I>>
export type AnyStatechart = Declaration.Chart
export type ChartOf<R extends Ref, A extends readonly Ev.Event[] = readonly []> = AssembledStatechart<
  R,
  A[number]
>
export interface Make {
  <
    R extends Ref,
    const A extends Ev.Vocabulary = readonly [],
    const I extends Schema.Constraint | undefined = undefined,
    const Seeds extends SeedsTuple = SeedsTuple,
  >(
    root: R & NoInfer<RootCheck<R>>,
    ...options: [RequiredInit<R>] extends [never]
      ? [options?: Options<R, A, I, Seeds>]
      : [options: Options<R, A, I, Seeds>]
  ): AssembledStatechart<R, Ev.Leaves<A>, I>
}
/** Assemble and check a chart, as in `Statechart.make(Ticket, { accepts: [Assign] })`.
 * List every public command in `accepts`. Omit it to keep all listeners private. */
export const make = ((root: unknown, options?: unknown): unknown => {
  if (!State.isClass(root)) return fail("StateConstructorRequired")
  const events = isRecord(options) && options.accepts !== undefined ? Ev.vocabulary(options.accepts) : []
  const input = isRecord(options) && Schema.isSchema(options.input) ? options.input : undefined
  return assemble(root, events, input, isRecord(options) ? options : undefined)
}) as Make

type Inferred<R extends Ref> = Extract<Listened<R>, Ev.Address<Ev.SchemaEvent, string, "public">>
export function infer<R extends Ref>(
  root: R & NoInfer<RootCheck<R> & CheckSeeds<Top.Layout<R>, readonly []>>,
): AssembledStatechart<R, Inferred<R>>
export function infer(root: unknown): unknown {
  if (!State.isClass(root)) return fail("StateConstructorRequired")
  return assemble(root, [], undefined, undefined, true)
}
export function assemble(
  root: Ref,
  declared: readonly Ev.Event[],
  input?: Schema.Constraint,
  options?: RuntimeOptions,
  inferEvents = false,
  contractSpec?: Child.Spec,
  slots?: Record<string, unknown>,
) {
  if (options?.init && !input) fail("InitRequiresInput")
  const accepts = [...declared]
  const privateEvents = new Set<string>()
  const publications = new Map<string, Ev.Event>()
  const raised: Ev.Event[] = []
  const sent: Ev.Event[] = []
  const layers = new Map<Ref, ScopedExtension[]>()
  const publicEvents = new Set<string>()
  const definitions = new Map<string, Ev.SchemaEvent>()
  function record(event: Ev.Event) {
    const name = Ev.name(event)
    const schema = Ev.address(event).schema
    const existing = definitions.get(name)
    if (existing && existing !== schema) fail("EventAddressConflict", name)
    definitions.set(name, schema)
    return name
  }
  function publish(event: Ev.Event) {
    publications.set(record(event), event)
  }
  const paths = new Map<Ref, string>()
  const kids = new Map<Ref, readonly Ref[]>()
  const parents = new Map<Ref, Ref>()
  const initial: Ref[] = []
  const initials = new Map<Ref, readonly Ref[]>()
  const history = new Map<Ref, Ref>()
  const extensions: Record<string, unknown> = Object.create(null)
  const triggers = new Map<string, Ev.SchemaEvent>()
  const rules: Rules.RecordEdge[] = []
  const tables = new Map<Ref, readonly Rules.RecordEdge[]>()
  const bookmarks = new Map<Ref, { target: Ref; declaration: HistoryDefault.Any }>()
  const placementRoots = new Map<ReadonlyMap<Ref, Ref>, Ref>()
  function visit(s: Ref, path: string) {
    const { tag, kind } = State.definition(s)
    if (paths.has(s)) fail("StateMountsAtMostOnce", `${paths.get(s)} & ${path}`)
    paths.set(s, path)
    const hint = State.initial(s)
    if (hint.length) initials.set(s, hint)
    const placement = Component.details(s)
    if (placement && placement.definition === placement.root) placementRoots.set(placement.refs, s)
    const children = [...State.children(s)]
    const visible = children.filter((c) => State.definition(c).kind !== "History")
    kids.set(s, visible)
    if (kind === "Compound" && (!visible.length || visible[0] !== children[0]))
      fail("CompoundNeedsInitial", tag)
    if (kind === "Parallel" && visible.length < 2) fail("ParallelNeedsRegions", tag)
    if (kind !== "Compound" && kind !== "Parallel" && children.length) fail("LeafHasNoChildren", tag)
    const tags = new Set<string>()
    for (const child of children) {
      const decl = State.definition(child)
      if (tags.has(decl.tag)) fail("SiblingTagsMustBeDistinct", decl.tag)
      tags.add(decl.tag)
      if (kind === "Parallel" && (decl.kind === "Done" || decl.kind === "Error"))
        fail("ParallelNeedsRegions", tag)
      parents.set(child, s)
      visit(child, path ? `${path}.${decl.tag}` : decl.tag)
    }
    if (kind !== "History" && Object.hasOwn(s, "default")) fail("OnlyHistoryCanDeclareDefault", tag)
    if (kind === "History") {
      if (!isRecord(s) || !HistoryDefault.isHistoryDefault(s.default))
        return fail("HistoryNeedsDefault", tag)
      if (s.default.source !== s) fail("WrongHistoryOwner", tag)
      const target: Ref = s.default.target()
      history.set(s, target)
      const declaration = s.default
      bookmarks.set(s, { target, declaration })
      for (const event of declaration.emits) publish(event)
    }
    const offset = rules.length
    const host: Rules.RecordEdge[] = []
    function collect(edge: Rules.RecordEdge) {
      if (edge.extension) {
        let node = extensions
        for (const key of path ? path.split(".") : []) {
          const child = (node[key] ??= Object.create(null))
          if (!isRecord(child)) return fail("ExtensionNameCollision", key)
          node = child
        }
        const name = edge.extension.name
        if (name in node || tags.has(name)) fail("ExtensionNameCollision", name)
        const value = edge.extension.exports
        if (isRecord(value) && Component.RuntimeLayerTypeId in value) {
          const layer = value[Component.RuntimeLayerTypeId]
          if (!isScopedExtension(layer)) return fail("ExtensionRequiresRuntimeLayer", name)
          const list = layers.get(s) ?? []
          list.push(layer)
          layers.set(s, list)
        }
        node[name] = value
      }
      edge.branches.forEach(collect)
    }
    if (isRecord(s) && isRecord(s.rules) && typeof s.rules.build === "function") {
      if (s.rules.source !== s) fail("WrongRulesOwner", tag)
      host.push(...s.rules.build())
      host.forEach(collect)
      rules.push(...host)
    }
    if (placement) {
      const owner = placementRoots.get(placement.refs) ?? fail("MissingPlacement")
      for (const original of placement.declaration()) {
        const edge = Component.rebase(original, placement, owner)
        const shadow = host.find(
          (h) => !h.guarded && namesOf(h.trigger).some((n) => namesOf(edge.trigger).includes(n)),
        )
        if (shadow) fail("HostArmMustNotShadowDefinitionArm", path)
        collect(edge)
        rules.push(edge)
      }
    }
    tables.set(s, Object.freeze(rules.slice(offset)))
  }
  function namesOf(trigger: Ev.Triggers | undefined): string[] {
    if (!trigger) return []
    return (isMany(trigger) ? trigger : [trigger]).flatMap((e) => ("channel" in e ? [] : [Ev.name(e)]))
  }
  if (State.definition(root).kind === "History") fail("HistoryCannotBeRoot")
  visit(root, "")
  const mounted = (r: unknown): Ref => {
    if (!State.isClass(r) || !paths.has(r)) return fail("ReferenceMustBelongToChart")
    return r
  }
  function chain(s: Ref) {
    const line: Ref[] = []
    for (let current: Ref | undefined = mounted(s); current; current = parents.get(current))
      line.unshift(current)
    return line
  }
  function validateTargets(goals: readonly Ref[]) {
    const paths = goals.map(chain)
    if (goals.length > 1 && goals.some((g) => State.definition(g).kind === "History"))
      fail("TargetsMustBeOrthogonal")
    for (const [index, path] of paths.entries()) {
      for (const other of paths.slice(index + 1)) {
        const common = path.findLast((s) => other.includes(s))
        if (
          !common ||
          common === path.at(-1) ||
          common === other.at(-1) ||
          State.definition(common).kind !== "Parallel"
        )
          fail("TargetsMustBeOrthogonal")
      }
    }
  }
  for (const [owner, goals] of initials) {
    validateTargets(goals)
    if (State.definition(owner).kind !== "Compound") fail("OnlyCompoundTakesInitial")
    for (const goal of goals) {
      if (
        goal === owner ||
        !chain(goal).includes(owner) ||
        parents.get(goal) === owner ||
        State.definition(goal).kind === "History"
      )
        fail("InitialMustBeDeepDescendant", State.definition(owner).tag)
    }
  }
  for (const [bookmark, target] of history) {
    const owner = parents.get(bookmark)
    if (
      !owner ||
      !chain(target).includes(owner) ||
      target === owner ||
      State.definition(target).kind === "History"
    )
      fail("HistoryTargetMustBeRealDescendant", State.definition(bookmark).tag)
  }
  function enter(state: Ref, goals: readonly Ref[]) {
    initial.push(state)
    const children = kids.get(state) ?? []
    const requested = goals.filter((g) => g !== state)
    const targets = requested.length ? requested : (initials.get(state) ?? [])
    for (const c of children) {
      const through = targets.filter((t) => chain(t).includes(c))
      if (
        State.definition(state).kind === "Parallel" ||
        through.length ||
        (!targets.length && c === children[0])
      )
        enter(c, through)
    }
  }
  enter(root, [])
  function isMany(e: Ev.Triggers): e is NonEmpty<Ev.Trigger> & Ev.Triggers {
    return Array.isArray(e)
  }
  const inferredSlots: Record<string, Resource.Slot> = Object.create(null)
  function expose(slot: Resource.Slot) {
    if (!Resource.isSlot(slot)) return fail("InvalidResourceSlot")
    const existing = inferredSlots[slot.name]
    if (existing && existing.source !== slot.source) fail("SlotRequiresMatchingResource", slot.name)
    inferredSlots[slot.name] ??= slot
  }
  function check(edge: Rules.RecordEdge) {
    if (edge.mounted) {
      for (const slot of edge.mounted.slots) expose(slot)
      for (const [, binding] of edge.mounted.bindings) if (binding.kind === "Slot") expose(binding)
    }
    const { trigger, target } = edge
    if (target) validateTargets(State.isClass(target) ? [target] : target)
    // A matching result shape does not establish that a constructor is under the pinned region.
    for (const pattern of edge.patterns) {
      if (!trigger || !("channel" in trigger) || trigger.channel !== "State" || trigger.kind !== "Done")
        return fail("StateDonePatternRequired")
      const parallel = mounted(trigger.source)
      if (State.definition(parallel).kind !== "Parallel" || !pattern.length)
        fail("StateDonePatternRequired")
      const seen = new Set<Ref>()
      for (const claim of pattern) {
        const end = mounted(State.isClass(claim) ? claim : claim[1])
        const region = State.isClass(claim) ? parents.get(end) : mounted(claim[0])
        const kind = State.definition(end).kind
        if (
          !region ||
          parents.get(end) !== region ||
          parents.get(region) !== parallel ||
          (kind !== "Done" && kind !== "Error")
        )
          return fail("OutcomeMustBelongToRegion", State.definition(end).tag)
        if (seen.has(region)) fail("RegionClaimedTwice", State.definition(region).tag)
        seen.add(region)
      }
    }
    if (Array.isArray(edge.producer)) for (const [ref] of edge.producer) mounted(ref)
    for (const action of edge.actions) {
      if (action.kind === "update") mounted(action.ref)
      if (action.kind === "emit") publish(action.ref as Ev.Event)
      if (action.kind === "raise") raised.push(action.ref as Ev.Event)
    }
    if (edge.mounted?.unit.kind === "Activity") {
      const def = edge.mounted.unit.spec
      const prefix = edge.mounted.prefix ?? ""
      for (const e of def.emits ?? []) publish(Ev.place(e, prefix))
      for (const e of def.sends ?? []) sent.push(Ev.place(e, prefix))
    }
    for (const arm of edge.branches) check(arm)
    if (!trigger) return
    const all: readonly Ev.Trigger[] = isMany(trigger) ? trigger : [trigger]
    for (const e of all) {
      if ("channel" in e) {
        if (e.channel === "State") {
          if (!State.isCompletion(e)) fail("InvalidStateCompletion")
          if (mounted(e.source) === root) fail("RootCompletionBelongsToChart")
        } else if ("scope" in e) {
          if (!State.isDefectScope(e)) return fail("InvalidDefectScope")
          mounted(e.scope)
        }
        continue
      }
      if (State.isClass(e)) fail("StateCannotBeEvent")
      const name = record(e),
        schema = Ev.address(e).schema
      if (Ev.address(e).language === "public") publicEvents.add(name)
      if (Ev.address(e).language === "private") privateEvents.add(name)
      if (inferEvents && Ev.address(e).language === "public" && !triggers.has(name)) accepts.push(e)
      triggers.set(name, schema)
    }
  }
  for (const rule of rules) check(rule)
  function expanded(rows: readonly Rules.RecordEdge[]): Rules.RecordEdge[] {
    return rows.flatMap((edge) => (edge.phase === "extension" ? expanded(edge.branches) : [edge]))
  }
  for (const [s, rows] of tables) {
    const list = expanded(rows)
    const complements = list.filter((edge) => edge.complement)
    if (complements.length > 1) fail("OneUnionPerTransitionList", paths.get(s))
    const c = complements[0]?.complement
    if (!c) continue
    const alphabet = new Set(c.all.map(record))
    for (const key of triggers.keys()) if (!alphabet.has(key)) fail("UnionMustCoverAlphabet", key)
    const siblings = new Set(list.filter((e) => !e.complement).flatMap((e) => namesOf(e.trigger)))
    const excluded = new Set(c.excluded.map(Ev.name))
    for (const key of new Set([...siblings, ...excluded]))
      if (siblings.has(key) !== excluded.has(key)) fail("UnionExclusionsMustMatchSiblings", key)
  }
  for (const event of raised) {
    const name = record(event)
    if (!triggers.has(name)) fail("RaisedEventNeedsListener", name)
  }
  for (const event of sent) {
    const name = record(event)
    if (!triggers.has(name)) fail("ActivitySendNeedsListener", name)
  }
  const names = new Set<string>()
  for (const e of accepts) {
    const name = Ev.name(e)
    if (privateEvents.has(name)) fail("InternalEventCannotBeAccepted", name)
    if (triggers.get(name) !== Ev.address(e).schema) fail("AcceptedEventMustBelongToChart", name)
    if (names.has(name)) fail("DuplicateAcceptedEvent", name)
    names.add(name)
  }
  // visit collects extension edges after descendants. Paths preserve preorder.
  const installation = [...paths.keys()].flatMap((ref) => layers.get(ref) ?? [])
  const published = Object.freeze([...publications.values()])
  const actual = Declaration.contract(root, kids, input, accepts, published)
  const boundaryError = Declaration.boundary(actual.error, kids, rules)
  const output = actual.output,
    error = actual.error,
    defectFailure = Schema.Defect()
  const result = Snapshot.make(output, error, boundaryError, defectFailure)
  const original = contractSpec ?? { ...actual, error: boundaryError }
  function bind(name: string) {
    let assembled: Declaration.Chart
    function at(s: Ref, condition?: Guard.Structural) {
      mounted(s)
      if (State.definition(s).kind === "History") fail("HistoryCannotBeActive")
      return Selections.at(() => assembled, root, s, condition)
    }
    if (!valid(name, 139)) fail("InvalidStatechartIdentity", name)
    const registration = (handlers: object = {}, settings?: Engine.RegistrationOptions) =>
      Runtime.captureRegistration(assembled, handlers, settings)
    const register = (handlers?: object, settings?: Engine.RegistrationOptions) =>
      Effect.flatMap(Engine.StatechartEngine, (engine) =>
        Effect.flatMap(registration(handlers, settings), (descriptor) => engine.register(descriptor)),
      )
    function initialize(input: unknown, instanceId = "example") {
      const seeds = options?.init?.({ input, instanceId }) ?? []
      const supplied = new Map<Ref, object>()
      for (const value of seeds) {
        const state = mounted(value.constructor)
        if (!initial.includes(state)) fail("SeedMustBeInitiallyEntered")
        if (supplied.has(state)) fail("DuplicateSeed")
        supplied.set(state, value)
      }
      return initial.map((state) => {
        if (!(state instanceof Function)) return fail("StateConstructorRequired")
        return supplied.get(state) ?? Reflect.construct(state, [])
      })
    }
    // Expose .using and forwarded slots immediately, but defer resolution of
    // unqualified uses to the compiled provider table. A forward declaration
    // supplies its own exact interface and never needs to traverse a cycle.
    let publicUses: Child.Member | undefined
    function inferred(): Child.Member {
      if (publicUses) return publicUses
      const groups = new Map<string | undefined, Map<string, Resource.AnyMarker>>()
      for (const u of compile(assembled).requirements) {
        const group = groups.get(u.slot) ?? new Map<string, Resource.AnyMarker>()
        group.set(JSON.stringify([u.source.tag, u.direction]), Resource.requirement(u.source, u.direction))
        groups.set(u.slot, group)
      }
      const declarations = Object.values(inferredSlots).map((slot) => {
        const [first, ...rest] = groups.get(slot.name)?.values() ?? []
        if (!first) return fail("InvalidResourceSlot", slot.name)
        const resources: NonEmpty<Resource.AnyMarker> = [first, ...rest]
        return Object.freeze({ slot, resources: Object.freeze(resources) })
      })
      publicUses = {
        ...original,
        resources: Object.freeze([...(groups.get(undefined)?.values() ?? [])]),
        slots: Object.freeze(declarations),
      }
      return publicUses
    }
    const spec = Object.freeze(
      contractSpec
        ? { ...original, name }
        : {
            ...original,
            name,
            get resources() {
              return inferred().resources ?? []
            },
            get slots() {
              return inferred().slots ?? []
            },
          },
    )
    const chart = Object.assign(Child.create(spec, slots ?? inferredSlots), Pipeable.Prototype, {
      output,
      error,
      boundaryError,
      defectFailure,
      result,
      name,
      accepts: Object.freeze(accepts),
      publicEvents,
      published,
      input,
      paths,
      initial,
      extensions,
      at,
      when: (g: Guard.Structural) => {
        perspective(compile(assembled), g)
        return at(root, g)
      },
      ...at(root),
      initialize,
      restore: (input: Migration.RestoreInput<Ref>) => Migration.restore(assembled, input),
      client: Effect.suspend(() => Clients.forChart(assembled)),
      resource: (site: import("./Resource.js").Site) => Ledger.handle(assembled, site),
      registration,
      register,
      toLayer: (handlers?: object, settings?: Engine.RegistrationOptions) =>
        Layer.effect(registered(assembled))(
          Effect.gen(function* () {
            for (const layer of installation) yield* Layer.build(layer)
            yield* Effect.orDie(register(handlers, settings))
            return { root, chart: assembled }
          }),
        ),
    })
    for (const [key, token] of Object.entries(slots ?? inferredSlots))
      if (Reflect.get(chart, key) !== token || key === "resourceRequirements")
        fail("ReservedContractSlot", key)
    Object.defineProperty(chart, "resourceRequirements", { get: () => compile(assembled).requirements })
    assembled = chart
    bindings.set(chart, bind)
    const captured = Declaration.capture(Object.freeze(chart), {
      init: options?.init,
      children: kids,
      parents,
      initials,
      history: bookmarks,
      rules: tables,
      roots: placementRoots,
    })
    validateChart(captured)
    return captured
  }
  return bind(State.definition(root).tag)
}
const bindings = new WeakMap<Declaration.Chart, (name: string) => Declaration.Chart>()
type WithName<B extends Child.Spec, N extends string> = {
  readonly [K in keyof B]: K extends "name" ? N : B[K]
}
export type Named<R extends Ref, B extends Child.Spec, N extends string> = Chart<
  R,
  Child.Accepted<B>,
  Child.Input<B>,
  N
> &
  Child.Site<Extract<WithName<B, N>, Child.Spec>>
type Subject<R extends Ref, B extends Child.Spec> = {
  readonly root: R
  readonly spec: B
  readonly paths: ReadonlyMap<Ref, string>
}
// Infer the new name from the label before comparing any of the chart's
// recursively typed rule and client methods.
const renamed: unique symbol = Symbol("Statechart.named")
interface RenameLabel<N extends string> {
  readonly [renamed]: N
}
export interface Rename<N extends string> extends RenameLabel<N> {
  <R extends Ref, B extends Child.Spec>(chart: Subject<R, B>): Named<R, B, N>
}
export function named<const N extends string>(name: N): Rename<N>
export function named<R extends Ref, B extends Child.Spec, const N extends string>(
  chart: Subject<R, B>,
  name: N,
): Named<R, B, N>
export function named(first: unknown, second?: string): unknown {
  if (typeof first === "string")
    return Object.assign((chart: Declaration.Chart) => rename(chart, first), { [renamed]: first })
  return rename(first, second)
}
function rename(first: unknown, second?: string) {
  if (!Declaration.isChart(first)) return fail("InvalidRegistrable")
  if (typeof second !== "string" || !valid(second, 139)) return fail("InvalidStatechartIdentity")
  if (first.name === second) return first
  if (first.spec.recursive) return fail("NamedRecursiveChartRequiresGroupRebinding")
  return bindings.get(first)!(second)
}
export { isChart as isStatechart } from "./Declaration.js"
