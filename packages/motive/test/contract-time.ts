import { expect } from "@effect/vitest"
import { DateTime, Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Query, Rules, State, Statechart, States, Timer, Simulator } from "@radiantops/motive"
import { Delivery } from "@radiantops/motive/driver"
import { type Contract, TimerDelivery, observation, ok, waitFor } from "./contract.js"

export function time(contract: Contract) {
  const id = "clock"
  const now = DateTime.fromDateUnsafe(new Date(0))
  const Relative = Schema.TaggedStruct("Relative", {})
  const Absolute = Schema.TaggedStruct("Absolute", {})
  const Nudge = Schema.TaggedStruct("Nudge", {})
  const Rel = Timer.relative("Rel")
  const Abs = Timer.absolute("Abs")
  const table = Rules.of<typeof Sliding>()
  class Sliding extends State.Compound<Sliding>()("Sliding") {
    static states = States.make(() => [Off, RelativeWait, AbsoluteWait, Elapsed])
  }
  class Off extends State.Atomic<Off>()("Off") {
    static rules = table(this, ({ on }) => [on(Relative, RelativeWait), on(Absolute, AbsoluteWait)])
  }
  class RelativeWait extends State.Atomic<RelativeWait>()("RelativeWait") {
    static rules = table(this, ({ arm, on }) => [
      arm(Rel),
      on(Rel.Done, Elapsed),
      on(Nudge, RelativeWait).reenter(),
    ])
  }
  class AbsoluteWait extends State.Atomic<AbsoluteWait>()("AbsoluteWait") {
    static rules = table(this, ({ arm, on }) => [
      arm(Abs),
      on(Abs.Done, Elapsed),
      on(Nudge, AbsoluteWait).reenter(),
    ])
  }
  class Elapsed extends State.Done<Elapsed>()("Elapsed") {}
  const sliding = Statechart.make(Sliding, { accepts: [Relative, Absolute, Nudge] })
  contract(11, function* (e) {
    yield* TestClock.setTime(0)
    const resolved: number[] = []
    const timers = {
      Rel: 200,
      Abs: ({ meta }: { meta: { receivedAt: number } }) => DateTime.makeUnsafe(meta.receivedAt + 200),
    }
    yield* sliding.register({
      timers: {
        Rel: () => 200,
        Abs: ({ meta }: { meta: { receivedAt: number } }) => {
          resolved.push(meta.receivedAt)
          return timers.Abs({ meta })
        },
      },
    })
    for (const enter of [Relative.make({}), Absolute.make({})]) {
      const instance = enter._tag
      yield* TestClock.setTime(0)
      yield* e.send(sliding.name, instance, enter)
      let sim = ok((yield* Simulator.make(sliding, { timers, startAt: now })).send(enter))
      yield* TestClock.adjust(50)
      yield* e.send(sliding.name, instance, Nudge.make({}))
      sim = ok(ok(sim.advance(50)).send(Nudge.make({})))
      for (const delta of [75, 85, 200]) {
        yield* TestClock.adjust(delta)
        sim = ok(sim.advance(delta))
        const live =
          delta === 200
            ? yield* e.awaitTerminal(sliding.name, instance)
            : yield* e.snapshot(sliding.name, instance)
        expect(live._tag).toBe(delta === 200 ? "Done" : "Running")
        expect(observation(live)).toEqual(observation(sim.snapshot))
      }
    }
    expect(resolved).toEqual([0, 50])
  })
  const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
  const periodic = Rules.of<typeof Pulse>()
  const Period = Timer.relative("D")
  class Pulse extends State.Compound<Pulse>()("Pulse", { beats: zero }) {
    static states = States.make(() => [Beat])
  }
  class Beat extends State.Atomic<Beat>()("Beat") {
    static rules = periodic(this, ({ arm, on }) => [
      arm(Period),
      on(Period.Done)
        .update(Pulse, ({ target }) => ({ beats: target.beats + 1 }))
        .restart(Period),
    ])
  }
  const pulse = Statechart.make(Pulse)
  contract(12, function* (e) {
    yield* TestClock.setTime(0)
    yield* pulse.register({ timers: { D: () => 100 } })
    yield* e.start(pulse.name, id)
    let sim = yield* Simulator.make(pulse, { timers: { D: 100 } })
    for (const beats of [1, 2, 3]) {
      yield* TestClock.adjust(100)
      sim = ok(sim.advance(100))
      const s = yield* waitFor(e, pulse.name, id, (frame) => frame.seq >= beats + 1)
      expect(s.states[0]).toMatchObject({ beats })
      expect(s.timers[0]?.revision).toBe(beats + 1)
      expect(s.timers[0]?.deadline).toBe((beats + 1) * 100)
      expect(observation(s)).toEqual(observation(sim.snapshot))
    }
    const { entries } = yield* e.timeline(pulse.name, id, { fromSeq: 2 })
    expect(entries.map((s) => s.seq)).toEqual([2, 3, 4])
    // The engine's own event is a bare name, or a whole delivery. See `Engine.Row`.
    const checkEvent = Schema.decodeUnknownSync(
      Schema.Union([
        Schema.TaggedStruct("Timer", {}),
        Schema.TaggedStruct("Timer", Delivery.Header.fields),
      ]),
      { onExcessProperty: "error" },
    )
    for (const { event } of entries) checkEvent(event)
  })
  const Restart = Schema.TaggedStruct("Restart", {})
  const restart = Restart.make({})
  const Cancel = Schema.TaggedStruct("Cancel", {})
  const cancel = Cancel.make({})
  const Slow = Schema.TaggedStruct("Slow", {})
  const D = Timer.relative("D", { input: Schema.Struct({ timerMillis: Schema.Int }) })
  const rules = Rules.of<typeof Timed>()
  class Timed extends State.Compound<Timed>()("Timed", {
    timerMillis: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(100))),
    fires: zero,
  }) {
    static states = States.make(() => [Waiting, Expired])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [
      arm(
        D,
        Query.gen(function* () {
          return { timerMillis: (yield* Timed).timerMillis }
        }),
      ),
      on(Restart).restart(D),
      on(Cancel).cancel(D),
      on(Slow)
        .update(Timed, () => ({ timerMillis: 300 }))
        .restart(D),
      on(D.Done, Expired).when(({ meta }) => meta.instanceId !== "counter"),
      on(D.Done).update(Timed, ({ target }) => ({ fires: target.fires + 1 })),
    ])
  }
  class Expired extends State.Done<Expired>()("Expired") {}
  const timed = Statechart.make(Timed, { accepts: [Cancel, Restart, Slow] })
  const name = timed.name
  contract(13, function* (e) {
    yield* TestClock.setTime(0)
    yield* timed.register({ timers: { D: () => 200 } })
    yield* e.start(name, id)
    let sim = yield* Simulator.make(timed, { timers: { D: 200 }, name: id })
    yield* TestClock.adjust(50)
    yield* e.send(name, id, restart)
    sim = ok(ok(sim.advance(50)).send(restart))
    yield* TestClock.adjust(160)
    sim = ok(sim.advance(160))
    const waiting = yield* e.snapshot(name, id)
    expect(observation(waiting)).toEqual(observation(sim.snapshot))
    expect(waiting.configuration).toEqual(["", "Waiting"])
    expect(waiting.seq).toBe(2)
    expect((yield* e.timeline(name, id)).entries.map((s) => s.seq)).toEqual([1, 2])
    yield* TestClock.adjust(50)
    const done = yield* e.awaitTerminal(name, id)
    expect(done._tag).toBe("Done")
    expect(observation(done)).toEqual(observation(ok(sim.advance(50)).snapshot))
  })
  contract(17, function* (e) {
    const deliver = yield* TimerDelivery
    const instance = "counter"
    yield* TestClock.setTime(0)
    yield* timed.register({ timers: { D: () => 100 } })
    yield* e.start(name, instance)
    const start = yield* e.snapshot(name, instance)
    const old = start.timers[0]!
    yield* TestClock.adjust(60)
    yield* e.send(name, instance, restart)
    const before = yield* e.snapshot(name, instance)
    const replacement = before.timers[0]!
    expect(replacement.ref).not.toBe(old.ref)
    expect(replacement.deadline).toBe(160)
    // A wake for the retired generation has already left its scheduler.
    // Cancelling the old sleep cannot protect the owner from this message.
    yield* TestClock.adjust(50)
    expect(yield* deliver(start, old)).toBe("Stale")
    const unchanged = yield* e.snapshot(name, instance)
    expect(unchanged.seq).toBe(2)
    expect(unchanged.timers[0]?.ref).toBe(replacement.ref)
    expect(unchanged.states[0]).toMatchObject({ fires: 0 })
    expect((yield* e.timeline(name, instance)).entries.map((row) => row.seq)).toEqual([1, 2])
    yield* TestClock.adjust(50)
    const fired = yield* waitFor(e, name, instance, (s) => s.seq >= 3)
    expect(fired.states[0]).toMatchObject({ fires: 1 })
    expect(fired.timers).toEqual([])
    expect(yield* deliver(start, old)).toBe("Stale")
    expect((yield* e.timeline(name, instance)).entries.map((row) => row.seq)).toEqual([1, 2, 3])
  })
  contract(14, function* (e) {
    yield* timed.register({ timers: { D: () => 100 } })
    yield* e.start(name, id)
    const sim = yield* Simulator.make(timed, { timers: { D: 100 }, name: id })
    const stopped = ok(sim.send(cancel))
    expect((yield* e.send(name, id, cancel)).outcome).toBe("Handled")
    expect((yield* e.snapshot(name, id)).timers).toEqual([])
    yield* TestClock.adjust(500)
    expect((yield* e.send(name, id, cancel)).outcome).toBe("Handled")
    const current = yield* e.snapshot(name, id)
    expect(current).toMatchObject({ seq: 3, configuration: ["", "Waiting"], timers: [] })
    expect(observation(current)).toEqual(observation(ok(ok(stopped.advance(500)).send(cancel)).snapshot))
  })
  contract(15, function* (e) {
    const instance = "counter"
    yield* timed.register({ timers: { D: () => 100 } })
    yield* e.start(name, instance)
    const sim = yield* Simulator.make(timed, { timers: { D: 100 }, name: instance })
    yield* TestClock.adjust(100)
    expect((yield* waitFor(e, name, instance, (s) => s.seq >= 2)).timers).toEqual([])
    const reply = yield* e.send(name, instance, restart)
    if (reply.outcome !== "Handled" || !("result" in reply)) throw Error(reply.outcome)
    expect(reply.result.snapshot.timers[0]?.revision).toBe(3)
    yield* TestClock.adjust(100)
    const frame = yield* waitFor(e, name, instance, (s) => s.seq >= 4)
    expect(frame.states[0]).toMatchObject({ fires: 2 })
    expect(observation(frame)).toEqual(
      observation(ok(ok(ok(sim.advance(100)).send(restart)).advance(100)).snapshot),
    )
  })
  contract(16, function* (e) {
    const bindings: number[] = []
    yield* timed.register({
      timers: {
        D: ({ input }) => {
          bindings.push(input.timerMillis)
          return input.timerMillis
        },
      },
    })
    yield* e.start(name, id)
    const sim = yield* Simulator.make(timed, { timers: { D: ({ input }) => input.timerMillis }, name: id })
    yield* TestClock.adjust(50)
    yield* e.send(name, id, Slow.make({}))
    expect(bindings).toEqual([100, 300])
    yield* TestClock.adjust(80)
    expect((yield* e.snapshot(name, id)).configuration).toEqual(["", "Waiting"])
    yield* TestClock.adjust(230)
    const done = yield* e.awaitTerminal(name, id)
    expect(done._tag).toBe("Done")
    expect(observation(done)).toEqual(
      observation(ok(ok(ok(sim.advance(50)).send(Slow.make({}))).advance(310)).snapshot),
    )
  })
}
