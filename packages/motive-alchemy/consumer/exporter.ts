import * as AWS from "@alchemy.run/aws"
import * as MotiveAlchemy from "@radiantops/motive-alchemy"
import * as Node from "@radiantops/motive-alchemy/node"
import * as Motive from "@radiantops/motive-alchemy/platform"
import { Query, Rules, State, Statechart, StatechartEngine, States, View } from "@radiantops/motive"
import type { Engine } from "@radiantops/motive/driver"
import { AccessDenied, ViewRpc } from "@radiantops/motive-rpc"
import { Config, Context, Effect, Layer, Redacted, Schema } from "effect"
import type { RpcClient, RpcClientError } from "effect/rpc"

const Assign = Schema.TaggedStruct("Assign", { assignee: Schema.NonEmptyString })
const rules = Rules.of<typeof Ticket>()
export class Ticket extends State.Compound<Ticket>()("Ticket") {
  static states = States.make(() => [Unassigned, Assigned])
}
export class Unassigned extends State.Atomic<Unassigned>()("Unassigned") {
  static rules = rules(this, ({ on }) => [
    on(Assign, Assigned, ({ event }) => ({ assignee: event.assignee })),
  ])
}
export class Assigned extends State.Atomic<Assigned>()("Assigned", { assignee: Schema.NonEmptyString }) {}
export const chart = Statechart.make(Ticket, { accepts: [Assign] })
const assignee = chart.at(Assigned).select(
  Query.gen(function* () {
    return (yield* Assigned).assignee
  }),
)
// Give both Desk and the standalone client one public declaration to refer
// to. Expanding two copies of the recursive chart trips TS2589 downstream.
export const ticketSurface = () =>
  View.make(chart)
    .withView("assignee", assignee, { schema: Schema.String, error: Schema.Never })
    .withSend(Assign)
export interface TicketSurface extends ReturnType<typeof ticketSurface> {}
export const surface: TicketSurface = ticketSurface()
export const tickets = ViewRpc.make(surface)
export const group = tickets.group
type Transport = RpcClient.FromGroup<typeof group, RpcClientError.RpcClientError>
export const client = (rpc: Transport) => tickets.client(rpc, "42")

// Separate services make a dropped policy or registration requirement visible
// to the second package, even if another policy still requires a service.
export class Register extends Context.Service<
  Register,
  Effect.Effect<void, { readonly _tag: "RegistrationFailed" }>
>()("proof/Register") {}
export class Seed extends Context.Service<Seed, Effect.Effect<void, { readonly _tag: "SeedFailed" }>>()(
  "proof/Seed",
) {}
export class Member extends Context.Service<Member, string>()("proof/Member") {}
export class Inspector extends Context.Service<Inspector, string>()("proof/Inspector") {}
export class Operator extends Context.Service<Operator, string>()("proof/Operator") {}
export class RowAccess extends Context.Service<RowAccess, string>()("proof/RowAccess") {}
export class IncidentAccess extends Context.Service<IncidentAccess, string>()("proof/IncidentAccess") {}
export class Browser extends Context.Service<Browser, string>()("proof/Browser") {}

function requireRole<R>(role: Effect.Effect<string, never, R>) {
  return (_: unknown, headers: MotiveAlchemy.RequestHeaders) =>
    Effect.flatMap(role, (expected) =>
      headers["x-role"] === expected ? Effect.void : Effect.fail(new AccessDenied()),
    )
}

export const app = MotiveAlchemy.make({
  name: "tickets",
  registrations: Layer.mergeAll(
    chart.toLayer(),
    Layer.effectDiscard(Effect.flatten(Register)),
    Layer.effectDiscard(StatechartEngine.StatechartOps),
  ),
  rpc: [MotiveAlchemy.expose(surface, { authorize: requireRole(Member) })],
  inspect: MotiveAlchemy.inspect({ authorize: requireRole(Inspector) }),
  ops: MotiveAlchemy.ops({
    authorize: requireRole(Operator),
    authorizeRow: requireRole(RowAccess),
    redactIncident: (record, headers) =>
      Effect.as(requireRole(IncidentAccess)(record, headers), { ...record, cause: [] }),
  }),
  workbench: MotiveAlchemy.workbench({
    charts: [chart],
    authorize: (_, headers) =>
      Effect.flatMap(Browser, (expected) =>
        headers["x-role"] === expected
          ? Effect.void
          : Effect.fail({ _tag: "AccessDenied" as const, reason: "Forbidden" }),
      ),
  }),
  beforeServe: Effect.gen(function* () {
    yield* (yield* StatechartEngine.StatechartOps).listParked(chart.name)
    yield* Effect.flatten(Seed)
    yield* (yield* chart.client)(Statechart.id("42")).start()
  }),
})

const options = {
  host: "127.0.0.1",
  port: 0,
  storage: { kind: "sqlite", sqlitePath: ":memory:" },
} satisfies MotiveAlchemy.NodeServerOptions
export const boot = Node.serve(app, options)
export const live = Node.layer(app, options)

// Export both sides of the Platform boundary. The author constructs the
// bucket and capability once, but the runtime alone calls the archive.
export class Desk extends Motive.App<Desk>()("Desk", [surface]) {}
export class Archive extends Context.Service<
  Archive,
  (key: string, body: string) => Effect.Effect<void, "ArchiveUnavailable">
>()("proof/Archive") {}
export class MemberToken extends Context.Service<MemberToken, Redacted.Redacted<string>>()(
  "proof/MemberToken",
) {}

export const deskApp = MotiveAlchemy.make({
  name: "desk",
  registrations: chart.toLayer() satisfies Layer.Layer<never, never, Engine.StatechartEngine>,
  rpc: [
    MotiveAlchemy.expose(surface, {
      authorize: (_, headers) =>
        Effect.flatMap(MemberToken, (token) =>
          headers.authorization === "Bearer " + Redacted.value(token)
            ? Effect.void
            : Effect.fail(new AccessDenied()),
        ),
    }),
  ],
  beforeServe: Effect.gen(function* () {
    yield* (yield* chart.client)(Statechart.id("42")).start()
    yield* (yield* Archive)("tickets/42", "Unassigned")
  }),
})

export const deskBuild = Effect.gen(function* () {
  const bucket = yield* AWS.S3.Bucket("Archive", {})
  const put = yield* AWS.S3.PutObject(bucket).pipe(Effect.provide(AWS.S3.PutObjectHttp))
  const token = yield* Config.Redacted("TICKET_TOKEN")
  return Layer.merge(
    Layer.succeed(MemberToken, token),
    Layer.succeed(Archive, (key, body) =>
      put({ Key: key, Body: body }).pipe(
        Effect.asVoid,
        Effect.mapError(() => "ArchiveUnavailable" as const),
      ),
    ),
  )
})

export const DeskLive = Desk.make({ main: import.meta.url, app: deskApp }, deskBuild)
