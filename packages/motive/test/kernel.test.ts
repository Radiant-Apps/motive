import { expect, it } from "vitest"
import { Cause, Exit, Option, Schema } from "effect"
import { Migration, Query, Rules, State, Statechart, States, Activity } from "@radiantops/motive"
import { compile, Delivery, Kernel, Snapshot } from "@radiantops/motive/driver"
import * as Deadline from "../src/Deadline.js"
import * as Publication from "../src/Publication.js"
import { finish } from "../src/Delivery.js"
import { TicketChart, Assign, Pause, Resume, Resolve, Assigned, banner } from "../fixtures/Ticket.js"
import { desk, Legal, Editorial } from "../fixtures/Desk.js"
import { twoWaitings, both } from "../fixtures/TwoWaitings.js"
import { account, Account, SettingsPath, ProfilePath } from "../fixtures/AccountRouter.js"
import { SendChart, Submit, staged } from "../fixtures/Send.js"
const Go = Schema.TaggedStruct("Go", {})
const go = Go.make({})
function event(s: Snapshot.Frame, e: unknown, address?: string) {
  const d = Kernel.step(
    s.program,
    s,
    { _tag: "Event", event: e, ...(address && { address }) },
    { trace: true, beginOnArm: true },
  )
  const frame = Deadline.stamp(
    d,
    new Map(d.snapshot.timers.map((t) => [t.ref, t.deadline ?? 30_000])),
  ).snapshot
  Snapshot.validate(s.program, frame)
  return frame
}
it("compiles Ticket once, preserves real instances and deep history, and branches", () => {
  const tape = compile(TicketChart)
  expect(tape).toBe(compile(TicketChart))
  expect(Object.isFrozen(tape.nodes[2])).toBe(true)
  expect(tape.manifest.formatVersion).toBe(1)
  expect(JSON.parse(Migration.canonical(tape.manifest))).toEqual(tape.manifest)
  const initial = Kernel.boot(tape, { ticketId: "42" })
  expect(initial).not.toHaveProperty("trace")
  expect(initial.snapshot.configuration).toEqual(["", "Working", "Working.Unassigned"])
  const assigned = event(initial.snapshot, Assign.make({ assignee: "Sam" }))
  expect(assigned.states[2]).toBeInstanceOf(Assigned)
  const p = TicketChart.at(Assigned)
  if (!p.isPresent(assigned)) throw Error("expected Assigned")
  expect(banner(assigned).who).toBe("Sam")
  const paused = event(assigned, Pause.make({ reason: "Hold" }))
  expect(paused.configuration).toEqual(["", "Paused"])
  expect(banner.evaluate(paused)).toEqual(Option.none())
  const restored = event(paused, Resume.make({}))
  expect(banner.evaluate(restored)).toEqual(Option.some({ id: "42", who: "Sam" }))
  expect(event(restored, Resolve.make({ summary: "complete" })).value).toEqual({
    assignee: "Sam",
    summary: "complete",
  })
  expect(event(assigned, Assign.make({ assignee: "Pat" })).states[2]).toMatchObject({ assignee: "Pat" })
  expect(assigned.states[2]).toMatchObject({ assignee: "Sam" })
  expect(() => event(paused, go)).toThrow("EventTagMustBelongToChartAlphabet")
})
it("TwoWaitings keeps branded cousins independently selectable", () => {
  const s = Kernel.boot(compile(twoWaitings)).snapshot
  const readings = Option.getOrThrow(both.evaluate(s))
  expect(readings[0]._tag).toBe(readings[1]._tag)
  expect(readings[0].constructor).not.toBe(readings[1].constructor)
})
it("Desk restores both parallel regions, accepts qualified commands and drains private raises", () => {
  const s = Kernel.boot(compile(desk)).snapshot
  const approved = event(s, { _tag: "Approve" }, "Legal/Approve")
  expect(approved.configuration).toContain("Reviewing.Legal.Approved")
  expect(approved.configuration).toContain("Reviewing.Editorial.Waiting")
  const resumed = event(event(approved, Pause.make({ reason: "wait" })), Resume.make({}))
  expect(resumed.configuration).toEqual(approved.configuration)
  expect(Option.isSome(resumed.at(Legal.Approved))).toBe(true)
  expect(Option.isSome(resumed.at(Editorial.Waiting))).toBe(true)
  expect(() => event(resumed, { _tag: "Recorded" }, "Editorial/Recorded")).toThrow(
    "EventTagMustBelongToChartAlphabet",
  )
  expect(event(resumed, { _tag: "Approve" }, "Editorial/Approve")._tag).toBe("Done")
})
it("AccountRouter preserves defaults, class methods and extension paths", () => {
  const s = Kernel.boot(compile(account), { accountId: "one", limit: 10 }).snapshot
  expect(s.configuration).toEqual(["", "Content", "Content.Unresolved"])
  const settings = event(s, SettingsPath.make({ tab: "Privacy" }))
  const profile = event(settings, ProfilePath.make({}))
  expect(settings.activities).toHaveLength(1)
  expect(profile.activities).toHaveLength(0)
  expect(profile.configuration).toEqual(["", "Content", "Content.Profile"])
  const root = Option.getOrThrow(profile.at(Account))
  expect(root.helpOpen).toBe(false)
  expect(root.label()).toBe("one/10")
})
it("arms a key-only Write and gives the child its own attenuated scope", () => {
  const p = compile(SendChart)
  const s = event(
    Kernel.boot(p, { thread: "thread", head: 0 }).snapshot,
    Submit.make(staged({ editId: "a", submission: "thread/a" }, "a")),
  )
  expect(s.activities[0]?.input).toMatchObject({
    text: { key: "thread/a", contention: "FailFast", permits: 1 },
    base: 0,
  })
  expect(Object.values(s.children[0]!.bindings!)[0]).toMatchObject({ scope: { prefix: "thread/" } })
  const member = s.activities[0]!
  const exit = Exit.succeed({ head: 1 })
  const outputs = Publication.manifest(p.mounts[member.mount]!, member, exit, {})
  const publish = Kernel.step(p, s, {
    ...member,
    finish: finish(member.delivery!),
    _tag: "Publish",
    outputs,
    exit,
  })
  const result = Kernel.step(p, publish.snapshot, {
    ...member,
    _tag: "Published",
    confirmation: outputs[0]!,
  })
  expect(result.snapshot.configuration).toEqual(["", "Ready"])
  expect(result.plan).toContainEqual(
    expect.objectContaining({
      _tag: "Settle",
      operation: expect.objectContaining({ _tag: "Acknowledge", key: "thread/a" }),
    }),
  )
})
it("defaults explicit void terminals on entry but requires their fields on the wire", () => {
  const Stop = Schema.TaggedStruct("Stop", {})
  const rules = Rules.of<typeof Job>()
  class Job extends State.Compound<Job>()("Job") {
    static states = States.make(() => [Open, Completed, Stopped])
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = rules(this, ({ on }) => [on(Go, Completed), on(Stop, Stopped)])
  }
  class Completed extends State.Done<Completed>()("Completed", Schema.Void) {}
  class Stopped extends State.Error<Stopped>()("Stopped", Schema.Void) {}
  const initial = Kernel.boot(compile(Statechart.make(Job, { accepts: [Go, Stop] }))).snapshot
  const done = event(initial, go)
  expect(done._tag).toBe("Done")
  expect(done.value).toBeUndefined()
  expect(done.states.at(-1)).toEqual(new Completed())
  const failed = event(initial, Stop.make({}))
  expect(failed._tag).toBe("Error")
  expect(failed.cause).toEqual(Cause.fail(undefined))
  expect(failed.states.at(-1)).toEqual(new Stopped())

  const success = Schema.toCodecJson(Completed)
  const failure = Schema.toCodecJson(Stopped)
  expect(Schema.encodeSync(success)(new Completed())).toEqual({ _tag: "Completed", value: null })
  expect(Schema.encodeSync(failure)(new Stopped())).toEqual({ _tag: "Stopped", error: null })
  expect(Schema.decodeSync(success)({ _tag: "Completed", value: null })).toEqual(new Completed())
  expect(Schema.decodeSync(failure)({ _tag: "Stopped", error: null })).toEqual(new Stopped())
  expect(() => Schema.decodeSync(success)({ _tag: "Completed" })).toThrow("Missing key")
  expect(() => Schema.decodeSync(failure)({ _tag: "Stopped" })).toThrow("Missing key")
})
it("RootValue selects the actual final with void first and void last", () => {
  const r = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Open, Plain, Valued])
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = r(this, ({ on }) => [on(Go, Valued, () => 7)])
  }
  class Plain extends State.Done<Plain>()("Plain") {}
  class Valued extends State.Done<Valued>()("Valued", Schema.Finite) {}
  const first = Statechart.make(Root, { accepts: [Go] })
  const other = Rules.of<typeof Reverse>()
  class Reverse extends State.Compound<Reverse>()("Reverse") {
    static states = States.make(() => [Next, Valued, Plain])
  }
  class Next extends State.Atomic<Next>()("Next") {
    static rules = other(this, ({ on }) => [on(Go, Valued, () => 7)])
  }
  const last = Statechart.make(Reverse, { accepts: [Go] })
  for (const chart of [first, last]) {
    const program = compile(chart)
    // Assert the fold's result before the independent restore check can reject it.
    const s = Kernel.step(program, Kernel.boot(program).snapshot, { _tag: "Event", event: go }).snapshot
    expect(s._tag).toBe("Done")
    expect(s.value).toBe(7)
    Snapshot.validate(program, s)
    const codec = Schema.toCodecJson(chart.result)
    for (const value of [7, undefined]) {
      const result = { _tag: "Done", value }
      const wire = Schema.encodeUnknownSync(codec)(result)
      expect(wire).toEqual({ _tag: "Done", value: value ?? null })
      expect(Schema.decodeSync(codec)(wire)).toEqual(result)
    }
  }
})
it("keeps valued regional Exits in inferred results and explicit Parallel contracts", () => {
  const rules = Rules.of<typeof Pair>()
  class Pair extends State.Parallel<Pair>()("Pair") {
    static states = States.make(() => [Left, Right])
  }
  class Left extends State.Compound<Left>()("Left") {
    static states = States.make(() => [Open, Empty, Numbered])
  }
  class Open extends State.Atomic<Open>()("Open") {
    static rules = rules(this, ({ on }) => [on(Go, Numbered, () => 7)])
  }
  class Empty extends State.Done<Empty>()("Empty") {}
  class Numbered extends State.Done<Numbered>()("Numbered", Schema.FiniteFromString) {}
  class Right extends State.Compound<Right>()("Right") {
    static states = States.make(() => [Complete])
  }
  class Complete extends State.Done<Complete>()("Complete") {}
  const pair = Statechart.contract({
    name: "Pair",
    accepts: [Go],
    error: Schema.Never,
    output: Schema.Struct({
      Left: Schema.Exit(
        Schema.Union([Schema.Void, Schema.FiniteFromString]),
        Schema.Never,
        Schema.Defect(),
      ),
      Right: Schema.Exit(Schema.Void, Schema.Never, Schema.Defect()),
    }),
  }).make(Pair)
  const s = event(Kernel.boot(compile(pair)).snapshot, go)
  const value = { Left: Exit.succeed(7), Right: Exit.succeed(undefined) }
  expect(s.value).toEqual(value)
  for (const shape of [pair.output, pair.spec.output]) {
    const codec = Schema.toCodecJson(shape)
    const wire = Schema.encodeSync(codec)(value)
    expect(wire).toMatchObject({ Left: { value: "7" }, Right: { value: null } })
    expect(Schema.decodeSync(codec)(wire)).toEqual(value)
  }
})
it("ParentActive retains the compound and fills the grandchild initial path", () => {
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Other, Parent], { initial: () => Nested })
    static rules = rules(this, ({ on }) => [on(Go, Root)])
  }
  class Other extends State.Atomic<Other>()("Other") {}
  class Parent extends State.Compound<Parent>()("Parent") {
    static states = States.make(() => [Nested])
  }
  class Nested extends State.Atomic<Nested>()("Nested") {}
  const chart = Statechart.make(Root, { accepts: [Go] })
  const s = Kernel.boot(compile(chart)).snapshot
  const next = event(s, go)
  expect(next.configuration).toEqual(["", "Parent", "Parent.Nested"])
  expect(next.states[0]).toBe(s.states[0])
})
it("SettledLeaves leaves the root Running when the inner compound handles completion", () => {
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Inner])
  }
  class Inner extends State.Compound<Inner>()("Inner") {
    static states = States.make(() => [Final])
    static rules = rules(this, ({ on }) => [on(State.done(Inner))])
  }
  class Final extends State.Done<Final>()("Final") {}
  const program = compile(Statechart.make(Root))
  const start = Kernel.boot(program)
  expect(start.snapshot._tag).toBe("Running")
  expect(start.microsteps).toBe(2)
  Snapshot.validate(program, start.snapshot)
})
it("escalation preserves the replacement cause of State.error(Inner)", () => {
  const Task = Activity.make("Task", { success: Schema.Never, error: Schema.String })
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Inner])
  }
  class Inner extends State.Compound<Inner>()("Inner") {
    static states = States.make(() => [Start, Broken])
    static rules = rules(this, ({ on }) => [on(State.error(Inner)).escalate()])
  }
  class Start extends State.Atomic<Start>()("Start") {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Task),
      on(Task.Error, Broken, () => "replacement"),
    ])
  }
  class Broken extends State.Error<Broken>()("Broken", Schema.String) {}
  const p = compile(Statechart.make(Root))
  const s = Kernel.boot(p, undefined, { beginOnArm: true }).snapshot
  const next = Kernel.step(p, s, {
    ...s.activities[0]!,
    finish: finish(s.activities[0]!.delivery!),
    _tag: "Outcome",
    exit: Exit.fail("original"),
  }).snapshot
  expect(next._tag).toBe("Escalated")
  expect(next.cause).toEqual(Cause.fail("replacement"))
})
it("rolls back a sibling update of a state being exited", () => {
  const r = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Dashboard, Left])
  }
  class Dashboard extends State.Parallel<Dashboard>()("Dashboard") {
    static states = States.make(() => [One, Two])
  }
  class One extends State.Atomic<One>()("One") {
    static rules = r(this, ({ on }) => [on(Go, Left)])
  }
  class Two extends State.Atomic<Two>()("Two", { count: Schema.Finite }) {
    static rules = r(this, ({ on }) => [on(Go).update(Two, ({ target }) => ({ count: target.count + 1 }))])
  }
  class Left extends State.Atomic<Left>()("Left") {}
  const chart = Statechart.make(Root, {
    input: Schema.Void,
    init: () => [new Two({ count: 0 })],
    accepts: [Go],
  })
  const s = Kernel.boot(compile(chart)).snapshot
  expect(() => event(s, go)).toThrow("UpdateTargetMustRemainActive")
  expect(
    Query.evaluateSnapshot(Query.map(Query.option(Two), Option.getOrThrow), Query.snapshotArgs(chart, s))
      .count,
  ).toBe(0)
})

import { check } from "@radiantops/motive"
it("checks complete declarations independently from the compiled step", () => {
  for (const chart of [TicketChart, twoWaitings, desk, SendChart, account])
    expect(check(chart)).toBe(compile(chart))
})

it("queues regional completions and later entry raises in order before the Parallel completes", () => {
  const Ping = Schema.TaggedStruct("Ping", {})
  const First = Schema.TaggedStruct("First", {})
  const Second = Schema.TaggedStruct("Second", {})
  const Between = Schema.TaggedStruct("Between", {})
  const Both = Schema.TaggedStruct("Both", {})
  const rules = Rules.of<typeof Root>()
  class Root extends State.Compound<Root>()("Root") {
    static states = States.make(() => [Pair, Finished])
  }
  class Pair extends State.Parallel<Pair>()("Pair") {
    static states = States.make(() => [Left, Right])
    static rules = rules(this, ({ on }) => [
      on(State.done(Left)).emit(First),
      on(Ping).emit(Between),
      on(State.done(Right)).emit(Second),
      on(State.done(Pair), Finished).emit(Both),
    ])
  }
  class Left extends State.Compound<Left>()("Left") {
    static states = States.make(() => [Ready])
  }
  class Ready extends State.Done<Ready>()("Ready") {}
  class Right extends State.Compound<Right>()("Right") {
    static states = States.make(() => [Set])
    static rules = rules(this, ({ entry }) => [entry().raise(Ping)])
  }
  class Set extends State.Done<Set>()("Set") {}
  class Finished extends State.Done<Finished>()("Finished") {}
  const result = Kernel.boot(compile(Statechart.make(Root)))
  expect(result.snapshot._tag).toBe("Done")
  expect(result.plan.flatMap((item) => (item._tag === "Emit" ? [item.address] : []))).toEqual([
    "First",
    "Between",
    "Second",
    "Both",
  ])
})

it("saves the state path with the emit even if a later chart reorders siblings", () => {
  const Seen = Schema.TaggedStruct("Seen", {})
  class Before extends State.Compound<Before>()("Desk") {
    static states = States.make(() => [Working, Idle])
  }
  class After extends State.Compound<After>()("Desk") {
    static states = States.make(() => [Idle, Working])
  }
  class Working extends State.Atomic<Working>()("Working") {
    static rules = Rules.of<typeof Before>()(this, ({ entry }) => [entry().emit(Seen)])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {}
  const ancestors = [{ chartName: "Office", instanceId: "floor" }]
  const born = Kernel.boot(compile(Statechart.make(Before)), undefined, { ancestors, instanceId: "a" })
  const saved = JSON.parse(JSON.stringify(born.plan[0]))
  const next = compile(Statechart.make(After))
  expect(next.nodes[1]?.path).toBe("Idle")
  expect(saved.origin).toEqual({
    ancestry: [...ancestors, { chartName: "Desk", instanceId: "a" }],
    phase: "entry",
    microstep: 1,
    statePath: "Working",
  })
  expect(Delivery.emitOrigin(saved.origin)).toEqual(saved.origin)
  expect(Delivery.emitOrigin({ state: 1, phase: "entry", microstep: 0 })).toEqual({
    phase: "legacy",
    originalPhase: "entry",
    microstep: 0,
  })
})
