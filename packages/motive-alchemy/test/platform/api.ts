// Cloudflare.Worker.fetch uses Effect's HTTP request and response services.
// @effect-diagnostics unstableApiUsage:off
import * as Cloudflare from "@alchemy.run/cloudflare"
import { Effect, Option } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { RpcClient } from "effect/rpc"
import { Desk } from "./desk.js"

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url },
  Effect.gen(function* () {
    const desk = yield* Desk
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const client = yield* desk.connect()
        const ticket = client.Ticket("42")
        const assignee = yield* ticket
          .read("assignee")
          .pipe(RpcClient.withHeaders({ authorization: request.headers.authorization ?? "" }))
        return HttpServerResponse.jsonUnsafe({ assignee: Option.getOrNull(assignee) })
      }).pipe(
        Effect.scoped,
        Effect.catchTag("AccessDenied", () => Effect.succeed(HttpServerResponse.empty({ status: 403 }))),
        Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 502 })),
      ),
    }
  }),
) {}
