import { StatechartEngine, Rules, State, Statechart, States } from "@radiantops/motive"
import { Effect, Layer, Schema } from "effect"
export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Open, Assigned])
}
export class Open extends State.Atomic<Open>()("Open") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.String }) {}
export const TicketChart = Statechart.make(Ticket, { accepts: [Assign] })
const registrations = TicketChart.toLayer()
const beforeServe = Effect.gen(function* () {
  const ticket = (yield* TicketChart.client)(Statechart.id("ticket-42"))
  return yield* ticket.start()
})
const local = registrations.pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const rehearsal = beforeServe.pipe(Effect.provide(local), Effect.scoped)
