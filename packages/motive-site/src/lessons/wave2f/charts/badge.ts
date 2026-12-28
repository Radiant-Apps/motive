import { Query, Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import { Effect, Layer, Option, Schema, Stream } from "effect"

const Publish = Schema.TaggedStruct("Publish", { text: Schema.String })
const AccessDenied = Schema.TaggedStruct("AccessDenied", {})
const rules = Rules.of<typeof Board>()
export class Board extends State.Atomic<Board>()("Board", {
  text: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Open"))),
}) {
  static rules = rules(this, ({ on }) => [on(Publish).update(Board, ({ event }) => ({ text: event.text }))])
}
export const chart = Statechart.make(Board, { accepts: [Publish] })
const text = chart.select(
  Query.gen(function* () {
    return (yield* Board).text
  }),
)

export function policy(canRead: () => boolean) {
  return View.make(chart)
    .withView("badge", text, {
      schema: Schema.String,
      error: AccessDenied,
      authorize: () => (canRead() ? Effect.void : Effect.fail(AccessDenied.make({}))),
    })
    .withSend(Publish)
}
const live = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))

export function compare(next: string, revoke: boolean, otherBoard: boolean) {
  return Effect.gen(function* () {
    let allowed = true
    const surface = policy(() => allowed)
    const id: string = "main"
    const board = (yield* chart.client)(Statechart.id(id))
    yield* board.start()
    const writer = View.bind(surface, yield* StatechartEngine.StatechartEngine, id)
    const reader = yield* View.client(surface, id)
    const before = yield* board.snapshot
    const observed: string[] = []
    const publish = Effect.gen(function* () {
      allowed = !revoke
      const receipt = yield* writer.send.Publish({ text: next })
      const after = otherBoard ? { ...receipt.position, instance: "annex" } : receipt.position
      const read = yield* reader.read("badge", { after, positioned: true }).pipe(Effect.result)
      return { receipt, read, frame: yield* board.snapshot }
    })
    const writes: Effect.Success<typeof publish>[] = []
    // Commit inside the first delivery, with the subscription already open.
    // Close after the next frame by interrupting the private instance.
    const stream = yield* reader.observe("badge", { positioned: true }).pipe(
      Stream.runForEach((frame) =>
        Effect.gen(function* () {
          observed.push(Option.getOrElse(frame.value, () => "absent") + " #" + frame.position.seq)
          if (writes.length) return
          writes.push(yield* publish)
          yield* board.interrupt
        }),
      ),
      Effect.result,
    )
    const write = writes[0]
    if (!write) throw Error("No initial delivery")
    return { before, observed, stream, ...write }
  }).pipe(Effect.provide(live))
}
