import { Effect, Layer, Option, Result } from "effect"
import { Selection, Simulator, Statechart, StatechartEngine, View, check } from "@radiantops/motive"
import { Kernel } from "@radiantops/motive/driver"
import { TicketChart, banner, desk, operator, reader } from "@radiantops/motive-proof-cases"
import { Assign, Assigned, Pause, Resume } from "@radiantops/motive-proof-cases/Ticket"

const live = Layer.merge(TicketChart.toLayer(), desk.toLayer()).pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)

/** Type check and execute this program against the installed second-hop declarations. */
export const roundTrip = Effect.gen(function* () {
  const pure = check(TicketChart)
  const input = { ticketId: "42" }
  const assign = Assign.make({ assignee: "Sam" })
  const born = Kernel.boot(pure, input)
  const assigned = Kernel.step(pure, born.snapshot, { _tag: "Event", event: assign })
  const initial = yield* Simulator.make(TicketChart, { input })
  const own = Result.getOrThrow(initial.send(assign))
  const away = Result.getOrThrow(own.send(Pause.make({ reason: "packing" })))
  const back = Result.getOrThrow(away.send(Resume.make({})))
  const ticket = (yield* TicketChart.client)(Statechart.id("42"))
  yield* ticket.start(input)
  const editor = yield* View.client(operator, "42")
  const screen = yield* View.client(reader, "42")
  const { position } = yield* editor.send.Assign({ assignee: "Sam" })
  const projected = yield* screen.read("banner", { after: position })
  const review = (yield* desk.client)(Statechart.id("review"))
  yield* review.start()
  yield* review.send.Legal.Approve()
  yield* review.send.Pause({ reason: "editorial" })
  yield* review.send.Resume()
  yield* review.send.Editorial.Approve()
  return {
    author: Option.getOrThrow(Selection.option(banner, assigned.snapshot)).who,
    paused: Option.isNone(Selection.option(banner, away.snapshot)),
    resumed: Option.getOrThrow(Selection.option(banner, back.snapshot)).who,
    projected: Option.getOrThrow(projected),
    seq: position.seq,
    result: (yield* review.awaitTerminal)._tag,
  }
}).pipe(Effect.provide(live))

export const readAssigned = Effect.gen(function* () {
  const client = (yield* TicketChart.client)(Statechart.id("proof"))
  const at = TicketChart.at(Assigned)
  const frame = yield* client.snapshot
  if (at.isPresent(frame)) return banner(frame)
  const checked = yield* client.awaitPresent(at)
  const visible = Selection.option(at.presence, checked)
  return Option.isSome(visible) ? banner(visible.value) : undefined
})
