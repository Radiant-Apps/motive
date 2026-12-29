import assert from "node:assert/strict"
import { createServer } from "node:net"
import type * as AWS from "@alchemy.run/aws"
import type * as Daytona from "@alchemy.run/daytona"
import type * as DockerProvider from "@alchemy.run/docker"
import type * as E2B from "@alchemy.run/e2b"
import type * as Modal from "@alchemy.run/modal"
import type * as NeonProvider from "@alchemy.run/neon"
import * as MotiveAlchemy from "@radiantops/motive-alchemy"
import * as Aws from "@radiantops/motive-alchemy/aws"
import * as Browser from "@radiantops/motive-alchemy/client"
import * as Database from "@radiantops/motive-alchemy/database"
import * as Docker from "@radiantops/motive-alchemy/docker"
import * as Fly from "@radiantops/motive-alchemy/fly"
import * as Local from "@radiantops/motive-alchemy/local"
import * as Neon from "@radiantops/motive-alchemy/neon"
import type * as Node from "@radiantops/motive-alchemy/node"
import type * as Motive from "@radiantops/motive-alchemy/platform"
import * as Sandbox from "@radiantops/motive-alchemy/sandbox"
import type { View } from "@radiantops/motive"
import type { Engine } from "@radiantops/motive/driver"
import type { ClusterStatechartEngine } from "@radiantops/motive-cluster"
import { AccessDenied, type ViewRpc } from "@radiantops/motive-rpc"
import type { StatechartInspect, StatechartStorage } from "@radiantops/motive-storage"
import type { Provider, StackServices } from "alchemy"
import type * as Command from "alchemy/Command"
import type { ProviderCollectionShape } from "alchemy/Provider"
import { Config, Effect, Layer, Option, Schema, type Scope } from "effect"
import { RpcClient, type RpcClientError, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import type { SqlClient } from "effect/sql"
import {
  app,
  Archive,
  boot,
  Browser as BrowserRole,
  client,
  Desk,
  deskApp,
  deskBuild,
  DeskLive,
  group,
  IncidentAccess,
  Inspector,
  live,
  Member,
  MemberToken,
  Operator,
  Register,
  RowAccess,
  Seed,
  surface,
} from "./exporter.js"

type Matches<A, B> = [A, B] extends [B, A] ? (0 extends 1 & A ? false : true) : false
type Prove<A extends true> = A
type OpsServices = Operator | RowAccess | IncidentAccess
type OpsPolicy = NonNullable<typeof app.ops>["policy"]
type Needs = Register | Member | Inspector | OpsServices | BrowserRole | Seed
type Provided = Engine.StatechartEngine | Engine.StatechartOps | StatechartInspect | StatechartStorage
type Runtime = Provided | Layer.Success<typeof ClusterStatechartEngine.layer> | SqlClient.SqlClient
type StartupFailure = { readonly _tag: "RegistrationFailed" } | { readonly _tag: "SeedFailed" }
type Transport = RpcClientError.RpcClientError
type Ticket = ReturnType<typeof client>
const send = (ticket: Ticket) => ticket.send.Assign({ assignee: "Ada" })
type Ack = Effect.Success<ReturnType<typeof send>>
const read = (ticket: Pick<Ticket, "read">, ack: Ack) =>
  ticket.read("assignee", { after: ack.position, positioned: true })
type PolicyServices<P extends (...args: never[]) => Effect.Effect<unknown, unknown, unknown>> =
  Effect.Services<ReturnType<P>>
export type Proof = [
  Prove<
    Matches<
      Layer.Services<typeof app.registrations>,
      Register | Engine.StatechartEngine | Engine.StatechartOps
    >
  >,
  Prove<Matches<Effect.Services<NonNullable<typeof app.beforeServe>>, Seed | Provided>>,
  Prove<Matches<PolicyServices<(typeof app.rpc)[number]["policy"]["authorize"]>, Member>>,
  Prove<Matches<PolicyServices<NonNullable<typeof app.inspect>["authorize"]>, Inspector>>,
  Prove<Matches<PolicyServices<OpsPolicy["authorize"]>, OpsServices>>,
  Prove<Matches<PolicyServices<OpsPolicy["authorizeRow"]>, OpsServices>>,
  Prove<Matches<PolicyServices<NonNullable<OpsPolicy["redactIncident"]>>, OpsServices>>,
  Prove<Matches<PolicyServices<NonNullable<typeof app.workbench>["authorize"]>, BrowserRole>>,
  Prove<Matches<Effect.Services<typeof boot>, Needs | Scope.Scope>>,
  Prove<Matches<Effect.Success<typeof boot>, Node.RunningNodeHost>>,
  Prove<Matches<Extract<Effect.Error<typeof boot>, StartupFailure>, StartupFailure>>,
  Prove<Matches<Layer.Services<typeof live>, Needs>>,
  Prove<Matches<Layer.Success<typeof live>, Runtime>>,
  Prove<Matches<Extract<Layer.Error<typeof live>, StartupFailure>, StartupFailure>>,
  Prove<Matches<Ack, View.Handled<View.Identity<"Ticket">, "42">>>,
  Prove<Matches<Effect.Services<ReturnType<typeof send>>, never>>,
  Prove<Matches<Effect.Services<ReturnType<typeof read>>, never>>,
  Prove<Matches<Effect.Error<ReturnType<typeof send>>, View.Refusal | ViewRpc.SendError | Transport>>,
  Prove<Matches<Effect.Success<ReturnType<typeof read>>, View.Positioned<string, "Ticket", "42">>>,
  Prove<Matches<Effect.Error<ReturnType<typeof read>>, Engine.ViewClientError | AccessDenied | Transport>>,
]

const connect = (host: Node.RunningNodeHost) => Browser.connect([surface], host.rpcUrl)
type Connection = ReturnType<typeof connect>
type DeskConnection = ReturnType<Effect.Success<typeof Desk>["connect"]>
type DeskClient = Effect.Success<DeskConnection>
const bind = (client: DeskClient) => client.Ticket("42")
type DeskTicket = ReturnType<typeof bind>
const deskRead = (ticket: DeskTicket) => ticket.read("assignee")
export type PlatformProof = [
  Prove<Matches<typeof Desk.surfaces, readonly [typeof surface]>>,
  Prove<Matches<Effect.Success<typeof Desk>, Motive.Client<typeof Desk.surfaces>>>,
  Prove<Matches<Effect.Error<typeof Desk>, never>>,
  Prove<Matches<Effect.Services<typeof Desk>, Motive.Providers>>,
  Prove<Matches<Effect.Success<typeof Desk.resource>, Motive.AppResource>>,
  Prove<Matches<Effect.Error<typeof Desk.resource>, never>>,
  Prove<Matches<Effect.Services<typeof Desk.resource>, Motive.Providers>>,
  Prove<Matches<PolicyServices<(typeof deskApp.rpc)[number]["policy"]["authorize"]>, MemberToken>>,
  Prove<Matches<Effect.Services<NonNullable<typeof deskApp.beforeServe>>, Archive | Provided>>,
  Prove<Matches<Effect.Success<typeof deskBuild>, Layer.Layer<MemberToken | Archive>>>,
  Prove<Matches<Effect.Error<typeof deskBuild>, Config.ConfigError>>,
  Prove<Matches<Effect.Services<typeof deskBuild>, AWS.Providers>>,
  Prove<Matches<Layer.Success<typeof DeskLive>, Desk>>,
  Prove<Matches<Layer.Error<typeof DeskLive>, Config.ConfigError>>,
  Prove<Matches<Layer.Services<typeof DeskLive>, Motive.Host | Motive.Providers | StackServices>>,
  Prove<Matches<Effect.Success<Connection>, DeskClient>>,
  Prove<Matches<Effect.Services<DeskConnection>, Scope.Scope>>,
  Prove<Matches<Effect.Error<DeskConnection>, never>>,
  Prove<Matches<Effect.Services<Connection>, Scope.Scope>>,
  Prove<Matches<Effect.Error<Connection>, never>>,
  Prove<Matches<keyof DeskClient, "Ticket">>,
  Prove<Matches<Omit<DeskTicket, "send">, Omit<Ticket, "send">>>,
  Prove<Matches<Parameters<DeskTicket["read"]>[0], "assignee">>,
  Prove<Matches<Parameters<DeskTicket["observe"]>[0], "assignee">>,
  Prove<Matches<keyof DeskTicket["send"], "Assign">>,
  Prove<Matches<Effect.Success<ReturnType<typeof deskRead>>, Option.Option<string>>>,
  Prove<Matches<Effect.Services<ReturnType<typeof deskRead>>, never>>,
  Prove<
    Matches<Effect.Error<ReturnType<typeof deskRead>>, Engine.ViewClientError | AccessDenied | Transport>
  >,
  Prove<
    Matches<
      Effect.Error<ReturnType<DeskTicket["send"]["Assign"]>>,
      View.Refusal | ViewRpc.SendError | Transport | Browser.RequestTooLarge
    >
  >,
]

// Building a deployment description is pure. No vault or cloud operation
// should run while the consumer assembles these seven alternatives.
const vault = Sandbox.externalVault({
  read: () => Effect.die("unexpected credential read"),
  write: () => Effect.die("unexpected credential write"),
  connect: () => Effect.die("unexpected sandbox connection"),
})
const deployments = {
  aws: DeskLive.pipe(
    Layer.provide(Aws.fargate({ domain: "desk.example.org" }).pipe(Layer.provide(Aws.rds()))),
  ),
  fly: DeskLive.pipe(Layer.provide(Fly.service().pipe(Layer.provide(Fly.postgres())))),
  docker: DeskLive.pipe(
    Layer.provide(Docker.host({ replicas: 2 }).pipe(Layer.provide(Docker.postgres({ volume: "pg" })))),
  ),
  local: DeskLive.pipe(
    Layer.provide(Local.host().pipe(Layer.provide(Database.sqlite({ filename: "desk.sqlite" })))),
  ),
  e2b: DeskLive.pipe(
    Layer.provide(Sandbox.e2b({ ttl: "30 minutes", database: Sandbox.ephemeralSqlite(), vault })),
  ),
  daytona: DeskLive.pipe(
    Layer.provide(
      Sandbox.daytona({
        ttl: "30 minutes",
        database: Neon.postgres({ projectName: "desk" }),
        persistentVolume: "assets",
        vault,
      }),
    ),
  ),
  modal: DeskLive.pipe(
    Layer.provide(
      Sandbox.modal({
        ttl: "30 minutes",
        database: Database.fromUrl(Config.Redacted("PG_URL")),
        persistentVolume: "assets",
      }),
    ),
  ),
}
type Deployment<R> = Layer.Layer<Desk, Config.ConfigError, Motive.Providers | StackServices | R>
type Fargate = AWS.Providers | AWS.AWSEnvironment | Effect.Services<ReturnType<typeof AWS.EC2.Network>>
export type HostProof = [
  Prove<Matches<typeof deployments.aws, Deployment<Fargate>>>,
  Prove<Matches<typeof deployments.fly, Deployment<ProviderCollectionShape<"Fly">>>>,
  Prove<Matches<typeof deployments.docker, Deployment<DockerProvider.Providers>>>,
  Prove<Matches<typeof deployments.local, Deployment<Provider<Command.Dev>>>>,
  Prove<Matches<typeof deployments.e2b, Deployment<E2B.Providers>>>,
  Prove<Matches<typeof deployments.daytona, Deployment<Daytona.Providers | NeonProvider.Providers>>>,
  Prove<Matches<typeof deployments.modal, Deployment<Modal.Providers>>>,
]
assert(Object.values(deployments).every(Layer.isLayer))
assert.equal(Desk.surfaces[0], surface)
assert(Layer.isLayer(Desk.make({ main: import.meta.url, app: deskApp }, deskBuild)))

const decode = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown))
const get = (url: string, headers: Record<string, string> = {}) =>
  Effect.promise(async (signal) => {
    const response = await fetch(url, { headers, signal })
    return { status: response.status, body: decode(await response.text()) }
  })

const order: string[] = []
const services = Layer.mergeAll(
  Layer.succeed(
    Register,
    Effect.sync(() => {
      order.push("register")
    }),
  ),
  Layer.succeed(
    Seed,
    Effect.sync(() => {
      order.push("seed")
    }),
  ),
  Layer.succeed(Member, "member"),
  Layer.succeed(Inspector, "inspect"),
  Layer.succeed(Operator, "operate"),
  Layer.succeed(RowAccess, "operate"),
  Layer.succeed(IncidentAccess, "operate"),
  Layer.succeed(BrowserRole, "browse"),
)

const { server, observations } = await Effect.runPromise(
  Effect.gen(function* () {
    yield* MotiveAlchemy.validate(app)
    assert.deepEqual(order, [])
    const host = yield* boot
    assert.deepEqual(order, ["register", "seed"])
    assert.equal(yield* host.ready, true)
    const health = yield* get(host.url + "/healthz")
    const ready = yield* get(host.url + "/readyz")
    assert.deepEqual(health, {
      status: 200,
      body: { status: "ok", name: app.name },
    })
    assert.deepEqual(ready, {
      status: 200,
      body: { status: "ready", name: app.name },
    })
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket().pipe(
        Layer.provide(Socket.layerWebSocket(host.rpcUrl)),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
        Layer.provide(RpcSerialization.layerJson),
      ),
    )
    const rpc = yield* RpcClient.make(group).pipe(Effect.provideContext(protocol))
    const writer = client(rpc)
    const reader = client(rpc)
    const deskTicket = bind(yield* connect(host))
    const member = RpcClient.withHeaders({ "x-role": "member" })
    assert.ok((yield* Effect.flip(reader.read("assignee"))) instanceof AccessDenied)
    assert.ok((yield* Effect.flip(deskRead(deskTicket))) instanceof AccessDenied)
    assert.ok(Option.isNone(yield* member(reader.read("assignee"))))
    const ack = yield* member(send(writer))
    assert.deepEqual(ack, { _tag: "Handled", position: { chart: "Ticket", instance: "42", seq: 2 } })
    // A distinct handle has no local receipt. It must honor the writer's position.
    const result = yield* member(read(reader, ack))
    assert.deepEqual(result.position, ack.position)
    assert.equal(Option.getOrNull(result.value), "Ada")
    const browserResult = yield* member(read(deskTicket, ack))
    assert.deepEqual(browserResult, result)
    const workbench = host.url + "/workbench"
    const anonymous = yield* get(workbench)
    assert.deepEqual(anonymous, { status: 403, body: { error: "AccessDenied", reason: "Forbidden" } })
    const charts = yield* get(workbench + "/api/charts", { "x-role": "browse" })
    assert.equal(charts.status, 200)
    assert.partialDeepStrictEqual(charts.body, {
      charts: [{ name: "Ticket", geometry: { chartName: "Ticket" } }],
    })
    return {
      server: host,
      observations: {
        health: health.status,
        ready: ready.status,
        position: result.position,
        assignee: Option.getOrNull(result.value),
        browser: {
          deniedAnonymous: true,
          position: browserResult.position,
          assignee: Option.getOrNull(browserResult.value),
        },
        hosts: Object.keys(deployments),
        anonymous: anonymous.status,
        charts: charts.status,
      },
    }
  }).pipe(Effect.scoped, Effect.provide(services), Effect.timeout("30 seconds")),
)
assert.equal(await Effect.runPromise(server.ready), false)
// Rebinding proves that closing the scope actually released the listener.
await new Promise<void>((resolve, reject) => {
  const probe = createServer()
  probe.once("error", reject)
  probe.listen(server.port, server.host, () => probe.close((error) => (error ? reject(error) : resolve())))
})
console.log(JSON.stringify({ ...observations, listenerReleased: true }))
