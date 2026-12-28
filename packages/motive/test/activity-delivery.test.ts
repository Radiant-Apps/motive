import { expect, it } from "@effect/vitest"
import { Cause, Clock, Context, Effect, Exit, Fiber, Option, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import {
  Activity,
  Incident,
  Rules,
  State,
  Statechart,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import { activation, ActivityHost, Kernel, type Host } from "@radiantops/motive/driver"
import { journal } from "./author-errors.js"
import { waitFor } from "./contract.js"

const Tick = Schema.TaggedStruct("Tick", { digit: Schema.Int })
const Count = Activity.make("Count", {
  success: Schema.Void,
  error: Schema.Unknown,
  sends: [Tick],
  emits: [Tick],
})
const rules = Rules.of<typeof Meter>()
class Meter extends State.Atomic<Meter>()("Meter", {
  incident: Schema.optionalKey(Incident.Record),
  log: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
}) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Count),
    on(Tick).update(this, ({ state, event }) => ({ log: state.log + event.digit })),
    on(Count.Done).update(this, ({ state }) => ({ log: state.log + "!" })),
    on(Count.Error).update(this, () => ({ log: "modeled" })),
    on(Count.Defect).update(this, ({ event }) => ({ log: "defect", incident: event.incident })),
  ])
}
const meter = Statechart.make(Meter)
const owner = { chartName: meter.name, instanceId: "one" }
const one = Tick.make({ digit: 1 })
const bad = { digit: 1.5 }
const offline = new Engine.StorageError({
  ...owner,
  operation: "save",
  phase: "BeforeCommit",
  evidence: [],
})

/** Run a real delivery cursor with a controllable store and clock. */
const machine = (handler: Activity.Handler<typeof Count.spec, never>) =>
  Effect.gen(function* () {
    const scope = yield* Effect.acquireRelease(Scope.make(), Scope.close)
    const reg = yield* meter.registration({ activities: { Count: handler } })
    const act = yield* activation(reg, owner, scope)
    const options = { instanceId: owner.instanceId, ownerEpoch: 1, beginOnArm: true }
    const boot = Kernel.boot(reg.program, undefined, options)
    const member = boot.snapshot.activities[0]!
    let frame = boot.snapshot
    const host: Host = {
      scope,
      act,
      member,
      meta: boot.meta,
      mount: reg.program.mounts[member.mount]!,
      bindings: () => act,
      providers: () => boot.book,
      provenance: { _tag: "ExternalAdmission", admissionId: "one" },
      current: () => true,
      submit: (s) =>
        Effect.sync(() => {
          const d = Kernel.step(reg.program, frame, s, options)
          frame = d.snapshot
          return d
        }),
    }
    return { host, scope, frame: () => frame }
  })

it.effect(
  "a transient outage keeps the wire value and number through capped backoff and warns once a minute",
  () =>
    Effect.gen(function* () {
      const log = journal()
      const errors = [
        offline,
        new Engine.InstanceParked({ ...owner, incidentId: "parked" }),
        new Engine.RequestCapacityExceeded({ ...owner, capacity: 0 }),
        new Engine.RequestRoutingUnavailable({ ...owner, operation: "send" }),
      ]
      let runs = 0
      const { host, frame } = yield* machine(({ send, emit }) =>
        Effect.gen(function* () {
          runs++
          yield* send(one)
          yield* emit(one)
          yield* send(Tick, { digit: 2 })
        }),
      )
      const calls: number[] = []
      const numbers: number[] = []
      let encoded = 0
      const run = yield* ActivityHost.run({
        ...host,
        encode: () => Effect.sync(() => ++encoded),
        submit: (s) =>
          Effect.gen(function* () {
            if (s._tag === "Progress" || s._tag === "ActivityEmit") {
              if (s.packet._tag === "Begin") return yield* Effect.die("unexpected Begin")
              expect(s.wire).toBe(s.packet.n)
              numbers.push(s.packet.n)
              calls.push(yield* Clock.currentTimeMillis)
              if (calls.length <= 20) return yield* errors[calls.length % errors.length]!
            }
            return yield* host.submit(s)
          }),
      }).pipe(Effect.provide(log.logger), Effect.forkChild)
      yield* TestClock.adjust(72_000)
      yield* Fiber.join(run)
      expect(calls.slice(0, 10)).toEqual([0, 50, 150, 350, 750, 1550, 3150, 6350, 11350, 16350])
      expect(calls[20]).toBe(71350)
      expect(numbers).toEqual([...Array.from({ length: 21 }, () => 1), 2, 3])
      expect(encoded).toBe(3)
      expect(runs).toBe(1)
      expect(frame().states[0]).toMatchObject({ log: "12!" })
      expect(log.about("waiting to deliver").map((e) => e.level)).toEqual(["WARN", "WARN"])
    }),
)

it.effect("once storage refuses a message, discard waits and cannot fill the queue", () =>
  Effect.gen(function* () {
    let attempts = 0
    let admitted = 0
    let full = true
    const { host, frame } = yield* machine(({ send }) =>
      Effect.gen(function* () {
        yield* send(one, { discard: true })
        yield* Effect.sleep(100)
        for (const digit of [2, 3, 4]) {
          yield* send(Tick, { digit }, { discard: true })
          admitted++
        }
      }),
    )
    const run = yield* ActivityHost.run({
      ...host,
      submit: (s) => {
        attempts++
        return full ? Effect.fail(offline) : host.submit(s)
      },
    }).pipe(Effect.forkChild)
    yield* TestClock.adjust(1000)
    expect(attempts).toBe(5)
    expect(admitted).toBe(0)
    full = false
    yield* TestClock.adjust(600)
    yield* Fiber.join(run)
    expect(admitted).toBe(3)
    expect(frame().states[0]).toMatchObject({ log: "1234!" })
  }),
)

it.effect("after a timeout a duplicate proves delivery and the next number can finish", () =>
  Effect.gen(function* () {
    let timedOut = false
    const { host, frame } = yield* machine(({ send }) =>
      Effect.gen(function* () {
        timedOut = Option.isNone(yield* Effect.timeoutOption(send(one), 10))
        yield* send(Tick, { digit: 2 })
      }),
    )
    let first = true
    const run = yield* ActivityHost.run({
      ...host,
      submit: (s) =>
        Effect.flatMap(host.submit(s), (d) => {
          if (!first) return Effect.succeed(d)
          first = false
          return Effect.fail(offline)
        }),
    }).pipe(Effect.forkChild)
    yield* TestClock.adjust(60)
    yield* Fiber.join(run)
    expect(timedOut).toBe(true)
    expect(frame().states[0]).toMatchObject({ log: "12!" })
  }),
)

for (const end of ["interrupted", "replaced", "closed"])
  it.effect("a blocked emission stops when its owner is " + end, () =>
    Effect.gen(function* () {
      const { host, scope } = yield* machine(({ emit }) => emit(one))
      let live = true
      let calls = 0
      const run = yield* ActivityHost.run({
        ...host,
        current: () => live,
        submit: () =>
          Effect.suspend(() => {
            calls++
            return Effect.fail(offline)
          }),
      }).pipe(Effect.forkChild)
      yield* TestClock.adjust(100)
      expect(calls).toBe(2)
      if (end === "interrupted") yield* Fiber.interrupt(run)
      if (end === "replaced") live = false
      if (end === "closed") yield* Scope.close(scope, Exit.void)
      yield* TestClock.adjust(10_000)
      expect(Exit.hasInterrupts(yield* Fiber.await(run))).toBe(true)
      expect(calls).toBe(2)
    }),
  )

it.effect(
  "a defect during interrupted encoding reaches the host log and preserves interruption IDs",
  () => {
    const log = journal()
    return Effect.gen(function* () {
      const { host, frame } = yield* machine(({ emit }) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(emit(one))
          if (Exit.isSuccess(exit)) throw new Error("Expected interruption")
          expect(Cause.hasDies(exit.cause)).toBe(true)
          expect(Cause.interruptors(exit.cause)).toEqual(new Set([71, 72]))
          expect(Cause.pretty(exit.cause)).not.toContain("encoding-secret")
        }),
      )
      const cause = Cause.combine(Cause.die(new Error("encoding-secret")), Cause.interrupt(71))
      yield* ActivityHost.run({
        ...host,
        encode: () => Effect.failCause(Cause.combine(cause, Cause.interrupt(72))),
      })
      expect(log.about("encoding-secret")).toHaveLength(1)
      expect(frame().states[0]).toMatchObject({ log: "!" })
    }).pipe(Effect.provide(log.logger))
  },
)

it.effect("an uncaught mixed encoding failure reaches the current owner in reason order", () => {
  const log = journal()
  return Effect.gen(function* () {
    const { host, frame } = yield* machine(({ emit }) => emit(one))
    const note = Context.Reference("test/EncodingNote", { defaultValue: () => "" })
    const cause = Cause.annotate(
      Cause.combine(Cause.die(new Error("encoding-secret")), Cause.interrupt(71)),
      Context.make(note, "annotation-secret"),
    )
    yield* ActivityHost.run({ ...host, encode: () => Effect.failCause(cause) })
    const state = frame().states[0]
    expect(state).toMatchObject({
      log: "defect",
      incident: {
        cause: {
          reasons: [
            { _tag: "Die", defect: { _tag: "ActivityHandlerDefect" } },
            { _tag: "Interrupt", fiberId: 71 },
          ],
        },
      },
    })
    const { incident } = yield* Schema.decodeUnknownEffect(Schema.Struct({ incident: Incident.Record }))(
      state,
    )
    for (const reason of incident.cause.reasons) expect(reason.annotations.has(note.key)).toBe(false)
    expect(Cause.pretty(incident.cause)).not.toContain("encoding-secret")
    expect(JSON.stringify(state)).not.toContain("encoding-secret")
    expect(log.about("encoding-secret")).toHaveLength(1)
  }).pipe(Effect.provide(log.logger))
})

it.effect("a malformed event in memory can be corrected before its first delivery", () =>
  Effect.gen(function* () {
    const engine = yield* Engine.StatechartEngine
    const caught: string[] = []
    yield* meter.register({
      activities: {
        Count: ({ send, emit }) =>
          Effect.gen(function* () {
            yield* send(Tick, bad, { discard: true }).pipe(
              Effect.catchTag("MalformedEvent", (error) => {
                caught.push(error._tag)
                return send(one)
              }),
            )
            yield* emit(Tick, bad).pipe(
              Effect.catchTag("MalformedEvent", (error) => {
                caught.push(error._tag)
                return emit(one)
              }),
            )
          }),
      },
    })
    yield* engine.start(meter.name, "one")
    const done = yield* waitFor(engine, meter.name, "one", (frame) => !frame.activities.length)
    expect(done.states[0]).toMatchObject({ log: "1!" })
    expect(caught).toEqual(["MalformedEvent", "MalformedEvent"])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

for (const source of ["send", "emit", "outside"])
  it.effect("an unhandled MalformedEvent from " + source + " bypasses modeled Activity errors", () =>
    Effect.gen(function* () {
      const handler = Count.of(({ send, emit }) =>
        source === "send"
          ? Effect.asVoid(send(Tick, bad))
          : source === "emit"
            ? emit(Tick, bad)
            : Effect.fail(new Engine.MalformedEvent(owner)),
      )
      const { host, frame } = yield* machine(handler)
      expect(yield* Effect.flip(ActivityHost.run(host))).toMatchObject({
        _tag: "StepDefect",
        phase: "Export",
      })
      expect(frame().seq).toBe(1)
      const ops = yield* Engine.StatechartOps
      yield* meter.register({ activities: { Count: handler } })
      yield* (yield* Engine.StatechartEngine).start(meter.name, "one")
      yield* TestClock.adjust(1)
      expect(yield* ops.listParked(meter.name)).toHaveLength(1)
    }).pipe(Effect.provide(Engine.layerMemory)),
  )
