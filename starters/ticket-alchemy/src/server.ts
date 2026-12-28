import { NodeRuntime } from "@effect/platform-node"
import * as MotiveAlchemy from "@radiantops/motive-alchemy"
import * as Node from "@radiantops/motive-alchemy/node"
import { Statechart } from "@radiantops/motive"
import { AccessDenied } from "@radiantops/motive-rpc"
import { Config, Context, Effect, Layer, type Redacted } from "effect"
import { authorize } from "./policy.ts"
import { TicketChart, TicketSurface, ticketId } from "./ticket.ts"

export class MemberToken extends Context.Service<MemberToken, Redacted.Redacted<string>>()(
  "ticket/MemberToken",
) {}
export class InspectToken extends Context.Service<InspectToken, Redacted.Redacted<string>>()(
  "ticket/InspectToken",
) {}

export const app = MotiveAlchemy.make({
  name: "ticket",
  registrations: TicketChart.toLayer(),
  rpc: [
    MotiveAlchemy.expose(TicketSurface, {
      authorize: ({ payload }, headers) =>
        payload.instanceId === ticketId
          ? Effect.flatMap(MemberToken, (token) => authorize(headers, token))
          : Effect.fail(new AccessDenied()),
    }),
  ],
  inspect: MotiveAlchemy.inspect({
    authorize: (_, headers) =>
      Effect.gen(function* () {
        const inspector = yield* InspectToken
        const member = yield* MemberToken
        return yield* authorize(headers, inspector, member)
      }),
  }),
  beforeServe: Effect.gen(function* () {
    const ticket = (yield* TicketChart.client)(Statechart.id(ticketId))
    yield* ticket.start({ ticketId })
  }),
})

export default app

// Only the standalone start command acquires these services here.
export function run() {
  const tokens = Layer.merge(
    Layer.effect(MemberToken, Config.Redacted("TICKET_TOKEN")),
    Layer.effect(InspectToken, Config.Redacted("INSPECT_TOKEN")),
  )
  NodeRuntime.runMain(
    Node.run(app, {
      host: "127.0.0.1",
      port: 3000,
      storage: { kind: "sqlite", sqlitePath: "./ticket.sqlite" },
    }).pipe(Effect.provide(tokens)),
  )
}
