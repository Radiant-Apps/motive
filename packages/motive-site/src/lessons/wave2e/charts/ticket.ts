import {
  Guard,
  Query,
  Rules,
  Selection,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  View,
} from "@radiantops/motive"
import { Effect, Layer, Option, Result, Schema, Stream } from "effect"

export const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.String })
export const AddNote = Schema.TaggedStruct("AddNote", { text: Schema.String })
export const Resolve = Schema.TaggedStruct("Resolve", {})
const rules = Rules.of<typeof Ticket>()

export class Ticket extends State.Compound<Ticket>()("Ticket", { subject: Schema.String }) {
  static states = States.make(() => [Unassigned, Assigned, Resolved])
}
export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee, note: Option.none() })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", {
  assignee: Schema.String,
  note: Schema.Option(Schema.String),
}) {
  static rules = rules(this, ({ on }) => [
    on(AddNote).update(Assigned, ({ event }) => ({ note: Option.some(event.text) })),
    on(Resolve, Resolved, ({ state }) => state.assignee),
  ])
}
export class Resolved extends State.Done<Resolved>()("Resolved", Schema.String) {}

export const TicketChart = Statechart.make(Ticket, {
  accepts: [Assign, AddNote, Resolve],
  input: Schema.Struct({ subject: Schema.optionalKey(Schema.String) }),
  init: ({ input }) => [new Ticket({ subject: input.subject ?? "Missing receipt" })],
})
export const assignment = TicketChart.at(Assigned)
export const details = assignment.select()
export const owner = TicketChart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
export const structure = TicketChart.at(Ticket).select()
export const optionalAssignment = TicketChart.at(Ticket).select(Query.option(Assigned))
export const note = assignment.select(
  Query.gen(function* () {
    return (yield* Assigned).note
  }),
)
export const onDuty = TicketChart.when(Guard.and(Guard.active(Assigned), Guard.inactive(Resolved))).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
export const closedBy = TicketChart.at(Resolved).select()

export const surface = View.make(TicketChart).withView("owner", owner, {
  schema: Schema.String,
  error: Schema.Never,
})

export const address = Effect.gen(function* () {
  const client = (yield* TicketChart.client)(Statechart.id("42"))
  const view = yield* View.client(surface, "42")
  return { client, view }
})
const memory = Layer.provideMerge(StatechartEngine.layerMemory)
export const live = TicketChart.toLayer().pipe(memory)

export const birth = Effect.gen(function* () {
  const { client } = yield* address
  const before = yield* Effect.result(client.snapshot)
  const early = yield* client.send.Assign({ assignee: "Mina" })
  yield* client.start()
  const refused = yield* client.send.Resolve()
  const handled = yield* client.send.Assign({ assignee: "Mina" })
  return { before, early, refused, handled }
}).pipe(Effect.provide(live), Effect.scoped)

const assignedTicket = Effect.gen(function* () {
  const handles = yield* address
  yield* handles.client.start()
  yield* handles.client.send.Assign({ assignee: "Mina" })
  return handles
})

// Send only once the subscription has received its first frame.
export const watchOwner = Effect.gen(function* () {
  const { client, view } = yield* assignedTicket
  const current = yield* Stream.runHead(client.changes)
  const frames = yield* view.observe("owner", { positioned: true }).pipe(
    Stream.tap(({ position }) =>
      Effect.gen(function* () {
        if (position.seq !== 2) return
        yield* client.send.AddNote({ text: "Call after lunch" })
        yield* client.send.Resolve()
      }),
    ),
    Stream.runCollect,
  )
  return { current, frames }
}).pipe(Effect.provide(live), Effect.scoped)

export const confirmNote = Effect.gen(function* () {
  const { client, view } = yield* assignedTicket
  const writer = yield* View.client(surface.withSend(AddNote), "42")
  const receipt = yield* writer.send.AddNote({ text: "Call after lunch" })
  const confirmed = yield* view.read("owner", {
    after: receipt.position,
    positioned: true,
  })
  const page = yield* client.timeline({ fromSeq: 2, limit: 1 })
  return { confirmed, page }
}).pipe(Effect.provide(live), Effect.scoped)

export const readTicket = Effect.gen(function* () {
  const { client } = yield* assignedTicket
  const current = yield* client.read(note)
  const updates = yield* Stream.runHead(client.observe(note))
  const proof = yield* client.awaitPresent(assignment)
  yield* client.send.Resolve()
  const ended = yield* Effect.result(client.awaitPresent(assignment))
  return { current, updates, name: owner(proof), ended }
}).pipe(Effect.provide(live), Effect.scoped)

export const rehearse = Effect.gen(function* () {
  const sim = yield* Simulator.make(TicketChart, { name: "42", input: {} })
  const assigned = Result.getOrThrow(sim.send(Assign.make({ assignee: "Mina" })))
  const update = AddNote.make({ text: "Call after lunch" })
  const edited = Result.getOrThrow(assigned.send(update))
  const local = Selection.option(details, edited.snapshot)
  const publicOwner = yield* surface.project("owner", edited.snapshot)
  const branch = Result.getOrThrow(edited.send(Resolve.make({})))
  return { local, publicOwner, evidence: edited.trace, hypothetical: branch.snapshot }
})
