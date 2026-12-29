import {
  Activity,
  Incident,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  type Frame,
} from "@radiantops/motive"
import { Cause, Deferred, Effect, Option, Schedule, Schema } from "effect"

export type Policy = "worker" | "middle" | "root" | "nobody"
export type Scenario = "order" | "guard" | "inner" | "parallel"

export class FontMissing extends Schema.TaggedError<FontMissing, { readonly brand: unique symbol }>()(
  "FontMissing",
  {
    font: Schema.NonEmptyString,
  },
) {}

const RenderEdition = Activity.make("RenderEdition", { success: Schema.Never, error: FontMissing })
// In-memory only. Keep the actual event in the receiving state so the reader
// can inspect the native Cause alongside its outward-safe projection.
const received = { incident: Incident.Record, defect: Schema.Unknown }
const capture = ({ event }: { event: { incident: Incident.Record; defect: unknown } }) => ({
  incident: event.incident,
  defect: event.defect,
})

function renderJob(supervised: boolean) {
  const rules = Rules.of<typeof RenderJob>()
  class RenderJob extends State.Compound<RenderJob>()("RenderJob") {
    static states = States.make(() => [Rendering, RenderFailed, WorkerDegraded])
  }
  class Rendering extends State.Atomic<Rendering>()("Rendering") {
    static rules = rules(this, ({ invoke, on }) => {
      const work = [
        invoke(RenderEdition),
        on(RenderEdition.Error, RenderFailed, ({ event }) => event.error),
      ] as const
      return supervised ? ([...work, on(RenderEdition.Defect, WorkerDegraded, capture)] as const) : work
    })
  }
  class RenderFailed extends State.Error<RenderFailed>()("RenderFailed", FontMissing) {}
  class WorkerDegraded extends State.Atomic<WorkerDegraded>()("WorkerDegraded", received) {}
  return { worker: Statechart.make(RenderJob), WorkerDegraded }
}

function tree(policy: Policy) {
  const { worker, WorkerDegraded } = renderJob(policy === "worker")
  const Renderer = worker.as("Renderer")
  // The compound owns the mount across recovery, so its Settled row survives
  // the transition. Terminal escalation exits even that owner.
  const publish = Rules.of<typeof Publication>()
  class Publication extends State.Compound<Publication>()("Publication") {
    static states = States.make(() => [Publishing, PublishFailed, MiddleRecovered])
    static rules = publish(this, ({ spawn, on }) =>
      policy === "middle"
        ? ([
            spawn(Renderer),
            on(Renderer.Error, PublishFailed, ({ event }) => event.error),
            on(Renderer.Defect, MiddleRecovered, capture),
          ] as const)
        : ([spawn(Renderer), on(Renderer.Error, PublishFailed, ({ event }) => event.error)] as const),
    )
  }
  class Publishing extends State.Atomic<Publishing>()("Publishing") {}
  class PublishFailed extends State.Error<PublishFailed>()("PublishFailed", FontMissing) {}
  class MiddleRecovered extends State.Atomic<MiddleRecovered>()("MiddleRecovered", received) {}
  const middle = Statechart.make(Publication)

  const Publisher = middle.as("Publisher")
  const rules = Rules.of<typeof Workspace>()
  class Workspace extends State.Compound<Workspace>()("Workspace") {
    static states = States.make(() => [Working, RootHalted])
    static rules = rules(this, ({ spawn, on }) =>
      policy === "root"
        ? ([spawn(Publisher), on(Publisher.Error), on(Publisher.Defect, RootHalted, capture)] as const)
        : ([spawn(Publisher), on(Publisher.Error)] as const),
    )
  }
  class Working extends State.Atomic<Working>()("Working") {}
  class RootHalted extends State.Atomic<RootHalted>()("RootHalted", received) {}
  const root = Statechart.make(Workspace)
  return { worker, Renderer, middle, Publisher, root, WorkerDegraded, MiddleRecovered, RootHalted }
}

function pipeline(scenario: Scenario) {
  const { worker } = renderJob(false)
  const Compiler = worker.as("Compiler")
  const rules = Rules.of<typeof Pipeline>()
  class Pipeline extends State.Compound<Pipeline>()("Pipeline", {
    exactHits: Schema.Int,
    scopeHits: Schema.Int,
    incident: Schema.optionalKey(Incident.Record),
  }) {
    static states = States.make(() => [Active, CaughtExact, CaughtInnerScope, CaughtOuterScope])
  }
  class Active extends State.Parallel<Active>()("Active") {
    static states = States.make(() => [Build, Audit])
    static rules = rules(this, ({ on }) =>
      scenario === "parallel"
        ? ([
            on(State.defect(Active)).update(Pipeline, ({ target, event }) => ({
              scopeHits: target.scopeHits + 1,
              incident: event.incident,
            })),
          ] as const)
        : ([on(State.defect(Active), CaughtOuterScope, capture)] as const),
    )
  }
  class Build extends State.Compound<Build>()("Build") {
    static states = States.make(() => [Compiling])
    static rules =
      scenario === "parallel" || scenario === "order"
        ? undefined
        : rules(this, ({ on }) => [on(State.defect(BuildRegion), CaughtInnerScope, capture)])
  }
  class Compiling extends State.Atomic<Compiling>()("Compiling") {
    static rules = rules(this, ({ spawn, on }) => {
      const mount = [spawn(Compiler), on(Compiler.Error)] as const
      switch (scenario) {
        case "order":
          return [
            ...mount,
            on(State.defect(Compiling), CaughtInnerScope, capture),
            on(Compiler.Defect, CaughtExact, capture),
          ] as const
        case "guard":
          return [...mount, on(Compiler.Defect, CaughtExact, capture).when(() => false)] as const
        case "inner":
          return [...mount] as const
        case "parallel":
          return [
            ...mount,
            on(Compiler.Defect).update(Pipeline, ({ target, event }) => ({
              exactHits: target.exactHits + 1,
              incident: event.incident,
            })),
          ] as const
      }
    })
  }
  class Audit extends State.Atomic<Audit>()("Audit") {}
  class CaughtExact extends State.Atomic<CaughtExact>()("CaughtExact", received) {}
  class CaughtInnerScope extends State.Atomic<CaughtInnerScope>()("CaughtInnerScope", received) {}
  class CaughtOuterScope extends State.Atomic<CaughtOuterScope>()("CaughtOuterScope", received) {}
  const BuildRegion = Build
  const parent = Statechart.make(Pipeline, {
    input: Schema.Void,
    init: () => [new Pipeline({ exactHits: 0, scopeHits: 0 })],
  })
  return { worker, Compiler, parent, Pipeline, CaughtExact, CaughtInnerScope, CaughtOuterScope }
}

export type Failure = "die" | "mixed"
export interface Escalation {
  readonly root: Frame
  readonly middle: Frame
  readonly worker: Frame
  readonly parked: readonly Engine.Incident[]
  readonly caught?: {
    readonly incident: Incident.Record
    readonly defect: unknown
    readonly redacted: ReturnType<typeof Incident.redact>
  }
  readonly fence?: { readonly error: string; readonly seq: number }
}

export const openTree = (policy: Policy) =>
  Effect.gen(function* () {
    const charts = tree(policy)
    const ops = yield* Engine.StatechartOps
    const gate = yield* Deferred.make<never, FontMissing>()
    yield* charts.worker.register({ activities: { RenderEdition: () => Deferred.await(gate) } })
    yield* charts.middle.register()
    yield* charts.root.register()
    const root = (yield* charts.root.client)(Statechart.id("ws-1"))
    yield* root.start()
    const middle = yield* root.child(charts.Publisher)
    const worker = yield* middle.child(charts.Renderer)
    const initial: Escalation = {
      root: yield* root.snapshot,
      middle: yield* middle.snapshot,
      worker: yield* worker.snapshot,
      parked: yield* ops.listParked(charts.root.name),
    }
    const fire = (failure: Failure) =>
      Effect.gen(function* () {
        const cause =
          failure === "die"
            ? Cause.die(new Error("Missing glyph table"))
            : Cause.fromReasons([
                Cause.makeFailReason(new FontMissing({ font: "Inter" })),
                Cause.makeDieReason(new Error("Broken rasterizer")),
              ])
        yield* Deferred.failCause(gate, cause)
        const read = Effect.gen(function* () {
          const parked = yield* ops.listParked(charts.root.name)
          // A park fences the root before it can publish another frame. Verify
          // the refused read and the retained diary head against the birth frame.
          const head = yield* root.snapshot.pipe(
            Effect.catchTag("InstanceParked", (error) => Effect.succeed(error)),
          )
          const children = { worker: yield* worker.snapshot, middle: yield* middle.snapshot }
          if (head._tag === "InstanceParked") {
            const last = (yield* root.timeline()).entries.at(-1)!
            if (last.seq !== initial.root.seq || last.snapshot._tag !== initial.root._tag)
              return yield* Effect.die(new Error("Unexpected parked head"))
            const frame: Escalation = {
              ...children,
              root: initial.root,
              parked,
              fence: { error: head._tag, seq: last.seq },
            }
            return frame
          }
          const event =
            Option.getOrUndefined(children.worker.at(charts.WorkerDegraded)) ??
            Option.getOrUndefined(children.middle.at(charts.MiddleRecovered)) ??
            Option.getOrUndefined(head.at(charts.RootHalted))
          const frame: Escalation = {
            ...children,
            root: head,
            parked,
            ...(event && {
              caught: {
                incident: event.incident,
                defect: event.defect,
                redacted: Incident.redact(event.incident),
              },
            }),
          }
          return frame
        })
        return yield* Effect.repeat(read, {
          until: (frame) => !!frame.caught || (!!frame.fence && frame.parked.length > 0),
          schedule: Schedule.spaced("1 millis"),
        })
      })
    return { initial, fire }
  })

export interface Precedence {
  readonly parent: Frame
  readonly compiler: Frame
  readonly exactHits: number
  readonly scopeHits: number
  readonly incident?: Incident.Record
  readonly winner?: "exact" | "inner" | "outer" | "local"
}

export const openPipeline = (scenario: Scenario) =>
  Effect.gen(function* () {
    const charts = pipeline(scenario)
    const gate = yield* Deferred.make<never>()
    yield* charts.worker.register({ activities: { RenderEdition: () => Deferred.await(gate) } })
    yield* charts.parent.register()
    const pipelineClient = (yield* charts.parent.client)(Statechart.id("build-1"))
    yield* pipelineClient.start(undefined)
    const child = yield* pipelineClient.child(charts.Compiler)
    const read = Effect.gen(function* () {
      const parent = yield* pipelineClient.snapshot
      const compiler = yield* child.snapshot
      const { exactHits, scopeHits, incident } = Option.getOrThrow(parent.at(charts.Pipeline))
      const exact = Option.getOrUndefined(parent.at(charts.CaughtExact))
      const inner = Option.getOrUndefined(parent.at(charts.CaughtInnerScope))
      const outer = Option.getOrUndefined(parent.at(charts.CaughtOuterScope))
      const record = exact?.incident ?? inner?.incident ?? outer?.incident ?? incident
      const frame: Precedence = {
        parent,
        compiler,
        exactHits,
        scopeHits,
        ...(record && {
          incident: record,
          winner:
            exact || exactHits
              ? "exact"
              : outer || scopeHits
                ? "outer"
                : scenario === "order"
                  ? "local"
                  : "inner",
        }),
      }
      return frame
    })
    const fire = () =>
      Effect.gen(function* () {
        yield* Deferred.die(gate, new Error("Broken rasterizer"))
        return yield* Effect.repeat(read, {
          until: (frame) => !!frame.incident,
          schedule: Schedule.spaced("1 millis"),
        })
      })
    return { initial: yield* read, fire }
  })

export function treeCharts(policy: Policy): readonly Statechart.AnyStatechart[] {
  const { root, middle, worker } = tree(policy)
  return [root, middle, worker]
}
export function pipelineCharts(scenario: Scenario): readonly Statechart.AnyStatechart[] {
  const { parent, worker } = pipeline(scenario)
  return [parent, worker]
}
