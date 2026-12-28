import {
  BigDecimal,
  Cause,
  Chunk,
  Data,
  DateTime,
  Duration,
  Effect,
  Exit,
  HashMap,
  HashSet,
  Option,
  Record,
  Redacted,
  Result,
  Schema,
} from "effect"
import type * as Activity from "./Activity.js"
import type * as Child from "./Child.js"
import { eventKey, workKey, type Chart } from "./Compile.js"
import * as Event from "./Event.js"
import { digest } from "./Identity.js"
import * as Namespace from "./Namespace.js"
import { canonical } from "./ResourceProtocol.js"
import * as Simulator from "./Simulator.js"
import type * as Snapshot from "./Snapshot.js"
import type { Mounts } from "./Work.js"
import { fail, Violation as Fault } from "./Types.js"

export type Command<C extends Chart> = Parameters<Simulator.Simulator<C>["send"]>[0]

interface Address {
  readonly mount: number
  readonly site: string
  readonly key?: string
}

/** One external choice. A clock advance includes all simultaneous firings.
 * Keep native commands and Exits so replay preserves codecs and namespaces. */
export type Step<C extends Chart = Chart> =
  | { readonly op: "send"; readonly event: Command<C> }
  | { readonly op: "advance"; readonly milliseconds: number }
  | ({ readonly op: "fireTimer" } & Address)
  | { readonly op: "expire"; readonly mount: number; readonly site: string; readonly key: unknown }
  | ({ readonly op: "activity" | "child"; readonly exit: Exit.Exit<unknown, unknown> } & Address)
  | { readonly op: "interrupt" }

type Predicate<C extends Chart> = (snapshot: Snapshot.Of<C>) => boolean
type Predicates<C extends Chart> = Readonly<Record<string, Predicate<C>>>
type Site<C extends Chart> = Mounts<C["root"]>["unit"]
type Activities<C extends Chart> = Extract<Site<C>, Activity.Any>
type Children<C extends Chart> = Extract<Site<C>, Child.Any>

/** Supply Exit.succeed, Exit.fail or Exit.die for each running member. */
export type OutcomeProvider<C extends Chart, A, E> =
  | readonly Exit.Exit<A, E>[]
  | ((snapshot: Snapshot.Of<C>, member: Snapshot.Member) => readonly Exit.Exit<A, E>[])

type Setup<C extends Chart> =
  {} extends Simulator.MakeOptions<C>
    ? { readonly simulator?: Simulator.MakeOptions<C> }
    : { readonly simulator: Simulator.MakeOptions<C> }

export type Options<C extends Chart> = Setup<C> & {
  readonly events?: readonly Command<C>[] | ((snapshot: Snapshot.Of<C>) => readonly Command<C>[])
  /** Fire individual timers in any order (default), advance to the next virtual
   * deadline, or ignore timers. A Resource that waits to expire is treated in
   * the same way as a timer. Bind durations in simulator.timers.
   * "fire" keeps time fixed, so a longer-lived key can expire while a
   * shorter-lived key is still usable. "advance" processes deadlines when
   * due. Neither mode explores arbitrary delays before cleanup.
   * The search stops at terminal states, even if a key can still expire. */
  readonly timers?: "fire" | "advance" | "none"
  /** Keyed by occurrence name, including aliases and families. */
  readonly activities?: [Activities<C>] extends [never]
    ? never
    : {
        readonly [A in Activities<C> as A["name"]]?: OutcomeProvider<
          C,
          Activity.Success<A["spec"]>,
          Activity.Failure<A["spec"]>
        >
      }
  /** Child outcomes use the same occurrence names as spawn. */
  readonly children?: [Children<C>] extends [never]
    ? never
    : {
        readonly [A in Children<C> as A["name"]]?: OutcomeProvider<
          C,
          A["spec"]["output"]["Type"],
          A["spec"]["error"]["Type"]
        >
      }
  readonly allowInterrupt?: boolean
  /** Breadth first by default. Depth first may find a longer witness first. */
  readonly strategy?: "bfs" | "dfs"
  /** Includes the initial state. Defaults to 10,000. */
  readonly maxStates?: number
  /** Number of stimuli from boot. Defaults to 64. */
  readonly maxDepth?: number
  /** Defaults to true. */
  readonly stopOnFirstViolation?: boolean
  /** `verify` fails when the search stops at maxStates or maxDepth, or has no
   * way to send an event, because part of the answer is unknown. Set this to
   * false to accept a partial search. `explore` always returns the report.
   * Defaults to true. */
  readonly requireExhaustive?: boolean
  /** Equivalent states must agree on predicates and possible successors.
   * The default compares plain data, arrays, Date, URL, Map, Set, built-in
   * errors, Schema and Data classes, and Effect's data types, and refuses
   * other types. Supply this too if a rule or a check reads anything else,
   * such as the time, `meta.seq`, the ref of a member, a private field or the
   * order of an object's fields. `now` is the virtual time in milliseconds. */
  readonly stateKey?: (snapshot: Snapshot.Of<C>, now: number) => string
  readonly invariants?: Predicates<C>
  readonly transitionInvariants?: Readonly<
    Record<string, (before: Snapshot.Of<C>, after: Snapshot.Of<C>, step: Step<C>) => boolean>
  >
  /** Fail on a running state where no listed step leads on. An interrupt does
   * not count. A state with an untried event is left out, because that event
   * could lead on. */
  readonly deadlocks?: boolean
  readonly allowDeadlock?: Predicate<C>
  /** Every maximal execution from boot must visit the goal at least once.
   * No fairness assumption. Even a loop with an exit can avoid the goal. */
  readonly eventually?: Predicates<C>
  /** Enforced only after exhaustive exploration. */
  readonly forbidUnreachable?: boolean
}

export type Error = Fault | Schema.SchemaError
export interface Violation<C extends Chart> {
  readonly kind:
    | "InvariantViolation"
    | "TransitionViolation"
    | "Deadlock"
    | "LivenessViolation"
    | "UnreachableState"
  readonly name: string
  readonly depth: number
  readonly trace: readonly Step<C>[]
  readonly snapshot: Snapshot.Of<C>
  readonly simulator: Simulator.Simulator<C>
  /** Repeating this suffix from the end of trace avoids the goal. */
  readonly cycle?: readonly Step<C>[]
}

/** Paths active at rest, including the root (""). History pseudo-states
 * cannot be active. On a partial search, unreachable means unseen so far. */
export interface Reachability {
  readonly reached: readonly string[]
  readonly unreachable: readonly string[]
  readonly total: number
  readonly coverage: number
}
/** An event that running work can send, that a rule listens for, and that this
 * search never sent in that state. A rule counts even if its guard would refuse
 * the event. An Activity's event counts as tried when `events` lists it.
 * ModelCheck has no way to send an event that a child emits. A missing event is
 * listed when the search tries the steps from a state with a running sender and
 * an active listener. */
export interface Untried {
  readonly event: string
  /** The name of the Activity or child that it comes from. */
  readonly from: string
  readonly kind: "Activity" | "Child"
}
// Simulator observations depend only on the topology and command language.
// Carrying the entire assembled chart (including its recursive Layer and client)
// into Array.map's inference can exhaust TypeScript's instantiation depth.
interface Observed<R extends Chart["root"], A extends Chart["accepts"]> extends Chart {
  readonly root: R
  readonly accepts: A
}

export interface Report<C extends Chart> {
  /** Partial means that nothing failed, but `bounds` or `untried` is not empty. */
  readonly status: "Passed" | "Violated" | "Partial"
  /** All reachable states under these choices and this state key were explored.
   * A live engine can schedule work differently. */
  readonly exhaustive: boolean
  readonly bounds: readonly ("maxDepth" | "maxStates")[]
  readonly untried: readonly Untried[]
  readonly states: number
  readonly transitions: number
  readonly reachability: Reachability
  readonly violations: readonly Violation<Observed<C["root"], C["accepts"]>>[]
}

export class ModelCheckFailure<C extends Chart = Chart> extends Data.TaggedError("ModelCheckFailure")<{
  readonly report: Report<C>
  readonly message: string
}> {}

function fault(error: unknown): Error {
  return error instanceof Fault || Schema.isSchemaError(error)
    ? error
    : new Fault("ModelCheckDefect", String(error), error)
}

function refuse(value: object | symbol): never {
  // Take the name from the class. The value itself may hold private text or throw.
  const type: unknown =
    typeof value === "object" &&
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(value) ?? {}, "constructor")?.value
  const name = typeof value !== "object" ? typeof value : typeof type === "function" && type.name
  return cannotDescribe(name || "this object")
}
function cannotDescribe(what: string): never {
  return fail("ModelCheckNeedsStateKey", "the default key cannot describe " + what + ", so supply stateKey")
}

type Read<T> = (value: T, visit: (value: unknown) => string) => unknown
/** An Effect or built-in type the default key can read, by exact prototype.
 * `own` lists the fields an instance may have, so an extra one is refused. */
function readable<T extends object>(example: T, read: Read<T>, ...caches: string[]) {
  const own: readonly PropertyKey[] = [...Reflect.ownKeys(example), ...caches]
  return [Object.getPrototypeOf(example), { own, read }] as const
}
const readables = new Map<unknown, { own: readonly PropertyKey[]; read: Read<never> }>([
  readable(new Date(0), Number),
  readable(new URL("https://example.com"), (url) => url.href),
  readable(new Set(), (set) => [...set]),
  readable(new Map(), (map) => [...map]),
  readable(HashSet.empty(), (set) => [...set]),
  readable(HashMap.empty(), (map) => [...map]),
  readable(Chunk.empty(), (chunk) => [...chunk]),
  ...[Option.none(), Option.some(0)].map((example) => readable(example, Option.getOrUndefined)),
  ...[Result.succeed(0), Result.fail(0)].map((example) => readable(example, Result.merge)),
  ...[Exit.succeed(0), Exit.fail(0)].map((example) =>
    readable(example, (exit) => (Exit.isSuccess(exit) ? exit.value : exit.cause)),
  ),
  readable(Cause.empty, (cause: Cause.Cause<unknown>) =>
    cause.reasons.map((r) => [
      r._tag,
      Cause.isFailReason(r) ? r.error : Cause.isDieReason(r) ? r.defect : r.fiberId,
      [...r.annotations].filter(
        ([key]) => key !== Cause.StackTrace.key && key !== Cause.InterruptorStackTrace.key,
      ),
    ]),
  ),
  readable(DateTime.makeUnsafe(0), (time) => time.epochMilliseconds, "partsUtc"),
  readable(
    DateTime.makeZonedUnsafe(0, { timeZone: 0 }),
    ({ epochMilliseconds, zone }) => [epochMilliseconds, zone._tag === "Named" ? zone.id : zone.offset],
    "partsUtc",
    "adjustedEpochMilliseconds",
    "partsAdjusted",
  ),
  readable(Duration.zero, (duration) => duration.value),
  readable(BigDecimal.make(1n, 0), ({ value, scale }) => [value, scale], "normalized"),
  // The digest keeps a secret out of messages. It can still be guessed.
  readable(Redacted.make(0, { label: "label" }), (secret, visit) => {
    try {
      return digest(visit([secret.label, Redacted.value(secret)]))
    } catch {
      // The error could name something inside.
      return cannotDescribe("the contents of a Redacted value")
    }
  }),
])
const errors = new Set<unknown>(
  [
    Error,
    AggregateError,
    EvalError,
    RangeError,
    ReferenceError,
    SyntaxError,
    TypeError,
    URIError,
    Fault,
  ].map((type) => type.prototype),
)
// Two classes can share a name, so number each type. The numbers hold only for this process.
const types = new WeakMap<object, number>([[Object.prototype, 0]])
let lastType = 0

/** Describe a value by its exact type and its fields. Refuse any type that is
 * not listed here, because it may hold more than it shows. */
function encode(input: unknown): string {
  const path = new Set<object>()
  function visit(value: unknown): string {
    if (typeof value === "string") return JSON.stringify(value)
    if (typeof value === "bigint") return value + "n"
    if (typeof value === "function" || typeof value === "symbol") return refuse(value)
    if (typeof value !== "object" || value === null) return Object.is(value, -0) ? "-0" : String(value)
    if (path.has(value)) return refuse(value)
    path.add(value)
    const prototype: object | null = Object.getPrototypeOf(value)
    const type = prototype ?? Object.prototype
    if (!types.has(type)) types.set(type, ++lastType)
    const known = readables.get(type)
    if (known && !Reflect.ownKeys(value).every((key) => known.own.includes(key))) return refuse(value)
    const content = known ? visit(known.read(value as never, visit)) : fields(value, type)
    path.delete(value)
    return (prototype ? types.get(type) || "" : "bare") + "{" + content + "}"
  }
  function fields(value: object, type: object) {
    const declared = value instanceof Data.Class || value instanceof Data.Error
    if (!declared && type !== Object.prototype && type !== Array.prototype && !errors.has(type))
      return refuse(value)
    const parts: string[] = []
    for (const key of Reflect.ownKeys(value)) {
      if (key === "stack" && value instanceof Error) continue
      const field = Object.getOwnPropertyDescriptor(value, key)!
      const name = typeof key === "string" ? key : Symbol.keyFor(key)
      if (name === undefined || !("value" in field)) return refuse(value)
      parts.push(
        (typeof key === "symbol" ? "symbol " : "") +
          (field.enumerable ? "" : "hidden ") +
          JSON.stringify(name) +
          ":" +
          visit(field.value),
      )
    }
    // An error's message can be a getter, and engines save it. Any other getter
    // is left out, like a method, because it computes from the fields.
    if (declared && value instanceof Error) parts.push("message:" + visit(value.message))
    return parts.sort().join()
  }
  return visit(input)
}

/** A structural key within a single chart. Normalize times against the virtual
 * clock when advancing it. Without `now`, the time left on timers and their
 * order are left out. Queue position matters. Absolute grant IDs and the ledger's
 * count do not, or a machine that settles in a loop never repeats.
 * The key contains the state's data, so it is not safe to log. */
export function canonicalStateKey(snapshot: Snapshot.Frame, now?: number): string {
  const remaining = (at?: number) => (at === undefined ? undefined : now === undefined ? true : at - now)
  const work = Record.map(snapshot.work, (cohort) =>
    Record.map(cohort.rows, (m) => ({
      mount: m.mount,
      key: m.key,
      status: m.status,
      input: m.input,
      attempt: m.attempt,
      exit: m.exit,
      retryInput: m.retryInput,
      deadline: remaining(m.deadline),
    })),
  )
  const providers = Object.values(snapshot.facets.providers)
    .map((p) => ({
      mount: p.mount,
      open: p.open,
      profile: p.profile,
      capacity: p.ledger.capacity,
      exclusive: p.ledger.exclusive,
      policy: p.ledger.policy,
      classes: p.ledger.classes,
      entries: p.ledger.entries.map((e) => {
        const owner = p.owners[e.id]!
        return {
          mount: owner.mount,
          member: owner.key,
          attempt: owner.attempt,
          key: e.key,
          keyId: e.keyId,
          permits: e.permits,
          contention: e.contention,
          serviceClass: e.serviceClass,
          status: e.status,
          overtakes: e.overtakes,
          finish: e.finish,
        }
      }),
      retention: Record.map(p.retention, (r) => ({
        key: r.key,
        detached: r.detached,
        deadline: remaining(r.deadline),
      })),
    }))
    .sort((a, b) => a.mount - b.mount)
  // When members of a family are due together, advance fires them by the place
  // each took when it was armed, then by row. That place also decides later ties.
  const turns =
    now === undefined
      ? undefined
      : snapshot.timers
          .filter((m) => m.status === "Running" && m.key !== undefined)
          .map((m) => [m.mount, m.key, m.ordinal])
  return encode({
    status: snapshot._tag,
    // A later transition can arm an absolute deadline. Equal remaining times
    // on today's relative timers do not then imply equal successors.
    now:
      now !== undefined &&
      snapshot.program.mounts.some(({ site }) =>
        site.kind === "Timer"
          ? site.clock === "absolute"
          : site.kind === "Provider" && site.source.expiration?.clock === "absolute",
      )
        ? now
        : undefined,
    turns,
    result: snapshot.result,
    configuration: snapshot.configuration,
    data: snapshot.data,
    history: snapshot.history,
    work,
    providers,
  })
}

function nextDeadline(snapshot: Snapshot.Frame): number {
  let next = Infinity
  for (const timer of snapshot.timers)
    if (timer.status === "Running") next = Math.min(next, timer.deadline ?? Infinity)
  for (const provider of Object.values(snapshot.facets.providers))
    for (const retained of Object.values(provider.retention))
      next = Math.min(next, retained.deadline ?? Infinity)
  return next
}

function* choices<C extends Chart>(sim: Simulator.Simulator<C>, options: Options<C>): Generator<Step<C>> {
  const { snapshot } = sim
  const events = typeof options.events === "function" ? options.events(snapshot) : options.events
  for (const event of events ?? []) yield { op: "send", event }
  for (const cohort of Object.values(snapshot.work)) {
    for (const member of Object.values(cohort.rows)) {
      if (member.status !== "Running") continue
      const site = snapshot.program.mounts[member.mount]!.site
      const address = {
        mount: member.mount,
        site: site.name,
        ...(member.key !== undefined && { key: member.key }),
      }
      if (site.kind === "Timer") {
        if ((options.timers ?? "fire") === "fire") yield { op: "fireTimer", ...address }
        continue
      }
      const providers:
        | Readonly<Record<string, OutcomeProvider<C, unknown, unknown> | undefined>>
        | undefined = site.kind === "Activity" ? options.activities : options.children
      if (!providers || !Object.hasOwn(providers, site.name)) continue
      const source = providers[site.name]
      if (!source) continue
      for (const exit of typeof source === "function" ? source(snapshot, member) : source)
        yield { op: site.kind === "Activity" ? "activity" : "child", ...address, exit }
    }
  }
  if ((options.timers ?? "fire") === "fire")
    for (const { mount, retention } of Object.values(snapshot.facets.providers))
      for (const { key, deadline } of Object.values(retention))
        if (deadline !== undefined)
          yield { op: "expire", mount, site: snapshot.program.mounts[mount]!.site.name, key }
  if (options.timers === "advance") {
    const next = nextDeadline(snapshot)
    if (Number.isFinite(next))
      yield { op: "advance", milliseconds: Math.max(0, next - DateTime.toEpochMillis(sim.now)) }
  }
  if (options.allowInterrupt) yield { op: "interrupt" }
}

/** Events that running work can send here, that a rule would hear, and that the
 * search did not send. A child's event differs from a caller's with that name. */
function* gaps(snapshot: Snapshot.Frame, sent: ReadonlySet<string>): Generator<Untried> {
  const { nodes, mounts } = snapshot.program
  const heard = (key: string) => snapshot.active.some((i) => nodes[i]!.dispatch[key])
  for (const cohort of Object.values(snapshot.work))
    for (const member of Object.values(cohort.rows)) {
      if (member.status !== "Running") continue
      const { index, site, sends = [], subscriptions } = mounts[member.mount]!
      for (const event of sends)
        if (!sent.has(event) && heard(eventKey(event))) yield { event, from: site.name, kind: "Activity" }
      for (const event of subscriptions)
        if (heard(workKey(index, "Emit", event))) yield { event, from: site.name, kind: "Child" }
    }
}

function apply<C extends Chart>(sim: Simulator.Branch<C>, step: Step<C>): Simulator.Branch<C> {
  const ok = Result.getOrThrow
  if (step.op === "send") return ok(sim.send(step.event))
  if (step.op === "interrupt") return ok(sim.interrupt())
  if (step.op === "advance") {
    const now = DateTime.toEpochMillis(sim.now)
    const next = Math.max(now, nextDeadline(sim.snapshot))
    // The relative step may round to either side of the deadline when added back.
    // Use the exact instant for generated steps, including during replay.
    const to = step.milliseconds === next - now ? next : now + step.milliseconds
    return ok(sim.advanceTo(DateTime.mapEpochMillis(sim.now, () => to)))
  }
  const site = sim.snapshot.program.mounts[step.mount]?.site
  const kind = ({ fireTimer: "Timer", expire: "Provider", activity: "Activity", child: "Child" } as const)[
    step.op
  ]
  if (site?.name !== step.site || site.kind !== kind) return fail("InvalidModelCheckStep", step.site)
  if (step.op === "expire") return ok(sim[Simulator.injectExpiry](step.mount, step.key))
  return ok(
    sim[Simulator.injectMember](step.mount, step.key, step.op === "fireTimer" ? undefined : step.exit),
  )
}

function committed<C extends Chart>(before: Simulator.Simulator<C>, after: Simulator.Simulator<C>) {
  return after.trace.slice(before.trace.length).some((entry) => entry.outcome === "Step")
}

function follow<C extends Chart>(sim: Simulator.Branch<C>, trace: readonly Step<C>[]) {
  for (const step of trace) {
    const after = apply(sim, step)
    if (!committed(sim, after)) return fail("NonCommittingReplay", step.op)
    sim = after
  }
  return sim
}

/** Replay native stimuli with the same startup input and virtual timer bindings.
 * No outcome generators or predicates are consulted during replay. */
export function replay<C extends Chart>(
  chart: C,
  trace: readonly Step<NoInfer<C>>[],
  ...[options]: {} extends Setup<C> ? [options?: NoInfer<Options<C>>] : [options: NoInfer<Options<C>>]
): Effect.Effect<Simulator.Simulator<C>, Error> {
  return Effect.flatMap(Simulator.start(chart, options?.simulator), (sim) =>
    Effect.try({ try: () => follow(sim, trace), catch: fault }),
  )
}

interface Path<C extends Chart> {
  readonly previous: Path<C> | undefined
  readonly step: Step<C>
}
function steps<C extends Chart>(path: Path<C> | undefined) {
  const trace: Step<C>[] = []
  for (; path; path = path.previous) trace.push(path.step)
  return trace.reverse()
}

interface Edge<C extends Chart> {
  readonly step: Step<C>
  readonly to: Vertex<C>
}
interface Vertex<C extends Chart> {
  sim: Simulator.Branch<C>
  depth: number
  path: Path<C> | undefined
  expanded: boolean
  cut: boolean
  readonly edges: Edge<C>[]
}

function witness<C extends Chart>(
  kind: Violation<C>["kind"],
  name: string,
  simulator: Simulator.Branch<C>,
  trace: readonly Step<C>[],
  cycle?: readonly Step<C>[],
): Violation<C> {
  return {
    kind,
    name,
    depth: trace.length,
    trace,
    snapshot: simulator.snapshot,
    simulator,
    ...(cycle && { cycle }),
  }
}

/** Shortest return to the entry within this component, including self-loops. */
function loop<C extends Chart>(entry: Vertex<C>, component: ReadonlySet<Vertex<C>>) {
  const paths = new Map<Vertex<C>, Path<C> | undefined>([[entry, undefined]])
  for (const [v, previous] of paths) {
    for (const { to, step } of v.edges) {
      if (to === entry) return steps({ previous, step })
      if (component.has(to) && !paths.has(to)) paths.set(to, { previous, step })
    }
  }
  return fail("MissingModelCheckCycle")
}

/** Iterative Kosaraju over the goal-avoiding subgraph. Use the existing edge
 * lists for witnesses and avoid recursion even for a very deep search. */
function cyclicComponents<C extends Chart>(root: Vertex<C>, incoming: Map<Vertex<C>, Vertex<C>[]>) {
  const order: Vertex<C>[] = []
  const seen = new Set([root])
  const stack = [{ vertex: root, offset: 0 }]
  while (stack.length) {
    const frame = stack[stack.length - 1]!
    const edge = frame.vertex.edges[frame.offset++]
    if (!edge) {
      order.push(frame.vertex)
      stack.pop()
    } else if (incoming.has(edge.to) && !seen.has(edge.to)) {
      seen.add(edge.to)
      stack.push({ vertex: edge.to, offset: 0 })
    }
  }
  const cycles = new Map<Vertex<C>, Set<Vertex<C>>>()
  for (const start of order.reverse()) {
    if (!seen.delete(start)) continue
    const component = new Set([start])
    for (const v of component)
      for (const from of incoming.get(v)!) if (seen.delete(from)) component.add(from)
    if (component.size > 1 || start.edges.some((edge) => edge.to === start))
      for (const v of component) cycles.set(v, component)
  }
  return cycles
}

/** Search only prefixes which have never satisfied the goal. A representative
 * may have a shorter path through the goal, so reconstruct this prefix afresh.
 * Missing successors at a search bound are never evidence of a dead end. */
function* liveness<C extends Chart>(root: Vertex<C>, name: string, goal: Predicate<C>) {
  if (goal(root.sim.snapshot)) return
  const paths = new Map<Vertex<C>, Path<C> | undefined>([[root, undefined]])
  const excluded = new Set<Vertex<C>>()
  const incoming = new Map<Vertex<C>, Vertex<C>[]>([[root, []]])
  for (const [v, previous] of paths) {
    for (const { to, step } of v.edges) {
      if (excluded.has(to)) continue
      if (!paths.has(to)) {
        if (goal(to.sim.snapshot)) {
          excluded.add(to)
          continue
        }
        paths.set(to, { previous, step })
        incoming.set(to, [])
      }
      incoming.get(to)!.push(v)
    }
  }
  const cycles = cyclicComponents(root, incoming)
  // Map iteration preserves BFS order. Emit one lasso per cyclic component.
  for (const [v, path] of paths) {
    const component = cycles.get(v)
    if (!component && (!v.expanded || v.cut || v.edges.length)) continue
    if (component) for (const member of component) cycles.delete(member)
    const trace = steps(path)
    yield witness(
      "LivenessViolation",
      name,
      follow(root.sim, trace),
      trace,
      component && loop(v, component),
    )
  }
}

function search<C extends Chart>(chart: C, initial: Simulator.Branch<C>, options: Options<C>): Report<C> {
  const { maxStates = 10_000, maxDepth = 64, stopOnFirstViolation = true } = options
  if (!Number.isSafeInteger(maxStates) || maxStates < 1) return fail("InvalidMaxStates")
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) return fail("InvalidMaxDepth")
  const key = (sim: Simulator.Branch<C>) =>
    options.stateKey
      ? options.stateKey(sim.snapshot, DateTime.toEpochMillis(sim.now))
      : canonicalStateKey(
          sim.snapshot,
          options.timers === "advance" ? DateTime.toEpochMillis(sim.now) : undefined,
        )
  const predicates = Object.entries(options.invariants ?? {})
  const transitions = Object.entries(options.transitionInvariants ?? {})
  const violations: Violation<C>[] = []
  const visited = new Map<string, Vertex<C>>()
  const active = new Set<string>()
  const untried = new Map<string, Untried>()
  const bounds = new Set<"maxStates" | "maxDepth">()
  const queue: Vertex<C>[] = []
  const stopped = () => stopOnFirstViolation && violations.length > 0
  function discover(id: string, sim: Simulator.Branch<C>, path: Path<C> | undefined, depth: number) {
    const vertex: Vertex<C> = { sim, path, depth, expanded: false, cut: false, edges: [] }
    visited.set(id, vertex)
    queue.push(vertex)
    for (const p of sim.snapshot.configuration) active.add(p)
    for (const [name, predicate] of predicates) {
      if (!predicate(sim.snapshot)) violations.push(witness("InvariantViolation", name, sim, steps(path)))
      if (stopped()) break
    }
    return vertex
  }
  const root = discover(key(initial), initial, undefined, 0)
  const dfs = options.strategy === "dfs"
  let head = 0,
    count = 0
  // DFS can encounter an already expanded vertex by a shorter route. Propagate
  // the extra depth budget over known edges without checking them twice.
  function shorten(v: Vertex<C>, edge: Edge<C>, next?: Simulator.Branch<C>) {
    const { step, to } = edge
    if (v.depth + 1 >= to.depth) return
    to.path = { previous: v.path, step }
    to.depth = v.depth + 1
    to.sim = next ?? apply(v.sim, step)
    queue.push(to)
  }
  while (head < queue.length && !stopped()) {
    const v = dfs ? queue.pop()! : queue[head++]!
    const { sim, depth } = v
    if (v.expanded) {
      for (const edge of v.edges) shorten(v, edge)
      continue
    }
    if (sim.snapshot._tag !== "Running") {
      v.expanded = true
      continue
    }
    if (depth === maxDepth) continue
    let stuck = true
    const sent = new Set<string>()
    for (const step of choices(sim, options)) {
      if (step.op === "send") sent.add(Namespace.resolve(chart.accepts, step.event).address)
      const next = apply(sim, step)
      if (!committed(sim, next)) continue
      if (step.op !== "interrupt") stuck = false
      const id = key(next)
      let to = visited.get(id)
      if (!to && visited.size >= maxStates) {
        bounds.add("maxStates")
        v.cut = true
        continue
      }
      const path = { previous: v.path, step }
      if (!to) to = discover(id, next, path, depth + 1)
      const edge = { step, to }
      v.edges.push(edge)
      count++
      if (dfs) shorten(v, edge, next)
      if (stopped()) break
      for (const [name, predicate] of transitions) {
        if (!predicate(sim.snapshot, next.snapshot, step))
          violations.push(witness("TransitionViolation", name, next, steps(path)))
        if (stopped()) break
      }
      if (stopped()) break
    }
    if (stopped()) break
    v.expanded = true
    for (const gap of gaps(sim.snapshot, sent)) {
      untried.set(JSON.stringify([gap.kind, gap.event, gap.from]), gap)
      // This event could be the way on, so the state is not a proven dead end.
      v.cut = true
      stuck = false
    }
    if (options.deadlocks && stuck && !options.allowDeadlock?.(sim.snapshot))
      violations.push(witness("Deadlock", "No committing stimulus", sim, steps(v.path)))
  }
  for (const v of visited.values()) {
    if (!v.expanded && v.depth === maxDepth && v.sim.snapshot._tag === "Running") bounds.add("maxDepth")
  }
  const exhaustive = !stopped() && bounds.size === 0 && untried.size === 0
  const reached: string[] = [],
    unreachable: string[] = []
  for (const n of initial.snapshot.program.nodes) {
    if (n.kind !== "History") (active.has(n.path) ? reached : unreachable).push(n.path)
  }
  const total = reached.length + unreachable.length
  if (!stopped()) {
    for (const [name, goal] of Object.entries(options.eventually ?? {})) {
      for (const violation of liveness(root, name, goal)) {
        violations.push(violation)
        if (stopped()) break
      }
      if (stopped()) break
    }
  }
  if (!dfs && violations.length > 1) violations.sort((a, b) => a.depth - b.depth)
  if (options.forbidUnreachable && exhaustive) {
    for (const path of unreachable) {
      if (stopped()) break
      // Absence is a whole-graph property. There is no path into the missing state.
      violations.push(witness("UnreachableState", path, initial, []))
    }
  }
  return {
    status: violations.length ? "Violated" : exhaustive ? "Passed" : "Partial",
    exhaustive,
    bounds: [...bounds],
    untried: [...untried.values()],
    states: visited.size,
    transitions: count,
    violations,
    reachability: { reached, unreachable, total, coverage: reached.length / total },
  }
}

/** Enumerate the graph for the supplied finite stimuli without running handlers.
 * Property violations are data. Invalid models and simulator errors fail the Effect. */
export function explore<C extends Chart>(
  chart: C,
  options: NoInfer<Options<C>>,
): Effect.Effect<Report<C>, Error> {
  return Effect.flatMap(Simulator.start(chart, options.simulator), (initial) =>
    Effect.try({ try: () => search(chart, initial, options), catch: fault }),
  )
}

// A command may carry values that never become part of a canonical state.
// Formatting them must not turn a property failure into an Effect defect.
function display(value: unknown): string {
  try {
    if (value instanceof Error && !("_tag" in value)) return canonical(String(value))
    return canonical(value) ?? "<unprintable>"
  } catch {
    return "<unprintable>"
  }
}

function formatSend(event: Command<Chart>): string {
  try {
    const prepared = Namespace.isPrepared(event)
    const { _tag, ...fields } = prepared ? event.value : event
    const name = prepared ? Event.name(event.address) : _tag
    const payload = display(fields)
    return "send " + name + (payload === "{}" ? "" : " " + payload)
  } catch {
    return "send <unprintable>"
  }
}

function formatReason(reason: Cause.Reason<unknown>): string {
  if (Cause.isFailReason(reason)) return reason.error === undefined ? "failure" : display(reason.error)
  if (Cause.isDieReason(reason)) return "defect" + payloadSuffix(reason.defect)
  return "interrupted"
}

function payloadSuffix(value: unknown): string {
  return value === undefined ? "" : " " + display(value)
}

/** Render one witness step without numbering or indentation. */
export function formatStep(step: Step): string {
  switch (step.op) {
    case "send":
      return formatSend(step.event)
    case "interrupt":
      return "interrupt"
    case "advance":
      return "advance " + step.milliseconds + " ms"
    case "expire":
      return "expire " + step.site + "[" + display(step.key) + "]"
    default: {
      const site = step.site + (step.key === undefined ? "" : "[" + JSON.stringify(step.key) + "]")
      if (step.op === "fireTimer") return "fireTimer " + site
      const suffix = step.op === "child" ? "Child " : " "
      if (Exit.isSuccess(step.exit)) return "resolve" + suffix + site + payloadSuffix(step.exit.value)
      const reasons = step.exit.cause.reasons.map(formatReason).join(", ")
      return "reject" + suffix + site + (reasons ? " " + reasons : "")
    }
  }
}

export function formatCounterexample<C extends Chart>(violation: Violation<C>): string {
  const { kind, name, depth, trace, snapshot, cycle } = violation
  if (kind === "UnreachableState") return snapshot.chartName + " never reached " + name
  const lines = [kind + " (" + name + ") at depth " + depth, "  0. boot " + snapshot.chartName]
  for (const [i, step] of trace.entries()) lines.push("  " + (i + 1) + ". " + formatStep(step))
  lines.push(
    "  " + snapshot._tag + " " + (snapshot.configuration.filter(Boolean).join(", ") || snapshot.chartName),
  )
  if (cycle) {
    lines.push("  Repeat forever")
    for (const [i, step] of cycle.entries()) lines.push("    " + (i + 1) + ". " + formatStep(step))
  }
  return lines.join("\n")
}

function unfinished({ bounds, untried }: Pick<Report<Chart>, "bounds" | "untried">) {
  const reasons: string[] = []
  if (bounds.length)
    reasons.push("stopped at " + bounds.join(" and ") + " before it had covered every state")
  if (untried.length)
    reasons.push(
      "had no way to " +
        untried
          .map(({ event, from }) => "send " + JSON.stringify(event) + " from " + JSON.stringify(from))
          .join(" or "),
    )
  return (
    "Model check " +
    reasons.join(", and ") +
    (untried.length ? ". Set" : ". Raise the limit or set") +
    " requireExhaustive: false to accept a partial search."
  )
}

/** Fail with the complete report when a check fails or the search did not finish. */
export function verify<C extends Chart>(
  chart: C,
  options: NoInfer<Options<C>>,
): Effect.Effect<Report<C>, Error | ModelCheckFailure<C>> {
  return Effect.flatMap(explore(chart, options), (report) => {
    const first = report.violations[0]
    if (!first && (options.requireExhaustive === false || report.exhaustive)) return Effect.succeed(report)
    return Effect.fail(
      new ModelCheckFailure({
        report,
        message: first ? formatCounterexample(first) : unfinished(report),
      }),
    )
  })
}
