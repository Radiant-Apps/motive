import {
  type Child,
  type Frame,
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  type StatechartClient,
  StatechartEngine,
  States,
} from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import { Cause, Effect, Option, Result, Schedule, Schema } from "effect"

export const TaskInput = Schema.Struct({ label: Schema.NonEmptyString, remaining: Schema.Int })
export const TaskSummary = Schema.Struct({ trail: Schema.Array(Schema.String), capped: Schema.Boolean })
export const DepthExceeded = Schema.TaggedStruct("RecursiveDepthExceeded", {
  chart: Schema.String,
  maximumDepth: Schema.Int,
  depth: Schema.Int,
})
export const MAX_DEPTH = 2
const rootId = Statechart.id("job-1")
const boundary = {
  name: "TaskNode",
  input: TaskInput,
  output: TaskSummary,
  error: Schema.Never,
} as const

type TaskMachine = Statechart.AnyStatechart & {
  readonly input: typeof TaskInput
  readonly depth: Query.Of<number>
  readonly client: Effect.Effect<
    StatechartClient.For<State.Ref, never, typeof TaskInput>,
    StatechartEngine.DeclareError,
    StatechartEngine.StatechartEngine
  >
  register(): Effect.Effect<void, StatechartEngine.RegisterError, StatechartEngine.StatechartEngine>
}
interface Strategy {
  readonly guardDepth: boolean
  readonly catchDepthDefect: boolean
}
interface Definition {
  readonly chart: TaskMachine
  readonly Subtask: Child.Named<typeof boundary, "Subtask", "single">
}

export function makeTaskChart({ guardDepth, catchDepthDefect }: Strategy): Definition {
  const Self = Statechart.contract({ ...boundary, recursive: { maximumDepth: MAX_DEPTH } })
  const Subtask = Self.as("Subtask")
  const rules = Rules.of<typeof TaskNode>()
  const label = Query.gen(function* () {
    return `${(yield* TaskNode).label}@${yield* Self.depth}`
  })
  class TaskNode extends State.Compound<TaskNode>()("TaskNode", {
    ...TaskInput.fields,
    // The refused mount retires in this very step. Keep the original evidence for inspection.
    refusal: Schema.optionalKey(DepthExceeded),
  }) {
    static states = States.make(() => [Evaluating, Delegating, Finished])
  }
  class Evaluating extends State.Atomic<Evaluating>()("Evaluating") {
    static rules = rules(this, ({ always }) => [
      always(Delegating).when(
        Query.gen(function* () {
          const task = yield* TaskNode
          const depth = yield* Self.depth
          return task.remaining > 0 && (!guardDepth || depth < MAX_DEPTH)
        }),
      ),
      always(
        Finished,
        Query.map(label, (step) => ({ trail: [step], capped: false })),
      ),
    ])
  }
  class Delegating extends State.Atomic<Delegating>()("Delegating") {
    static rules = rules(this, ({ spawn, on }) => [
      spawn(
        Subtask,
        Query.gen(function* () {
          const task = yield* TaskNode
          return { label: `${task.label}/sub`, remaining: task.remaining - 1 }
        }),
      ),
      on(Subtask.Done, Finished, ({ event }) =>
        Query.map(label, (step) => ({
          trail: [step, ...event.value.trail],
          capped: event.value.capped,
        })),
      ),
      ...(catchDepthDefect
        ? [
            on(Subtask.Defect, Finished, ({ event }) =>
              Query.map(label, (step) => {
                const hit = Schema.decodeUnknownSync(DepthExceeded)(event.defect)
                return {
                  trail: [step, `refused:${hit.chart}@${hit.depth}/${hit.maximumDepth}`],
                  capped: true,
                }
              }),
            )
              .when(({ event }) => Schema.is(DepthExceeded)(event.defect))
              .update(TaskNode, ({ event }) => ({
                refusal: Schema.decodeUnknownSync(DepthExceeded)(event.defect),
              })),
          ]
        : []),
    ])
  }
  class Finished extends State.Done<Finished>()("Finished", TaskSummary) {}
  return { chart: Self.make(TaskNode, { init: ({ input }) => [new TaskNode(input)] }), Subtask }
}

const definitions = {
  base: makeTaskChart({ guardDepth: true, catchDepthDefect: true }),
  "cap-caught": makeTaskChart({ guardDepth: false, catchDepthDefect: true }),
  "cap-unhandled": makeTaskChart({ guardDepth: false, catchDepthDefect: false }),
}
export const TaskChart = definitions.base.chart
export type Mode = keyof typeof definitions
function task(mode: Mode) {
  return { label: "root", remaining: mode === "base" ? 2 : 3 }
}
const owner = Schema.Struct({ ...TaskInput.fields, refusal: Schema.optionalKey(DepthExceeded) })
interface TaskFrame {
  id: string
  depth: number
  label: string
  remaining: number
  state: string | undefined
  status: Frame["_tag"]
  summary: typeof TaskSummary.Type | undefined
  defect: typeof DepthExceeded.Type | undefined
}

function inspect(chart: TaskMachine, snapshot: Frame): TaskFrame {
  const { label, remaining, refusal } = Schema.decodeUnknownSync(owner)(snapshot.states[0])
  const defect = snapshot.cause && Cause.squash(snapshot.cause)
  return {
    id: snapshot.instanceId,
    depth: Query.evaluateSnapshot(chart.depth, Query.snapshotArgs(chart, snapshot)),
    label,
    remaining,
    state: snapshot.configuration.at(-1),
    status: snapshot._tag,
    summary: snapshot._tag === "Done" ? Schema.decodeUnknownSync(TaskSummary)(snapshot.value) : undefined,
    defect: Schema.is(DepthExceeded)(defect) ? defect : refusal,
  }
}

export interface Expansion {
  readonly mode: Mode
  readonly runs: readonly Simulator.Simulator<TaskMachine>[]
}
export function createExpansionRun(mode: Mode, input = task(mode)): Expansion {
  const { chart } = definitions[mode]
  return { mode, runs: [Effect.runSync(Simulator.make(chart, { name: rootId, input }))] }
}
export function framesOf({ mode, runs }: Expansion) {
  return runs.map((run) => inspect(definitions[mode].chart, run.snapshot))
}
function onlyDefects(cause: Cause.Cause<unknown>): cause is Cause.Cause<never> {
  return cause.reasons.every(Cause.isDieReason)
}
export function stepExpansion(run: Expansion): Expansion {
  const { mode, runs } = run
  const { chart, Subtask } = definitions[mode]
  const index = runs.findLastIndex((r) => r.snapshot._tag === "Running")
  if (index < 0) return run
  const parent = runs[index]!
  const child = runs[index + 1]?.snapshot
  if (!child) {
    const { children, ancestry } = parent.snapshot
    const member = children[0]
    if (!member || member.refusal || member.status !== "Running")
      throw new Error("Expected a pending Subtask")
    const next = Effect.runSync(
      Simulator.make(chart, {
        name: Identity.child(member),
        input: Schema.decodeUnknownSync(TaskInput)(member.input),
        depth: member.depth!,
        ancestors: ancestry,
      }),
    )
    return { mode, runs: [...runs, next] }
  }
  const next =
    child._tag === "Escalated" && onlyDefects(child.cause)
      ? parent.rejectChild(Subtask, child.cause)
      : parent.resolveChild(Subtask, Schema.decodeUnknownSync(TaskSummary)(child.value))
  return { mode, runs: runs.with(index, Result.getOrThrow(next)) }
}
export function runToEnd(run: Expansion): Expansion {
  while (run.runs[0]!.snapshot._tag === "Running") run = stepExpansion(run)
  return run
}

// Read the original mounts from the diary. By awaitTerminal the finished
// parents have left Delegating and no longer have a current child.
const births = Schema.Array(
  Schema.Struct({ ref: Schema.String, attempt: Schema.Int, status: Schema.String }),
)
export function runLiveMemoryTree(mode: Mode, input = task(mode)) {
  return Effect.gen(function* () {
    const { chart, Subtask } = definitions[mode]
    yield* chart.register()
    const client = yield* chart.client
    const root = client(rootId)
    yield* root.start(input)
    const ops = yield* StatechartEngine.StatechartOps
    const parked =
      mode === "cap-unhandled" && input.remaining > MAX_DEPTH
        ? (yield* Effect.repeat(ops.listParked(chart.name), {
            until: (rows) => rows.length > 0,
            schedule: Schedule.spaced("1 millis"),
          }))[0]
        : undefined
    if (!parked) yield* root.awaitTerminal
    const frames = []
    const history = []
    let id: Statechart.InstanceId = rootId
    while (true) {
      const node = client(id)
      const { entries } = yield* node.timeline()
      history.push({ id, statuses: entries.map((entry) => entry.snapshot._tag) })
      if (id !== parked?.target.instanceId) frames.push(inspect(chart, yield* node.snapshot))
      const [child] = yield* Schema.decodeUnknownEffect(births)(entries[0]!.snapshot.children)
      if (!child || child.status !== "Running") {
        return { frames, history, parked, childAbsent: Option.isNone(yield* node.childOption(Subtask)) }
      }
      id = Identity.child(child)
    }
  }).pipe(Effect.timeout("4 seconds"), Effect.provide(StatechartEngine.layerMemory))
}
