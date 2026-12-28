import { Effect, Layer, PrimaryKey, Schema } from "effect"
import {
  Component,
  Query,
  Rules,
  State,
  Statechart,
  type StatechartEngine as Engine,
  States,
} from "@radiantops/motive"
import {
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
  runResident,
  type LockManagerLike,
  type SharedWorkerHostLike,
} from "@radiantops/motive-browser"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Reassign = Schema.TaggedStruct("Reassign", { assignee: Schema.NonEmptyString })
const Claimed = Schema.TaggedStruct("Claimed", {})
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket", {
  subject: Schema.NonEmptyString,
  assignments: Schema.Int,
}) {
  static states = States.make(() => [Unassigned, Assigned])
  static rules = rules(this, ({ on }) => [
    on(Claimed).update(Ticket, ({ state }) => ({ assignments: state.assignments + 1 })),
  ])
}
export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {
  static rules = rules(this, ({ entry, on }) => [
    entry().raise(Claimed),
    on(Reassign, Assigned, ({ event }) => ({ assignee: event.assignee })).reenter(),
  ])
}
export const TicketChart = Statechart.make(Ticket, {
  input: Schema.Struct({ subject: Schema.NonEmptyString }),
  init: ({ input }) => [new Ticket({ ...input, assignments: 0 })],
  accepts: [Assign, Reassign],
})
export const assignedBanner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    const { subject, assignments } = yield* Ticket
    return { subject, assignments, assignee: (yield* Assigned).assignee }
  }),
)

export class Approve
  extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
    id: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const Review = Component.make(({ namespace }) => {
  const events = namespace([Approve])
  const review = Rules.of<typeof Review>()
  class Review extends State.Compound<Review>()("Review") {
    static states = States.make(() => [Pending, Approved])
  }
  class Pending extends State.Atomic<Pending>()("Pending") {
    static rules = review(this, ({ on }) => [
      on(events.Approve, Approved, ({ event }) => ({ id: event.id })),
    ])
  }
  class Approved extends State.Atomic<Approved>()("Approved", { id: Schema.NonEmptyString }) {}
  return Review
})
export class Desk extends State.Parallel<Desk>()("Desk") {
  static states = States.make(() => [Legal, Editorial])
}
export class Legal extends Review.as<Legal>()("Legal") {}
export class Editorial extends Review.as<Editorial>()("Editorial") {}
export const DeskChart = Statechart.make(Desk, {
  accepts: [Legal.events.Approve, Editorial.events.Approve],
})

export const storage = IndexedDbStorage.layer({
  database: "ticket-desk",
  namespace: "main",
  durability: "strict",
})
type Registrations =
  | Statechart.Binding<typeof Ticket, typeof TicketChart>
  | Statechart.Binding<typeof Desk, typeof DeskChart>
export const registrations: Layer.Layer<Registrations, never, Engine.StatechartEngine> = Layer.mergeAll(
  TicketChart.toLayer(),
  DeskChart.toLayer(),
)
export const worker = BrowserStatechartEngine.layer(registrations, { beforeReady: Effect.void })
export const serve = (host: SharedWorkerHostLike, locks: LockManagerLike) =>
  runResident(worker.pipe(Layer.provide(storage)), { worker: host, locks })

export const resident = BrowserStatechartClient.layerResident({
  workerUrl: "/desk.worker.js",
  workerName: "ticket-desk",
})
export const bindTicket = (id: string) => Effect.map(TicketChart.client, (bind) => bind(Statechart.id(id)))
export const bindDesk = (id: string) => Effect.map(DeskChart.client, (bind) => bind(Statechart.id(id)))
