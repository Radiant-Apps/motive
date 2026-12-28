import { Effect, Layer, Option, type Stream } from "effect"
import { HttpRouter } from "effect/http"
import { RpcClient, type RpcClientError, RpcTest } from "effect/rpc"
import { HttpApiBuilder, HttpApiClient } from "effect/http-api"
import { StatechartEngine, Statechart, type View } from "@radiantops/motive"
import type { Engine } from "@radiantops/motive/driver"
import { type AccessDenied, ViewRpc } from "@radiantops/motive-rpc"
import {
  bind,
  chart,
  desk,
  handlers,
  http,
  merged,
  operator,
  operatorHttp,
  publicGroup,
  remote,
  reviews,
  tickets,
  Workspace,
} from "./exporter.js"

type Matches<A, B> = [A, B] extends [B, A] ? (0 extends 1 & A ? false : true) : false
type Prove<A extends true> = A
type Transport = RpcClientError.RpcClientError
export const unary = HttpApiClient.make(http.api)
const routes = HttpApiBuilder.layer(http.api).pipe(Layer.provide(http.toLayer(ViewRpc.allowAll)))
const registered = chart.toLayer().pipe(Layer.provideMerge(StatechartEngine.layerMemory))
export const server = HttpRouter.serve(routes).pipe(Layer.provideMerge(registered))
export const unaryOps = HttpApiClient.make(operatorHttp.api)
type Operator = ReturnType<typeof operator>
type Disposition = ReturnType<Operator["disposition"]>
type Incident = ReturnType<Operator["incident"]>
export const client = Effect.gen(function* () {
  const rpc = yield* RpcClient.make(merged)
  const ticket = bind(rpc)
  const workspace = new Workspace(rpc)
  const another = yield* remote
  return [ticket, workspace.ticket, another, tickets.client(rpc, "42")] as const
})
export function use(ticket: Workspace["ticket"]) {
  const send = ticket.send.Assign({ assignee: "Ada" })
  const read = ticket.read("assignee", { positioned: true })
  const observe = ticket.observe("assignee")
  return { send, read, observe }
}
type Calls = ReturnType<typeof use>
type Reader = Engine.ViewClientError | AccessDenied | Transport
type Writer = View.Refusal | ViewRpc.SendError | Transport
export type Proof = [
  Prove<Matches<Effect.Success<Disposition>, Engine.Disposition | undefined>>,
  Prove<Matches<Effect.Success<Incident>, Engine.Incident | undefined>>,
  Prove<Matches<Effect.Error<Disposition>, Engine.InspectError | AccessDenied | Transport>>,
  Prove<Matches<Effect.Error<Incident>, Engine.InspectError | AccessDenied | Transport>>,
  Prove<Matches<Effect.Error<Calls["read"]>, Reader>>,
  Prove<Matches<Stream.Error<Calls["observe"]>, Reader>>,
  Prove<Matches<Stream.Success<Calls["observe"]>, Option.Option<string>>>,
  Prove<Matches<Effect.Error<Calls["send"]>, Writer>>,
  Prove<Matches<Effect.Services<Calls["read"]>, never>>,
  Prove<Matches<Effect.Success<Calls["read"]>, View.Positioned<string, "Ticket", "42">>>,
  Prove<Matches<Effect.Success<Calls["send"]>, View.Handled<View.Identity<"Ticket">, "42">>>,
  Prove<Matches<Effect.Success<typeof remote>, Workspace["ticket"]>>,
]

const live = Layer.merge(handlers, reviews.toLayer(ViewRpc.allowAll)).pipe(
  Layer.provideMerge(StatechartEngine.layerMemory),
)
await Effect.runPromise(
  Effect.gen(function* () {
    yield* chart.register()
    yield* (yield* chart.client)(Statechart.id("42")).start()
    yield* desk.register()
    yield* (yield* desk.client)(Statechart.id("desk")).start()
    const rpc = yield* RpcTest.makeClient(publicGroup)
    const reviewer = reviews.client(rpc, "desk")
    const legal = yield* reviewer.send.Legal.Approve({ id: "same" })
    const editorial = yield* reviewer.send.Editorial.Approve({ id: "same" })
    if (legal.position.seq !== 2 || editorial.position.seq !== 3) throw Error("Approval keys collided")
    const ticket = tickets.client(rpc, "42")
    const ack = yield* ticket.send.Assign({ assignee: "Ada" })
    const result = yield* ticket.read("assignee", { after: ack.position, positioned: true })
    if (result.position.seq !== 2 || Option.getOrNull(result.value) !== "Ada") throw Error("Wrong ticket")
  }).pipe(Effect.scoped, Effect.provide(live)),
)
