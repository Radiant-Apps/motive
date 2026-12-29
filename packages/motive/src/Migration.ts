import { Cause, Clock, DateTime, Effect, Equal, Exit, Option, Order, Schema } from "effect"
import { isChart } from "./Declaration.js"
import * as Occurrence from "./Occurrence.js"
import * as Snapshot from "./Snapshot.js"
import type { Walk } from "./Topology.js"
import * as State from "./State.js"
import type { Chart } from "./Declaration.js"
import { fail, isRecord, Violation, type Exact } from "./Types.js"

import { compile, useKey, type Mount, type Program } from "./Compile.js"
import { isQuery } from "./Query.js"
import { reader } from "./Read.js"
import { Workset } from "./Workset.js"
import * as Deadline from "./Deadline.js"
import * as Identity from "./Identity.js"
import { checkPlace } from "./KeyLimit.js"
import * as Protocol from "./ResourceProtocol.js"
import { address as publicationAddress } from "./Publication.js"
import * as Delivery from "./Delivery.js"
import type { Decision, Intent, Options, StepMeta } from "./Decision.js"
import type { BoundaryFailure } from "./Statechart.js"
import type * as Activity from "./Activity.js"
import type * as Timer from "./Timer.js"
import type * as Child from "./Child.js"
import type * as Resource from "./Resource.js"

export const formatVersion = 1

/** Named, keyed and placed child sites retain the assembled definition.
 * A forward contract alone does not supply a chart's snapshot codecs. */
export function childChart(site: Child.Any): Chart | undefined {
  const origin = Occurrence.origin(site)
  return isChart(origin) ? origin : undefined
}

export const Release = Schema.Struct({ release: Schema.NonEmptyString, build: Schema.NonEmptyString })
export type Release = typeof Release.Type
/** Compatibility is supplied by the release, never inferred from field names.
 * What an author leaves out is saved empty, so there is one saved form. */
export const Lineage = Schema.Struct({
  ...Release.fields,
  /** Other releases whose messages this one can read. */
  readsMessagesFrom: Schema.Array(Release).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
    Schema.withConstructorDefault(Effect.succeed([])),
  ),
  /** Contract versions of the Resources this chart provides, by mount ID. A migration can replace a
   * Resource with another one of the same version. Without a version it has to stay the same Resource. */
  providers: Schema.Record(Schema.String, Schema.NonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
    Schema.withConstructorDefault(Effect.succeed({})),
  ),
})
export type Lineage = typeof Lineage.Type

export interface StateIdentity {
  readonly id: string
  readonly path: string
  readonly kind: State.Kind
  readonly parent: string | null
  readonly initial: readonly string[]
  readonly fields: readonly string[]
  readonly history?: { readonly depth: "Deep" | "Shallow"; readonly target: string }
}
export interface MountIdentity {
  readonly id: string
  readonly owner: string
  readonly kind: "Timer" | "Activity" | "Child" | "Provider"
  readonly mode: "single" | "batch" | "each"
  readonly name: string
  readonly definition: string
  readonly retry: string | null
  readonly retryVersion: string | null
  readonly resources: readonly string[]
  readonly subscriptions: readonly string[]
}
export interface Manifest {
  readonly formatVersion: typeof formatVersion
  readonly name: string
  /** Null identifies an unversioned local program. It is never a durability claim. */
  readonly lineage: Lineage | null
  readonly slots: readonly string[]
  readonly states: readonly StateIdentity[]
  readonly mounts: readonly MountIdentity[]
  readonly accepts: readonly string[]
  readonly emits: readonly string[]
}
export function canonical(manifest: Manifest): string {
  return JSON.stringify(manifest, (_name, value: unknown) =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value,
  )
}
function same(a: Release, b: Release) {
  return a.release === b.release && a.build === b.build
}
const byRelease = Order.Struct({ release: Order.String, build: Order.String })
/** The order of the senders means nothing, so there is one saved order. */
function list(stamps: readonly Release[], current: Release) {
  const result: Release[] = []
  for (const stamp of stamps) {
    if (same(stamp, current) || result.some((s) => same(s, stamp))) fail("InvalidReleaseLineage")
    result.push(Object.freeze({ release: stamp.release, build: stamp.build }))
  }
  return Object.freeze(result.sort(byRelease))
}
export function versioned(
  manifest: Manifest,
  value: typeof Lineage.Encoded,
): Manifest & { readonly lineage: Lineage } {
  const { release, build, readsMessagesFrom, providers } = Schema.decodeSync(Lineage)(value)
  const provided = manifest.mounts.filter((m) => m.kind === "Provider").map((m) => m.id)
  for (const id of Object.keys(providers))
    if (!provided.includes(id))
      fail(
        "UnknownProvider",
        `${JSON.stringify(id)}, the chart provides ${provided.join(", ") || "nothing"}`,
      )
  return Object.freeze({
    ...manifest,
    lineage: Object.freeze({
      release,
      build,
      readsMessagesFrom: list(readsMessagesFrom, { release, build }),
      providers: Object.freeze({ ...providers }),
    }),
  })
}
/** An older message can still arrive after all local checkpoints have advanced. */
export function readsMessages(manifest: Manifest, sender: Release): boolean {
  const l = manifest.lineage
  return !!l && (same(l, sender) || l.readsMessagesFrom.some((r) => same(r, sender)))
}
/** Stable coordinates alongside the decoded member. The original authoring
 * shape remains useful for offline transformations without a running host. */
export interface Work extends Partial<Snapshot.Member> {
  readonly mountId: string
  readonly ref: string
  readonly attempt: number
  readonly status: Snapshot.Member["status"]
}
export interface Publication {
  readonly id: string
  readonly provider: string
  readonly path: readonly (string | number)[]
}
export interface ResourceProvider {
  readonly mountId: string
  readonly id?: string
  readonly contract?: string
}
export interface ResourceGrant {
  readonly mountId: string
  readonly grant: string | Resource.Grant
  readonly owner: Snapshot.Identity
  /** The machines above the owner, topmost first. A source made from a snapshot alone cannot know them below its own
   * children. */
  readonly ancestors?: readonly Snapshot.Identity[]
  readonly status?: "Waiting" | "Granted"
}
export interface BoundOutput {
  readonly status: "Requested" | "Authorized"
  readonly ref: string
  readonly attempt: number
  readonly use: string
  readonly binding: Protocol.Binding
}
export interface ChildBirth {
  readonly parent: Snapshot.Identity
  readonly child: Snapshot.Identity
  readonly origin: { readonly mountId: string; readonly key?: string }
  readonly generation: Snapshot.Generation
  readonly ref: string
  readonly attempt: number
  readonly ancestry: readonly Snapshot.Identity[]
}
export interface ChildAcknowledgement {
  readonly status: "cancelled"
  readonly birth: ChildBirth
}
export interface Source<F extends Chart> {
  readonly snapshot: Snapshot.Of<F>
  readonly manifest: Manifest
  readonly history: readonly string[]
  readonly work: readonly Work[]
  readonly publications: readonly Publication[]
  readonly resourceProviders?: readonly ResourceProvider[]
  readonly resourceGrants?: readonly ResourceGrant[]
  readonly boundOutputs?: readonly BoundOutput[]
  /** The births of the running children. A durable engine adds those of all other machines that hold a grant of this
   * one or wait for it. If you pass any, a source that lacks one of them is refused. */
  readonly births?: readonly ChildBirth[]
}

type WorkSite = Timer.Timer | Activity.Any | Child.Any
type Site = WorkSite | Resource.Site
type Key<S> = S extends { readonly mode: "each" | "batch" } ? [key: string] : []
type GrantId = ResourceGrant["grant"]
const tokenId: unique symbol = Symbol("Migration.Token")
const authorities = new WeakMap<object, object>()

// A token from a preview cannot be presented directly inside a declaration.
// Object spread loses the nominal prototype member. Only the issuing
// preparation can consume the original, even if a caller erased its scope.
declare const preparation: unique symbol
type Scope<B extends symbol> = { readonly [preparation]?: B }
class Token<K extends string, S extends Site, A, B extends symbol = symbol> {
  declare readonly [preparation]: B
  constructor(
    authority: object,
    readonly kind: K,
    readonly reference: S,
    readonly record: A,
  ) {
    authorities.set(this, authority)
    Object.freeze(this)
  }
  get [tokenId](): K {
    return this.kind
  }
  get key() {
    return isRecord(this.record) && typeof this.record.key === "string" ? this.record.key : undefined
  }
}
export type TimerToken<S extends Timer.Timer = Timer.Timer, B extends symbol = symbol> = Token<
  "Timer",
  S,
  Work,
  B
>
export type ActivityToken<S extends Activity.Any = Activity.Any, B extends symbol = symbol> = Token<
  "Activity",
  S,
  Work,
  B
>
export type ChildToken<S extends Child.Any = Child.Any, B extends symbol = symbol> = Token<
  "Child",
  S,
  Work,
  B
>
export type ResourceProviderToken<
  S extends Resource.Site = Resource.Site,
  B extends symbol = symbol,
> = Token<"Provider", S, ResourceProvider, B>
export type ResourceGrantToken<S extends Resource.Site = Resource.Site, B extends symbol = symbol> = Token<
  "Grant",
  S,
  ResourceGrant,
  B
>
type WorkToken = TimerToken | ActivityToken | ChildToken
type Obligation = WorkToken | ResourceProviderToken | ResourceGrantToken
export interface PreparedSource<F extends Chart, B extends symbol = symbol> extends Source<F> {
  readonly resourceProviders: readonly ResourceProvider[]
  readonly resourceGrants: readonly ResourceGrant[]
  readonly boundOutputs: readonly BoundOutput[]
  readonly births: readonly ChildBirth[]
  readonly timer: <const S extends Timer.Timer>(
    site: S,
    ...key: Key<NoInfer<S>>
  ) => Option.Option<TimerToken<S, B>>
  readonly activity: <const S extends Activity.Any>(
    site: S,
    ...key: Key<NoInfer<S>>
  ) => Option.Option<ActivityToken<S, B>>
  readonly child: <const S extends Child.Any>(
    site: S,
    ...key: Key<NoInfer<S>>
  ) => Option.Option<ChildToken<S, B>>
  readonly resourceProvider: <const S extends Resource.Site>(
    site: S,
  ) => Option.Option<ResourceProviderToken<S, B>>
  readonly resourceGrant: <const S extends Resource.Site>(
    site: S,
    grant: GrantId,
  ) => Option.Option<ResourceGrantToken<S, B>>
}

function grantId(grant: GrantId) {
  return typeof grant === "string" ? grant : grant.id
}
function locate(program: Program, site: Site): Mount | undefined {
  try {
    return program.mounts[program.locate(site)]
  } catch {
    // Includes ambiguous references across multiple component placements.
    return undefined
  }
}
function address(mountId: string, key?: string) {
  return JSON.stringify([mountId, key ?? null])
}
function describe(manifest: Manifest, work: Pick<Work, "mountId" | "key">) {
  const mount = manifest.mounts.find((m) => m.id === work.mountId)
  const path = manifest.states.find((s) => s.id === mount?.owner)?.path
  return JSON.stringify({
    statePath: path ?? "",
    occurrence: mount?.name ?? work.mountId,
    key: work.key ?? null,
  })
}
function indexBy<A>(rows: readonly A[], key: (row: A) => string) {
  const result = new Map<string, A>()
  for (const row of rows) {
    const id = key(row)
    if (result.has(id)) fail("MigrationDispositionsMustCoverSource", id)
    result.set(id, row)
  }
  return result
}
function childBirth(snapshot: Snapshot.Frame, work: Work, mount: Mount): ChildBirth {
  const { chartName, instanceId } = snapshot
  const { revision, microstep, ordinal } = work
  if (revision === undefined || microstep === undefined || ordinal === undefined)
    return fail("MigrationChildAcknowledgementMismatch", work.ref)
  const child = { chartName: mount.tag, instanceId: Identity.child(work) }
  return Object.freeze({
    parent: Object.freeze({ chartName, instanceId }),
    child: Object.freeze(child),
    ref: work.ref,
    attempt: work.attempt,
    generation: Object.freeze({ revision, microstep, ordinal }),
    origin: Object.freeze({ mountId: work.mountId, ...(work.key !== undefined && { key: work.key }) }),
    ancestry: Object.freeze([...snapshot.ancestry.map((a) => Object.freeze({ ...a })), child]),
  })
}
export type SourceInput<F extends Chart> = Partial<Omit<Source<F>, "snapshot">> &
  ({ readonly snapshot: Snapshot.Of<F> } | { readonly chart: F; readonly snapshot: Snapshot.Frame })

function owns<F extends Chart>(
  input: SourceInput<F>,
  snapshot: Snapshot.Frame,
): snapshot is Snapshot.Of<F> {
  return !("chart" in input) || input.chart === snapshot.program.chart
}
/** Supply explicit rows for obligations stored outside the checkpoint. Native
 * members, bookmarks and provider ledgers are included even if left implicit. */
export function source<F extends Chart>(input: SourceInput<F>): PreparedSource<F> {
  return enrich(input)
}
function enrich<F extends Chart>(input: SourceInput<F>): PreparedSource<F, typeof preparation> {
  const { snapshot } = input
  if (!owns(input, snapshot)) return fail("MigrationSourceMismatch")
  const { program } = snapshot
  const manifest = input.manifest ?? program.manifest
  const members = Object.values(snapshot.work).flatMap((cohort) =>
    Object.values(cohort.rows).map((m) => ({ ...m, mountId: program.mounts[m.mount]!.id })),
  )
  const native = indexBy(members, (m) => address(m.mountId, m.key))
  const work = Object.freeze(
    (input.work ?? members).map((row) => {
      const m = native.get(address(row.mountId, row.key))
      if (!m) return row
      if (
        row.ref !== m.ref ||
        row.attempt !== m.attempt ||
        row.status !== m.status ||
        ("input" in row && !Equal.equals(row.input, m.input)) ||
        ("deadline" in row && row.deadline !== m.deadline)
      )
        fail("MigrationSourceMismatch", describe(manifest, m))
      return Object.freeze(m)
    }),
  )
  const workById = indexBy(work, (w) => address(w.mountId, w.key))
  for (const [key, m] of native)
    if (!workById.has(key)) fail("MigrationSourceMismatch", describe(manifest, m))
  const bookmarks = Object.keys(snapshot.history).map((i) => program.nodes[Number(i)]!.id)
  const history = Object.freeze([...(input.history ?? bookmarks)])
  histories.add(history)
  const retained = new Set(history)
  if (bookmarks.some((id) => !retained.has(id))) fail("MigrationHistoryMustMatchSource")
  const pending = members.flatMap((member) =>
    (member.publications ?? [])
      .filter((p) => !member.confirmed?.includes(publicationAddress(p)))
      .map((p) => ({
        id: JSON.stringify([member.ref, member.attempt, p.provider, p.path]),
        provider: p.provider,
        path: p.path,
      })),
  )
  const publications = Object.freeze([...(input.publications ?? pending)])
  if (input.publications) {
    const counts = new Map<string, number>()
    for (const p of publications)
      counts.set(publicationAddress(p), (counts.get(publicationAddress(p)) ?? 0) + 1)
    for (const p of pending) {
      const n = counts.get(publicationAddress(p))
      if (!n) return fail("CommittedPublicationMustSurviveMigration", p.id)
      counts.set(publicationAddress(p), n - 1)
    }
  }
  // Closed providers can outlive their owners. Require their exact contract
  // until the final holder, publication or detached deadline is discharged.
  const published = new Set(publications.map((p) => p.provider))
  const specified = new Set(input.resourceProviders?.map((p) => p.mountId))
  const ledgers = Object.values(snapshot.facets.providers).filter((p) => {
    const m = program.mounts[p.mount]!
    return (
      p.open ||
      snapshot.data[m.owner] ||
      specified.has(m.id) ||
      p.ledger.entries.length ||
      Object.keys(p.retention).length ||
      published.has(p.id)
    )
  })
  const resourceProviders: readonly ResourceProvider[] =
    input.resourceProviders ??
    ledgers.map((p) => ({
      id: p.id,
      mountId: program.mounts[p.mount]!.id,
    }))
  const births =
    input.births && indexBy(input.births, (b) => address(b.child.chartName, b.child.instanceId))
  const resourceGrants: readonly ResourceGrant[] =
    input.resourceGrants ??
    ledgers.flatMap((p) =>
      p.ledger.entries.map((entry) => {
        const owner = p.owners[entry.id]!
        const birth = births?.get(address(owner.chartName, owner.instanceId))
        // Without it, the grant could not be released with the child above its owner.
        if (births && !birth && isBelow(owner, snapshot)) return fail("MigrationSourceMismatch", entry.id)
        return {
          mountId: program.mounts[p.mount]!.id,
          grant: entry.id,
          owner,
          ...(birth && { ancestors: birth.ancestry.slice(0, -1) }),
          status: entry.status,
        }
      }),
    )
  const providers = indexBy(resourceProviders, (p) => p.mountId)
  const grants = indexBy(resourceGrants, (g) => address(g.mountId, grantId(g.grant)))
  for (const p of ledgers) {
    const id = program.mounts[p.mount]!.id
    const declared = providers.get(id)
    if (!declared || (declared.id !== undefined && declared.id !== p.id))
      fail("MigrationSourceMismatch", describe(manifest, { mountId: id }))
    for (const e of p.ledger.entries) {
      const given = grants.get(address(id, e.id))
      const owner = p.owners[e.id]
      if (
        !given ||
        !owner ||
        !sameOwner(given.owner, owner) ||
        (given.status !== undefined && given.status !== e.status) ||
        (typeof given.grant !== "string" &&
          (given.grant.arming !== owner.ref || given.grant.attempt !== owner.attempt))
      )
        fail("MigrationSourceMismatch", e.id)
    }
  }
  const authority = {}
  function lookup<S extends WorkSite, K extends S["kind"]>(site: S, kind: K, key: readonly string[]) {
    const mount = locate(program, site)
    const record = mount && workById.get(address(mount.id, key[0]))
    if (
      !mount ||
      !record ||
      mount.site.kind !== kind ||
      (mount.mode === "single" ? key.length !== 0 : key.length !== 1 || typeof key[0] !== "string")
    )
      return Option.none()
    return Option.some(new Token<K, S, Work, typeof preparation>(authority, kind, site, record))
  }
  const result: PreparedSource<F, typeof preparation> = {
    snapshot,
    manifest,
    history,
    work,
    publications,
    resourceProviders: Object.freeze([...resourceProviders]),
    resourceGrants: Object.freeze([...resourceGrants]),
    boundOutputs: Object.freeze([...(input.boundOutputs ?? [])]),
    births: Object.freeze((input.births ?? []).filter((b) => sameOwner(b.parent, snapshot))),
    timer: (site, ...key) => lookup(site, "Timer", key),
    activity: (site, ...key) => lookup(site, "Activity", key),
    child: (site, ...key) => lookup(site, "Child", key),
    resourceProvider: (site) => {
      const mount = locate(program, site)
      const record = mount?.site.kind === "Provider" && providers.get(mount.id)
      return record ? Option.some(new Token(authority, "Provider", site, record)) : Option.none()
    },
    resourceGrant: (site, grant) => {
      const mount = locate(program, site)
      const record = mount?.site.kind === "Provider" && grants.get(address(mount.id, grantId(grant)))
      if (!record) return Option.none()
      if (typeof grant !== "string") {
        const expected =
          typeof record.grant === "string"
            ? ledgers.find((p) => p.mount === mount?.index)?.owners[grant.id]
            : undefined
        if (
          expected
            ? expected.ref !== grant.arming || expected.attempt !== grant.attempt
            : typeof record.grant !== "string" && !Equal.equals(record.grant, grant)
        )
          return Option.none()
      }
      return Option.some(new Token(authority, "Grant", site, record))
    },
  }
  authorities.set(result, authority)
  return Object.freeze(result)
}

type Destination<T extends Obligation> = {
  Timer: Timer.Timer
  Activity: Activity.Any
  Child: Child.Any
  Provider: Resource.Site
  Grant: Resource.Site
}[T["kind"]]
type Compatible<T extends Obligation, D extends Site> =
  Key<T["reference"]> extends Key<D> ? (Key<D> extends Key<T["reference"]> ? unknown : never) : never
// Only project the child's contract and mode. Inferring an entire chart as
// the destination here recursively instantiates its client and rule types.
type ChildSite<T extends ChildToken> = Child.Any & {
  readonly mode: Key<T["reference"]> extends [] ? "single" : "each" | "batch"
}

export type Disposition =
  | { readonly _tag: "Cancel"; readonly source: WorkToken }
  | { readonly _tag: "Replace"; readonly source: WorkToken; readonly destination: WorkSite }
  | {
      readonly _tag: "Retain"
      readonly source: Obligation
      readonly destination: Site
      readonly input?: unknown
    }
  | { readonly _tag: "Release"; readonly source: ResourceGrantToken }
  | { readonly _tag: "Publish"; readonly publication: Publication }
type Issued<T extends Obligation> = Disposition & Scope<T[typeof preparation]>
const decisions = new WeakSet<object>()
function decision<const A extends Disposition>(value: A): A {
  decisions.add(value)
  return Object.freeze(value)
}
export function cancel<T extends WorkToken>(token: T): Issued<T> {
  return decision({ _tag: "Cancel", source: token })
}
export function replace<T extends ChildToken>(token: T, destination: ChildSite<NoInfer<T>>): Issued<T>
export function replace<T extends TimerToken | ActivityToken, D extends Destination<NoInfer<T>>>(
  token: T,
  destination: D & Compatible<NoInfer<T>, D>,
): Issued<T>
export function replace(token: WorkToken, destination: WorkSite): Disposition {
  return decision({ _tag: "Replace", source: token, destination })
}
export function retain<T extends ChildToken>(token: T, destination: ChildSite<NoInfer<T>>): Issued<T>
export function retain<T extends Exclude<Obligation, ChildToken>, D extends Destination<NoInfer<T>>>(
  token: T,
  destination: D & Compatible<NoInfer<T>, D>,
): Issued<T>
export function retain<
  T extends ChildToken,
  I extends Schema.Constraint,
  const A extends NoInfer<I["~type.make.in"]>,
>(
  token: T,
  destination: ChildSite<NoInfer<T>> & { readonly spec: { readonly input: I } },
  input: A & Exact<NoInfer<A>, NoInfer<I["~type.make.in"]>>,
): Issued<T>
export function retain(token: Obligation, destination: Site, ...input: readonly unknown[]): Disposition {
  return decision({ _tag: "Retain", source: token, destination, ...(input.length && { input: input[0] }) })
}
export function release<T extends ResourceGrantToken>(token: T): Issued<T> {
  return decision({ _tag: "Release", source: token })
}
export function publish(publication: Publication) {
  return decision({ _tag: "Publish", publication })
}

type Bookmark =
  | { readonly id: string; readonly action: "Clear" }
  | { readonly id: string; readonly action: "Retain"; readonly destination: string | State.Ref }
const histories = new WeakSet<readonly string[]>()
const collections = new WeakMap<readonly Bookmark[], readonly string[]>()
export const History = {
  clear(this: void, records: readonly string[]): readonly Bookmark[] {
    if (!histories.has(records)) fail("MigrationHistoryMustMatchSource")
    const result = Object.freeze(records.map((id) => History.clearRecord(id)))
    collections.set(result, records)
    return result
  },
  clearRecord(this: void, id: string): Bookmark {
    return Object.freeze({ id, action: "Clear" })
  },
  carry(this: void, id: string, destination: string | State.Ref): Bookmark {
    return Object.freeze({ id, action: "Retain", destination })
  },
}

export interface Dispositions {
  readonly history: readonly Bookmark[]
  readonly work: readonly (
    | { readonly work: Work; readonly action: "Cancel" }
    | {
        readonly work: Work
        readonly action: "Retain" | "Replace"
        readonly destination: string
        readonly input?: unknown
      }
  )[]
  /** A cancelled invocation still owes every committed publication. */
  readonly publications: readonly { readonly publication: Publication; readonly action: "Publish" }[]
  readonly resourceProviders?: readonly {
    readonly provider: ResourceProvider
    readonly action: "Retain"
    readonly destination: string
  }[]
  readonly resourceGrants?: readonly (
    | { readonly grant: ResourceGrant; readonly action: "Retain"; readonly destination: string }
    | { readonly grant: ResourceGrant; readonly action: "Release" }
  )[]
}
type Fact<R extends State.Ref> = Exclude<Walk<R>["fact"], { kind: "History" }>
type Fields<F> = F extends State.Fact ? F["fields"][keyof F["fields"]] : never
type ServicesOf<S> = S extends Schema.Constraint ? S["DecodingServices"] | S["EncodingServices"] : never
type RestoreCodecs<R extends State.Ref> = ServicesOf<
  Fields<Fact<R>> | import("./Statechart.js").Boundary<R>
>
export type RestoreServices<R extends State.Ref> =
  unknown extends RestoreCodecs<R> ? object : RestoreCodecs<R>
type Status<R extends State.Ref> =
  | { readonly _tag: "Running" | "Cancelled" | "Interrupted" }
  | { readonly _tag: "Done"; readonly value: State.Success<R> }
  | { readonly _tag: "Error"; readonly cause: Cause.Cause<State.Failure<R>> }
  | { readonly _tag: "Escalated"; readonly cause: Cause.Cause<BoundaryFailure<R>> }
export type RestoreInput<R extends State.Ref> = {
  readonly configuration: readonly Fact<R>["data"][]
  readonly history?: readonly Bookmark[]
  readonly dispositions?: Dispositions | readonly Choice[] | Readonly<Record<string, Choice>>
} & Status<R>
export type Restoration<T extends { readonly root: State.Ref }> = {
  readonly to: T
  readonly configuration: readonly Fact<T["root"]>["data"][]
  readonly dispositions: Dispositions
} & Status<T["root"]>

type Choice = Disposition & Scope<typeof preparation>
type Flat = readonly Disposition[] | Readonly<Record<string, Disposition>>
function grouped(d: Dispositions | Flat): d is Dispositions {
  return "work" in d && Array.isArray(d.work) && "history" in d && "publications" in d
}
const claims = new WeakMap<object, Obligation>()
function claim<A extends object>(token: Obligation, value: A): A {
  if (!authorities.has(token)) fail("MigrationTokenMustBelongToSource")
  claims.set(value, token)
  return Object.freeze(value)
}
function normalize(
  program: Program,
  entries: Dispositions | Flat = [],
  history?: readonly Bookmark[],
): Dispositions {
  if (grouped(entries)) {
    if (history && entries.history.length) fail("MigrationHistoryMustMatchSource")
    return history ? { ...entries, history } : entries
  }
  const work: Dispositions["work"][number][] = []
  const publications: Dispositions["publications"][number][] = []
  const resourceProviders: NonNullable<Dispositions["resourceProviders"]>[number][] = []
  const resourceGrants: NonNullable<Dispositions["resourceGrants"]>[number][] = []
  const values: readonly Disposition[] = Object.values(entries)
  for (const item of values) {
    if (!decisions.has(item)) fail("MigrationInvalidDisposition")
    if (item._tag === "Publish") {
      publications.push({ action: "Publish", publication: item.publication })
    } else if (item._tag === "Cancel") {
      work.push(claim(item.source, { work: item.source.record, action: "Cancel" }))
    } else if (item._tag === "Release") {
      resourceGrants.push(claim(item.source, { grant: item.source.record, action: "Release" }))
    } else {
      const token = item.source
      const destination =
        locate(program, item.destination)?.id ?? fail("MigrationDestinationMismatch", item.destination.name)
      if (token.kind === "Provider") {
        if (item._tag !== "Retain") fail("MigrationInvalidDisposition")
        resourceProviders.push(claim(token, { provider: token.record, action: "Retain", destination }))
      } else if (token.kind === "Grant") {
        if (item._tag !== "Retain") fail("MigrationInvalidDisposition")
        resourceGrants.push(claim(token, { grant: token.record, action: "Retain", destination }))
      } else {
        work.push(
          claim(token, {
            work: token.record,
            action: item._tag,
            destination,
            ...("input" in item && { input: item.input }),
          }),
        )
      }
    }
  }
  return { history: history ?? [], work, publications, resourceProviders, resourceGrants }
}
interface Geometry {
  readonly data: Snapshot.Data
  readonly active: readonly number[]
  readonly result: unknown
}
function geometry(
  program: Program,
  status: Snapshot.Status,
  configuration: readonly unknown[],
  result: unknown,
  history: Snapshot.History = Snapshot.empty.history,
): Geometry {
  if (!Array.isArray(configuration)) fail("InvalidConfiguration")
  const data: Record<number, object> = {}
  for (const state of configuration) {
    if (
      !isRecord(state) ||
      !State.isClass(state.constructor) ||
      !program.chart.paths.has(state.constructor)
    )
      return fail("InvalidConfiguration")
    const i = program.resolve(state.constructor)
    if (
      data[i] ||
      program.nodes[i]!.kind === "History" ||
      !(state.constructor instanceof Function) ||
      !(state instanceof state.constructor)
    )
      fail("InvalidConfiguration", program.nodes[i]!.path)
    data[i] = state
  }
  const active = Object.freeze(Object.keys(data).map(Number))
  // Check ancestry first. A missing intermediate state can otherwise look like
  // an empty choice one level higher. No entry actions or producers run here.
  for (const i of active) {
    const node = program.nodes[i]!
    if (node.parent >= 0 && !data[node.parent]) fail("SnapshotParentMustBeActive", node.path)
  }
  // Snapshot.validate also checks live cohorts and resource bindings. Only
  // project the geometry here, before those obligations have been reconciled.
  const shape = { ...program, mounts: [], requirements: [] }
  Snapshot.validate(
    shape,
    new Snapshot.Frame(
      shape,
      "restore",
      1,
      active,
      Object.freeze(data),
      { ...Snapshot.empty, history },
      status,
      result,
    ),
  )
  return { active, data, result }
}
function resultOf(value: {
  readonly _tag: Snapshot.Status
  readonly value?: unknown
  readonly cause?: unknown
}) {
  if (
    (value._tag !== "Done" && "value" in value) ||
    (value._tag !== "Error" && value._tag !== "Escalated" && "cause" in value) ||
    (value._tag === "Done" && !("value" in value))
  )
    fail("SnapshotMustMatchStatus")
  return value._tag === "Done" ? value.value : value.cause
}
function codec<R>(schema: Schema.Constraint, value: unknown, law: string) {
  const wire = Schema.toCodecJson(Schema.make<Schema.Codec<unknown, unknown, R, R>>(schema.ast))
  return Schema.encodeUnknownEffect(wire)(value).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(wire)),
    Effect.catch((error) => Effect.die(new Violation(law, error.message))),
    Effect.asVoid,
  )
}
function ordered<T>(program: Program, configuration: readonly T[]): readonly T[] {
  const index = (state: T) =>
    isRecord(state) && State.isClass(state.constructor)
      ? program.resolve(state.constructor)
      : fail("InvalidConfiguration")
  return Object.freeze([...configuration].sort((a, b) => index(a) - index(b)))
}
/** Public via the exact destination chart. */
export function restore<T extends Chart>(
  to: T,
  input: RestoreInput<T["root"]>,
): Effect.Effect<Restoration<T>, never, RestoreServices<T["root"]>> {
  return Effect.gen(function* () {
    const program = compile(to)
    const { active, data, result } = geometry(program, input._tag, input.configuration, resultOf(input))
    for (const i of active) {
      const node = program.nodes[i]!
      const def = State.definition(node.ref)
      yield* codec<RestoreServices<T["root"]>>(def.struct, data[i], "InvalidConfiguration")
    }
    if (input._tag === "Done" || input._tag === "Error" || input._tag === "Escalated") {
      const schema = input._tag === "Done" ? to.spec.output : Schema.Cause(to.spec.error, Schema.Defect())
      yield* codec<RestoreServices<T["root"]>>(schema, result, "InvalidTerminalResult")
    }
    const { history, dispositions, configuration, ...status } = input
    return Object.freeze({
      ...status,
      to,
      configuration: ordered(program, configuration),
      dispositions: normalize(program, dispositions, history),
    })
  })
}

export interface Declaration<F extends Chart, T extends Chart, R extends Schema.Constraint, Services> {
  readonly migrationId: string
  readonly from: F
  readonly to: T
  readonly rejection: R
  readonly migrate: (
    source: PreparedSource<NoInfer<F>, typeof preparation>,
  ) => Effect.Effect<Restoration<NoInfer<T>>, NoInfer<R["Type"]>, Services>
}
const declarations = new WeakSet<object>()
export function make<const F extends Chart, const T extends Chart, R extends Schema.Constraint, Services>(
  declaration: Declaration<F, T, R, Services>,
): Declaration<F, T, R, Services> {
  if (
    !declaration.migrationId ||
    !isChart(declaration.from) ||
    !isChart(declaration.to) ||
    declaration.from.name !== declaration.to.name ||
    !Schema.isSchema(declaration.rejection) ||
    typeof declaration.migrate !== "function"
  )
    fail("InvalidMigrationIdentity")
  checkPlace("migration", declaration.migrationId)
  declarations.add(declaration)
  return Object.freeze(declaration)
}
export function isDeclaration(value: unknown): boolean {
  return typeof value === "object" && value !== null && declarations.has(value)
}

function account<T>(
  tokens: readonly T[],
  consumed: readonly T[],
  law = "MigrationDispositionsMustCoverSource",
  detail?: (row: T) => string,
) {
  const due = new Set<T>()
  for (const token of tokens) {
    if (due.has(token)) fail(law, detail?.(token))
    due.add(token)
  }
  for (const token of consumed) if (!due.delete(token)) fail(law, detail?.(token))
  for (const token of due) fail(law, detail?.(token))
}
function bookmark(program: Program, target: string | State.Ref) {
  const node = program.nodes.find((n) =>
    typeof target === "string" ? n.id === target || n.path === target : n.ref === target,
  )
  if (
    !node?.fallback ||
    node.parent < 0 ||
    !program.nodes[node.fallback.target]?.ancestors.slice(1).includes(node.parent)
  )
    return fail("MigrationHistoryMustMatchDestination")
  return { node, owner: program.nodes[node.parent]!, depth: node.fallback.depth }
}
/** Map the saved subtree by relative path, rebuilding each value through
 * the destination constructor. Snapshot validation checks completeness. */
function carryHistory<F extends Chart>(
  from: PreparedSource<F>,
  program: Program,
  choices: readonly Bookmark[],
) {
  const collection = collections.get(choices)
  if (collection && collection !== from.history) fail("MigrationHistoryMustMatchSource")
  account(
    from.history,
    choices.map((h) => h.id),
  )
  const history: Record<number, Snapshot.Data> = {}
  const prior = from.snapshot.program
  for (const h of choices) {
    if (h.action === "Clear") continue
    const before = bookmark(prior, h.id)
    const after = bookmark(program, h.destination)
    if (before.depth !== after.depth || before.owner.kind !== after.owner.kind || history[after.node.index])
      fail("MigrationHistoryMustMatchDestination", h.id)
    const record = from.snapshot.history[before.node.index] ?? fail("MigrationHistoryMustMatchSource", h.id)
    const data: Record<number, object> = {}
    for (const [index, value] of Object.entries(record)) {
      const n = prior.nodes[Number(index)]!
      const path =
        n.path === before.owner.path
          ? ""
          : n.path.slice(before.owner.path.length ? before.owner.path.length + 1 : 0)
      const target = [after.owner.path, path].filter(Boolean).join(".")
      const node = program.nodes.find((v) => v.path === target)
      if (!node || node.kind !== n.kind || !node.ancestors.includes(after.owner.index))
        return fail("MigrationHistoryMustMatchDestination", target)
      const props = Object.fromEntries(Object.entries(value).filter(([k]) => k !== "_tag"))
      try {
        data[node.index] = node.build(
          node.kind === "Done" ? props.value : node.kind === "Error" ? props.error : props,
        )
      } catch (cause) {
        return fail("MigrationHistoryMustMatchDestination", target, cause)
      }
    }
    history[after.node.index] = Object.freeze(data)
  }
  return Object.freeze(history)
}
function sameOwner(a: Snapshot.Identity, b: Snapshot.Identity) {
  return a.chartName === b.chartName && a.instanceId === b.instanceId
}
/** Whether another machine started this one. */
function isBelow(owner: Snapshot.Identity, self: Snapshot.Identity) {
  return owner.instanceId.startsWith("child-") && !sameOwner(owner, self)
}
/** The machines started by another one that hold a grant of this one or wait for it. A durable engine adds their births
 * to the source. */
export function grantHolders(snapshot: Snapshot.Frame): readonly Snapshot.Identity[] {
  return Object.values(snapshot.facets.providers).flatMap((p) =>
    Object.values(p.owners).filter((owner) => isBelow(owner, snapshot)),
  )
}
function belongsToCancelledChild(grant: ResourceGrant, cancelled: readonly ChildBirth[]) {
  return cancelled.some(
    (b) => sameOwner(grant.owner, b.child) || grant.ancestors?.some((a) => sameOwner(a, b.child)),
  )
}
// A version names behavior that schemas cannot prove. It cannot make two
// different key, value, material or failure shapes safe to use interchangeably.
function sameResource(a: Resource.Base, b: Resource.Base) {
  if (a === b) return true
  if (
    (a.success ?? "Retain") !== (b.success ?? "Retain") ||
    !Equal.equals(a.classification?.names, b.classification?.names)
  )
    return false
  const schemas = ({ spec, scope, evidence }: Resource.Base) => [
    spec.key,
    spec.resource,
    spec.material ?? spec.resource,
    spec.profile ?? Schema.Void,
    spec.acquisitionError ?? Schema.Never,
    spec.preparationError ?? Schema.Never,
    scope ?? Schema.Never,
    evidence ?? Schema.Never,
  ]
  const next = schemas(b)
  return schemas(a).every(
    (schema, i) =>
      schema.ast === next[i]!.ast ||
      Protocol.same(Schema.toRepresentation(schema), Schema.toRepresentation(next[i]!)),
  )
}
function checkResources<F extends Chart>(
  from: PreparedSource<F>,
  program: Program,
  dispositions: Dispositions,
  cancelled: readonly ChildBirth[],
  manifest: Manifest,
  allowProviderMoves: boolean,
) {
  const providers = dispositions.resourceProviders ?? []
  const grants = dispositions.resourceGrants ?? []
  account(
    from.resourceProviders,
    providers.map((r) => r.provider),
    "MigrationSourceResourceProviderMustBeDispositioned",
    (p) => describe(from.manifest, p),
  )
  account(
    from.resourceGrants,
    grants.map((r) => r.grant),
    "MigrationSourceResourceGrantMustBeDispositioned",
    (g) => describe(from.manifest, { mountId: g.mountId, key: grantId(g.grant) }),
  )
  const ledgers = from.snapshot.facets.providers
  const destinations = new Set<string>()
  for (const { provider, destination, action } of providers) {
    const old = from.snapshot.program.mounts.find((m) => m.id === provider.mountId)
    const next = program.mounts.find((m) => m.id === destination)
    const prior = from.manifest.lineage?.providers[provider.mountId]
    const contract = provider.contract ?? prior
    const named = manifest.lineage?.providers[destination]
    const saved = Protocol.providerId(from.snapshot, { id: provider.mountId }, ledgers)
    const original = ledgers[saved]?.alias?.origin ?? provider.mountId
    if (!allowProviderMoves && provider.mountId !== destination)
      fail("MigrationResourceProviderMoveUnsupported", describe(from.manifest, provider))
    if (
      action !== "Retain" ||
      destinations.has(destination) ||
      (original !== destination && program.mounts.some((m) => m.id === original)) ||
      (provider.mountId !== destination &&
        original !== destination &&
        !!ledgers[Protocol.providerId(from.snapshot, { id: destination })]) ||
      old?.site.kind !== "Provider" ||
      next?.site.kind !== "Provider" ||
      next.tag !== old.tag ||
      (prior !== undefined && contract !== prior) ||
      // Two versions must match. If one side has none, only the same Resource will do.
      (contract === undefined || named === undefined
        ? old.site.source !== next.site.source
        : contract !== named || !sameResource(old.site.source, next.site.source)) ||
      !Equal.equals(old.options.profile, next.options.profile) ||
      old.options.exclusive !== next.options.exclusive ||
      !Equal.equals(old.options.discipline, next.options.discipline) ||
      old.site.source.expiration?.name !== next.site.source.expiration?.name
    )
      fail("MigrationResourceProviderMismatch", describe(from.manifest, provider))
    destinations.add(destination)
  }
  for (const entry of grants) {
    if (entry.action === "Release") {
      if (!belongsToCancelledChild(entry.grant, cancelled))
        fail("MigrationResourceGrantReleaseRequiresCancelledSubtree", grantId(entry.grant.grant))
    } else if (
      !providers.some(
        (r) => r.provider.mountId === entry.grant.mountId && r.destination === entry.destination,
      )
    )
      fail("MigrationResourceGrantMismatch", describe(from.manifest, entry.grant))
  }
  for (const output of from.boundOutputs) {
    const entry = dispositions.work.find(
      (w) => w.work.ref === output.ref && w.work.attempt === output.attempt,
    )
    if (entry?.work.status === "Waiting" && entry.action === "Cancel") continue
    if (
      entry?.action !== "Retain" ||
      (entry.work.status !== "Waiting" &&
        (output.status !== "Authorized" || entry.work.status !== "Running"))
    )
      return fail("MigrationBoundOutputObligationRequiresItsLiveAttempt", output.ref)
    const dest = program.mounts.find((m) => m.id === entry.destination)
    const use = dest?.uses.find((u) => u.direction === "Output" && useKey(u) === output.use)
    if (!use || !dest || program.bindings[dest.index]?.[output.use] !== undefined)
      fail("MigrationBoundOutputObligationRequiresItsOutputUse", output.use)
    const binding = from.snapshot.facets.delegations[output.use]
    if (
      !binding ||
      "scope" in binding ||
      !Equal.equals(binding, output.binding) ||
      !Equal.equals(binding, entry.work.bindings?.[output.use])
    )
      fail("MigrationBoundOutputObligationMustMatchItsBirthDelegation", output.use)
  }
}
function compatibleInput(m: Mount, choice: Exclude<Dispositions["work"][number], { action: "Cancel" }>) {
  if (m.site.kind === "Provider") return fail("MigrationDestinationMismatch", m.name)
  const input = m.inputPlan?.durable ?? m.site.spec.input
  if ("input" in choice) {
    if (m.site.kind !== "Child" || !input) return fail("MigrationChildRetentionInputNotAccepted", m.name)
    try {
      return Schema.make<Schema.Top>(input.ast).make(choice.input)
    } catch (cause) {
      return fail("MigrationChildRetentionInputNotAccepted", m.name, cause)
    }
  }
  const value = choice.work.input
  if (input ? !Schema.is(Schema.make<Schema.Top>(input.ast))(value) : value !== undefined)
    fail(
      choice.work.status === "Waiting"
        ? "MigrationWaitingActivityMismatch"
        : "MigrationRetentionInputNotAccepted",
      m.name,
    )
  return value
}
function validateWork<F extends Chart>(
  from: PreparedSource<F>,
  program: Program,
  geometry: Geometry,
  status: Snapshot.Status,
  choices: Dispositions["work"],
  providers: Dispositions["resourceProviders"],
  aliases: readonly RetainedAddress[],
) {
  const due = new Set(from.work)
  const assigned = new Set<string>()
  const cancelled: ChildBirth[] = []
  const inputs = new Map<Work, unknown>()
  const origins = new Map(aliases.map((a) => [a.ref, a.origin]))
  const sourceMounts = new Map(from.snapshot.program.mounts.map((m) => [m.id, m]))
  const destinations = new Map(program.mounts.map((m) => [m.id, m]))
  for (const choice of choices) {
    const { work, action } = choice
    if (action !== "Cancel" && action !== "Retain" && action !== "Replace")
      fail("MigrationInvalidDisposition")
    const before = sourceMounts.get(work.mountId)
    const kind = before?.site.kind
    const detail = () => describe(from.manifest, work)
    if (!due.delete(work))
      fail(
        kind ? "Migration" + kind + "DispositionMustBeUnique" : "MigrationDispositionsMustCoverSource",
        detail(),
      )
    if (before && kind === "Child" && action !== "Retain" && work.status === "Running") {
      const birth = childBirth(
        from.snapshot,
        { ...work, mountId: origins.get(work.ref) ?? work.mountId },
        before,
      )
      if (from.births.length && !from.births.some((b) => Equal.equals(b, birth)))
        fail("MigrationChildCancellationAcknowledgementMismatch", detail())
      cancelled.push(birth)
    }
    if (action === "Cancel") continue
    const next = destinations.get(choice.destination)
    if (!next || !kind || next.site.kind !== kind || kind === "Provider" || !before)
      return fail("MigrationDestinationMismatch", choice.destination)
    if (
      (before.mode === "single") !== (next.mode === "single") ||
      (next.mode === "single") !== (work.key === undefined)
    )
      fail("Migration" + kind + "DispositionModeMismatch", detail() + " → " + next.mode)
    if (status !== "Running")
      fail(
        "Migration" +
          kind +
          (action === "Retain" ? "Retention" : "Replacement") +
          "RequiresRunningDestination",
        status,
      )
    if (!geometry.data[next.owner])
      fail(
        action === "Replace"
          ? "Migration" +
              kind +
              (kind === "Activity" ? "ReplacementMustBeStarted" : "ReplacementMustBeArmed")
          : "Migration" + kind + "DestinationMustResolve",
        describe(program.manifest, { ...work, mountId: next.id }),
      )
    const id = address(next.id, work.key)
    if (assigned.has(id)) fail("Migration" + kind + "DestinationMustBeUnique", detail())
    assigned.add(id)
    if (action === "Replace") {
      if (kind === "Activity" && work.status === "Running")
        fail("MigrationRunningActivityCannotReplace", detail())
      if (kind === "Activity" && work.status === "Waiting")
        fail("MigrationWaitingActivityMismatch", "Replacement")
      continue
    }
    if (kind === "Activity" && work.status === "Waiting") {
      if (before.id !== next.id) fail("MigrationWaitingActivityMismatch", "Address")
      if (
        !before.uses.length ||
        !Equal.equals(before.uses.map(useKey), next.uses.map(useKey)) ||
        before.tag !== next.tag ||
        work.refusal !== undefined
      )
        fail("MigrationWaitingActivityMismatch", "Admission")
      for (const use of next.uses) {
        const provider = program.bindings[next.index]![useKey(use)]
        const retained =
          provider === undefined
            ? undefined
            : providers?.find((r) => r.destination === program.mounts[provider]!.id)
        const binding = retained
          ? {
              provider: Protocol.providerId(
                from.snapshot,
                { id: retained.provider.mountId },
                from.snapshot.facets.providers,
              ),
            }
          : Protocol.bindingFor(program, from.snapshot, next, use, {
              delegations: from.snapshot.facets.delegations,
              book: from.snapshot.facets.providers,
            })
        if (!Equal.equals(binding, work.bindings?.[useKey(use)]))
          fail("MigrationWaitingActivityMismatch", "Admission")
        if (provider === undefined) continue
        const supplier = program.mounts[provider]!
        const capacity = supplier.options.capacity
        if (
          !geometry.data[supplier.owner] ||
          (typeof capacity === "number" &&
            capacity > 0 &&
            work.claims?.some((c) => c.provider === binding.provider && c.permits > capacity))
        )
          fail("MigrationWaitingActivityMismatch", "Unavailable")
      }
    }
    if (kind === "Activity" && work.status === "Publishing" && before.id !== next.id)
      fail("MigrationPublishingActivityRetentionRequiresExactAddress", detail())
    if (
      kind !== "Timer" &&
      (before.tag !== next.tag ||
        before.declaration.retry?.name !== next.declaration.retry?.name ||
        before.declaration.retry?.spec.version !== next.declaration.retry?.spec.version ||
        !Equal.equals(before.uses.map(useKey), next.uses.map(useKey)))
    )
      fail("Migration" + kind + "RetentionContractMismatch", detail())
    inputs.set(work, compatibleInput(next, choice))
  }
  for (const work of due) {
    const kind = sourceMounts.get(work.mountId)?.site.kind
    fail(
      kind ? "MigrationSource" + kind + "MustBeDispositioned" : "MigrationDispositionsMustCoverSource",
      describe(from.manifest, work),
    )
  }
  return { cancelled, inputs }
}

export interface TimerRequest {
  readonly ancestry: readonly Snapshot.Identity[]
  readonly meta: StepMeta
  readonly timer: Deadline.TimerArgs
}
export interface ChildRequest {
  readonly child: Snapshot.Identity
  readonly birth: ChildBirth
  /** The child or machines below it whose grants the migration releases. Refuse to cancel the child if one of them
   * would keep running, because the next machine can use its grant at once. */
  readonly holders?: readonly Snapshot.Identity[]
}
export interface PrepareOptions<E = never, R = never> extends Options {
  /** Drivers that cannot persist a provider address change must refuse it before cancellation. */
  readonly allowProviderMoves?: boolean
  readonly aliases?: readonly RetainedAddress[]
  readonly manifest?: Manifest
  readonly resolveTimer?: (request: TimerRequest) => Effect.Effect<DateTime.Utc, E, R>
  readonly cancelChild?: (request: ChildRequest) => Effect.Effect<ChildAcknowledgement, E, R>
}
function transform<F extends Chart, T extends Chart, R extends Schema.Constraint, Services>(
  declaration: Declaration<F, T, R, Services>,
  input: Source<NoInfer<F>>,
  options: Options & Pick<PrepareOptions, "allowProviderMoves" | "manifest" | "aliases">,
) {
  return Effect.suspend(() => {
    const destination = options.manifest
    if (
      !isDeclaration(declaration) ||
      input.snapshot.program.chart !== declaration.from ||
      input.manifest.name !== declaration.from.name ||
      (destination && destination.name !== declaration.to.name)
    )
      fail("MigrationSourceMismatch")
    validate(input.snapshot.program, input.snapshot, options.aliases, options)
    const from = enrich<F>(input)
    return Effect.map(declaration.migrate(from), (value) => {
      if (value.to !== declaration.to) fail("MigrationDestinationMismatch")
      const program = compile(value.to)
      const { dispositions } = value
      const { work, publications } = dispositions
      for (const row of [
        ...work,
        ...(dispositions.resourceProviders ?? []),
        ...(dispositions.resourceGrants ?? []),
      ]) {
        const token = claims.get(row)
        if (token && authorities.get(token) !== authorities.get(from))
          fail("MigrationDispositionMustBelongToSource")
      }
      if (publications.some((p) => p.action !== "Publish")) fail("CommittedPublicationMustSurviveMigration")
      account(
        from.publications,
        publications.map((p) => p.publication),
        from.work.some((w) => !from.snapshot.program.mounts.some((m) => m.id === w.mountId))
          ? "MigrationDispositionsMustCoverSource"
          : "CommittedPublicationMustSurviveMigration",
      )
      const history = carryHistory(from, program, dispositions.history)
      const shape = geometry(program, value._tag, value.configuration, resultOf(value), history)
      const { cancelled, inputs } = validateWork(
        from,
        program,
        shape,
        value._tag,
        work,
        dispositions.resourceProviders,
        options.aliases ?? [],
      )
      checkResources(
        from,
        program,
        dispositions,
        cancelled,
        destination ?? program.manifest,
        options.allowProviderMoves !== false,
      )
      const restoration: Restoration<T> = { ...value, configuration: ordered(program, value.configuration) }
      return { from, program, restoration, shape, history, cancelled, inputs }
    })
  })
}
function acknowledge<E, R>(
  births: readonly ChildBirth[],
  { resourceGrants = [] }: Dispositions,
  options: PrepareOptions<E, R>,
) {
  return Effect.forEach(
    births,
    (birth) =>
      Effect.gen(function* () {
        const cancelChild =
          options.cancelChild ?? fail("MigrationActiveChildCancellationRequiresSaga", birth.ref)
        const holders = resourceGrants.flatMap(({ action, grant }) =>
          action === "Release" && belongsToCancelledChild(grant, [birth]) ? [grant.owner] : [],
        )
        const ack = yield* cancelChild({ birth, child: birth.child, holders })
        if (ack.status !== "cancelled" || !Equal.equals(ack.birth, birth))
          fail("MigrationChildCancellationAcknowledgementMismatch", birth.ref)
      }),
    { discard: true },
  )
}
/** Apply a transformation to an already decoded source. A fresh set of
 * capabilities is minted for every evaluation, even for the same frame. */
export function evaluate<
  F extends Chart,
  T extends Chart,
  R extends Schema.Constraint,
  Services,
  E = never,
  Env = never,
>(
  declaration: Declaration<F, T, R, Services>,
  input: Source<NoInfer<F>>,
  options: PrepareOptions<E, Env> = {},
): Effect.Effect<Restoration<T>, R["Type"] | E, Services | Env> {
  return Effect.flatMap(reconcile(declaration, input, options, true), ({ restoration, cancelled }) =>
    Effect.as(acknowledge(cancelled, restoration.dispositions, options), restoration),
  )
}

/** Persist these alongside the checkpoint when an occurrence changes address.
 * A delivery for an old address must also match the exact, still-live Ref. */
export interface RetainedAddress {
  readonly ref: string
  readonly origin: string
  readonly destination: string
}
export interface Prepared<T extends Chart> extends Decision {
  readonly restoration: Restoration<T>
  readonly retained: readonly Snapshot.Member[]
  readonly aliases: readonly RetainedAddress[]
  readonly withdrawn: readonly BoundOutput[]
  readonly cancelled: readonly ChildBirth[]
}
export function resolve(
  frame: Snapshot.Frame,
  header: Delivery.Header,
  aliases: readonly RetainedAddress[],
) {
  const alias = aliases.find((a) => a.origin === header.mountId && a.ref === header.packet.ref)
  return Delivery.resolve(frame, alias ? { ...header, mountId: alias.destination } : header)
}

// A fork receives just the decoded frame. Keep only aliases checked by prepare
// or the decoding driver. A mismatched reference alone cannot prove a rename.
const validatedAliases = new WeakMap<Snapshot.Frame, readonly RetainedAddress[]>()
export function validateFork(program: Program, frame: Snapshot.Frame, options: Protocol.Options) {
  validate(program, frame, validatedAliases.get(frame), options)
}
export function inheritAliases(from: Snapshot.Frame, to: Snapshot.Frame) {
  const aliases = validatedAliases.get(from)
  if (aliases) validatedAliases.set(to, aliases)
}

/** Check renamed arming tuples against their committed original addresses.
 * The shadow mounts exist only for validation. All other Snapshot invariants,
 * including the input, retry, authority, generation and delivery checks, apply. */
export function validate(
  program: Program,
  frame: Snapshot.Frame,
  aliases: readonly RetainedAddress[] = [],
  options: Protocol.Options = {},
) {
  if (frame.program !== program) fail("SnapshotMustBelongToChart")
  if (!aliases.length) return Snapshot.validate(program, frame, options)
  const byRef = indexBy(aliases, (a) => a.ref)
  const mounts = [...program.mounts]
  const bindings = [...program.bindings]
  const work: Record<number, Snapshot.Cohort> = {}
  const indices = new Map<string, number>()
  for (const [id, cohort] of Object.entries(frame.work)) {
    const m = program.mounts[Number(id)] ?? fail("InvalidArming", id)
    const parts = new Map<string, Record<string, Snapshot.Member>>()
    for (const [key, member] of Object.entries(cohort.rows)) {
      if (member.mount !== m.index) fail("InvalidArming", m.name)
      const alias = byRef.get(member.ref)
      if (alias && (alias.destination !== m.id || !alias.origin)) fail("InvalidOccurrenceRef", m.name)
      const origin = alias?.origin ?? m.id
      const part = parts.get(origin) ?? {}
      part[key] = member
      parts.set(origin, part)
    }
    if (!parts.size) work[m.index] = cohort
    let first = true
    for (const [origin, part] of parts) {
      const index = first ? m.index : mounts.length
      first = false
      mounts[index] = { ...m, id: origin, index }
      bindings[index] = program.bindings[m.index]!
      for (const [key, member] of Object.entries(part)) {
        indices.set(member.ref, index)
        if (index !== m.index) part[key] = { ...member, mount: index }
      }
      work[index] = { ...cohort, rows: part }
    }
  }
  const providers = Object.fromEntries(
    Object.entries(frame.facets.providers).map(([id, p]) => {
      const owners = Object.fromEntries(
        Object.entries(p.owners).map(([key, owner]) => [
          key,
          { ...owner, mount: indices.get(owner.ref) ?? owner.mount },
        ]),
      )
      return [id, { ...p, owners }]
    }),
  )
  const view = { ...program, mounts, bindings }
  Snapshot.validate(
    view,
    new Snapshot.Frame(
      view,
      frame.instanceId,
      frame.seq,
      frame.active,
      frame.data,
      { ...frame.facets, work, providers },
      frame._tag,
      frame.result,
    ),
    options,
  )
  validatedAliases.set(
    frame,
    aliases.filter((a) => indices.has(a.ref)).map((a) => ({ ...a })),
  )
}

function migrateLedgers<F extends Chart>(
  from: PreparedSource<F>,
  program: Program,
  d: Dispositions,
  retained: readonly Snapshot.Member[],
  book: Protocol.LedgerTable,
  plan: Intent[],
): Protocol.LedgerTable {
  const next = { ...book }
  const indices = new Map(retained.map((m) => [m.ref, m.mount]))
  const providers = new Map(d.resourceProviders?.map((r) => [r.provider.mountId, r.destination]))
  const released = new Set(
    d.resourceGrants?.flatMap((entry) =>
      entry.action === "Release" ? [address(entry.grant.mountId, grantId(entry.grant.grant))] : [],
    ),
  )
  for (const provider of Object.values(from.snapshot.facets.providers)) {
    const id = from.snapshot.program.mounts[provider.mount]!.id
    const destination = providers.get(id) ?? id
    const m = program.mounts.find((mount) => mount.id === destination)
    if (!providers.has(id)) {
      // An idle provider keeps its count. Give it the destination's profile, or
      // nothing could read it while it stays closed.
      if (m?.site.kind !== "Provider") delete next[provider.id]
      else
        next[provider.id] = Object.freeze({
          ...provider,
          mount: m.index,
          resource: m.site.source,
          profile: m.options.profile,
        })
      continue
    }
    if (m?.site.kind !== "Provider")
      return fail("MigrationResourceProviderMismatch", describe(from.manifest, { mountId: id }))
    const owners = { ...provider.owners }
    const entries = provider.ledger.entries.filter((entry) => {
      const owner = owners[entry.id]!
      if (!released.has(address(id, entry.id))) {
        const mount = indices.get(owner.ref)
        if (mount !== undefined) owners[entry.id] = { ...owner, mount }
        return true
      }
      delete owners[entry.id]
      if (entry.status === "Granted") {
        if (entry.id !== Protocol.grantId(owner.ref, owner.attempt, provider.id, entry.path))
          return fail("MigrationResourceGrantMismatch", entry.id)
        const claim = {
          ...entry,
          provider: provider.id,
          grant: { id: entry.id, arming: owner.ref, attempt: owner.attempt },
        }
        plan.push({
          _tag: "Release",
          provider,
          acquisition: Protocol.acquisition(provider, claim),
          disposition: "Cancelled",
        })
      }
      return false
    })
    const ledger =
      entries.length === provider.ledger.entries.length
        ? provider.ledger
        : Object.freeze({ ...provider.ledger, entries: Object.freeze(entries) })
    const { alias, ...original } = provider
    const origin = alias?.origin ?? id
    next[provider.id] = Object.freeze({
      ...original,
      ...(origin !== destination && { alias: Object.freeze({ origin, destination }) }),
      ledger,
      owners: Object.freeze(owners),
      resource: m.site.source,
      mount: m.index,
    })
  }
  return next
}
/** A surviving family key stays spent until it leaves the mapping. */
function interrupted(member: Snapshot.Member, mount: number): Snapshot.Member {
  const {
    deadline: _deadline,
    publications: _outputs,
    confirmed: _confirmed,
    publicationRetry: _retry,
    ...rest
  } = member
  return Object.freeze({
    ...rest,
    mount,
    status: "Settled",
    exit: Exit.interrupt(),
    ...(member.delivery && { delivery: Object.freeze({ ...member.delivery, finished: true }) }),
  })
}
function arming<F extends Chart, T extends Chart>(
  from: PreparedSource<F>,
  program: Program,
  restoration: Restoration<T>,
  history: Snapshot.History,
  shape: Geometry,
  inputs: ReadonlyMap<Work, unknown>,
  meta: StepMeta,
  options: Options,
  priorAliases: readonly RetainedAddress[],
  offline: boolean,
) {
  const previous = from.snapshot
  const { chartName, instanceId } = previous
  const { ancestors, depth, delegations } = previous.facets
  const running = restoration._tag === "Running"
  const active = running ? shape.active : []
  const plan: Intent[] = []
  const retained: Snapshot.Member[] = []
  const aliases: RetainedAddress[] = []
  const prior = new Map(priorAliases.map((a) => [a.ref, a]))
  const retiring: Snapshot.Member[] = []
  const suppressed = new Set<number>()
  const replacements = new Set<string>()
  const destinations = new Map(program.mounts.map((m) => [m.id, m]))
  const originals = new Map(previous.program.mounts.map((m) => [m.id, m]))
  const initial: Record<number, { token: string; rows: Record<string, Snapshot.Member> }> = {}
  const claimed = new Set(
    restoration.dispositions.work.flatMap((c) =>
      c.action === "Cancel" ? [] : [address(c.destination, c.work.key)],
    ),
  )
  function seed(member: Snapshot.Member, old: Mount, next: Mount) {
    // Even a cancelled key keeps its original ref while it remains mapped.
    const origin = prior.get(member.ref)?.origin ?? old.id
    if (next.id !== origin) aliases.push({ origin, ref: member.ref, destination: next.id })
    const cohort = (initial[next.index] ??= { token: previous.work[old.index]!.token, rows: {} })
    cohort.rows[Snapshot.slot(member.key)] = member
    suppressed.add(next.index)
  }
  for (const choice of restoration.dispositions.work) {
    const { work } = choice
    const old = originals.get(work.mountId)
    // Offline evaluation can cancel an external obligation by identity.
    // A durable preparation must have the complete, decoded member.
    if (!old && offline && choice.action === "Cancel") continue
    if (!old) return fail("MigrationSourceMismatch", work.mountId)
    const member =
      Snapshot.member(previous, old.index, work.key) ?? fail("MigrationSourceMismatch", work.ref)
    if (choice.action !== "Retain") {
      if (member.status === "Running" && old.site.kind === "Activity") plan.push({ _tag: "Stop", member })
      if (old.site.kind === "Activity" && (member.status === "Running" || member.status === "Waiting"))
        retiring.push(member)
      if (choice.action === "Replace") replacements.add(address(choice.destination, work.key))
      else {
        const destination = destinations.get(work.mountId)
        if (
          destination &&
          destination.site.kind !== "Child" &&
          destination.site.kind === old.site.kind &&
          running &&
          shape.data[destination.owner] &&
          !claimed.has(address(destination.id, work.key))
        ) {
          if (destination.mode === "single") suppressed.add(destination.index)
          else if (work.key !== undefined) seed(interrupted(member, destination.index), old, destination)
        }
      }
      continue
    }
    const mount = destinations.get(choice.destination)!
    const saved = Object.freeze({ ...member, mount: mount.index, input: inputs.get(work) })
    retained.push(saved)
    seed(saved, old, mount)
  }
  for (const cohort of Object.values(initial)) {
    Object.freeze(cohort.rows)
    Object.freeze(cohort)
  }
  // Do not re-enter existing providers or cohorts. Reopening an old provider
  // silently promotes its waiters without recording their Wake duties.
  const book = migrateLedgers(
    from,
    program,
    restoration.dispositions,
    retained,
    options.book ?? previous.facets.providers,
    plan,
  )
  for (const p of Object.values(previous.facets.providers)) if (p.open) suppressed.add(book[p.id]!.mount)
  const nodes = program.nodes.map((node) => ({
    ...node,
    mounts: node.mounts.filter((i) => !suppressed.has(i)),
  }))
  const before = new Snapshot.Frame(program, instanceId, previous.seq, shape.active, shape.data, {
    ...previous.facets,
    work: initial,
  })
  const families = [...program.families]
  const env = {
    chartName,
    instanceId,
    ancestors,
    depth,
    data: shape.data,
    program,
    get work(): Snapshot.Work {
      return set.visible
    },
  }
  // A machine that ended before it started was never given its Resources. It
  // needs none as long as it is given no states either. One that has a provider
  // did start. It can still owe an expiry, and that step asks for the Resources.
  const started =
    previous.active.length ||
    shape.active.length ||
    Object.keys(delegations).length ||
    Object.keys(previous.facets.providers).length
  const requirements = started ? program.requirements : []
  const set: Workset = new Workset({
    ancestors: previous.facets.ancestors,
    chartName,
    instanceId,
    program: { ...program, nodes, families, requirements },
    meta,
    before,
    index: 0,
    depth,
    options: { ...options, book, delegations },
    record: (intent) => plan.push(intent),
    enqueue: () => {
      /* Restoration never dispatches lifecycle events. */
    },
    produce: (input, scope, extras) => {
      const value: unknown =
        typeof input === "function" ? input({ state: shape.data[scope.owner], meta, ...extras }) : input
      return isQuery(value) ? value.run(reader(env, scope)) : value
    },
  })
  for (const member of retiring) set.transaction.release(member, "Cancelled")
  for (const i of program.providers) {
    const m = program.mounts[i]!
    if (!active.includes(m.owner)) set.transaction.close(m)
  }
  for (const i of active) set.beforeEntry(i)
  for (const i of active) set.afterEntry(i)
  // Reconcile retained fixed cohorts once. Open families keep reconciling
  // against the previous view until they reach a fixed point.
  for (const i of suppressed) if (program.mounts[i]!.mode === "batch") families.push(i)
  if (families.length > program.families.length) {
    set.reconcile()
    families.length = program.families.length
  }
  let pass = 0
  while (set.reconcile()) if (++pass > 256) fail("MicrostepLimitExceeded")
  for (const i of program.providers) {
    const mount = program.mounts[i]!
    if (active.includes(mount.owner)) set.transaction.resize(mount, set.capacity(mount))
  }
  set.transaction.flush()
  for (const provider of Object.values(previous.facets.providers)) {
    const updated = set.transaction.book[provider.id]
    if (!updated?.open) continue
    const original = new Map(provider.ledger.entries.map((e) => [e.id, e.status]))
    const ledger = Protocol.reconcile(updated.ledger)
    if (ledger !== updated.ledger) {
      // A release requested for a child is independent of local attempts.
      // Ensure its newly available capacity participates in the same queue.
      set.transaction.open(program.mounts[updated.mount]!, ledger.capacity, updated.profile)
    }
    for (const e of ledger.entries) {
      if (e.status !== "Granted" || original.get(e.id) !== "Waiting") continue
      const target = updated.owners[e.id]!
      const issued = plan.findIndex(
        (i) => i._tag === "Wake" && i.target.ref === target.ref && i.target.attempt === target.attempt,
      )
      const member = retained.find((r) => r.ref === target.ref && r.attempt === target.attempt)
      if (
        member?.status === "Waiting" &&
        Object.values(member.bindings ?? {}).every((b) => {
          const local = set.transaction.book[b.provider]
          return !b.foreign && local && sameOwner(previous, local)
        })
      ) {
        if (issued !== -1) plan.splice(issued, 1)
        set.accept({
          _tag: "Ready",
          ref: member.ref,
          mount: member.mount,
          attempt: member.attempt,
          ...(member.key !== undefined && { key: member.key }),
        })
        const admitted = set.rows[member.mount]?.rows[Snapshot.slot(member.key)]
        if (!admitted || admitted.refusal !== undefined || admitted.status !== "Running")
          fail("MigrationWaitingActivityMismatch", "Unavailable")
      } else if (issued < 0) plan.push({ _tag: "Wake", target })
    }
  }
  // Capacity and Wake decisions have already been made against the restored view.
  const work = set.finish([])
  for (const member of retained) {
    const next = work[member.mount]?.rows[Snapshot.slot(member.key)]
    if (next?.ref !== member.ref) fail("MigrationDestinationMismatch", member.ref)
    if (
      member.status === "Waiting" &&
      plan.some((intent) => intent._tag === "Wake" && intent.target.ref === member.ref && intent.refusal)
    )
      fail("MigrationWaitingActivityMismatch", "Unavailable")
  }
  for (const choice of restoration.dispositions.work) {
    if (choice.action !== "Replace") continue
    const m = destinations.get(choice.destination)!
    const fresh = work[m.index]?.rows[Snapshot.slot(choice.work.key)]
    if (
      !fresh ||
      fresh.ref === choice.work.ref ||
      fresh.attempt !== 1 ||
      fresh.retryJournal ||
      fresh.status === "Settled"
    )
      fail(
        "Migration" +
          m.site.kind +
          (m.site.kind === "Activity" ? "ReplacementMustBeStarted" : "ReplacementMustBeArmed"),
        m.name,
      )
  }
  for (const intent of plan) {
    if (intent._tag !== "Start") continue
    const mount = program.mounts[intent.member.mount]!
    if (mount.site.kind === "Child" && !replacements.has(address(mount.id, intent.member.key)))
      fail("MigrationChildTopologyChangeRequiresSaga", mount.name)
  }
  const snapshot = new Snapshot.Frame(
    program,
    instanceId,
    meta.seq,
    shape.active,
    shape.data,
    {
      history,
      work,
      providers: set.transaction.local(),
      delegations,
      ancestors,
      depth,
    },
    restoration._tag,
    shape.result,
  )
  const decision: Decision = {
    snapshot,
    meta,
    plan,
    committed: true,
    outcome: "Handled",
    family: set.changes,
    microsteps: 0,
    book: set.transaction.finish(),
  }
  const surviving = new Set<string>()
  for (const cohort of Object.values(work))
    for (const member of Object.values(cohort.rows)) surviving.add(member.ref)
  return { decision, retained, aliases: aliases.filter((a) => surviving.has(a.ref)) }
}

/** Reconcile before invoking a cancellation saga, including when a caller
 * only wants the restoration. A dormant replacement or an extra child birth
 * must never be discovered after we have already cancelled a live child. */
function reconcile<F extends Chart, T extends Chart, R extends Schema.Constraint, Services, E, Env>(
  declaration: Declaration<F, T, R, Services>,
  input: Source<NoInfer<F>>,
  options: PrepareOptions<E, Env>,
  offline: boolean,
) {
  return Effect.gen(function* () {
    const { from, program, restoration, shape, history, cancelled, inputs } = yield* transform(
      declaration,
      input,
      options,
    )
    const meta: StepMeta = {
      instanceId: from.snapshot.instanceId,
      seq: from.snapshot.seq + 1,
      receivedAt: options.now ?? (yield* Clock.currentTimeMillis),
      messageId:
        options.messageId ?? JSON.stringify(["Migrate", declaration.migrationId, from.snapshot.seq]),
    }
    const armed = arming(
      from,
      program,
      restoration,
      history,
      shape,
      inputs,
      meta,
      options,
      options.aliases ?? [],
      offline,
    )
    return { ...armed, meta, from, program, restoration, cancelled }
  })
}

/** Complete the driver-independent part of preparation. Timers resolve once
 * outside SQL. All local validation precedes durable subtree cancellation. */
export function prepare<
  F extends Chart,
  T extends Chart,
  R extends Schema.Constraint,
  Services,
  E = never,
  Env = never,
>(
  declaration: Declaration<F, T, R, Services>,
  input: Source<NoInfer<F>>,
  options: PrepareOptions<E, Env> = {},
): Effect.Effect<Prepared<T>, R["Type"] | E, Services | Env> {
  return Effect.gen(function* () {
    const { from, program, restoration, cancelled, meta, decision, retained, aliases } = yield* reconcile(
      declaration,
      input,
      options,
      false,
    )
    const deadlines = new Map<string, number>()
    const { ancestry } = decision.snapshot
    for (const member of decision.snapshot.timers) {
      if (member.deadline !== undefined || member.status === "Settled") continue
      const resolveTimer = options.resolveTimer ?? fail("MigrationTimerResolutionRequired", member.ref)
      const deadline = yield* resolveTimer({ ancestry, meta, timer: Deadline.args(program, member, meta) })
      deadlines.set(member.ref, DateTime.toEpochMillis(deadline))
    }
    const stamped = Deadline.stamp(decision, deadlines)
    validate(program, stamped.snapshot, aliases, options)
    yield* acknowledge(cancelled, restoration.dispositions, options)
    const withdrawn = from.boundOutputs.filter((o) =>
      restoration.dispositions.work.some(
        (w) => w.action === "Cancel" && w.work.ref === o.ref && w.work.attempt === o.attempt,
      ),
    )
    return { ...stamped, restoration, retained, aliases, withdrawn, cancelled }
  })
}
