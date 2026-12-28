import { expect } from "@effect/vitest"
import { Cause, Deferred, Effect, Schema, SchemaGetter, Option } from "effect"
import { Activity, Query, Rules, State, Statechart, States, Simulator } from "@radiantops/motive"
import type { StatechartEngine as Engine } from "@radiantops/motive"
import { type Contract, observation, ok, waitFor } from "./contract.js"

export function children(contract: Contract) {
  const id = Statechart.id("parent")
  const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
  const keys = Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([])))
  const Start = Schema.TaggedStruct("Start", {})
  const start = Start.make({})
  const Finish = Schema.TaggedStruct("Finish", {})
  const finish = Finish.make({})
  const Notify = Schema.TaggedStruct("Notify", {})
  const Pulse = Schema.TaggedStruct("ScopedPulse", { value: Schema.Int })
  const Hidden = Schema.TaggedStruct("UnsubscribedPulse", {})
  const childRules = Rules.of<typeof Worker>()
  class Worker extends State.Compound<Worker>()("Worker") {
    static states = States.make(() => [Active, End])
  }
  class Active extends State.Atomic<Active>()("Active") {
    static rules = childRules(this, ({ entry, on }) => [
      entry().emit(Pulse, () => ({ value: 7 })),
      on(Notify).emit(Hidden),
      on(Finish, End),
    ])
  }
  class End extends State.Done<End>()("End") {}
  const worker = Statechart.make(Worker, { accepts: [Notify, Finish] })
  const parentRules = Rules.of<typeof Parent>()
  class Parent extends State.Atomic<Parent>()("Parent", {
    plain: zero,
    scoped: zero,
    values: Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
  }) {
    static rules = parentRules(this, ({ spawn, on }) => [
      spawn(worker),
      on(worker.emits.ScopedPulse).update(Parent, ({ state, event }) => ({
        scoped: state.scoped + 1,
        values: [...state.values, event.value],
      })),
      on(Pulse).update(Parent, ({ state }) => ({ plain: state.plain + 1 })),
      on(worker.Done),
    ])
  }
  const parent = Statechart.make(Parent, { accepts: [Pulse] })
  contract(26, function* (e) {
    const events: string[] = []
    const initial = yield* Deferred.make<void>()
    const done = yield* Deferred.make<void>()
    yield* worker.register({
      emits: {
        ScopedPulse: ({ event }) =>
          Effect.gen(function* () {
            events.push(event._tag)
            yield* Deferred.succeed(initial, undefined)
          }),
        UnsubscribedPulse: ({ event }) =>
          Effect.andThen(
            Effect.sync(() => {
              events.push(event._tag)
            }),
            Effect.asVoid(Deferred.succeed(done, undefined)),
          ),
      },
    })
    yield* e.register(yield* parent.registration())
    const client = (yield* parent.client)(id)
    yield* client.start()
    const s = yield* waitFor(e, parent.name, id, (s) => s.seq === 2)
    expect(s.states[0]).toMatchObject({ plain: 0, scoped: 1, values: [7] })
    const child = yield* client.child(worker, s)
    expect(child).not.toHaveProperty("start")
    expect(child).not.toHaveProperty("interrupt")
    yield* Deferred.await(initial)
    yield* child.send.Notify()
    yield* Deferred.await(done)
    expect(events).toEqual(["ScopedPulse", "UnsubscribedPulse"])
    expect((yield* client.snapshot).seq).toBe(2)
    yield* client.send.ScopedPulse({ value: 11 })
    expect((yield* client.snapshot).states[0]).toMatchObject({ plain: 1, scoped: 1, values: [7] })
    expect(
      (yield* Effect.flip(e.send(parent.name, id, { _tag: "emit.child.Worker.ScopedPulse", value: 17 })))
        ._tag,
    ).toBe("EventTagMustBelongToChartAlphabet")
  })

  const FinishAlpha = Schema.TaggedStruct("FinishAlpha", {})
  const FinishBeta = Schema.TaggedStruct("FinishBeta", {})
  const CancelAll = Schema.TaggedStruct("CancelAll", {})
  const Jobs = worker.batch("Jobs")
  const familyRules = Rules.of<typeof Family>()
  class Family extends State.Compound<Family>()("Family", { pings: zero, emitKeys: keys, members: keys }) {
    static states = States.make(() => [Idle, Running, Complete, Cancelled])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = familyRules(this, ({ on }) => [on(Start, Running)])
  }
  class Running extends State.Atomic<Running>()("Running") {
    static rules = familyRules(this, ({ on, spawn }) => [
      spawn(Jobs, () => ["alpha", "beta"]),
      on(Jobs.emits.ScopedPulse).update(Family, ({ event, target }) => ({
        emitKeys: [...target.emitKeys, event.payload.key],
        pings: target.pings + 1,
      })),
      on(FinishAlpha).send(Jobs.events.Finish, ({ to }) => to("alpha")),
      on(FinishBeta).send(Jobs.events.Finish, ({ to }) => to("beta")),
      on(Jobs.MemberDone).update(Family, ({ target, event }) => ({
        members: [...target.members, event.key],
      })),
      on(Jobs.Done, Complete),
      on(CancelAll, Cancelled),
    ])
  }
  class Complete extends State.Done<Complete>()("Complete") {}
  class Cancelled extends State.Done<Cancelled>()("Cancelled") {}
  const family = Statechart.make(Family, { accepts: [Start, FinishAlpha, FinishBeta, CancelAll] })
  const name = family.name
  const begin = Effect.fnUntraced(function* (e: Engine.StatechartEngine["Service"]) {
    yield* e.register(yield* worker.registration())
    yield* e.register(yield* family.registration())
    yield* e.send(name, id, start)
    return yield* waitFor(e, name, id, (s) => s.seq === 4)
  })
  contract(27, function* (e) {
    const frame = yield* begin(e)
    const data = Option.getOrThrow(frame.at(Family))
    expect(data.pings).toBe(2)
    expect([...data.emitKeys].sort()).toEqual(["alpha", "beta"])
  })
  contract(28, function* (e) {
    yield* e.register(yield* family.registration())
    yield* e.start(name, id)
    expect(yield* Effect.flip(e.send(name, id, start))).toMatchObject({
      _tag: "ChartNotRegistered",
      chartName: "Worker",
    })
    expect((yield* e.snapshot(name, id)).configuration).toEqual(["", "Idle"])
    expect((yield* e.timeline(name, id)).entries).toHaveLength(1)
    yield* e.register(yield* worker.registration())
    const reply = yield* e.send(name, id, start)
    if (reply.outcome !== "Handled" || !("result" in reply)) throw Error(reply.outcome)
    expect(reply.result.snapshot.children.map((c) => c.key)).toEqual(["alpha", "beta"])
  })
  contract(29, function* (e) {
    const initial = yield* begin(e)
    const client = (yield* family.client)(id)
    expect(Array.from((yield* client.children(Jobs)).keys())).toEqual(["alpha", "beta"])
    expect(Option.isNone(yield* client.childOption(Jobs, "other"))).toBe(true)
    const completed = yield* client.child(Jobs, "alpha", initial)
    const ready = yield* Simulator.fromSnapshot(family, initial)
    yield* client.send.FinishAlpha()
    const after = yield* waitFor(e, name, id, (s) => s.seq === 6)
    expect(after.states[0]).toMatchObject({ members: ["alpha"] })
    expect((yield* completed.snapshot)._tag).toBe("Done")
    expect(yield* Effect.flip(completed.send.Finish())).toMatchObject({
      _tag: "InstanceEnded",
      status: "done",
    })
    const alpha = ok(ok(ready.send(FinishAlpha.make({}))).resolveChild(Jobs, "alpha", undefined))
    expect(observation(after)).toEqual(observation(alpha.snapshot))
    yield* client.send.FinishBeta()
    const terminal = yield* client.awaitTerminal
    const beta = ok(ok(alpha.send(FinishBeta.make({}))).resolveChild(Jobs, "beta", undefined))
    expect(observation(terminal)).toEqual(observation(beta.snapshot))
    expect(terminal).toMatchObject({ _tag: "Done", configuration: ["", "Complete"] })
    const data = Option.getOrThrow(terminal.at(Family))
    expect(data.members).toEqual(["alpha", "beta"])
    expect([...data.emitKeys].sort()).toEqual(["alpha", "beta"])
    expect(data.pings).toBe(2)
  })
  contract(35, function* (e) {
    const initial = yield* begin(e)
    const client = (yield* family.client)(id)
    const alpha = yield* client.child(Jobs, "alpha", initial)
    yield* client.send.CancelAll()
    const terminal = yield* client.awaitTerminal
    expect(terminal.configuration).toEqual(["", "Cancelled"])
    expect(yield* Effect.flip(e.send(worker.name, alpha.id, finish))).toMatchObject({
      _tag: "InstanceEnded",
      status: "cancelled",
    })
    expect(yield* Effect.flip(alpha.send.Finish())).toMatchObject({
      _tag: "InstanceEnded",
      status: "cancelled",
    })
    expect((yield* alpha.snapshot)._tag).toBe("Cancelled")
    const sim = yield* Simulator.fromSnapshot(family, initial)
    expect(observation(terminal)).toEqual(observation(ok(sim.send(CancelAll.make({}))).snapshot))
  })

  const Fault = Schema.TaggedStruct("Fail", {})
  const Double = Schema.Finite.pipe(
    Schema.decodeTo(Schema.Finite, {
      decode: SchemaGetter.transform((n) => n * 2),
      encode: SchemaGetter.transform((n) => n / 2),
    }),
  )
  const Result = Schema.Struct({ value: Double })
  const transformedRules = Rules.of<typeof Transformed>()
  class Transformed extends State.Compound<Transformed>()("Transformed") {
    static states = States.make(() => [Doing, Success, Failure])
  }
  class Doing extends State.Atomic<Doing>()("Doing") {
    static rules = transformedRules(this, ({ on }) => [
      on(Finish, Success, () => ({ value: 17 })),
      on(Fault, Failure, () => ({ value: 19 })),
    ])
  }
  class Success extends State.Done<Success>()("Success", Result) {}
  class Failure extends State.Error<Failure>()("Failure", Result) {}
  const transformed = Statechart.make(Transformed, { accepts: [Finish, Fault] })
  const receiving = Rules.of<typeof Recipient>()
  class Recipient extends State.Compound<Recipient>()("Recipient") {
    static states = States.make(() => [Busy, Success, Failure])
  }
  class Busy extends State.Atomic<Busy>()("Busy") {
    static rules = receiving(this, ({ spawn, on }) => [
      spawn(transformed),
      on(Finish).send(transformed.events.Finish),
      on(Fault).send(transformed.events.Fail),
      on(transformed.Done, Success, ({ event }) => event.value),
      on(transformed.Error, Failure, ({ event }) => event.error),
    ])
  }
  const recipient = Statechart.make(Recipient, { accepts: [Finish, Fault] })
  contract(30, function* (e) {
    yield* e.register(yield* transformed.registration())
    yield* e.register(yield* recipient.registration())
    for (const trigger of [finish, Fault.make({})]) {
      const client = (yield* recipient.client)(Statechart.id(trigger._tag))
      yield* client.start()
      yield* client.send[trigger._tag]()
      const s = yield* e.awaitTerminal(recipient.name, client.id)
      const sim = ok((yield* Simulator.make(recipient)).send(trigger))
      const other =
        trigger._tag === "Finish"
          ? ok(sim.resolveChild(transformed, { value: 17 }))
          : ok(sim.rejectChild(transformed, Cause.fail({ value: 19 })))
      expect(observation(s)).toEqual(observation(other.snapshot))
      expect(observation(yield* client.snapshot)).toEqual(observation(s))
      if (trigger._tag === "Finish") expect(s.value).toEqual({ value: 17 })
      else expect(Cause.squash(s.cause!)).toEqual({ value: 19 })
    }
  })

  const expected = Statechart.contract({
    name: "Changed",
    output: Schema.String,
    error: Schema.Never,
    accepts: [Finish],
  })
  const changedRules = Rules.of<typeof Changed>()
  class Changed extends State.Compound<Changed>()("Changed") {
    static states = States.make(() => [Before, NumberResult])
  }
  class Before extends State.Atomic<Before>()("Before") {
    static rules = changedRules(this, ({ on }) => [on(Finish, NumberResult, () => 1)])
  }
  class NumberResult extends State.Done<NumberResult>()("NumberResult", Schema.Int) {}
  const changed = Statechart.make(Changed, { accepts: [Finish] })
  const middleRules = Rules.of<typeof Middle>()
  class Middle extends State.Atomic<Middle>()("Middle", { observed: zero }) {
    static rules = middleRules(this, ({ on, spawn }) => [
      spawn(expected),
      on(Finish).send(expected.events.Finish),
      on([expected.Done, expected.Defect]).update(Middle, () => ({ observed: 1 })),
    ])
  }
  const middle = Statechart.make(Middle, { accepts: [Finish] })
  const grandRules = Rules.of<typeof Grand>()
  class Grand extends State.Atomic<Grand>()("Grand", { defects: zero }) {
    static rules = grandRules(this, ({ on, spawn }) => [
      spawn(middle),
      on(Finish).send(middle.events.Finish),
      on(middle.Defect).update(Grand, ({ state }) => ({ defects: state.defects + 1 })),
    ])
  }
  const grand = Statechart.make(Grand, { accepts: [Finish] })
  const waitParked = Effect.fnUntraced(function* (ops: Engine.StatechartOps["Service"], previous?: string) {
    while (true) {
      const matches = (yield* ops.listParked(middle.name)).filter(
        (incident) => incident.target.instanceId === id && incident.incidentId !== previous,
      )
      if (matches.length) return matches
      yield* Effect.yieldNow
    }
  })
  const resolved = Effect.fnUntraced(function* (
    ops: Engine.StatechartOps["Service"],
    receipt: Engine.Disposition,
  ) {
    if (receipt.outcome !== "Queued") return receipt
    while (true) {
      const current = yield* ops.disposition(receipt.target, receipt.requestId)
      if (current && current.outcome !== "Queued") return current
      yield* Effect.yieldNow
    }
  })
  contract(31, function* (e, ops) {
    yield* e.register(yield* changed.registration())
    yield* e.register(yield* middle.registration())
    yield* e.start(middle.name, id)
    const reply = yield* e.send(middle.name, id, finish)
    expect(reply.outcome).toBe("Handled")
    const parked = yield* waitParked(ops)
    expect(parked).toHaveLength(1)
    expect(parked[0]).toMatchObject({ target: { chartName: middle.name, instanceId: id }, seq: 2 })
    const entries = (yield* e.timeline(middle.name, id)).entries
    expect(entries.map((s) => s.seq)).toEqual([1, 2])
    expect(entries[1]?.snapshot.facets).toMatchObject({ "": { observed: 0 } })
    expect((yield* Effect.flip(e.snapshot(middle.name, id)))._tag).toBe("InstanceParked")
    const incident = parked[0]!
    expect(
      (yield* Effect.flip(ops.interruptParked({ target: incident.target, expectedIncidentId: "stale" })))
        ._tag,
    ).toBe("ParkIncidentConflict")
    const original = { target: incident.target, expectedIncidentId: incident.incidentId }
    const replay = yield* resolved(ops, yield* ops.redriveParked(original))
    expect(replay.outcome).toBe("StillParked")
    const again = yield* waitParked(ops, incident.incidentId)
    expect(again).toHaveLength(1)
    expect(again[0]!.incidentId).not.toBe(incident.incidentId)
    expect((yield* e.timeline(middle.name, id)).entries).toEqual(entries)
    expect((yield* Effect.flip(ops.redriveParked(original)))._tag).toBe("ParkIncidentConflict")
    const stopped = yield* resolved(
      ops,
      yield* ops.interruptParked({ target: incident.target, expectedIncidentId: again[0]!.incidentId }),
    )
    expect(stopped.outcome).toBe("Interrupted")
    expect((yield* e.snapshot(middle.name, id))._tag).toBe("Interrupted")
  })
  contract(32, function* (e, ops) {
    yield* e.register(yield* changed.registration())
    yield* e.register(yield* middle.registration())
    yield* e.register(yield* grand.registration())
    yield* e.start(grand.name, id)
    yield* e.send(grand.name, id, finish)
    const current = yield* waitFor(e, grand.name, id, (s) => s.seq === 3)
    for (const chart of [changed, middle, grand]) expect(yield* ops.listParked(chart.name)).toEqual([])
    expect(current._tag).toBe("Running")
    expect(current.states[0]).toMatchObject({ defects: 1 })
  })

  const Tick = Schema.TaggedStruct("Tick", {})
  const ChildPing = Schema.TaggedStruct("ChildPing", {})
  const Reporter = Activity.make("Reporter", { sends: [Tick], success: Schema.Never })
  const reportingRules = Rules.of<typeof Reporting>()
  class Reporting extends State.Atomic<Reporting>()("Reporting") {
    static rules = reportingRules(this, ({ invoke, on }) => [invoke(Reporter), on(Tick).emit(ChildPing)])
  }
  const reporting = Statechart.make(Reporting)
  const Reports = reporting.each("Reports")
  const capturing = Rules.of<typeof Capturing>()
  class Capturing extends State.Atomic<Capturing>()("Capturing", { pings: zero }) {
    static rules = capturing(this, ({ spawn, on }) => [
      spawn(Reports, () => ["one"]),
      on(Reports.emits.ChildPing).update(
        Capturing,
        Query.fn(function* () {
          return { pings: (yield* Capturing).pings + 1 }
        }),
      ),
    ])
  }
  const watch = Statechart.make(Capturing)
  contract(33, function* (e) {
    let count = 0
    const observed = yield* Deferred.make<void>()
    yield* reporting.register({
      activities: {
        Reporter: ({ send }) =>
          Effect.gen(function* () {
            yield* send(Tick, {})
            yield* send(Tick.make({}))
            return yield* Effect.never
          }),
      },
      emits: {
        ChildPing: () =>
          Effect.gen(function* () {
            if (++count === 2) yield* Deferred.succeed(observed, undefined)
          }),
      },
    })
    yield* e.register(yield* watch.registration())
    yield* e.start(watch.name, id)
    const s = yield* waitFor(e, watch.name, id, (s) => s.seq === 3)
    yield* Deferred.await(observed)
    expect(s.states[0]).toMatchObject({ pings: 2 })
    expect(s.children[0]?.childThrough).toBe(2)
    expect(count).toBe(2)
  })
}
