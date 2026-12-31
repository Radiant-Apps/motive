import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ModelCheck, issues } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect } from "effect"
import ts from "typescript-ts6"
import { describe, expect, it } from "vitest"
import { diagnose } from "../scripts/type-checks.ts"
import { channels, wells } from "../src/components/ModelCheckBeat.js"
import * as Refunded from "../src/data/order/refunded.js"
import * as Broken from "../src/data/order/stranded.js"
import { exploreOrder } from "../src/data/orderGraph.js"
import { builtInPlaygroundExamples } from "../src/playground/PlaygroundExamples.js"
import { checkLimit, createSandboxSession } from "../src/playground/sandboxWorker.js"
import { printed, quotedReplay } from "./quotedEscrow.js"

const run = Effect.runSync

describe("the order on the homepage", () => {
  it("strands a paid customer in two steps, although every outcome is handled", () => {
    expect(issues(Broken.OrderChart)).toEqual([])
    const report = run(
      ModelCheck.explore(Broken.OrderChart, { ...Broken.model, stopOnFirstViolation: false }),
    )
    expect(report).toMatchObject({ status: "Violated", exhaustive: true, states: 7, transitions: 10 })
    // It is the only dead end in the whole graph, not just the first.
    const [violation, ...others] = report.violations
    expect(others).toEqual([])
    expect(ModelCheck.formatCounterexample(violation!).split("\n").slice(0, 4)).toEqual([
      "Deadlock (No committing stimulus) at depth 2",
      "  0. boot Order",
      "  1. resolve Charge",
      '  2. reject Reserve "SoldOut"',
    ])
  })

  it("passes exhaustively with one more transition once the customer is refunded", () => {
    expect(issues(Refunded.OrderChart)).toEqual([])
    expect(run(ModelCheck.verify(Refunded.OrderChart, Refunded.model))).toMatchObject({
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

const read = (file: string) =>
  readFileSync(join(import.meta.dirname, "../src/demos/model-checking", file), "utf8")
/** Each state in a program with its rules, however the program is laid out. */
const states = (code: string) =>
  Object.fromEntries(
    code
      .replace(/^\s*\/\/.*$|^\s*\/\*\*.*\*\/$/gmu, "")
      .replace(/\b\w+Rules\b/gu, "rules")
      .split(/^(?=\s*(?:export )?(?:class|const) )/mu)
      .flatMap((part) => {
        const [, name, body] = /^\s*(?:export )?class (\w+)([\s\S]*)$/u.exec(part) ?? []
        return name && body ? [[name, body.replace(/\s+/gu, "").replace(/,(?=[\])}])/gu, "")]] : []
      }),
  )

describe("the programs on the Model Checking page", () => {
  const checks = (filename: string) => {
    const { first } = load(printed(filename))
    expect(first.error).toBeUndefined()
    expect(analyzeChartStyleSource(filename, printed(filename))).toEqual([])
    return first.checks
  }

  it("prove the Escrow, and report what each comment says", () => {
    expect(checks("escrow-check.ts")).toMatchObject([
      { method: "verify", status: "Passed", states: 5, unreachable: [] },
    ])
    expect(checks("untried-events.ts")).toMatchObject([
      { status: "Partial", bounds: [], untried: ["send “Disconnect” from “Socket”"] },
    ])
    expect(checks("state-key.ts")).toMatchObject([{ method: "verify", status: "Passed" }])
    expect(load(quotedReplay(printed("replay-regression.ts"))).first).toMatchObject({
      checks: [{ status: "Violated", violation: { steps: ["send OpenDispute", "send Freeze"] } }],
    })
  })

  it("find the parent's dead end behind a closed Worker that passes", () => {
    // The Playground keeps web workers from its programs, and with them the name. It starts the chart that
    // a program exports, and only the parent can start.
    const program = printed("open-slot-check.ts")
      .replace(/\bWorker\b/gu, "Runner")
      .replace("export const WorkerChart", "const WorkerChart")
      .replace("const CoordinatorChart", "export const CoordinatorChart")
    const { first } = load(program)
    expect(first.error).toBeUndefined()
    expect(first.checks).toMatchObject([
      { method: "verify", status: "Passed" },
      { method: "explore", status: "Violated", violation: { steps: ['rejectChild Runner "Busy"'] } },
    ])
  })

  it("are the charts that the plates run", () => {
    const escrow = states(printed("escrow-check.ts"))
    expect(states(read("escrow.ts"))).toEqual(escrow)
    const { Frozen, ...rest } = states(read("buggyEscrow.ts"))
    expect({ ...rest, Frozen: escrow.Frozen }).toEqual(escrow)
    expect(Frozen).toBe('extendsState.Atomic<Frozen>()("Frozen"){}')

    // Both Workers share a file on the page, so the closed one has class names of its own there.
    const closed = read("workerModel.ts")
      .replace(/\bWorker\b(?!")/gu, "ClosedWorker")
      .replace(/\b(Working|Blocked|Finished|Failed)\b(?!")/gu, "Model$1")
    expect({ ...states(read("worker.ts")), ...states(closed) }).toEqual(
      states(printed("open-slot-check.ts")),
    )
  })
})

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
    const refund = `import { Activity, ModelCheck, Rules, State, Statechart, States } from "@radiantops/motive"
import { Exit, Schema } from "effect"
const Refund = Activity.make("Refund", { success: Schema.Void, error: Schema.Literal("Unavailable") })
const rules = Rules.of()
class Order extends State.Compound()("Order") { static states = States.make(() => [Refunding, Cancelled]) }
class Refunding extends State.Atomic()("Refunding") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Refund), on(Refund.Done, Cancelled), on(Refund.Error, Refunding).reenter(),
  ])
}
class Cancelled extends State.Done()("Cancelled") {}
export const OrderChart = Statechart.make(Order)
const model = { activities: { Refund: [Exit.void, Exit.fail("Unavailable")] } }
export const ends = ModelCheck.explore(OrderChart, {
  ...model, eventually: { "the order ends": (order) => order._tag === "Done" },
})
export const check = ModelCheck.verify(OrderChart, model)
export const glance = ModelCheck.explore(OrderChart, { ...model, maxStates: 1 })
`
    const { session, first } = load(refund)
    expect(first.checks).toMatchObject([
      { name: "ends", status: "Violated", violation: { kind: "LivenessViolation" } },
      { name: "check", method: "verify", status: "Passed" },
      { name: "glance", method: "explore", status: "Partial", bounds: ["maxStates"] },
    ])
    const retry = session({ type: "witness", check: 0 })
    expect(retry.steps.map(({ trigger }) => trigger)).toEqual(["Start", 'reject Refund "Unavailable"'])
    expect(retry.activePaths).toEqual(["", "Refunding"])
    expect(session({ type: "witness", check: 1 }).error).toBe("This check has no steps to show.")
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
})
