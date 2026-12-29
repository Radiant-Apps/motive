import { describe, expect, it } from "@effect/vitest"
import {
  Activity,
  Component,
  Guard,
  HistoryDefault,
  Namespace,
  Resource,
  Retry,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import {
  compile,
  Kernel,
  ResourceScheduling,
  type Decision,
  type Engine,
  type ResourceProtocol,
  type Snapshot,
} from "@radiantops/motive/driver"
import { Cause, DateTime, Effect, Option, Result, Schema } from "effect"
import * as DiagramModel from "../src/DiagramModel.js"
import * as ReadModel from "../src/ReadModel.js"
import * as TransitionLabel from "../src/TransitionLabel.js"
import { geometryChart, geometryModel } from "./DiagramModel.fixture.js"

function needed<A>(a: A | undefined): A {
  if (a === undefined) throw new Error("Expected fixture evidence")
  return a
}
function success<A, E>(result: Result.Result<A, E>): A {
  if (Result.isFailure(result)) throw result.failure
  return result.success
}

const Begin = Schema.TaggedStruct("BeginDiary", { amount: Schema.Int })
const Nudge = Schema.TaggedStruct("NudgeRight", {})
const Pause = Schema.TaggedStruct("Pause", {})
const Resume = Schema.TaggedStruct("Resume", {})
const Verify = Schema.TaggedStruct("PrivateVerified", {})
const Checked = Schema.TaggedStruct("Checked", { value: Schema.String })
const Notice = Schema.TaggedStruct("Notice", {})
const Tick = Timer.relative("VisibleTick")
const Empty = Timer.relative("ExtraTick").each("Extras")
const Work = Activity.make("VisibleWork", { success: Schema.String, error: Schema.String })
const Policy = Retry.make("WorkRetry")
const rules = Rules.of<typeof Diary>()
class Diary extends State.Compound<Diary>()("Diary", {
  amount: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static states = States.make(() => [Idle, Active, Paused])
  static rules = rules(this, ({ on }) => [
    on(State.done(Active), Idle),
    on(Pause, Paused).when(Guard.and(Guard.active(Active), Guard.inactive(LeftDone))),
  ])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on, exit, entry }) => [
    on(Begin, [Working, Armed])
      .when(({ event }) => event.amount > 0)
      .update(Diary, ({ event }) => ({ amount: event.amount }))
      .emit(Checked, () => ({ value: "private payload" })),
    on(Verify),
    exit().emit(Notice),
    entry().raise(Verify),
  ])
}
class Active extends State.Parallel<Active>()("Active") {
  static states = States.make(() => [Left, Right, Last])
}
class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [Working, LeftDone, LeftError])
}
class Working extends State.Atomic<Working>()("Working") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Work).retry(Policy),
    on(Work.Done, LeftDone),
    on(Work.Error, LeftError, ({ event }) => event.error),
    on(Work.Defect, Paused),
  ])
}
class LeftDone extends State.Done<LeftDone>()("LeftDone") {}
class LeftError extends State.Error<LeftError>()("LeftError", Schema.String) {}
class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Armed, RightDone])
}
class Armed extends State.Atomic<Armed>()("Armed", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ arm, on }) => [
    arm(Tick),
    arm(Empty, () => []),
    on(Nudge).update(Armed, ({ state }) => ({ count: state.count + 1 })),
    on(Tick.Done, RightDone),
    on(Empty.MemberDone),
  ])
}
class RightDone extends State.Done<RightDone>()("RightDone") {}
class Last extends State.DeepHistory()("Last") {
  static default = HistoryDefault.make(this, () => Working).emit(Notice)
}
class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Resume, Last)])
}
const diary = Statechart.make(Diary, { accepts: [Begin, Nudge, Pause, Resume] })
const model = ReadModel.projectStatechart(diary)
const now = DateTime.makeUnsafe(0)

// Use the same encoded facet and work shape as Engine.timeline. The simulator
// additionally lets us attach the actual committed plan without running handlers.
function recorded(step: Decision, event: unknown): ReadModel.InspectStepRow {
  const frame = step.snapshot
  const { seq, instanceId, chartName, program } = frame
  const records = (members: readonly Snapshot.Member[]) =>
    members.map((m) => {
      const site = needed(program.mounts[m.mount])
      return {
        occurrence: site.name,
        statePath: needed(program.nodes[site.owner]).path,
        ref: m.ref,
        key: m.key,
        attempt: m.attempt,
        status: m.status,
        deadline: m.deadline,
        position: { revision: m.revision, microstep: m.microstep, ordinal: m.ordinal },
      }
    })
  const facets = Object.fromEntries(
    frame.active.map((i) => {
      const state = needed(program.nodes[i])
      if (!Schema.isSchema(state.ref)) throw new Error("Missing state schema")
      const codec = Schema.toCodecJson(Schema.make<Schema.Codec<unknown, unknown>>(state.ref.ast))
      return [state.path, Schema.encodeUnknownSync(codec)(frame.data[i])]
    }),
  )
  return ReadModel.inspectStepRow(
    { chartName, instanceId },
    {
      event,
      seq,
      occurredAt: step.meta.receivedAt,
      trace: step.trace ?? [],
      provenance: { _tag: "ExternalAdmission", admissionId: JSON.stringify([chartName, instanceId, seq]) },
      snapshot: {
        _tag: frame._tag,
        seq,
        configuration: frame.configuration,
        facets,
        history: Object.keys(frame.history),
        timers: records(frame.timers),
        activities: records(frame.activities),
        children: records(frame.children),
      },
    },
    step,
  )
}

const program = compile(diary)
const birth = Kernel.boot(program, undefined, { instanceId: "witness", trace: true })
const beginEvent = Begin.make({ amount: 12 })
const begin = Kernel.step(
  program,
  birth.snapshot,
  { _tag: "Event", event: beginEvent },
  { trace: true, messageId: "begin-1", now: 10 },
)
const startRow = recorded(birth, { _tag: "Start" })
const beginRow = recorded(begin, beginEvent)
const target = { chartName: diary.name, instanceId: "witness" }
function inspect(selected: ReadModel.InspectStepRow, extras: Partial<ReadModel.InspectionInput> = {}) {
  return success(
    ReadModel.projectInspection({ model, selected, referenceTime: now, armingRows: [], ...extras }),
  )
}
function position(row: ReadModel.InspectStepRow, chart = model) {
  return success(
    ReadModel.projectMacrostepPosition({
      row,
      model: chart,
      selectedSeq: 2,
      retainedStartSeq: 1,
      coherentHeadSeq: 10,
    }),
  )
}

it.effect("compares array facets by content and preserves array order in a real change", () =>
  Effect.gen(function* () {
    const Touch = Schema.TaggedStruct("Touch", { items: Schema.Array(Schema.Json) })
    class Room extends State.Atomic<Room>()("Room", {
      count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
      items: Schema.Array(Schema.Json).pipe(
        Schema.withConstructorDefault(Effect.succeed([{ name: "A", sets: [[1, 2], []] }])),
      ),
    }) {
      static rules = Rules.of<typeof Room>()(this, ({ on }) => [
        on(Touch).update(Room, ({ state, event }) => ({ count: state.count + 1, items: event.items })),
      ])
    }
    const room = Statechart.make(Room, { accepts: [Touch] })
    yield* room.register()
    const client = (yield* room.client)(Statechart.id("room"))
    yield* client.start()
    const before = [{ sets: [[1, 2], []], name: "A" }]
    const after = [{ sets: [[2, 1], []], name: "A" }]
    yield* client.send.Touch({ items: before })
    yield* client.send.Touch({ items: after })
    const model = ReadModel.projectStatechart(room)
    const rows = (yield* client.timeline()).entries.map((row) =>
      ReadModel.inspectStepRow({ chartName: room.name, instanceId: client.id }, row),
    )
    const changes = (i: number) =>
      inspect(needed(rows[i]), { model, predecessor: needed(rows[i - 1]) }).views.step.result.dataChanges
    expect(changes(1)).toMatchObject([{ name: "count", before: 0, after: 1 }])
    expect(changes(2)).toMatchObject([
      { name: "count", before: 1, after: 2 },
      { name: "items", kind: "Changed", before, after },
    ])
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it("labels parallel facet changes with the shortest distinct placement suffix", () => {
  const Approve = Schema.TaggedStruct("Approve", {})
  const Review = Component.make(() => {
    const rules = Rules.of<typeof Review>()
    class Review extends State.Compound<Review>()("Review") {
      static states = States.make(() => [Waiting, Approved])
    }
    class Waiting extends State.Atomic<Waiting>()("Waiting") {
      static rules = rules(this, ({ on }) => [on(Approve, Approved, () => ({ reviewer: "Sam" }))])
    }
    class Approved extends State.Atomic<Approved>()("Approved", { reviewer: Schema.String }) {}
    return Review
  })
  class Board extends State.Compound<Board>()("Board") {
    static states = States.make(() => [Reviewing])
  }
  class Reviewing extends State.Parallel<Reviewing>()("Reviewing") {
    static states = States.make(() => [Security, Compliance])
  }
  class Security extends Review.as<Security>()("Security") {}
  class Compliance extends Review.as<Compliance>()("Compliance") {}
  const board = Statechart.make(Board, { accepts: [Approve] })
  const program = compile(board)
  const first = Kernel.boot(program, undefined, { instanceId: "board", trace: true })
  const event = Approve.make({})
  const second = Kernel.step(program, first.snapshot, { _tag: "Event", event }, { trace: true })
  const result = inspect(recorded(second, event), {
    model: ReadModel.projectStatechart(board),
    predecessor: recorded(first, { _tag: "Start" }),
  }).views.step.result
  expect(result.dataChanges).toMatchObject([
    { name: "Compliance.Approved.reviewer", kind: "Added", after: "Sam" },
    { name: "Security.Approved.reviewer", kind: "Added", after: "Sam" },
  ])
})

const ReleaseHold = Schema.TaggedStruct("ReleaseHold", {})
const Cancel = Schema.TaggedStruct("Cancel", {})
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = Rules.of<typeof Desk>()(this, ({ on }) => [on(ReleaseHold), on(Cancel)])
}
const desk = Statechart.make(Desk, { accepts: [ReleaseHold, Cancel] })

for (const trace of [false, true])
  it.effect(
    `tells commands from the engine's own events ${trace ? "with" : "without"} a trace, and offers none after the end`,
    () =>
      Effect.gen(function* () {
        yield* desk.register()
        const client = (yield* desk.client)(Statechart.id("desk"))
        yield* client.start()
        yield* client.send.ReleaseHold()
        yield* client.send.Cancel()
        yield* client.interrupt
        const model = ReadModel.projectStatechart(desk)
        const rows = (yield* client.timeline()).entries.map((row) =>
          ReadModel.inspectStepRow({ chartName: desk.name, instanceId: client.id }, row),
        )
        const views = rows.map((selected) =>
          success(ReadModel.projectInspection({ model, selected, referenceTime: now, armingRows: [] })),
        )
        expect(views.map(({ views }) => views.step.causeKind)).toEqual([
          { _tag: "External", tag: "Start" },
          { _tag: "External", tag: "ReleaseHold" },
          { _tag: "External", tag: "Cancel" },
          { _tag: "Interrupt", cancelled: false },
        ])
        expect(views.map(({ views }) => views.now.acceptedEvents.map((event) => event.tag))).toEqual([
          ["ReleaseHold", "Cancel"],
          ["ReleaseHold", "Cancel"],
          ["ReleaseHold", "Cancel"],
          [],
        ])
        const index = success(DiagramModel.buildSemanticIndex(model))
        expect(
          views.map(({ selected }) => success(DiagramModel.projectSelectedSignals(index, selected)).ended),
        ).toEqual([undefined, undefined, undefined, true])
      }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace }))),
  )

const Redrive = Schema.TaggedStruct("Redrive", {})
const ActivityRetry = Schema.TaggedStruct("ActivityRetry", {})
class Press extends State.Atomic<Press>()("Press") {
  static rules = Rules.of<typeof Press>()(this, ({ on }) => [on(Redrive), on(ActivityRetry)])
}
const press = Statechart.make(Press, { accepts: [Redrive, ActivityRetry] })

it.effect("shows commands whose names say that something runs again", () =>
  Effect.gen(function* () {
    yield* press.register()
    const client = (yield* press.client)(Statechart.id("press"))
    yield* client.start()
    yield* client.send.Redrive()
    yield* client.send.ActivityRetry()
    const chart = ReadModel.projectStatechart(press)
    const views = (yield* client.timeline()).entries.map((row) => inspect(row, { model: chart }).views)
    expect(views.map(({ step }) => [step.causeKind, step.retry])).toEqual(
      ["Start", "Redrive", "ActivityRetry"].map((tag) => [{ _tag: "External", tag }, Option.none()]),
    )
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it("tells an upgrade from a command that is called Migrate", () => {
  const upgrade = { _tag: "Migrate", migrationId: "next", sourceSeq: 1, epoch: "epoch" }
  const cause = (row: Partial<ReadModel.InspectStepRow>) =>
    position({ ...beginRow, event: upgrade, trace: [], ...row }).cause
  const migration = { _tag: "Migration", migrationId: "next" }
  const admissionId = JSON.stringify(["Migrate", "next", 1])
  const uncertain = { _tag: "Uncertain", tag: "Migrate" }
  // This chart has no such command. Other rules could have had one.
  expect(cause({})).toEqual(migration)
  expect(cause({ rules: null })).toEqual(uncertain)
  // An engine of your own can admit a command under any ID, also under this one.
  expect(cause({ rules: null, provenance: { _tag: "ExternalAdmission", admissionId } })).toEqual(uncertain)
  // No migration saves any of these.
  for (const event of [{ ...upgrade, sourceSeq: 7 }, { ...upgrade, epoch: 1 }, { _tag: "Migrate" }])
    expect(cause({ event, rules: null })).toEqual({ _tag: "External", tag: "Migrate" })
})

it("knows a step of the engine by a trace that starts without a command", () => {
  const step = { index: 0, exits: [], winners: [], entries: [] }
  for (const trigger of ["", "reconcile", "terminal", "w:9:Done:", "s:9:Done"]) {
    const row = { ...beginRow, rules: null, event: { _tag: "Timer" }, trace: [{ ...step, trigger }] }
    expect(position(row).cause).toEqual({ _tag: "Engine", event: "Timer" })
  }
})

it("takes no name from the numbers of a decision that ran under other rules", () => {
  const { effects, schedule } = inspect({ ...beginRow, rules: null }).selected
  expect(effects.map((effect) => effect.kind)).toEqual(["Emit", "Emit"])
  expect(effects).toMatchObject([
    { origin: { phase: "Exit", source: { statePath: "Idle" } } },
    { origin: { phase: "Transition", source: { statePath: "Idle" } } },
  ])
  // What the step saved by name is still there.
  const { started, armed } = inspect(beginRow).selected.schedule
  expect([started.length, armed.length]).not.toContain(0)
  expect(schedule.started.map(({ statePath, invokeId }) => [statePath, invokeId])).toEqual(
    started.map(({ statePath, invokeId }) => [statePath, invokeId]),
  )
  // A step does not save the name of the definition.
  for (const activity of schedule.started) expect(activity).not.toHaveProperty("src")
  expect(schedule.armed.map(({ statePath, timer }) => [statePath, timer])).toEqual(
    armed.map(({ statePath, timer }) => [statePath, timer]),
  )
})

it("shows the open families of the step, not those of a chart with other rules", () => {
  const families = (row: ReadModel.InspectStepRow) => inspect(row).views.now.mountedFamilies
  const extras = { site: "Active.Right.Armed.Extras", kind: "Timer" }
  expect(families(beginRow)).toEqual([{ ...extras, keys: [] }])
  expect(families({ ...beginRow, rules: null })).toEqual([])
  const [timer] = beginRow.snapshot.timers as readonly object[]
  const timers = ["a", "b"].map((key) => ({ ...timer, occurrence: "Extras", key }))
  // This one is of a state that the chart does not have.
  const guest = { ...timer, statePath: "Closed", occurrence: "Guests", key: "c" }
  const row = { ...beginRow, snapshot: { ...beginRow.snapshot, timers: [...timers, guest] } }
  expect(families({ ...row, rules: null })).toEqual([
    { ...extras, keys: ["a", "b"] },
    { site: "Closed.Guests", kind: "Timer", keys: ["c"] },
  ])
  // The state of this family is not active yet.
  expect(families(startRow)).toEqual([])
})

it("shows an empty family of the step, whatever stable ID its state has now", () => {
  const roster = (id: string) => {
    class Team extends State.Atomic<Team>()("Team") {
      static stableId = id
      static rules = Rules.of<typeof Team>()(this, ({ arm, on }) => [
        arm(Empty, () => []),
        on(Empty.MemberDone),
      ])
    }
    return Statechart.make(Team)
  }
  const born = Kernel.boot(compile(roster("then")), undefined, { instanceId: "one", trace: true })
  const row = recorded(born, { _tag: "Start" })
  for (const id of ["then", "now"])
    expect(
      inspect(row, { model: ReadModel.projectStatechart(roster(id)) }).views.now.mountedFamilies,
    ).toEqual([{ site: "Extras", kind: "Timer", keys: [] }])
})

it("indexes a chart once, however many rows are projected", () => {
  const model = ReadModel.projectStatechart(diary)
  const edge = needed(needed(model.root.children[2]).anatomy.transitions[0])
  const { identity } = edge
  let reads = 0
  Object.defineProperty(edge, "identity", {
    get() {
      reads++
      return identity
    },
  })
  position(beginRow, model)
  const once = reads
  expect(once).toBeGreaterThan(0)
  for (let i = 0; i < 49; i++) position(beginRow, model)
  expect(reads).toBe(once)
})

describe("Witness diary", () => {
  it("round-trips ordered anatomy, contracts, History and compiler addresses as pure JSON", () => {
    const document = ReadModel.exportStatechart(diary)
    const wire: unknown = JSON.parse(JSON.stringify(document))
    const historical = success(ReadModel.decodeStatechart(diary.name, wire))
    expect(historical).toEqual(model)
    expect(ReadModel.projectStatechart(diary.name, document)).toEqual(model)
    expect(historical.semanticOrder).toEqual(program.nodes.map((node) => node.path))
    expect(ReadModel.stateFactsInSemanticOrder(model).map((s) => s.identity.path)).toEqual(
      historical.semanticOrder,
    )
    expect(historical.root.identity.path).toBe("")
    expect(historical.root.anatomy.initialPaths).toEqual(["Idle"])
    expect(historical.root.anatomy.contracts?.facet.dialect).toBe("draft-2020-12")
    expect(JSON.stringify(historical.root.anatomy.contracts)).toContain("amount")
    expect(historical.root.anatomy.transitions[1]?.guard).toMatchObject({
      kind: "And",
      guards: [
        { kind: "Active", state: "Active" },
        { kind: "Inactive", state: "Active.Left.LeftDone" },
      ],
    })
    const active = needed(historical.root.children[1])
    expect(active.children.map((child) => [child.identity.id, child.containmentRole])).toEqual([
      ["Left", "Region"],
      ["Right", "Region"],
      ["Last", "State"],
    ])
    const bookmark = needed(active.children[2])
    expect(bookmark.anatomy.contracts).toBeUndefined()
    expect(bookmark.anatomy.history).toBe("Deep")
    expect(bookmark.anatomy.transitions).toMatchObject([
      {
        identity: { traceId: "Active.Last#0", documentPosition: 0, family: "HistoryDefault" },
        targets: [{ path: "Active.Left.Working" }],
        actions: [{ kind: "Emit", event: "Notice" }],
      },
    ])
    const left = needed(active.children[0])
    expect(left.children[0]?.anatomy.activitySites).toMatchObject([
      { src: "VisibleWork", retryRef: "WorkRetry" },
    ])
    expect(left.children[2]?.anatomy.contracts?.error?.schema).toMatchObject({ type: "string" })
    expect(Option.getOrThrow(ReadModel.findElement(historical, "Idle#0"))).toMatchObject({
      targets: [
        { path: "Active.Left.Working", documentOrder: 0 },
        { path: "Active.Right.Armed", documentOrder: 1 },
      ],
    })
    expect(Option.isSome(ReadModel.findElement(historical, ""))).toBe(true)
    expect(Option.isNone(ReadModel.findElement(historical, "Missing"))).toBe(true)
    expect(TransitionLabel.make(historical)("done.timer.Active.Right.Armed.VisibleTick")).toBe(
      "VisibleTick.Done",
    )
    expect(ReadModel.decodeStatechart("Other", wire)).toMatchObject({
      failure: { reason: "IdentityMismatch" },
    })
    expect(ReadModel.decodeStatechart(diary.name, { ...document, formatVersion: 100 })).toMatchObject({
      failure: { reason: "InvalidDocument" },
    })
  })

  it("shows the original command, action phases, data changes and mounted empty family", () => {
    const { selected, views } = inspect(beginRow, { predecessor: startRow })
    expect(selected.event.event).toEqual(beginEvent)
    expect(selected.event.messageId).toBe("begin-1")
    expect(selected.effects).toMatchObject([
      {
        kind: "Emit",
        ref: "Notice",
        hasPayload: false,
        origin: { phase: "Exit", source: { statePath: "Idle" } },
      },
      {
        kind: "Emit",
        ref: "Checked",
        hasPayload: true,
        origin: { phase: "Transition", source: { statePath: "Idle" } },
      },
    ])
    expect(JSON.stringify(selected.effects)).not.toContain("private payload")
    expect(views.step.microsteps[0]?.effects).toEqual(selected.effects)
    expect(views.step.microsteps[0]?.transitions[0]?.actions.map((a) => a.kind)).toEqual(["Update", "Emit"])
    expect(views.step.result.dataChanges).toContainEqual(
      expect.objectContaining({ name: "amount", kind: "Changed", before: 0, after: 12 }),
    )
    expect(views.step.result.predecessorAvailable).toBe(true)
    expect(views.step.causeKind).toEqual({ _tag: "External", tag: "BeginDiary" })
    expect(views.now.activities[0]?.attempt).toEqual(Option.some(1))
    expect(views.now.configuration[0]?.children[0]?.children).toHaveLength(2)
    expect(views.now.mountedFamilies, "empty timer family disappeared").toMatchObject([
      { site: "Active.Right.Armed.Extras", kind: "Timer", keys: [] },
    ])
    expect(inspect(startRow).views.now.mountedFamilies).toEqual([])
    expect(views.json.value).toEqual(JSON.parse(JSON.stringify(beginRow.snapshot)))
    expect(views.json.value).toEqual(selected.snapshot)
    expect(
      Schema.decodeSync(ReadModel.InspectorViews)(Schema.encodeSync(ReadModel.InspectorViews)(views)),
    ).toEqual(views)
    expect(
      Schema.decodeSync(ReadModel.SelectedMacrostep)(
        Schema.encodeSync(ReadModel.SelectedMacrostep)(selected),
      ),
    ).toEqual(selected)
    expect(position(beginRow)).toMatchObject({
      oneBasedPosition: 2,
      setSize: 10,
      isSelected: true,
      isLiveHead: false,
      outcome: {
        _tag: "MovedMultiRegion",
        regionCount: 2,
        regionSummaries: [
          { region: "Active.Left", targetLeaf: "Active.Left.Working" },
          { region: "Active.Right", targetLeaf: "Active.Right.Armed" },
        ],
      },
    })
  })

  it.effect(
    "commits a modeled failure, timer firing and parallel completion on a deterministic clock",
    () =>
      Effect.gen(function* () {
        const sim = yield* Simulator.make(diary, {
          name: "witness",
          timers: { VisibleTick: 100, ExtraTick: 500 },
        })
        const running = success(sim.send(beginEvent))
        const nudged = success(running.send(Nudge.make({})))
        const failed = success(nudged.reject(Work, Cause.fail("declined")))
        const finished = success(failed.advance(100))
        const rows = finished.trace.flatMap((entry) =>
          entry.step?.committed
            ? [
                recorded(
                  entry.step,
                  entry.event ?? {
                    _tag: entry.op === "make" ? "Start" : entry.op === "reject" ? "Outcome" : "Timer",
                  },
                ),
              ]
            : [],
        )
        const first = needed(rows[1]),
          second = needed(rows[2]),
          error = needed(rows[3]),
          elapsed = needed(rows[4])
        expect(rows).toHaveLength(5)
        expect(inspect(second, { predecessor: first }).views.step.result.dataChanges).toMatchObject([
          { name: "Armed.count", before: 0, after: 1 },
        ])
        expect(position(second).outcome._tag).toBe("Stayed")
        expect(inspect(error).views.step.causeKind).toMatchObject({
          _tag: "InvokeError",
          invokeId: "Active.Left.Working.VisibleWork",
        })
        // The trace decides, whatever a host calls the event.
        expect(inspect({ ...error, event: { _tag: "reject" } }).views.step.causeKind).toEqual(
          inspect(error).views.step.causeKind,
        )
        expect(inspect(error).views.step.retry).toMatchObject({
          value: { attempt: 1, verdict: "exhausted" },
        })
        // The work that failed is only a number in the trace and in the plan.
        const foreign = inspect({ ...error, rules: null }).selected
        expect(foreign.retry).toEqual(Option.none())
        expect(foreign.schedule.stoppedActivityKeys).toEqual([])
        expect(inspect(error).selected.schedule.stoppedActivityKeys).toHaveLength(1)
        expect(inspect(error).selected.configuration).toContain("Active.Left.LeftError")
        expect(inspect(elapsed).views.step.causeKind).toEqual({
          _tag: "Timer",
          timerId: "Active.Right.Armed.VisibleTick",
        })
        expect(inspect(elapsed).selected.configuration).toEqual(["", "Idle"])
        expect(inspect(elapsed).selected.microsteps.map((m) => m.event)).toEqual([
          "done.timer.Active.Right.Armed.VisibleTick",
          "done.state.Active",
          "PrivateVerified",
        ])
        const status = inspect(first, { coherentHead: { ...elapsed, ...target }, armingRows: [first] })
        expect(status.views.now.timers[0]).toMatchObject({
          armingRowRetained: true,
          remainingMillis: Option.none(),
        })
        const temporal = success(
          ReadModel.projectTemporalIndex({ model, rows, retainedStartSeq: 1, coherentHeadSeq: 5 }),
        )
        expect(temporal.states.Idle).toMatchObject({ latestSeq: 5, count: 2 })
        expect(temporal.transitions["Idle#0"]).toMatchObject({ latestSeq: 2, count: 1 })
      }),
  )
})

describe("Historical joins", () => {
  const First = Schema.TaggedStruct("First", {})
  const Second = Schema.TaggedStruct("Second", {})
  const Captured = Schema.TaggedStruct("Captured", {})
  const previousRules = Rules.of<typeof Previous>()
  class Previous extends State.Atomic<Previous>()("Revision") {
    static rules = previousRules(this, ({ on }) => [on(First).emit(Captured), on(Second)])
  }
  const todayRules = Rules.of<typeof Today>()
  class Today extends State.Atomic<Today>()("Revision") {
    static rules = todayRules(this, ({ on }) => [on(Second), on(First).emit(Captured)])
  }
  const previous = Statechart.make(Previous, { accepts: [First, Second] })
  const today = Statechart.make(Today, { accepts: [First, Second] })
  const portable = ReadModel.exportStatechart(previous)

  it.effect("reads a real memory timeline using the retained revision after reordering", () =>
    Effect.gen(function* () {
      yield* previous.register()
      const engine = yield* StatechartEngine.StatechartEngine
      yield* engine.send(previous.name, "revision", First.make({}))
      const timeline = yield* engine.timeline(previous.name, "revision")
      const row: Engine.Row = needed(timeline.entries[1])
      expect(row.seq).toBe(2)
      const historical = ReadModel.projectStatechart(previous.name, portable)
      const { views } = inspect(row, { model: historical, predecessor: timeline.entries[0] })
      expect(views.step.microsteps[0]?.transitions[0]?.actions).toMatchObject([
        { kind: "Emit", event: "Captured" },
      ])
      expect(views.identity).toMatchObject({ chartName: "Revision", instanceId: "revision", seq: 2 })
      const wrong = inspect(row, { model: ReadModel.projectStatechart(today) })
      expect(wrong.selected.matchesChart).toBe(false)
      expect(wrong.views.step.microsteps[0]?.transitions).toEqual([])
    }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
  )

  it("names no transition for a missing winner wherever a step is joined", () => {
    const stale = {
      ...beginRow,
      trace: [{ ...needed(beginRow.trace[0]), winners: [{ source: 1, position: 77 }] }],
    }
    expect(
      ReadModel.projectSelectedMacrostep(stale, model),
      "missing winner matched the chart",
    ).toMatchObject({
      success: { matchesChart: false, microsteps: [{ transitions: [] }] },
    })
    expect(inspect(stale).views.step.candidates).toEqual([])
    expect(ReadModel.projectStepCandidates(stale, model)).toMatchObject({
      failure: { _tag: "ReadModelProjectionError", reason: "ChartMismatch", seq: 2 },
    })
    expect(position(stale).outcome._tag).toBe("MovedMultiRegion")
    const temporal = success(
      ReadModel.projectTemporalIndex({ model, rows: [stale], retainedStartSeq: 2, coherentHeadSeq: 2 }),
    )
    expect(temporal.transitions).toEqual({})
    expect(temporal.states.Active?.count).toBe(1)
    expect(
      ReadModel.projectSelectedMacrostep(
        { ...beginRow, snapshot: { ...beginRow.snapshot, seq: 500 } },
        model,
      ),
    ).toMatchObject({ failure: { reason: "InvalidRecord" } })
    expect(
      ReadModel.projectSelectedMacrostep(
        { ...beginRow, snapshot: { ...beginRow.snapshot, configuration: ["NotInThisRevision"] } },
        model,
      ),
    ).toMatchObject({ failure: { reason: "UnknownState" } })
  })

  it("never joins a data diff to a skipped or foreign predecessor", () => {
    const foreign = recorded(Kernel.boot(program, undefined, { trace: true, instanceId: "other" }), {
      _tag: "Start",
    })
    for (const predecessor of [undefined, foreign, beginRow]) {
      const { result } = inspect(beginRow, { predecessor }).views.step
      expect(result.dataChanges).toEqual([])
      expect(result.predecessorAvailable).toBe(false)
    }
  })

  it("lists only public event selectors without private, defect or member channels", () => {
    for (const [row, expected] of [
      [startRow, ["Pause", "BeginDiary"]],
      [beginRow, ["Pause", "NudgeRight"]],
    ] satisfies Array<[ReadModel.InspectStepRow, string[]]>) {
      const selection = success(ReadModel.projectSelectedMacrostep(row, model))
      expect(
        ReadModel.projectAcceptedEvents(model, selection.configuration).map((e) => e.tag),
        "event selectors exposed a private channel",
      ).toEqual(expected)
      expect(ReadModel.projectAcceptedEventTags(diary, selection.configuration)).toEqual(expected)
    }
    const candidates = success(ReadModel.projectStepCandidates(beginRow, model))
    expect(candidates).toMatchObject([
      { sourcePath: "Idle", selected: true, identity: { traceId: "Idle#0" } },
    ])
    expect(candidates[0]).not.toHaveProperty("verdict")
    const live = ReadModel.projectStatechart(geometryChart)
    expect(live).toEqual(geometryModel)
    expect(ReadModel.projectAcceptedEventTags(geometryChart, ["", "Idle"])).toEqual(["Start", "Stay"])
  })

  it("validates the entire retained window and counts repeated visits once per committed step", () => {
    const Repeat = Schema.TaggedStruct("Repeat", {})
    const Flip = Schema.TaggedStruct("Flip", {})
    const Back = Schema.TaggedStruct("Back", {})
    const own = Rules.of<typeof Lamp>()
    class Lamp extends State.Compound<Lamp>()("Lamp") {
      static states = States.make(() => [Off, On])
      static rules = own(this, ({ on }) => [on(Repeat).raise(Flip).raise(Back).raise(Flip)])
    }
    class Off extends State.Atomic<Off>()("Off") {
      static rules = own(this, ({ on }) => [on(Flip, On)])
    }
    class On extends State.Atomic<On>()("On") {
      static rules = own(this, ({ on }) => [on(Back, Off)])
    }
    const lamp = Statechart.make(Lamp, { accepts: [Repeat] })
    const compiled = compile(lamp)
    const born = Kernel.boot(compiled, undefined, { instanceId: "witness", trace: true })
    const repeat = Repeat.make({})
    const twice = Kernel.step(
      compiled,
      born.snapshot,
      { _tag: "Event", event: repeat },
      { trace: true, messageId: "repeat-1", now: 10 },
    )
    const temporal = success(
      ReadModel.projectTemporalIndex({
        model: ReadModel.projectStatechart(lamp),
        rows: [recorded(born, { _tag: "Start" }), recorded(twice, repeat)],
        retainedStartSeq: 1,
        coherentHeadSeq: 2,
      }),
    )
    expect(twice.trace).toHaveLength(4)
    expect(temporal.states.On).toMatchObject({ count: 1, latestSeq: 2 })
    expect(temporal.transitions["Off#0"]).toMatchObject({ count: 1, latestSeq: 2 })
    for (const rows of [[beginRow, startRow], [startRow, startRow], [beginRow], []]) {
      expect(
        ReadModel.projectTemporalIndex({ model, rows, retainedStartSeq: 1, coherentHeadSeq: 2 }),
      ).toMatchObject({ failure: { reason: "InvalidWindow" } })
    }
    for (const retainedStartSeq of [-1, 2, 1.5, NaN]) {
      expect(
        ReadModel.projectTemporalIndex({ model, rows: [startRow], retainedStartSeq, coherentHeadSeq: 1 }),
      ).toMatchObject({ failure: { reason: "InvalidWindow" } })
    }
  })
})

describe("Activation and head coherence", () => {
  const snapshot = success(ReadModel.projectSelectedMacrostep(beginRow, model)).snapshot
  const original = needed(snapshot.timers[0])
  const deadline = { ...original, deadline: 150 }
  const head = {
    ...target,
    seq: 3,
    status: "parked" as const,
    snapshot: { ...snapshot, seq: 3, timers: [deadline] },
  }
  it("requires an equal or newer matching activation and clamps elapsed countdowns to zero", () => {
    const countdown = (h: ReadModel.InspectHeadRow | undefined, time = 100) =>
      inspect(beginRow, {
        coherentHead: h,
        referenceTime: DateTime.makeUnsafe(time),
        armingRows: [beginRow],
      }).views.now
    expect(countdown(head).timers[0]).toMatchObject({
      armingRowRetained: true,
      remainingMillis: Option.some(50),
    })
    expect(countdown(head).coherentHeadStorageStatus).toBe("parked")
    expect(countdown(head, 200).timers[0]?.remainingMillis).toEqual(Option.some(0))
    expect(inspect(beginRow, { coherentHead: head }).views.now.timers[0]).toMatchObject({
      armingRowRetained: false,
      remainingMillis: Option.some(150),
    })
    // An arming row this model cannot read is missing evidence, not a failure.
    const renamed = { ...beginRow.snapshot, configuration: ["", "Renamed"] }
    expect(
      inspect(beginRow, { armingRows: [{ ...beginRow, snapshot: renamed }] }).views.now.timers[0],
    ).toMatchObject({ armingRowRetained: false })
    for (const candidate of [
      undefined,
      { ...head, instanceId: "foreign" },
      { ...head, chartName: "other" },
      { ...head, seq: 1 },
    ]) {
      const view = countdown(candidate)
      expect(view.coherentHeadStorageStatus).toBeUndefined()
      expect(view.timers[0]?.remainingMillis).toEqual(Option.none())
    }
    for (const mismatch of [
      { ...deadline, ref: "replacement" },
      { ...deadline, key: "" },
      { ...deadline, position: { ...deadline.position, microstep: 5 } },
      { ...deadline, position: { ...deadline.position, ordinal: 32 } },
      { ...deadline, position: { ...deadline.position, revision: 3 } },
      { ...deadline, status: "Settled" },
    ]) {
      expect(
        countdown({ ...head, snapshot: { ...head.snapshot, timers: [mismatch] } }).timers[0]
          ?.remainingMillis,
      ).toEqual(Option.none())
    }
  })
  it("compares even an empty member key and keeps unmatched cancellation evidence", () => {
    const member = { ...deadline, occurrence: "Extras", key: "" }
    const selected = {
      ...beginRow,
      snapshot: { ...snapshot, timers: [member] },
      schedule: new ReadModel.ScheduleFact({
        armed: [],
        started: [],
        canceledTimerKeys: ["timer//unknown/"],
        stoppedActivityKeys: [],
      }),
    }
    const coherentHead = { ...head, snapshot: { ...head.snapshot, timers: [member] } }
    const aligned = inspect(selected, { coherentHead, armingRows: [selected] })
    expect(aligned.views.now.timers[0]).toMatchObject({
      timer: { memberKey: "" },
      remainingMillis: Option.some(150),
    })
    expect(aligned.views.now.mountedFamilies[0]?.keys).toEqual([""])
    expect(aligned.views.step.schedule.canceledTimerKeys).toEqual(["timer//unknown/"])
    const replacement = { ...head, snapshot: { ...head.snapshot, timers: [{ ...member, key: "another" }] } }
    expect(inspect(selected, { coherentHead: replacement }).views.now.timers[0]?.remainingMillis).toEqual(
      Option.none(),
    )
  })
  it("accepts zero as a real position but never coerces a missing or non-integer position", () => {
    expect(ReadModel.timerOccurrenceFromKey("timer//RetryNamed/3")).toBe("RetryNamed")
    expect(ReadModel.timerOccurrenceFromKey("timer/Active.Left/Tick/0")).toBe("Tick")
    for (const key of [
      "timer//Tick/",
      "timer//Tick/ ",
      "timer//Tick/1.0",
      "timer//Tick/-1",
      "timer//Tick/Infinity",
      "timer//Tick/2/3",
      "timer///2",
      "timer//Tick/99999999999999999",
      "activity//Tick/2",
    ]) {
      expect(ReadModel.timerOccurrenceFromKey(key), "invalid timer key resolved").toBeUndefined()
    }
  })
})

describe("StatechartInspect rows", () => {
  const mount = needed(program.mounts.find((m) => m.name === "Extras"))
  const active = needed(program.nodes.find((n) => n.path === "Active.Right.Armed"))
  const single = needed(program.mounts.find((m) => m.name === "VisibleTick"))
  const states = Object.fromEntries(
    begin.snapshot.active.map((i) => [needed(program.nodes[i]).id, begin.snapshot.data[i]]),
  )
  const stored = {
    ref: "single",
    attempt: 1,
    status: "Running",
    revision: 2,
    microstep: 1,
    ordinal: 0,
    deadline: 175,
  }
  const wire = {
    version: 1,
    states,
    history: {},
    providers: {},
    ancestors: [],
    delegations: {},
    depth: 0,
    status: "Running",
    work: { [mount.id]: { token: "cohort" }, [single.id]: { token: "one", single: stored } },
  }
  const head = {
    chartName: diary.name,
    instanceId: "witness",
    seq: 3,
    status: "running" as const,
    head: Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject))(JSON.stringify(wire)),
  }
  function member(key: string, ref: string) {
    return {
      mountId: mount.id,
      memberKey: key,
      member: { ...stored, key, ref },
    }
  }
  const members = [member("", "replacement"), member("__proto__", "added")]
  const fields = [
    { path: ["states", active.id, "count"], value: 5 },
    { path: ["work", single.id, "single", "deadline"], value: 100 },
  ]
  function storedStep(row: ReadModel.InspectStepRow, seq: number) {
    return {
      chartName: diary.name,
      instanceId: "witness",
      seq,
      occurredAt: DateTime.makeUnsafe(seq * 10),
      event: Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject))(JSON.stringify(row.event)),
      provenance: { _tag: "ExternalAdmission" as const, admissionId: "opaque" },
      trace: row.trace,
      undo: {
        fields,
        removed: [{ mountId: mount.id, memberKey: "__proto__" }],
        replaced: [],
        changed: [{ mountId: mount.id, memberKey: "", fields: [{ path: ["ref"], value: "original" }] }],
      },
    }
  }
  const first = storedStep(beginRow, 2)
  const last = storedStep(
    recorded(
      Kernel.step(program, begin.snapshot, { _tag: "Event", event: Nudge.make({}) }, { trace: true }),
      Nudge.make({}),
    ),
    3,
  )
  it("rewinds states and member deltas without mutating a later retained snapshot", () => {
    const rows = success(ReadModel.inspectSteps({ model, head, members, steps: [first, last] }))
    expect(members[0]?.member.ref).toBe("replacement")
    expect(JSON.stringify(head.head)).toEqual(JSON.stringify(wire))
    expect(rows.map((r) => r.seq)).toEqual([2, 3])
    // A stored trace keeps the branch of a match when it is decoded.
    const branched = [{ ...needed(beginRow.trace[0]), winners: [{ source: 1, position: 0, branch: 1 }] }]
    const steps = [{ ...first, trace: branched }, last]
    expect(success(ReadModel.inspectSteps({ model, head, members, steps }))[0]?.trace).toEqual(branched)
    const older = needed(rows[0]),
      newer = needed(rows[1])
    const earlier = inspect(older, { coherentHead: { ...head, members } })
    const latest = inspect(newer, { predecessor: older, coherentHead: { ...head, members } })
    expect(earlier.views.now.mountedFamilies[0]?.keys).toEqual([""])
    expect(latest.views.now.mountedFamilies[0]?.keys).toEqual(["", "__proto__"])
    expect(latest.views.step.result.dataChanges).toMatchObject([
      { name: "Armed.count", before: 5, after: 0 },
    ])
    expect(earlier.views.now.timers.map((t) => t.remainingMillis)).toEqual([
      Option.some(175),
      Option.none(),
    ])
    expect(earlier.selected.snapshot.timers[0]?.deadline).toBe(100)
    expect(latest.selected.snapshot.timers[0]?.deadline).toBe(175)
  })
  it("keeps retained replacements intact when an earlier step edits a descendant", () => {
    const replacement = { ...stored, deadline: 150 }
    const steps = [
      first,
      { ...last, undo: { ...last.undo, removed: [], changed: [] } },
      {
        ...last,
        seq: 4,
        undo: { ...last.undo, fields: [{ path: ["work", single.id, "single"], value: replacement }] },
      },
    ]
    const before = structuredClone(steps.map((step) => step.undo))
    const project = () =>
      success(ReadModel.inspectSteps({ model, head: { ...head, seq: 4 }, members, steps }))
    const rows = project()
    expect(rows.map((row) => inspect(row).selected.snapshot.timers[0]?.deadline)).toEqual([100, 150, 175])
    expect(steps.map((step) => step.undo)).toEqual(before)
    expect(project()).toEqual(rows)
  })
  it("refuses gaps, mismatched storage identities and broken reverse records", () => {
    const cases = [
      [first],
      [first, first],
      [last, last],
      [first, { ...last, instanceId: "wrong" }],
      [first, { ...last, undo: [] as const }],
      [
        first,
        {
          ...last,
          undo: {
            fields: [{ path: ["missing", "child"] }],
            removed: [],
            replaced: [],
            changed: [],
          },
        },
      ],
      [{ ...last, trace: [{ ...needed(last.trace[0]), index: -1 }] }],
    ]
    for (const steps of cases)
      expect(ReadModel.inspectSteps({ model, head, members, steps })).toMatchObject({
        failure: { _tag: "ReadModelProjectionError" },
      })
    expect(
      ReadModel.inspectSteps({
        model,
        head,
        members: [...members, member("", "duplicate")],
        steps: [last],
      }),
    ).toMatchObject({ failure: { reason: "InvalidRecord" } })
  })
})

describe("Resource inspection", () => {
  const pool = Resource.make("Pool", { key: Schema.String, resource: Schema.String })
  const work = needed(begin.snapshot.activities[0])
  const grant = { id: "grant-1", arming: work.ref, attempt: 1 }
  const request: ResourceProtocol.Request = {
    id: grant.id,
    owner: work.ref,
    path: [],
    key: "key",
    keyId: "key",
    permits: 1,
    contention: "Wait",
    serviceClass: "Normal",
  }
  function provider(policy: ResourceScheduling.Discipline): ResourceProtocol.Provider {
    let ledger = ResourceScheduling.empty(0, false, policy, ["Urgent", "Normal"])
    for (const entry of [
      request,
      { ...request, id: "grant-2", owner: "other", serviceClass: "Urgent" },
      { ...request, id: "grant-3", owner: "third", serviceClass: "Urgent" },
    ]) {
      ledger = ResourceScheduling.acquire(ledger, entry).ledger
    }
    return {
      ...target,
      ledger,
      id: "pool",
      mount: 0,
      resource: pool.source,
      profile: "private profile",
      open: true,
      owners: {},
      retention: {},
    }
  }
  function inspectLedger(p: ResourceProtocol.Provider) {
    return inspect(beginRow, {
      coherentHead: { ...target, seq: 2, snapshot: beginRow.snapshot, status: "running", providers: [p] },
    }).views.now
  }
  it("projects priority fences and exact virtual finishes from a coherent head only", () => {
    const { Discipline } = ResourceScheduling
    const bounded = provider(Discipline.boundedPriority({ maximumOvertakes: 1 }))
    expect(inspectLedger(bounded).resourceAdmissions.map((r) => r.queuePosition)).toEqual([
      Option.some(2),
      Option.some(1),
      Option.some(3),
    ])
    expect(inspectLedger({ ...bounded, instanceId: "other" }).resourceAdmissions).toEqual([])
    const fair = provider(Discipline.weightedFair({ weights: { Urgent: 3, Normal: 2 } }))
    let { ledger } = fair
    for (const [i, serviceClass] of ["Normal", "Normal", "Urgent"].entries())
      ledger = ResourceScheduling.acquire(ledger, {
        ...request,
        id: "grant-" + (i + 4),
        owner: "more",
        serviceClass,
      }).ledger
    const weighted = inspectLedger({ ...fair, ledger })
    expect(weighted.resourceAdmissions[0]).toMatchObject({
      queueDepth: 6,
      orderingReason: "VirtualFinish",
      request: { finish: [1n, 2n] },
    })
    // The last urgent request ties the third normal one and loses on arrival order.
    expect(weighted.resourceAdmissions.map((r) => Option.getOrNull(r.queuePosition))).toEqual([
      1, 2, 4, 3, 5, 6,
    ])
    const encoded = Schema.encodeSync(ReadModel.NowView)(weighted)
    expect(encoded.resourceAdmissions[0]?.request.finish).toEqual(["1", "2"])
    expect(Schema.decodeSync(ReadModel.NowView)(encoded)).toEqual(weighted)
  })

  it("keeps claims, grants, disposition, authority and cleanup without provider or preparation material", () => {
    const p = provider(ResourceScheduling.Discipline.strictPriority)
    const operation = {
      key: "visible key",
      path: ["revision"],
      provider: p.id,
      owner: work.ref,
      grant,
      profile: undefined,
    }
    const claim = { ...request, path: ["input"], provider: p.id, grant }
    const output = { provider: p.id, key: "prepared key", path: ["output"], material: "secret material" }
    const owner = { ...target, ref: work.ref, attempt: 1, mount: work.mount }
    const scope = { provider: p.id, owner: work.ref, attempt: 1 }
    const plan: Decision["plan"] = [
      {
        _tag: "Start",
        member: {
          ...work,
          input: "private input",
          claims: [claim],
          publications: [output],
          bindings: { pool: { provider: p.id } },
        },
      },
      { _tag: "Release", provider: p, acquisition: { ...operation, permits: 1 }, disposition: "Succeeded" },
      { _tag: "Settle", provider: p, operation: { ...operation, _tag: "Publish", order: 1 } },
      { _tag: "Wake", target: owner, refusal: "Closed" },
      {
        _tag: "Expiry",
        provider: p,
        retention: { key: "visible key", keyId: "visible", generation: "v1", detached: true },
      },
    ]
    const resourcePlans = [
      new ReadModel.ResourceAbandonFact({ scope }),
      new ReadModel.ResourceAuthorityCleanupFact({ scope, authorization: 2 }),
    ]
    const { selected } = inspect({ ...beginRow, plan, resourcePlans })
    expect(selected.effects.map((f) => f.kind)).toEqual([
      "ResourceAcquire",
      "ResourcePrepared",
      "ResourceAuthorityRequest",
      "ResourceGrantRelease",
      "ResourceDisposition",
      "ResourceDecision",
      "ResourceExpiry",
      "ResourceAbandon",
      "ResourceAuthorityCleanup",
    ])
    expect(selected.effects[3]).toMatchObject({ grant, reason: "Succeeded" })
    expect(selected.effects[5]).toMatchObject({ decision: { target: owner, refusal: "Closed" } })
    for (const secret of ["private profile", "secret material", "private input"]) {
      expect(JSON.stringify(selected.effects)).not.toContain(secret)
    }
    expect(JSON.stringify(selected.effects)).toContain("prepared key")
  })
})

describe("Evidence from a different chart", () => {
  const Credit = Schema.TaggedStruct("Credit", {})
  const Debit = Schema.TaggedStruct("Debit", {})
  const Audit = Schema.TaggedStruct("Audit", {})
  const Bank = Namespace.make("Bank", [Credit, Debit])

  it("requires the saved tag even when this version sends it to orElse", () => {
    function ledger(edited: boolean) {
      const rules = Rules.of<typeof Ledger>()
      class Ledger extends State.Atomic<Ledger>()("Ledger") {
        static rules = rules(this, ({ on }) => [
          on([Bank.Credit, Bank.Debit], ({ match }) =>
            edited ? match.tag("Debit", (then) => then.emit(Audit)).orElse() : match.tag("Credit").orElse(),
          ),
        ])
      }
      return Statechart.make(Ledger, { accepts: [Bank.Credit, Bank.Debit] })
    }
    const chart = ledger(false)
    const compiled = compile(chart)
    const born = Kernel.boot(compiled, undefined, { instanceId: "bank", trace: true })
    const step = Kernel.step(
      compiled,
      born.snapshot,
      { _tag: "Event", event: Credit.make({}), address: "Bank/Credit" },
      { trace: true },
    )
    const row = recorded(step, { _tag: "Bank/Credit" })
    expect(inspect(row, { model: ReadModel.projectStatechart(chart) }).selected.matchesChart).toBe(true)
    const other = inspect(row, { model: ReadModel.projectStatechart(ledger(true)) })
    expect(other.selected.matchesChart).toBe(false)
    expect(other.views.step.microsteps[0]?.transitions).toEqual([])
  })

  it("reads the tags before and inside the branch that ran", () => {
    function ledger(version: "tag" | "earlier" | "both" | "changed") {
      const rules = Rules.of<typeof Ledger>()
      class Ledger extends State.Atomic<Ledger>()("Ledger") {
        static rules = rules(this, ({ on }) => [
          on([Credit, Debit], ({ match }) => {
            if (version === "tag") return match.tag("Debit").orElse()
            if (version === "earlier") return match.tag("Credit").orElse((then) => then.emit(Audit))
            return match.tag(version === "both" ? "Credit" : "Debit", (then) => then.emit(Audit)).orElse()
          }),
        ])
      }
      return Statechart.make(Ledger, { accepts: [Credit, Debit] })
    }
    const event = Credit.make({})
    for (const [saved, edited, branch] of [
      // The edited chart gives Credit to the first branch, so orElse cannot have run.
      ["tag", "earlier", 1],
      // The first branch still emits Audit, but its tag no longer takes Credit.
      ["both", "changed", 0],
    ] as const) {
      const chart = ledger(saved)
      const compiled = compile(chart)
      const born = Kernel.boot(compiled, undefined, { instanceId: "ledger", trace: true })
      const step = Kernel.step(compiled, born.snapshot, { _tag: "Event", event }, { trace: true })
      expect(step.trace?.[0]?.winners).toEqual([{ source: 0, position: 0, branch }])
      const row = recorded(step, event)
      expect(inspect(row, { model: ReadModel.projectStatechart(chart) }).selected.matchesChart).toBe(true)
      const other = inspect(row, { model: ReadModel.projectStatechart(ledger(edited)) })
      expect(other.selected.matchesChart).toBe(false)
    }
  })

  describe("a step that escalated", () => {
    const Read = Activity.make("Read", { error: Schema.String, success: Schema.Never })
    const Self = Statechart.contract({
      name: "Tower",
      recursive: { maximumDepth: 0 },
      output: Schema.Never,
      error: Schema.Never,
    })
    const failed = (chart: Statechart.AnyStatechart) =>
      Effect.map(Simulator.make(chart), (start) => {
        const step = needed(success(start.reject(Read, Cause.fail("offline"))).trace.at(-1)?.step)
        expect(step.snapshot._tag).toBe("Escalated")
        return { step, row: recorded(step, { _tag: "Error" }) }
      })

    it.effect("cannot come from rules that stay", () =>
      Effect.gen(function* () {
        function peers(edited: boolean) {
          const rules = Rules.of<typeof Peers>()
          class Peers extends State.Parallel<Peers>()("Peers") {
            static states = States.make(() => [First, Second, Third])
            static rules = rules(this, ({ invoke }) => [invoke(Read)])
          }
          class First extends State.Atomic<First>()("First") {
            static rules = rules(this, ({ on }) => [on(Read.Error).emit(Audit)])
          }
          class Second extends State.Atomic<Second>()("Second") {
            static rules = rules(this, ({ on }) => [
              on(Read.Error, ({ match }) =>
                match.when(() => false).orElse((then) => (edited ? then.emit(Audit) : then.escalate())),
              ),
            ])
          }
          class Third extends State.Atomic<Third>()("Third") {
            static rules = rules(this, ({ on }) => [edited ? on(Read.Error) : on(Read.Error).escalate()])
          }
          return Statechart.make(Peers)
        }
        const { step, row } = yield* failed(peers(false))
        expect(step.trace?.[0]?.winners).toEqual([
          { source: 2, position: 0, branch: 1 },
          { source: 3, position: 0 },
        ])
        const own = inspect(row, { model: ReadModel.projectStatechart(peers(false)) })
        expect(own.selected.matchesChart).toBe(true)
        const other = inspect(row, { model: ReadModel.projectStatechart(peers(true)) })
        expect(other.selected.matchesChart).toBe(false)
        expect(other.views.step.microsteps[0]?.transitions).toEqual([])
      }),
    )

    it.effect("can come from a child that is refused where a rule led", () =>
      Effect.gen(function* () {
        const rules = Rules.of<typeof Tower>()
        class Tower extends State.Compound<Tower>()("Tower") {
          static states = States.make(() => [Reading, Climbing])
        }
        class Reading extends State.Atomic<Reading>()("Reading") {
          static rules = rules(this, ({ invoke, on }) => [invoke(Read), on(Read.Error, Climbing)])
        }
        class Climbing extends State.Atomic<Climbing>()("Climbing") {
          static rules = rules(this, ({ spawn }) => [spawn(Self)])
        }
        const chart = Self.make(Tower)
        const { step, row } = yield* failed(chart)
        expect(step.trace?.map(({ winners }) => winners.length)).toEqual([1, 0])
        const { selected } = inspect(row, { model: ReadModel.projectStatechart(chart) })
        expect(selected.matchesChart).toBe(true)
        expect(selected.microsteps[0]?.transitions).toEqual([{ traceId: "Reading#1" }])
      }),
    )
  })

  it("offers no candidates for a step without a trace", () => {
    const rules = Rules.of<typeof Ledger>()
    class Ledger extends State.Atomic<Ledger>()("Ledger") {
      static rules = rules(this, ({ on }) => [
        on([Credit, Debit], ({ match }) => match.tag("Debit").orElse()),
      ])
    }
    const chart = Statechart.make(Ledger, { accepts: [Credit, Debit] })
    const compiled = compile(chart)
    const born = Kernel.boot(compiled, undefined, { instanceId: "ledger" })
    const event = Credit.make({})
    // The rule still listens in the state that was saved, but nothing says what it chose.
    const row = recorded(Kernel.step(compiled, born.snapshot, { _tag: "Event", event }), event)
    expect(row.trace).toEqual([])
    const edges = ReadModel.projectStatechart(chart)
    expect(success(ReadModel.projectStepCandidates(row, edges))).toEqual([])
    const { selected, views } = inspect(row, { model: edges })
    expect(selected.matchesChart).toBe(true)
    expect(views.step.candidates).toEqual([])
  })

  it("uses an exact predecessor to catch renumbered exits", () => {
    const rules = Rules.of<typeof Desk>()
    class Desk extends State.Compound<Desk>()("Desk") {
      static states = States.make(() => [Draft, Other, Review])
    }
    class Changed extends State.Compound<Changed>()("Desk") {
      static states = States.make(() => [Other, Draft, Review])
    }
    class Draft extends State.Atomic<Draft>()("Draft") {
      static rules = rules(this, ({ on }) => [on(Credit, Review)])
    }
    class Other extends State.Atomic<Other>()("Other") {
      static rules = rules(this, ({ on }) => [on(Credit, Review).emit(Audit)])
    }
    class Review extends State.Atomic<Review>()("Review") {}
    const compiled = compile(Statechart.make(Desk, { accepts: [Credit] }))
    const born = Kernel.boot(compiled, undefined, { instanceId: "draft", trace: true })
    const event = Credit.make({})
    const step = Kernel.step(compiled, born.snapshot, { _tag: "Event", event }, { trace: true })
    const row = recorded(step, event)
    const predecessor = recorded(born, { _tag: "Start" })
    const bounds = { retainedStartSeq: 1, coherentHeadSeq: 2 }
    // A row without a trace, such as a migration's, still holds the states that were saved.
    const untraced = { ...predecessor, trace: [] }
    const read = (chart: ReadModel.StatechartReadModel): readonly ReadModel.Projection<unknown>[] => [
      ReadModel.projectInspection({
        model: chart,
        selected: row,
        predecessor,
        armingRows: [],
        referenceTime: now,
      }),
      ReadModel.projectMacrostepPosition({ model: chart, row, predecessor, selectedSeq: 2, ...bounds }),
      ReadModel.projectTemporalIndex({ model: chart, rows: [untraced, row], ...bounds }),
    ]
    for (const result of read(ReadModel.projectStatechart(Statechart.make(Desk, { accepts: [Credit] }))))
      expect(Result.isSuccess(result)).toBe(true)
    for (const result of read(ReadModel.projectStatechart(Statechart.make(Changed, { accepts: [Credit] }))))
      expect(result).toMatchObject({ failure: { reason: "ChartMismatch", seq: 2 } })
  })

  it("does not infer the origin of a send from a mismatched chart", () => {
    const workerRules = Rules.of<typeof Worker>()
    class Worker extends State.Atomic<Worker>()("Worker") {
      static rules = workerRules(this, ({ on }) => [on(Debit)])
    }
    const worker = Statechart.make(Worker, { accepts: [Debit] })
    function parent(edited: boolean) {
      const rules = Rules.of<typeof Parent>()
      class Parent extends State.Compound<Parent>()("Parent") {
        static states = States.make(() => [Here, There])
        static rules = rules(this, ({ spawn }) => [spawn(worker)])
      }
      class Here extends State.Atomic<Here>()("Here") {
        static rules = rules(this, ({ on }) =>
          edited ? [on(Credit)] : [on(Credit, There).send(worker.events.Debit)],
        )
      }
      class There extends State.Atomic<There>()("There") {
        static rules = rules(this, ({ entry, on }) =>
          edited ? [entry().send(worker.events.Debit)] : [on(Credit)],
        )
      }
      return Statechart.make(Parent, { accepts: [Credit] })
    }
    const chart = parent(false)
    const compiled = compile(chart)
    const born = Kernel.boot(compiled, undefined, { instanceId: "parent", trace: true })
    const event = Credit.make({})
    const row = recorded(
      Kernel.step(compiled, born.snapshot, { _tag: "Event", event }, { trace: true }),
      event,
    )
    expect(inspect(row, { model: ReadModel.projectStatechart(chart) }).selected.effects).toMatchObject([
      { kind: "Send", origin: { phase: "Transition" } },
    ])
    const { selected } = inspect(row, { model: ReadModel.projectStatechart(parent(true)) })
    expect(selected.matchesChart).toBe(false)
    expect(selected.effects).toMatchObject([{ kind: "Send", ref: "Debit" }])
    expect(selected.effects[0]).not.toHaveProperty("origin")
  })
})
