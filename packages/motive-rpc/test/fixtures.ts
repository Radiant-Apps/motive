import { Namespace, Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { Effect, PrimaryKey, Schema } from "effect"
import { ViewRpc } from "@radiantops/motive-rpc"
import {
  Assigned,
  Assign,
  Pause,
  Resolve,
  Resume,
  TicketChart,
  owner,
} from "../../motive/fixtures/Ticket.js"

export const Denied = Schema.TaggedStruct("Denied", { at: Schema.FiniteFromString })
export function tickets(
  authorize: NonNullable<View.Spec<typeof Schema.String, typeof Denied>["authorize"]> = () => Effect.void,
) {
  return View.make(TicketChart)
    .withView("assignee", TicketChart.at(Assigned).select(owner), {
      schema: Schema.String,
      error: Schema.Never,
    })
    .withView("public", TicketChart.select(Query.of<string>("visible")), {
      schema: Schema.String,
      error: Denied,
      authorize,
    })
    .withSend([Assign, Pause, Resolve, Resume])
}
export const open = Effect.gen(function* () {
  yield* TicketChart.register()
  const ticket = (yield* TicketChart.client)(Statechart.id("42"))
  yield* ticket.start({ ticketId: "server-only" })
  return ticket
})

export class Approve extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
  id: Schema.String,
  round: Schema.Int,
}) {
  [PrimaryKey.symbol]() {
    return this.id
  }
}

const Legal = Namespace.make("Legal", [Approve])
const Editorial = Namespace.make("Editorial", [Approve])
const Private = Schema.TaggedStruct("Private", {})
const rules = Rules.of<typeof Desk>()
export class Desk extends State.Atomic<Desk>()("Desk", {
  count: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Legal.Approve).update(Desk, ({ state }) => ({ count: state.count + 1 })),
    on(Editorial.Approve).update(Desk, ({ state }) => ({ count: state.count + 10 })),
    on(Private).update(Desk, () => ({ count: -1 })),
  ])
}
export const desk = Statechart.make(Desk, { accepts: [Legal.Approve, Editorial.Approve, Private] })
export const deskSurface = View.make(desk)
  .withView(
    "count",
    desk.select(
      Query.gen(function* () {
        return (yield* Desk).count
      }),
    ),
    {
      schema: Schema.FiniteFromString,
      error: Schema.Never,
    },
  )
  .withSend([Legal.Approve, Editorial.Approve])
export const deskRpc = ViewRpc.make(deskSurface)
export const approval = { id: "shared/🌍", round: 1 }
