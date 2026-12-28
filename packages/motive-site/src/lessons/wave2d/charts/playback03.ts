import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Toggle = Schema.TaggedStruct("Toggle", {})
export const Reset = Schema.TaggedStruct("Reset", {})

export const Playback = Component.make(() => {
  const rules = Rules.of<typeof Playback>()
  class Playback extends State.Compound<Playback>()("Playback") {
    static states = States.make(() => [Paused, Playing])
    static rules = rules(this, ({ on }) => [on(Toggle, Playing)])
  }
  class Paused extends State.Atomic<Paused>()("Paused") {}
  class Playing extends State.Atomic<Playing>()("Playing") {
    static rules = rules(this, ({ on }) => [on(Toggle, Paused)])
  }
  return Playback
})
const host = Rules.of<typeof MediaApp>()
class MediaApp extends State.Compound<MediaApp>()("MediaApp") {
  static states = States.make(() => [Player])
}
export class Player extends Playback.as<Player>()("Player") {
  static rules = host(this, ({ on }) => [on(Reset, Player.Paused)])
}
export const chart = Statechart.make(MediaApp, { accepts: [Toggle, Reset] })
export const playing = chart.at(Player.Playing).select()

export function duplicateToggle() {
  const test = Rules.of<typeof MediaApp>()
  class MediaApp extends State.Compound<MediaApp>()("MediaApp") {
    static states = States.make(() => [Player])
  }
  class Player extends Playback.as<Player>()("Player") {
    static rules = test(this, ({ on }) => [on(Toggle, Player.Paused)])
  }
  Statechart.make(MediaApp, { accepts: [Toggle] })
}

export default chart
