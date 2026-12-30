import { Statechart, StatechartEngine } from "@radiantops/motive"
import { Effect, Layer } from "effect"
import { CallChart } from "./call08.js"

export const CallLive = CallChart.toLayer()

export const program = Effect.gen(function* () {
  const makeCall = yield* CallChart.client
  const standup = makeCall(Statechart.id("standup-call"))
  const support = makeCall(Statechart.id("support-call"))

  yield* standup.start()
  yield* support.start()

  const before = yield* standup.snapshot
  const connected = yield* standup.send.Connect()
  yield* standup.send.Mute()
  yield* support.send.Connect()

  const hungUp = yield* standup.send.HangUp()
  const standupAfter = yield* standup.snapshot
  const supportAfter = yield* support.snapshot

  yield* Effect.log("standup before:", before.configuration, "connect:", connected.outcome)
  yield* Effect.log("standup after muted HangUp:", hungUp.outcome, standupAfter.configuration)
  yield* Effect.log("support still live:", supportAfter.configuration)
  return { before, connected, hungUp, standupAfter, supportAfter }
})

const live = CallLive.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const main = program.pipe(Effect.provide(live), Effect.scoped)
