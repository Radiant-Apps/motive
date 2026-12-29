import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
import { CallChart } from "./call08.js"

export const CallLive = CallChart.toLayer()

const callId = Statechart.id("standup-call")
export const program = Effect.gen(function* () {
  const makeCall = yield* CallChart.client
  const call = makeCall(callId)
  yield* call.start()
  const before = yield* call.snapshot
  const sent = yield* call.send.Connect()
  const after = yield* call.snapshot
  yield* Effect.log(before.configuration, sent.outcome, after.configuration)
  return { before, sent, after }
})

const live = CallLive.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const main = program.pipe(Effect.provide(live), Effect.scoped)
