import { expect, it } from "@effect/vitest"
import { Cause, Context, DateTime, Effect, Exit, Option, Result, Schema, SchemaGetter } from "effect"
import {
  Activity,
  Component,
  HistoryDefault,
  Migration,
  Rules,
  Simulator,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { compile, Kernel, Snapshot, type Decision } from "@radiantops/motive/driver"
import { expectTypeOf } from "expect-type"
import { regular, rollback, upgrade, visitor, Write } from "./early-cancel.js"

function defect<A, E, R>(effect: Effect.Effect<A, E, R>, law: string) {
  return Effect.map(Effect.exit(effect), (exit) => {
    if (Exit.isSuccess(exit)) throw Error("expected " + law)
    expect(Cause.squash(exit.cause)).toMatchObject({ _tag: law })
  })
}

class Review extends State.Compound<Review>()("Review") {
  static states = States.make(() => [Both, Rest, Approved, Denied])
}
class Both extends State.Parallel<Both>()("Both") {
  static states = States.make(() => [Legal, Editorial])
}
class Legal extends State.Atomic<Legal>()("Legal") {}
class Editorial extends State.Atomic<Editorial>()("Editorial") {}
class Rest extends State.Atomic<Rest>()("Rest") {}
class Approved extends State.Done<Approved>()("Approved", Schema.Int) {}
class Denied extends State.Error<Denied>()("Denied", Schema.String) {}
const review = Statechart.make(Review)
const root = new Review()
const approved = new Approved({ value: 12 })
it.effect(
  "restores in document order and refuses incomplete, duplicate, foreign and settled Running configurations",
  () =>
    Effect.gen(function* () {
      const both = new Both()
      const legal = new Legal()
      const edit = new Editorial()
      const restored = yield* review.restore({ _tag: "Running", configuration: [edit, both, legal, root] })
      expect(restored.configuration).toEqual([root, both, legal, edit])
      yield* defect(
        review.restore({ _tag: "Running", configuration: [root, legal] }),
        "SnapshotParentMustBeActive",
      )
      yield* defect(
        review.restore({ _tag: "Running", configuration: [root, both, legal] }),
        "SnapshotParallelMustSelectEveryRegion",
      )
      yield* defect(
        review.restore({ _tag: "Running", configuration: [root] }),
        "SnapshotCompoundMustSelectOne",
      )
      yield* defect(
        review.restore({ _tag: "Running", configuration: [root, new Rest(), approved] }),
        "SnapshotCompoundMustSelectOne",
      )
      yield* defect(
        review.restore({ _tag: "Running", configuration: [root, root] }),
        "InvalidConfiguration",
      )
      class OtherReview extends State.Compound<OtherReview>()("Review") {}
      yield* defect(
        review.restore({ _tag: "Running", configuration: [new OtherReview(), new Rest()] }),
        "InvalidConfiguration",
      )
      yield* defect(review.restore({ _tag: "Running", configuration: [] }), "SnapshotMustHaveRoot")
      yield* defect(
        review.restore({ _tag: "Running", configuration: [root, approved] }),
        "RunningSnapshotMustBeUnsettled",
      )
      const bad = new Approved({ value: 4 })
      Object.assign(bad, { value: 1.5 })
      yield* defect(
        review.restore({ _tag: "Done", configuration: [root, bad], value: 4 }),
        "InvalidConfiguration",
      )
    }),
)
it.effect("distinguishes each terminal result, checking the selected outcome and cause", () =>
  Effect.gen(function* () {
    const denied = new Denied({ error: "no" })
    const done = yield* review.restore({ _tag: "Done", configuration: [approved, root], value: 12 })
    expect(done).toMatchObject({ _tag: "Done", value: 12 })
    expect(
      yield* review.restore({ _tag: "Error", configuration: [root, denied], cause: Cause.fail("no") }),
    ).toMatchObject({ _tag: "Error" })
    expect(
      yield* review.restore({ _tag: "Escalated", configuration: [], cause: Cause.die("oops") }),
    ).toMatchObject({ _tag: "Escalated" })
    expect(yield* review.restore({ _tag: "Cancelled", configuration: [] })).toMatchObject({
      _tag: "Cancelled",
    })
    expect(yield* review.restore({ _tag: "Interrupted", configuration: [] })).toMatchObject({
      _tag: "Interrupted",
    })
    yield* defect(
      review.restore({ _tag: "Done", configuration: [root, denied], value: 5 }),
      "SnapshotMustMatchStatus",
    )
    yield* defect(
      review.restore({ _tag: "Done", configuration: [root, approved], value: 0.5 }),
      "InvalidTerminalResult",
    )
    yield* defect(
      review.restore({ _tag: "Error", configuration: [root, denied], cause: Cause.die("oops") }),
      "InvalidTerminalResult",
    )
    yield* defect(
      review.restore({ _tag: "Error", configuration: [], cause: Cause.fail("no") }),
      "SnapshotMustHaveRoot",
    )
  }),
)

class Rate extends Context.Service<Rate, number>()("test/restore/Rate") {}
const field = Schema.FiniteFromString.pipe(
  Schema.decode({
    decode: SchemaGetter.transformEffect((n) => Effect.map(Rate, (r) => n * r)),
    encode: SchemaGetter.transformEffect((n) => Effect.map(Rate, (r) => n / r)),
  }),
)
class Charge extends State.Atomic<Charge>()("Charge", {
  amount: field,
  lang: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("en"))),
}) {}
const charge = Statechart.make(Charge, {
  input: Schema.Int,
  init: ({ input }) => [new Charge({ amount: input })],
})
it.effect("retains constructor defaults and serviceful destination codecs", () => {
  const restored = charge.restore({ _tag: "Running", configuration: [new Charge({ amount: 7 })] })
  expectTypeOf<Effect.Services<typeof restored>>().toEqualTypeOf<Rate>()
  return Effect.map(Effect.provideService(restored, Rate, 2), (r) => {
    expect(r.configuration[0]).toEqual(new Charge({ amount: 7, lang: "en" }))
  })
})

const Pause = Schema.TaggedStruct("Pause", {})
const historyRules = Rules.of<typeof Desk>()
class Desk extends State.Compound<Desk>()("Desk") {
  static states = States.make(() => [Editing, Paused])
}
class Editing extends State.Compound<Editing>()("Editing") {
  static states = States.make(() => [Draft, Last, Shallow])
  static rules = historyRules(this, ({ on }) => [on(Pause, Paused)])
}
class Draft extends State.Atomic<Draft>()("Draft") {}
class Last extends State.DeepHistory()("Last") {
  static default = HistoryDefault.make(this, () => Draft)
}
class Shallow extends State.ShallowHistory()("Shallow") {
  static default = HistoryDefault.make(this, () => Draft)
}
class Paused extends State.Atomic<Paused>()("Paused") {}
const desk = Statechart.make(Desk, { accepts: [Pause] })
it.effect("requires the original history collection and validates every carried bookmark", () =>
  Effect.gen(function* () {
    const initial = yield* Simulator.make(desk)
    const snapshot = Result.getOrThrow(initial.send(Pause.make({}))).snapshot
    const input = Migration.source({ chart: desk, snapshot })
    expect(input.history).toHaveLength(2)
    const migrate = (
      policy: (ids: readonly string[]) => NonNullable<Migration.RestoreInput<typeof Desk>["history"]>,
    ) =>
      Migration.make({
        migrationId: "move",
        from: desk,
        to: desk,
        rejection: Schema.Never,
        migrate: (s) =>
          desk.restore({
            _tag: "Running",
            configuration: [new Desk(), new Paused()],
            history: policy(s.history),
          }),
      })
    yield* defect(
      Migration.evaluate(
        migrate((ids) => Migration.History.clear([...ids])),
        input,
      ),
      "MigrationHistoryMustMatchSource",
    )
    const cleared = yield* Migration.prepare(migrate(Migration.History.clear), input)
    expect(cleared.snapshot.history).toEqual({})
    const kept = yield* Migration.prepare(
      migrate(([a, b]) => [Migration.History.carry(a!, Last), Migration.History.clearRecord(b!)]),
      input,
    )
    expect(Object.values(kept.snapshot.history)).toEqual([Object.values(snapshot.history)[0]])
    yield* defect(
      Migration.evaluate(
        migrate(([a, b]) => [Migration.History.carry(a!, Shallow), Migration.History.clearRecord(b!)]),
        input,
      ),
      "MigrationHistoryMustMatchDestination",
    )
    yield* defect(
      Migration.evaluate(
        migrate(([a, b]) => [Migration.History.carry(a!, Draft), Migration.History.clearRecord(b!)]),
        input,
      ),
      "MigrationHistoryMustMatchDestination",
    )
  }),
)

const Tick = Timer.relative("Tick", { input: Schema.Int })
const Later = Tick.as("Later")
const Many = Tick.each("Many")
const clockRules = Rules.of<typeof Clock>()
class Clock extends State.Atomic<Clock>()("Clock") {
  static rules = clockRules(this, ({ arm, on }) => [arm(Tick, () => 3), on(Tick.Done)])
}
const clock = Statechart.make(Clock)
const Wait = Schema.TaggedStruct("Wait", {})
const newerRules = Rules.of<typeof NewClock>()
class NewClock extends State.Atomic<NewClock>()("Clock") {
  static rules = newerRules(this, ({ arm, on }) => [arm(Later, () => 8), on(Later.Done), on(Wait)])
}
const newer = Statechart.make(NewClock, { accepts: [Wait] })
const migration = (action: "Retain" | "Replace") =>
  Migration.make({
    from: clock,
    to: newer,
    migrationId: "new-clock",
    rejection: Schema.Never,
    migrate: (s) => {
      const timer = Option.getOrThrow(s.timer(Tick))
      return newer.restore({
        _tag: "Running",
        configuration: [new NewClock()],
        dispositions: {
          tick: action === "Retain" ? Migration.retain(timer, Later) : Migration.replace(timer, Later),
        },
      })
    },
  })
const retainedClock = Effect.gen(function* () {
  const { snapshot } = yield* Simulator.make(clock, { timers: { Tick: 20 } })
  const kept = yield* Migration.prepare(migration("Retain"), Migration.source({ chart: clock, snapshot }))
  return { original: snapshot.timers[0]!, kept }
})
it.effect("forks a retained timer with its original ref and a fresh virtual deadline after a rename", () =>
  Effect.gen(function* () {
    const { original, kept } = yield* retainedClock
    const fork = yield* Simulator.fromSnapshot(newer, kept.snapshot, {
      startAt: DateTime.makeUnsafe(100),
      timers: {
        Tick: ({ address, input }) => {
          expect(address.occurrence).toBe("Later")
          expect(input).toBe(3)
          return 50
        },
      },
    })
    expect(fork.snapshot.timers).toEqual([{ ...original, deadline: 150 }])
    const early = Result.getOrThrow(fork.advance(49))
    expect(early.snapshot.seq).toBe(kept.snapshot.seq)
    const due = Result.getOrThrow(early.advance(1))
    expect(due.snapshot.seq).toBe(kept.snapshot.seq + 1)
    expect(due.snapshot.timers).toEqual([])
    const waiting = Result.getOrThrow(early.send(Wait.make({})))
    const again = yield* Simulator.fromSnapshot(newer, waiting.snapshot, { timers: { Tick: 10 } })
    const fired = Result.getOrThrow(again.fireTimer(Later, { ref: original.ref }))
    expect(fired.snapshot.timers).toEqual([])
    expect(fired.snapshot.seq).toBe(waiting.snapshot.seq + 1)
    expect(kept.snapshot.timers).toEqual([original])
  }),
)
it.effect("requires validated alias evidence for a timer from another mount", () =>
  Effect.gen(function* () {
    const { kept } = yield* retainedClock
    const { program, instanceId, seq, active, data, facets } = kept.snapshot
    const decoded = new Snapshot.Frame(program, instanceId, seq, active, data, facets)
    const fork = Simulator.fromSnapshot(newer, decoded, { timers: { Tick: 10 } })
    expect(yield* Effect.flip(fork)).toMatchObject({ _tag: "InvalidOccurrenceRef" })
    Migration.validate(program, decoded, kept.aliases)
    expect(Result.getOrThrow((yield* fork).fireTimer(Later)).snapshot.timers).toEqual([])
  }),
)
it.effect("forks an unchanged timer without an alias", () =>
  Effect.gen(function* () {
    const { snapshot } = yield* Simulator.make(clock, { timers: { Tick: 20 } })
    const unchanged = Migration.make({
      from: clock,
      to: clock,
      migrationId: "keep-clock",
      rejection: Schema.Never,
      migrate: (s) =>
        clock.restore({
          _tag: "Running",
          configuration: [new Clock()],
          dispositions: [Migration.retain(Option.getOrThrow(s.timer(Tick)), Tick)],
        }),
    })
    const kept = yield* Migration.prepare(unchanged, Migration.source({ chart: clock, snapshot }))
    expect(kept.aliases).toEqual([])
    const fork = yield* Simulator.fromSnapshot(clock, kept.snapshot, { timers: { Tick: 10 } })
    expect(Result.getOrThrow(fork.advance(10)).snapshot.timers).toEqual([])
    expect(Result.getOrThrow(fork.fireTimer(Tick)).snapshot.timers).toEqual([])
  }),
)
it.effect("retains a renamed timer and its old delivery, replaces once, or removes its deadline", () =>
  Effect.gen(function* () {
    const { snapshot } = yield* Simulator.make(clock, { timers: { Tick: 20 } })
    const input = Migration.source({ chart: clock, snapshot })
    const original = snapshot.timers[0]!
    const kept = yield* Migration.prepare(migration("Retain"), input)
    expect(kept.snapshot.timers[0]).toEqual(original)
    const header = {
      mountId: input.work[0]!.mountId,
      packet: { _tag: "Timer" as const, ref: original.ref, attempt: 1 },
    }
    expect(Migration.resolve(kept.snapshot, header, kept.aliases)?.ref).toBe(original.ref)
    let calls = 0
    const fresh = yield* Migration.prepare(migration("Replace"), input, {
      resolveTimer: ({ timer }) =>
        Effect.sync(() => {
          expect(timer.input).toBe(8)
          calls++
          return DateTime.makeUnsafe(99)
        }),
    })
    expect(calls).toBe(1)
    expect(fresh.snapshot.timers[0]).toMatchObject({ attempt: 1, deadline: 99, input: 8, revision: 2 })
    expect(Migration.resolve(fresh.snapshot, header, fresh.aliases)).toBeUndefined()
    yield* defect(Migration.prepare(migration("Replace"), input), "MigrationTimerResolutionRequired")
    expect(
      yield* Effect.flip(
        Migration.prepare(migration("Replace"), input, { resolveTimer: () => Effect.fail("clock-down") }),
      ),
    ).toBe("clock-down")
    const cancel = Migration.make({
      from: clock,
      to: clock,
      migrationId: "stop",
      rejection: Schema.Never,
      migrate: (s) =>
        clock.restore({
          _tag: "Running",
          configuration: [new Clock()],
          dispositions: [Migration.cancel(Option.getOrThrow(s.timer(Tick)))],
        }),
    })
    expect((yield* Migration.prepare(cancel, input)).snapshot.timers).toEqual([])
  }),
)

it.effect(
  "rejects a copied token, borrowed claim, duplicate or omitted timer and a copied empty history",
  () =>
    Effect.gen(function* () {
      const { snapshot } = yield* Simulator.make(clock, { timers: { Tick: 20 } })
      const input = Migration.source({ chart: clock, snapshot })
      const borrowed = Option.getOrThrow(input.timer(Tick))
      Migration.make({
        from: clock,
        to: clock,
        migrationId: "borrow",
        rejection: Schema.Never,
        migrate: () =>
          clock.restore({
            _tag: "Running",
            configuration: [new Clock()],
            // @ts-expect-error This token was obtained outside the callback.
            dispositions: [Migration.cancel(borrowed)],
          }),
      })
      const make = (choose: (token: Migration.TimerToken) => readonly Migration.Disposition[]) =>
        Migration.make({
          from: clock,
          to: clock,
          migrationId: "duplicate",
          rejection: Schema.Never,
          migrate: (s) =>
            clock.restore({
              _tag: "Running",
              configuration: [new Clock()],
              dispositions: choose(Option.getOrThrow(s.timer(Tick))),
            }),
        })
      yield* defect(
        Migration.evaluate(
          make(() => [Migration.cancel(borrowed)]),
          input,
        ),
        "MigrationDispositionMustBelongToSource",
      )
      yield* defect(
        Migration.evaluate(
          make((t) => [
            // @ts-expect-error Copying public fields omits the nominal token.
            Migration.cancel({ kind: t.kind, reference: t.reference, record: t.record, key: t.key }),
          ]),
          input,
        ),
        "MigrationTokenMustBelongToSource",
      )
      yield* defect(
        Migration.evaluate(
          make((t) => [Migration.cancel(t), Migration.cancel(t)]),
          input,
        ),
        "MigrationTimerDispositionMustBeUnique",
      )
      yield* defect(
        Migration.evaluate(
          make(() => []),
          input,
        ),
        "MigrationSourceTimerMustBeDispositioned",
      )
      const clear = Migration.make({
        ...migration("Retain"),
        migrate: (s) =>
          newer.restore({
            _tag: "Running",
            configuration: [new NewClock()],
            history: Migration.History.clear([...s.history]),
            dispositions: [Migration.cancel(Option.getOrThrow(s.timer(Tick)))],
          }),
      })
      yield* defect(Migration.evaluate(clear, input), "MigrationHistoryMustMatchSource")
      // @ts-expect-error Ordinary keyed sites require a key.
      expect(Option.isNone(input.timer(Many))).toBe(true)
      // @ts-expect-error A single has no member key.
      expect(Option.isNone(input.timer(Tick, "extra"))).toBe(true)
      // @ts-expect-error Single and keyed destinations cannot be crossed.
      expect(Migration.retain(borrowed, Many)).toBeDefined()
    }),
)

const Job = Activity.make("Job", { success: Schema.Never })
const jobRules = Rules.of<typeof Owner>()
class Owner extends State.Atomic<Owner>()("Owner") {
  static rules = jobRules(this, ({ invoke }) => [invoke(Job)])
}
const owner = Statechart.make(Owner)
it.effect(
  "preserves running activity identity, refuses direct replacement and schedules a stop on cancellation",
  () =>
    Effect.gen(function* () {
      const { snapshot } = yield* Simulator.make(owner)
      const input = Migration.source({ chart: owner, snapshot })
      const declare = (choose: (t: Migration.ActivityToken) => Migration.Disposition) =>
        Migration.make({
          from: owner,
          to: owner,
          migrationId: "job",
          rejection: Schema.Never,
          migrate: (s) =>
            owner.restore({
              _tag: "Running",
              configuration: [new Owner()],
              dispositions: [choose(Option.getOrThrow(s.activity(Job)))],
            }),
        })
      yield* defect(
        Migration.evaluate(
          declare((t) => Migration.replace(t, Job)),
          input,
        ),
        "MigrationRunningActivityCannotReplace",
      )
      const kept = yield* Migration.prepare(
        declare((t) => Migration.retain(t, Job)),
        input,
      )
      expect(kept.snapshot.activities).toEqual(snapshot.activities)
      const stopped = yield* Migration.prepare(declare(Migration.cancel), input)
      expect(stopped.snapshot.activities).toEqual([])
      expect(stopped.plan).toEqual([{ _tag: "Stop", member: snapshot.activities[0] }])
    }),
)

const Alarm = Timer.relative("Alarm")
const Watch = Component.make(() => {
  const rules = Rules.of<typeof Watch>()
  class Watch extends State.Atomic<Watch>()("Watch") {
    static rules = rules(this, ({ arm, invoke, on }) => [arm(Alarm), invoke(Job), on(Alarm.Done)])
  }
  return Watch
})
class Left extends Watch.as<Left>()("Left") {}
class Right extends Watch.as<Right>()("Right") {}
class Watches extends State.Parallel<Watches>()("Watches") {
  static states = States.make(() => [Left, Right])
}
const watches = Statechart.make(Watches)
it.effect("requires a placement for shared timers and activities", () =>
  Effect.gen(function* () {
    const { snapshot } = yield* Simulator.make(watches, { timers: { Alarm: 20 } })
    const input = Migration.source({ chart: watches, snapshot })
    expect(Option.isNone(input.timer(Alarm))).toBe(true)
    expect(Option.isNone(input.activity(Job))).toBe(true)
    const left = Option.getOrThrow(input.timer(Left.timers.Alarm))
    const right = Option.getOrThrow(input.timer(Right.timers.Alarm))
    expect(left.record.ref).not.toBe(right.record.ref)
    const change = Migration.make({
      migrationId: "watch",
      from: watches,
      to: watches,
      rejection: Schema.Never,
      migrate: (s) =>
        watches.restore({
          _tag: "Running",
          configuration: [new Left(), new Right(), new Watches()],
          dispositions: [
            Migration.cancel(Option.getOrThrow(s.timer(Left.timers.Alarm))),
            Migration.retain(Option.getOrThrow(s.timer(Right.timers.Alarm)), Right.timers.Alarm),
            Migration.cancel(Option.getOrThrow(s.activity(Right.activities.Job))),
            Migration.retain(Option.getOrThrow(s.activity(Left.activities.Job)), Left.activities.Job),
          ],
        }),
    })
    const kept = yield* Migration.prepare(change, input)
    expect(kept.snapshot.timers).toMatchObject([{ ref: right.record.ref, deadline: 20 }])
    expect(kept.snapshot.activities).toMatchObject([
      { ref: Option.getOrThrow(input.activity(Left.activities.Job)).record.ref },
    ])
  }),
)

class Origin extends State.Atomic<Origin, { readonly origin: unique symbol }>()("Same") {}
class Foreign extends State.Atomic<Foreign, { readonly foreign: unique symbol }>()("Same") {}
const nominal = Statechart.make(Origin)
it.effect(
  "rejects a branded foreign constructor, non-occupiable History, and an invalid typed terminal payload",
  () =>
    Effect.gen(function* () {
      yield* defect(
        // @ts-expect-error Two equal tags do not erase a distinct identity.
        nominal.restore({ _tag: "Running", configuration: [new Foreign()] }),
        "InvalidConfiguration",
      )
      yield* defect(
        // @ts-expect-error A history declaration can never be active.
        desk.restore({ _tag: "Running", configuration: [new Desk(), Last] }),
        "InvalidConfiguration",
      )
      yield* defect(
        // @ts-expect-error Done has a numeric result.
        review.restore({ _tag: "Done", configuration: [root, approved], value: "12" }),
        "InvalidTerminalResult",
      )
      yield* defect(
        // @ts-expect-error Terminal results still require a configuration.
        review.restore({ _tag: "Cancelled" }),
        "InvalidConfiguration",
      )
    }),
)

const unstarted = new Snapshot.Frame(compile(visitor), "one", 1, [], {}, Snapshot.empty, "Interrupted")
it.effect("a machine that ended before it started is migrated without Resources", () =>
  Effect.gen(function* () {
    const input = Migration.source({ chart: visitor, snapshot: unstarted })
    const later: Effect.Effect<Decision> = Migration.prepare(upgrade, input)
    const { snapshot } = yield* later
    expect(snapshot).toMatchObject({ _tag: "Interrupted", seq: 2, configuration: [] })
    expect(snapshot.facets.delegations).toEqual({})
    const back: Effect.Effect<Decision> = Migration.prepare(
      rollback,
      Migration.source({ chart: regular, snapshot }),
    )
    expect((yield* back).snapshot).toMatchObject({ _tag: "Interrupted", seq: 3, configuration: [] })
  }),
)

class Stranger extends State.Atomic<Stranger>()("Visitor") {}
/** An earlier visitor that needs nothing. */
const stranger = Statechart.make(Stranger)
it.effect("a machine that started, or that is given states, must have its Resources", () =>
  Effect.gen(function* () {
    const configuration = [new regular.root()]
    const running = regular.restore({ _tag: "Running", configuration })
    const stopped = regular.restore({ _tag: "Interrupted", configuration })
    const empty = regular.restore({ _tag: "Interrupted", configuration: [] })
    for (const result of [running, stopped]) {
      const change = Migration.make({ ...upgrade, migrate: () => result })
      const input = Migration.source({ chart: visitor, snapshot: unstarted })
      yield* defect(Migration.evaluate(change, input), "ResourceRequirementsNotClosed")
    }
    const { snapshot } = yield* Simulator.make(stranger)
    const { program, instanceId, seq, active, data, facets } = snapshot
    const ended = new Snapshot.Frame(program, instanceId, seq, active, data, facets, "Interrupted")
    for (const started of [snapshot, ended])
      for (const result of [running, stopped, empty]) {
        const change = Migration.make({ ...upgrade, from: stranger, migrate: () => result })
        const input = Migration.source({ chart: stranger, snapshot: started })
        yield* defect(Migration.evaluate(change, input), "ResourceRequirementsNotClosed")
      }
  }),
)

it.effect("a machine that started keeps its Resources when a migration ends it without states", () =>
  Effect.gen(function* () {
    const delegations = { [JSON.stringify(["Pen", "Shared", "Input"])]: { provider: "desk" } }
    const { snapshot } = Kernel.boot(compile(visitor), undefined, { delegations })
    const change = Migration.make({
      ...upgrade,
      migrate: (source) =>
        regular.restore({
          _tag: "Interrupted",
          configuration: [],
          dispositions: [Migration.cancel(Option.getOrThrow(source.activity(Write)))],
        }),
    })
    const later: Effect.Effect<Decision> = Migration.prepare(
      change,
      Migration.source({ chart: visitor, snapshot }),
    )
    const ended = (yield* later).snapshot
    expect(ended.facets.delegations).toEqual(delegations)
    const back: Effect.Effect<Decision> = Migration.prepare(
      rollback,
      Migration.source({ chart: regular, snapshot: ended }),
    )
    expect((yield* back).snapshot.facets.delegations).toEqual(delegations)
  }),
)

it.effect("keeps the original refs when cancelling renamed timer and Activity family members", () =>
  Effect.gen(function* () {
    const Next = Schema.TaggedStruct("Next", {})
    const Jobs = Job.each("Jobs")
    const LaterJobs = Job.each("LaterJobs")
    const LaterTicks = Tick.each("LaterTicks")
    class First extends State.Atomic<First>()("Schedule") {
      static rules = Rules.of<typeof First>()(this, ({ invoke, arm }) => [
        arm(Many, () => ({ a: 3 })),
        invoke(Jobs, () => ["a"]),
      ])
    }
    class Second extends State.Atomic<Second>()("Schedule") {
      static rules = Rules.of<typeof Second>()(this, ({ invoke, arm, on }) => [
        arm(LaterTicks, () => ({ a: 3 })),
        invoke(LaterJobs, () => ["a"]),
        on(Next),
      ])
    }
    const from = Statechart.make(First)
    const to = Statechart.make(Second, { accepts: [Next] })
    const { snapshot } = yield* Simulator.make(from, { timers: { Tick: 20 } })
    const move = Migration.make({
      migrationId: "rename-families",
      from,
      to,
      rejection: Schema.Never,
      migrate: (s) =>
        to.restore({
          _tag: "Running",
          configuration: [new Second()],
          dispositions: [
            Migration.retain(Option.getOrThrow(s.timer(Many, "a")), LaterTicks),
            Migration.retain(Option.getOrThrow(s.activity(Jobs, "a")), LaterJobs),
          ],
        }),
    })
    const moved = yield* Migration.prepare(move, Migration.source({ chart: from, snapshot }))
    expect(moved.aliases).toHaveLength(2)
    const cancel = Migration.make({
      migrationId: "cancel-families",
      from: to,
      to,
      rejection: Schema.Never,
      migrate: (s) =>
        to.restore({
          _tag: "Running",
          configuration: [new Second()],
          dispositions: [
            Migration.cancel(Option.getOrThrow(s.timer(LaterTicks, "a"))),
            Migration.cancel(Option.getOrThrow(s.activity(LaterJobs, "a"))),
          ],
        }),
    })
    const stopped = yield* Migration.prepare(
      cancel,
      Migration.source({ chart: to, snapshot: moved.snapshot }),
      { aliases: moved.aliases },
    )
    expect(stopped.aliases).toEqual(moved.aliases)
    const program = stopped.snapshot.program
    const next = Kernel.step(program, stopped.snapshot, { _tag: "Event", event: Next.make({}) })
    expect(next.outcome).toBe("Handled")
    expect(next.plan).toEqual([])
    for (const member of [...snapshot.timers, ...snapshot.activities]) {
      expect(Snapshot.member(next.snapshot, member.mount, "a")).toMatchObject({
        ref: member.ref,
        status: "Settled",
        exit: Exit.interrupt(),
      })
    }
    Migration.validate(program, next.snapshot, stopped.aliases)
  }),
)

it.effect("drops aliases when cancelling and unmapping renamed timer and Activity family members", () =>
  Effect.gen(function* () {
    const Next = Schema.TaggedStruct("Next", {})
    const Jobs = Job.each("Jobs")
    const LaterJobs = Job.each("LaterJobs")
    const LaterTicks = Tick.each("LaterTicks")
    class First extends State.Atomic<First>()("Schedule") {
      static rules = Rules.of<typeof First>()(this, ({ invoke, arm }) => [
        arm(Many, () => ({ a: 3 })),
        invoke(Jobs, () => ["a"]),
      ])
    }
    class Second extends State.Atomic<Second>()("Schedule", { keep: Schema.Boolean }) {
      static rules = Rules.of<typeof Second>()(this, ({ invoke, arm, on }) => [
        arm(LaterTicks, ({ state }) => (state.keep ? { a: 3 } : {})),
        invoke(LaterJobs, ({ state }) => (state.keep ? ["a"] : [])),
        on(Next),
      ])
    }
    const from = Statechart.make(First)
    const to = Statechart.make(Second, {
      input: Schema.Boolean,
      init: ({ input }) => [new Second({ keep: input })],
      accepts: [Next],
    })
    const { snapshot } = yield* Simulator.make(from, { timers: { Tick: 20 } })
    const move = Migration.make({
      migrationId: "rename-families-drop",
      from,
      to,
      rejection: Schema.Never,
      migrate: (s) =>
        to.restore({
          _tag: "Running",
          configuration: [new Second({ keep: true })],
          dispositions: [
            Migration.retain(Option.getOrThrow(s.timer(Many, "a")), LaterTicks),
            Migration.retain(Option.getOrThrow(s.activity(Jobs, "a")), LaterJobs),
          ],
        }),
    })
    const moved = yield* Migration.prepare(move, Migration.source({ chart: from, snapshot }))
    const drop = Migration.make({
      migrationId: "cancel-and-unmap-families",
      from: to,
      to,
      rejection: Schema.Never,
      migrate: (s) =>
        to.restore({
          _tag: "Running",
          configuration: [new Second({ keep: false })],
          dispositions: [
            Migration.cancel(Option.getOrThrow(s.timer(LaterTicks, "a"))),
            Migration.cancel(Option.getOrThrow(s.activity(LaterJobs, "a"))),
          ],
        }),
    })
    const dropped = yield* Migration.prepare(
      drop,
      Migration.source({ chart: to, snapshot: moved.snapshot }),
      { aliases: moved.aliases },
    )
    expect(dropped.aliases).toEqual([])
    expect(dropped.snapshot.timers).toEqual([])
    expect(dropped.snapshot.activities).toEqual([])
    Migration.validate(dropped.snapshot.program, dropped.snapshot, dropped.aliases)
  }),
)
