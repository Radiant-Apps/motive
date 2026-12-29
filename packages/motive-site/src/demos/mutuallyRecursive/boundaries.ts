import { Query, Rules, Simulator, State, Statechart, States } from "@radiantops/motive"
import { Effect, Predicate, Schema } from "effect"
import { WorkItem, WorkReport } from "./plannerExecutor.js"
import { childOptions } from "./stack.js"

function law(run: () => unknown) {
  try {
    run()
  } catch (error) {
    if (Predicate.hasProperty(error, "_tag") && typeof error._tag === "string") return error._tag
    throw error
  }
  throw new Error("Expected the contract check to fail")
}

const member = { input: WorkItem, output: WorkReport, error: Schema.Never }
const members = { Planner: member, Executor: member }
const recursive = { maximumDepth: 2 }

function route(wrap: boolean) {
  const bridge = Statechart.contract({ name: "Wrapper", ...member })
  const forward = Rules.of<typeof Wrapper>()
  class Wrapper extends State.Compound<Wrapper>()("Wrapper", WorkItem) {
    static states = States.make(() => [Forwarding, Forwarded])
  }
  class Forwarding extends State.Atomic<Forwarding>()("Forwarding") {
    static rules = forward(this, ({ spawn, on }) => [
      spawn(
        group.Executor,
        Query.gen(function* () {
          const { task, subtasksRemaining } = yield* Wrapper
          return { task, subtasksRemaining }
        }),
      ),
      on(group.Executor.Done, Forwarded, ({ event }) => event.value),
    ])
  }
  class Forwarded extends State.Done<Forwarded>()("Forwarded", WorkReport) {}
  const group = Statechart.contract({ recursive, members }, ({ Planner: planner, Executor: executor }) => {
    const input = Query.gen(function* () {
      const { task, subtasksRemaining } = yield* Planner
      return { task, subtasksRemaining }
    })
    const plan = Rules.of<typeof Planner>()
    class Planner extends State.Compound<Planner>()("Planner", WorkItem) {
      static states = States.make(() => [Delegating, PlanDone])
    }
    class Delegating extends State.Atomic<Delegating>()("Delegating") {
      static rules = plan(this, ({ spawn, on }) => [
        wrap ? spawn(bridge, input) : spawn(executor, input),
        wrap
          ? on(bridge.Done, PlanDone, ({ event }) => event.value)
          : on(executor.Done, PlanDone, ({ event }) => event.value),
      ])
    }
    class PlanDone extends State.Done<PlanDone>()("PlanDone", WorkReport) {}
    class Executor extends State.Done<Executor>()("Executor", WorkReport) {}
    return {
      Planner: planner.make(Planner, { init: ({ input }) => [new Planner(input)] }),
      Executor: executor.make(Executor, {
        init: ({ input }) => [new Executor({ value: { task: input.task, steps: ["execute"] } })],
      }),
    }
  })
  return { ...group, Wrapper: bridge.make(Wrapper, { init: ({ input }) => [new Wrapper(input)] }) }
}

export function detour(wrap: boolean) {
  const { Planner, Wrapper, Executor } = route(wrap)
  const root = Effect.runSync(
    Simulator.make(Planner, { input: { task: "ship-release", subtasksRemaining: 0 } }),
  ).snapshot
  const middle = wrap ? Effect.runSync(Simulator.make(Wrapper, childOptions(root))).snapshot : undefined
  const leaf = Effect.runSync(Simulator.make(Executor, childOptions(middle ?? root))).snapshot
  const frames = (middle ? [root, middle, leaf] : [root, leaf]).map((snapshot) => {
    const read = Query.snapshotArgs(snapshot.program.chart, snapshot)
    const group = Query.evaluateSnapshot(Query.option(Planner.depth), read)
    return {
      name: snapshot.chartName,
      ancestryDepth: Query.evaluateSnapshot(Query.ancestryDepth, read),
      depth: group._tag === "Some" ? Query.evaluateSnapshot(Executor.depth, read) : group._tag,
    }
  })
  return {
    frames,
    strict: middle && law(() => Query.evaluateSnapshot(Planner.depth, Query.snapshotArgs(Wrapper, middle))),
  }
}

export const probes = {
  empty: { label: "Empty members", stage: "Statechart.contract", code: "members: {}" },
  omit: { label: "Omit Executor", stage: "Builder return check", code: "return { Planner }" },
  swap: {
    label: "Swap members",
    stage: "Builder return check",
    code: "return { Planner: Executor, Executor: Planner }",
  },
  negative: {
    label: "Negative depth",
    stage: "Statechart.contract",
    code: "recursive: { maximumDepth: -1 }",
  },
  rename: {
    label: "Rename member",
    stage: "Statechart.named",
    code: 'Statechart.named(group.Planner, "Alt")',
  },
}
export type Probe = keyof typeof probes

export function probe(id: Probe) {
  return law(() => {
    if (id === "rename") return Statechart.named(route(false).Planner, "Alt")
    if (id === "empty") return Statechart.contract({ recursive, members: {} }, () => ({}))
    const limit = id === "negative" ? { maximumDepth: -1 } : recursive
    return Statechart.contract(
      { recursive: limit, members },
      ({ Planner: planner, Executor: executor }) => {
        class Planner extends State.Done<Planner>()("Planner", WorkReport) {}
        class Executor extends State.Done<Executor>()("Executor", WorkReport) {}
        const value = { task: "ship-release", steps: [] }
        const closed = {
          Planner: planner.make(Planner, { init: () => [new Planner({ value })] }),
          Executor: executor.make(Executor, { init: () => [new Executor({ value })] }),
        }
        // Reproduce malformed JavaScript returns after both valid closures.
        if (id === "omit") Reflect.deleteProperty(closed, "Executor")
        if (id === "swap") Object.assign(closed, { Planner: closed.Executor, Executor: closed.Planner })
        return closed
      },
    )
  })
}
