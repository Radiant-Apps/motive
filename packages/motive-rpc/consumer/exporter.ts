import { Effect, Schema } from "effect"
import { RpcClient } from "effect/rpc"
import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { ViewRpc } from "@radiantops/motive-rpc"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const Audit = Schema.TaggedStruct("Audit", {})
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Atomic<Ticket>()("Ticket", {
  assignee: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("Unassigned"))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Assign).update(Ticket, ({ event }) => ({ assignee: event.assignee })),
    on(Audit),
  ])
}

export const chart = Statechart.make(Ticket, { accepts: [Assign, Audit] })
const owner = chart.select(
  Query.gen(function* () {
    return (yield* Ticket).assignee
  }),
)
const surface = View.make(chart)
  .withView("assignee", owner, { schema: Schema.String, error: Schema.Never })
  .withSend(Assign)
export const tickets = ViewRpc.make(surface)
export const group = tickets.group
export const handlers = tickets.toLayer(ViewRpc.allowAll)
export const remote = Effect.gen(function* () {
  const rpc = yield* RpcClient.make(group)
  return tickets.client(rpc, "42")
})

import type { RpcClientError } from "effect/rpc"
import { Context, PrimaryKey } from "effect"
import { Namespace } from "@radiantops/motive"
import { InspectRpc, OpsRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"

export const http = ViewHttpApi.make(surface)
export const operatorHttp = ViewHttpApi.makeOps(chart)
export const unaryOpsHandlers = operatorHttp.toLayer({
  authorize: () => Effect.void,
  authorizeRow: () => Effect.void,
  redactIncident: Effect.succeed,
})
export const unaryHandlers = http.toLayer({ authorize: () => Effect.void })
export const operatorHandlers = OpsRpc.toLayer({
  authorize: () => Effect.void,
  authorizeRow: () => Effect.void,
  redactIncident: (record) => Effect.succeed({ ...record, duties: [] }),
})
export class Inspection extends Context.Service<Inspection, InspectRpc.Reader>()("Inspection") {}
export const inspectHandlers = InspectRpc.toLayer(Inspection, () => Effect.void)
export class Approve extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()("Approve", {
  id: Schema.String,
}) {
  [PrimaryKey.symbol]() {
    return this.id
  }
}
const Legal = Namespace.make("Legal", [Approve])
const Editorial = Namespace.make("Editorial", [Approve])
const deskRules = Rules.of<typeof Desk>()
export class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = deskRules(this, ({ on }) => [on(Legal.Approve), on(Editorial.Approve)])
}
export const desk = Statechart.make(Desk, { accepts: [Legal.Approve, Editorial.Approve] })
export const reviews = ViewRpc.make(View.make(desk).withSend([Legal.Approve, Editorial.Approve]))
export const publicGroup = group.merge(reviews.group)
export const merged = publicGroup.merge(OpsRpc.group, InspectRpc.group)
type Transport = RpcClient.FromGroup<typeof merged, RpcClientError.RpcClientError>
export const bind = (rpc: Transport) => tickets.client(rpc, "42")
export const operator = (rpc: Transport) => OpsRpc.client(rpc)
export class Workspace {
  static readonly rpc = tickets.group
  readonly ticket
  readonly reviewer
  constructor(rpc: Transport) {
    this.ticket = tickets.client(rpc, "42")
    this.reviewer = reviews.client(rpc, "desk")
  }
}
