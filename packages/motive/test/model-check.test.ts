import { runInNewContext } from "node:vm"
import { expect, it } from "vitest"
import {
  BigDecimal,
  Cause,
  Chunk,
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  Exit,
  HashMap,
  HashSet,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect"
import {
  Activity,
  Component,
  HistoryDefault,
  ModelCheck,
  Namespace,
  Query,
  Resource,
  Rules,
  Simulator,
  Snapshot,
  State,
  Statechart,
  States,
  Timer,
  Violation,
} from "@radiantops/motive"
import { Decide, LoanChart, Rejected } from "../fixtures/Branches.js"
import * as Desk from "../fixtures/Desk.js"
import * as Ticket from "../fixtures/Ticket.js"
import { winnersOf } from "./contract-branches.js"

const run = Effect.runSync
const Go = Schema.TaggedStruct("Go", { target: Schema.Int })
const graphRules = Rules.of<typeof Point>()
class Point extends State.Atomic<Point>()("Point", {
  id: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = graphRules(this, ({ on }) => [on(Go).update(Point, ({ event }) => ({ id: event.target }))])
}
const graph = Statechart.make(Point, { accepts: [Go] })
const at = (s: Snapshot.Frame) => Option.getOrThrow(s.at(Point)).id
const go = (target: number) => Go.make({ target })
const links =
  (...edges: readonly (readonly number[])[]) =>
  (s: Snapshot.Frame) =>
    (edges[at(s)] ?? []).map(go)
const goal = (s: Snapshot.Frame) => at(s) === 2

it("covers the stable states of a finite chart, ignoring refused commands and history pseudo-states", () => {
  const result = run(
    ModelCheck.verify(Ticket.TicketChart, {
      simulator: { input: { ticketId: "42" } },
      events: [
        Ticket.Assign.make({ assignee: "Sam" }),
        Ticket.Pause.make({ reason: "review" }),
        Ticket.Resume.make({}),
        Ticket.Resolve.make({ summary: "fixed" }),
      ],
      forbidUnreachable: true,
      deadlocks: true,
      requireExhaustive: true,
    }),
  )
  expect(result).toMatchObject({ status: "Passed", exhaustive: true, violations: [], bounds: [] })
  expect(result.reachability).toEqual({
    reached: ["", "Working", "Working.Unassigned", "Working.Assigned", "Paused", "Resolved"],
    unreachable: [],
    total: 6,
    coverage: 1,
  })
})

it("finds the shortest unsafe path, even when the longer branch comes first, and replays from boot", () => {
  const options: ModelCheck.Options<typeof graph> = {
    events: links([1, 3], [4], [], [2], [2]),
    invariants: { safe: (s) => !goal(s) },
  }
  const report = run(ModelCheck.explore(graph, options))
  expect(report.status).toBe("Violated")
  const v = report.violations[0]!
  expect(v).toMatchObject({
    kind: "InvariantViolation",
    name: "safe",
    depth: 2,
    trace: [
      { op: "send", event: go(3) },
      { op: "send", event: go(2) },
    ],
  })
  expect(v.simulator.snapshot).toBe(v.snapshot)
  expect(run(ModelCheck.replay(graph, v.trace, options)).snapshot).toEqual(v.snapshot)
  const result = run(Effect.result(ModelCheck.verify(graph, options)))
  const error = Result.getFailure(result)
  const failure = Option.getOrThrow(error)
  expect(failure).toBeInstanceOf(ModelCheck.ModelCheckFailure)
  expect(failure.message).toBe(ModelCheck.formatCounterexample(v))
  expect(failure.message).toContain('2. send Go {"target":2}')
  expect(failure.message).toContain("safe")
})

it("checks boot and keeps callback errors and simulator failures in the Effect channel", () => {
  const report = run(ModelCheck.explore(graph, { invariants: { atBoot: () => false } }))
  expect(report.violations[0]).toMatchObject({ depth: 0, trace: [] })
  expect(report.exhaustive).toBe(false)
  for (const options of [
    { maxStates: 0 },
    { maxDepth: -1 },
    {
      events: () => {
        throw new Error("bad events")
      },
    },
  ]) {
    const result = run(Effect.result(ModelCheck.explore(graph, options)))
    expect(Option.getOrThrow(Result.getFailure(result))).toBeInstanceOf(Violation)
  }
  const failed = run(
    Effect.result(
      ModelCheck.replay(Ticket.TicketChart, [{ op: "send", event: Ticket.Resume.make({}) }], {
        simulator: { input: { ticketId: "42" } },
      }),
    ),
  )
  expect(Option.getOrThrow(Result.getFailure(failed))._tag).toBe("NonCommittingReplay")
})

it("checks transition properties on edges back to seen states, preserving the actual incoming simulator", () => {
  const report = run(
    ModelCheck.explore(graph, {
      events: links([1], [0]),
      stopOnFirstViolation: false,
      transitionInvariants: {
        monotone: (before, after, step) => step.op === "send" && at(before) <= at(after),
      },
    }),
  )
  expect(report).toMatchObject({ states: 2, transitions: 2, exhaustive: true, status: "Violated" })
  expect(report.violations).toHaveLength(1)
  const v = report.violations[0]!
  expect(v).toMatchObject({ kind: "TransitionViolation", name: "monotone", depth: 2 })
  expect(v.snapshot.seq).toBe(3)
  expect(run(ModelCheck.replay(graph, v.trace, {})).snapshot).toEqual(v.snapshot)
})

const Complete = Schema.TaggedStruct("Complete", {})
const Break = Schema.TaggedStruct("Break", {})
const Stall = Schema.TaggedStruct("Stall", {})
const flow = Rules.of<typeof Flow>()
class Flow extends State.Compound<Flow>()("Flow") {
  static states = States.make(() => [Ready, Done, Failed, Trap, Lost])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = flow(this, ({ on }) => [
    on(Complete, Done),
    on(Break, Failed, () => "bad"),
    on(Stall, Trap),
  ])
}
class Done extends State.Done<Done>()("Done") {}
class Failed extends State.Error<Failed>()("Failed", Schema.String) {}
class Trap extends State.Atomic<Trap>()("Trap") {}
class Lost extends State.Atomic<Lost>()("Lost") {}
const flowChart = Statechart.make(Flow, { accepts: [Complete, Break, Stall] })
const flowEvents = [Complete.make({}), Break.make({}), Stall.make({})]
it("distinguishes running traps, terminal results, allowed waits and absent states", () => {
  const options = { events: flowEvents, deadlocks: true, stopOnFirstViolation: false }
  const report = run(ModelCheck.explore(flowChart, { ...options, forbidUnreachable: true }))
  expect(report.violations.map((v) => v.kind)).toEqual(["Deadlock", "UnreachableState"])
  expect(report.violations[0]?.snapshot.configuration).toEqual(["", "Trap"])
  expect(report.violations[1]?.name).toBe("Lost")
  expect(report.reachability).toMatchObject({ unreachable: ["Lost"], total: 6, coverage: 5 / 6 })
  expect(
    run(ModelCheck.verify(flowChart, { ...options, allowDeadlock: (s) => Snapshot.isStateActive(s, Trap) }))
      .status,
  ).toBe("Passed")
  // An interrupt is always possible, so it does not lead out of the trap.
  const interrupted = run(ModelCheck.explore(flowChart, { ...options, allowInterrupt: true }))
  expect(interrupted.states).toBe(6)
  expect(interrupted.violations.map((v) => [v.kind, v.snapshot.configuration])).toEqual([
    ["Deadlock", ["", "Trap"]],
  ])
  const healthy = { events: flowEvents.slice(0, 2), deadlocks: true, allowInterrupt: true }
  expect(run(ModelCheck.verify(flowChart, healthy))).toMatchObject({ status: "Passed", exhaustive: true })
})

it("respects maxDepth and maxStates without proving unreachable states, deadlocks or liveness at a cut", () => {
  for (const bounds of [{ maxDepth: 1 }, { maxStates: 2 }]) {
    const options = { events: links([1], [2]), deadlocks: true, eventually: { goal }, ...bounds }
    const report = run(ModelCheck.verify(graph, { ...options, requireExhaustive: false }))
    expect(report).toMatchObject({
      status: "Partial",
      exhaustive: false,
      states: 2,
      violations: [],
      bounds: Object.keys(bounds),
    })
    const error = run(Effect.flip(ModelCheck.verify(graph, options)))
    expect(error).toMatchObject({ _tag: "ModelCheckFailure", report: { status: "Partial" } })
    expect(error.message).toContain(Object.keys(bounds)[0])
    expect(error.message).toContain("requireExhaustive: false")
  }
  expect(
    run(ModelCheck.explore(flowChart, { events: flowEvents, maxStates: 1, forbidUnreachable: true }))
      .status,
  ).toBe("Partial")
  expect(run(ModelCheck.verify(graph, { events: links([0]), maxStates: 1 })).status).toBe("Passed")
})

it("applies a custom equivalence to an unbounded counter and counts committing self-loops", () => {
  const events = (s: Snapshot.Frame) => [go(at(s) + 1)]
  expect(run(ModelCheck.explore(graph, { events, maxDepth: 3 })).states).toBe(4)
  expect(
    run(ModelCheck.verify(graph, { events, stateKey: (s) => String(at(s) % 3), deadlocks: true })),
  ).toMatchObject({
    states: 3,
    transitions: 3,
    status: "Passed",
    exhaustive: true,
  })
  expect(run(ModelCheck.verify(graph, { events, stateKey: () => "one", deadlocks: true }))).toMatchObject({
    states: 1,
    transitions: 1,
    status: "Passed",
  })
})

it("reopens a DFS depth frontier when a later path has more budget", () => {
  const events = links([1, 3], [4], [], [5], [6], [4], [2])
  const report = run(
    ModelCheck.explore(graph, {
      strategy: "dfs",
      events,
      maxDepth: 4,
      stopOnFirstViolation: false,
      invariants: { safe: (s) => !goal(s) },
    }),
  )
  expect(report.violations[0]).toMatchObject({ depth: 4, snapshot: { data: { 0: { id: 2 } } } })
})

it("checks every maximal path, including avoidable and inescapable loops and non-goal dead ends", () => {
  for (const back of [[1], [1, 2]]) {
    const events = links([1, 4], [3], [], back)
    const report = run(
      ModelCheck.explore(graph, { events, eventually: { goal }, stopOnFirstViolation: false }),
    )
    expect(report.exhaustive).toBe(true)
    expect(report.violations).toHaveLength(2)
    const [cycle, end] = report.violations
    expect(cycle).toMatchObject({ kind: "LivenessViolation", name: "goal", depth: 1 })
    expect(cycle!.cycle).toHaveLength(2)
    expect(ModelCheck.formatCounterexample(cycle!)).toBe(
      [
        "LivenessViolation (goal) at depth 1",
        "  0. boot Point",
        '  1. send Go {"target":1}',
        "  Running Point",
        "  Repeat forever",
        '    1. send Go {"target":3}',
        '    2. send Go {"target":1}',
      ].join("\n"),
    )
    const again = run(ModelCheck.replay(graph, [...cycle!.trace, ...cycle!.cycle!], {}))
    expect(ModelCheck.canonicalStateKey(again.snapshot)).toBe(ModelCheck.canonicalStateKey(cycle!.snapshot))
    expect(end!.cycle).toBeUndefined()
    expect(at(end!.snapshot)).toBe(4)
  }
  const report = run(
    ModelCheck.verify(graph, { events: links([1, 2], [2], [3], [3]), eventually: { goal } }),
  )
  expect(report.status).toBe("Passed")
})

it("uses the shortest goal-free stem even if the representative was discovered through the goal", () => {
  const options = { events: links([2, 1], [3], [4], [4], [4]), eventually: { goal } }
  const v = run(ModelCheck.explore(graph, options)).violations[0]!
  expect(v.trace).toEqual([1, 3, 4].map((target) => ({ op: "send", event: go(target) })))
  expect(v.cycle).toEqual([{ op: "send", event: go(4) }])
  expect(run(ModelCheck.replay(graph, v.trace)).snapshot).toEqual(v.snapshot)
})

it("agrees with direct maximal-path enumeration on all 512 directed three-state graphs", () => {
  for (let mask = 0; mask < 512; mask++) {
    const edges = [0, 1, 2].map((from) => [0, 1, 2].filter((to) => mask & (1 << (3 * from + to))))
    // Three consecutive non-goal visits force a repeat among the two non-goal states.
    function avoids(id: number, remaining: number): boolean {
      if (id === 2) return false
      return !remaining || !edges[id]!.length || edges[id]!.some((next) => avoids(next, remaining - 1))
    }
    const report = run(ModelCheck.explore(graph, { events: links(...edges), eventually: { goal } }))
    expect(report.status).toBe(avoids(0, 2) ? "Violated" : "Passed")
  }
})

it("preserves qualified commands and parallel configurations through history", () => {
  const approve = Desk.Legal.events.Approve.schema.make({})
  const events = [
    Namespace.prepare(Desk.Legal.events.Approve, approve),
    Namespace.prepare(Desk.Editorial.events.Approve, approve),
    Ticket.Pause.make({ reason: "review" }),
    Ticket.Resume.make({}),
  ]
  const report = run(
    ModelCheck.explore(Desk.desk, {
      events,
      stopOnFirstViolation: false,
      invariants: { active: (s) => !Snapshot.isStateActive(s, Desk.Suspended) },
    }),
  )
  expect(report.exhaustive).toBe(true)
  expect(report.violations).toHaveLength(3)
  for (const v of report.violations) {
    expect(run(ModelCheck.replay(Desk.desk, v.trace, {})).snapshot).toEqual(v.snapshot)
  }
  expect(report.violations[1]!.trace.map(ModelCheck.formatStep)).toEqual([
    "send Legal/Approve",
    'send Pause {"reason":"review"}',
  ])
})

it("formats unit commands, void outcomes and keyed steps without losing falsy values", () => {
  const steps: ModelCheck.Step[] = [
    { op: "send", event: Ticket.Resume.make({}) },
    { op: "activity", mount: 0, site: "Charge", exit: Exit.void },
    { op: "child", mount: 1, site: "Kid", exit: Exit.succeed(undefined) },
    { op: "activity", mount: 0, site: "Charge", key: "a", exit: Exit.succeed(0) },
    { op: "fireTimer", mount: 2, site: "Alarm", key: "late" },
    { op: "advance", milliseconds: 5 },
    { op: "interrupt" },
  ]
  expect(steps.map(ModelCheck.formatStep)).toEqual([
    "send Resume",
    "resolve Charge",
    "resolveChild Kid",
    'resolve Charge["a"] 0',
    'fireTimer Alarm["late"]',
    "advance 5 ms",
    "interrupt",
  ])
})

it("prints rejection reasons in order without Cause metadata or exception stacks", () => {
  class Declined extends Schema.TaggedError<Declined, { readonly brand: unique symbol }>()("Declined", {
    code: Schema.Int,
  }) {}
  const child = { op: "child", mount: 0, site: "Kid" } as const
  expect(ModelCheck.formatStep({ ...child, exit: Exit.interrupt() })).toBe("rejectChild Kid interrupted")
  const cause = Cause.fromReasons([
    Cause.makeFailReason(new Declined({ code: 42 })),
    Cause.makeDieReason(new Error("boom")),
    Cause.makeInterruptReason(7),
  ])
  expect(ModelCheck.formatStep({ ...child, exit: Exit.failCause(cause) })).toBe(
    'rejectChild Kid {"_tag":"Declined","code":42}, defect "Error: boom", interrupted',
  )
})

it("keeps a witness printable when a payload cannot be serialized or coerced", () => {
  const unreadable = {
    get value(): never {
      throw new Error("cannot read")
    },
    toString(): never {
      throw new Error("cannot coerce")
    },
  }
  const step = { op: "activity", mount: 0, site: "Charge" } as const
  expect(ModelCheck.formatStep({ ...step, exit: Exit.fail(unreadable) })).toBe(
    "reject Charge <unprintable>",
  )
  expect(ModelCheck.formatStep({ ...step, exit: Exit.die(unreadable) })).toBe(
    "reject Charge defect <unprintable>",
  )
})

it("distinguishes paused states by shallow bookmarks and by deep descendants", () => {
  const Pause = Schema.TaggedStruct("Pause", {})
  const Resume = Schema.TaggedStruct("Resume", {})
  const Restore = Schema.TaggedStruct("Restore", {})
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Working, Paused])
  }
  class Working extends State.Compound<Working>()("Working") {
    static states = States.make(() => [First, Nested, Shallow, Deep])
    static rules = rules(this, ({ on }) => [on(Pause, Paused)])
  }
  class First extends State.Atomic<First>()("First") {
    static rules = rules(this, ({ on }) => [on(Complete, Nested)])
  }
  class Nested extends State.Compound<Nested>()("Nested") {
    static states = States.make(() => [A, B])
  }
  class A extends State.Atomic<A>()("A") {
    static rules = rules(this, ({ on }) => [on(Complete, B)])
  }
  class B extends State.Atomic<B>()("B") {}
  class Shallow extends State.ShallowHistory()("Shallow") {
    static default = HistoryDefault.make(this, () => First)
  }
  class Deep extends State.DeepHistory()("Deep") {
    static default = HistoryDefault.make(this, () => First)
  }
  class Paused extends State.Atomic<Paused>()("Paused") {
    static rules = rules(this, ({ on }) => [on(Resume, Shallow), on(Restore, Deep)])
  }
  const chart = Statechart.make(Root, { accepts: [Pause, Resume, Restore, Complete] })
  const report = run(
    ModelCheck.explore(chart, {
      events: [Complete.make({}), Pause.make({}), Resume.make({}), Restore.make({})],
      stopOnFirstViolation: false,
      invariants: { working: (s) => !Snapshot.isStateActive(s, Paused) },
    }),
  )
  expect(report.reachability.coverage).toBe(1)
  expect(report.violations).toHaveLength(3)
  const paused = report.violations[2]!.simulator
  const shallow = Result.getOrThrow(paused.send(Resume.make({})))
  const deep = Result.getOrThrow(paused.send(Restore.make({})))
  expect(Snapshot.isStateActive(shallow.snapshot, A)).toBe(true)
  expect(Snapshot.isStateActive(deep.snapshot, B)).toBe(true)
})

it("fires each timer key independently, or advances to the next deadline and replays elapsed time", () => {
  const Alarm = Timer.relative("Alarm").each("Alarms")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Atomic<Root>()("Root") {
    static rules = rules(this, ({ arm }) => [arm(Alarm, () => ["early", "late"])])
  }
  const chart = Statechart.make(Root)
  const options: ModelCheck.Options<typeof chart> = {
    simulator: {
      startAt: DateTime.makeUnsafe(100),
      timers: { Alarm: ({ address }) => (address.key === "early" ? 5 : 12) },
    },
    invariants: { pending: (s) => s.timers.some((m) => m.status === "Running") },
    stopOnFirstViolation: false,
  }
  const fire = run(ModelCheck.explore(chart, options))
  expect(fire).toMatchObject({ states: 4, transitions: 4, exhaustive: true })
  expect(fire.violations[0]!.trace).toMatchObject([
    { op: "fireTimer", key: "early" },
    { op: "fireTimer", key: "late" },
  ])
  const advance = run(ModelCheck.explore(chart, { ...options, timers: "advance" }))
  expect(advance.states).toBe(3)
  const v = advance.violations[0]!
  expect(v.trace).toEqual([
    { op: "advance", milliseconds: 5 },
    { op: "advance", milliseconds: 7 },
  ])
  expect(DateTime.toEpochMillis(v.simulator.now)).toBe(112)
  expect(run(ModelCheck.replay(chart, v.trace, options)).snapshot).toEqual(v.snapshot)
  expect(run(ModelCheck.explore(chart, { ...options, timers: "none" })).states).toBe(1)
})

it("normalizes timer rearmings, elapsed time and instance names while retaining relative deadlines", () => {
  const T = Timer.relative("Beat")
  const rules = Rules.of<typeof Clock>()
  class Clock extends State.Atomic<Clock>()("Clock") {
    static rules = rules(this, ({ arm, on }) => [arm(T), on(T.Done).restart(T)])
  }
  const chart = Statechart.make(Clock)
  const simulator = { timers: { Beat: 10 } }
  const report = run(
    ModelCheck.explore(chart, {
      simulator,
      timers: "advance",
      eventually: { done: (s) => s._tag === "Done" },
    }),
  )
  expect(report).toMatchObject({ states: 1, transitions: 1, exhaustive: true })
  const cycle = report.violations[0]!.cycle!
  const again = run(ModelCheck.replay(chart, [...cycle, ...cycle], { simulator }))
  expect(DateTime.toEpochMillis(again.now)).toBe(20)
  const other = run(
    Simulator.make(chart, { ...simulator, name: "other", startAt: DateTime.makeUnsafe(100) }),
  )
  expect(ModelCheck.canonicalStateKey(again.snapshot)).toBe(ModelCheck.canonicalStateKey(other.snapshot))
  expect(ModelCheck.canonicalStateKey(again.snapshot, 20)).not.toBe(
    ModelCheck.canonicalStateKey(other.snapshot, 105),
  )
})

it("branches on modeled successes, failures and defects at an Activity alias", () => {
  const Fetch = Activity.make("Fetch", { success: Schema.Int, error: Schema.String }).as("Lookup")
  const rules = Rules.of<typeof Job>()
  class Job extends State.Compound<Job>()("Job") {
    static states = States.make(() => [Waiting, Succeeded, Rejected, Defect])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Fetch),
      on(Fetch.Done, Succeeded, ({ event }) => event.value),
      on(Fetch.Error, Rejected, ({ event }) => event.error),
      on(Fetch.Defect, Defect),
    ])
  }
  class Succeeded extends State.Done<Succeeded>()("Succeeded", Schema.Int) {}
  class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
  class Defect extends State.Atomic<Defect>()("Defect") {}
  const chart = Statechart.make(Job)
  const report = run(
    ModelCheck.explore(chart, {
      activities: { Lookup: [Exit.succeed(9), Exit.fail("offline"), Exit.die("boom")] },
      stopOnFirstViolation: false,
      invariants: { waiting: (s) => Snapshot.isStateActive(s, Waiting) },
    }),
  )
  expect(report.reachability.coverage).toBe(1)
  expect(report.violations).toHaveLength(3)
  expect(report.violations.map((v) => ModelCheck.formatStep(v.trace[0]!))).toEqual([
    "resolve Lookup 9",
    'reject Lookup "offline"',
    'reject Lookup defect "boom"',
  ])
  for (const v of report.violations) {
    expect(run(ModelCheck.replay(chart, v.trace)).snapshot).toEqual(v.snapshot)
  }
  const invalid: ModelCheck.Options<typeof chart> = {
    // @ts-expect-error Activity success must be a number.
    activities: { Lookup: [Exit.succeed("wrong")] },
  }
  expect(
    Option.getOrThrow(Result.getFailure(run(Effect.result(ModelCheck.explore(chart, invalid))))),
  ).toBeDefined()
})

it("uses per-member outcomes and retains settled exits for keyed Activities and children", () => {
  const Batch = Activity.make("Worker", { success: Schema.String }).batch("Batch")
  const Kid = Statechart.contract({ name: "Kid", output: Schema.Int, error: Schema.String })
  const Jobs = Kid.batch("Jobs")
  const rules = Rules.of<typeof Parent>()
  class Parent extends State.Atomic<Parent>()("Parent") {
    static rules = rules(this, ({ spawn, invoke, on }) => [
      invoke(Batch, () => ["a", "b"]),
      spawn(Jobs, () => ["x", "y"]),
      on(Batch.Done),
      on(Jobs.Done),
    ])
  }
  const chart = Statechart.make(Parent)
  const report = run(
    ModelCheck.explore(chart, {
      activities: { Batch: (_s, member) => [Exit.succeed(member.key ?? "")] },
      children: {
        Jobs: (s, member) =>
          s.activities.every((m) => m.status === "Settled")
            ? [Exit.succeed(member.key === "x" ? 1 : 2), Exit.fail("bad")]
            : [],
      },
      stopOnFirstViolation: false,
      invariants: { pending: (s) => s.children.some((m) => m.status === "Running") },
    }),
  )
  expect(report.exhaustive).toBe(true)
  expect(report.violations).toHaveLength(4)
  for (const v of report.violations) {
    expect(v.depth).toBe(4)
    expect(run(ModelCheck.replay(chart, v.trace)).snapshot).toEqual(v.snapshot)
  }
})

it("targets the exact component placement even with two identical mounted sites", () => {
  const Work = Activity.make("Work", { success: Schema.Void })
  const Unit = Component.make(() => {
    const rules = Rules.of<typeof Unit>()
    class Unit extends State.Atomic<Unit>()("Unit") {
      static rules = rules(this, ({ invoke, on }) => [invoke(Work), on(Work.Done)])
    }
    return Unit
  })
  class Left extends Unit.as<Left>()("Left") {}
  class Right extends Unit.as<Right>()("Right") {}
  class Pair extends State.Parallel<Pair>()("Pair") {
    static states = States.make(() => [Left, Right])
  }
  const chart = Statechart.make(Pair)
  const report = run(
    ModelCheck.explore(chart, {
      activities: { Work: [Exit.succeed(undefined)] },
      invariants: { both: (s) => s.activities.length === 2 },
      stopOnFirstViolation: false,
    }),
  )
  expect(report.states).toBe(4)
  expect(report.transitions).toBe(4)
  for (const v of report.violations)
    expect(run(ModelCheck.replay(chart, v.trace)).snapshot).toEqual(v.snapshot)
})

it("includes retained resource keys and expiry, ignoring fresh generation ids and unlimited capacity", () => {
  const TTL = Timer.relative("TTL", { input: Schema.String }).each("Expiries")
  const Cache = Resource.make("Cache", { key: Schema.String, resource: Schema.String }).pipe(
    Resource.expires(TTL),
  )
  const Publish = Activity.make("Publish", { success: Schema.Struct({ file: Cache.Output }) })
  const rules = Rules.of<typeof Root>()
  class Root extends State.Atomic<Root>()("Root") {
    static rules = rules(this, ({ invoke, provide, on }) => [
      provide(Cache),
      invoke(Publish),
      on(Publish.Done),
      on(Publish.Error),
    ])
  }
  const chart = Statechart.make(Root)
  const simulator = { timers: { TTL: 10 } }
  const report = run(
    ModelCheck.explore(chart, {
      simulator,
      timers: "advance",
      activities: { Publish: [Exit.succeed({ file: "a" }), Exit.succeed({ file: "b" })] },
      invariants: {
        live: (s) =>
          s.activities.length > 0 ||
          Object.values(s.facets.providers).some((p) => Object.keys(p.retention).length > 0),
      },
    }),
  )
  expect(report.states).toBe(4)
  const v = report.violations[0]!
  expect(v.trace).toMatchObject([{ op: "activity" }, { op: "advance", milliseconds: 10 }])
  expect(run(ModelCheck.replay(chart, v.trace, { simulator })).snapshot).toEqual(v.snapshot)
})

it("checks a child's contract for success and failure and accepts a static provider", () => {
  const Kid = Statechart.contract({ name: "Kid", output: Schema.Int, error: Schema.String })
  const rules = Rules.of<typeof Parent>()
  class Parent extends State.Atomic<Parent>()("Parent") {
    static rules = rules(this, ({ spawn, on }) => [spawn(Kid), on(Kid.Done), on(Kid.Error)])
  }
  const chart = Statechart.make(Parent)
  const result = run(
    ModelCheck.explore(chart, {
      children: { Kid: [Exit.succeed(7), Exit.fail("bad")] },
      invariants: { active: (s) => s.children[0]?.status === "Running" },
      stopOnFirstViolation: false,
    }),
  )
  expect(result.violations).toHaveLength(2)
  expect(ModelCheck.formatCounterexample(result.violations[0]!)).toContain("resolveChild Kid 7")
  expect(ModelCheck.formatCounterexample(result.violations[1]!)).toContain('rejectChild Kid "bad"')
  const invalid: ModelCheck.Options<typeof chart> = {
    // @ts-expect-error Kid's output is a number.
    children: { Kid: [Exit.succeed("wrong")] },
  }
  expect(Result.isFailure(run(Effect.result(ModelCheck.explore(chart, invalid))))).toBe(true)
})

it("normalizes grant identities and ledger arrival numbers while preserving waiting and settled work", () => {
  const Pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
  const Use = Activity.make("Use", {
    input: Schema.Struct({ permit: Pool.Input.pipe(Resource.wait) }),
    success: Schema.Void,
  }).batch("Workers")
  const Reset = Schema.TaggedStruct("Reset", {})
  const rules = Rules.of<typeof Root>()
  class Root extends State.Atomic<Root>()("Root") {
    static rules = rules(this, ({ invoke, provide, on }) => [
      provide(Pool, { capacity: 1 }),
      invoke(Use, () => ({ a: { permit: Pool.acquire("a") }, b: { permit: Pool.acquire("b") } })),
      on(Use.Done),
      on(Reset, Root).reenter(),
    ])
  }
  const chart = Statechart.make(Root, { accepts: [Reset] })
  const report = run(
    ModelCheck.verify(chart, {
      events: [Reset.make({})],
      activities: { Workers: [Exit.succeed(undefined)] },
      requireExhaustive: true,
    }),
  )
  expect(report.states).toBe(3)
  expect(report.transitions).toBe(5)
})

it("rejects commands outside the chart alphabet and formats non-finite payloads on a failing edge", () => {
  const Measure = Schema.TaggedStruct("Measure", { reading: Schema.Unknown })
  const rules = Rules.of<typeof Meter>()
  class Meter extends State.Atomic<Meter>()("Meter") {
    static rules = rules(this, ({ on }) => [on(Measure)])
  }
  const chart = Statechart.make(Meter, { accepts: [Measure] })
  const rejected = run(
    Effect.result(
      ModelCheck.explore(chart, {
        // @ts-expect-error The meter only accepts Measure.
        events: [go(1)],
      }),
    ),
  )
  expect(Result.isFailure(rejected)).toBe(true)
  const result = run(
    Effect.result(
      ModelCheck.verify(chart, {
        events: [Measure.make({ reading: Infinity })],
        transitionInvariants: {
          finite: (_before, _after, step) =>
            step.op !== "send" || !("reading" in step.event) || Number.isFinite(step.event.reading),
        },
      }),
    ),
  )
  expect(Option.getOrThrow(Result.getFailure(result))).toBeInstanceOf(ModelCheck.ModelCheckFailure)
})

it("keeps the branches that led to a violation", () => {
  const options: ModelCheck.Options<typeof LoanChart> = {
    events: [Decide.make({ amount: 5 }), Decide.make({ amount: 500 })],
    maxDepth: 1,
    invariants: { rejected: (s) => !Snapshot.isStateActive(s, Rejected) },
  }
  const [found] = run(ModelCheck.explore(LoanChart, options)).violations
  for (const { trace } of [found!.simulator, run(ModelCheck.replay(LoanChart, found!.trace))])
    expect(winnersOf(trace.at(-1)?.step?.trace)).toEqual([["Request.Open#0/1", "Ledger#0/0"]])
})

const Swap = Schema.TaggedStruct("Swap", {})
/** A state that starts with one value and can change to the other. */
function holding<T>(before: T, after: T) {
  const value = Schema.Unknown.pipe(Schema.withConstructorDefault(Effect.succeed<unknown>(before)))
  class Holder extends State.Atomic<Holder>()("Holder", { value }) {
    static rules = Rules.of<typeof Holder>()(this, ({ on }) => [
      on(Swap).update(Holder, () => ({ value: after })),
    ])
  }
  return ModelCheck.explore(Statechart.make(Holder, { accepts: [Swap] }), {
    events: [Swap.make({})],
    invariants: { unchanged: (s) => !Object.is(Option.getOrThrow(s.at(Holder)).value, after) },
  })
}
class Tagged extends Schema.Class<Tagged, { readonly brand: unique symbol }>("Tagged")({
  n: Schema.Int,
}) {}
class Missing extends Data.TaggedError("Missing")<{ readonly id: string }> {
  override get message() {
    return "No " + this.id
  }
}
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  id: Schema.String,
}) {}
class Private extends Data.Error {
  readonly #code: number
  constructor(code: number) {
    super()
    this.#code = code
  }
  override get message() {
    return "code " + this.#code
  }
}
class Coded extends Schema.TaggedError<Coded, { readonly brand: unique symbol }>()("Coded", {
  code: Schema.Int,
}) {
  get fatal() {
    return this.code > 1
  }
}
class Money extends Schema.Class<Money, { readonly brand: unique symbol }>("Money")({
  cents: Schema.Int,
}) {
  get negated(): Money {
    return new Money({ cents: -this.cents })
  }
}
class Boxed extends Data.Class<{ readonly n: number }> {}
class Request extends Context.Service<Request, string>()("Request") {}
const annotated = (id: string) => Cause.annotate(Cause.fail("error"), Context.make(Request, id))
const LeftBox = class Box extends Data.Class<{ readonly n: number }> {}
const RightBox = class Box extends Data.Class<{ readonly n: number }> {}
const bare = (fields: object): unknown => Object.assign(Object.create(null), fields)
const differ: readonly (readonly [name: string, before: unknown, after: unknown])[] = [
  ["the label on a redacted value", Redacted.make("x", { label: "a" }), Redacted.make("x", { label: "b" })],
  ["the iteration order of a HashSet", HashSet.make(0, 1073741824), HashSet.make(1073741824, 0)],
  [
    "the iteration order of a HashMap",
    HashMap.make([0, 0], [1073741824, 1]),
    HashMap.make([1073741824, 1], [0, 0]),
  ],
  ["the annotation on a failure", annotated("a"), annotated("b")],
  ["classes sharing a name", new LeftBox({ n: 1 }), new RightBox({ n: 1 })],
  ["the message of an error", new Error("a"), new Error("b")],
  ["the class of an error", new Error("a"), new TypeError("a")],
  ["the cause of an error", new Error("a", { cause: 1 }), new Error("a", { cause: 2 })],
  [
    "the field of an error",
    Object.assign(new Error("a"), { n: 1 }),
    Object.assign(new Error("a"), { n: 2 }),
  ],
  ["a symbol field with a shared name", { [Symbol.for("a")]: 1 }, { [Symbol.for("a")]: 2 }],
  ["a field that is not enumerable", Object.defineProperty({}, "a", { value: 1 }), {}],
  ["whether a field is enumerable", Object.defineProperty({}, "a", { value: 1 }), { a: 1 }],
  ["an array with a hole", Array(1), [undefined]],
  ["the field of an array", Object.assign([1], { n: 1 }), Object.assign([1], { n: 2 })],
  ["a hole and an extra field", Object.assign(Array<unknown>(1), { n: 2 }), [undefined]],
  ["a tagged error", new Missing({ id: "a" }), new Missing({ id: "b" })],
  ["a Schema error", new Refused({ id: "a" }), new Refused({ id: "b" })],
  ["an error in a Cause", Cause.fail(new Missing({ id: "a" })), Cause.fail(new Missing({ id: "b" }))],
  ["the errors of an AggregateError", new AggregateError([1]), new AggregateError([2])],
  ["a message read from a private field", new Private(1), new Private(2)],
  [
    "the zone of a DateTime",
    DateTime.makeZonedUnsafe(0, { timeZone: "Europe/London" }),
    DateTime.makeZonedUnsafe(0, { timeZone: "Europe/Paris" }),
  ],
  ["a redacted value", Redacted.make("a"), Redacted.make("b")],
  ["a redacted value in an Option", Option.some(Redacted.make("a")), Option.some(Redacted.make("b"))],
  ["None and Some", Option.none(), Option.some(undefined)],
  ["the sides of a Result", Result.succeed(1), Result.fail(1)],
  ["the defect of an Exit", Exit.die(new Error("a")), Exit.die(new Error("b"))],
  ["the fiber that interrupted", Exit.interrupt(1), Exit.interrupt(2)],
  ["success and defect", Exit.succeed(undefined), Exit.die(undefined)],
  ["a DateTime", DateTime.makeUnsafe(1), DateTime.makeUnsafe(2)],
  ["a Duration", Duration.millis(1), Duration.millis(2)],
  ["the scale of a BigDecimal", BigDecimal.make(1n, 0), BigDecimal.make(10n, 1)],
  ["a Chunk", Chunk.make(1, 2), Chunk.make(2, 1)],
  ["a HashSet", HashSet.make(1), HashSet.make(2)],
  ["a HashMap", HashMap.make(["a", 1]), HashMap.make(["a", 2])],
  ["a Map and a HashMap", new Map([["a", 1]]), HashMap.make(["a", 1])],
  ["a Set and a HashSet", new Set([1]), HashSet.make(1)],
  ["the order of a Set", new Set([1, 2]), new Set([2, 1])],
  [
    "the order of a Map",
    new Map([
      [1, 1],
      [2, 2],
    ]),
    new Map([
      [2, 2],
      [1, 1],
    ]),
  ],
  ["an error in a Set", new Set([new Error("a")]), new Set([new Error("b")])],
  ["a redacted value in a Map", new Map([["a", Redacted.make(1)]]), new Map([["a", Redacted.make(2)]])],
  ["a Date", new Date(1), new Date(2)],
  ["a URL", new URL("https://example.com/a"), new URL("https://example.com/b")],
  ["a Schema class", new Tagged({ n: 1 }), new Tagged({ n: 2 })],
  ["a Schema class and plain data", new Tagged({ n: 1 }), { n: 1 }],
  ["a Data class", new Boxed({ n: 1 }), new Boxed({ n: 2 })],
  ["a Schema class with a getter", new Money({ cents: 1 }), new Money({ cents: 2 })],
  ["a Schema error with a getter", new Coded({ code: 1 }), new Coded({ code: 2 })],
  ["a number and Infinity", 1, Infinity],
  ["Infinity and NaN", Infinity, NaN],
  ["zero and minus zero", 0, -0],
  ["redacted zeros", Redacted.make(0), Redacted.make(-0)],
  ["a number and a bigint", 1, 1n],
  ["a number and a string", 1, "1"],
  ["undefined and null", undefined, null],
  ["a missing field", {}, { a: undefined }],
  ["whether an object inherits anything", {}, Object.create(null)],
  ["a field on an object that inherits nothing", bare({ n: 1 }), bare({ n: 2 })],
]
it.each(differ)("tells states apart by %s", (_, before, after) => {
  expect(run(holding(before, after)).status).toBe("Violated")
})
const shared = { n: 1 }
/** Effect keeps some answers on the value itself once they are asked for. */
const fresh = () => ({
  decimal: BigDecimal.make(10n, 0),
  utc: DateTime.makeUnsafe(0),
  zoned: DateTime.makeZonedUnsafe(0, { timeZone: "Europe/London" }),
  offset: DateTime.makeZonedUnsafe(0, { timeZone: 3_600_000 }),
  chunk: Chunk.append(Chunk.make(1), 2),
})
function used() {
  const all = fresh()
  BigDecimal.normalize(all.decimal)
  for (const time of [all.utc, all.zoned, all.offset]) DateTime.toParts(time)
  DateTime.toPartsUtc(all.zoned)
  Chunk.toReadonlyArray(all.chunk)
  return all
}
const traced = (name: string) =>
  Cause.annotate(
    Cause.fail("error"),
    Context.make(Cause.StackTrace, { name, stack: () => name, parent: undefined }),
  )
const same: readonly (readonly [name: string, before: unknown, after: unknown])[] = [
  ["errors", new Error("a"), new Error("a")],
  ["redacted values", Redacted.make("a"), Redacted.make("a")],
  ["sets", new Set([1, 2]), new Set([1, 2])],
  ["hash sets in any order", HashSet.make(1, 2), HashSet.make(2, 1)],
  ["objects with fields in any order", Option.some({ a: 1, b: 2 }), Option.some({ b: 2, a: 1 })],
  ["Schema classes", new Tagged({ n: 1 }), new Tagged({ n: 1 })],
  ["Schema classes with a getter", new Money({ cents: 1 }), new Money({ cents: 1 })],
  ["Schema errors with a getter", new Coded({ code: 1 }), new Coded({ code: 1 })],
  ["tagged errors", new Missing({ id: "a" }), new Missing({ id: "a" })],
  ["Schema errors", new Refused({ id: "a" }), new Refused({ id: "a" })],
  ["a value used twice", [shared, shared], [{ n: 1 }, { n: 1 }]],
  [
    "a value inside and outside a redacted one",
    [shared, Redacted.make(shared)],
    [{ n: 1 }, Redacted.make({ n: 1 })],
  ],
  ["objects that inherit nothing", bare({ n: 1 }), bare({ n: 1 })],
  ["values that remember what was read", used(), fresh()],
  ["causes from different places", traced("a"), traced("b")],
]
it.each(same)("keeps equal values as one state: %s", (_, before, after) => {
  expect(run(holding(before, after)).states).toBe(1)
})
class Hidden {
  readonly kind = "hidden"
  readonly #secret: number
  constructor(secret: number) {
    this.#secret = secret
  }
  get secret() {
    return this.#secret
  }
}
class Dated extends Date {}
class Extended extends Array<number> {}
const circular: { self?: unknown } = {}
circular.self = circular
const secretive: { self?: unknown } = {}
secretive.self = Redacted.make(secretive)
const thrower = {
  get constructor(): never {
    throw new Error("read")
  },
}
const refused: readonly (readonly [name: string, before: unknown, after: unknown])[] = [
  ["a circular record", circular, {}],
  ["a circle through a redacted value", secretive, {}],
  ["a redacted function", Redacted.make(() => 1), Redacted.make(() => 2)],
  ["a getter that throws", thrower, {}],
  ["a symbol on an error", Object.assign(new Error(), { [Symbol("detail")]: 1 }), new Error()],
  ["an array subclass", new Extended(1, 2), [1, 2]],
  ["a date with an extra field", Object.assign(new Date(1), { n: 1 }), new Date(1)],
  ["URL search parameters", new URLSearchParams("a=1"), new URLSearchParams("a=2")],
  ["a class with a private field", new Hidden(1), new Hidden(2)],
  ["a subclass of a built-in", new Dated(1), new Dated(2)],
  ["a regular expression", /a/, /a/i],
  ["bytes", new Uint8Array([1]), new Uint8Array([2])],
  ["a buffer", new ArrayBuffer(1), new ArrayBuffer(2)],
  ["a symbol key", { [Symbol("a")]: 1 }, { [Symbol("a")]: 2 }],
  [
    "a getter",
    {
      get n() {
        return 1
      },
    },
    { n: 1 },
  ],
  ["a getter in an array", Object.defineProperty([1], 0, { get: () => 1 }), [1]],
  ["a subclass of Error", new (class extends Error {})("a"), new Error("a")],
  ["an Option with an extra field", Object.assign(Option.some(1), { n: 1 }), Option.some(1)],
  ["a function", () => 1, () => 2],
]
it.each(refused)("asks for stateKey when a state holds %s", (_, before, after) => {
  const error = run(Effect.flip(holding(before, after)))
  expect(error._tag).toBe("ModelCheckNeedsStateKey")
  expect(error.message).toContain("supply stateKey")
})
it("keeps a redacted value out of the key", () => {
  const token = Schema.Unknown.pipe(
    Schema.withConstructorDefault(Effect.succeed<unknown>(Redacted.make("hunter2"))),
  )
  class Vault extends State.Atomic<Vault>()("Vault", { token }) {}
  const { snapshot } = run(Simulator.make(Statechart.make(Vault)))
  expect(ModelCheck.canonicalStateKey(snapshot)).not.toContain("hunter2")
})

const order = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
const Touch = Schema.TaggedStruct("Touch", {})
it("remembers which of two timers was armed first when both are due together", () => {
  const Alarm = Timer.relative("Alarm").each("Alarms")
  const rules = Rules.of<typeof Clock>()
  class Clock extends State.Atomic<Clock>()("Clock", { order }) {
    static rules = rules(this, ({ arm, on }) => [
      arm(Alarm, () => ["a", "b"]),
      on(Touch).restart(Alarm, "b").restart(Alarm, "a"),
      on(Alarm.MemberDone).update(Clock, ({ target, event }) => ({ order: target.order + event.key })),
    ])
  }
  const chart = Statechart.make(Clock, { accepts: [Touch] })
  const report = run(
    ModelCheck.explore(chart, {
      simulator: { timers: { Alarm: 1 } },
      events: [Touch.make({})],
      timers: "advance",
      invariants: { "a rings first": (s) => !Option.getOrThrow(s.at(Clock)).order.startsWith("b") },
    }),
  )
  expect(report).toMatchObject({ status: "Violated", violations: [{ depth: 2 }] })
})
it("remembers a timer's place for a tie that only happens later", () => {
  // b is due at 1 and again at 2, when a is due. Touching a changes only its
  // place in the step that armed it, and that decides which one rings first at 2.
  const Alarm = Timer.relative("Alarm").each("Alarms")
  const rules = Rules.of<typeof Clock>()
  class Clock extends State.Atomic<Clock>()("Clock", { order }) {
    static rules = rules(this, ({ arm, on }) => [
      arm(Alarm, () => ["a", "b"]),
      on(Touch).restart(Alarm, "a"),
      on(Alarm.MemberDone)
        .update(Clock, ({ target, event }) => ({ order: (target.order + event.key).slice(0, 3) }))
        .restart(Alarm, ({ event }) => event.key),
    ])
  }
  const chart = Statechart.make(Clock, { accepts: [Touch] })
  const simulator = {
    timers: { Alarm: ({ address }: { address: { key?: string } }) => (address.key === "a" ? 2 : 1) },
  }
  const seen = (s: Snapshot.Frame) => Option.getOrThrow(s.at(Clock)).order
  const start = run(Simulator.make(chart, simulator))
  const touched = Result.getOrThrow(start.send(Touch.make({})))
  expect(seen(Result.getOrThrow(start.advance(2)).snapshot)).toBe("bba")
  expect(seen(Result.getOrThrow(touched.advance(2)).snapshot)).toBe("bab")
  const report = run(
    ModelCheck.explore(chart, {
      simulator,
      events: [Touch.make({})],
      timers: "advance",
      invariants: { "b rings twice first": (s) => seen(s) !== "bab" },
    }),
  )
  expect(report.status).toBe("Violated")
})

it("keeps time before a later transition arms an absolute timer", () => {
  const Tick = Timer.relative("Tick")
  const Short = Timer.relative("Short")
  const Cutoff = Timer.absolute("Cutoff")
  const Begin = Schema.TaggedStruct("Begin", {})
  const rules = Rules.of<typeof Race>()
  class Race extends State.Compound<Race>()("Race") {
    static states = States.make(() => [Waiting, Racing, Safe, Lost])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ on, arm }) => [arm(Tick), on(Tick.Done).restart(Tick), on(Begin, Racing)])
  }
  class Racing extends State.Atomic<Racing>()("Racing") {
    static rules = rules(this, ({ on, arm }) => [
      arm(Short),
      arm(Cutoff),
      on(Short.Done, Safe),
      on(Cutoff.Done, Lost),
    ])
  }
  class Safe extends State.Atomic<Safe>()("Safe") {}
  class Lost extends State.Atomic<Lost>()("Lost") {}
  const chart = Statechart.make(Race, { accepts: [Begin] })
  const simulator = {
    startAt: DateTime.makeUnsafe(0),
    timers: { Tick: 2, Short: 2, Cutoff: DateTime.makeUnsafe(3) },
  }
  const event = Begin.make({})
  const initial = run(Simulator.make(chart, simulator))
  const later = Result.getOrThrow(initial.advance(2))
  const finish = (s: typeof initial) =>
    Result.getOrThrow(Result.getOrThrow(s.send(event)).advance(2)).snapshot
  expect(finish(initial).configuration).toContain("Safe")
  expect(finish(later).configuration).toContain("Lost")
  const report = run(
    ModelCheck.explore(chart, {
      simulator,
      events: [event],
      timers: "advance",
      invariants: { safe: (s) => !s.configuration.includes("Lost") },
    }),
  )
  expect(report).toMatchObject({ status: "Violated", violations: [{ depth: 3 }] })
})

it("keeps the order of two past deadlines when both timers are ready", () => {
  const Alpha = Timer.absolute("Alpha")
  const Beta = Timer.absolute("Beta")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Waiting, A, B])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [
      arm(Alpha),
      arm(Beta),
      on(Alpha.Done, A),
      on(Beta.Done, B),
    ])
  }
  class A extends State.Atomic<A>()("A") {}
  class B extends State.Atomic<B>()("B") {}
  const chart = Statechart.make(Root)
  const branch = (a: number, b: number) =>
    run(
      Simulator.make(chart, {
        startAt: DateTime.makeUnsafe(3),
        timers: { Alpha: DateTime.makeUnsafe(a), Beta: DateTime.makeUnsafe(b) },
      }),
    )
  const first = branch(1, 2)
  const second = branch(2, 1)
  expect(Result.getOrThrow(first.advance(0)).snapshot.configuration).toContain("A")
  expect(Result.getOrThrow(second.advance(0)).snapshot.configuration).toContain("B")
  expect(ModelCheck.canonicalStateKey(first.snapshot, 3)).not.toBe(
    ModelCheck.canonicalStateKey(second.snapshot, 3),
  )
})

const Bad = Schema.TaggedStruct("Bad", {})
const Begin = Schema.TaggedStruct("Begin", {})
/** Idle, then Busy, where Socket can send Bad and a rule hears it, then Deaf, where none does. */
function listening() {
  const Socket = Activity.make("Socket", { success: Schema.Void, sends: [Bad] })
  const Unheard = Socket.as("Unheard")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Idle, Busy, Deaf, Lost])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = rules(this, ({ on }) => [on(Begin, Busy)])
  }
  class Busy extends State.Atomic<Busy>()("Busy") {
    static rules = rules(this, ({ invoke, on }) => [invoke(Socket), on(Socket.Done, Deaf), on(Bad, Lost)])
  }
  class Deaf extends State.Atomic<Deaf>()("Deaf") {
    static rules = rules(this, ({ invoke, on }) => [invoke(Unheard), on(Unheard.Done)])
  }
  class Lost extends State.Atomic<Lost>()("Lost") {}
  return { Root, activities: { Socket: [Exit.void], Unheard: [Exit.void] } }
}
const safe = { safe: (s: Snapshot.Frame) => !s.configuration.includes("Lost") }
const fromSocket = [{ event: "Bad", from: "Socket", kind: "Activity" }]

it("names an event that an Activity can send and the search cannot, once a state hears it", () => {
  const { Root, activities } = listening()
  const chart = Statechart.make(Root, { accepts: [Begin] })
  const options = { activities, invariants: safe }
  // Busy is never reached, so nothing is missing.
  expect(run(ModelCheck.explore(chart, options))).toMatchObject({ status: "Passed", untried: [] })
  const events = [Begin.make({})]
  const report = run(ModelCheck.explore(chart, { ...options, events }))
  expect(report).toMatchObject({ status: "Partial", exhaustive: false, bounds: [], untried: fromSocket })
  const error = run(Effect.flip(ModelCheck.verify(chart, { ...options, events })))
  expect(error.message).toContain('"Bad" from "Socket"')
  expect(error.message).toContain("requireExhaustive: false")
  expect(error.message).not.toMatch(/max|limit/)
  const both = { ...options, events, maxStates: 2 }
  expect(run(Effect.flip(ModelCheck.verify(chart, both))).message).toMatch(/maxStates.*"Bad" from "Socket"/)
  expect(run(ModelCheck.verify(chart, { ...both, requireExhaustive: false })).status).toBe("Partial")
})
it("counts an Activity's event as tried only in the states where the options list it", () => {
  const { Root, activities } = listening()
  const chart = Statechart.make(Root, { accepts: [Begin, Bad] })
  const begin = Begin.make({})
  const bad = Bad.make({})
  const when = (busy: boolean) => (s: Snapshot.Frame) =>
    s.configuration.includes("Busy") === busy ? [begin, bad] : [begin]
  // Deaf runs an Activity that can send Bad as well, but no rule there hears it.
  expect(run(ModelCheck.explore(chart, { activities, events: when(true) }))).toMatchObject({
    status: "Passed",
    exhaustive: true,
    untried: [],
  })
  for (const events of [when(false), [begin]])
    expect(run(ModelCheck.explore(chart, { activities, events })).untried).toEqual(fromSocket)
  expect(
    run(ModelCheck.explore(chart, { activities, events: [begin, bad], invariants: safe })).status,
  ).toBe("Violated")
})
it("names an event that a child can emit, even when callers may send one with that name", () => {
  class Kid extends State.Atomic<Kid>()("Kid") {
    static rules = Rules.of<typeof Kid>()(this, ({ on }) => [on(Begin).emit(Bad)])
  }
  const kid = Statechart.make(Kid, { accepts: [Begin] })
  const parent = (hears: boolean) => {
    const rules = Rules.of<typeof Root>()
    class Root extends State.Compound<Root>()("Root") {
      static states = States.make(() => [Watching, Lost])
    }
    class Watching extends State.Atomic<Watching>()("Watching") {
      static rules = rules(this, ({ spawn, on }) => [
        spawn(kid),
        on(Bad),
        ...(hears ? [on(kid.emits.Bad, Lost)] : []),
      ])
    }
    class Lost extends State.Atomic<Lost>()("Lost") {}
    return Statechart.make(Root, { accepts: [Bad] })
  }
  const options = { events: [Bad.make({})], invariants: safe }
  expect(run(ModelCheck.explore(parent(false), options))).toMatchObject({ status: "Passed", untried: [] })
  expect(run(ModelCheck.explore(parent(true), options))).toMatchObject({
    status: "Partial",
    exhaustive: false,
    untried: [{ event: "Bad", from: "Kid", kind: "Child" }],
  })
})

/** Charts where the only way on is an event that running work sends. */
function* waitingForWork() {
  const Work = Activity.make("Work", { sends: [Bad], success: Schema.Never })
  class Kid extends State.Atomic<Kid>()("Kid") {
    static rules = Rules.of<typeof Kid>()(this, ({ entry }) => [entry().emit(Bad)])
  }
  const kid = Statechart.make(Kid)
  for (const from of ["Work", "Kid"] as const) {
    const rules = Rules.of<typeof Root>()
    class Root extends State.Compound<Root>()("Root") {
      static states = States.make(() => [Waiting, Done])
    }
    class Waiting extends State.Atomic<Waiting>()("Waiting") {
      static rules = rules(this, ({ invoke, spawn, on }) =>
        from === "Work" ? [invoke(Work), on(Bad, Done)] : [spawn(kid), on(kid.emits.Bad, Done)],
      )
    }
    class Done extends State.Done<Done>()("Done") {}
    yield { from, chart: Statechart.make(Root) }
  }
}
it("never calls a state stuck when an event that it hears was not tried", () => {
  for (const { from, chart } of waitingForWork())
    for (const allowInterrupt of [false, true]) {
      const options = {
        deadlocks: true,
        allowInterrupt,
        stopOnFirstViolation: false,
        // An interrupt never gets there, so with one only the deadlock is asked about.
        ...(!allowInterrupt && { eventually: { done: (s: Snapshot.Frame) => s._tag === "Done" } }),
      }
      const report = run(ModelCheck.explore(chart, options))
      expect(report).toMatchObject({ status: "Partial", bounds: [], violations: [], untried: [{ from }] })
      expect(run(ModelCheck.verify(chart, { ...options, requireExhaustive: false })).status).toBe("Partial")
    }
})
it("still finds a loop and a broken invariant around an untried event", () => {
  const Work = Activity.make("Work", { sends: [Bad], success: Schema.Never })
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Waiting, Done])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ invoke, on }) => [invoke(Work), on(Begin), on(Bad, Done)])
  }
  class Done extends State.Done<Done>()("Done") {}
  const report = run(
    ModelCheck.explore(Statechart.make(Root, { accepts: [Begin] }), {
      events: [Begin.make({})],
      stopOnFirstViolation: false,
      invariants: { never: () => false },
      eventually: { done: (s) => s._tag === "Done" },
    }),
  )
  expect(report.violations.map((v) => [v.kind, v.cycle?.length])).toEqual([
    ["InvariantViolation", undefined],
    ["LivenessViolation", 1],
  ])
})
it("names two events that would read the same without quotes", () => {
  const First = Schema.TaggedStruct("X from Y", {})
  const Second = Schema.TaggedStruct("X", {})
  const P = Activity.make("Z", { sends: [First], success: Schema.Never })
  const Q = Activity.make("Y from Z", { sends: [Second], success: Schema.Never })
  class Root extends State.Atomic<Root>()("Root") {
    static rules = Rules.of<typeof Root>()(this, ({ invoke, on }) => [
      invoke(P),
      invoke(Q),
      on(First),
      on(Second),
    ])
  }
  const error = run(Effect.flip(ModelCheck.verify(Statechart.make(Root), {})))
  expect(error.message).toContain('"X from Y" from "Z"')
  expect(error.message).toContain('"X" from "Y from Z"')
})
it("finds a deadlock when only the interrupted state does not fit", () => {
  class Waiting extends State.Atomic<Waiting>()("Waiting") {}
  const chart = Statechart.make(Waiting)
  for (const allowInterrupt of [false, true])
    expect(
      run(ModelCheck.explore(chart, { maxStates: 1, deadlocks: true, allowInterrupt })).violations,
    ).toMatchObject([{ kind: "Deadlock" }])
})

it("lets a Resource expire, in any order or by the clock", () => {
  const Ttl = Timer.relative("Ttl", { input: Schema.String }).each("Expiries")
  const Cache = Resource.make("Cache", { key: Schema.String, resource: Schema.String }).pipe(
    Resource.expires(Ttl),
  )
  const Load = Activity.make("Load", { success: Schema.Struct({ key: Cache.Output }) })
  const Read = Activity.make("Read", {
    input: Schema.Struct({ value: Cache.Input }),
    success: Schema.String,
  })
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Loading, Ready, Reading, Done, Lost])
    static rules = rules(this, ({ provide }) => [provide(Cache)])
  }
  class Loading extends State.Atomic<Loading>()("Loading") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Load),
      on(Load.Done, Ready),
      on(Load.Error, Done),
    ])
  }
  class Ready extends State.Atomic<Ready>()("Ready") {
    static rules = rules(this, ({ on }) => [on(Begin, Reading)])
  }
  class Reading extends State.Atomic<Reading>()("Reading") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Read, () => ({ value: Cache.acquire("page") })),
      on(Read.Done, Done),
      on(Read.Error, Lost),
    ])
  }
  class Done extends State.Done<Done>()("Done") {}
  class Lost extends State.Done<Lost>()("Lost") {}
  const chart = Statechart.make(Root, { accepts: [Begin] })
  const options = {
    simulator: { timers: { Ttl: 100 } },
    events: [Begin.make({})],
    activities: { Load: [Exit.succeed({ key: "page" })], Read: [Exit.succeed("text")] },
    invariants: safe,
  }
  const report = run(ModelCheck.explore(chart, options))
  expect(report).toMatchObject({ status: "Violated", untried: [] })
  const [lost] = report.violations
  expect(lost!.trace).toMatchObject([{ op: "activity" }, { op: "expire", key: "page" }, { op: "send" }])
  expect(ModelCheck.formatCounterexample(lost!)).toContain('2. expire Cache["page"]')
  const again = run(ModelCheck.replay(chart, lost!.trace, options))
  expect(again.snapshot).toEqual(lost!.snapshot)
  // The clock stands still, so a rule that saves the time gets no new values.
  const { now } = run(Simulator.make(chart, options.simulator))
  expect(again.now).toEqual(now)
  for (const { step } of again.trace) expect(step!.meta.receivedAt).toBe(DateTime.toEpochMillis(now))
  // Nothing is sent, so the cached page is the last thing that can still change.
  const waiting = run(ModelCheck.explore(chart, { ...options, events: [], deadlocks: true }))
  expect(waiting.violations).toMatchObject([
    { kind: "Deadlock", trace: [{ op: "activity" }, { op: "expire" }] },
  ])
  const ignored = run(ModelCheck.explore(chart, { ...options, timers: "none" }))
  expect(ignored).toMatchObject({ status: "Passed", untried: [] })
  const advanced = run(ModelCheck.explore(chart, { ...options, timers: "advance" }))
  expect(advanced).toMatchObject({ status: "Violated", untried: [] })
  expect(advanced.violations[0]!.trace).toMatchObject([
    { op: "activity" },
    { op: "advance", milliseconds: 100 },
    { op: "send" },
  ])
})

it("never lets a key expire after it was acknowledged, consumed or expired", () => {
  const Key = Schema.Struct({ id: Schema.String })
  const key = { id: "page" }
  const Ttl = Timer.relative("Ttl", { input: Key }).each("Expiries")
  const Cache = Resource.make("Cache", { key: Key, resource: Schema.String }).pipe(
    Resource.expires(Ttl),
    Resource.eraseOnAcknowledged(Schema.String),
    Resource.consumeOnSuccess,
  )
  const Load = Activity.make("Load", { success: Schema.Struct({ key: Cache.Output }) })
  const Read = Activity.make("Read", {
    input: Schema.Struct({ value: Cache.Input }),
    success: Schema.Void,
  })
  const Erase = Schema.TaggedStruct("Erase", {})
  const Reload = Schema.TaggedStruct("Reload", {})
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Loading, Ready, Reading])
    static rules = rules(this, ({ provide }) => [provide(Cache)])
  }
  class Loading extends State.Atomic<Loading>()("Loading") {
    static rules = rules(this, ({ invoke, on }) => [invoke(Load), on(Load.Done, Ready), on(Load.Error)])
  }
  class Ready extends State.Atomic<Ready>()("Ready") {
    static rules = rules(this, ({ on }) => [
      on(Begin, Reading),
      on(Reload, Loading),
      on(Erase).acknowledge(Cache, () => ({ key, evidence: "seen" })),
    ])
  }
  class Reading extends State.Atomic<Reading>()("Reading") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Read, () => ({ value: Cache.acquire(key) })),
      on(Read.Done, Ready),
      on(Read.Error, Ready),
    ])
  }
  const chart = Statechart.make(Root, { accepts: [Begin, Erase, Reload] })
  const held = (s: Snapshot.Frame) =>
    Object.values(s.facets.providers).flatMap((p) => Object.keys(p.retention)).length
  const ends = new Set<string>()
  const report = run(
    ModelCheck.verify(chart, {
      simulator: { timers: { Ttl: 100 } },
      events: [Begin.make({}), Erase.make({}), Reload.make({})],
      activities: { Load: [Exit.succeed({ key })], Read: [Exit.void] },
      transitionInvariants: {
        endsOnce: (before, after, step) => {
          if (held(before) > held(after)) ends.add(ModelCheck.formatStep(step))
          return step.op !== "expire" || (held(before) === 1 && held(after) === 0)
        },
      },
    }),
  )
  expect(report).toMatchObject({ status: "Passed", untried: [] })
  expect([...ends].sort()).toEqual(['expire Cache[{"id":"page"}]', "resolve Read", "send Erase"])
  const options = { simulator: { timers: { Ttl: 100 } } }
  const { program } = run(Simulator.make(chart, options.simulator)).snapshot
  const mount = (site: string) => program.mounts.findIndex((m) => m.site.name === site)
  type Step = ModelCheck.Step<typeof chart>
  const load: Step = { op: "activity", mount: mount("Load"), site: "Load", exit: Exit.succeed({ key }) }
  const read: Step = { op: "activity", mount: mount("Read"), site: "Read", exit: Exit.void }
  const expire: Step = { op: "expire", mount: mount("Cache"), site: "Cache", key }
  const send = (event: ModelCheck.Command<typeof chart>): Step => ({ op: "send", event })
  const replay = (...steps: Step[]) => run(Effect.result(ModelCheck.replay(chart, steps, options)))
  expect(Result.isSuccess(replay(load, expire))).toBe(true)
  // A key that is published again can expire again.
  expect(Result.isSuccess(replay(load, expire, send(Reload.make({})), load, expire))).toBe(true)
  for (const first of [[expire], [send(Erase.make({}))], [send(Begin.make({})), read]])
    expect(replay(load, ...first, expire)).toMatchObject({ failure: { _tag: "NonCommittingReplay" } })
  expect(replay(load, { ...expire, mount: mount("Load") })).toMatchObject({
    failure: { _tag: "InvalidModelCheckStep" },
  })
})

it("keeps what is inside a redacted value out of the error", () => {
  const secret = {
    constructor: { name: "private text" },
    get unreadable() {
      return 1
    },
  }
  const throws = Object.defineProperty([1], 0, {
    get: () => {
      throw new Error("private text")
    },
  })
  class PrivateText {}
  for (const value of [secret, throws, new PrivateText()]) {
    const error = run(Effect.flip(holding<unknown>(Redacted.make(value), 1)))
    expect(error._tag).toBe("ModelCheckNeedsStateKey")
    expect(error.message).toContain("the contents of a Redacted value")
    expect(error.message + String(error)).not.toMatch(/private ?text/i)
  }
})
it("checks a state with a getter", () => {
  const Add = Schema.TaggedStruct("Add", {})
  const rules = Rules.of<typeof Cart>()
  class Cart extends State.Compound<Cart>()("Cart") {
    static states = States.make(() => [Filling, Lost])
  }
  class Filling extends State.Atomic<Filling>()("Filling", {
    prices: Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  }) {
    get total() {
      return this.prices.reduce((sum, price) => sum + price, 0)
    }
    static rules = rules(this, ({ on }) => [
      on(Add)
        .when(({ state }) => state.total < 3)
        .update(Filling, ({ target }) => ({ prices: [...target.prices, 1] })),
      on(Bad, Lost).when(({ state }) => state.total === 3),
    ])
  }
  class Lost extends State.Done<Lost>()("Lost") {}
  const chart = Statechart.make(Cart, { accepts: [Add, Bad] })
  const options = { events: [Add.make({}), Bad.make({})] }
  expect(run(ModelCheck.verify(chart, options))).toMatchObject({ status: "Passed", states: 5 })
  expect(run(ModelCheck.explore(chart, { ...options, invariants: safe })).violations).toMatchObject([
    { depth: 4 },
  ])
})
it("reaches deadlines that are fractions of a millisecond", () => {
  const A = Timer.relative("A")
  const B = Timer.relative("B")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [First, Second, Lost])
  }
  class First extends State.Atomic<First>()("First") {
    static rules = rules(this, ({ arm, on }) => [arm(A), on(A.Done, Second)])
  }
  class Second extends State.Atomic<Second>()("Second") {
    static rules = rules(this, ({ arm, on }) => [arm(B), on(B.Done, Lost)])
  }
  class Lost extends State.Done<Lost>()("Lost") {}
  const C = Timer.relative("C")
  const D = Timer.relative("D")
  class Both extends State.Compound<Both>()("Both") {
    static states = States.make(() => [Waiting, Late])
  }
  const both = Rules.of<typeof Both>()
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = both(this, ({ arm, on }) => [arm(C), arm(D), on(C.Done), on(D.Done, Late)])
  }
  class Late extends State.Done<Late>()("Late") {}
  const after = Statechart.make(Root)
  const together = Statechart.make(Both)
  const startAt = DateTime.makeUnsafe(0)
  const sim = Result.getOrThrow(
    run(Simulator.make(after, { startAt, timers: { A: 0.1, B: 0.2 } })).advance(0.1),
  )
  expect(DateTime.toEpochMillis(sim.now)).toBe(0.1)
  expect(Result.isSuccess(sim.advanceTo(sim.now))).toBe(true)
  const running = { running: (s: Snapshot.Frame) => s._tag === "Running" }
  // From 0.2, adding the 0.7 that is left gives slightly less than 0.9.
  expect(0.2 + (0.9 - 0.2)).toBeLessThan(0.9)
  const options = { timers: "advance", invariants: running } as const
  const one = { startAt, timers: { A: 0.1, B: 0.2 } }
  const two = { startAt, timers: { C: 0.2, D: 0.9 } }
  const first = run(ModelCheck.explore(after, { ...options, simulator: one }))
  const second = run(ModelCheck.explore(together, { ...options, simulator: two }))
  expect(first.violations).toMatchObject([{ depth: 2 }])
  expect(second.violations).toMatchObject([{ depth: 2 }])
  const again = run(ModelCheck.replay(after, first.violations[0]!.trace, { simulator: one }))
  expect(again.snapshot.configuration).toContain("Lost")
  const late = run(ModelCheck.replay(together, second.violations[0]!.trace, { simulator: two }))
  expect(late.snapshot.configuration).toContain("Late")
})

it("gives stateKey the virtual time, for a rule that reads it", () => {
  const Slowly = Schema.TaggedStruct("Slowly", {})
  const Quick = Timer.relative("Quick")
  const Slow = Timer.relative("Slow")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Start, Short, Long, Ready, Lost])
  }
  class Start extends State.Atomic<Start>()("Start") {
    static rules = rules(this, ({ on }) => [on(Begin, Short), on(Slowly, Long)])
  }
  class Short extends State.Atomic<Short>()("Short") {
    static rules = rules(this, ({ arm, on }) => [arm(Quick), on(Quick.Done, Ready)])
  }
  class Long extends State.Atomic<Long>()("Long") {
    static rules = rules(this, ({ arm, on }) => [arm(Slow), on(Slow.Done, Ready)])
  }
  class Ready extends State.Atomic<Ready>()("Ready") {
    static rules = rules(this, ({ on }) => [on(Bad, Lost).when(({ meta }) => meta.receivedAt >= 2)])
  }
  class Lost extends State.Done<Lost>()("Lost") {}
  const chart = Statechart.make(Root, { accepts: [Begin, Slowly, Bad] })
  const options = {
    simulator: { startAt: DateTime.makeUnsafe(0), timers: { Quick: 1, Slow: 2 } },
    timers: "advance",
    events: [Begin.make({}), Slowly.make({}), Bad.make({})],
    invariants: safe,
  } as const
  // The default key does not hold the time, because this chart has no fixed deadline.
  expect(run(ModelCheck.explore(chart, options)).status).toBe("Passed")
  const times = new Set<number>()
  const report = run(
    ModelCheck.explore(chart, {
      ...options,
      stateKey: (s, now) => {
        times.add(now)
        return ModelCheck.canonicalStateKey(s, now) + "@" + now
      },
    }),
  )
  expect(report.status).toBe("Violated")
  expect(times).toEqual(new Set([0, 1, 2]))
})
it("finds a rule on the sequence number or on a member's ref only with a stateKey for it", () => {
  const Jobs = Activity.make("Work", { success: Schema.Never }).each("Jobs")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Waiting, Lost])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting", {
    first: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
  }) {
    static rules = rules(this, ({ on, invoke }) => [
      invoke(Jobs, () => ["a"]),
      on(Jobs.MemberAdded).update(
        Waiting,
        Query.gen(function* () {
          return { first: (yield* Jobs).a!.ref }
        }),
      ),
      on(Begin).restart(Jobs, "a"),
      on(Bad, Lost).when(
        Query.gen(function* () {
          return (yield* Waiting).first !== (yield* Jobs).a!.ref
        }),
      ),
    ])
  }
  class Lost extends State.Done<Lost>()("Lost") {}
  const refs = Statechart.make(Root, { accepts: [Begin, Bad] })
  const counting = Rules.of<typeof Counted>()
  class Counted extends State.Compound<Counted>()("Counted") {
    static states = States.make(() => [Idle, Over])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = counting(this, ({ on }) => [on(Begin), on(Bad, Over).when(({ meta }) => meta.seq >= 3)])
  }
  class Over extends State.Done<Over>()("Over") {}
  const seqs = Statechart.make(Counted, { accepts: [Begin, Bad] })
  const options = {
    events: [Begin.make({}), Bad.make({})],
    invariants: { running: (s: Snapshot.Frame) => s._tag === "Running" },
  }
  const key = ModelCheck.canonicalStateKey
  expect(run(ModelCheck.explore(refs, options)).status).toBe("Passed")
  expect(run(ModelCheck.explore(seqs, options)).status).toBe("Passed")
  const restarted = (s: Snapshot.Of<typeof refs>) =>
    Option.getOrUndefined(s.at(Waiting))?.first !== s.activities[0]?.ref
  expect(run(ModelCheck.explore(refs, { ...options, stateKey: (s) => key(s) + restarted(s) })).status).toBe(
    "Violated",
  )
  expect(
    run(ModelCheck.explore(seqs, { ...options, stateKey: (s) => key(s) + Math.min(s.seq, 2) })).status,
  ).toBe("Violated")
})

it("sends an event at the exact deadline, so the right one of two timers wins", () => {
  const A = Timer.relative("A")
  const B = Timer.relative("B")
  const Short = Timer.relative("Short")
  const Cutoff = Timer.absolute("Cutoff")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Waiting, Ready, Race, Lost, Safe])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(A), arm(B), on(A.Done), on(B.Done, Ready)])
  }
  class Ready extends State.Atomic<Ready>()("Ready") {
    static rules = rules(this, ({ on }) => [on(Begin, Race)])
  }
  class Race extends State.Atomic<Race>()("Race") {
    static rules = rules(this, ({ arm, on }) => [
      arm(Short),
      arm(Cutoff),
      on(Short.Done, Lost),
      on(Cutoff.Done, Safe),
    ])
  }
  class Lost extends State.Done<Lost>()("Lost") {}
  class Safe extends State.Done<Safe>()("Safe") {}
  const chart = Statechart.make(Root, { accepts: [Begin] })
  const simulator = {
    startAt: DateTime.makeUnsafe(0),
    timers: { A: 0.2, B: 0.9, Short: 0.1, Cutoff: DateTime.makeUnsafe(1) },
  }
  const options = { simulator, timers: "advance", events: [Begin.make({})] } as const
  // Begin comes at 0.9, so both timers are due at 1, and Short wins the tie.
  const report = run(ModelCheck.explore(chart, { ...options, invariants: safe }))
  expect(report.status).toBe("Violated")
  const again = run(ModelCheck.replay(chart, report.violations[0]!.trace, { simulator }))
  expect(again.snapshot.configuration).toContain("Lost")
  const never = { never: (s: Snapshot.Frame) => !s.configuration.includes("Safe") }
  expect(run(ModelCheck.explore(chart, { ...options, invariants: never })).status).toBe("Passed")
})

/** Bad leads to Lost only at the instant when B fires. */
function atTheDeadline() {
  const A = Timer.relative("A")
  const B = Timer.relative("B")
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Waiting, Ready, Lost])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [
      arm(A),
      arm(B),
      on(A.Done),
      on(B.Done, Ready, ({ meta }) => ({ due: meta.receivedAt })),
    ])
  }
  class Ready extends State.Atomic<Ready>()("Ready", { due: Schema.Finite }) {
    static rules = rules(this, ({ on }) => [
      on(Bad, Lost).when(({ state, meta }) => meta.receivedAt <= state.due),
    ])
  }
  class Lost extends State.Done<Lost>()("Lost") {}
  return Statechart.make(Root, { accepts: [Bad] })
}
const timed = {
  timers: "advance",
  events: [Bad.make({})],
  invariants: safe,
  stateKey: (s: Snapshot.Frame, now: number) => ModelCheck.canonicalStateKey(s, now) + "@" + now,
} as const

it("sends an event at the exact deadline to a rule that reads the time", () => {
  const chart = atTheDeadline()
  const simulator = { startAt: DateTime.makeUnsafe(0), timers: { A: 0.2, B: 0.9 } }
  const report = run(ModelCheck.explore(chart, { ...timed, simulator }))
  expect(report.status).toBe("Violated")
  const again = run(ModelCheck.replay(chart, report.violations[0]!.trace, { simulator }))
  expect(again.snapshot.configuration).toContain("Lost")
})

it("finishes a search that starts before 1970", { timeout: 10_000 }, () => {
  const chart = atTheDeadline()
  const simulator = { startAt: DateTime.makeUnsafe(-1), timers: { A: 0.1, B: 1.1 } }
  const search = () => run(ModelCheck.explore(chart, { ...timed, simulator })).status
  // A test timeout cannot stop a loop that never yields. This one can.
  expect(runInNewContext("search()", { search }, { timeout: 5_000 })).toBe("Violated")
})
