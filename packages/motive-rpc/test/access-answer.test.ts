import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Effect, Layer, Stream } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { HttpApiBuilder, HttpApiClient } from "effect/http-api"
import { TestClock } from "effect/testing"
import { AccessDenied, InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { open, tickets } from "./fixtures.js"
import { connect, engine } from "./transport.js"

const surface = tickets()
const endpoint = ViewRpc.make(surface)
const unary = ViewHttpApi.make(surface)
const none = () => Effect.succeed([])
const reader: InspectRpc.Reader = {
  headCheckpoint: () => Effect.undefined,
  members: none,
  steps: none,
  outboxPending: none,
  instancesByStatus: none,
  parkJournal: none,
}
/** Any other end means that the check let the request in. */
const denied = <A, E, R>(request: Effect.Effect<A, E, R>) =>
  Effect.match(request, { onFailure: (error) => error instanceof AccessDenied, onSuccess: () => false })

it.effect("requires a definite boolean from a session lookup", () => {
  const sessions = new Map<string, { canRead: boolean }>()
  // @ts-expect-error A missing session would succeed with undefined, like Effect.void.
  endpoint.toLayer({ authorize: () => Effect.succeed(sessions.get("current")?.canRead) })
  const handlers = endpoint.toLayer({
    authorize: () => Effect.succeed(sessions.get("current")?.canRead === true),
  })
  return Effect.gen(function* () {
    yield* open
    const { rpc } = yield* connect("memory", endpoint.group)
    const ticket = endpoint.client(rpc, "42")
    expect(yield* denied(ticket.read("assignee"))).toBe(true)
    sessions.set("current", { canRead: true })
    yield* ticket.read("assignee")
  }).pipe(Effect.scoped, Effect.provide(handlers.pipe(Layer.provideMerge(engine("memory")))))
})

for (const answer of [false, true, undefined, null, 0, "", "yes"]) {
  const allowed = answer === true || answer === undefined
  it.effect(
    `every access check that answers ${JSON.stringify(answer)} ${allowed ? "allows" : "denies"}`,
    () => {
      // Exercise malformed successful answers from untyped hosts too.
      const authorize = (): Effect.Effect<void> =>
        answer === undefined ? Effect.void : Effect.succeed(answer)
      const handlers = Layer.mergeAll(
        endpoint.toLayer({ authorize }),
        InspectRpc.toLayer(Effect.succeed(reader), authorize),
        OpsRpc.toLayer({
          authorize: ({ operation }) => (operation === "listParked" ? authorize() : Effect.void),
          authorizeRow: authorize,
        }),
      )
      const web = createServer()
      const routes = HttpApiBuilder.layer(unary.api).pipe(Layer.provide(unary.toLayer({ authorize })))
      const server = HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
      )
      return Effect.gen(function* () {
        yield* open
        yield* Layer.build(server)
        const address = web.address()
        if (!address || typeof address === "string") throw new Error("Missing TCP address")
        const http = yield* HttpApiClient.make(unary.api, {
          baseUrl: "http://127.0.0.1:" + address.port,
        }).pipe(Effect.provide(FetchHttpClient.layer))
        const { rpc } = yield* connect("memory", endpoint.group.merge(InspectRpc.group).merge(OpsRpc.group))
        const ticket = endpoint.client(rpc, "42")
        const target = { chartName: "Ticket", instanceId: "42" }
        const payload = { instanceId: "42", view: "assignee" }
        const requests = {
          read: denied(ticket.read("assignee")),
          observe: denied(Stream.runHead(ticket.observe("assignee"))),
          send: denied(ticket.send.Assign({ assignee: "Sam" })),
          "JSON read": denied(http.Ticket.read({ payload })),
          inspect: denied(rpc["StatechartInspect/headCheckpoint"](target)),
          listParked: denied(rpc["StatechartOps/listParked"]({ chartName: "Ticket" })),
          authorizeRow: denied(
            rpc["StatechartOps/redriveParked"]({ target, expectedIncidentId: "x", dutyId: "y" }),
          ),
        }
        const all = yield* Effect.all(requests)
        expect(all).toEqual(Object.fromEntries(Object.keys(requests).map((name) => [name, !allowed])))
      }).pipe(
        Effect.scoped,
        Effect.provide(handlers.pipe(Layer.provideMerge(engine("memory")))),
        TestClock.withLive,
      )
    },
  )
}

it.effect("denies reads and sends from untyped hosts that omit the policy", () => {
  // @ts-expect-error Hosts must opt in, even for public surfaces.
  const handlers = endpoint.toLayer()
  return Effect.gen(function* () {
    yield* open
    const { rpc } = yield* connect("memory", endpoint.group)
    const ticket = endpoint.client(rpc, "42")
    expect(yield* denied(ticket.read("assignee"))).toBe(true)
    expect(yield* denied(Stream.runHead(ticket.observe("assignee")))).toBe(true)
    expect(yield* denied(ticket.send.Assign({ assignee: "Sam" }))).toBe(true)
  }).pipe(Effect.scoped, Effect.provide(handlers.pipe(Layer.provideMerge(engine("memory")))))
})
