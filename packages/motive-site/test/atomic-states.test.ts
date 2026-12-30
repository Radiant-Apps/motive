import { StatechartEngine, issues } from "@radiantops/motive"
import { Effect, Layer } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { expect, it } from "vitest"
import { signals, clock, openInterlocking, openSignal } from "../src/demos/atomicStates/runtime.js"
import {
  InterlockingChart,
  NorthboundWaiting,
  SouthboundWaiting,
} from "../src/demos/atomicStates/interlocking.js"

function run<A, E>(effect: Effect.Effect<A, E, StatechartEngine.StatechartEngine>) {
  return Effect.runPromise(
    effect.pipe(Effect.provide(StatechartEngine.layerMemory.pipe(Layer.provideMerge(clock)))),
  )
}

it("binds the clearance and its deadline to a single residency", async () => {
  await run(
    Effect.gen(function* () {
      const send = yield* openSignal("ManualHold")
      const start = yield* send("start")
      expect(start).toMatchObject({
        seq: 1,
        status: "Running",
        configuration: ["", "Stop"],
        blockId: "B-14",
      })
      const cleared = yield* send("ClearSignal")
      expect(cleared).toMatchObject({ seq: 2, trainId: "IC-402", configuration: ["", "Proceed"] })
      expect(cleared.timer?.deadline).toBe(30000)
      yield* TestClock.adjust("10 seconds")
      const renewed = yield* send("Reclear")
      expect(renewed.trainId).toBe("FR-88")
      expect(renewed.timer?.deadline).toBe(40000)
      yield* TestClock.adjust("20 seconds")
      const expired = yield* send("Advance")
      expect(expired.log[0]?.result).toBe("ClearanceExpiry.Done")
      expect(expired).toMatchObject({
        seq: 4,
        configuration: ["", "Stop"],
        blockId: "B-14",
        trainId: undefined,
        timer: undefined,
      })
      yield* send("ClearSignal")
      const stopped = yield* send("StopSignal")
      expect(stopped.timer).toBeUndefined()
      expect((yield* send("Advance")).seq).toBe(stopped.seq)
    }),
  )
})

it.each([
  ["ManualHold", "HoldSignal", "Running", "None", "Refused"],
  ["Decommissioned", "Decommission", "Done", '{"retiredBy":"Dispatch"}', "InstanceEnded (done)"],
  ["SignalFault", "TripFault", "Error", 'Cause.fail({"code":"E-14"})', "InstanceEnded (error)"],
] as const)(
  "observes %s on the same client after entry",
  async (variant, event, status, output, result) => {
    expect(issues(signals[variant])).toEqual([])
    await run(
      Effect.gen(function* () {
        const send = yield* openSignal(variant)
        yield* send("start")
        yield* send("ClearSignal")
        const entered = yield* send(event)
        expect(entered.log[0]).toMatchObject({ call: "client.send." + event + "()", result: "Handled" })
        expect(entered).toMatchObject({
          seq: 3,
          status,
          configuration: ["", variant],
          output,
          blockId: "B-14",
          timer: undefined,
          trainId: undefined,
        })
        const after = yield* send("ClearSignal")
        expect(after.seq).toBe(entered.seq)
        expect(after.log).toHaveLength(3)
        expect(after.log[0]?.result).toBe(result)
      }),
    )
  },
)

it("distinguishes two Waiting constructors without changing the wire data", async () => {
  expect(issues(InterlockingChart)).toEqual([])
  await run(
    Effect.gen(function* () {
      const send = yield* openInterlocking
      const start = yield* send("start")
      expect(start.configuration).toEqual([
        "",
        "Northbound",
        "Northbound.Waiting",
        "Southbound",
        "Southbound.Waiting",
      ])
      expect(start.north).toBeInstanceOf(NorthboundWaiting)
      expect(start.south).toBeInstanceOf(SouthboundWaiting)
      expect(start.north).not.toBeInstanceOf(SouthboundWaiting)
      expect(JSON.stringify(start.north)).toBe('{"_tag":"Waiting"}')
      expect(start).toMatchObject({ distinct: true, equal: true })
      const north = yield* send("ClearNorth")
      expect(north).toMatchObject({
        north: undefined,
        northLeaf: "NorthboundProceed",
        southLeaf: "Waiting",
        distinct: undefined,
        equal: undefined,
      })
      expect(north.south).toBeInstanceOf(SouthboundWaiting)
      expect((yield* send("ClearSouth")).south).toBeUndefined()
      expect((yield* send("HoldNorth")).north).toBeInstanceOf(NorthboundWaiting)
      expect(yield* send("HoldSouth")).toMatchObject({ distinct: true, equal: true, seq: 5 })
    }),
  )
})
