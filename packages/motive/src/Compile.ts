import { Schema, Effect } from "effect"
import * as State from "./State.js"
import * as Ev from "./Event.js"
import * as Component from "./Component.js"
import * as Occurrence from "./Occurrence.js"
import * as Migration from "./Migration.js"
import * as Resource from "./Resource.js"
import * as Projection from "./Projection.js"
import * as Declaration from "./Declaration.js"
import type { RecordEdge } from "./Rules.js"
import type { RuntimeMount } from "./Work.js"
import type { Discipline } from "./Scheduling.js"
import { join } from "./Identity.js"
import { checkPlace } from "./KeyLimit.js"
import { fail, isRecord } from "./Types.js"

export type Chart = Declaration.Chart
export type Key = string
export const always = ""
export const eventKey = (address: string) => "e:" + address
export const stateKey = (node: number, kind: string) => "s:" + node + ":" + kind
export const workKey = (index: number, kind: string, address = "") =>
  "w:" + index + ":" + kind + ":" + address
export const defectKey = (node: number) => "d:" + node
/** Name a compiled trigger the way its rule was written. */
export function ruleName(program: Program, key: string) {
  if (key === always) return "always"
  const [kind, index, ...rest] = key.split(":")
  if (kind === "e") return key.slice(2)
  const id = Number(index)
  if (kind === "w")
    return (
      program.mounts[id]!.name + "." + (rest[0] === "Emit" ? "emits." + rest.slice(1).join(":") : rest[0])
    )
  return (program.nodes[id]!.path || program.chart.name) + "." + (kind === "d" ? "Defect" : rest[0])
}

/** A rule reads live data at its source, using the names visible where it was declared. */
export interface Scope {
  readonly owner: number
  readonly resolve: (state: State.Ref) => number
  readonly locate: (site: unknown) => number
}
interface Names {
  readonly states: Map<State.Ref, number>
  readonly work: Map<unknown, number>
}
export interface Action {
  readonly scope: Scope
  readonly kind: string
  readonly index: number
  readonly input: unknown
  readonly event?: Ev.Event
}
export interface Edge {
  readonly scope: Scope
  readonly source: number
  readonly position: number
  readonly branch?: number
  readonly triggers: readonly string[]
  readonly domain: number
  readonly targets: readonly number[]
  readonly entries: readonly number[]
  readonly history: number
  readonly supplies: readonly (readonly [number, unknown])[]
  readonly actions: readonly Action[]
  readonly guards: readonly unknown[]
  readonly labels?: readonly string[] | undefined
  readonly required: readonly number[]
  readonly total: boolean
  readonly reentry: boolean
}
export interface Node {
  readonly index: number
  readonly ref: State.Ref
  readonly kind: State.Kind
  readonly tag: string
  readonly path: string
  readonly id: string
  readonly parent: number
  readonly last: number
  readonly children: readonly number[]
  readonly initials: readonly number[]
  readonly bookmarks: readonly number[]
  readonly fallback?: {
    readonly scope: Scope
    readonly depth: "Deep" | "Shallow"
    readonly target: number
    readonly producer: unknown
    readonly actions: readonly Action[]
  }
  readonly ancestors: readonly number[]
  readonly actions: Readonly<{ entry: readonly Action[]; exit: readonly Action[] }>
  readonly mounts: readonly number[]
  readonly dispatch: Readonly<Record<string, readonly Edge[]>>
  readonly build: (props?: unknown) => object
  readonly patch: (data: object, patch: unknown) => object
  readonly resolve: (state: State.Ref) => number
}
export interface ProviderOptions {
  readonly capacity?: unknown
  readonly profile?: unknown
  readonly exclusive?: boolean
  readonly discipline?: Discipline
}
export interface Mount {
  readonly scope: Scope
  readonly index: number
  readonly id: string
  readonly owner: number
  readonly site: RuntimeMount["unit"]
  readonly mode: Occurrence.Mode
  readonly name: string
  readonly tag: string
  readonly declaration: RuntimeMount
  readonly input: unknown
  readonly options: ProviderOptions
  readonly sends?: readonly string[]
  readonly emits?: readonly string[]
  readonly inputPlan?: Projection.Plan
  readonly successPlan?: Projection.Plan
  readonly errorPlan?: Projection.Plan
  readonly failure?: Schema.Top
  readonly uses: readonly Use[]
  readonly subscriptions: readonly string[]
}
export interface Use {
  readonly source: Resource.Base
  readonly direction: Resource.Direction
  readonly slot?: string
  /** An ambiguity inside a child is terminal for lookup. No outside
   * provider can disambiguate that child's two local providers. */
  readonly ambiguous?: readonly string[]
}
export interface Requirement extends Use {
  readonly mount: number
  readonly reason: "Unresolved" | "Ambiguous"
  readonly candidatePaths: readonly string[]
  readonly path: string
}
export interface Program {
  readonly chart: Chart
  readonly init: Declaration.Model["init"]
  readonly manifest: Migration.Manifest
  readonly nodes: readonly Node[]
  readonly mounts: readonly Mount[]
  readonly requirements: readonly Requirement[]
  readonly providers: readonly number[]
  readonly families: readonly number[]
  readonly initial: readonly number[]
  readonly resolve: (ref: State.Ref) => number
  readonly locate: (site: unknown, at?: number) => number
  readonly bindings: readonly Readonly<Record<string, number>>[]
  readonly hasAlways: boolean
  readonly events: Readonly<Record<string, Ev.Event>>
}
export function inside(nodes: readonly Node[], id: number, ancestor: number) {
  return ancestor === -1 || (id >= ancestor && id <= nodes[ancestor]!.last)
}
export function guaranteed(nodes: readonly Node[], at: number, other: number): boolean {
  let i = other
  while (i >= 0 && !inside(nodes, at, i)) {
    const parent = nodes[nodes[i]!.parent]
    if (!parent || (parent.kind === "Compound" && parent.children.length !== 1)) return false
    i = parent.index
  }
  return true
}
/** The domain is retained. A Parallel is never a least common compound. */
function domain(nodes: readonly Node[], source: number, goals: readonly number[], reentry: boolean) {
  if (!goals.length) return -2
  const self = nodes[source]!
  const local = goals.every((g) => inside(nodes, g, source))
  if (reentry && !local) return fail("ReentryMustTargetSourceOrDescendant", self.path)
  if (!reentry && local && (goals[0] === source || self.kind === "Compound")) return source
  let i = self.parent
  while (i >= 0) {
    const n = nodes[i]!
    if (n.kind === "Compound" && goals.every((g) => g !== i && inside(nodes, g, i))) return i
    i = n.parent
  }
  return -1
}
export function entryPath(
  nodes: readonly Node[],
  retained: number,
  targets: readonly number[],
): readonly number[] {
  const out: number[] = []
  function visit(i: number, requests: readonly number[]) {
    const n = nodes[i]!
    if (i !== retained) out.push(i)
    if (!n.children.length) return
    // An exact self-target still enters the complete initial path.
    const goals = requests.length && requests[0] !== i ? requests : n.initials
    for (const child of n.children) {
      const through = goals.filter((g) => inside(nodes, g, child))
      if (n.kind === "Parallel" || through.length || (!goals.length && child === n.children[0]))
        visit(child, through)
    }
  }
  if (retained !== -2) visit(retained === -1 ? 0 : retained, targets)
  return Object.freeze(out)
}
export function useKey(use: Use) {
  return JSON.stringify([use.source.tag, use.slot ?? null, use.direction])
}
function resourceUses(d: RuntimeMount, plans: readonly (Projection.Plan | undefined)[]): readonly Use[] {
  const uses = new Map<string, Use>()
  const add = (
    source: Resource.Base,
    direction: Resource.Direction,
    slot?: string,
    ambiguous?: readonly string[],
  ) => {
    const value: Use = { source, direction, ...(slot !== undefined && { slot }) }
    const old = uses.get(useKey(value))
    if (old && old.source !== source) fail("ResourceContractConflict", source.tag)
    const paths = [...(old?.ambiguous ?? []), ...(ambiguous ?? [])]
    uses.set(
      useKey(value),
      Object.freeze(paths.length ? { ...value, ambiguous: Object.freeze(paths) } : value),
    )
  }
  if (d.unit.kind === "Activity") {
    for (const p of plans)
      for (const u of p?.uses ?? [])
        add(u.resource, u.direction, d.slots.find((s) => s.source === u.resource)?.name)
  } else if (d.unit.kind === "Child") {
    const def = Occurrence.origin(d.unit)
    if (Declaration.isChart(def)) {
      for (const r of compile(def).requirements)
        add(r.source, r.direction, r.slot, r.reason === "Ambiguous" ? r.candidatePaths : undefined)
    } else {
      for (const m of d.unit.spec.resources ?? [])
        add(m[Resource.Marker].resource, m[Resource.Marker].direction)
      for (const { slot, resources } of d.unit.spec.slots ?? [])
        for (const m of resources) add(m[Resource.Marker].resource, m[Resource.Marker].direction, slot.name)
    }
  }
  return Object.freeze([...uses.values()])
}
function factory(ref: State.Ref, def: State.Definition) {
  const fields = Object.keys(def.struct.fields)
  const ctor = ref instanceof Function ? ref : fail("StateConstructorRequired")
  // Only the concrete class can initialize private slots and user fields.
  // Even an empty schema may have a per-instance constructor.
  const build = (input: unknown = {}): object => Object.freeze(Reflect.construct(ctor, [input]))
  return {
    build: (input?: unknown): object =>
      def.kind === "Done" || def.kind === "Error" ? buildTerminal(input) : build(input),
    patch: (data: object, patch: unknown): object => {
      if (!isRecord(patch) || Object.keys(patch).some((k) => !fields.includes(k)))
        return fail("InvalidStatePatch", def.tag)
      return build({ ...data, ...patch })
    },
  }
  function buildTerminal(input: unknown) {
    // The selected terminal owns the value. Sibling order is irrelevant.
    const key = def.kind === "Done" ? "value" : "error"
    return build({ [key]: input })
  }
}
function many(trigger: Ev.Triggers): readonly Ev.Trigger[] {
  if ("channel" in trigger || "prefix" in trigger) return [trigger]
  if (Array.isArray(trigger)) return trigger
  return [trigger as Ev.Event]
}
function flatten(declarations: readonly RecordEdge[]): RecordEdge[] {
  return declarations.flatMap((r) => (r.phase === "extension" ? flatten(r.branches) : [r]))
}
const programs = new WeakMap<Chart, Program>()
function providerProfile(site: Resource.Site, options: Record<PropertyKey, unknown>) {
  const spec = site.source.spec.profile
  if (!spec) {
    if ("profile" in options) fail("UnexpectedResourceProviderProfile", site.name)
    return options
  }
  const schema = Schema.make<Schema.Codec<unknown, unknown>>(spec.ast)
  let profile: unknown
  try {
    const fallback = spec.ast.context?.constructorDefault
    if (options.profile !== undefined) profile = schema.make(options.profile)
    else if (fallback) profile = schema.make(Effect.runSync(fallback))
    else {
      try {
        profile = schema.make(undefined)
      } catch {
        profile = schema.make({})
      }
    }
  } catch {
    return fail(
      options.profile === undefined ? "ResourceProviderProfileRequired" : "InvalidResourceProviderProfile",
      site.name,
    )
  }
  try {
    Schema.encodeSync(Schema.toCodecJson(schema))(profile)
  } catch {
    return fail("InvalidResourceProviderProfile", site.name)
  }
  return { ...options, profile }
}

export function compile(chart: Chart): Program {
  const cached = programs.get(chart)
  if (cached) return cached
  const model = Declaration.model(chart)
  const indices = new Map<State.Ref, number>()
  for (const [ref] of chart.paths) indices.set(ref, indices.size)
  const resolve = (ref: State.Ref) => indices.get(ref) ?? fail("ReferenceMustBelongToChart")
  const nodes: Node[] = []
  const mounts: Mount[] = []
  const stateIds = new Set<string>()
  const mountIds = new Set<string>()
  const declarations: RecordEdge[][] = []
  const names: Names[][] = []
  const scopes: Scope[][] = []
  const sites = new Map<unknown, number[]>()
  /** What a component inside a component calls its work. */
  const inner = new Map<object, number[]>()
  const subscriptions = new Map<number, Set<string>>()
  const bindings: Record<string, number>[] = []
  const providers: number[] = []
  const families: number[] = []
  const events: Record<string, Ev.Event> = Object.create(null)
  for (const e of chart.accepts) events[Ev.name(e)] = e
  const emits = chart.published.map(Ev.name).sort()
  for (const address of [...Object.keys(events), ...emits]) checkPlace("event " + address, address)
  for (const [ref, i] of indices) {
    const def = State.definition(ref)
    const around = Component.usesAround(ref)
    const placement = around[0]
    const local = (r: State.Ref) => {
      if (!placement) return resolve(r)
      const direct = indices.get(r)
      if (direct !== undefined) return direct
      const placed = r === placement.root ? model.roots.get(placement.refs) : placement.local(r)
      return resolve(placed ?? r)
    }
    const parent = model.parents.get(ref)
    const parentIndex = parent ? resolve(parent) : -1
    // Each placement gets its own tables, shared by all its descendants. A nested
    // placement exposes its exact addresses to the immediately enclosing definition.
    const levels = around.map((use, depth) => {
      const level: Names =
        use.definition === use.root ? { states: new Map(), work: new Map() } : names[parentIndex]![depth]!
      level.states.set(use.definition, i)
      return level
    })
    names.push(levels)
    const owner = def.kind === "History" ? parentIndex : i
    const visible: Scope[] = [
      Object.freeze({ owner, resolve: local, locate: (site: unknown) => locate(site, owner) }),
    ]
    for (const level of levels) {
      const outer = visible.at(-1)!
      visible.push(
        Object.freeze({
          owner,
          resolve: (r: State.Ref) => level.states.get(r) ?? outer.resolve(r),
          locate: (site: unknown) => level.work.get(site) ?? outer.locate(site),
        }),
      )
    }
    scopes.push(visible)
    const path = chart.paths.get(ref)!
    const id =
      isRecord(ref) && typeof ref.stableId === "string" ? ref.stableId : "state:" + join(chart.name, path)
    if (!id || stateIds.has(id)) fail("StateIdentityConflict", path)
    stateIds.add(id)
    const rows = flatten(model.rules.get(ref) ?? [])
    declarations.push(rows)
    const owned: number[] = []
    for (const row of rows) {
      const d = row.mounted
      if (!d) continue
      const site = d.unit
      if (site.kind !== "Provider" && !Occurrence.isSite(site)) fail("InvalidOccurrence", site.name)
      const index = mounts.length
      const space = site.kind === "Child" ? "Activity" : site.kind
      const identity = "mount:" + join(id, space, site.name)
      if (mountIds.has(identity)) fail("DuplicateOccurrence", identity)
      mountIds.add(identity)
      checkPlace(`${space} ${site.name} in ${path || chart.name}`, identity)
      const mode = site.kind === "Provider" ? "single" : (site.mode ?? "single")
      const tag =
        site.kind === "Provider" ? site.source.tag : site.kind === "Child" ? site.spec.name : site.tag
      const inputPlan =
        site.kind === "Activity" && site.spec.input ? Projection.plan(site.spec.input, "Input") : undefined
      const successPlan =
        site.kind === "Activity" ? Projection.plan(site.spec.success, "Output") : undefined
      const errorPlan =
        site.kind === "Activity" && site.spec.error ? Projection.plan(site.spec.error, "Output") : undefined
      const options = site.kind === "Provider" && isRecord(row.producer) ? row.producer : {}
      if (site.kind === "Provider") {
        if (site.source.classification && !("discipline" in options))
          fail("ResourceProviderDisciplineRequired", site.name)
        if (!site.source.classification && "discipline" in options)
          fail("UnclassifiedResourceDisallowsDiscipline", site.name)
        providers.push(index)
      } else if (mode === "each") families.push(index)
      mounts.push({
        scope: visible[row.depth ?? 0]!,
        index,
        id: identity,
        mode,
        owner: i,
        site,
        tag,
        name: site.name,
        input: row.producer,
        options: Object.freeze({
          ...(site.kind === "Provider" ? providerProfile(site, options) : options),
        }),
        declaration: Object.freeze({
          ...d,
          slots: Object.freeze([...d.slots]),
          bindings: Object.freeze([...d.bindings]),
          attenuation: Object.freeze([...d.attenuation]),
        }),
        ...(inputPlan && { inputPlan }),
        ...(successPlan && { successPlan }),
        ...(errorPlan && { errorPlan }),
        ...(site.kind === "Activity" && {
          failure: Declaration.activityFailure(site.spec),
          sends: Object.freeze((site.spec.sends ?? []).map((e) => Ev.name(Ev.place(e, d.prefix ?? "")))),
          emits: Object.freeze((site.spec.emits ?? []).map((e) => Ev.name(Ev.place(e, d.prefix ?? "")))),
        }),
        uses: resourceUses(d, [inputPlan, successPlan, errorPlan]),
        subscriptions: [],
      })
      owned.push(index)
      const key = site.kind === "Provider" ? site : Occurrence.origin(site)
      sites.set(site, [...(sites.get(site) ?? []), index])
      for (const [depth, use] of around.entries()) {
        const exact = use.exact(site)
        if (!exact) continue
        if (!depth) sites.set(exact, [index])
        else {
          levels[depth - 1]!.work.set(exact, index)
          inner.set(exact, [...(inner.get(exact) ?? []), index])
        }
      }
      if (key !== site && key.name === site.name) sites.set(key, [...(sites.get(key) ?? []), index])
    }
    const h = model.history.get(ref)
    const fallback = h
      ? {
          scope: visible.at(-1)!,
          depth: isRecord(ref) && ref.depth === "Shallow" ? ("Shallow" as const) : ("Deep" as const),
          target: resolve(h.target),
          producer: h.declaration.producer,
          actions: Object.freeze([]),
        }
      : undefined
    nodes.push({
      index: i,
      id,
      ref,
      tag: def.tag,
      kind: def.kind,
      path,
      parent: parentIndex,
      last: i,
      ancestors: Object.freeze([i, ...(parent ? nodes[parentIndex]!.ancestors : [])]),
      children: Object.freeze((model.children.get(ref) ?? []).map(resolve)),
      // An author can name them in any order. Only their order in the chart is saved and shown.
      initials: Object.freeze((model.initials.get(ref) ?? []).map(resolve).sort((a, b) => a - b)),
      bookmarks: [],
      actions: { entry: [], exit: [] },
      mounts: Object.freeze(owned),
      dispatch: {},
      resolve: local,
      ...(fallback && { fallback: Object.freeze(fallback) }),
      ...factory(ref, def),
    })
  }
  for (let i = nodes.length - 1; i > 0; i--) {
    const child = nodes[i]!,
      parent = nodes[child.parent]!
    if (child.kind === "History")
      nodes[parent.index] = {
        ...parent,
        bookmarks: Object.freeze([i, ...parent.bookmarks]),
        last: Math.max(parent.last, child.last),
      }
    else if (parent.last < child.last) nodes[parent.index] = { ...parent, last: child.last }
  }
  // A chart can use a placed state itself and also a component that contains it. The address then means the chart's own.
  for (const [ref, copies] of inner) if (!sites.has(ref)) sites.set(ref, copies)
  /** A full address names the placement that supplied it. For a short name, search
   * from the innermost placement out to the chart.
   * Stop at the first level with matches. A single copy wins. With several, prefer the unique copy declared
   * at that level. If work added from outside competes there, or there is no unique winner, fail with
   * AmbiguousInjection. */
  function locate(site: unknown, at?: number): number {
    const matches = sites.get(site) ?? []
    if (matches.length === 1) return matches[0]!
    const name = isRecord(site) ? String(site.name) : ""
    const around = at === undefined ? [] : Component.usesAround(nodes[at]!.ref)
    const copies = matches.map((index) => {
      const mount = mounts[index]!
      const { ref } = nodes[mount.owner]!
      return { index, around: Component.usesAround(ref), of: Component.usesOfWork(ref, mount.site) }
    })
    // Another component can start work under the full address of a placement. The address still means that placement.
    const exact = copies.find((copy) => copy.around[0]?.exact(mounts[copy.index]!.site) === site)
    if (exact) return exact.index
    const local = copies.filter((copy) => Component.sameUses(copy.around, around, 1))
    if (local.length === 1) return local[0]!.index
    for (let depth = around.length; depth >= 0; depth--) {
      const near = copies.filter((copy) => Component.sameUses(copy.around, around, depth))
      if (!near.length) continue
      if (near.length === 1) return near[0]!.index
      const added = near.some((copy) => copy.of.length < depth)
      const own = near.filter((copy) => copy.of.length === depth)
      if (!added && own.length === 1) return own[0]!.index
      const paths = near.slice(0, 5).map(({ index }) => pathOf(mounts[index]!))
      const more = near.length - paths.length
      return fail(
        "AmbiguousInjection",
        `${name}${at ? " in " + nodes[at]!.path : ""} can be ${paths.join(", ")}${more ? ` and ${more} more` : ""}`,
      )
    }
    return fail("UnresolvedReference", name)
  }
  function pathOf(m: Mount) {
    const path = nodes[m.owner]!.path
    return path ? path + "." + m.name : m.name
  }
  const requirements: Requirement[] = []
  for (const mount of mounts) {
    const table: Record<string, number> = Object.create(null)
    for (const use of mount.uses) {
      const link = mount.declaration.bindings.find(([slot]) => slot.name === use.slot)?.[1]
      const explicit = link?.kind === "Provider" && sites.has(link) ? mount.scope.locate(link) : undefined
      const candidates = use.ambiguous
        ? []
        : providers.filter((p) => {
            const provider = mounts[p]!
            return (
              provider.site.kind === "Provider" &&
              provider.site.source === use.source &&
              (!use.slot || explicit === p) &&
              guaranteed(nodes, mount.owner, provider.owner)
            )
          })
      if (candidates.length === 1) table[useKey(use)] = candidates[0]!
      else {
        const key = link?.kind === "Slot" ? { ...use, slot: link.name } : use
        const path = pathOf(mount)
        const candidatePaths = Object.freeze(
          use.ambiguous?.map((child) => path + "/" + child) ?? candidates.map((i) => pathOf(mounts[i]!)),
        )
        requirements.push(
          Object.freeze({
            ...key,
            mount: mount.index,
            path,
            reason: candidatePaths.length ? "Ambiguous" : "Unresolved",
            candidatePaths,
          }),
        )
      }
    }
    bindings.push(Object.freeze(table))
  }
  let hasAlways = false
  for (const n of nodes) {
    const entry: Action[] = [],
      exit: Action[] = []
    const dispatch: Record<string, Edge[]> = Object.create(null)
    function action(scope: Scope, { kind, ref, input }: RecordEdge["actions"][number]): Action {
      if (kind === "update" && State.isClass(ref))
        return Object.freeze({ kind, scope, index: scope.resolve(ref), input })
      if (kind === "emit" || kind === "raise")
        return Object.freeze({ kind, scope, index: -1, input, event: ref as Ev.Event })
      if (kind === "escalate") return Object.freeze({ kind, scope, index: -1, input })
      if (kind === "send" && isRecord(ref) && ref.channel === "ChildEvent")
        return Object.freeze({
          kind,
          scope,
          index: scope.locate(Occurrence.site(ref)),
          input,
          event: ref.address as Ev.Event,
        })
      return Object.freeze({ kind, scope, index: scope.locate(ref), input })
    }
    const declaration = model.history.get(n.ref)?.declaration
    const historyDefault = n.fallback
    const fallback =
      historyDefault && declaration
        ? Object.freeze({
            ...historyDefault,
            actions: Object.freeze(declaration.actions.map((a) => action(historyDefault.scope, a))),
          })
        : undefined
    function trigger(scope: Scope, e: Ev.Trigger): string {
      if (!("channel" in e)) return eventKey(Ev.name(e))
      if (e.channel === "State") return stateKey(n.resolve(e.source), e.kind)
      if ("scope" in e && State.isClass(e.scope)) return defectKey(n.resolve(e.scope))
      const m = scope.locate(Occurrence.site(e))
      if (e.kind === "Emit" && "address" in e) {
        const name = Ev.name(e.address as Ev.Event)
        const subscribed = subscriptions.get(m) ?? new Set<string>()
        subscribed.add(name)
        subscriptions.set(m, subscribed)
        return workKey(m, e.kind, name)
      }
      return workKey(m, e.kind)
    }
    for (const [position, row] of declarations[n.index]!.entries()) {
      if (row.mounted) continue
      const scope = scopes[n.index]![row.depth ?? 0]!
      if (row.phase === "entry" || row.phase === "exit" || row.branches.length) {
        if (row.guarded || row.condition !== undefined || row.actions.some((a) => a.kind === "when"))
          fail("GuardNotAllowed", n.path)
      }
      if (row.phase === "entry" || row.phase === "exit") {
        if (!row.actions.length) fail("EntryExitNeedsActions", n.path)
        ;(row.phase === "entry" ? entry : exit).push(...row.actions.map((a) => action(scope, a)))
        continue
      }
      const triggers = Object.freeze(
        row.trigger ? many(row.trigger).map((e) => trigger(scope, e)) : [always],
      )
      if (!row.trigger) hasAlways = true
      const branches = row.branches.length ? row.branches : [row]
      if (row.branches.length === 1 && !branches[0]!.labels) fail("BranchesMustBeTotal", n.path)
      for (const [branch, arm] of branches.entries()) {
        const refs = arm.target ? (State.isClass(arm.target) ? [arm.target] : arm.target) : []
        const targets = Object.freeze(refs.map(n.resolve))
        const d = domain(nodes, n.index, targets, arm.reentry)
        const history = targets.find((i) => nodes[i]!.kind === "History") ?? -1
        const entries = entryPath(nodes, d, history < 0 ? targets : [nodes[history]!.fallback!.target])
        const supplies: Array<readonly [number, unknown]> = Array.isArray(arm.producer)
          ? arm.producer.map(([ref, p]) => Object.freeze([n.resolve(ref), p] as const))
          : arm.producer !== undefined
            ? [[targets[0]!, arm.producer]]
            : []
        const guards = arm.actions.filter((a) => a.kind === "when").map((a) => a.input)
        if (
          (row.branches.length && (guards.length || arm.guarded)) ||
          (arm.labels && (arm.condition !== undefined || arm.patterns.length || guards.length))
        )
          fail("GuardNotAllowed", n.path)
        if (arm.condition !== undefined && !State.isClass(arm.condition)) guards.push(arm.condition)
        if (
          guards.length > 1 ||
          ((State.isClass(arm.condition) || arm.patterns.length > 0) && guards.length)
        )
          fail("GuardMayAppearOnce", n.path)
        const required = arm.patterns.flatMap((p) =>
          p.map((choice) => n.resolve(State.isClass(choice) ? choice : choice[1])),
        )
        if (State.isClass(arm.condition)) required.push(scope.resolve(arm.condition))
        const edge: Edge = Object.freeze({
          scope,
          source: n.index,
          position,
          ...(branches.length > 1 && { branch }),
          triggers,
          domain: d,
          targets,
          entries,
          history,
          supplies: Object.freeze(supplies),
          actions: Object.freeze(arm.actions.filter((a) => a.kind !== "when").map((a) => action(scope, a))),
          guards: Object.freeze(guards),
          labels: arm.labels && Object.freeze([...arm.labels]),
          required: Object.freeze(required),
          total: row.branches.length > 0 || (!row.guarded && !guards.length && !required.length),
          reentry: arm.reentry,
        })
        for (const label of triggers) (dispatch[label] ??= []).push(edge)
      }
    }
    for (const edges of Object.values(dispatch)) Object.freeze(edges)
    nodes[n.index] = Object.freeze({
      ...n,
      ...(fallback && { fallback }),
      actions: Object.freeze({ entry: Object.freeze(entry), exit: Object.freeze(exit) }),
      dispatch: Object.freeze(dispatch),
    })
  }
  for (const m of mounts)
    mounts[m.index] = Object.freeze({
      ...m,
      subscriptions: Object.freeze([...(subscriptions.get(m.index) ?? [])].sort()),
    })
  const manifest: Migration.Manifest = Object.freeze({
    formatVersion: Migration.formatVersion,
    lineage: null,
    slots: Object.freeze(
      [...new Set(requirements.flatMap((u) => (u.slot === undefined ? [] : [u.slot])))].sort(),
    ),
    name: chart.name,
    states: Object.freeze(
      nodes.map((n) =>
        Object.freeze({
          id: n.id,
          path: n.path,
          kind: n.kind,
          parent: n.parent < 0 ? null : nodes[n.parent]!.id,
          initial: Object.freeze(n.initials.map((i) => nodes[i]!.id)),
          fields: Object.freeze(Object.keys(State.definition(n.ref).struct.fields).sort()),
          ...(n.fallback && {
            history: Object.freeze({ depth: n.fallback.depth, target: nodes[n.fallback.target]!.id }),
          }),
        }),
      ),
    ),
    mounts: Object.freeze(
      mounts.map((m) =>
        Object.freeze({
          id: m.id,
          owner: nodes[m.owner]!.id,
          kind: m.site.kind,
          name: m.name,
          mode: m.mode,
          definition: m.tag,
          retry: m.declaration.retry?.name ?? null,
          retryVersion: m.declaration.retry ? (m.declaration.retry.spec.version ?? "1") : null,
          resources: Object.freeze(m.uses.map(useKey).sort()),
          subscriptions: m.subscriptions,
        }),
      ),
    ),
    accepts: Object.freeze(Object.keys(events).sort()),
    emits: Object.freeze(emits),
  })
  const program = Object.freeze({
    chart,
    init: model.init,
    manifest,
    nodes: Object.freeze(nodes),
    mounts: Object.freeze(mounts),
    requirements: Object.freeze(requirements),
    providers: Object.freeze(providers),
    families: Object.freeze(families),
    initial: Object.freeze(chart.initial.map(resolve)),
    resolve,
    locate,
    bindings: Object.freeze(bindings),
    hasAlways,
    events: Object.freeze(events),
  })
  programs.set(chart, program)
  return program
}
