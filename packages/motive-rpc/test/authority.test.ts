import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Option, Result, Schema, Stream } from "effect"
import { RpcClient, RpcMiddleware } from "effect/rpc"
import { TestClock } from "effect/testing"
import { Query, View } from "@radiantops/motive"
import { AccessDenied, ViewRpc } from "@radiantops/motive-rpc"
import { Assign, Assigned, TicketChart, owner } from "../../motive/fixtures/Ticket.js"
import { journal } from "../../motive/test/author-errors.js"
import { Denied, open, tickets } from "./fixtures.js"
import { backends, connect, engine, protocols } from "./transport.js"

const Principal = Context.Reference<string>("test/Principal", { defaultValue: () => "anonymous" })
class Unauthenticated extends Schema.TaggedError<Unauthenticated, { readonly brand: unique symbol }>()(
  "Unauthenticated",
  {},
) {}
class Authenticate extends RpcMiddleware.Service<Authenticate>()("test/Authenticate", {
  error: Unauthenticated,
}) {}
const identity = Layer.succeed(
  Authenticate,
  Authenticate.of((effect, { headers }) => {
    const actor = headers["x-actor"]
    return actor ? Effect.provideService(effect, Principal, actor) : Effect.fail(new Unauthenticated())
  }),
)

for (const backend of backends)
  for (const protocol of protocols) {
    const suite = backend + " / " + protocol + " / "
    it.effect(
      suite + "keeps the middleware principal through delivery and withholds a changed value on denial",
      () => {
        const checks: string[] = []
        let allowed = true
        const endpoint = ViewRpc.make(
          View.make(TicketChart)
            .withView("assignee", TicketChart.at(Assigned).select(owner), {
              schema: Schema.String,
              error: Denied,
              authorize: ({ position }) =>
                Effect.flatMap(Principal, (actor) => {
                  checks.push(actor)
                  return actor === "Sam" && allowed
                    ? Effect.void
                    : Effect.fail(Denied.make({ at: position.seq }))
                }),
            })
            .withSend(Assign),
        )
        const group = endpoint.group.middleware(Authenticate)
        const handlers = Layer.merge(
          identity,
          endpoint.toLayer({
            authorize: (request) =>
              request.payload.instanceId === "42" ? Effect.void : Effect.fail(new AccessDenied()),
          }),
        )
        return Effect.gen(function* () {
          const local = yield* open
          const { rpc } = yield* connect(protocol, group)
          const ticket = endpoint.client(rpc, "42")
          const sam = RpcClient.withHeaders({ "x-actor": "Sam" })
          expect(yield* Effect.flip(ticket.read("assignee"))).toBeInstanceOf(Unauthenticated)
          expect(yield* Effect.flip(sam(endpoint.client(rpc, "other").read("assignee")))).toBeInstanceOf(
            AccessDenied,
          )
          const frames: unknown[] = []
          const first = yield* Deferred.make<void>()
          const stream = yield* ticket.observe("assignee").pipe(
            Stream.take(2),
            Stream.runForEach((value) => {
              frames.push(value)
              return Deferred.succeed(first, undefined)
            }),
            sam,
            Effect.result,
            Effect.forkScoped,
          )
          yield* Deferred.await(first)
          const other = yield* ticket
            .read("assignee")
            .pipe(RpcClient.withHeaders({ "x-actor": "Lee" }), Effect.flip)
          expect(other).toEqual({ _tag: "Denied", at: 1 })
          allowed = false
          yield* local.send.Assign({ assignee: "private value" })
          const exit = yield* Fiber.join(stream)
          expect(frames, "the revoked principal received another frame").toEqual([Option.none()])
          expect(exit).toEqual(Result.fail({ _tag: "Denied", at: 2 }))
          expect(checks).toEqual(["Sam", "Lee", "Sam"])
        }).pipe(
          Effect.scoped,
          Effect.provide(handlers.pipe(Layer.provideMerge(engine(backend)))),
          TestClock.withLive,
        )
      },
    )

    it.effect(
      suite + "skips earlier frames at a future floor and distinguishes a present null from absence",
      () => {
        const checks: number[] = []
        const endpoint = ViewRpc.make(
          View.make(TicketChart).withView("null", TicketChart.at(Assigned).select(Query.of<null>(null)), {
            schema: Schema.Null,
            error: Schema.Never,
            authorize: ({ position }) =>
              Effect.sync(() => {
                checks.push(position.seq)
              }),
          }),
        )
        return Effect.gen(function* () {
          const arrival = yield* Deferred.make<void>()
          const reading = yield* Deferred.make<void>()
          const handlers = endpoint.toLayer({
            authorize: (request) => {
              if (request.operation === "send" || !request.payload.after) return Effect.void
              return Effect.asVoid(
                Deferred.succeed(request.operation === "read" ? reading : arrival, undefined),
              )
            },
          })
          yield* Effect.gen(function* () {
            const local = yield* open
            const { rpc } = yield* connect(protocol, endpoint.group)
            const ticket = endpoint.client(rpc, "42")
            expect(yield* ticket.read("null")).toEqual(Option.none())
            const after = { chart: "Ticket", instance: "42", seq: 2 } as const
            const read = yield* ticket.read("null", { after, positioned: true }).pipe(Effect.forkScoped)
            const current = yield* ticket
              .observe("null", { after, positioned: true })
              .pipe(Stream.runHead, Effect.forkScoped)
            yield* Deferred.await(arrival)
            yield* Deferred.await(reading)
            yield* local.send.Assign({ assignee: "Sam" })
            expect(yield* Fiber.join(read)).toEqual({ position: after, value: Option.some(null) })
            expect(yield* Fiber.join(current)).toEqual(
              Option.some({ position: after, value: Option.some(null) }),
            )
            expect(checks).toEqual([1, 2, 2])
          }).pipe(Effect.scoped, Effect.provide(handlers))
        }).pipe(Effect.provide(engine(backend)), TestClock.withLive)
      },
    )
  }

it.effect("denies and says why if a policy in plain JavaScript returns no Effect", () => {
  const endpoint = ViewRpc.make(tickets())
  const log = journal()
  // @ts-expect-error A Promise is not an Effect.
  const handlers = endpoint.toLayer({ authorize: async () => {} })
  return Effect.gen(function* () {
    yield* open
    const { rpc } = yield* connect("memory", endpoint.group)
    expect(yield* Effect.flip(endpoint.client(rpc, "42").read("assignee"))).toBeInstanceOf(AccessDenied)
    expect(log.about("did not return an Effect")).toHaveLength(1)
  }).pipe(
    Effect.scoped,
    Effect.provide(handlers.pipe(Layer.provideMerge(engine("memory")), Layer.provideMerge(log.logger))),
  )
})
