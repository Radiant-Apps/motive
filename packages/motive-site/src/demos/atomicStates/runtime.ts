import { Statechart } from "@radiantops/motive"
import { Cause, Effect, Option, Result } from "effect"
import * as TestClock from "effect/testing/TestClock"
import {
  InterlockingChart,
  NorthboundWaiting,
  SouthboundWaiting,
  NorthboundProceed,
  SouthboundProceed,
} from "./interlocking.js"
import { Proceed, SignalChart as ManualHold } from "./signal.js"
import { SignalChart as Decommissioned } from "./decommissioned.js"
import { SignalChart as SignalFault } from "./signalFault.js"

export const signals: {
  ManualHold: typeof ManualHold
  Decommissioned: typeof Decommissioned
  SignalFault: typeof SignalFault
} = { ManualHold, Decommissioned, SignalFault }

export type Variant = keyof typeof signals
export const duration = "30 seconds"
export const clock = TestClock.layer({ warningDelay: Infinity })

interface Entry {
  readonly call: string
  readonly result: string
  readonly seq: number
}

export function openSignal(variant: Variant) {
  return Effect.gen(function* () {
    const chart = signals[variant]
    const bindings = { timers: { ClearanceExpiry: (): typeof duration => duration } }
    switch (variant) {
      case "ManualHold":
        yield* signals.ManualHold.register(bindings)
        break
      case "Decommissioned":
        yield* signals.Decommissioned.register(bindings)
        break
      case "SignalFault":
        yield* signals.SignalFault.register(bindings)
        break
    }
    const client = (yield* chart.client)(Statechart.id("signal"))
    const entry =
      "HoldSignal" in client.send
        ? { name: "HoldSignal", send: client.send.HoldSignal }
        : "Decommission" in client.send
          ? { name: "Decommission", send: client.send.Decommission }
          : { name: "TripFault", send: client.send.TripFault }
    const input = { blockId: "B-14" }
    const started = yield* client.start(input)
    let log: Entry[] = []
    return Effect.fnUntraced(function* (command: string) {
      let call = 'client.start({ blockId: "B-14" })'
      let result: string = started.outcome
      if (command === "Advance") {
        const before = yield* client.snapshot
        yield* TestClock.adjust(duration)
        call = 'TestClock.adjust("30 seconds")'
        result = (yield* client.snapshot).seq === before.seq ? "No change" : "ClearanceExpiry.Done"
      } else if (command !== "start") {
        const trainId = command === "Reclear" ? "FR-88" : "IC-402"
        call =
          command === entry.name || command === "StopSignal"
            ? "client.send." + command + "()"
            : 'client.send.ClearSignal({ trainId: "' + trainId + '" })'
        const sent = yield* Effect.result(
          command === entry.name
            ? entry.send()
            : command === "StopSignal"
              ? client.send.StopSignal()
              : client.send.ClearSignal({ trainId }),
        )
        if (Result.isFailure(sent)) {
          if (sent.failure._tag !== "InstanceEnded") return yield* sent.failure
          result = sent.failure._tag + " (" + sent.failure.status + ")"
        } else result = sent.success.outcome
      }
      const frame = yield* client.snapshot
      const timer = frame.timers[0]
      const { configuration, seq } = frame
      log = [{ call, result, seq }, ...log.slice(0, 2)]
      return {
        kind: "signal" as const,
        entry: entry.name,
        status: frame._tag,
        configuration,
        seq,
        log,
        blockId: Option.getOrThrow(frame.at(chart.root)).blockId,
        trainId: Option.getOrUndefined(frame.at(Proceed))?.trainId,
        timer,
        output:
          frame._tag === "Done"
            ? JSON.stringify(frame.value)
            : frame._tag === "Error"
              ? "Cause.fail(" + JSON.stringify(Cause.squash(frame.cause)) + ")"
              : "None",
      }
    })
  })
}

export const openInterlocking = Effect.gen(function* () {
  yield* InterlockingChart.register()
  const client = (yield* InterlockingChart.client)(Statechart.id("interlocking"))
  yield* client.start()
  return Effect.fnUntraced(function* (command: string) {
    if (
      command === "ClearNorth" ||
      command === "ClearSouth" ||
      command === "HoldNorth" ||
      command === "HoldSouth"
    )
      yield* client.send[command]()
    const frame = yield* client.snapshot
    const north = Option.getOrUndefined(frame.at(NorthboundWaiting))
    const south = Option.getOrUndefined(frame.at(SouthboundWaiting))
    return {
      kind: "tracks" as const,
      configuration: frame.configuration,
      seq: frame.seq,
      north,
      south,
      northLeaf: north?._tag ?? Option.getOrThrow(frame.at(NorthboundProceed))._tag,
      southLeaf: south?._tag ?? Option.getOrThrow(frame.at(SouthboundProceed))._tag,
      distinct: north && south ? !Object.is(north, south) : undefined,
      equal: north && south ? JSON.stringify(north) === JSON.stringify(south) : undefined,
    }
  })
})

export type SignalReading = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof openSignal>>>>
export type TracksReading = Effect.Success<ReturnType<Effect.Success<typeof openInterlocking>>>
