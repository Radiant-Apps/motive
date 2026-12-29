import { Option } from "effect"
import type { Effect } from "effect"
import type { Classes, Discipline } from "./Scheduling.js"
import type { Base, Site, Service, Inputs, Outputs } from "./Resource.js"
import type { Mount, Program, Requirement } from "./Compile.js"
import { compile, useKey } from "./Compile.js"
import { providerId } from "./ResourceProtocol.js"
import type { Provider, Requester, Binding } from "./ResourceProtocol.js"
import { id } from "./Identity.js"
import type { RootInstanceId } from "./Identity.js"
import type { Identity } from "./Snapshot.js"
import type { Ledger as AtomicLedger, RegistrationOptions } from "./Engine.js"
import type { Chart } from "./Declaration.js"
import type { Ref } from "./State.js"
import type * as Work from "./Work.js"
import type { Selection } from "./Statechart.js"
import { make as selection } from "./Selection.js"
import { fail } from "./Types.js"

type Key<R extends Base> = R["spec"]["key"]["Type"]
type Priority<R extends Base> = R extends { readonly classification: Classes<infer C> }
  ? { readonly serviceClass: C }
  : {}
/** One claim that waits for permits or holds them. */
export type Request<R extends Base> = Priority<R> & {
  readonly key: Key<R>
  readonly permits: number
  readonly status: "Waiting" | "Granted"
  /** Waiting requests are numbered by arrival. Among current holders the
   * numbers give grant order. They can have gaps and can change on grant. */
  readonly order: number
  /** How many younger requests were granted first. Only `boundedPriority` counts them. */
  readonly overtakes: number
  readonly finish?: import("./Scheduling.js").Rational
  readonly grant: import("./Resource.js").Grant
  readonly path: import("./Projection.js").Path
  /** The work that asks. In a handler, `claimant.ref` is `grant.arming` and
   * `claimant.attempt` is `grant.attempt` for each request of its Activity. If
   * that asks this provider for several keys, compare `key` as well. */
  readonly claimant: Claimant
}
/** The settings that every request of a provider shares. */
export interface Group {
  readonly capacity: number
  readonly exclusive: boolean
  readonly policy: Discipline
  readonly classes: readonly string[]
}
export interface ProviderAddress extends Identity {
  readonly id: string
  readonly statePath: string
  readonly occurrence: string
}
export interface Claimant extends Identity {
  readonly ref: string
  readonly attempt: number
  readonly key?: string
}
export interface Projection<R extends Base = Base> {
  readonly provider: ProviderAddress
  readonly group: Group
  readonly requests: readonly Request<R>[]
}
interface Subject {
  readonly provider: ProviderAddress
  readonly consumerRoot: Identity
  readonly claimant: Claimant
}
export interface Policy<R extends Base> {
  readonly input?: (
    args: Subject & Priority<R> & { readonly key: Key<R>; readonly permits: number },
  ) => boolean | Effect.Effect<boolean, never, unknown>
  readonly output?: (args: Subject) => boolean | Effect.Effect<boolean, never, unknown>
}
type Route = RootInstanceId | ((consumer: Identity) => RootInstanceId)
declare const authority: unique symbol
export interface Destination<R extends Base = Base> {
  readonly [authority]: R
}
export interface Authorization<R extends Ref, P = unknown, S extends Base = Base> {
  readonly [authority]: readonly [R, P, S]
}
type Slots<R> = Work.PublicSlots<R>["slot"]
export type Options<R extends Ref> = {
  readonly redelivery?: NonNullable<RegistrationOptions["redelivery"]>
  readonly lineage?: typeof import("./Migration.js").Lineage.Encoded
  readonly slots?: { readonly [S in Slots<R> as S["name"]]?: Destination<S["source"]> }
  readonly access?: readonly Authorization<R>[]
}
type Services<P> = P extends (...args: never[]) => infer A
  ? Effect.Services<Extract<A, Effect.Effect<boolean, never, unknown>>>
  : never
type Needs<A> =
  A extends Authorization<Ref, infer P, infer S>
    ? | Services<P[keyof P]>
      | ("input" extends keyof P ? Service<S["tag"], Inputs> : never)
      | ("output" extends keyof P ? Service<S["tag"], Outputs> : never)
    : never
export type Requirements<O> = O extends { readonly access: readonly (infer A)[] } ? Needs<A> : never
export interface Handle<R extends Ref, S extends Site> {
  readonly ledger: Selection<R, Projection<S["source"]>>
  instance(target: Route): Destination<S["source"]>
  authorize<const P extends Policy<S["source"]>>(
    policy: P & Record<Exclude<keyof P, keyof Policy<S["source"]>>, never>,
  ): Authorization<R, P, S["source"]>
}

interface Address {
  readonly program: Program
  readonly mount: number
}
interface Access extends Address {
  readonly policy: object
}
interface Target extends Address {
  readonly route: Route
}
const access = new WeakMap<object, Access>()
const destinations = new WeakMap<object, Target>()
const selections = new WeakMap<object, Address>()
export function isLedger(value: object) {
  return selections.has(value)
}
/** Name each field. The ledger also holds what only the scheduler needs, and a
 * claim that was not saved yet holds more than its type says. */
function address(
  program: Program,
  mount: Mount,
  { chartName, instanceId, id: stable }: Identity & { readonly id?: string },
): ProviderAddress {
  return Object.freeze({
    chartName,
    instanceId,
    id: stable ?? providerId({ chartName, instanceId }, mount),
    statePath: program.nodes[mount.owner]!.path,
    occurrence: mount.name,
  })
}
function requester({ chartName, instanceId, ref, attempt, key }: Requester): Claimant {
  return Object.freeze({ chartName, instanceId, ref, attempt, ...(key !== undefined && { key }) })
}
function project(program: Program, mount: Mount, p: Provider): Projection {
  const { capacity, exclusive, policy, classes, entries } = p.ledger
  return Object.freeze({
    provider: address(program, mount, p),
    group: Object.freeze({ capacity, exclusive, policy, classes }),
    requests: Object.freeze(
      entries.map(({ id, key, permits, status, serviceClass, order, overtakes, path, finish }) =>
        Object.freeze({
          key,
          permits,
          status,
          ...(serviceClass !== undefined && { serviceClass }),
          order,
          overtakes,
          ...(finish && { finish }),
          path,
          grant: Object.freeze({ id, arming: p.owners[id]!.ref, attempt: p.owners[id]!.attempt }),
          claimant: requester(p.owners[id]!),
        }),
      ),
    ),
  })
}
export function read<A>(s: Selection<Ref, A>, ledger: AtomicLedger): Option.Option<A>
export function read(s: object, { snapshot, providers }: AtomicLedger) {
  const target = selections.get(s)
  if (!target || target.program !== snapshot.program) return fail("LedgerMustBelongToChart")
  const m = target.program.mounts[target.mount]!
  if (!snapshot.data[m.owner]) return Option.none()
  const provider = providers.find((p) => p.id === providerId(snapshot, m, snapshot.facets.providers))
  return provider ? Option.some(project(target.program, m, provider)) : Option.none()
}
function token<A extends object>(map: WeakMap<object, A>, value: A) {
  const key = Object.freeze({})
  map.set(key, Object.freeze(value))
  return key
}
export function handle(chart: Chart, site: Site) {
  const program = compile(chart)
  const mount = program.locate(site)
  const m = program.mounts[mount]!
  if (m.site.kind !== "Provider") return fail("ResourceProviderRequired")
  const ledger = selection(
    () => chart,
    chart.root,
    program.nodes[m.owner]!.ref,
    (s) =>
      project(
        program,
        m,
        s.facets.providers[providerId(s, m, s.facets.providers)] ?? fail("ResourceProviderUnavailable"),
      ),
  )
  selections.set(ledger, { program, mount })
  return Object.freeze({
    ledger,
    instance: (route: Route) => token(destinations, { program, mount, route }),
    authorize: (policy: object) => token(access, { program, mount, policy: Object.freeze({ ...policy }) }),
  })
}
export interface Registration {
  readonly authorized: ReadonlyMap<number, object>
  readonly destinations: ReadonlyMap<string, Target>
}
export function register(program: Program, options: RegistrationOptions): Registration {
  const authorized = new Map<number, object>()
  for (const entry of options.access ?? []) {
    const value = entry && typeof entry === "object" ? access.get(entry) : undefined
    if (!value || value.program !== program) return fail("AccessMustBelongToChart")
    if (authorized.has(value.mount)) return fail("DuplicateResourceAccess")
    // Bind the current occurrence once. A saved delegation may carry a
    // different compiled index, and a claimant belongs to another program.
    const mount = program.mounts[value.mount]!
    const policy: Record<string, unknown> = {}
    for (const [name, check] of Object.entries(value.policy)) {
      if (!["input", "output"].includes(name) || typeof check !== "function")
        return fail("InvalidResourceAccess")
      policy[name] = ({ provider, claimant, ...args }: { provider: Identity; claimant: Requester }) =>
        check(
          Object.freeze({
            ...args,
            provider: address(program, mount, provider),
            claimant: requester(claimant),
          }),
        )
    }
    authorized.set(value.mount, Object.freeze(policy))
  }
  const routes = new Map<string, Target>()
  for (const [name, entry] of Object.entries(options.slots ?? {})) {
    const target = entry && typeof entry === "object" ? destinations.get(entry) : undefined
    const site = target?.program.mounts[target.mount]?.site
    const uses = program.requirements.filter((r) => r.slot === name)
    if (
      !target ||
      site?.kind !== "Provider" ||
      !uses.length ||
      site.source.scope ||
      uses.some((r) => r.source !== site.source)
    )
      return fail("InvalidResourceDestination", name)
    routes.set(name, target)
  }
  return { authorized, destinations: routes }
}
export interface Foreign extends Identity {
  readonly mount: number
}
export function close(
  who: Identity,
  requirements: readonly Requirement[],
  routes: Registration["destinations"],
) {
  const bindings: Record<string, Binding> = Object.create(null)
  const selected = new Map<string, Binding>()
  for (const use of requirements) {
    const name = use.slot
    const target = name ? routes.get(name) : undefined
    if (!name || !target || use.reason !== "Unresolved") return
    let binding = selected.get(name)
    if (!binding) {
      const instanceId = id(typeof target.route === "function" ? target.route(who) : target.route)
      const foreign = Object.freeze({
        chartName: target.program.chart.name,
        instanceId,
        mount: target.mount,
      })
      if (foreign.chartName === who.chartName && instanceId === who.instanceId)
        return fail("SameRootResourceDestination", name)
      binding = Object.freeze({
        foreign,
        provider: providerId(foreign, target.program.mounts[target.mount]!),
      })
      selected.set(name, binding)
    }
    bindings[useKey(use)] = binding
  }
  return Object.freeze(bindings)
}
