import { StatechartEngine as Engine } from "@radiantops/motive"
import { ViewRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { Context, Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { TicketChart, ticketView } from "../../lessons/wave2f/charts/ticketView.js"

// A second isolated run lets you try a keyed send even after resolving the first ticket.
export const openUnary = Effect.gen(function* () {
  const context = yield* Layer.build(Engine.layerMemory)
  const engine = Context.get(context, Engine.StatechartEngine)
  const instanceId = "T-42"
  yield* TicketChart.register().pipe(Effect.provideContext(context))
  yield* engine.start(TicketChart.name, instanceId, Engine.StartInput.make({ input: undefined }))
  const api = ViewHttpApi.make(ticketView(() => true))
  const routes = HttpApiBuilder.layer(api.api).pipe(
    Layer.provide(api.toLayer(ViewRpc.allowAll)),
    Layer.provide(Layer.succeed(Engine.StatechartEngine, engine)),
    // The in-process web adapter provides the HTTP services without a listening socket.
    // @effect-diagnostics-next-line unstableApiUsage:off
    Layer.provide(HttpServer.layerServices),
  )
  const app = yield* Effect.acquireRelease(
    // @effect-diagnostics-next-line unstableApiUsage:off
    Effect.sync(() => HttpRouter.toWebHandler(routes, { disableLogger: true })),
    (app) => Effect.promise(() => app.dispose()),
  )
  const messageId = "cred-7"
  let seq = (yield* engine.snapshot(TicketChart.name, instanceId)).seq
  return (action: string) =>
    Effect.gen(function* () {
      const address = action === "tamper" ? "Other/ApproveCredit" : "ApproveCredit"
      const header = ViewRpc.deriveEventPrimaryKey(address, messageId)
      const event = { _tag: "ApproveCredit", creditId: messageId, amount: action === "reuse" ? 90 : 50 }
      const body = JSON.stringify({ instanceId, event, messageId })
      const response = yield* Effect.promise(() =>
        app.handler(
          new Request("https://demo.invalid/statecharts/Ticket/send", {
            method: "POST",
            headers: { "content-type": "application/json", [ViewRpc.EventPrimaryKeyHeader]: header },
            body,
          }),
        ),
      )
      const text = yield* Effect.promise(() => response.text())
      const head = yield* engine.snapshot(TicketChart.name, instanceId)
      const advanced = head.seq !== seq
      seq = head.seq
      return {
        action,
        advanced,
        event,
        messageId,
        matches: header === ViewRpc.deriveEventPrimaryKey(event._tag, messageId),
        status: response.status,
        text,
        seq,
      }
    })
})
export type Unary = Effect.Success<ReturnType<Effect.Success<typeof openUnary>>>
