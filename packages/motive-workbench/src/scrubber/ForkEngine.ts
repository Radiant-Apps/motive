import { type Address, type Frame, Namespace, Simulator, type Statechart } from "@radiantops/motive"
import { eventName, type Microstep } from "@radiantops/motive/driver"
import { DateTime, type Duration, Effect, Equal, Result, Schema } from "effect"
import type { ForkBranchState, ManualSendRequest } from "../Contracts.js"

export class ForkCreationError extends Schema.TaggedError<
  ForkCreationError,
  { readonly brand: unique symbol }
>()("ForkCreationError", {
  baseSeq: Schema.NullOr(Schema.Finite),
  reason: Schema.String,
}) {
  override get message() {
    return this.reason
  }
}
export class ForkNotFoundError extends Schema.TaggedError<
  ForkNotFoundError,
  { readonly brand: unique symbol }
>()("ForkNotFoundError", {
  branchId: Schema.String,
}) {}
export class ForkEventUnknownError extends Schema.TaggedError<
  ForkEventUnknownError,
  { readonly brand: unique symbol }
>()("ForkEventUnknownError", {
  tag: Schema.String,
}) {}
export class ForkDispatchError extends Schema.TaggedError<
  ForkDispatchError,
  { readonly brand: unique symbol }
>()("ForkDispatchError", {
  branchId: Schema.String,
  operation: Schema.String,
  reason: Schema.String,
}) {}

export interface ForkOrigin {
  readonly chartName: string
  readonly instanceId: string
  readonly baseSeq: number
}
export interface ForkInput {
  readonly chart: Statechart.AnyStatechart
  readonly snapshot: Frame
  readonly baseSeq: number
  readonly label?: string
  readonly timers?: NonNullable<Simulator.Options["timers"]>
  readonly startAt?: DateTime.Utc
}

type Outcome = NonNullable<ForkBranchState["lastOutcome"]>
export type ForkFacets = Readonly<Record<string, unknown>>
export interface ForkPoint {
  readonly seq: number
  readonly status: Frame["_tag"]
  readonly activeStates: readonly string[]
  readonly facets: ForkFacets
}
export interface ForkSession extends ForkBranchState {
  readonly derivedFrom: ForkOrigin
  readonly chart: Statechart.AnyStatechart
  readonly initial: Simulator.Simulator
  readonly simulator: Simulator.Simulator
  readonly snapshot: Frame
  readonly trace: readonly Simulator.TraceEntry[]
  readonly microsteps: readonly Microstep[]
  readonly facets: ForkFacets
  readonly toForkBranchState: () => ForkBranchState
}
export interface ForkFacetDiff {
  readonly owner: string
  readonly kind: "Added" | "Removed" | "Changed"
  readonly live: unknown
  readonly fork: unknown
}
export interface ForkComparison {
  readonly branchId: string
  readonly live: ForkPoint
  readonly fork: ForkPoint
  readonly entered: readonly string[]
  readonly forkOnly: readonly string[]
  readonly liveOnly: readonly string[]
  readonly facetDiffs: readonly ForkFacetDiff[]
  readonly statusChanged: boolean
  readonly lastOutcome?: Outcome
}
export interface ForkResult {
  readonly session: ForkSession
  readonly comparison: ForkComparison
}

// Index native, immutable state instances by path. Never serialize the program,
// execution environment, provider implementations or private activity inputs.
function point(snapshot: Frame): ForkPoint {
  const activeStates = snapshot.configuration
  const states = snapshot.states
  return Object.freeze({
    seq: snapshot.seq,
    status: snapshot._tag,
    activeStates,
    facets: Object.freeze(Object.fromEntries(activeStates.map((path, i) => [path, states[i]]))),
  })
}

interface Lineage {
  readonly branchId: string
  readonly baseSeq: number
  readonly label: string
  readonly derivedFrom: ForkOrigin
  readonly chart: Statechart.AnyStatechart
  readonly initial: Simulator.Simulator
}

function sessionOf(
  lineage: Lineage,
  simulator: Simulator.Simulator,
  lastEventTag?: string,
  lastOutcome?: Outcome,
): ForkSession {
  const { branchId, baseSeq, label, derivedFrom, chart, initial } = lineage
  const { snapshot, trace } = simulator
  const { seq: forkSeq, status, facets, activeStates } = point(snapshot)
  const summary = Object.freeze({
    branchId,
    baseSeq,
    label,
    forkSeq,
    activeStates,
    status,
    ...(lastEventTag === undefined ? {} : { lastEventTag }),
    ...(lastOutcome === undefined ? {} : { lastOutcome }),
  })
  return Object.freeze({
    ...summary,
    derivedFrom,
    chart,
    initial,
    simulator,
    snapshot,
    trace,
    facets,
    microsteps: Object.freeze(trace.flatMap((row) => row.step?.trace ?? [])),
    toForkBranchState: () => summary,
  })
}

let counter = 0

/** A fork starts from a decoded frame, never from the lossy timeline JSON.
 * Simulator restarts full timer durations at the supplied virtual instant. */
export function createForkSession(input: ForkInput): Effect.Effect<ForkSession, ForkCreationError> {
  const { chart, baseSeq, label, snapshot, startAt, timers } = input
  if (snapshot.seq !== baseSeq || !Number.isSafeInteger(baseSeq) || baseSeq < 1)
    return Effect.fail(
      new ForkCreationError({
        baseSeq: Number.isFinite(baseSeq) ? baseSeq : null,
        reason: "The base row and snapshot must agree.",
      }),
    )
  return Simulator.fromSnapshot(chart, snapshot, {
    timers: timers ?? {},
    ...(startAt === undefined ? {} : { startAt }),
  }).pipe(
    Effect.mapError((e) => new ForkCreationError({ baseSeq, reason: e.message })),
    Effect.map((initial) =>
      sessionOf(
        {
          branchId: globalThis.crypto?.randomUUID?.() ?? `fork-${baseSeq}-${++counter}`,
          baseSeq,
          label: label ?? `Fork at #${baseSeq}`,
          chart,
          initial,
          derivedFrom: Object.freeze({ chartName: chart.name, instanceId: snapshot.instanceId, baseSeq }),
        },
        initial,
      ),
    ),
  )
}

function failure(session: ForkSession, operation: string, error: unknown) {
  return new ForkDispatchError({
    branchId: session.branchId,
    operation,
    reason: error instanceof Error ? error.message : String(error),
  })
}

export function compareFork(
  session: ForkSession,
  head: Frame,
): Result.Result<ForkComparison, ForkDispatchError> {
  if (
    head.program !== session.snapshot.program ||
    head.instanceId !== session.derivedFrom.instanceId ||
    head.seq < session.baseSeq
  )
    return Result.fail(failure(session, "compare", "Live head does not belong to this fork."))
  const live = point(head)
  const fork = point(session.snapshot)
  const paths = new Set([...live.activeStates, ...fork.activeStates])
  const facetDiffs: ForkFacetDiff[] = []
  for (const owner of paths) {
    const presentLive = Object.hasOwn(live.facets, owner)
    const presentFork = Object.hasOwn(fork.facets, owner)
    const a = presentLive ? live.facets[owner] : undefined
    const b = presentFork ? fork.facets[owner] : undefined
    if (!Equal.equals(a, b))
      facetDiffs.push(
        Object.freeze({
          owner,
          live: a,
          fork: b,
          kind: !presentLive ? "Added" : !presentFork ? "Removed" : "Changed",
        }),
      )
  }
  const entered = new Set<string>()
  for (const step of session.trace.at(-1)?.step?.trace ?? []) {
    for (const index of step.entries) {
      const node = session.snapshot.program.nodes[index]
      if (node) entered.add(node.path)
    }
  }
  return Result.succeed(
    Object.freeze({
      branchId: session.branchId,
      live,
      fork,
      entered: Object.freeze([...entered]),
      forkOnly: Object.freeze(fork.activeStates.filter((path) => !Object.hasOwn(live.facets, path))),
      liveOnly: Object.freeze(live.activeStates.filter((path) => !Object.hasOwn(fork.facets, path))),
      facetDiffs: Object.freeze(facetDiffs),
      statusChanged: fork.status !== live.status,
      ...(session.lastOutcome === undefined ? {} : { lastOutcome: session.lastOutcome }),
    }),
  )
}

export interface ForkSendRequest extends ManualSendRequest {
  readonly branchId?: string
  /** Supply the latest subject head for a moving comparison. Defaults to the fork origin. */
  readonly live?: Frame
}

export function sendToFork(
  session: ForkSession,
  request: ForkSendRequest,
): Effect.Effect<ForkResult, ForkDispatchError | ForkEventUnknownError | ForkNotFoundError> {
  return Effect.gen(function* () {
    const { branchId, tag, fields } = request
    if (branchId !== undefined && branchId !== session.branchId)
      return yield* new ForkNotFoundError({ branchId })
    const address = session.chart.accepts.find((candidate) => eventName(candidate) === tag)
    if (!address) return yield* new ForkEventUnknownError({ tag })
    if (Object.hasOwn(fields, "_tag"))
      return yield* failure(session, tag, "The selected event owns its tag.")
    const schema = "prefix" in address ? address.schema : address
    const codec = Schema.make<Schema.Codec<{ readonly _tag: string }, unknown>>(schema.ast)
    const event = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(codec), {
      onExcessProperty: "error",
    })({
      ...fields,
      _tag: tag.split("/").at(-1),
    }).pipe(Effect.mapError((e) => failure(session, tag, e)))
    const target: Address =
      "prefix" in address ? address : { schema: address, prefix: "", language: "explicit" }
    const prepared = yield* Effect.try({
      try: () => Namespace.prepare(target, event),
      catch: (e) => failure(session, tag, e),
    })
    const result = session.simulator.send(prepared)
    if (Result.isFailure(result)) return yield* failure(session, tag, result.failure)
    const next = result.success
    // A send may settle several internal steps. The admission's own receipt
    // is the first new trace entry, not the final internal delivery.
    const admission = next.trace[session.trace.length]
    const lastOutcome: Outcome =
      admission?.outcome === "Step"
        ? "Handled"
        : admission?.outcome === "Unhandled" || admission?.outcome === "AlreadyTerminal"
          ? "Refused"
          : "Error"
    const updated = sessionOf(session, next, tag, lastOutcome)
    const comparison = compareFork(updated, request.live ?? session.initial.snapshot)
    if (Result.isFailure(comparison)) return yield* comparison.failure
    return { session: updated, comparison: comparison.success }
  })
}

export function advanceFork(
  session: ForkSession,
  duration: Duration.Input,
): Effect.Effect<ForkSession, ForkDispatchError> {
  return Effect.suspend(() => {
    const next = session.simulator.advance(duration)
    return Result.isFailure(next)
      ? Effect.fail(failure(session, "advance", next.failure))
      : Effect.succeed(sessionOf(session, next.success, session.lastEventTag, session.lastOutcome))
  })
}

/** Reset to the exact original simulator, including its original virtual deadlines. */
export function resetFork(session: ForkSession): ForkSession {
  return sessionOf(session, session.initial)
}
