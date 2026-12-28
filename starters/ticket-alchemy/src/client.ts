import { connect } from "@radiantops/motive-alchemy/client"
import { InspectRpc } from "@radiantops/motive-rpc"
import { Console, Effect, Layer, Option, Stream } from "effect"
import { RpcClient, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import { TicketChart, TicketSurface, ticketId } from "./ticket.ts"

export function watch(url: string, token: string, assignee: string) {
  return Effect.gen(function* () {
    const client = yield* connect([TicketSurface], url)
    const ticket = client.Ticket(ticketId)
    const receipt = yield* ticket.send.Assign({ assignee })
    const banner = yield* ticket.read("banner", { after: receipt.position })
    yield* Console.log("Committed", receipt.position, Option.getOrNull(banner))
    yield* ticket
      .observe("banner")
      .pipe(Stream.runForEach((value) => Console.log("Live", Option.getOrNull(value))))
  }).pipe(RpcClient.withHeaders({ authorization: "Bearer " + token }), Effect.scoped)
}

// Inspection is a separate RPC group with its own authorization policy.
export function inspectHead(url: string, token?: string) {
  const protocol = RpcClient.layerProtocolSocket().pipe(
    Layer.provide(RpcSerialization.layerJson),
    Layer.provide(Socket.layerWebSocket(url)),
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  )
  return Effect.gen(function* () {
    const rpc = yield* RpcClient.make(InspectRpc.group)
    const head = rpc["StatechartInspect/headCheckpoint"]({
      chartName: TicketChart.name,
      instanceId: ticketId,
    })
    return yield* token ? RpcClient.withHeaders({ authorization: "Bearer " + token })(head) : head
  }).pipe(Effect.provide(protocol), Effect.scoped)
}
