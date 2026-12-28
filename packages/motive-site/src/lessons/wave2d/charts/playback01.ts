import { Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Toggle = Schema.TaggedStruct("Toggle", {})

const rules = Rules.of<typeof MediaApp>()
class MediaApp extends State.Compound<MediaApp>()("MediaApp") {
  static states = States.make(() => [Playback])
}
class Playback extends State.Compound<Playback>()("Playback") {
  static states = States.make(() => [Paused, Playing])
}
class Paused extends State.Atomic<Paused>()("Paused") {
  static rules = rules(this, ({ on }) => [on(Toggle, Playing)])
}
class Playing extends State.Atomic<Playing>()("Playing") {
  static rules = rules(this, ({ on }) => [on(Toggle, Paused)])
}

export const chart = Statechart.make(MediaApp, { accepts: [Toggle] })
