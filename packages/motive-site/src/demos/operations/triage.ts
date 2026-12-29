import {
  Migration,
  Simulator,
  Statechart,
  type Snapshot,
  StatechartEngine as Engine,
} from "@radiantops/motive"
import type { Engine as Driver } from "@radiantops/motive/driver"
import { Effect, Layer, Schedule, Scope } from "effect"
import { original as OrderV1, variants } from "../../lessons/wave2e/charts/releases.js"
import { FulfillmentChart, HoldOrderChart, OrderSubmitChart } from "./charts.js"

export function compareVersions(compatible: boolean) {
  const stamp = { release: "v1", build: "order-1" }
  const v1 = Migration.versioned(Effect.runSync(Simulator.make(OrderV1)).snapshot.program.manifest, stamp)
  const v2 = Migration.versioned(Effect.runSync(Simulator.make(variants.Field)).snapshot.program.manifest, {
    release: "v2",
    build: "order-2",
    readsMessagesFrom: compatible ? [stamp] : [],
  })
  return {
    before: v1.states[1]!,
    after: v2.states[1]!,
    readsMessages: Migration.readsMessages(v2, stamp),
    same: Migration.canonical(v1) === Migration.canonical(v2),
  }
}

export function outboxForPanel(indexedDB: IDBFactory) {
  return Effect.gen(function* () {
    const scope = yield* Effect.scope
    return yield* Effect.cached(
      Effect.promise(() => import("./outbox.js")).pipe(
        Effect.flatMap(({ startOutbox }) => startOutbox(indexedDB)),
        Scope.provide(scope),
      ),
    )
  })
}

export function waitForPark(ops: Pick<Driver.Ops, "listParked">, chart: string) {
  return ops.listParked(chart).pipe(
    Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced(5) }),
    Effect.timeout("5 seconds"),
    Effect.map((rows) => rows[0]!),
  )
}

export function startTriage(indexedDB: IDBFactory) {
  return Effect.gen(function* () {
    const context = yield* Layer.build(Engine.layerMemory)
    const outbox = yield* outboxForPanel(indexedDB)
    return yield* Effect.gen(function* () {
      const ops = yield* Engine.StatechartOps
      const engine = yield* Engine.StatechartEngine
      yield* FulfillmentChart.register({
        activities: { VerifyCustoms: () => Effect.die(new Error("customs gateway 502")) },
      })
      yield* HoldOrderChart.register({ timers: { HoldExpiry: () => "15 minutes" } })
      yield* OrderSubmitChart.register()
      const order = (yield* FulfillmentChart.client)(Statechart.id("order-42"))
      const hold = (yield* HoldOrderChart.client)(Statechart.id("order-44"))
      const id = Statechart.id("order-45")
      const submission = (yield* OrderSubmitChart.client)(id)
      yield* order.start()
      yield* waitForPark(ops, FulfillmentChart.name)
      yield* hold.start()
      yield* submission.start()
      const payload = { orderId: "45", total: 120 }
      yield* submission.send.SubmitOrder(payload)
      const parked = Effect.gen(function* () {
        const incidents = yield* ops.listParked(FulfillmentChart.name)
        const { target, incidentId } = incidents[0]!
        const incident = yield* ops.incident(target, incidentId)
        if (!incident) return yield* Effect.die("ops.incident")
        const timeline = yield* order.timeline()
        const refusal = yield* order.snapshot.pipe(Effect.flip, Effect.orDie)
        return { incident, timeline, refusal, count: incidents.length }
      })
      const timer = Effect.gen(function* () {
        const snapshot: Snapshot.Frame = yield* hold.snapshot
        const parked = yield* ops.listParked(HoldOrderChart.name)
        return { snapshot, parked }
      })
      const release = Effect.andThen(hold.send.ReleaseHold(), timer)
      const retry = (total: number) =>
        engine
          .send(OrderSubmitChart.name, id, { _tag: "SubmitOrder", ...payload, total })
          .pipe(Effect.match({ onFailure: (error) => error, onSuccess: (receipt) => receipt }))
      return {
        parked,
        outbox,
        timer,
        release,
        submission: submission.snapshot.pipe(Effect.map((snapshot) => ({ seq: snapshot.seq }))),
        retry,
      }
    }).pipe(Effect.provideContext(context))
  })
}
