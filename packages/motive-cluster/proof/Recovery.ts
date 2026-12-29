import assert from "node:assert/strict"
import { Clock, Deferred, Effect, Option, Schedule, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Activity, Retry, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, type Decision } from "@radiantops/motive/driver"
import { RecoveryReadiness } from "@radiantops/motive-cluster"
import { Mailbox } from "@radiantops/motive-cluster/internal"
import type { Grant, Storage } from "@radiantops/motive-storage/internal"
import { required, until } from "./Lab.js"

const numbers = Schema.Array(Schema.Int).pipe(Schema.withConstructorDefault(Effect.succeed([])))
const Part = Schema.TaggedStruct("Part", { n: Schema.Int })
const Transfer = Activity.make("Transfer", { sends: [Part], success: Schema.Void })
const streamRules = Rules.of<typeof Download>()
class Download extends State.Atomic<Download>()("Download", { received: numbers, completed: numbers }) {
  static rules = streamRules(this, ({ invoke, on }) => [
    invoke(Transfer),
    on(Part).update(Download, ({ state, event }) => ({ received: [...state.received, event.n] })),
    on(Transfer.Done).update(Download, ({ state }) => ({
      completed: [...state.completed, state.received.length],
    })),
  ])
}
const download = Statechart.make(Download)

const childRules = Rules.of<typeof Producer>()
class Producer extends State.Compound<Producer>()("Producer") {
  static states = States.make(() => [Producing, Produced])
}
class Producing extends State.Atomic<Producing>()("Producing") {
  static rules = childRules(this, ({ entry, always }) => [
    entry()
      .emit(Part, () => ({ n: 1 }))
      .emit(Part, () => ({ n: 2 }))
      .emit(Part, () => ({ n: 3 }))
      .emit(Part, () => ({ n: 4 })),
    always(Produced),
  ])
}
class Produced extends State.Done<Produced>()("Produced") {}
const producer = Statechart.make(Producer)
const parentRules = Rules.of<typeof Subscriber>()
class Subscriber extends State.Atomic<Subscriber>()("Subscriber", {
  received: numbers,
  completed: numbers,
}) {
  static rules = parentRules(this, ({ spawn, on }) => [
    spawn(producer),
    on(producer.emits.Part).update(Subscriber, ({ state, event }) => ({
      received: [...state.received, event.n],
    })),
    on(producer.Done).update(Subscriber, ({ state }) => ({
      completed: [...state.completed, state.received.length],
    })),
  ])
}
const subscriber = Statechart.make(Subscriber)

const Bell = Timer.relative("Bell")
const timerRules = Rules.of<typeof Countdown>()
export class Countdown extends State.Compound<Countdown>()("Countdown") {
  static states = States.make(() => [Waiting, Fired])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = timerRules(this, ({ arm, on }) => [arm(Bell), on(Bell.Done, Fired)])
}
class Fired extends State.Done<Fired>()("Fired") {}
export const countdown = Statechart.make(Countdown)

const Bounce = Schema.TaggedStruct("Bounce", { attempt: Schema.Int })
const Submit = Activity.make("Submit", { success: Schema.Void, error: Bounce })
const Backoff = Retry.make("Backoff", { version: "tested" })
const retryRules = Rules.of<typeof Request>()
class Request extends State.Compound<Request>()("Request") {
  static states = States.make(() => [Sending, Sent])
}
class Sending extends State.Atomic<Sending>()("Sending") {
  static rules = retryRules(this, ({ invoke, on }) => [
    invoke(Submit).retry(Backoff),
    on(Submit.Done, Sent),
    on(Submit.Error),
  ])
}
class Sent extends State.Done<Sent>()("Sent") {}
const retry = Statechart.make(Request)
export const scheduledCuts = ["timer", "timer-resume", "retry", "retry-resume"]
export const overdueCuts = [
  "timer-overdue",
  "timer-overdue-resume",
  "retry-overdue",
  "retry-overdue-resume",
]
export const cuts = [
  "activity",
  "activity-resume",
  "child",
  "child-resume",
  ...scheduledCuts,
  ...overdueCuts,
]
// Distinct from the runner's periodic maintenance intervals.
const duration = 2317
export const instanceId = "orphan"
export function recoveryCut(name: string, stop: (data: object) => never) {
  return (grant: Grant, d: Decision) => {
    const { snapshot } = d
    if (grant.instanceId !== instanceId) return
    const { seq } = snapshot
    if (name === "child" && seq === 3)
      stop({ seq, committed: Option.getOrThrow(snapshot.at(Subscriber)).received })
    const item = d.plan.find((i) => i._tag === "Start" && i.member.deadline !== undefined)
    if (
      !name.endsWith("-resume") &&
      (scheduledCuts.includes(name) || overdueCuts.includes(name)) &&
      item?._tag === "Start"
    ) {
      const deadline = required(item.member.deadline)
      // The retry delay starts when the handler evaluates its schedule.
      // Its decision can reach the mailbox after the deadline has passed.
      const scheduledAt = name.startsWith("timer")
        ? d.meta.receivedAt
        : required(item.member.retryJournal?.evaluations[0]).at
      assert.equal(deadline, scheduledAt + duration)
      stop({ seq, deadline, scheduledAt, committed: d.meta.receivedAt })
    }
  }
}

const Journal = Schema.Struct({
  version: Schema.String,
  deadline: Schema.Finite,
  firstFailure: Schema.Unknown,
  evaluations: Schema.Array(Schema.Unknown),
})
const Work = Schema.Struct({
  ref: Schema.String,
  attempt: Schema.Int,
  childThrough: Schema.optionalKey(Schema.Int),
  delivery: Schema.optionalKey(
    Schema.Struct({ epoch: Schema.Int, delivery: Schema.Int, through: Schema.Int }),
  ),
  retryJournal: Schema.optionalKey(Journal),
})
const Saved = Schema.fromJsonString(
  Schema.Struct({
    work: Schema.Record(Schema.String, Schema.Struct({ single: Schema.optionalKey(Work) })),
  }),
)
/** The saved row of the only piece of work in one of these machines. */
function savedWork(store: Storage, chartName: string) {
  return Effect.gen(function* () {
    const head = yield* store.head({ chartName, instanceId })
    if (!head) return
    const { work } = yield* Schema.decodeEffect(Saved)(head.head_json)
    for (const [mountId, { single }] of Object.entries(work)) if (single) return { mountId, ...single }
  })
}
export function runRecovery(stage: string, store: Storage, stop: (data: object) => never) {
  return Effect.gen(function* () {
    const { db } = store
    const { sql } = db
    const driver = yield* Engine.StatechartEngine
    const ready = yield* RecoveryReadiness
    const fresh = yield* Deferred.make<void>()
    const proceed = yield* Deferred.make<void>()
    const resume = stage.endsWith("-resume")
    if (stage.startsWith("activity")) {
      const who = { chartName: download.name, instanceId }
      const saved = savedWork(store, download.name)
      const old = yield* saved
      yield* download.register({
        activities: {
          Transfer: ({ send }) =>
            Effect.gen(function* () {
              if (resume) {
                yield* Deferred.succeed(fresh, undefined)
                yield* Deferred.await(proceed)
              }
              for (let i = 1; i <= 4; i++) yield* send(Part.make({ n: resume ? i + 4 : i }))
              if (!resume) {
                const delivery = required((yield* Effect.orDie(saved))?.delivery)
                assert.equal(delivery.through, 4)
                stop(delivery)
              }
            }),
        },
      })
      if (!resume) {
        yield* driver.start(download.name, instanceId)
        return yield* Effect.never
      }
      assert(old?.delivery)
      assert.equal(old.delivery.through, 4)
      // No command or explicit scan can rescue this process. Registration alone must recover work.
      yield* Deferred.await(fresh)
      const next = required((yield* saved)?.delivery)
      assert(next.epoch > old.delivery.epoch)
      assert.equal(next.delivery, old.delivery.delivery + 1)
      assert.equal(next.through, 0)
      const seq = (yield* driver.snapshot(download.name, instanceId)).seq
      const mailbox = yield* Mailbox
      const responses: string[] = []
      for (const epoch of [old.delivery.epoch, next.epoch]) {
        const { answer } = yield* mailbox.request(who, {
          kind: "Packet",
          message: {
            address: "Part",
            event: { _tag: "Part", n: 999 },
            header: {
              mountId: old.mountId,
              packet: {
                _tag: "Send",
                ref: old.ref,
                attempt: old.attempt,
                delivery: old.delivery.delivery,
                epoch,
                n: 5,
              },
            },
          },
        })
        const outcome: string = answer.type === "Step" ? answer.outcome : answer.type
        assert.equal(outcome, "Stale")
        responses.push(outcome)
      }
      assert.equal((yield* driver.snapshot(download.name, instanceId)).seq, seq)
      yield* Deferred.succeed(proceed, undefined)
      const ended = yield* until(
        driver.snapshot(download.name, instanceId),
        (s) => Option.getOrThrow(s.at(Download)).completed.length > 0,
      )
      const state = Option.getOrThrow(ended.at(Download))
      assert.deepEqual(state.received, [1, 2, 3, 4, 5, 6, 7, 8])
      assert.deepEqual(state.completed, [8])
      return {
        received: state.received,
        completions: state.completed.length,
        stale: responses,
        delivery: next.delivery,
        epoch: next.epoch,
      }
    }
    if (stage.startsWith("child")) {
      yield* producer.register()
      yield* subscriber.register()
      if (!resume) {
        yield* driver.start(subscriber.name, instanceId)
        return yield* Effect.never
      }
      yield* ready.awaitReady
      const frame = yield* until(driver.snapshot(subscriber.name, instanceId), (s) => s.seq >= 6)
      const state = Option.getOrThrow(frame.at(Subscriber))
      assert.deepEqual(state.received, [1, 2, 3, 4])
      assert.deepEqual(state.completed, [4])
      const through = (yield* savedWork(store, subscriber.name))?.childThrough
      assert.equal(through, 4)
      return { through, received: state.received, completedAfter: state.completed }
    }
    const timer = stage.startsWith("timer")
    const chartName = timer ? countdown.name : retry.name
    const attempts: number[] = []
    const [scheduled] = yield* store.duties.list({ chartName, instanceId })
    // Registration can immediately consume an overdue retry and clear its journal.
    if (resume && !timer) {
      const saved = (yield* savedWork(store, chartName))?.retryJournal
      assert.equal(saved?.version, "tested")
      assert.equal(saved.deadline, scheduled?.next_deliver_at)
      assert.deepEqual(saved.firstFailure, { _tag: "Bounce", attempt: 1 })
      assert.equal(saved.evaluations.length, 1)
    }
    if (timer)
      yield* countdown.register({
        timers: {
          Bell: () => {
            assert(!resume, "a resumed timer must never consult the binding again")
            return duration
          },
        },
      })
    else
      yield* retry.register({
        activities: {
          Submit: () =>
            Effect.gen(function* () {
              const attempt = yield* Engine.CurrentAttempt
              attempts.push(attempt)
              if (attempt === 1) return yield* Effect.fail(Bounce.make({ attempt }))
            }),
        },
        retries: { Backoff: () => Schedule.spaced(resume ? 120000 : duration) },
      })
    if (!resume) {
      yield* driver.start(chartName, instanceId)
      return yield* Effect.never
    }
    const deadline = scheduled?.next_deliver_at
    assert(deadline)
    const restarted = yield* Clock.currentTimeMillis
    yield* ready.awaitReady
    if (scheduledCuts.includes(stage)) {
      assert(restarted < deadline)
      // Observe the reinstalled alarm before moving time. All fallback scans
      // are beyond the run's timeout. Read the head without nudging its owner.
      yield* TestClock.testClockWith((clock) =>
        until(
          Effect.sync(() => clock.stateUnsafe().sleeps.some(([at]) => at === deadline)),
          Boolean,
        ),
      )
      yield* TestClock.setTime(deadline - 1)
      assert.equal((yield* store.head({ chartName, instanceId }))?.seq, scheduled.seq)
      yield* TestClock.adjust(1)
    } else {
      assert(restarted > deadline)
    }
    const terminal = yield* driver.awaitTerminal(chartName, instanceId)
    assert.equal(terminal._tag, "Done")
    const [step] = yield* sql<{
      occurred_at: number
    }>`SELECT occurred_at FROM ${db.table("steps")} WHERE chart_name=${chartName} AND seq=${scheduled.seq + 1}`
    const fired = required(step).occurred_at
    // The process may restart after the deadline. Measure lateness, but only
    // require no early firing and completion within the bounded recovery run.
    assert(fired >= deadline, "recovery fired before the committed deadline")
    if (!timer) assert.deepEqual(attempts, [2])
    return {
      deadline,
      restarted,
      fired,
      jitterMs: fired - deadline,
      ...(!timer && { attempts, changedDelayMs: 120000 }),
    }
  })
}
