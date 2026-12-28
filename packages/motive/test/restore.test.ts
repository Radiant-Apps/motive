import { expect, it } from "vitest"
import { Cause, Effect, Exit, Result, Schema } from "effect"
import { Activity, Rules, Simulator, Timer, Resource, State, Statechart, States } from "@radiantops/motive"
import {
  Delivery,
  Kernel,
  ResourceScheduling as Scheduling,
  Snapshot,
  compile,
} from "@radiantops/motive/driver"
import * as Ticket from "../fixtures/Ticket.js"
import { clerk } from "./early-cancel.js"
const ok = Result.getOrThrow

function replace(frame: Snapshot.Frame, fields: Partial<Snapshot.Facets>) {
  return new Snapshot.Frame(
    frame.program,
    frame.instanceId,
    frame.seq,
    frame.active,
    frame.data,
    { ...frame.facets, ...fields },
    frame._tag,
    frame.result,
  )
}
it("rejects an incomplete bookmark before a branch can use it", () => {
  const open = Effect.runSync(Simulator.make(Ticket.TicketChart, { input: { ticketId: "42" } }))
  const assigned = ok(open.send(Ticket.Assign.make({ assignee: "Sam" })))
  const paused = ok(assigned.send(Ticket.Pause.make({ reason: "hold" }))).snapshot
  const bookmark = Number(Object.keys(paused.history)[0]!)
  const owner = paused.program.nodes[bookmark]!.parent
  const corrupt = replace(paused, {
    history: { [bookmark]: { [owner]: paused.history[bookmark]![owner]! } },
  })
  expect(() => Effect.runSync(Simulator.fromSnapshot(Ticket.TicketChart, corrupt))).toThrow(
    "InvalidHistory",
  )
  const intact = Effect.runSync(Simulator.fromSnapshot(Ticket.TicketChart, paused))
  expect(ok(intact.send(Ticket.Resume.make({}))).snapshot.states.at(-1)).toMatchObject({ assignee: "Sam" })
})
const Notice = Schema.TaggedStruct("Notice", {})
const Task = Activity.make("Task", { success: Schema.Never, emits: [Notice] })
const rules = Rules.of<typeof Pending>()
class Pending extends State.Atomic<Pending>()("Pending") {
  static rules = rules(this, ({ invoke }) => [invoke(Task)])
}
const pending = Statechart.make(Pending)
it("verifies the exact arming tuple and delivery before accepting a decoded native snapshot", () => {
  const first = Effect.runSync(Simulator.make(pending)).snapshot
  const m = first.activities[0]!
  const change = (patch: Partial<Snapshot.Member>) => {
    const member = { ...m, ...patch }
    const frame = replace(first, {
      work: { [m.mount]: { token: member.ref, rows: { [Snapshot.slot()]: member } } },
    })
    return Effect.runSync(Simulator.fromSnapshot(pending, frame))
  }
  expect(() => change({ ordinal: m.ordinal + 1 })).toThrow("InvalidOccurrenceRef")
  expect(() => change({ ref: "another-job" })).toThrow("InvalidOccurrenceRef")
  expect(() => change({ revision: first.seq + 1 })).toThrow("InvalidArming")
  expect(() => change({ attempt: NaN })).toThrow("InvalidArming")
  expect(() => change({ delivery: { ...m.delivery!, ref: "another-job" } })).toThrow(
    "InvalidDeliveryCursor",
  )
  expect(change({}).snapshot.activities[0]).toEqual(m)
})
it("bounds an Activity's progress by commits since arming", () => {
  const first = Effect.runSync(Simulator.make(pending)).snapshot
  const task = first.activities[0]!
  const sent = Kernel.step(first.program, first, {
    ...task,
    _tag: "ActivityEmit",
    address: "Notice",
    event: Notice.make({}),
    packet: { ...Delivery.finish(task.delivery!), _tag: "Emit", n: 1 },
  }).snapshot
  const restore = (through: number) => {
    const m = sent.activities[0]!
    const member = { ...m, delivery: { ...m.delivery!, through } }
    return Effect.runSync(
      Simulator.fromSnapshot(
        pending,
        replace(sent, {
          work: { [m.mount]: { token: m.ref, rows: { [Snapshot.slot()]: member } } },
        }),
      ),
    )
  }
  expect(sent.seq).toBe(2)
  expect(restore(1).snapshot.activities[0]!.delivery!.through).toBe(1)
  expect(() => restore(2)).toThrow("InvalidDeliveryCursor")
  expect(() => restore(100)).toThrow("InvalidDeliveryCursor")
})

it("requires a local ledger row to have its live claimant, even for a single invocation", () => {
  const Box = Resource.make("Box", { key: Schema.String, resource: Schema.String })
  const Read = Activity.make("Read", {
    input: Schema.Struct({ value: Box.Input.pipe(Resource.wait) }),
    success: Schema.Never,
  })
  const Go = Schema.TaggedStruct("Go", {})
  const r = Rules.of<typeof Holder>()
  class Holder extends State.Atomic<Holder>()("Holder") {
    static rules = r(this, ({ provide, invoke, on }) => [
      provide(Box, { capacity: 1 }),
      invoke(Read, () => ({ value: Box.acquire("k") })),
      on(Read.Error),
      on(Go, Holder).reenter(),
    ])
  }
  const chart = Statechart.make(Holder, { accepts: [Go] })
  const s = Effect.runSync(Simulator.make(chart)).snapshot
  const restore = (patch: Partial<Snapshot.Facets>) =>
    Effect.runSync(Simulator.fromSnapshot(chart, replace(s, patch)))
  const next = ok(restore({}).send(Go.make({}))).snapshot
  expect(next.activities).toMatchObject([{ status: "Running" }])
  expect(Object.values(next.facets.providers)[0]!.ledger.entries).toMatchObject([{ status: "Granted" }])
  expect(() => restore({ work: {} })).toThrow("InvalidResourceAuthority")
  const p = Object.values(s.facets.providers)[0]!
  const row = p.ledger.entries[0]!
  const owner = p.owners[row.id]!
  const mismatch = { ...p, owners: { [row.id]: { ...owner, attempt: owner.attempt + 1 } } }
  expect(() => restore({ providers: { [p.id]: mismatch } })).toThrow("InvalidResourceAuthority")
  const relabeled = { ...p, owners: { [row.id]: { ...owner, instanceId: "elsewhere" } } }
  expect(() => restore({ work: {}, providers: { [p.id]: relabeled } })).toThrow("InvalidResourceLedger")
  const orphan = { ...row, id: "orphan", order: row.order + 1 }
  const extra = {
    ...p,
    owners: { ...p.owners, orphan: owner },
    ledger: { ...p.ledger, entries: [row, orphan], next: orphan.order + 1 },
  }
  expect(() => restore({ providers: { [p.id]: extra } })).toThrow("InvalidResourceAuthority")

  // A waiting member can hold a promoted grant until it handles Wake.
  const m = s.activities[0]!
  const waiting = { ...m, status: "Waiting" as const }
  const work = { [m.mount]: { token: m.ref, rows: { [Snapshot.slot()]: waiting } } }
  expect(restore({ work }).snapshot.activities[0]!.status).toBe("Waiting")
  const queued = {
    ...p,
    ledger: { ...p.ledger, capacity: 0, entries: [{ ...row, status: "Waiting" as const }] },
  }
  expect(restore({ work, providers: { [p.id]: queued } }).snapshot.activities[0]!.status).toBe("Waiting")
  expect(() => restore({ providers: { [p.id]: queued } })).toThrow("InvalidResourceAuthority")

  const childRules = Rules.of<typeof Reader>()
  class Reader extends State.Atomic<Reader>()("Reader") {
    static rules = childRules(this, ({ invoke, on }) => [
      invoke(Read, () => ({ value: Box.acquire("k") })),
      on(Read.Error),
    ])
  }
  const reader = Statechart.make(Reader)
  const parentRules = Rules.of<typeof Group>()
  class Group extends State.Atomic<Group>()("Group") {
    static rules = parentRules(this, ({ spawn, provide }) => [provide(Box), spawn(reader)])
  }
  const group = Statechart.make(Group)
  const parent = Kernel.boot(compile(group))
  const child = Kernel.boot(compile(reader), undefined, {
    book: parent.book,
    delegations: parent.snapshot.children[0]!.bindings!,
  })
  const delegated = replace(parent.snapshot, { providers: child.book })
  expect(Effect.runSync(Simulator.fromSnapshot(group, delegated)).snapshot.children).toHaveLength(1)
})
it("accepts shrinking below the number of holders while rejecting impossible coordinates", () => {
  const initial = Scheduling.empty(1, true, Scheduling.Discipline.weightedFair({ weights: { gold: 3 } }), [
    "gold",
  ])
  const { ledger } = Scheduling.acquire(initial, {
    id: "original",
    path: [],
    key: "a",
    keyId: "a",
    owner: "worker",
    contention: "Wait",
    permits: 1,
    serviceClass: "gold",
  })
  const held = ledger.entries[0]!
  expect(() => Scheduling.validate(Scheduling.reconcile(ledger, 0))).not.toThrow()
  expect(() => Scheduling.validate({ ...ledger, entries: [held, held] })).toThrow("ResourceGrantConflict")
  expect(() => Scheduling.validate({ ...ledger, entries: [{ ...held, order: ledger.next }] })).toThrow(
    "InvalidResourceLedger",
  )
  for (const finish of [
    undefined,
    {},
    [1n, 0n],
    [-1n, 1n],
    [1, 3],
    ["1", "3"],
    [],
    [1n],
    [1n, 3n, 1n],
    [2n, 6n],
    { 0: 1n, 1: 3n },
  ])
    // @ts-expect-error Dynamic ledgers can carry malformed coordinates.
    expect(() => Scheduling.validate({ ...ledger, entries: [{ ...held, finish }] })).toThrow(
      "InvalidSchedulingCoordinate",
    )
  for (const saved of [
    undefined,
    {},
    ["1", "0"],
    [1, 3],
    ["2", "6"],
    ["01", "3"],
    ["1", "3", "1"],
    ["0", "1"],
  ])
    expect(() => Scheduling.readFinish(saved)).toThrow("InvalidSchedulingCoordinate")
  expect(Scheduling.readFinish(Scheduling.writeFinish(held.finish!))).toEqual(held.finish)
  expect(() => Scheduling.restore(ledger, { gold: ["1", "3"] })).toThrow("InvalidClassTotals")
})

it("rejects a wrong terminal payload even with an intact terminal state", () => {
  class End extends State.Done<End>()("End", Schema.Int) {}
  const chart = Statechart.make(End, {
    input: Schema.Int,
    init: ({ input }) => [new End({ value: input })],
  })
  const good = Effect.runSync(Simulator.make(chart, { input: 4 })).snapshot
  const bad = new Snapshot.Frame(
    good.program,
    good.instanceId,
    good.seq,
    good.active,
    good.data,
    good.facets,
    "Done",
    "wrong",
  )
  expect(() => Effect.runSync(Simulator.fromSnapshot(chart, bad))).toThrow("InvalidTerminalResult")
  expect(Effect.runSync(Simulator.fromSnapshot(chart, good)).snapshot.value).toBe(4)
})
it("uses the selected Done and Error codecs at the root and inside a Parallel", () => {
  class Numbers extends State.Compound<Numbers>()("Numbers") {
    static states = States.make(() => [NumberEnd, WordEnd])
  }
  class NumberEnd extends State.Done<NumberEnd>()("NumberEnd", Schema.Int) {}
  class WordEnd extends State.Done<WordEnd>()("WordEnd", Schema.String) {}
  class Failures extends State.Compound<Failures>()("Failures") {
    static states = States.make(() => [Rejected, Other])
  }
  class Rejected extends State.Error<Rejected>()("Rejected", Schema.String) {}
  class Other extends State.Error<Other>()("Other", Schema.Int) {}
  class Pair extends State.Parallel<Pair>()("Pair") {
    static states = States.make(() => [Numbers, Failures])
  }
  function withResult(s: Snapshot.Frame, result: unknown) {
    return new Snapshot.Frame(s.program, s.instanceId, s.seq, s.active, s.data, s.facets, s._tag, result)
  }
  const number = new NumberEnd({ value: 4 })
  const rejected = new Rejected({ error: "no" })
  const success = Statechart.make(Numbers, { input: Schema.Void, init: () => [number] })
  const failure = Statechart.make(Failures, { input: Schema.Void, init: () => [rejected] })
  const pair = Statechart.make(Pair, { input: Schema.Void, init: () => [number, rejected] })
  const done = Kernel.boot(compile(success)).snapshot
  const error = Kernel.boot(compile(failure)).snapshot
  const both = Kernel.boot(compile(pair)).snapshot
  const restore = (result: unknown) =>
    Effect.runSync(Simulator.fromSnapshot(pair, withResult(both, result)))
  expect(Effect.runSync(Simulator.fromSnapshot(success, done)).snapshot.value).toBe(4)
  expect(Effect.runSync(Simulator.fromSnapshot(failure, error)).snapshot._tag).toBe("Error")
  expect(() => Effect.runSync(Simulator.fromSnapshot(success, withResult(done, "sibling")))).toThrow(
    "InvalidTerminalResult",
  )
  expect(() => Effect.runSync(Simulator.fromSnapshot(failure, withResult(error, Cause.fail(1))))).toThrow(
    "InvalidTerminalResult",
  )
  expect(restore(both.value).snapshot._tag).toBe("Done")
  expect(() => restore({ Numbers: Exit.succeed("sibling"), Failures: Exit.fail("no") })).toThrow(
    "InvalidTerminalResult",
  )
  expect(() => restore({ Numbers: Exit.succeed(4), Failures: Exit.fail(1) })).toThrow(
    "InvalidTerminalResult",
  )
})
it("checks member codec, phase, deadlines, held grants and outcomes at restore", () => {
  const Box = Resource.make("Box", { key: Schema.String, resource: Schema.Int })
  const Read = Activity.make("Read", {
    input: Schema.Struct({ n: Schema.Int, text: Box.Input }),
    success: Schema.Int,
  }).each("Reads")
  const Tick = Timer.relative("Tick", { input: Schema.Int })
  const r = Rules.of<typeof Open>()
  class Open extends State.Atomic<Open>()("Open") {
    static rules = r(this, ({ provide, invoke, arm, on }) => [
      provide(Box),
      invoke(Read, () => ({ a: { n: 1, text: Box.acquire("k") } })),
      on(Read.MemberError),
      arm(Tick, () => 10),
      on(Tick.Done),
    ])
  }
  const chart = Statechart.make(Open)
  const timers = { Tick: 100 }
  const s = Effect.runSync(Simulator.make(chart, { timers })).snapshot
  const activity = s.activities[0]!,
    timer = s.timers[0]!
  const restore = (m: Snapshot.Member, patch: object) => {
    const c = s.work[m.mount]!
    const frame = replace(s, {
      work: { ...s.work, [m.mount]: { ...c, rows: { [Snapshot.slot(m.key)]: { ...m, ...patch } } } },
    })
    return Effect.runSync(Simulator.fromSnapshot(chart, frame, { timers }))
  }
  expect(restore(activity, {}).snapshot.activities).toHaveLength(1)
  expect(() => restore(activity, { input: { ...Object(activity.input), n: "wrong" } })).toThrow(
    "InvalidMemberInput",
  )
  expect(() => restore(activity, { delivery: { ...activity.delivery, finished: true } })).toThrow(
    "InvalidMemberPhase",
  )
  expect(() => restore(activity, { claims: [] })).toThrow("InvalidResourceClaim")
  expect(() =>
    restore(activity, {
      status: "Publishing",
      delivery: { ...activity.delivery, finished: true },
      exit: Exit.succeed(2),
    }),
  ).toThrow("MissingManifest")
  expect(() =>
    restore(activity, {
      status: "Settled",
      delivery: { ...activity.delivery, finished: true },
      exit: Exit.succeed("bad"),
    }),
  ).toThrow("InvalidWorkOutcome")
  expect(() => restore(timer, { input: "wrong" })).toThrow("InvalidMemberInput")
  expect(() => restore(timer, { deadline: undefined })).toThrow("InvalidMemberPhase")
  expect(() => restore(timer, { deadline: NaN })).toThrow("InvalidArming")
  const lost = replace(s, { providers: {} })
  expect(() => Effect.runSync(Simulator.fromSnapshot(chart, lost, { timers }))).toThrow(
    "MissingResourceProvider",
  )
})

it("only a machine that started must have been given its Resources", () => {
  const program = compile(clerk)
  const cancelled = (active: readonly number[], data: Snapshot.Data) =>
    new Snapshot.Frame(program, "one", 1, active, data, Snapshot.empty, "Cancelled")
  Snapshot.validate(program, cancelled([], {}))
  expect(() => Snapshot.validate(program, cancelled([0], { 0: new clerk.root() }))).toThrow(
    "ResourceRequirementsNotClosed",
  )
})
