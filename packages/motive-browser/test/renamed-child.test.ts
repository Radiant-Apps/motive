import { expect, it } from "@effect/vitest"
import { type Cause, Deferred, Effect, Fiber, Layer, Option, Schedule, Schema } from "effect"
import {
  Activity,
  Migration,
  Retry,
  Rules,
  Runtime,
  State,
  Statechart,
  States,
  Timer,
} from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import { IDBFactory } from "fake-indexeddb"
import { renamedChildSuite, toLast, toNew } from "../../motive/test/renamed-child.js"
import { BrowserMigration, BrowserStatechartEngine, IndexedDbStorage } from "../src/index.js"
import { IndexedDbStorageService, type DutyRow } from "../src/StorageContract.js"

const indexedDB = new IDBFactory()
const storage = (namespace: string) => ({ database: "renamed", namespace, indexedDB })
/** All work that a worker has claimed. */
const claims: DutyRow[] = []
/** While this is set, no worker claims an Activity. */
let paused = false
/** While this is set, the store saves an incident and then loses its answer. */
let loses = false
const engine = <E>(namespace: string, charts: Effect.Effect<void, E, Engine.StatechartEngine>) =>
  BrowserStatechartEngine.layer(Layer.effectDiscard(charts), { beforeReady: Effect.void }).pipe(
    Layer.provide(
      Layer.effect(
        IndexedDbStorageService,
        Effect.map(IndexedDbStorageService, (store) => ({
          ...store,
          claimDuties: (...args: Parameters<typeof store.claimDuties>) =>
            Effect.tap(
              store.claimDuties(
                args[0],
                args[1],
                args[2],
                (job) => !(paused && job.kind === "Activity") && (args[3]?.(job) ?? true),
              ),
              (rows) => Effect.sync(() => claims.push(...rows)),
            ),
          commitPark: (input: Parameters<typeof store.commitPark>[0]) =>
            Effect.tap(store.commitPark(input), () =>
              loses
                ? new Engine.StorageError({
                    ...input.target,
                    operation: "commitPark",
                    phase: "AfterCommit",
                    evidence: [],
                  })
                : Effect.void,
            ),
        })),
      ),
    ),
    Layer.provideMerge(IndexedDbStorage.layer(storage(namespace))),
  )

renamedChildSuite(
  { toNew: BrowserMigration.migrate(toNew), toLast: BrowserMigration.migrate(toLast) },
  engine,
)

const Alert = Schema.TaggedStruct("Alert", {})
const Alarm = Timer.relative("Alarm")
let alarmFails = false
const Call = Activity.make("Call", { success: Schema.Void, error: Schema.String })
const Again = Retry.make("Again", { version: "1" })
const Redial = Schema.TaggedStruct("Redial", {})
const RedialFirst = Schema.TaggedStruct("RedialFirst", {})
const FirstCall = Call.as("FirstCall")
const MovedCall = Call.as("MovedCall")
const rules = Rules.of<typeof Phone>()
class Phone extends State.Parallel<Phone>()("Phone") {
  static states = States.make(() => [Left, Right])
  static rules = rules(this, ({ on, arm }) => [
    arm(Alarm),
    on(Alert).restart(Alarm),
    on(Alarm.Done)
      .when(() => {
        if (alarmFails) {
          alarmFails = false
          throw new Error("broken")
        }
        return true
      })
      .restart(Alarm),
    on(Alarm.Done).restart(Alarm),
  ])
}
class Left extends State.Compound<Left>()("Left") {
  static states = States.make(() => [Calling])
}
class Calling extends State.Atomic<Calling>()("Calling") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(FirstCall).retry(Again),
    on(FirstCall.Done),
    on(FirstCall.Error),
    on(RedialFirst, Calling).reenter(),
  ])
}
class Right extends State.Compound<Right>()("Right") {
  static states = States.make(() => [Idle, Talking])
}
class Idle extends State.Atomic<Idle>()("Idle") {}
class Talking extends State.Atomic<Talking>()("Talking") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(MovedCall).retry(Again),
    on(MovedCall.Done),
    on(MovedCall.Error),
    on(Redial, Talking).reenter(),
  ])
}
const phone = Statechart.make(Phone, { accepts: [Alert, Redial, RedialFirst] })
const moveCall = Migration.make({
  from: phone,
  to: phone,
  migrationId: "move-call",
  rejection: Schema.Never,
  migrate: (source) =>
    phone.restore({
      _tag: "Running",
      configuration: [new Phone(), new Left(), new Calling(), new Right(), new Talking()],
      dispositions: [
        ...Option.toArray(source.timer(Alarm)).map((token) => Migration.retain(token, Alarm)),
        Migration.retain(Option.getOrThrow(source.activity(FirstCall)), MovedCall),
      ],
    }),
})

const swapCalls = Migration.make({
  from: phone,
  to: phone,
  migrationId: "swap-calls",
  rejection: Schema.Never,
  migrate: (source) =>
    phone.restore({
      _tag: "Running",
      configuration: [new Phone(), new Left(), new Calling(), new Right(), new Talking()],
      dispositions: [
        ...Option.toArray(source.timer(Alarm)).map((token) => Migration.retain(token, Alarm)),
        Migration.retain(Option.getOrThrow(source.activity(FirstCall)), MovedCall),
        Migration.retain(Option.getOrThrow(source.activity(MovedCall)), FirstCall),
      ],
    }),
})
/** End the first call, and start another where it was. */
const replaceCall = Migration.make({
  from: phone,
  to: phone,
  migrationId: "replace-call",
  rejection: Schema.Never,
  migrate: (source) =>
    phone.restore({
      _tag: "Running",
      configuration: [new Phone(), new Left(), new Calling(), new Right(), new Idle()],
      dispositions: [
        ...Option.toArray(source.timer(Alarm)).map((token) => Migration.retain(token, Alarm)),
        Migration.cancel(Option.getOrThrow(source.activity(FirstCall))),
      ],
    }),
})

/** An attempt that has started. Once it is `stopped`, its cleanup lasts until `cleaned`. */
interface Started {
  readonly key: string
  readonly at: string
  readonly stopped: Deferred.Deferred<void>
  readonly cleaned: Deferred.Deferred<void>
}
interface Line {
  readonly calls: readonly Started[]
  readonly count: (size: number) => Effect.Effect<number, Cause.TimeoutError>
  readonly send: (_tag: "Alert" | "Redial" | "RedialFirst") => Effect.Effect<unknown, Engine.SendError>
  /** Ends the first attempt of the first call. */
  readonly dropped: Deferred.Deferred<void>
}
/** Start a call. If it moves to another site, a new one starts where it was. */
const calling = <E, R>(
  namespace: string,
  move: boolean,
  steps: (line: Line) => Effect.Effect<unknown, E, R>,
) =>
  Effect.gen(function* () {
    const dropped = yield* Deferred.make<void>()
    const calls: Started[] = []
    const charts = phone.register({
      activities: {
        Call: ({ idempotencyKey, address }) =>
          Effect.gen(function* () {
            const attempt = yield* Runtime.CurrentAttempt
            const [stopped, cleaned] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
            calls.push({ key: idempotencyKey, at: address.occurrence, stopped, cleaned })
            return yield* (
              idempotencyKey !== calls[0]!.key || attempt > 1
                ? Effect.never
                : Effect.andThen(Deferred.await(dropped), Effect.fail("busy"))
            ).pipe(
              Effect.onInterrupt(() =>
                Effect.andThen(Deferred.succeed(stopped, undefined), Deferred.await(cleaned)),
              ),
            )
          }),
      },
      timers: { Alarm: () => (alarmFails ? 1 : 3_600_000) },
      retries: { Again: () => ({ times: 1, schedule: Schedule.spaced(20) }) },
    })
    const count = (size: number) =>
      Effect.sync(() => calls.length).pipe(
        Effect.repeat({ until: (n) => n === size, schedule: Schedule.spaced("10 millis") }),
        Effect.timeout("5 seconds"),
      )
    yield* Effect.gen(function* () {
      const { start, send } = yield* Engine.StatechartEngine
      yield* start(phone.name, "one")
      yield* count(1)
      if (move) {
        yield* BrowserMigration.migrate({ declaration: moveCall, instanceId: "one" })
        yield* count(2)
      }
      yield* steps({ calls, count, send: (_tag) => send(phone.name, "one", { _tag }), dropped })
    }).pipe(
      Effect.ensuring(
        Effect.suspend(() => Effect.forEach(calls, ({ cleaned }) => Deferred.succeed(cleaned, undefined))),
      ),
      Effect.provide(engine(namespace, charts)),
    )
  })

it.live("a moved Activity retries while a new one runs at its old site", () =>
  calling("retry", true, ({ count, dropped }) =>
    Effect.andThen(Deferred.succeed(dropped, undefined), count(3)),
  ),
)

it.live("a moved Activity retries while a new one at its old site cleans up", () =>
  calling("cleanup", true, ({ count, send, dropped }) =>
    Effect.gen(function* () {
      yield* send("RedialFirst")
      yield* Deferred.succeed(dropped, undefined)
      yield* count(3)
    }),
  ),
)

it.live("an Activity waits until a moved one that it replaces has cleaned up", () =>
  calling("replace", true, ({ calls, count, send, dropped }) =>
    Effect.gen(function* () {
      yield* Deferred.succeed(dropped, undefined)
      yield* count(3)
      yield* send("Redial")
      yield* Effect.sleep("200 millis")
      expect(calls).toHaveLength(3)
      yield* Deferred.succeed(calls[2]!.cleaned, undefined)
      yield* count(4)
    }),
  ),
)

it.live("an Activity waits for a cleanup that outlasts two restarts", () =>
  calling("twice", false, ({ calls, count, send }) =>
    Effect.gen(function* () {
      for (let i = 0; i < 2; i++) {
        yield* send("RedialFirst")
        yield* Effect.sleep("200 millis")
      }
      expect(calls).toHaveLength(1)
      yield* Deferred.succeed(calls[0]!.cleaned, undefined)
      yield* count(2)
    }),
  ),
)

it.live("an Activity waits for the cleanup that a migration began before it was given up", () =>
  calling("given-up", false, ({ calls, count, send }) =>
    Effect.gen(function* () {
      const root = { chartName: phone.name, instanceId: "one" }
      const { seq } = yield* (yield* Engine.StatechartEngine).snapshot(phone.name, "one")
      const migrate = BrowserMigration.migrate({ declaration: replaceCall, instanceId: "one" })
      const moving = yield* Effect.forkChild(Effect.exit(migrate))
      yield* Deferred.await(calls[0]!.stopped)
      const epoch = BrowserMigration.deriveEpoch({ root, sourceSeq: seq, migrationId: "replace-call" })
      expect(yield* BrowserMigration.abort({ epoch })).toBe(1)
      yield* send("RedialFirst")
      yield* Effect.sleep("200 millis")
      expect(calls).toHaveLength(1)
      yield* Deferred.succeed(calls[0]!.cleaned, undefined)
      yield* Fiber.join(moving)
      yield* count(2)
    }),
  ),
)

/** Which calls the machine runs, and where. */
const running = Effect.flatMap(Engine.StatechartEngine, ({ snapshot }) =>
  Effect.map(snapshot(phone.name, "one"), ({ activities, program }) =>
    activities.map((m) => ({ key: Identity.digest(m.ref), at: program.mounts[m.mount]!.name })),
  ),
)
it.live("two Activities that swap sites while they wait each start when their new site is free", () =>
  calling("swap", true, ({ calls, count, send }) =>
    Effect.gen(function* () {
      const started = () => calls.slice(2).map(({ key, at }) => ({ key, at }))
      // The first call is at the right now. Both are replaced, and still clean up.
      yield* send("RedialFirst")
      yield* send("Redial")
      yield* Effect.sleep("200 millis")
      yield* BrowserMigration.migrate({ declaration: swapCalls, instanceId: "one" })
      const [left] = yield* running
      expect(started()).toEqual([])
      yield* Deferred.succeed(calls[1]!.cleaned, undefined)
      yield* count(3)
      expect(started()).toEqual([left])
      // Replace the one that still waits. It must not start any more.
      yield* send("Redial")
      yield* Deferred.succeed(calls[0]!.cleaned, undefined)
      yield* count(4)
      expect(started()).toEqual(yield* running)
    }),
  ),
)

const until = <A, E>(read: Effect.Effect<A, E>, done: (value: A) => boolean) =>
  Effect.repeat(read, { until: done, schedule: Schedule.spaced("10 millis") }).pipe(
    Effect.timeout("5 seconds"),
  )
/** Park the machine, which stops both calls, and have an operator resume it. */
const resume = (send: Line["send"]) =>
  Effect.gen(function* () {
    const ops = yield* Engine.StatechartOps
    alarmFails = true
    yield* send("Alert")
    const [incident] = yield* until(ops.listParked(phone.name), (all) => all.length > 0)
    claims.length = 0
    const { target, requestId } = yield* ops.redriveParked({
      target: incident!.target,
      expectedIncidentId: incident!.incidentId,
    })
    yield* until(ops.disposition(target, requestId), (now) => now?.outcome === "ReplayCommitted")
  })
/** Wait until a worker has claimed this many calls since then. */
const claimed = (size: number) =>
  until(
    Effect.sync(() => claims.filter((job) => job.kind === "Activity").length),
    (now) => now === size,
  )
const order = (all: readonly { readonly key: string; readonly at: string }[]) =>
  all.map(({ key, at }) => key + " at " + at).toSorted()

it.live("Activities that a parked machine stopped wait for the cleanup at their new sites", () =>
  calling("parked", true, ({ calls, count, send }) =>
    Effect.gen(function* () {
      yield* resume(send)
      yield* claimed(2)
      yield* BrowserMigration.migrate({ declaration: swapCalls, instanceId: "one" })
      // The first call could start again now, but the second still cleans up at its site.
      yield* Deferred.succeed(calls[0]!.cleaned, undefined)
      yield* Effect.sleep("200 millis")
      expect(calls).toHaveLength(2)
      yield* Deferred.succeed(calls[1]!.cleaned, undefined)
      yield* count(4)
      expect(order(calls.slice(2))).toEqual(order(yield* running))
    }),
  ),
)

for (const when of ["before", "after"] as const)
  it.live(`an Activity does not wait for one that moved away ${when} it could start again`, () =>
    calling("away-" + when, true, ({ calls, count, send }) =>
      Effect.gen(function* () {
        const swap = BrowserMigration.migrate({ declaration: swapCalls, instanceId: "one" })
        paused = when === "before"
        yield* resume(send)
        if (paused) {
          yield* swap
          paused = false
          // Any message makes the worker look for work again.
          yield* send("Alert")
        }
        yield* claimed(2)
        if (when === "after") yield* swap
        // This call replaces one that waits at the left for its first run, which
        // still cleans up at the right.
        yield* send("RedialFirst")
        yield* claimed(3)
        yield* Deferred.succeed(calls[1]!.cleaned, undefined)
        yield* count(3)
        const [left] = yield* running
        expect(calls.slice(2).map(({ key, at }) => ({ key, at }))).toEqual([left])
        yield* Deferred.succeed(calls[0]!.cleaned, undefined)
        yield* count(4)
        expect(order(calls.slice(2))).toEqual(order(yield* running))
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            paused = false
          }),
        ),
      ),
    ),
  )

it.live("an Activity waits for a handler that only its second delivery stopped", () =>
  calling("beside", false, ({ calls, count, send }) =>
    Effect.gen(function* () {
      // The machine is parked, but the worker doesn't learn that and stops nothing.
      loses = true
      yield* resume(send)
      yield* Deferred.await(calls[0]!.stopped)
      yield* claimed(1)
      yield* send("RedialFirst")
      yield* claimed(2)
      yield* Effect.sleep("200 millis")
      expect(calls).toHaveLength(1)
      yield* Deferred.succeed(calls[0]!.cleaned, undefined)
      yield* count(2)
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          loses = false
        }),
      ),
    ),
  ),
)
