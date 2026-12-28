import { Component, Rules, State, Statechart, States } from "@radiantops/motive"
import { Schema } from "effect"

export const Toggle = Schema.TaggedStruct("Toggle", {})

export const Playback = Component.make(() => {
  const rules = Rules.of<typeof Playback>()
  class Playback extends State.Compound<Playback>()("Playback") {
    static states = States.make(() => [Paused, Playing])
  }
  class Paused extends State.Atomic<Paused>()("Paused") {
    static rules = rules(this, ({ on }) => [on(Toggle, Playing)])
  }
  class Playing extends State.Atomic<Playing>()("Playing") {
    static rules = rules(this, ({ on }) => [on(Toggle, Paused)])
  }
  return Playback
})

class MediaApp extends State.Compound<MediaApp>()("MediaApp") {
  static states = States.make(() => [Player])
}
export class Player extends Playback.as<Player>()("Player") {}
export const chart = Statechart.make(MediaApp, { accepts: [Toggle] })
// The same rules can instead run behind a second mailbox.
class Transport extends State.Compound<Transport>()("Transport") {
  static states = States.make(() => [Track])
}
class Track extends Playback.as<Track>()("Track") {}
export const transport = Statechart.make(Transport, { accepts: [Toggle] })
const separate = Rules.of<typeof RemoteApp>()
class RemoteApp extends State.Atomic<RemoteApp>()("RemoteApp") {
  static rules = separate(this, ({ spawn, on }) => [
    spawn(transport),
    on(Toggle).send(transport.events.Toggle),
  ])
}
export const remote = Statechart.make(RemoteApp, { accepts: [Toggle] })
export default chart
