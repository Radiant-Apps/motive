import * as HistoryDefault from "./HistoryDefault.js"
import * as Event from "./Event.js"
import * as Namespace from "./Namespace.js"
import * as State from "./State.js"
import * as Resource from "./Resource.js"
import * as Occurrence from "./Occurrence.js"
import type * as Child from "./Child.js"
import type * as Work from "./Work.js"
import type * as States from "./States.js"
import type * as Rules from "./Rules.js"
import { fail, isRecord } from "./Types.js"

export const RuntimeLayerTypeId: unique symbol = Symbol.for("@radiantops/motive/Component/RuntimeLayer")
export const PlacementTypeId: unique symbol = Symbol.for("@radiantops/motive/Placement")
export declare const InstanceTypeId: unique symbol
type Ref = State.Ref
type M<S extends Ref> = State.Meta<S>
type EventsOf<U> = U extends Rules.AnyUse
  ? Extract<U["listens"] | U["emits"] | Work.Sends<U["work"]> | Work.Emits<U["work"]>, Event.Relative>
  : never
type Local<S> = S extends { readonly events: object }
  ? never
  : EventsOf<Rules.Declared<S>> | Local<State.ExecutableOf<S>>
type Tree<U extends Event.Relative, P extends string> = Event.Tree<{
  readonly [E in U as Event.Name<E>]: Event.Placed<E, P>
}>
type Nested<M, P extends string> = M extends Event.Relative
  ? Event.Placed<M, P>
  : { readonly [K in keyof M]: Nested<M[K], P> }
type PlacedWork<M, P extends string> = M extends { readonly raised: infer E }
  ? { readonly raised: Event.Placed<E, P> }
  : M extends Work.AnyMount
    ? Work.Mount<M["unit"], M["slots"], M["bindings"], M["narrowed"], M["retry"], `${P}${M["prefix"]}`>
    : M extends Work.FamilyRead
      ? {
          readonly read: {
            readonly family: M["read"]["family"]
            // Only an explicit address moves with its placement. A short
            // name is resolved from the rule's owner in the assembled chart.
            readonly placement: M["read"]["placement"] extends "" ? "" : `${P}${M["read"]["placement"]}`
          }
          readonly proof: M["proof"]
          readonly placedAt: M extends { placedAt: infer N extends string } ? `${P}${N}` : Trim<P>
        }
      : M
type Trim<P extends string> = P extends `${infer N}/` ? N : P
type PlacedListener<E, P extends string> =
  E extends State.Completion<infer R, infer K>
    ? State.Completion<R, K> & {
        readonly placedAt: E extends { placedAt: infer N extends string } ? `${P}${N}` : Trim<P>
      }
    : Event.Placed<E, P>
type PlacedUse<U, P extends string> = U extends Rules.AnyUse
  ? Rules.Use<
      PlacedListener<U["listens"], P>,
      Event.Placed<U["emits"], P>,
      PlacedWork<U["work"], P>,
      U["extension"],
      U["total"]
    >
  : never
// The template already contains the inner declarations, qualified at each
// previous placement. Only prepend the new outer name when rebasing them.
type Outer<P extends string> = P extends `${infer Head}/${string}` ? Head : P
export type OriginUse<S> = S extends { readonly [PlacementTypeId]: Placement<infer D, infer P> }
  ? PlacedUse<Rules.Declared<D>, `${Outer<P>}/`>
  : never
/** Keep the symbol behind a named type when a consumer exports a nested placement. */
export interface PlacementPrefix<P extends string> {
  readonly [PlacementTypeId]: { readonly prefix: P }
}
type Prefix<D, P extends string> = D extends PlacementPrefix<infer Inner> ? `${P}/${Inner}` : P
export interface Placement<D extends Ref, P extends string> {
  readonly definition: D
  readonly prefix: P
}
export interface AtPlacement<P extends string> {
  readonly [InstanceTypeId]: P
}
type Children<C extends readonly Ref[], P extends string> = {
  readonly [K in keyof C]: Node<C[K], P>
}
type InitialOf<D> = D extends { readonly states: States.List<readonly Ref[], infer I> } ? I : undefined
type Remap<I, P extends string> = I extends Ref
  ? Node<I, P>
  : I extends readonly Ref[]
    ? Children<I, P>
    : undefined
type InitialTemplate<I> = I extends Ref ? Describe<I> : I extends readonly Ref[] ? Templates<I> : undefined
type Mounts<D> = Extract<Rules.Declared<D>["work"], Work.AnyMount>
type ByName<U, Kind, P extends string = never, Rows extends Work.AnyMount = never> = {
  readonly [
    V in Extract<U, { readonly kind: Kind; readonly name: string }> as V["name"]
  ]: (V extends Child.Reference<infer B, infer N, infer M> ? Child.Named<B, N, M> : V) &
    (V extends { mode: "batch" | "each" }
      ? { readonly [Occurrence.Placement]: Trim<`${P}/${Extract<Rows, { unit: V }>["prefix"]}`> }
      : {})
}
export interface Occurrences<D, P extends string = ""> {
  readonly timers: ByName<Mounts<D>["unit"], "Timer", P, Mounts<D>>
  readonly activities: ByName<Mounts<D>["unit"], "Activity", P, Mounts<D>>
  readonly children: ByName<Mounts<D>["unit"], "Child", P, Mounts<D>>
  readonly resources: ByName<Extract<Rules.Declared<D>["work"], Work.Provider>["provider"], "Provider">
}
type Descendants<D extends Ref, P extends string> = Occurrences<D, P> &
  (State.ChildTupleOf<D> extends readonly []
    ? {}
    : {
        readonly states: States.List<Children<State.ChildTupleOf<D>, P>, Remap<InitialOf<D>, P>>
        readonly [State.VisibleChildrenTypeId]: Children<State.VisibleChildTupleOf<D>, P>
      }) & {
    readonly [C in State.ChildUnionOf<D> as State.Tag<C>]: Node<C, P>
  }
/** Where a state below the root of a component is in the whole chart, as in `Side/Nested`. */
type Scope<D extends Ref, P extends string> = M<D>["scope"] extends "" ? P : `${P}/${M<D>["scope"]}`
/** The data of a state without the mark of its place in the component inside, because its new place replaces that. */
type Data<D extends Ref> = M<D>["scope"] extends ""
  ? State.DataOf<D>
  : State.DataOf<D> extends (infer Own) & AtPlacement<M<D>["scope"]>
    ? Own
    : never
export type Node<D extends Ref, P extends string> = State.Class<
  Data<D> & AtPlacement<Scope<D, P>>,
  M<D>["kind"],
  State.Tag<D>,
  M<D>["fields"],
  M<D>["identity"],
  Scope<D, P>,
  M<D>["result"],
  M<D>["identity"] & AtPlacement<Scope<D, P>>
> &
  Descendants<D, P> & { readonly [PlacementTypeId]: Placement<D, Prefix<D, P>> } & (D extends {
    readonly events: infer E
  }
    ? { readonly events: Nested<E, `${P}/`> }
    : {})
export type Placed<D extends Ref, Self, T extends string> = State.Class<
  Self,
  M<D>["kind"],
  T,
  M<D>["fields"],
  M<D>["identity"],
  "",
  M<D>["result"],
  M<D>["identity"] & Omit<State.DataOf<D>, "_tag" | keyof M<D>["fields"]>
> &
  Descendants<D, T> & {
    readonly events: Tree<Local<D>, `${T}/`>
    readonly [PlacementTypeId]: Placement<D, Prefix<D, T>>
  }
export interface Definition<D extends Ref> {
  readonly root: D
  as<Self = never>(): <const T extends string>(
    tag: State.AuthoredTag<T>,
  ) => [Self] extends [never] ? State.MissingSelf<"Component.as"> : Placed<D, Self, T>
}
type LocalRefs<E extends Namespace.SetOf, P extends string> = {
  readonly [S in Namespace.UnionOf<E> as Event.Tag<S>]: Event.Relative<S, P>
}
export interface Context {
  namespace<const E extends Namespace.SetOf>(this: void, events: E): LocalRefs<E, "">
  namespace<const P extends string | readonly [string, ...string[]], const E extends Namespace.SetOf>(
    this: void,
    path: Namespace.Checked<P>,
    events: E,
  ): LocalRefs<E, Namespace.Path<P>>
}
interface RuntimePlacement {
  readonly definition: Ref
  readonly prefix: string
  readonly outer: string
  readonly refs: ReadonlyMap<Ref, Ref>
  readonly base: Ref
  readonly root: Ref
  readonly declaration: () => readonly Rules.RecordEdge[]
  readonly exact: (site: object) => object | undefined
  readonly local: (state: Ref) => Ref | undefined
  readonly events?: { readonly vocabulary: readonly Event.Event[]; readonly prefix: string }
}
export function details(s: Ref): RuntimePlacement | undefined {
  if (!isRecord(s)) return undefined
  return s[PlacementTypeId] as RuntimePlacement | undefined
}
/** The uses of components around a state, outermost first. */
export function usesAround(state: Ref): readonly RuntimePlacement[] {
  const uses: RuntimePlacement[] = []
  for (let use = details(state); use; use = details(use.definition)) uses.push(use)
  return uses
}
/** The uses whose components declare this work in the state. If a chart or an outer component adds work to a use, the
 * work belongs to the chart or to that component. */
export function usesOfWork(state: Ref, site: object): readonly RuntimePlacement[] {
  return usesAround(state).filter((use) => use.exact(site))
}
/** Whether two states or two pieces of work are in the same uses, or in the same outer ones down to `depth`. */
export function sameUses(
  a: readonly RuntimePlacement[],
  b: readonly RuntimePlacement[],
  depth = Math.max(a.length, b.length),
) {
  return a.slice(0, depth).every((use, i) => use.refs === b[i]?.refs) && a.length >= depth
}
export interface Template<
  M extends State.Fact,
  C extends readonly Ref[],
  V extends readonly Ref[],
  U extends Rules.AnyUse,
  I = undefined,
> extends State.Ref<M> {
  readonly states: States.List<C, I>
  readonly [State.VisibleChildrenTypeId]: V
  readonly rules: Rules.TableDeclaration<U>
}
type Templates<C extends readonly Ref[]> = C extends readonly []
  ? readonly []
  : { readonly [K in keyof C]: Describe<C[K]> }
export type Describe<D extends Ref> =
  D extends State.Ref<infer Facts>
    ? Template<
        Facts,
        Templates<State.ChildTupleOf<D>>,
        Templates<State.VisibleChildTupleOf<D>>,
        Rules.Declared<D> | OriginUse<D>,
        InitialTemplate<InitialOf<D>>
      > &
        (D extends PlacementPrefix<infer P> ? PlacementPrefix<P> : {}) &
        (D extends { readonly events: infer E } ? { readonly events: E } : {})
    : never
/** Return the root of a reusable subtree. Give each placement its own name with `.as()`.
 *
 * ```ts
 * const Review = Component.make(() => {
 *   class Review extends State.Atomic<Review>()("Review") {}
 *   return Review
 * })
 * class Legal extends Review.as<Legal>()("Legal") {}
 * ```
 */
export function make<D extends Ref>(body: (context: Context) => D): Definition<Describe<D>>
export function make(body: (context: Context) => Ref): unknown {
  const events: Event.Event[] = []
  function namespace<const E extends Namespace.SetOf>(events: E): LocalRefs<E, "">
  function namespace<
    const P extends string | readonly [string, ...string[]],
    const E extends Namespace.SetOf,
  >(path: Namespace.Checked<P>, events: E): LocalRefs<E, Namespace.Path<P>>
  function namespace(
    pathOrEvents: Namespace.SetOf | string | readonly string[],
    set?: Namespace.SetOf,
  ): unknown {
    const path = set ? Namespace.prefixOf(pathOrEvents as string | readonly string[]) : ""
    const manifest = Event.manifest(Namespace.eventMembers(set ?? (pathOrEvents as Namespace.SetOf)), path)
    const out: Record<string, Event.Relative> = Object.create(null)
    for (const [name, ref] of Object.entries(manifest)) {
      const local: Event.Relative = Object.freeze({ ...ref, language: "explicit", relative: true })
      out[name] = local
      events.push(local)
    }
    return Object.freeze(out)
  }
  const root = body({ namespace })
  return {
    root,
    as: () => (prefix: string) => {
      const refs = new Map<Ref, Ref>()
      const nestedRoots = new Map<ReadonlyMap<Ref, Ref>, Ref>()
      let ready = false,
        building = false
      function discover() {
        if (ready || building) return
        building = true
        try {
          // The root is the only previously exposed object. Publish children
          // only after the complete (possibly forward-referencing) walk.
          installChildren(root, base)
          ready = true
        } finally {
          if (!ready) {
            nestedRoots.clear()
            refs.clear()
            refs.set(root, base)
          }
          building = false
        }
      }
      function place(definition: Ref, isRoot: boolean): Ref {
        if (refs.has(definition)) fail("StateMountsAtMostOnce", prefix)
        const origin = State.definition(definition)
        const tag = isRoot ? prefix : origin.tag
        const nested = details(definition)
        if (nested && nested.definition === nested.root) nestedRoots.set(nested.refs, definition)
        const scope = isRoot ? "" : origin.scope ? prefix + "/" + origin.scope : prefix
        const base = State.declare(
          { ...origin, origin: definition, tag, scope },
          isRoot ? discover : undefined,
        )
        if (isRecord(definition) && isRecord(definition.prototype)) {
          for (const key of Reflect.ownKeys(definition.prototype)) {
            if (key === "constructor") continue
            const property = Object.getOwnPropertyDescriptor(definition.prototype, key)
            if (property) Object.defineProperty(base.prototype, key, property)
          }
        }
        if (!State.isClass(base)) return fail("StateConstructorRequired")
        refs.set(definition, base)
        const exact = new Map<object, object>()
        const groups = {
          timers: Object.create(null) as Record<string, object>,
          activities: Object.create(null) as Record<string, object>,
          children: Object.create(null) as Record<string, object>,
          resources: Object.create(null) as Record<string, object>,
        }
        function expose(edge: Rules.RecordEdge) {
          if (edge.phase === "extension") edge.branches.forEach(expose)
          const unit = edge.mounted?.unit
          if (!unit) return
          const group =
            unit.kind === "Timer"
              ? groups.timers
              : unit.kind === "Activity"
                ? groups.activities
                : unit.kind === "Provider"
                  ? groups.resources
                  : groups.children
          if (Object.hasOwn(group, unit.name)) fail("DuplicateOccurrence", unit.name)
          const value = unit.kind === "Provider" ? Resource.projectSite(unit) : Occurrence.project(unit)
          exact.set(unit, value)
          group[unit.name] = value
        }
        let captured: readonly Rules.RecordEdge[] | undefined
        function declaration(): readonly Rules.RecordEdge[] {
          if (captured) return captured
          const table = isRecord(definition) ? definition.rules : undefined
          const edges: Rules.RecordEdge[] =
            isRecord(table) && typeof table.build === "function" ? [...table.build()] : []
          if (nested) {
            const owner = nestedRoots.get(nested.refs) ?? fail("MissingPlacement")
            for (const edge of nested.declaration()) edges.push(rebase(edge, nested, owner))
          }
          edges.forEach(expose)
          for (const group of Object.values(groups)) Object.freeze(group)
          captured = Object.freeze([...edges])
          return captured
        }
        for (const [key, group] of Object.entries(groups))
          Object.defineProperty(base, key, {
            get() {
              declaration()
              return group
            },
          })
        const vocabulary = isRoot ? events : nested?.events?.vocabulary
        const route = prefix + "/" + (nested?.events?.prefix ?? "")
        if (vocabulary) Object.defineProperty(base, "events", { value: eventTree(vocabulary, route) })
        const data: RuntimePlacement = {
          ...(vocabulary && { events: { vocabulary, prefix: route } }),
          local(r) {
            const direct = refs.get(r)
            if (direct || !nested) return direct
            const resolved = r === nested.root ? nestedRoots.get(nested.refs) : nested.local(r)
            return resolved && refs.get(resolved)
          },
          definition,
          prefix: nested ? prefix + "/" + nested.prefix : prefix,
          outer: prefix,
          refs,
          base,
          root,
          declaration,
          exact: (site: object) => exact.get(site),
        }
        Object.defineProperty(base, PlacementTypeId, { value: data })
        if (
          origin.kind === "History" &&
          isRecord(definition) &&
          HistoryDefault.isHistoryDefault(definition.default)
        ) {
          const declaration = definition.default
          const qualify = (e: Event.Event) => Event.place(e, prefix + "/")
          Object.defineProperty(base, "depth", { value: definition.depth })
          Object.defineProperty(base, "default", {
            value: HistoryDefault.register({
              ...declaration,
              source: base,
              emits: Object.freeze(declaration.emits.map(qualify)),
              actions: Object.freeze(
                declaration.actions.map((a) =>
                  a.kind === "emit" ? Object.freeze({ ...a, ref: qualify(a.ref as Event.Event) }) : a,
                ),
              ),
              target: () =>
                typeof declaration.target === "function" ? refs.get(declaration.target()) : undefined,
            }),
          })
        }
        if (!isRoot) installChildren(definition, base)
        return base
      }
      function installChildren(definition: Ref, base: Ref) {
        const tag = State.definition(definition).tag
        const children = State.children(definition)
        if (children.length) {
          const placed = Object.freeze(children.map((child) => place(child, false)))
          const hints = State.initial(definition)
          const goals = hints.map((goal) => refs.get(goal) ?? fail("InitialMustBeDeepDescendant", tag))
          const properties: PropertyDescriptorMap = Object.create(null)
          properties.states = {
            value: Object.freeze({
              build: () => placed,
              ...(goals.length ? { initial: () => (goals.length === 1 ? goals[0] : goals) } : {}),
            }),
          }
          const shown = isRecord(definition) ? definition[State.VisibleChildrenTypeId] : undefined
          for (const child of children) {
            if (Array.isArray(shown) && !shown.includes(child)) continue
            const name = State.definition(child).tag
            if (name in base || ["events", "children", "resources", "timers", "activities"].includes(name))
              fail("ReservedPlacementMember", name)
            if (name in properties) fail("SiblingTagsMustBeDistinct", name)
            properties[name] = { value: refs.get(child) }
          }
          Object.defineProperties(base, properties)
        }
      }
      const base = place(root, true)
      return base
    },
  }
}

function eventTree(events: readonly Event.Event[], prefix: string) {
  const out: Record<string, unknown> = Object.create(null)
  const groups = [out]
  for (const e of events) {
    let node = out
    const parts = Event.name(e).split("/")
    for (const part of parts.slice(0, -1)) {
      const current = node[part]
      if (current === undefined) {
        const group: Record<string, unknown> = Object.create(null)
        groups.push(group)
        node[part] = group
        node = group
      } else if (isRecord(current) && !Object.isFrozen(current)) node = current
      else fail("DuplicateEvent", part)
    }
    const name = parts.at(-1)!
    if (Object.hasOwn(node, name)) fail("DuplicateEvent", name)
    node[name] = Event.place(e, prefix)
  }
  groups.forEach(Object.freeze)
  return out
}

/** Rebase captured definition arms. Host arms retain their original chart references. */
export function rebase(record: Rules.RecordEdge, details: RuntimePlacement, owner: Ref): Rules.RecordEdge {
  function ref(r: Ref): Ref {
    return r === details.root ? owner : (details.refs.get(r) ?? r)
  }
  const event = (e: Event.Trigger): Event.Trigger => {
    if ("channel" in e) {
      if (e.channel === "State") return State.rebaseCompletion(e, ref(e.source))
      return State.isDefectScope(e) ? State.defect(ref(e.scope)) : e
    }
    return Event.place(e, details.outer + "/")
  }
  const { trigger, target, producer } = record
  return {
    ...record,
    depth: (record.depth ?? 0) + 1,
    ...(record.mounted?.unit.kind === "Activity" && {
      mounted: { ...record.mounted, prefix: details.outer + "/" + (record.mounted.prefix ?? "") },
    }),
    trigger:
      trigger === undefined
        ? undefined
        : isTriggers(trigger)
          ? [event(trigger[0]), event(trigger[1]), ...trigger.slice(2).map(event)]
          : event(trigger),
    target:
      target === undefined
        ? undefined
        : State.isClass(target)
          ? ref(target)
          : [ref(target[0]), ref(target[1]), ...target.slice(2).map(ref)],
    producer: Array.isArray(producer) ? producer.map(([r, p]) => [ref(r), p]) : producer,
    actions: record.actions.map((a) => ({
      ...a,
      ref: State.isClass(a.ref)
        ? ref(a.ref)
        : a.kind === "emit" || a.kind === "raise"
          ? Event.place(a.ref as Event.Event, details.outer + "/")
          : a.ref,
    })),
    patterns: record.patterns.map((picks) =>
      picks.map((pick) => (State.isClass(pick) ? ref(pick) : ([ref(pick[0]), ref(pick[1])] as const))),
    ),
    branches: record.branches.map((r) => rebase(r, details, owner)),
  }
}
function isTriggers(
  value: Event.Triggers,
): value is readonly [Event.Trigger, Event.Trigger, ...Event.Trigger[]] {
  return Array.isArray(value)
}
