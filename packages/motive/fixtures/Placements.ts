import { Activity, Component, Namespace, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Schema } from "effect"

const Ping = Schema.TaggedStruct("Ping", {})
const Signal = Schema.TaggedStruct("Signal", {})
const Notice = Schema.TaggedStruct("Notice", {})
const Global = Namespace.make("Global", [Ping, Notice])
function channel({ namespace }: Component.Context) {
  const local = namespace([Ping, Notice])
  const stream = namespace(["Sync", "Inbox"], Schema.Union([Signal]))
  const Relay = Activity.make("Relay", {
    success: Schema.Never,
    sends: [local.Ping, stream.Signal, Global.Ping],
    emits: [local.Notice, Global.Notice],
  })
  const run = Relay.of(({ send, emit }) =>
    Effect.gen(function* () {
      yield* send(local.Ping)
      yield* send(Namespace.prepare(stream.Signal, Signal.make({})))
      yield* send(Global.Ping)
      yield* emit(Namespace.prepare(local.Notice, Notice.make({})))
      yield* emit(Global.Notice)
      return yield* Effect.never
    }),
  )
  return { local, stream, Relay, run }
}
let installed: ReturnType<typeof channel>
const Channel = Component.make((context) => {
  const { local, stream, Relay } = (installed = channel(context))
  const rules = Rules.of<typeof Channel>()
  class Channel extends State.Atomic<Channel>()("Channel", {
    count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  }) {
    static rules = rules(this, ({ on, invoke }) => [
      invoke(Relay),
      on(local.Ping).update(Channel, ({ target }) => ({ count: target.count + 1 })),
      on(stream.Signal).update(Channel, ({ target }) => ({ count: target.count + 10 })),
      on(Global.Ping).update(Channel, ({ target }) => ({ count: target.count + 100 })),
    ])
  }
  return Channel
})
export const run = installed!.run
const Pair = Component.make(() => {
  class Pair extends State.Compound<Pair>()("Pair") {
    static states = States.make(() => [Inner])
  }
  class Inner extends Channel.as<Inner>()("Inner") {}
  return Pair
})
class Channels extends State.Parallel<Channels>()("Channels") {
  static states = States.make(() => [Left, Right])
}
export class Left extends Pair.as<Left>()("Left") {}
export class Right extends Pair.as<Right>()("Right") {}
export const channels = Statechart.make(Channels, {
  accepts: [
    Left.Inner.events.Ping,
    Right.Inner.events.Ping,
    Left.Inner.events.Sync.Inbox.Signal,
    Right.Inner.events.Sync.Inbox.Signal,
    Global.Ping,
  ],
})
export { Channels as Board }
