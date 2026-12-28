import { expect, it } from "@effect/vitest"
import { Effect, Exit, Option, Schema } from "effect"
import {
  Activity,
  Query,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
} from "@radiantops/motive"
import { Delivery, Kernel, Snapshot, compile } from "@radiantops/motive/driver"
import { ok, waitFor } from "./contract.js"

const pass = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1)))
const Notice = Schema.TaggedStruct("Notice", { pass: Schema.Int })
const receiverRules = Rules.of<typeof Receiver>()
class Receiver extends State.Atomic<Receiver>()("Receiver", {
  pass: Schema.Int,
  received: Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = receiverRules(this, ({ on }) => [
    on(Notice).update(Receiver, ({ event, state }) => ({ received: [...state.received, event.pass] })),
  ])
}
const receiver = Statechart.make(Receiver, {
  input: Schema.Struct({ pass: Schema.Int }),
  accepts: [Notice],
  init: ({ input }) => [new Receiver(input)],
})
const Observe = Activity.make("Observe", {
  input: Schema.Struct({ pass: Schema.Int }),
  success: Schema.Never,
})
const parentRules = Rules.of<typeof Passes>()
class Passes extends State.Atomic<Passes>()("Passes", { pass }) {
  static rules = parentRules(this, ({ spawn, entry, always, invoke }) => [
    spawn(receiver, ({ state }) => ({ pass: state.pass })),
    entry().send(receiver.events.Notice, ({ state }) => ({ pass: state.pass })),
    invoke(Observe, ({ state }) => ({ pass: state.pass })),
    always(Passes, () => ({ pass: 2 }))
      .when(({ state }) => state.pass === 1)
      .reenter(),
  ])
}
const passes = Statechart.make(Passes)
it("same-macrostep re-entry keeps only pass 2 sends and its own Activity identity", () => {
  const d = Kernel.boot(compile(passes), undefined, { trace: true })
  expect(d.plan.filter((p) => p._tag === "Send").map((p) => p.event)).toEqual([Notice.make({ pass: 2 })])
  expect(d.snapshot.children[0]!.input).toEqual({ pass: 2 })
  expect(d.snapshot.activities[0]!.input).toEqual({ pass: 2 })
  for (const m of [d.snapshot.children[0]!, d.snapshot.activities[0]!]) {
    expect(m.microstep).toBe(2)
    const forge = (step: number, ordinal: number) =>
      Delivery.ref(
        "Passes",
        d.snapshot.instanceId,
        d.snapshot.program.mounts[m.mount]!.id,
        undefined,
        1,
        step,
        ordinal,
      )
    expect(forge(2, m.ordinal)).toBe(m.ref)
    expect(forge(1, m.ordinal)).not.toBe(m.ref)
    expect(forge(2, m.ordinal + 1)).not.toBe(m.ref)
    expect(
      Kernel.step(d.snapshot.program, d.snapshot, {
        ...m,
        ref: forge(1, m.ordinal),
        _tag: "ChildOutcome",
        through: 0,
        exit: Exit.succeed(undefined),
      }).outcome,
    ).toBe("Stale")
  }
})
it.effect("a newborn child receives exactly the surviving entry message", () =>
  Effect.gen(function* () {
    const e = yield* Engine.StatechartEngine
    const inputs: number[] = []
    yield* passes.register({
      activities: {
        Observe: ({ input }) =>
          Effect.andThen(
            Effect.sync(() => {
              inputs.push(input.pass)
            }),
            Effect.never,
          ),
      },
    })
    yield* e.register(yield* receiver.registration())
    const client = (yield* passes.client)(Statechart.id("passes"))
    yield* client.start()
    const child = yield* client.child(receiver)
    const s = yield* waitFor(e, receiver.name, child.id, (s) => s.seq >= 2)
    expect(s.states[0]).toMatchObject({ pass: 2, received: [2] })
    expect(inputs).toEqual([2])
  }).pipe(Effect.provide(Engine.layerMemory)),
)

const Run = Activity.make("Run", { sends: [Notice], success: Schema.Void })
const stream = Rules.of<typeof Journal>()
class Journal extends State.Atomic<Journal>()("Journal", {
  values: Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
}) {
  static rules = stream(this, ({ invoke, on }) => [
    invoke(Run),
    on(Notice)
      .when(({ event }) => event.pass > 0)
      .update(Journal, ({ event, state }) => ({ values: [...state.values, event.pass] })),
    on(Run.Done),
  ])
}
const journal = Statechart.make(Journal)
it("requires Begin, an ordered contiguous send prefix and matching Finish across owner changes", () => {
  const program = compile(journal)
  let head = Kernel.boot(program).snapshot
  const m = head.activities[0]!
  const run = { ref: m.ref, attempt: m.attempt }
  const a = { ...run, epoch: 1, delivery: 1 }
  const b = { ...run, epoch: 2, delivery: 2 }
  type Address = typeof a
  function take(packet: Delivery.Progress, ownerEpoch: number, pass = 0) {
    const d = Kernel.step(
      program,
      head,
      {
        _tag: "Progress",
        ...m,
        packet,
        ...(packet._tag === "Send" && { address: "Notice", event: Notice.make({ pass }) }),
      },
      { ownerEpoch },
    )
    expect(d.snapshot === head).toBe(!d.committed)
    head = d.snapshot
    return d.outcome
  }
  function send(who: Address, n: number, pass = n, epoch = who.epoch) {
    return take({ ...who, _tag: "Send", n }, epoch, pass)
  }
  expect(send(a, 1)).toBe("Stale")
  expect(take({ ...a, _tag: "Begin" }, 1)).toBe("Handled")
  expect(send(a, 2)).toBe("Gap")
  for (let n = 1; n <= 4; n++) expect(send(a, n)).toBe("Handled")
  for (const n of [4, 1]) expect(send(a, n)).toBe("Duplicate")
  expect(send({ ...a, epoch: 2 }, 5)).toBe("Stale")
  expect(take({ ...b, _tag: "Begin" }, 2)).toBe("Handled")
  expect(send(a, 5, 5, 2)).toBe("Stale")
  expect(send(b, 5)).toBe("Gap")
  expect(send(b, 1, 0)).toBe("Refused")
  expect(head.activities[0]!.delivery?.through).toBe(1)
  for (let n = 2; n <= 8; n++) expect(send(b, n, n + 10)).toBe("Handled")
  const finish = (delivery: Address, through: number) =>
    Kernel.step(
      program,
      head,
      {
        ...m,
        _tag: "Outcome",
        exit: Exit.succeed(undefined),
        finish: { ...delivery, _tag: "Finish", through },
      },
      { ownerEpoch: 2 },
    )
  expect(finish(a, 4).outcome).toBe("Stale")
  expect(finish(b, 7).outcome).toBe("Gap")
  expect(finish(b, 8).snapshot.activities).toHaveLength(0)
  expect(head.states[0]).toMatchObject({ values: [1, 2, 3, 4, 12, 13, 14, 15, 16, 17, 18] })
})

it.effect("each families reconcile a silent timer firing and allocate generations in key order", () =>
  Effect.gen(function* () {
    const F = Timer.relative("Retire").each("Firings")
    const Delivery = Activity.make("Delivery", { success: Schema.Never }).each("Deliveries")
    const rules = Rules.of<typeof Roster>()
    class Roster extends State.Atomic<Roster>()("Roster") {
      static rules = rules(this, ({ invoke, arm }) => [
        invoke(
          Delivery,
          Query.gen(function* () {
            return Object.entries(yield* F)
              .filter(([, row]) => Option.isNone(row.exit))
              .map(([key]) => key)
          }),
        ),
        arm(F, ({ meta }) =>
          meta.instanceId === "a" ? ["z", "a", "__proto__", ""] : ["a", "", "__proto__", "z"],
        ),
      ])
    }
    const chart = Statechart.make(Roster)
    const start = yield* Simulator.make(chart, { name: "a", timers: { Retire: 100 } })
    const other = yield* Simulator.make(chart, { name: "b", timers: { Retire: 100 } })
    const rows = (s: Snapshot.Frame) => s.timers.map((m) => [m.key, m.ordinal])
    expect(rows(start.snapshot)).toEqual(rows(other.snapshot))
    expect(start.snapshot.timers.map((m) => m.key)).toEqual(["", "__proto__", "a", "z"])
    expect(start.snapshot.activities).toHaveLength(4)
    const fired = ok(start.fireTimer(F, { key: "a" }))
    expect(fired.snapshot.activities.map((m) => m.key)).toEqual(["", "__proto__", "z"])
    expect(fired.snapshot.seq).toBe(2)
    expect(fired.trace.at(-1)?.step?.plan).toContainEqual(
      expect.objectContaining({ _tag: "Stop", member: expect.objectContaining({ key: "a" }) }),
    )
    expect(start.snapshot.activities).toHaveLength(4)
  }),
)
it("suppresses empty child batch completion after owner exit", () => {
  const Empty = receiver.batch("Empty")
  const table = Rules.of<typeof Owner>()
  class Owner extends State.Compound<Owner>()("Owner", { pass }) {
    static states = States.make(() => [Short, Long])
    static rules = table(this, ({ on }) => [on(Empty.Done).update(Owner, () => ({ pass: 99 }))])
  }
  class Short extends State.Atomic<Short>()("Short") {
    static rules = table(this, ({ spawn, always }) => [spawn(Empty, () => ({})), always(Long)])
  }
  class Long extends State.Atomic<Long>()("Long") {}
  const stopped = Kernel.boot(compile(Statechart.make(Owner))).snapshot
  expect(stopped.states[0]).toMatchObject({ pass: 1 })
  expect(stopped.configuration).toEqual(["", "Long"])
})
it("reconciles a full family in constant passes for ignored additions and removals", () => {
  const Clear = Schema.TaggedStruct("Clear", {})
  const Members = Timer.relative("Reminder").each("Members")
  const keys = Array.from({ length: 4096 }, (_, i) => String(i))
  let evaluations = 0
  const rules = Rules.of<typeof Family>()
  class Family extends State.Atomic<Family>()("Family", {
    cleared: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
  }) {
    static rules = rules(this, ({ arm, on }) => [
      arm(Members, ({ state }) => {
        evaluations++
        return state.cleared ? [] : keys
      }),
      on(Clear).update(Family, () => ({ cleared: true })),
    ])
  }
  const program = compile(Statechart.make(Family, { accepts: [Clear] }))
  const full = Kernel.boot(program)
  expect(full.snapshot.timers).toHaveLength(keys.length)
  expect(evaluations).toBe(2)
  evaluations = 0
  const empty = Kernel.step(program, full.snapshot, { _tag: "Event", event: Clear.make({}) })
  expect(empty.snapshot.timers).toHaveLength(0)
  expect(evaluations).toBe(2)
})
it("follows every added member of a full family", () => {
  const size = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
  const Resize = Schema.TaggedStruct("Resize", { size: Schema.Int })
  const Members = Run.each("Members")
  const rules = Rules.of<typeof Family>()
  class Family extends State.Atomic<Family>()("Family", { size, added: size }) {
    static rules = rules(this, ({ invoke, on }) => [
      invoke(Members, ({ state }) => Array.from({ length: state.size }, (_, i) => "member-" + i)),
      on(Resize).update(Family, ({ event }) => ({ size: event.size })),
      on(Members.MemberAdded).update(Family, ({ target }) => ({ added: target.added + 1 })),
      on(Notice),
    ])
  }
  const program = compile(Statechart.make(Family, { accepts: [Resize] }))
  const event = Resize.make({ size: 4096 })
  const full = Kernel.step(program, Kernel.boot(program).snapshot, { _tag: "Event", event })
  expect(full.microsteps).toBe(4098)
  expect(full.snapshot.states[0]).toMatchObject({ added: 4096 })
  Snapshot.validate(program, full.snapshot)
}, 60_000)
it.each(["enters its state again", "adds another member"])(
  "stops an endless loop when an added member %s",
  (cause) => {
    const Members = Run.each("Members")
    const rules = Rules.of<typeof Root>()
    class Root extends State.Compound<Root>()("Root", { pass }) {
      static states = States.make(() => [Working])
    }
    class Working extends State.Atomic<Working>()("Working") {
      static rules = rules(this, ({ invoke, on }) => [
        invoke(
          Members,
          Query.gen(function* () {
            const { pass } = yield* Root
            return Array.from({ length: pass }, (_, i) => "member-" + i)
          }),
        ),
        cause === "adds another member"
          ? on(Members.MemberAdded).update(Root, ({ target }) => ({ pass: target.pass + 1 }))
          : on(Members.MemberAdded, Working).reenter(),
        on(Notice),
      ])
    }
    expect(() => Kernel.boot(compile(Statechart.make(Root)))).toThrow("MicrostepLimitExceeded")
  },
)
it("limits the combined number of keyed members without committing partial births", () => {
  const F = Timer.relative("Limit").each("Limited")
  const J = Run.batch("Jobs")
  const rules = Rules.of<typeof Group>()
  class Group extends State.Atomic<Group>()("Group") {
    static rules = rules(this, ({ invoke, arm, on }) => [
      arm(F, () => ["1", "2"]),
      invoke(J, () => ["3"]),
      on(J.Done),
      on(Notice),
    ])
  }
  const p = compile(Statechart.make(Group))
  expect(() => Kernel.boot(p, undefined, { maximumDynamicOccurrencesPerInstance: 2 })).toThrow(
    "DynamicOccurrenceLimitExceeded",
  )
  expect(
    Kernel.boot(p, undefined, { maximumDynamicOccurrencesPerInstance: 3 }).snapshot.activities,
  ).toHaveLength(1)
})
