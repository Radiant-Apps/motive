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

export function openSignal(variant: Variant, session: string = variant) {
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
    const operation = (command: string) => {
      if (command === entry.name) return { call: "client.send." + command + "()", send: entry.send() }
      if (command === "StopSignal")
        return { call: "client.send.StopSignal()", send: client.send.StopSignal() }
      if (command === "ClearSignal" || command === "Reclear") {
        const trainId = command === "Reclear" ? "FR-88" : "IC-402"
        return {
          call: 'client.send.ClearSignal({ trainId: "' + trainId + '" })',
          send: client.send.ClearSignal({ trainId }),
        }
      }
    }
    const read = Effect.fnUntraced(function* (entryLog?: Pick<Entry, "call" | "result">) {
      const frame = yield* client.snapshot
      const timer = frame.timers[0]
      const { configuration, seq } = frame
      if (entryLog) log = [{ ...entryLog, seq }, ...log.slice(0, 2)]
      return {
        kind: "signal" as const,
        session,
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
    return Effect.fnUntraced(function* (command: string, target?: string) {
      if (target !== undefined && target !== session) return yield* read()
      if (command === "start")
        return yield* read({ call: 'client.start({ blockId: "B-14" })', result: started.outcome })
      if (command === "Advance") {
        const before = yield* client.snapshot
        yield* TestClock.adjust(duration)
        return yield* read({
          call: 'TestClock.adjust("30 seconds")',
          result: (yield* client.snapshot).seq === before.seq ? "No change" : "ClearanceExpiry.Done",
        })
      }
      const op = operation(command)
      if (!op) return yield* read()
      const sent = yield* Effect.result(op.send)
      if (Result.isFailure(sent)) {
        if (sent.failure._tag !== "InstanceEnded") return yield* sent.failure
        return yield* read({ call: op.call, result: sent.failure._tag + " (" + sent.failure.status + ")" })
      }
      return yield* read({ call: op.call, result: sent.success.outcome })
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
