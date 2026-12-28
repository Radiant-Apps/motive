import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Layer, Schedule, Schema } from "effect"
import { Activity, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { driverStorage } from "@radiantops/motive-storage/internal"
import { database } from "../../motive-storage/test/backend.js"
import { layerSingle } from "../src/index.js"
import { Mailbox } from "../src/internal.js"

const Armed = Schema.TaggedStruct("Armed", {})
const Haul = Activity.make("Haul", { success: Schema.Void, sends: [Armed] })
const Side = Activity.make("Side", { success: Schema.Void })
const Bell = Timer.relative("Bell")
const log = Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("")))
class Pair extends State.Compound<Pair>()("Pair", { log }) {
  static states = States.make(() => [Quiet, Waiting, Calm])
  static rules = Rules.of<typeof Pair>()(this, ({ invoke, on }) => [
    invoke(Haul),
    invoke(Side),
    on(Haul.Done).update(Pair, ({ state }) => ({ log: state.log + "D" })),
    on(Side.Done).update(Pair, ({ state }) => ({ log: state.log + "S" })),
  ])
}
class Quiet extends State.Atomic<Quiet>()("Quiet") {
  static rules = Rules.of<typeof Pair>()(this, ({ on }) => [on(Armed, Waiting)])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = Rules.of<typeof Pair>()(this, ({ arm, on }) => [
    arm(Bell),
    on(Bell.Done, Calm).update(Pair, ({ target }) => ({ log: target.log + "B" })),
  ])
}
class Calm extends State.Atomic<Calm>()("Calm") {}
const pair = Statechart.make(Pair)
const who = { chartName: pair.name, instanceId: "one" }

// Two Activities have failed. The redrive of the first one sets a timer and ends,
// but the second one still keeps the machine parked. If the timer joined the held
// events now, it would wait there for a redrive that waits for the timer.
it.live(
  "a timer from the redrive of one failure waits until the machine is redriven again",
  () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ops = yield* Engine.StatechartOps
      const mailbox = yield* Mailbox
      const store = yield* driverStorage
      const { db } = store
      const runs = { Haul: 0, Side: 0 }
      const [haul, side] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      yield* pair.register({
        timers: { Bell: () => 3_600_000 },
        activities: {
          Haul: ({ send }) =>
            Effect.suspend(() =>
              ++runs.Haul > 1 ? Effect.andThen(send(Armed.make({})), Deferred.await(haul)) : Effect.never,
            ),
          Side: () => Effect.suspend(() => (++runs.Side > 1 ? Deferred.await(side) : Effect.never)),
        },
      })
      const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
        read.pipe(
          Effect.repeat({ until: done, schedule: Schedule.spaced("10 millis") }),
          Effect.timeout("20 seconds"),
        )
      const head = Effect.map(store.head(who), (row) => row!)
      const text = Effect.map(head, (row) => /"log":"([^"]*)"/.exec(row.head_json)?.[1] ?? "?")
      yield* engine.start(pair.name, "one")
      yield* until(
        Effect.sync(() => runs.Haul === 1 && runs.Side === 1),
        (ready) => ready,
      )
      const work = (yield* store.duties.list(who)).filter((job) => job.kind === "Activity")
      expect(work).toHaveLength(2)
      // The runner reports for each of them that it could not carry it out.
      for (const job of work)
        yield* mailbox.request(who, {
          kind: "Fault",
          id: job.id,
          attempt: job.attempts,
          epoch: job.claim_epoch!,
          cause: [{ kind: "Die", index: 0 }],
        })
      const failed = Effect.map(store.duties.list(who), (jobs) =>
        jobs.filter((job) => job.status === "failed"),
      )
      yield* until(failed, (jobs) => jobs.length === 2)
      const incidentId = (yield* head).incident_id!
      yield* ops.redriveParked({
        target: who,
        expectedIncidentId: incidentId,
        requestId: "a",
        dutyId: work[0]!.id,
      })
      yield* until(store.duties.list(who), (jobs) => jobs.some((job) => job.kind === "Timer"))
      yield* Deferred.succeed(haul, undefined)
      yield* until(head, (row) => row.resolving === null)
      expect(yield* ops.disposition(who, "a")).toMatchObject({ outcome: "StillParked" })

      // The timer comes due while nothing is redriven.
      const [bell] = yield* db.sql<{ id: string }>`UPDATE ${db.table("duties")} SET next_deliver_at=1
      WHERE kind='Timer' RETURNING id`
      const refused = yield* Effect.flip(mailbox.request(who, { kind: "Due", id: bell!.id }))
      expect(refused).toMatchObject({ _tag: "InstanceParked", incidentId })
      expect(yield* text).toBe("D")

      // The second redrive cannot end before its Activity, so the timer fires during it.
      yield* ops.redriveParked({ target: who, expectedIncidentId: incidentId, requestId: "b" })
      yield* until(text, (value) => value === "DB")
      expect(yield* head).toMatchObject({ status: "parked", resolving: "b" })
      yield* Deferred.succeed(side, undefined)
      yield* until(store.duties.list(who), (jobs) => !jobs.length)
      expect(yield* text).toBe("DBS")
      expect(yield* ops.disposition(who, "b")).toMatchObject({ outcome: "ReplayCommitted" })
    }).pipe(
      Effect.provide(
        // The recovery scan is slow, so it cannot hide a lost wake-up.
        layerSingle({ clusterPrefix: "one_c", recoveryIntervalMillis: 60_000 }).pipe(
          Layer.provideMerge(database({ prefix: "one" })),
        ),
      ),
    ),
  30_000,
)
