import { Rules, Simulator, State, Statechart, Timer } from "@radiantops/motive"
import { DateTime, Effect } from "effect"

const Beat = Timer.relative("Beat")
const rules = Rules.of<typeof Heartbeat>()

class Heartbeat extends State.Atomic<Heartbeat>()("Heartbeat") {
  static rules = rules(this, ({ arm, on }) => [arm(Beat), on(Beat.Done).restart(Beat)])
}

const HeartbeatChart = Statechart.make(Heartbeat)

export function heartbeat(duration: number) {
  return Simulator.make(HeartbeatChart, { timers: { Beat: duration } })
}

export const listen = Effect.gen(function* () {
  const regular = yield* heartbeat(100)
  const immediate = yield* heartbeat(0)
  return {
    threeBeats: regular.advanceTo(DateTime.makeUnsafe(310)),
    runaway: immediate.advance(0),
  }
})
