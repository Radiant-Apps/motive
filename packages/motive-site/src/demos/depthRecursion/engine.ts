import {
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Violation,
  type Frame,
  type ReadableFamily,
} from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { Effect, Option, Result, Schema } from "effect"

const limit = 3
const Begin = Schema.TaggedStruct("Begin", {})
const ClearRefused = Schema.TaggedStruct("ClearRefused", {})
export const Ancestry = Schema.Array(Schema.Struct({ chartName: Schema.String, instanceId: Schema.String }))

export const RecursiveDepthExceeded = Schema.TaggedStruct("RecursiveDepthExceeded", {
  chart: Schema.String,
  maximumDepth: Schema.Int,
  depth: Schema.Int,
})
export const isRecursiveDepthExceeded = Schema.is(RecursiveDepthExceeded)

const refusalFields = {
  depthRefusal: Schema.optionalKey(
    Schema.Struct({
      key: Schema.String,
      ref: Schema.String,
      eventHasRef: Schema.Boolean,
      incident: Schema.Struct({
        incidentId: Schema.String,
        origin: Schema.String,
        stimulus: Schema.optionalKey(Schema.String),
      }),
      defect: RecursiveDepthExceeded,
    }),
  ),
  otherDefect: Schema.optionalKey(Schema.Defect()),
}

function recordDefect(
  event: {
    key: string
    incident: { incidentId: string; origin: string; stimulus?: string }
    defect: unknown
  },
  ref: string,
) {
  if (!isRecursiveDepthExceeded(event.defect)) return { otherDefect: event.defect }
  const { incidentId, origin, stimulus } = event.incident
  return {
    depthRefusal: {
      key: event.key,
      ref,
      eventHasRef: "ref" in event,
      incident: { incidentId, origin, ...(stimulus !== undefined && { stimulus }) },
      defect: event.defect,
    },
  }
}

const Self = Statechart.contract({
  name: "WorkNode",
  output: Ancestry,
  error: Schema.Never,
  accepts: [Begin],
  recursive: { maximumDepth: limit },
})
const Children = Self.each("Children")
const nextKeys = Query.map(Self.depth, (depth) => (depth < limit ? ["depth-" + (depth + 1)] : []))
const rules = Rules.of<typeof WorkNode>()
class WorkNode extends State.Compound<WorkNode>()("WorkNode") {
  static states = States.make(() => [Ready, Delegating, Complete])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on, always }) => [
    on(Begin, Delegating),
    always(Delegating).when(Query.map(Self.depth, (depth) => depth > 0)),
  ])
}
class Delegating extends State.Atomic<Delegating>()("Delegating") {
  static rules = rules(this, ({ spawn, on, always }) => [
    spawn(Children, nextKeys),
    always(Complete, Query.ancestry).when(Query.map(Self.depth, (depth) => depth === limit)),
    on(Children.MemberDone, Complete, ({ event }) => event.value),
  ])
}
class Complete extends State.Done<Complete>()("Complete", Ancestry) {}
export const guarded = Self.make(WorkNode)

// Give the inferred family requirement a public name for declaration emit.
type ReadFamily<F extends ReadableFamily> = ReturnType<typeof Query.each<F>>
type Mounted<F extends ReadableFamily> = {
  [K in keyof Query.StrictReadsOf<ReadFamily<F>>]: Query.StrictReadsOf<ReadFamily<F>>[K]
}
function membersOf<F extends ReadableFamily>(
  family: F,
): Query.Of<Query.ResultOf<ReadFamily<F>>, Mounted<F>> {
  return Query.each(family)
}

const Batch = Statechart.contract({
  name: "WorkNodeBatch",
  output: Schema.Never,
  error: Schema.Never,
  recursive: { maximumDepth: limit },
})
export const BatchChildren: ReturnType<typeof Batch.batch<"Children">> = Batch.batch("Children")
const batchRules = Rules.of<typeof WorkNodeBatch>()
export class WorkNodeBatch extends State.Atomic<WorkNodeBatch>()("WorkNodeBatch", {
  ...refusalFields,
  aggregateDelivered: Schema.optionalKey(Schema.Boolean),
}) {
  static rules = batchRules(this, ({ spawn, on }) => [
    spawn(
      BatchChildren,
      Query.map(Batch.depth, (depth) => ["depth-" + (depth + 1)]),
    ),
    on(BatchChildren.MemberDefect).update(WorkNodeBatch, ({ event }) =>
      Query.gen(function* () {
        return recordDefect(event, (yield* membersOf(BatchChildren))[event.key]!.ref)
      }),
    ),
    on(BatchChildren.Done).update(WorkNodeBatch, () => ({ aggregateDelivered: true })),
  ])
}
export const batch = Batch.make(WorkNodeBatch)

const Each = Statechart.contract({
  name: "WorkNodeEach",
  output: Schema.Never,
  error: Schema.Never,
  accepts: [ClearRefused],
  recursive: { maximumDepth: limit },
})
export const EachChildren: ReturnType<typeof Each.each<"Children">> = Each.each("Children")
const eachRules = Rules.of<typeof WorkNodeEach>()
export class WorkNodeEach extends State.Atomic<WorkNodeEach>()("WorkNodeEach", {
  ...refusalFields,
  cleared: Schema.optionalKey(Schema.Boolean),
  signals: Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = eachRules(this, ({ spawn, on }) => [
    spawn(
      EachChildren,
      Query.gen(function* () {
        return (yield* WorkNodeEach).cleared ? [] : ["depth-" + ((yield* Each.depth) + 1)]
      }),
    ),
    on(ClearRefused).update(WorkNodeEach, () => ({ cleared: true })),
    on(EachChildren.MemberDefect).update(WorkNodeEach, ({ state, event }) =>
      Query.gen(function* () {
        return {
          ...recordDefect(event, (yield* membersOf(EachChildren))[event.key]!.ref),
          signals: [...state.signals, "MemberDefect"],
        }
      }),
    ),
    on(EachChildren.MemberAdded).update(WorkNodeEach, ({ state }) => ({
      signals: [...state.signals, "MemberAdded"],
    })),
    on(EachChildren.Settled).update(WorkNodeEach, ({ state }) => ({
      signals: [...state.signals, "Settled"],
    })),
    on(EachChildren.MemberRemoved).update(WorkNodeEach, ({ state }) => ({
      signals: [...state.signals, "MemberRemoved"],
    })),
    on(EachChildren.Empty).update(WorkNodeEach, ({ state }) => ({ signals: [...state.signals, "Empty"] })),
  ])
}
export const each = Each.make(WorkNodeEach)

const wrapperRules = Rules.of<typeof Wrapper>()
class Wrapper extends State.Atomic<Wrapper>()("Wrapper") {
  static rules = wrapperRules(this, ({ spawn, on }) => [spawn(guarded), on(guarded.Done)])
}
export const wrapper = Statechart.make(Wrapper)

function wrap(
  entry: typeof batch | typeof each,
): Statechart.AnyStatechart & { readonly input: undefined; readonly accepts: readonly never[] } {
  const outerRules = Rules.of<typeof Wrapper>()
  class Wrapper extends State.Atomic<Wrapper>()("Wrapper") {
    static rules = outerRules(this, ({ spawn }) => [entry === batch ? spawn(batch) : spawn(each)])
  }
  return Statechart.make(Wrapper)
}
export const charts = { guarded, batch, each }
export const wrappers = { guarded: wrapper, batch: wrap(batch), each: wrap(each) }
export type Mode = keyof typeof charts
export type RootKind = "wrapper" | "direct"
type Machine = (typeof charts)[Mode] | (typeof wrappers)[Mode]
type Run = Simulator.Simulator<Machine>
export interface Session {
  readonly mode: Mode
  readonly rootKind: RootKind
  readonly chain: readonly Run[]
  readonly focus: number
}

function startNode(mode: Mode, options: Simulator.Options): Run {
  const run = Effect.runSync(Simulator.make(charts[mode], options))
  return mode === "guarded" && run.snapshot.facets.depth === 0
    ? Result.getOrThrow(run.send(Begin.make({})))
    : run
}

export function start(mode: Mode = "guarded", rootKind: RootKind = "wrapper"): Session {
  const root =
    rootKind === "wrapper"
      ? Effect.runSync(Simulator.make(wrappers[mode], { name: "wrapper-1" }))
      : startNode(mode, { name: "node-0" })
  const session = { mode, rootKind, chain: [root], focus: 0 }
  return rootKind === "wrapper" ? step(session, "spawn") : session
}

export function pendingStart(run: Run) {
  const member = run.snapshot.children[0]
  return member &&
    run.trace.at(-1)?.step?.plan.some((p) => p._tag === "Start" && p.member.ref === member.ref)
    ? member
    : undefined
}

export function actions({ chain, mode }: Session) {
  const tip = chain.at(-1)!
  const child = chain.findIndex((run) => run.snapshot._tag === "Done")
  const parent = chain[child - 1]?.snapshot
  return {
    spawn: !!pendingStart(tip),
    deliver:
      mode === "guarded" && parent?.program.chart === guarded && parent.children[0]?.status === "Running"
        ? child - 1
        : undefined,
    clear: mode === "each" && isRecursiveDepthExceeded(tip.snapshot.children[0]?.refusal),
  }
}

export function step(session: Session, command: string): Session {
  const { chain, mode, rootKind } = session
  if (command === "Reset") return start(mode, rootKind)
  if (command === "wrapper" || command === "direct")
    return command === rootKind ? session : start(mode, command)
  if (command === "guarded" || command === "batch" || command === "each")
    return command === mode ? session : start(command, rootKind)
  const tip = chain.at(-1)!
  const member = pendingStart(tip)
  if (command === "spawn" && member) {
    const child = startNode(mode, {
      name: Identity.child(member),
      ancestors: tip.snapshot.ancestry,
      depth: member.depth!,
    })
    return { ...session, chain: [...chain, child], focus: chain.length }
  }
  const { deliver, clear } = actions(session)
  if (command === "deliver" && deliver !== undefined) {
    const parent = chain[deliver]!
    const child = chain[deliver + 1]!.snapshot
    const next = Result.getOrThrow(
      parent.resolveChild(
        Children,
        parent.snapshot.children[0]!.key!,
        Schema.decodeUnknownSync(Ancestry)(child.value),
      ),
    )
    return { ...session, chain: chain.with(deliver, next), focus: deliver }
  }
  if (command === "clear" && clear) {
    const next = Result.getOrThrow(tip.send(ClearRefused.make({})))
    return { ...session, chain: chain.with(-1, next), focus: chain.length - 1 }
  }
  const focus = chain.findIndex((run) => run.snapshot.instanceId === command)
  return focus < 0 ? session : { ...session, focus }
}

export function inspect(frame: Frame, mode: Mode) {
  const read = Query.snapshotArgs(frame.program.chart, frame)
  const depth = charts[mode].depth
  const optional = Query.evaluateSnapshot(Query.option(depth), read)
  let strict: number | string
  try {
    strict = Query.evaluateSnapshot(depth, read)
  } catch (error) {
    if (!(error instanceof Violation && error._tag === "ContractDepthRequiresRecursiveGroup")) throw error
    strict = error._tag
  }
  const fixed = frame.program.chart === batch ? Option.getOrThrow(frame.at(WorkNodeBatch)) : undefined
  const live = frame.program.chart === each ? Option.getOrThrow(frame.at(WorkNodeEach)) : undefined
  const refusal = fixed?.depthRefusal ?? live?.depthRefusal
  const members = fixed
    ? Query.evaluateSnapshot(Query.each(BatchChildren), read)
    : live
      ? Query.evaluateSnapshot(Query.each(EachChildren), read)
      : undefined
  const ancestry: typeof Ancestry.Type = Query.evaluateSnapshot(Query.ancestry, read)
  return {
    ancestry,
    instanceId: Query.evaluateSnapshot(Query.instanceId, read),
    rootInstanceId: Query.evaluateSnapshot(Query.rootInstanceId, read),
    ancestryDepth: Query.evaluateSnapshot(Query.ancestryDepth, read),
    strict,
    optional,
    refusal,
    row: refusal && members?.[refusal.key],
    aggregateDelivered: fixed?.aggregateDelivered,
    signals: live?.signals,
  }
}
