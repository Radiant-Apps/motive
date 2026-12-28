import { expect } from "@effect/vitest"
import { Cause, Deferred, Effect, Fiber, Schedule, Schema } from "effect"
import { Activity, Retry, Rules, Runtime, Simulator, State, Statechart, States } from "@radiantops/motive"
import { type Contract, observation, ok, waitFor } from "./contract.js"
import { borrows, visitor, write } from "./early-cancel.js"

export function work(contract: Contract) {
  const id = Statechart.id("one")
  const Entered = Schema.TaggedStruct("Entered", {})
  const Exited = Schema.TaggedStruct("Exited", {})
  const Finish = Schema.TaggedStruct("Finish", {})
  const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
  const rules = Rules.of<typeof Probe>()
  class Probe extends State.Compound<Probe>()("InterruptProbe", { entered: zero, exited: zero }) {
    static states = States.make(() => [Idle, Complete])
  }
  class Idle extends State.Atomic<Idle>()("Idle") {
    static rules = rules(this, ({ entry, exit, on }) => [
      entry()
        .update(Probe, ({ target }) => ({ entered: target.entered + 1 }))
        .emit(Entered),
      exit()
        .update(Probe, ({ target }) => ({ exited: target.exited + 1 }))
        .emit(Exited),
      on(Finish, Complete),
    ])
  }
  class Complete extends State.Done<Complete>()("Complete") {}
  const chart = Statechart.make(Probe, { accepts: [Finish] })
  const name = chart.name
  contract(24, function* (e) {
    yield* e.register(yield* chart.registration())
    const bind = yield* chart.client
    const client = bind(id)
    yield* client.start()
    const pending = yield* Effect.forkScoped(client.awaitTerminal)
    yield* client.interrupt
    const s = yield* Fiber.join(pending)
    expect(s).toMatchObject({ _tag: "Interrupted", configuration: ["", "Idle"], seq: 2 })
    const sim = yield* Simulator.make(chart)
    expect(observation(s)).toEqual(observation(ok(sim.interrupt()).snapshot))
    const other = bind(Statechart.id("other"))
    yield* other.interrupt
    expect(yield* other.awaitTerminal).toMatchObject({ _tag: "Interrupted", configuration: [], seq: 1 })
  })
  contract(34, function* (e) {
    const emitted: string[] = []
    const entered = yield* Deferred.make<void>()
    const ended = yield* Deferred.make<void>()
    yield* chart.register({
      emits: {
        Entered: ({ event }) =>
          Effect.gen(function* () {
            emitted.push(event._tag)
            yield* Deferred.succeed(entered, undefined)
          }),
        Exited: ({ event }) =>
          Effect.andThen(
            Effect.sync(() => {
              emitted.push(event._tag)
            }),
            Effect.asVoid(Deferred.succeed(ended, undefined)),
          ),
      },
    })
    yield* e.start(name, id)
    const sim = yield* Simulator.make(chart)
    yield* Deferred.await(entered)
    const before = yield* e.snapshot(name, id)
    expect(before.states[0]).toMatchObject({ entered: 1, exited: 0 })
    expect(observation(before, "Started")).toEqual(observation(sim.snapshot, "Started"))
    const pending = yield* Effect.forkScoped(e.awaitTerminal(name, id))
    yield* e.interrupt(name, id)
    const frame = yield* Fiber.join(pending)
    expect(frame).toMatchObject({ _tag: "Interrupted", configuration: ["", "Idle"], seq: 2 })
    expect(frame.states[0]).toMatchObject({ entered: 1, exited: 1 })
    expect(observation(frame)).toEqual(observation(ok(sim.interrupt()).snapshot))
    yield* Deferred.await(ended)
    expect(emitted).toEqual(["Entered", "Exited"])
    expect(yield* Effect.flip(e.send(name, id, Finish.make({})))).toMatchObject({
      _tag: "InstanceEnded",
      status: "interrupted",
    })
  })
  contract(36, function* (e) {
    yield* e.register(yield* chart.registration())
    yield* e.start(name, id)
    const s = yield* e.interrupt(name, id)
    const sim = yield* Simulator.make(chart)
    expect(observation(yield* e.interrupt(name, id))).toEqual(
      observation(ok(ok(sim.interrupt()).interrupt()).snapshot),
    )
    expect(s.seq).toBe(2)
  })
  contract(37, function* (e) {
    let calls = 0
    yield* chart.register({
      emits: {
        Entered: () =>
          Effect.sync(() => {
            calls++
          }),
        Exited: () =>
          Effect.sync(() => {
            calls++
          }),
      },
    })
    const frame = yield* e.interrupt(name, id)
    expect(frame).toMatchObject({ _tag: "Interrupted", seq: 1, configuration: [], data: {} })
    expect(observation(yield* e.snapshot(name, id))).toEqual(observation(frame))
    expect(calls).toBe(0)
  })
  contract(41, function* (e) {
    yield* visitor.register(write, borrows)
    const frame = yield* e.interrupt(visitor.name, id)
    expect(frame).toMatchObject({ _tag: "Interrupted", seq: 1, configuration: [], data: {} })
    expect(observation(yield* e.snapshot(visitor.name, id))).toEqual(observation(frame))
  })

  const Start = Schema.TaggedStruct("Start", {})
  const start = Start.make({})
  const Retryable = Schema.TaggedStruct("Retryable", {})
  const Work = Activity.make("Work", { success: Schema.Never, error: Retryable })
  const Quick = Retry.make("Quick")
  const attempt = Rules.of<typeof RetryProbe>()
  class RetryProbe extends State.Compound<RetryProbe>()("RetryProbe") {
    static states = States.make(() => [Ready, Running, Failed])
  }
  class Ready extends State.Atomic<Ready>()("Ready") {
    static rules = attempt(this, ({ on }) => [on(Start, Running)])
  }
  class Running extends State.Atomic<Running>()("Running") {
    static rules = attempt(this, ({ invoke, on }) => [
      invoke(Work).retry(Quick),
      on(Work.Error, Failed, ({ event }) => event.cause),
    ])
  }
  class Failed extends State.Done<Failed>()("Failed", Schema.Cause(Retryable, Schema.Defect())) {}
  const retry = Statechart.make(RetryProbe, { accepts: [Start] })
  contract(9, function* (e) {
    const attempts: number[] = [],
      keys: string[] = []
    yield* retry.register({
      activities: {
        Work: ({ idempotencyKey }) =>
          Effect.gen(function* () {
            attempts.push(yield* Runtime.CurrentAttempt)
            keys.push(idempotencyKey)
            return yield* Effect.fail(Retryable.make({}))
          }),
      },
      retries: { Quick: () => Schedule.recurs(1) },
    })
    yield* e.start(retry.name, id)
    yield* e.send(retry.name, id, start)
    yield* waitFor(e, retry.name, id, (s) => s.seq >= 3)
    const frame = yield* e.awaitTerminal(retry.name, id)
    expect(frame.configuration).toEqual(["", "Failed"])
    expect(frame._tag).toBe("Done")
    expect(attempts).toEqual([1, 2])
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toBeTruthy()
    if (!Cause.isCause(frame.value)) throw Error("missing Cause")
    expect(frame.value.reasons).toHaveLength(1)
    expect(Cause.squash(frame.value)).toEqual(Retryable.make({}))
    const init = yield* Simulator.make(retry)
    const simulated = ok(ok(init.send(start)).reject(Work, Cause.fail(Retryable.make({}))))
    expect(simulated.snapshot.configuration).toEqual(frame.configuration)
    expect(simulated.snapshot.value).toEqual(frame.value)
  })
  const Tick = Schema.TaggedStruct("Tick", {})
  const Worker = Activity.make("Worker", { success: Schema.Void, sends: [Tick], emits: [Tick] })
  const tickRules = Rules.of<typeof Ticks>()
  class Ticks extends State.Compound<Ticks>()("Ticks", { ticks: zero }) {
    static states = States.make(() => [Waiting, Counting])
  }
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = tickRules(this, ({ on }) => [on(Start, Counting)])
  }
  class Counting extends State.Atomic<Counting>()("Counting") {
    static rules = tickRules(this, ({ on, invoke }) => [
      invoke(Worker),
      on(Tick).update(Ticks, ({ target }) => ({ ticks: target.ticks + 1 })),
      on(Worker.Done, Waiting),
    ])
  }
  const chartTicks = Statechart.make(Ticks, { accepts: [Start] })
  contract(10, function* (e) {
    const name = chartTicks.name
    const emitted = yield* Deferred.make<void>()
    const notifications: string[] = []
    yield* chartTicks.register({
      emits: {
        Tick: ({ event }) =>
          Effect.gen(function* () {
            notifications.push(event._tag)
            if (notifications.length === 2) yield* Deferred.succeed(emitted, undefined)
          }),
      },
      activities: {
        Worker: ({ send, emit }) =>
          Effect.gen(function* () {
            yield* send(Tick.make({}), { discard: true })
            yield* emit(Tick.make({}))
            yield* send(Tick.make({}), { discard: true })
          }),
      },
    })
    yield* e.start(name, id)
    for (const ticks of [2, 4]) {
      yield* e.send(name, id, start)
      const current = yield* waitFor(e, name, id, (s) => s.configuration.includes("Waiting"))
      expect(current.states[0]).toMatchObject({ ticks })
    }
    yield* Deferred.await(emitted)
    expect(notifications).toEqual(["Tick", "Tick"])
    const steps = (yield* e.timeline(name, id)).entries
    expect(steps.filter((s) => Object.is((s.event as { _tag: string })._tag, "Tick"))).toHaveLength(4)
  })
}
