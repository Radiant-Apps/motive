import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ModelCheck, issues } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect } from "effect"
import ts from "typescript-ts6"
import { describe, expect, it } from "vitest"
import { diagnose } from "../scripts/type-checks.ts"
import { channels, wells } from "../src/components/ModelCheckBeat.js"
import { exploreOrder } from "../src/data/orderGraph.js"
import { inspectSlot } from "../src/demos/OpenSlotWitnessExplorable.js"
import { experiment } from "../src/lessons/charts/openSlot.js"
import { valueOf } from "../src/lessons/runtime.js"
import * as Broken from "../src/lessons/charts/order01.js"
import * as Refunded from "../src/lessons/charts/order02.js"
import * as Cancellable from "../src/lessons/charts/order03.js"
import * as Retrying from "../src/lessons/charts/order04.js"
import * as Capped from "../src/lessons/charts/order05.js"
import { modelChecking } from "../src/lessons/modelChecking.js"
import { sources } from "../src/lessons/sources/modelChecking.js"
import { builtInPlaygroundExamples } from "../src/playground/PlaygroundExamples.js"
import { checkLimit, createSandboxSession } from "../src/playground/sandboxWorker.js"

const run = Effect.runSync

describe("the order that every surface shares", () => {
  it.each(Object.entries(sources))("compiles %s with no type errors and no lint issues", (name, source) => {
    expect(source).toBe(
      readFileSync(join(import.meta.dirname, "../src/lessons/charts", name + ".ts"), "utf8").trimEnd(),
    )
    expect(diagnose(name + ".ts", source).found).toEqual([])
    expect(analyzeChartStyleSource(name + ".ts", source)).toEqual([])
  })

  it("strands a paid customer in two steps, although every outcome is handled", () => {
    expect(issues(Broken.OrderChart)).toEqual([])
    const report = run(Broken.check)
    expect(report).toMatchObject({ status: "Violated", states: 7, transitions: 10, bounds: [] })
    const [violation, ...others] = report.violations
    expect(others).toEqual([])
    expect(ModelCheck.formatCounterexample(violation!).split("\n").slice(0, 4)).toEqual([
      "Deadlock (No committing stimulus) at depth 2",
      "  0. boot Order",
      "  1. resolve Charge",
      '  2. reject Reserve "SoldOut"',
    ])
    expect(violation!.snapshot.configuration).toEqual([
      "",
      "Fulfilling",
      "Fulfilling.Payment",
      "Fulfilling.Payment.Paid",
      "Fulfilling.Stock",
      "Fulfilling.Stock.SoldOut",
    ])
    // It is the only dead end in the whole graph, not just the first.
    const all = run(ModelCheck.explore(Broken.OrderChart, { ...Broken.model, stopOnFirstViolation: false }))
    expect(all).toMatchObject({ exhaustive: true, states: 7, transitions: 10 })
    expect(all.violations).toHaveLength(1)
  })

  it("passes exhaustively with one more transition once the customer is refunded", () => {
    expect(issues(Refunded.OrderChart)).toEqual([])
    expect(run(Refunded.check)).toMatchObject({
      status: "Passed",
      exhaustive: true,
      states: 7,
      transitions: 11,
      violations: [],
      reachability: { unreachable: [], coverage: 1 },
    })
  })

  it("cuts exactly the graph the checker walks into the homepage plate", () => {
    const { found, ...broken } = exploreOrder(false)
    expect(broken).toEqual({
      status: "Violated",
      exhaustive: false,
      states: 7,
      transitions: 10,
      steps: ["resolve Charge", 'reject Reserve "SoldOut"'],
      path: ["Charging+Reserving", "Paid+Reserving", "Paid+SoldOut"],
    })
    const [states, steps] = [
      found.filter((id) => !id.includes(">")),
      found.filter((id) => id.includes(">")),
    ]
    expect(states.toSorted()).toEqual(Object.keys(wells).toSorted())
    expect(steps.toSorted()).toEqual(Object.keys(channels).toSorted())
    // The refund takes over the dead end's well, and adds the one channel out of it.
    const refunded = exploreOrder(true)
    expect(refunded).toMatchObject({ status: "Passed", exhaustive: true, states: 7, transitions: 11 })
    expect(refunded.found.map((id) => id.replace("Refunding", "Paid+SoldOut")).toSorted()).toEqual(
      [...found, "Paid+SoldOut>Cancelled"].toSorted(),
    )
  })

  it("saves the exact witness it found, and replays it into Refunding", () => {
    expect(Refunded.stranded).toEqual(run(Broken.check).violations[0]!.trace)
    expect(run(Refunded.endsIn)).toBe("Refunding")
  })

  it("catches a paid order cancelled without a refund", () => {
    const report = run(Cancellable.check)
    expect(report.violations).toHaveLength(1)
    expect(report.violations[0]).toMatchObject({
      kind: "TransitionViolation",
      name: "refund before cancelling",
      depth: 2,
    })
    expect(report.violations[0]!.trace.map(ModelCheck.formatStep)).toEqual([
      "resolve Charge",
      "send Cancel",
    ])
    // Every path still ends, so a search for dead ends alone finds nothing.
    const { transitionInvariants: _, ...model } = Cancellable.model
    expect(run(ModelCheck.explore(Cancellable.OrderChart, model)).status).toBe("Passed")
  })

  it("finds the refund that retries forever, and only that", () => {
    const report = run(Retrying.check)
    expect(report.violations).toHaveLength(1)
    const [lasso] = report.violations
    expect(lasso).toMatchObject({ kind: "LivenessViolation", name: "the order ends", depth: 2 })
    expect(lasso!.cycle!.map(ModelCheck.formatStep)).toEqual(['reject Refund "Unavailable"'])
    const again = run(ModelCheck.replay(Retrying.OrderChart, [...lasso!.trace, ...lasso!.cycle!]))
    expect(ModelCheck.canonicalStateKey(again.snapshot)).toBe(ModelCheck.canonicalStateKey(lasso!.snapshot))
    const { eventually: _, ...model } = Retrying.model
    expect(run(ModelCheck.explore(Retrying.OrderChart, model)).status).toBe("Passed")
  })

  it("invents a retry loop if the key merges different refund attempts", () => {
    const report = run(
      ModelCheck.explore(Capped.OrderChart, {
        ...Capped.model,
        stateKey: (snapshot) => JSON.stringify(snapshot.configuration),
      }),
    )
    const [loop] = report.violations
    expect(loop).toMatchObject({ kind: "LivenessViolation", name: "the order ends" })
    expect(loop!.cycle!.map(ModelCheck.formatStep)).toEqual(['reject Refund "Unavailable"'])
  })

  it("proves the capped order, and calls the same search stopped early Partial", () => {
    expect(run(Capped.check)).toMatchObject({ status: "Passed", exhaustive: true, states: 10 })
    expect(run(Capped.glance)).toMatchObject({
      status: "Partial",
      exhaustive: false,
      bounds: ["maxDepth"],
      violations: [],
    })
    // The Playground guide says a depth of 5 is enough.
    const search = (maxDepth: number) =>
      run(ModelCheck.explore(Capped.OrderChart, { ...Capped.model, maxDepth })).status
    expect([4, 5].map(search)).toEqual(["Partial", "Passed"])
  })
})

const emit = (source: string) =>
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText
const load = (source: string) => {
  const session = createSandboxSession()
  return { session, first: session({ type: "load", javascript: emit(source), instanceId: "order-1" }) }
}
const { sourceCode: stuck } = builtInPlaygroundExamples.find(({ id }) => id === "stuck-order")!
const hint = "// always(Refunding)"

describe("checks in the Playground", () => {
  it("shows the stuck order, steps through it, and passes once the line is uncommented", () => {
    expect(diagnose("stuck-order.ts", stuck).found).toEqual([])
    expect(analyzeChartStyleSource("stuck-order.ts", stuck)).toEqual([])
    const { session, first } = load(stuck)
    expect(first).toMatchObject({ status: "Running", liveSeq: 1, checks: [{ name: "check" }] })
    expect(first.checks[0]).toMatchObject({
      method: "explore",
      status: "Violated",
      states: 7,
      transitions: 10,
      violation: { kind: "Deadlock", steps: ["resolve Charge", 'reject Reserve "SoldOut"'], cycle: [] },
    })
    const end = session({ type: "witness", check: 0 })
    expect(end).toMatchObject({ liveSeq: 3, selectedSeq: 3, instanceId: "order-1", checks: first.checks })
    expect(end.error).toBeUndefined()
    expect(end.runningWork).toEqual([])
    expect(end.steps.map(({ trigger }) => trigger)).toEqual([
      "Start",
      "resolve Charge",
      'reject Reserve "SoldOut"',
    ])
    expect(end.trace.map(({ trigger }) => trigger)).toEqual(end.steps.map(({ trigger }) => trigger))
    // The ordinary timeline still works on it, including a fork from the middle.
    expect(session({ type: "selectStep", seq: 2 }).pinned?.activePaths).toContain("Fulfilling.Payment.Paid")
    expect(session({ type: "forkAt", seq: 2 }).fork?.seq).toBe(2)
    expect(structuredClone(end)).toEqual(end)

    expect(stuck.split(hint)).toHaveLength(2)
    const fixed = stuck.replace(hint, "always(Refunding)")
    expect(diagnose("stuck-order.ts", fixed).found).toEqual([])
    expect(load(fixed).first.checks).toMatchObject([
      { status: "Passed", states: 7, transitions: 11, unreachable: [] },
    ])
  })

  it("goes once round a loop, and reports two checks on one chart", () => {
    const retry = load(sources.order04).session({ type: "witness", check: 0 })
    expect(retry.steps.map(({ trigger }) => trigger)).toEqual([
      "Start",
      "resolve Charge",
      "send Cancel",
      'reject Refund "Unavailable"',
    ])
    expect(retry.activePaths).toEqual(["", "Refunding"])
    const { session, first } = load(sources.order05)
    expect(first.checks).toMatchObject([
      { name: "check", method: "verify", status: "Passed" },
      { name: "glance", method: "explore", status: "Partial", bounds: ["maxDepth"] },
    ])
    expect(session({ type: "witness", check: 0 }).error).toBe("This check has no steps to show.")
  })

  it("keeps the chart when the program runs a failing verify itself", () => {
    const { first } = load(
      stuck
        .replace('from "effect"', 'from "effect"\nimport { Effect } from "effect"')
        .replace(/export const check = .*/u, "Effect.runSync(ModelCheck.verify(OrderChart, model))"),
    )
    expect(first).toMatchObject({ chartName: "Order", status: "Running" })
    expect(first.error).toBeUndefined()
    expect(first.checks).toMatchObject([{ name: "Order", method: "verify", status: "Violated" }])
  })

  it("never checks a chart that did not ask, and says when the Playground stopped the search", () => {
    const plain = stuck.replace(/export const check = .*/u, "")
    expect(load(plain).first.checks).toEqual([])
    const counter = `import { ModelCheck, Rules, State, Statechart } from "@radiantops/motive"
import { Schema } from "effect"
const Add = Schema.TaggedStruct("Add", {})
const rules = Rules.of()
class Count extends State.Atomic()("Count", { n: Schema.Int }) {
  static rules = rules(this, ({ on }) => [on(Add).update(Count, ({ state }) => ({ n: state.n + 1 }))])
}
export const CountChart = Statechart.make(Count, {
  accepts: [Add], input: Schema.Int, init: ({ input }) => [new Count({ n: input })],
})
const options = { simulator: { input: 40 }, events: [Add.make({})], maxDepth: 1e6 }
export const endless = ModelCheck.explore(CountChart, options)
export const asked = ModelCheck.explore(CountChart, { ...options, maxStates: 9 })
export const broken = ModelCheck.explore(CountChart, { ...options, maxStates: 0 })
`
    const { first } = load(counter)
    expect(first.checks).toMatchObject([
      {
        name: "endless",
        status: "Partial",
        states: checkLimit,
        bounds: ["the Playground limit of 2,000 states"],
      },
      { name: "asked", status: "Partial", states: 9, bounds: ["maxStates"] },
      { name: "broken", status: "Failed" },
    ])
    // The chart starts from the input its checks were given.
    expect(first.facets).toMatchObject({ "": { n: 40 } })
  })

  it("says what a check had no way to do", () => {
    const waiting = `import { Activity, ModelCheck, Resource, Rules, State, Statechart, Timer } from "@radiantops/motive"
import { Exit, Schema } from "effect"
const Text = Schema.TaggedStruct("Text", {})
const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Expiries")
const Cache = Resource.make("Cache", { key: Schema.String, resource: Schema.String }).pipe(Resource.expires(Ttl))
const Load = Activity.make("Load", { sends: [Text], success: Schema.Struct({ page: Cache.Output }) })
const rules = Rules.of()
class Page extends State.Atomic()("Page") {
  static rules = rules(this, ({ provide, invoke, on }) => [
    provide(Cache), invoke(Load), on(Text), on(Load.Done), on(Load.Error),
  ])
}
export const PageChart = Statechart.make(Page)
export const check = ModelCheck.explore(PageChart, {
  simulator: { timers: { Ttl: 10 } },
  activities: { Load: [Exit.succeed({ page: "home" })] },
})
export const kept = ModelCheck.explore(PageChart, {
  simulator: { timers: { Ttl: 10 } },
  activities: { Load: [Exit.succeed({ page: "home" })] },
  transitionInvariants: { kept: (before, after, step) => step.op !== "expire" },
})
`
    const { session, first } = load(waiting)
    expect(first.checks).toMatchObject([
      {
        status: "Partial",
        bounds: [],
        untried: ["send “Text” from “Load”"],
      },
      {
        status: "Violated",
        violation: { steps: ['resolve Load {"page":"home"}', 'expire Cache["home"]'] },
      },
    ])
    // The timeline shows the expiry as a step, and its clock stands still.
    const end = session({ type: "witness", check: 1 })
    expect(end.error).toBeUndefined()
    expect(end.steps.at(-1)?.trigger).toBe("expire")
    expect(end.now).toBe(first.now)
  })

  it("checks and replays both sides of the displayed open-slot example in the Playground", () => {
    const snippet = modelChecking.lesson.proseSections
      .flatMap((section) => section.blocks)
      .find((block) => block._tag === "Code" && block.filename === "modelcheck-open-slot.ts")
    if (snippet?._tag !== "Code") throw new Error("Missing modelcheck-open-slot.ts snippet")
    expect(analyzeChartStyleSource("modelcheck-open-slot.ts", snippet.code)).toEqual([])
    expect(diagnose("modelcheck-open-slot.ts", snippet.code).found).toEqual([])
    const { first, session } = load(snippet.code)
    expect(first.error).toBeUndefined()
    expect(first).toMatchObject({
      chartName: "Harness",
      status: "Running",
      checks: [
        {
          name: "checkParent",
          method: "explore",
          status: "Violated",
          violation: { kind: "Deadlock", steps: ['rejectChild CacheReader "Busy"'] },
        },
        {
          name: "checkReader",
          method: "explore",
          status: "Violated",
          violation: {
            kind: "Deadlock",
            steps: [expect.stringContaining('reject Read {"_tag":"ResourceUnavailable"')],
          },
        },
        { name: "verifyReader", method: "verify", status: "Passed", unreachable: [] },
        { name: "verifyOpenSlot", method: "verify", status: "Passed", unreachable: [] },
      ],
    })
    expect(session({ type: "witness", check: 0 }).activePaths).toEqual(["", "Degraded"])
    expect(session({ type: "witness", check: 1 }).activePaths).toEqual(["", "Failed"])
  })
})

describe("the open Resource slot", () => {
  it("refuses direct exploration before boot", () => {
    const model = { mode: "open", fixed: false, both: true, replay: false } as const
    expect(run(Effect.flip(experiment("open", false, true).search))).toMatchObject({
      _tag: "ResourceRequirementsNotClosed",
      detail: "CacheReader",
      context: [{ direction: "Input", slot: "Pool", reason: "Unresolved", source: { tag: "Cache" } }],
    })
    expect(inspectSlot(model)).toMatchObject({
      status: "ResourceRequirementsNotClosed",
      summary: expect.stringContaining("0 states"),
      detail: "Cache.Input · slot Pool · Unresolved",
    })
  })

  it.each([
    ["child", "Failed", 'reject Read {"_tag":"ResourceUnavailable"', 'Error Failed "Busy"'],
    ["parent", "Degraded", 'rejectChild CacheReader "Busy"', "Done Unavailable"],
  ] as const)(
    "exposes the missing failure and replays it against both %s rules",
    (mode, state, step, end) => {
      const model = { mode, fixed: false, both: true, replay: true }
      expect(inspectSlot({ ...model, both: false })).toMatchObject({
        status: "Passed",
        reachability: 'unreachable: ["' + state + '"]',
      })
      const { machine, search } = experiment(mode, false, true)
      const report = run(search)
      const [failure] = report.violations
      expect(failure).toMatchObject({ kind: "Deadlock", depth: 1 })
      const detail = ModelCheck.formatCounterexample(failure!)
      expect(detail).toContain("1. " + step)
      expect(detail).toContain("Running " + state)
      expect(run(ModelCheck.replay(machine, failure!.trace)).snapshot.configuration).toEqual(["", state])
      expect(inspectSlot(model)).toMatchObject({
        status: "Violated",
        detail,
        replay: "Replay → Running " + state + " · Can happen next: Nothing",
      })
      expect(run(experiment(mode, true, true).search)).toMatchObject({
        status: "Passed",
        exhaustive: true,
        states: 3,
        transitions: 2,
        reachability: { unreachable: [] },
      })
      expect(inspectSlot({ ...model, fixed: true })).toMatchObject({
        status: "Passed",
        replay: "Replay → " + end,
      })
    },
  )
})

it("confirms the deadlock when the reader finds it by hand", () => {
  const session = modelChecking.lesson.beats[0]!.createRuntime!()
  session.dispatch("Charge.Done")
  const found = session.dispatch("Reserve.Error")
  expect(valueOf(found, "Result")).toBe("Violated")
  expect(valueOf(found, "Witness")).toBe('resolve Charge, reject Reserve "SoldOut"')
})

it("shows the test outcome in Evidence and only counts visits for the refund loop", () => {
  for (const [index, beat] of modelChecking.lesson.beats.entries()) {
    const session = beat.createRuntime!()
    expect(beat.primaryReadouts).toHaveLength(index === 4 ? 2 : 3)
    expect(valueOf(session.snapshot(), "Times in this state") !== undefined).toBe(index === 3)
    const snapshot = session.dispatch("Check")
    expect(valueOf(snapshot, "ModelCheck.verify")).toBe(
      index === 1 || index === 4 ? "Succeeded" : "ModelCheckFailure",
    )
  }
})

it("shows only the selected search and identifies the first exhaustive depth", () => {
  const session = modelChecking.lesson.beats[4]!.createRuntime!()
  expect(modelChecking.lesson.beats[4]!.primaryReadouts).toEqual(["Result", "Searched"])
  for (const depth of [2, 4, 5, 64, 4]) {
    const report = run(ModelCheck.explore(Capped.OrderChart, { ...Capped.model, maxDepth: depth }))
    const snapshot = session.dispatch("Depth" + depth)
    expect(valueOf(snapshot, "Result")).toBe(depth < 5 ? "Partial, stopped at maxDepth" : "Passed")
    expect(valueOf(snapshot, "Searched")).toBe(
      report.states + " states · " + report.transitions + " transitions",
    )
    expect(snapshot.actions.filter((a) => a.active).map((a) => a.id)).toEqual(["Depth" + depth])
    expect(modelChecking.lesson.exercises[4]!.check!(snapshot)).toBe(depth === 5)
    expect(valueOf(snapshot, "Exhaustive")).toBe(String(report.exhaustive))
  }
})
