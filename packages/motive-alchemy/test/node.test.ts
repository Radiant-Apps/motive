import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer, request } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import * as App from "@radiantops/motive-alchemy"
import * as Node from "@radiantops/motive-alchemy/node"
import { handleWorkbenchRequest } from "@radiantops/motive-alchemy/workbench"
import {
  Activity,
  Migration,
  Query,
  Rules,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
  View,
} from "@radiantops/motive"
import { Engine, Inspection } from "@radiantops/motive/driver"
import { AccessDenied, InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import {
  StatechartInspect,
  StatechartMigration,
  StatechartStorage,
  driver as storageDriver,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import {
  Cause,
  Clock,
  ConfigProvider,
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import { RpcClient, Rpc, RpcGroup, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import { expectTypeOf } from "expect-type"
import { DecodeRevision, EncodeRevision, Revision } from "../../motive/fixtures/Send.js"
import { Assign, Assigned, TicketChart, owner } from "../../motive/fixtures/Ticket.js"
import { one, two, version } from "../../motive/test/message-release.js"
import { approval, Approve, Denied, desk, deskRpc, deskSurface } from "../../motive-rpc/test/fixtures.js"
import { pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { boom, journal } from "../../motive/test/author-errors.js"

const allow = () => Effect.void
const policy = { authorize: allow }
const deskView = App.expose(deskSurface, policy)
const example = { name: "reviews", registrations: desk.toLayer(), rpc: [deskView] }
const target = { chartName: desk.name, instanceId: "42" }
const start = Effect.gen(function* () {
  yield* (yield* Engine.StatechartEngine).start(target.chartName, target.instanceId)
})

it.effect(
  "constructs and validates frozen policies without registration, SQL, authorization or seeding",
  () =>
    Effect.gen(function* () {
      let calls = 0
      const record = () => {
        calls++
        return Effect.void
      }
      const charts = [desk]
      const rpc = [App.expose(deskSurface, { authorize: record })]
      const app = App.make({
        name: "review-desk",
        registrations: Layer.effectDiscard(Effect.suspend(record)),
        beforeServe: Effect.suspend(record),
        rpc,
        inspect: App.inspect({ authorize: record }),
        ops: App.ops({ authorize: record, authorizeRow: record }),
        workbench: App.workbench({ authorize: record, charts }),
        migrationSources: charts,
      })
      rpc.length = 0
      charts.length = 0
      yield* App.validate(app)
      expect(calls).toBe(0)
      expect(App.isAppDefinition(app)).toBe(true)
      expect(App.isAppDefinition(example)).toBe(false)
      expect(app.rpc).toHaveLength(1)
      expect(app.workbench?.charts).toEqual([desk])
      expect(app.migrationSources).toEqual([desk])
      expect(app).toMatchObject({
        rpcPath: "/rpc",
        storagePrefix: "statechart",
        workbench: { path: "/workbench" },
      })
      for (const value of [
        app,
        app.rpc,
        app.rpc[0],
        app.rpc[0]?.policy,
        app.inspect,
        app.ops,
        app.ops?.policy,
        app.workbench,
        app.workbench?.charts,
        app.migrationSources,
      ])
        expect(Object.isFrozen(value)).toBe(true)
    }),
)

it.effect("refuses absent policies at the call site and rechecks forged exposures on validation", () =>
  Effect.gen(function* () {
    // @ts-expect-error A public surface still requires explicit admission.
    expect(() => App.expose(deskSurface), "expose accepted a missing authorization policy").toThrow(
      App.MissingAuthorizationPolicyError,
    )
    // @ts-expect-error Inspection cannot inherit View admission.
    expect(() => App.inspect({})).toThrow(App.MissingAuthorizationPolicyError)
    // @ts-expect-error A request-level decision alone cannot authorize an outbox row.
    expect(() => App.ops(policy)).toThrow(App.MissingAuthorizationPolicyError)
    // @ts-expect-error A row-level decision alone cannot authorize an operation.
    expect(() => App.ops({ authorizeRow: allow })).toThrow(App.MissingAuthorizationPolicyError)
    const invalidRedactor = { ...policy, authorizeRow: allow, redactIncident: false }
    // @ts-expect-error A malformed redactor must not silently disable redaction.
    expect(() => App.ops(invalidRedactor)).toThrow(App.MissingAuthorizationPolicyError)
    // @ts-expect-error Workbench access is independent, even for public views.
    expect(() => App.workbench({ charts: [desk] })).toThrow(App.MissingAuthorizationPolicyError)
    const app = App.make(example)
    const bad = App.MissingAuthorizationPolicyError
    const forgedView = App.validate({
      ...app,
      // @ts-expect-error Unchecked JavaScript can replace a valid exposure policy.
      rpc: [{ ...deskView, policy: {} }],
    })
    const forgedInspect = App.validate({
      ...app,
      // @ts-expect-error A copied brand cannot stand in for an authorizer.
      inspect: { [App.InspectConfigTypeId]: true },
    })
    const forgedOps = App.validate({
      ...app,
      // @ts-expect-error Validate row authorization again at the deployment boundary.
      ops: { [App.OpsConfigTypeId]: true, policy },
    })
    const forgedRedactor = App.validate({
      ...app,
      // @ts-expect-error Recheck the optional redactor before serving.
      ops: { [App.OpsConfigTypeId]: true, policy: invalidRedactor },
    })
    const forgedWorkbench = App.validate({
      ...app,
      // @ts-expect-error Even a valid chart list does not authorize a Workbench.
      workbench: { [App.WorkbenchConfigTypeId]: true, charts: [desk], title: "Desk", path: "/desk" },
    })
    for (const attempt of [forgedView, forgedInspect, forgedOps, forgedRedactor, forgedWorkbench])
      expect(yield* Effect.flip(attempt)).toBeInstanceOf(bad)
    const duplicate = { ...app, rpc: [deskView, deskView] }
    expect(() => App.make(duplicate), "make accepted a duplicate chart exposure").toThrow(
      App.DuplicateRpcExposureError,
    )
    expect(yield* Effect.flip(App.validate(duplicate))).toMatchObject({
      _tag: "DuplicateRpcExposureError",
      chartName: desk.name,
      tag: "Statechart/Desk/read",
    })
  }),
)

it.effect(
  "rejects ambiguous paths, SQL identifiers, missing charts and invalid node overrides before binding",
  () =>
    Effect.gen(function* () {
      const error = App.InvalidDeploymentConfigError
      const bench = App.workbench({ charts: [desk], ...policy })
      const app = App.make({ ...example, workbench: bench })
      for (const change of [
        { name: "  " },
        { storagePrefix: "a".repeat(33) },
        { storagePrefix: "5abc" },
        { clusterPrefix: "one-two" },
        { clusterPrefix: "α" },
        { clusterPrefix: "STATECHART" },
        { rpcPath: "/readyz" },
        { rpcPath: "/healthz" },
        { rpcPath: "rpc" },
        { rpcPath: "/workbench" },
        { workbench: { ...bench, charts: [] } },
        { workbench: { ...bench, title: "  " } },
        { workbench: { ...bench, path: "/readyz" } },
      ]) {
        expect(() => App.make({ ...app, ...change })).toThrow(error)
        expect(yield* Effect.flip(App.validate({ ...app, ...change }))).toBeInstanceOf(error)
      }
      expect(() => App.workbench({ ...policy, charts: [desk, desk] })).toThrow(error)
      expect(() => App.workbench({ ...policy, charts: [desk], path: "ops" })).toThrow(error)
      expect(() => App.expose({ ...deskSurface }, policy)).toThrow(error)
      // @ts-expect-error A plain record is not a registration Layer.
      expect(() => App.make({ ...example, registrations: {} })).toThrow(error)
      // @ts-expect-error The brand is required even when both fields are present.
      expect(() => App.make({ ...example, rpc: [{ surface: deskSurface, policy }] })).toThrow(error)
      // @ts-expect-error A migration source is an assembled chart or its registration.
      expect(() => App.make({ ...example, migrationSources: [{}] })).toThrow(error)
      for (const change of [
        { allowedOrigins: ["null"] },
        { allowedOrigins: ["https://desk.example/path"] },
        { port: 65536 },
        { port: -1 },
        { port: 0.5 },
        { runnerPort: -1 },
        { rpcPath: "relative" },
        { rpcPath: "/workbench/api/charts" },
        { readyPath: "/rpc" },
        { healthPath: "/readyz" },
        { healthPath: "/workbench/" },
      ])
        expect(yield* Effect.flip(Node.serve(app, change))).toBeInstanceOf(error)
    }),
)

const backend = postgres ? "PostgreSQL 18.4" : "SQLite"
const host = "127.0.0.1"
const storage = Effect.gen(function* () {
  const suffix = randomUUID().slice(0, 8)
  const prefixes = { storagePrefix: "store_" + suffix, clusterPrefix: "bus_" + suffix }
  if (postgres) {
    const pg = pgConfig()
    const databaseUrl = Redacted.make(
      `postgresql://${pg.username}:${encodeURIComponent(Redacted.value(pg.password))}@${pg.host}:${pg.port}/${pg.database}`,
    )
    return {
      ...prefixes,
      config: { ...prefixes, kind: "postgres" as const, databaseUrl },
      provider: ConfigProvider.fromUnknown({ DATABASE_URL: Redacted.value(databaseUrl) }),
    }
  }
  const directory = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "motive-host-"))),
    (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  )
  const sqlitePath = join(directory, "charts.sqlite")
  return {
    ...prefixes,
    config: { ...prefixes, kind: "sqlite" as const, sqlitePath },
    provider: ConfigProvider.fromUnknown({ MOTIVE_SQLITE_PATH: sqlitePath }),
  }
})

it.runIf(postgres)("reads rows of PostgreSQL up to the size in the option or in the environment", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const variable = "MOTIVE_POSTGRES_MAX_MESSAGE_SIZE"
    const limit = (option?: number, value?: string) =>
      Layer.build(
        Node.layer(App.make(example), {
          storage: { ...config, ...(option !== undefined && { maxMessageSize: option }) },
          runnerHost: host,
          runnerPort: 41207,
        }),
      ).pipe(
        Effect.scoped,
        Effect.map(
          (context) => storageDriver(Context.get(context, StatechartStorage).db).db.maxMessageSize,
        ),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown(value === undefined ? {} : { [variable]: value }),
        ),
      )
    expect(yield* limit()).toBe(16 * 1024 * 1024)
    expect(yield* limit(undefined, "33554432")).toBe(33554432)
    expect(yield* limit(65536, "33554432")).toBe(65536)
    for (const wrong of [limit(65535), limit(1e6 + 0.5), limit(2 ** 30 + 1), limit(undefined, "1000")])
      expect(yield* Effect.flip(wrong)).toMatchObject({
        _tag: "InvalidDeploymentConfigError",
        field: "storage.maxMessageSize",
      })
  }).pipe(Effect.scoped, Effect.runPromise),
)

function connect<R extends Rpc.Any>(url: string, group: RpcGroup.RpcGroup<R>) {
  return Effect.gen(function* () {
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket().pipe(
        Layer.provide(Socket.layerWebSocket(url)),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
        Layer.provide(RpcSerialization.layerJson),
      ),
    )
    return yield* RpcClient.make(group).pipe(Effect.provideContext(protocol))
  })
}

function socketWithoutReplies(url: string) {
  return Effect.gen(function* () {
    const socket = yield* Effect.acquireRelease(
      Effect.sync(() => new WebSocket(url)),
      (socket) => Effect.sync(() => socket.close()),
    )
    yield* Effect.callback<void>((resume) => {
      socket.addEventListener("open", () => resume(Effect.void), { once: true })
      socket.addEventListener("error", () => resume(Effect.die(new Error("WebSocket failed"))), {
        once: true,
      })
    })
    return socket
  })
}
const decode = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown))
const http = (url: string, headers: Record<string, string> = {}, method = "GET") =>
  Effect.promise(async (signal) => {
    const response = await fetch(url, { headers, method, signal })
    const body = await response.text()
    return {
      status: response.status,
      body: response.headers.get("content-type")?.includes("json") ? decode(body) : body,
    }
  })

const availablePort = Effect.promise(
  () =>
    new Promise<number>((resolve, reject) => {
      const socket = createServer()
      socket.once("error", reject)
      socket.listen(0, host, () => {
        const address = socket.address()
        socket.close((error) => {
          if (error || !address || typeof address === "string") reject(error ?? new Error("No TCP address"))
          else resolve(address.port)
        })
      })
    }),
)

function upgradeStatus(url: string, origin?: string) {
  return Effect.promise(
    (signal) =>
      new Promise<number | undefined>((resolve, reject) => {
        const probe = request(url, {
          signal,
          headers: {
            ...(origin !== undefined && { Origin: origin }),
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          },
        })
        probe.on("error", reject)
        probe.on("upgrade", (_, socket) => {
          socket.destroy()
          resolve(101)
        })
        probe.on("response", (response) => {
          response.resume()
          resolve(response.statusCode)
        })
        probe.end()
      }),
  )
}

it.effect(backend + " / supplies the same operator service during registration and before serving", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    let registered: Engine.Ops | undefined
    const app = App.make({
      ...example,
      registrations: Layer.merge(
        desk.toLayer(),
        Layer.effectDiscard(
          Effect.gen(function* () {
            registered = yield* StatechartEngine.StatechartOps
          }),
        ),
      ),
      beforeServe: Effect.gen(function* () {
        const ops = yield* StatechartEngine.StatechartOps
        expect(ops).toBe(registered)
        expect(yield* ops.listParked(desk.name)).toEqual([])
      }),
    })
    const boot = Node.serve(app, { host, port: 0, storage: config })
    expectTypeOf<Effect.Services<typeof boot>>().toEqualTypeOf<Scope.Scope>()
    expect(yield* (yield* boot).ready).toBe(true)
  }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(backend + " / checks the WebSocket Origin before the direct host upgrades", () =>
  Effect.gen(function* () {
    const app = App.make(example)
    for (const options of [{}, { allowedOrigins: ["https://desk.example"] }, { allowedOrigins: [] }]) {
      const { config } = yield* storage
      const server = yield* Node.serve(app, { host, port: 0, storage: config, ...options })
      const rpc = server.url + "/rpc"
      expect(yield* upgradeStatus(rpc)).toBe(101)
      expect(yield* upgradeStatus(rpc, server.url)).toBe(options.allowedOrigins ? 403 : 101)
      expect(yield* upgradeStatus(rpc, "https://desk.example")).toBe(
        options.allowedOrigins?.length ? 101 : 403,
      )
      for (const origin of ["null", "https://desk.example.other", "http://desk.example"])
        expect(yield* upgradeStatus(rpc, origin)).toBe(403)
    }

    // Generated Alchemy deployments configure origins via MOTIVE_ALLOWED_ORIGINS behind TLS termination.
    const { config: envConfig } = yield* storage
    const envServer = yield* Node.serve(app, { host, port: 0, storage: envConfig }).pipe(
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown({
          MOTIVE_ALLOWED_ORIGINS: "https://api.desk.example, https://app.desk.example",
        }),
      ),
    )
    expect(yield* upgradeStatus(envServer.url + "/rpc", "https://api.desk.example")).toBe(101)
    expect(yield* upgradeStatus(envServer.url + "/rpc", "https://app.desk.example")).toBe(101)
    expect(yield* upgradeStatus(envServer.url + "/rpc", envServer.url)).toBe(403)
    expect(yield* upgradeStatus(envServer.url + "/rpc", "https://evil.example")).toBe(403)
    expect(
      yield* Effect.flip(
        Node.serve(app, { host, port: 0, storage: envConfig }).pipe(
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromUnknown({ MOTIVE_ALLOWED_ORIGINS: "https://desk.example/path" }),
          ),
        ),
      ),
    ).toBeInstanceOf(App.InvalidDeploymentConfigError)
  }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(backend + " / serves liveness during seeding, refuses HTTP and upgrade traffic until ready", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const app = App.make({
      ...example,
      beforeServe: Effect.gen(function* () {
        yield* start
        yield* Deferred.succeed(entered, undefined)
        yield* Deferred.await(release)
      }),
    })
    const port = yield* availablePort
    const url = `http://${host}:${port}`
    const running = yield* Effect.gen(function* () {
      const startup = yield* Node.serve(app, { host, port, storage: config }).pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      expect(yield* http(url + "/healthz")).toEqual({ status: 200, body: { status: "ok", name: app.name } })
      const early = yield* http(url + "/readyz")
      expect(early, `readyz returned ${early.status} during beforeServe`).toEqual({
        status: 503,
        body: { status: "starting", name: app.name },
      })
      expect((yield* http(url + "/rpc")).status).toBe(503)
      expect(yield* upgradeStatus(url + "/rpc")).toBe(503)
      yield* Deferred.succeed(release, undefined)
      const server = yield* Fiber.join(startup)
      expect(yield* server.ready).toBe(true)
      expect(yield* http(server.readyUrl)).toEqual({
        status: 200,
        body: { status: "ready", name: app.name },
      })
      expect(yield* upgradeStatus(url + "/private")).toBe(404)
      const rpc = yield* connect(server.rpcUrl, deskRpc.group)
      expect(yield* deskRpc.client(rpc, "42").read("count")).toEqual(Option.some(0))
      return server
    }).pipe(Effect.scoped)
    expect(yield* running.ready).toBe(false)
  }).pipe(Effect.scoped, TestClock.withLive),
)

class Permissions extends Context.Service<
  Permissions,
  {
    readonly member: string
    readonly inspector: string
    readonly operator: string
    readonly workbench: string
  }
>()("test/Permissions") {}
const roles = { member: "reviewer", inspector: "read-only", operator: "ops", workbench: "browser" }
function requireRole(role: keyof typeof roles) {
  return (_: unknown, headers: App.RequestHeaders) =>
    Effect.flatMap(Permissions, (permitted) =>
      headers["x-role"] === permitted[role] ? Effect.void : Effect.fail(new AccessDenied()),
    )
}

it.effect(
  backend + " / preserves registration, seed, policy and codec services across the host boundary",
  () =>
    Effect.gen(function* () {
      class Register extends Context.Service<
        Register,
        Effect.Effect<void, { readonly _tag: "RegistrationFailed" }>
      >()("test/Register") {}
      class Seed extends Context.Service<Seed, Effect.Effect<void, { readonly _tag: "SeedFailed" }>>()(
        "test/Seed",
      ) {}
      class Inspect extends Context.Service<Inspect, "inspect">()("test/Inspect") {}
      class Operate extends Context.Service<Operate, "operate">()("test/Operate") {}
      class CheckRow extends Context.Service<CheckRow, "row">()("test/CheckRow") {}
      class Browse extends Context.Service<Browse, "browse">()("test/Browse") {}
      const { config } = yield* storage
      const surface = View.make(TicketChart).withView("revision", TicketChart.select(Query.of<number>(7)), {
        schema: Revision,
        error: Schema.Never,
      })
      const endpoint = ViewRpc.make(surface)
      const order: string[] = []
      const app = App.make({
        name: "codecs",
        registrations: Layer.mergeAll(
          Layer.effectDiscard(Effect.flatten(Register)),
          desk.toLayer(),
          TicketChart.toLayer(),
        ),
        rpc: [App.expose(deskSurface, { authorize: requireRole("member") }), App.expose(surface, policy)],
        inspect: App.inspect({ authorize: () => Effect.asVoid(Inspect) }),
        ops: App.ops({
          authorize: () => Effect.asVoid(Operate),
          authorizeRow: () => Effect.asVoid(CheckRow),
        }),
        workbench: App.workbench({ charts: [desk], authorize: () => Effect.asVoid(Browse) }),
        beforeServe: Effect.gen(function* () {
          yield* Effect.flatten(Seed)
          yield* (yield* TicketChart.client)(Statechart.id("42")).start({ ticketId: "t" })
        }),
      })
      const boot = Node.serve(app, { host, port: 0, storage: config })
      type Needs = Register | Seed | Permissions | EncodeRevision | Inspect | Operate | CheckRow | Browse
      expectTypeOf<Effect.Services<typeof boot>>().toEqualTypeOf<Needs | Scope.Scope>()
      const live = Node.layer(app, { storage: config })
      expectTypeOf<Layer.Services<typeof live>>().toEqualTypeOf<Needs>()
      expectTypeOf<
        Extract<Effect.Error<typeof boot>, { readonly _tag: "RegistrationFailed" | "SeedFailed" }>
      >().toEqualTypeOf<{ readonly _tag: "RegistrationFailed" } | { readonly _tag: "SeedFailed" }>()
      const server = yield* boot.pipe(
        Effect.provideService(
          Register,
          Effect.sync(() => {
            order.push("registered")
          }),
        ),
        Effect.provideService(
          Seed,
          Effect.sync(() => {
            order.push("seeded")
          }),
        ),
        Effect.provideService(Permissions, roles),
        Effect.provideService(EncodeRevision, (n) => "v" + n),
        Effect.provideService(Inspect, "inspect"),
        Effect.provideService(Operate, "operate"),
        Effect.provideService(CheckRow, "row"),
        Effect.provideService(Browse, "browse"),
      )
      expect(order).toEqual(["registered", "seeded"])
      const client = endpoint.client(yield* connect(server.rpcUrl, endpoint.group), "42")
      const reading = client.read("revision")
      expectTypeOf<Effect.Services<typeof reading>>().toEqualTypeOf<DecodeRevision>()
      expect(yield* reading.pipe(Effect.provideService(DecodeRevision, (v) => Number(v.slice(1))))).toEqual(
        Option.some(7),
      )
    }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(
  backend + " / multiplexes charts on two sockets and withholds a changed frame on revocation",
  () =>
    Effect.gen(function* () {
      const { provider, storagePrefix, clusterPrefix } = yield* storage
      let allowed = true
      const surface = View.make(TicketChart)
        .withView("assignee", TicketChart.at(Assigned).select(owner), {
          schema: Schema.String,
          error: Denied,
          authorize: ({ position }) =>
            allowed ? Effect.void : Effect.fail(Denied.make({ at: position.seq })),
        })
        .withSend(Assign)
      const ticketRpc = ViewRpc.make(surface)
      const member = { authorize: requireRole("member") }
      const app = App.make({
        name: "review-desk",
        storagePrefix,
        clusterPrefix,
        registrations: Layer.merge(desk.toLayer(), TicketChart.toLayer()),
        rpc: [App.expose(deskSurface, member), App.expose(surface, member)],
        beforeServe: Effect.gen(function* () {
          yield* start
          yield* (yield* TicketChart.client)(Statechart.id("42")).start({ ticketId: "server-only" })
        }),
      })
      const server = yield* Node.serve(app, { host, port: 0, rpcPath: "/v1/socket" }).pipe(
        Effect.provideService(ConfigProvider.ConfigProvider, provider),
        Effect.provideService(Permissions, roles),
      )
      expect((yield* http(server.url + "/rpc")).status).toBe(404)
      const group = deskRpc.group.merge(ticketRpc.group)
      const [a, b] = yield* Effect.all([connect(server.rpcUrl, group), connect(server.rpcUrl, group)], {
        concurrency: "unbounded",
      })
      const writer = deskRpc.client(a, "42")
      const reader = deskRpc.client(b, "42")
      const ticket = ticketRpc.client(a, "42")
      const viewer = ticketRpc.client(b, "42")
      const asMember = RpcClient.withHeaders({ "x-role": roles.member })
      expect(yield* Effect.flip(reader.read("count"))).toBeInstanceOf(AccessDenied)
      const initial = yield* Deferred.make<void>()
      const frames: unknown[] = []
      const stream = yield* viewer.observe("assignee").pipe(
        Stream.take(2),
        Stream.runForEach((value) => {
          frames.push(value)
          return Deferred.succeed(initial, undefined)
        }),
        asMember,
        Effect.flip,
        Effect.forkScoped,
      )
      yield* Deferred.await(initial)
      const ack = yield* asMember(writer.send.Legal.Approve(approval))
      expect(ack).toEqual({ _tag: "Handled", position: { chart: "Desk", instance: "42", seq: 2 } })
      expect(yield* asMember(reader.read("count", { after: ack.position, positioned: true }))).toEqual({
        value: Option.some(1),
        position: ack.position,
      })
      expect(yield* asMember(reader.send.Legal.Approve(approval))).toEqual(ack)
      expect(
        yield* Effect.flip(asMember(reader.send.Legal.Approve({ ...approval, round: 2 }))),
      ).toBeInstanceOf(Engine.Conflict)
      expect(yield* asMember(writer.read("count", { positioned: true }))).toEqual({
        value: Option.some(1),
        position: ack.position,
      })
      allowed = false
      yield* asMember(ticket.send.Assign({ assignee: "withheld" }))
      expect(yield* Fiber.join(stream)).toEqual({ _tag: "Denied", at: 2 })
      expect(frames).toEqual([Option.none()])
      expect(yield* Effect.flip(asMember(viewer.read("assignee")))).toEqual({ _tag: "Denied", at: 2 })
      expect(yield* asMember(reader.read("count"))).toEqual(Option.some(1))
    }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(backend + " / redacts parked and archived incidents and serves their disposition", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const Work = Activity.make("Work", { success: Schema.Void })
    const rules = Rules.of<typeof Job>()
    class Job extends State.Atomic<Job>()("Job") {
      static rules = rules(this, ({ invoke, on }) => [invoke(Work), on(Work.Done)])
    }
    const job = Statechart.make(Job)
    const who = { chartName: job.name, instanceId: "failed" }
    const causes: number[] = []
    const app = App.make({
      name: "jobs",
      registrations: job.toLayer({ activities: { Work: () => Effect.die(new Error("private")) } }),
      rpc: [],
      beforeServe: Effect.gen(function* () {
        yield* (yield* Engine.StatechartEngine).start(job.name, who.instanceId)
      }),
      ops: App.ops({
        authorize: allow,
        authorizeRow: allow,
        redactIncident: (record, headers) =>
          Effect.gen(function* () {
            yield* requireRole("operator")(record, headers)
            causes.push(record.cause.length)
            return { ...record, cause: [], duties: [] }
          }),
      }),
    })
    const server = yield* Node.serve(app, { host, port: 0, storage: config }).pipe(
      Effect.provideService(Permissions, roles),
    )
    const rpc = yield* connect(server.rpcUrl, OpsRpc.group)
    const remote = OpsRpc.client(rpc)
    const operate = RpcClient.withHeaders({ "x-role": roles.operator })
    const [incident] = yield* operate(rpc["StatechartOps/listParked"]({ chartName: job.name })).pipe(
      Effect.repeat({ until: (rows) => rows.length > 0, schedule: Schedule.spaced("10 millis") }),
      Effect.timeout("5 seconds"),
    )
    expect(incident).toMatchObject({ target: who, cause: [], duties: [] })
    const expectedIncidentId = incident!.incidentId
    const requestId = "stop"
    const answer = yield* operate(
      rpc["StatechartOps/interruptParked"]({ target: who, expectedIncidentId, requestId }),
    )
    expect(answer.outcome).toBe("Interrupted")
    expect(yield* operate(remote.disposition(who, requestId))).toEqual(answer)
    expect(yield* Effect.flip(remote.incident(who, expectedIncidentId))).toBeInstanceOf(AccessDenied)
    expect(yield* operate(remote.incident(who, expectedIncidentId))).toEqual(incident)
    expect(causes).toHaveLength(2)
    for (const length of causes) expect(length).toBeGreaterThan(0)
  }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(backend + " / keeps inspection, operator actions and Workbench authority independent", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const requests: string[] = []
    const rows: string[] = []
    const app = App.make({
      ...example,
      beforeServe: start,
      inspect: App.inspect({ authorize: requireRole("inspector") }),
      ops: App.ops({
        authorize: requireRole("operator"),
        authorizeRow: ({ rowId }) => {
          rows.push(rowId)
          return Effect.fail(new AccessDenied())
        },
      }),
      workbench: App.workbench({
        charts: [desk],
        title: 'Desk <script>alert("hello")</script> & friends',
        authorize: ({ method, path }, headers) =>
          Effect.flatMap(Permissions, (permitted) => {
            requests.push(method + " " + path)
            const role = headers["x-role"]
            return role === permitted.workbench
              ? Effect.void
              : Effect.fail({
                  _tag: "AccessDenied" as const,
                  reason: role ? "private: " + role : "Missing authentication",
                })
          }),
      }),
    })
    const server = yield* Node.serve(app, { host, port: 0, storage: config }).pipe(
      Effect.provideService(Permissions, roles),
    )
    const rpc = yield* connect(server.rpcUrl, deskRpc.group.merge(InspectRpc.group, OpsRpc.group))
    yield* deskRpc.client(rpc, "42").send.Legal.Approve(approval)
    const read = rpc["StatechartInspect/headCheckpoint"]
    const list = rpc["StatechartOps/listParked"]
    const wake = rpc["StatechartOps/redriveOutbox"]
    const inspect = RpcClient.withHeaders({ "x-role": roles.inspector })
    const operate = RpcClient.withHeaders({ "x-role": roles.operator })
    const anonymous = yield* Effect.result(read(target))
    if (anonymous._tag === "Success") throw new Error("Anonymous inspection returned a checkpoint")
    for (const error of [
      anonymous.failure,
      yield* Effect.flip(operate(read(target))),
      yield* Effect.flip(inspect(list({ chartName: desk.name }))),
      yield* Effect.flip(operate(OpsRpc.client(rpc).incident(target, "missing"))),
      yield* Effect.flip(wake({ target })),
      yield* Effect.flip(operate(wake({ target, rowIds: ["private-row"] }))),
    ]) {
      expect(error).toBeInstanceOf(AccessDenied)
      expect(JSON.stringify(error)).toEqual('{"_tag":"AccessDenied"}')
    }
    expect(rows).toEqual(["private-row"])
    expect(yield* inspect(read(target))).toMatchObject({ seq: 2, status: "running" })
    expect(yield* operate(list({ chartName: desk.name }))).toEqual([])
    yield* operate(wake({ target }))
    const base = server.workbenchUrl!
    const browser = { "x-role": roles.workbench }
    const details = "/api/inspect?chart=Desk&instance=42"
    const unauthenticated = yield* http(base + details)
    expect(unauthenticated, `Workbench returned ${unauthenticated.status} without authorization`).toEqual({
      status: 401,
      body: { error: "AccessDenied", reason: "Missing authentication" },
    })
    expect(yield* http(base, { "x-role": roles.inspector })).toEqual({
      status: 403,
      body: { error: "AccessDenied", reason: "Forbidden" },
    })
    expect((yield* http(base + "/no-such-page", {}, "POST")).status).toBe(401)
    const page = yield* http(base + "/", browser)
    expect(page.status).toBe(200)
    expect(page.body).toContain("&lt;script&gt;alert(&quot;hello&quot;)&lt;/script&gt; &amp; friends")
    expect(page.body).not.toContain("<script>")
    expect(page.body).toContain("/workbench/api/charts")
    expect(yield* http(base + "/api/charts", browser)).toMatchObject({
      status: 200,
      body: { charts: [{ name: desk.name, geometry: { chartName: desk.name, formatVersion: 1 } }] },
    })
    const listing = yield* http(base + "/api/instances?chart=Desk&status=running", browser)
    const summaries = yield* Schema.decodeUnknownEffect(
      Schema.Struct({ instances: Schema.Array(Inspection.InstanceSummary) }),
    )(listing.body)
    expect(summaries.instances[0]?.incidentId).toEqual(Option.none())
    expect(listing).toMatchObject({
      status: 200,
      body: { instances: [{ instanceId: "42", seq: 2 }] },
    })
    const response = yield* http(base + details, browser)
    const decoded = yield* Schema.decodeUnknownEffect(
      Schema.Struct({ headCheckpoint: Inspection.Head, steps: Schema.Array(Inspection.Step) }),
    )(response.body)
    expect(decoded.headCheckpoint.incidentId).toEqual(Option.none())
    expect(decoded.steps.map((step) => step.seq)).toEqual([1, 2])
    expect(response).toMatchObject({
      status: 200,
      body: {
        headCheckpoint: { chartName: desk.name, instanceId: "42", seq: 2 },
        steps: [{ seq: 1 }, { seq: 2 }],
        outboxPending: [],
        parkJournal: [],
      },
    })
    expect((yield* http(base + "/api/instances?chart=Ticket", browser)).status).toBe(404)
    expect((yield* http(base + "/api/inspect?chart=Ticket&instance=42", browser)).status).toBe(404)
    expect((yield* http(base + "/api/inspect?chart=Desk&instance=%00", browser)).status).toBe(400)
    expect(yield* http(base + "/api/inspect?chart=Desk&instance=unborn", browser)).toEqual({
      status: 200,
      body: {
        chartName: "Desk",
        instanceId: "unborn",
        headCheckpoint: null,
        steps: [],
        outboxPending: [],
        parkJournal: [],
      },
    })
    expect(yield* inspect(read({ ...target, instanceId: "unborn" }))).toBeUndefined()
    expect((yield* http(base + "/api/inspect?chart=Desk&chart=Ticket&instance=42", browser)).status).toBe(
      400,
    )
    expect((yield* http(base + "/no-such-page", browser)).status).toBe(404)
    expect((yield* http(base + details, browser, "POST")).status).toBe(405)
    expect(requests).toHaveLength(14)
    expect(requests[0]).toBe("GET /workbench" + details)
  }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect("a Workbench policy that throws or returns no Effect opens nothing, and the log says why", () => {
  const log = journal()
  return Effect.gen(function* () {
    const visit = (authorize: () => Effect.Effect<void>) =>
      Effect.exit(
        handleWorkbenchRequest(
          App.workbench({ charts: [desk], authorize }),
          { method: "GET", path: "/workbench" },
          {},
        ),
      )
    expect(Exit.isFailure(yield* visit(() => boom("policy-secret")))).toBe(true)
    expect(log.about("policy-secret")).toHaveLength(1)
    // @ts-expect-error A Promise is not an Effect.
    expect(Exit.isFailure(yield* visit(async () => {}))).toBe(true)
    expect(log.about("did not return an Effect")).toHaveLength(1)
  }).pipe(Effect.provide(log.logger))
})

it.effect(
  "renders escaped Workbench geometry without an engine and refuses storage reads without inspection",
  () =>
    Effect.gen(function* () {
      const name = "A<&>"
      const bench = App.workbench({ charts: [Statechart.named(desk, name)], path: "/ops/", ...policy })
      const get = (path: string) => handleWorkbenchRequest(bench, { method: "GET", path }, {})
      expect((yield* get("/ops")).body).toContain("A&lt;&amp;&gt;")
      expect((yield* get("/ops/api/charts")).status).toBe(200)
      expect((yield* get("/ops/api/instances?chart=" + encodeURIComponent(name))).status).toBe(503)
      expect((yield* get("/ops/api/inspect?chart=Desk&instance=42")).status).toBe(404)
    }),
)

it.effect(backend + " / shuts everybody out where an access check answers false", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const nobody = { authorize: () => Effect.succeed(false) }
    const app = App.make({
      ...example,
      beforeServe: start,
      rpc: [App.expose(deskSurface, nobody)],
      inspect: App.inspect(nobody),
      ops: App.ops({ ...nobody, authorizeRow: nobody.authorize }),
      workbench: App.workbench({ charts: [desk], ...nobody }),
    })
    const server = yield* Node.serve(app, { host, port: 0, storage: config })
    const rpc = yield* connect(server.rpcUrl, deskRpc.group.merge(InspectRpc.group, OpsRpc.group))
    for (const error of [
      yield* Effect.flip(deskRpc.client(rpc, "42").send.Legal.Approve(approval)),
      yield* Effect.flip(rpc["StatechartInspect/headCheckpoint"](target)),
      yield* Effect.flip(rpc["StatechartOps/listParked"]({ chartName: desk.name })),
    ])
      expect(error).toBeInstanceOf(AccessDenied)
    for (const path of ["/", "/api/charts", "/api/inspect?chart=Desk&instance=42"])
      expect(yield* http(server.workbenchUrl + path)).toEqual({
        status: 403,
        body: { error: "AccessDenied", reason: "Forbidden" },
      })
  }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(backend + " / omits private RPC groups, raw Cluster verbs and Workbench by default", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const server = yield* Node.serve(App.make({ ...example, beforeServe: start }), {
      host,
      port: 0,
      storage: config,
    })
    expect(server.workbenchUrl).toBeUndefined()
    for (const path of ["/workbench", "/workbench/api/charts", "/inspect", "/ops"])
      expect((yield* http(server.url + path)).status).toBe(404)
    const raw = RpcGroup.make(
      Rpc.make("Statechart/Desk/Apply"),
      Rpc.make("Statechart/Desk/Perform"),
      Rpc.make("Statechart/Desk/Due"),
      Rpc.make("Statechart/Desk/Quiesce"),
    )
    const rpc = yield* connect(server.rpcUrl, raw.merge(deskRpc.group, InspectRpc.group, OpsRpc.group))
    for (const call of [
      Effect.asVoid(rpc["StatechartInspect/headCheckpoint"](target)),
      Effect.asVoid(rpc["StatechartOps/listParked"]({ chartName: desk.name })),
      rpc["Statechart/Desk/Apply"](),
      rpc["Statechart/Desk/Perform"](),
      rpc["Statechart/Desk/Due"](),
      rpc["Statechart/Desk/Quiesce"](),
    ]) {
      const exit = yield* Effect.exit(call)
      if (Exit.isSuccess(exit)) throw new Error("Undeclared RPC was callable")
      expect(Cause.pretty(exit.cause)).toContain("Unknown request tag")
    }
    expect(yield* deskRpc.client(rpc, "42").read("count")).toEqual(Option.some(0))
  }).pipe(Effect.scoped, TestClock.withLive),
)

const bell = Timer.relative("Bell")
const alarmRules = Rules.of<typeof Alarm>()
class Alarm extends State.Compound<Alarm>()("Alarm") {
  static states = States.make(() => [Waiting, Armed, Rang])
}
class Waiting extends State.Atomic<Waiting>()("Waiting") {
  static rules = alarmRules(this, ({ on }) => [on(Approve, Armed, ({ event }) => ({ round: event.round }))])
}
class Armed extends State.Atomic<Armed>()("Armed", { round: Schema.Int }) {
  static rules = alarmRules(this, ({ arm, on }) => [arm(bell), on(bell.Done, Rang)])
}
class Rang extends State.Done<Rang>()("Rang") {}
const alarm = Statechart.make(Alarm, { accepts: [Approve] })
const round = alarm.at(Armed).select(
  Query.gen(function* () {
    return (yield* Armed).round
  }),
)
const alarmSurface = View.make(alarm)
  .withView("round", round, {
    schema: Schema.Int,
    error: Schema.Never,
  })
  .withSend(Approve)
const alarmRpc = ViewRpc.make(alarmSurface)
const who = { chartName: alarm.name, instanceId: "release" }
const arm = Effect.gen(function* () {
  const client = (yield* alarm.client)(Statechart.id(who.instanceId))
  yield* client.start()
  yield* client.send.Approve(approval)
})

it.effect(backend + " / serves pending deadlines through the Workbench inspection contract", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const app = App.make({
      name: "deadlines",
      registrations: alarm.toLayer({ timers: { Bell: () => 60_000 } }),
      rpc: [],
      beforeServe: arm,
      workbench: App.workbench({ charts: [alarm], authorize: allow }),
    })
    const server = yield* Node.serve(app, { host, port: 0, storage: config })
    const response = yield* http(server.workbenchUrl + "/api/inspect?chart=Alarm&instance=release")
    expect(response.status).toBe(200)
    const { outboxPending, headCheckpoint } = yield* Schema.decodeUnknownEffect(
      Schema.Struct({ headCheckpoint: Inspection.Head, outboxPending: Schema.Array(Inspection.Duty) }),
    )(response.body)
    expect(headCheckpoint.incidentId).toEqual(Option.none())
    const timer = outboxPending.find((row) => row.kind === "Timer")
    expect(DateTime.toEpochMillis(Option.getOrThrow(timer!.nextDeliverAt))).toBeGreaterThan(
      DateTime.toEpochMillis(headCheckpoint.updatedAt),
    )
  }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(
  backend + " / reopens a committed keyed command with its receipt and original timer deadline",
  () =>
    Effect.gen(function* () {
      const { config, storagePrefix, clusterPrefix, provider } = yield* storage
      const options = { host, port: 0, runnerHost: host, runnerPort: 41201 }
      const common = {
        name: "deadlines",
        storagePrefix,
        clusterPrefix,
        rpc: [App.expose(alarmSurface, policy)],
      }
      let deadline = 0
      const first = yield* Effect.gen(function* () {
        const app = App.make({
          ...common,
          registrations: alarm.toLayer({
            timers: {
              Bell: ({ meta }) => {
                deadline = meta.receivedAt + 2000
                return 2000
              },
            },
          }),
          beforeServe: Effect.asVoid(
            Effect.flatMap(Engine.StatechartEngine, (engine) =>
              engine.start(who.chartName, who.instanceId),
            ),
          ),
        })
        const server = yield* Node.serve(app, { ...options, storage: config })
        const client = alarmRpc.client(yield* connect(server.rpcUrl, alarmRpc.group), who.instanceId)
        // This connection has no message listener. Witness the commit through
        // a different socket, then drop both before retrying on a fresh host.
        const lost = yield* socketWithoutReplies(server.rpcUrl)
        lost.send(
          JSON.stringify({
            _tag: "Request",
            id: "lost",
            tag: "Statechart/Alarm/send",
            headers: [],
            payload: {
              instanceId: who.instanceId,
              messageId: approval.id,
              event: { _tag: "Approve", ...approval },
            },
          }),
        )
        const position = { chart: alarm.name, instance: who.instanceId, seq: 2 } as const
        expect(yield* client.read("round", { after: position, positioned: true })).toEqual({
          value: Option.some(1),
          position,
        })
        const receipt = { _tag: "Handled", position }
        expect(deadline).toBeGreaterThan(yield* Clock.currentTimeMillis)
        return { server, receipt }
      }).pipe(Effect.scoped)
      expect(yield* first.server.ready).toBe(false)
      let rescheduled = 0
      const recovered = App.make({
        ...common,
        registrations: alarm.toLayer({
          timers: {
            Bell: () => {
              rescheduled++
              return 60_000
            },
          },
        }),
        beforeServe: Effect.gen(function* () {
          const frame = yield* (yield* Engine.StatechartEngine).snapshot(who.chartName, who.instanceId)
          expect(frame.seq).toBe(2)
          expect(frame.timers).toHaveLength(1)
          expect(frame.timers[0]?.deadline).toBe(deadline)
        }),
      })
      const server = yield* Node.serve(recovered, options).pipe(
        Effect.provideService(ConfigProvider.ConfigProvider, provider),
      )
      const client = alarmRpc.client(yield* connect(server.rpcUrl, alarmRpc.group), who.instanceId)
      expect(yield* client.send.Approve(approval)).toEqual(first.receipt)
      expect(yield* Effect.flip(client.send.Approve({ ...approval, round: 2 }))).toBeInstanceOf(
        Engine.Conflict,
      )
      const frames = yield* client
        .observe("round", { positioned: true })
        .pipe(Stream.take(2), Stream.runCollect, Effect.timeout("8 seconds"))
      expect(frames).toEqual([
        { value: Option.some(1), position: first.receipt.position },
        { value: Option.none(), position: { ...first.receipt.position, seq: 3 } },
      ])
      expect(rescheduled).toBe(0)
      const fired = yield* Clock.currentTimeMillis
      expect(fired).toBeGreaterThanOrEqual(deadline)
      expect(fired - deadline).toBeLessThan(2000)
    }).pipe(Effect.scoped, TestClock.withLive),
)

const reminder = bell.as("Reminder")
const secondRules = Rules.of<typeof Second>()
class Second extends State.Compound<Second>()("Second") {
  static states = States.make(() => [Scheduled, Rang])
}
class Scheduled extends State.Atomic<Scheduled>()("Scheduled") {
  static rules = secondRules(this, ({ arm, on }) => [arm(reminder), on(reminder.Done, Rang)])
}
const revised = Statechart.named(Statechart.make(Second), alarm.name)
const upgrade = Migration.make({
  from: alarm,
  to: revised,
  migrationId: "deadlines/v2",
  rejection: Schema.Never,
  migrate: (source) =>
    revised.restore({
      _tag: "Running",
      configuration: [new Second(), new Scheduled()],
      dispositions: [Migration.retain(Option.getOrThrow(source.timer(bell)), reminder)],
    }),
})

it.effect(backend + " / shares SQL, migrates a cold timer and only purges an ended tree", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const options = { storage: config, runnerHost: host, runnerPort: 41202 }
    const first = App.make({
      name: "deadlines",
      rpc: [],
      registrations: alarm.toLayer({ timers: { Bell: () => 60_000 } }),
    })
    const old = yield* Effect.gen(function* () {
      const { db } = yield* driverStorage
      expect(db.shares(yield* SqlClient.SqlClient)).toBe(true)
      expect(db.pg).toBe(postgres)
      yield* arm
      const frame = yield* (yield* Engine.StatechartEngine).snapshot(who.chartName, who.instanceId)
      return frame.timers[0]!
    }).pipe(Effect.provide(Node.layer(first, options), { local: true }))
    const second = App.make({
      name: "deadlines",
      rpc: [],
      migrationSources: [alarm],
      registrations: revised.toLayer({ timers: { Bell: () => 120_000 } }),
    })
    yield* Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const inspect = yield* StatechartInspect
      expect(yield* Effect.flip(engine.snapshot(who.chartName, who.instanceId))).toBeInstanceOf(
        Engine.CheckpointIncompatible,
      )
      const move = Node.migrateTree({
        declaration: upgrade,
        rootId: who.instanceId,
        child: StatechartMigration.noChildren,
      })
      const result = yield* move
      expect(result.root).toMatchObject({ _tag: "Migrated", sourceSeq: 2, seq: 3 })
      expect((yield* move).root._tag).toBe("AlreadyMigrated")
      const frame = yield* engine.snapshot(who.chartName, who.instanceId)
      expect(frame.states[0]).toBeInstanceOf(Second)
      expect(frame.timers[0]).toMatchObject({ ref: old.ref, deadline: old.deadline })
      expect(yield* Effect.flip(Node.purgeTree(who))).toMatchObject({
        operation: "TreeInstanceStillRunning",
      })
      yield* engine.interrupt(who.chartName, who.instanceId)
      expect(yield* Node.purgeTree(who)).toEqual({
        purgedInstances: 1,
        purgedSteps: 4,
        purgedReceipts: 1,
        purgedMessages: expect.any(Number),
      })
      expect(yield* inspect.headCheckpoint(who)).toBeUndefined()
      expect(yield* inspect.steps(who)).toEqual([])
      expect((yield* Node.purgeTree(who)).purgedInstances).toBe(0)
    }).pipe(Effect.provide(Node.layer(second, options), { local: true }))
  }).pipe(Effect.scoped, TestClock.withLive),
)

const oldTimers = { timers: { Bell: () => 60_000 } }
// An app can be made before any Effect runs, or in one that has the registration already.
const oldRelease = alarm.registration(oldTimers, version(one))
for (const [form, source] of [
  ["what `registration` returns", Effect.succeed(oldRelease)],
  ["the registration itself", oldRelease],
] as const)
  it.effect(backend + " / upgrades a running machine of a named release, given " + form, () =>
    Effect.gen(function* () {
      const { config } = yield* storage
      const options = { storage: config, runnerHost: host, runnerPort: 41203 }
      const registrations = revised.toLayer({ timers: { Bell: () => 120_000 } }, version(two, one))
      const app = { name: "deadlines", rpc: [], registrations }
      const first = App.make({
        name: "deadlines",
        rpc: [],
        registrations: alarm.toLayer(oldTimers, version(one)),
      })
      const second = App.make({ ...app, migrationSources: [yield* source] })
      const move = Node.migrateTree({
        declaration: upgrade,
        rootId: who.instanceId,
        child: StatechartMigration.noChildren,
      })
      const engine = Engine.StatechartEngine
      const old = yield* arm.pipe(
        Effect.andThen(Effect.flatMap(engine, (e) => e.snapshot(who.chartName, who.instanceId))),
        Effect.provide(Node.layer(first, options), { local: true }),
      )
      // The chart alone stands for a release without a version, so it does not match.
      const unnamed = App.make({ ...app, migrationSources: [alarm] })
      expect(
        yield* Effect.flip(move).pipe(Effect.provide(Node.layer(unnamed, options), { local: true })),
      ).toMatchObject({ _tag: "CheckpointIncompatible" })
      yield* Effect.gen(function* () {
        const { snapshot, interrupt } = yield* engine
        expect(yield* Effect.flip(snapshot(who.chartName, who.instanceId))).toBeInstanceOf(
          Engine.CheckpointIncompatible,
        )
        expect((yield* move).root).toMatchObject({ _tag: "Migrated", sourceSeq: 2, seq: 3 })
        const frame = yield* snapshot(who.chartName, who.instanceId)
        expect(frame.states[0]).toBeInstanceOf(Second)
        expect(frame.timers[0]).toMatchObject({
          ref: old.timers[0]!.ref,
          deadline: old.timers[0]!.deadline,
        })
        yield* interrupt(who.chartName, who.instanceId)
      }).pipe(Effect.provide(Node.layer(second, options), { local: true }))
    }).pipe(Effect.scoped, TestClock.withLive),
  )

it("still takes a list of charts through type arguments, typed options and a wrapper", () => {
  const options = { name: "old", registrations: Layer.empty, rpc: [], migrationSources: [alarm] }
  const wrap = <R>(given: App.MakeAppOptions<never, R>) => App.make(given)
  const typed: App.MakeAppOptions = options
  for (const app of [App.make(options), App.make<never>(options), App.make(typed), wrap(options)])
    expect(app.migrationSources).toEqual([alarm])
})

it.effect("releases what a source opened, if a later source is no registration", () =>
  Effect.gen(function* () {
    let open = 0
    const opened = Effect.acquireRelease(
      Effect.sync(() => open++),
      () => Effect.sync(() => open--),
    )
    const bad = Effect.sync(() => {
      expect(open).toBe(1)
      return 42
    })
    const migrationSources: App.MigrationSource<Scope.Scope>[] = [
      Effect.andThen(opened, oldRelease),
      // @ts-expect-error Unchecked JavaScript can return any value.
      bad,
    ]
    const app = App.make({ ...example, migrationSources })
    const options = { host, port: 0, storage: { kind: "sqlite", sqlitePath: ":memory:" } } as const
    const error = yield* Effect.flip(Node.serve(app, options))
    expect(error).toMatchObject({ _tag: "InvalidRegistrable", reason: "UnrecognizedRegistration" })
    // The scope of the caller is still open.
    expect(open).toBe(0)
  }).pipe(Effect.scoped, TestClock.withLive),
)

it("asks for the services that an old release needs, and refuses one that needs the host", () => {
  const app = App.make({
    name: "revisions",
    rpc: [],
    registrations: Layer.empty,
    migrationSources: [
      Effect.andThen(DecodeRevision, oldRelease),
      Effect.andThen(EncodeRevision, oldRelease),
      // The host provides the scope.
      Effect.andThen(Effect.scope, oldRelease),
      alarm,
    ],
  })
  const live = Node.layer(app)
  expectTypeOf<Layer.Services<typeof live>>().toEqualTypeOf<DecodeRevision | EncodeRevision>()
  App.make({
    ...example,
    // @ts-expect-error The host reads the sources before it has a storage.
    migrationSources: [alarm, Effect.andThen(StatechartStorage, oldRelease)],
  })
})

const Started = Schema.TaggedStruct("Started", {})
const workerRules = Rules.of<typeof Worker>()
class Worker extends State.Atomic<Worker>()("Worker") {
  static rules = workerRules(this, ({ entry }) => [entry().emit(Started)])
}
const worker = Statechart.make(Worker)
const workers = worker.each("Workers")
const poolRules = Rules.of<typeof Pool>()
class Pool extends State.Atomic<Pool>()("Pool") {
  static rules = poolRules(this, ({ spawn }) => [spawn(workers, () => ["active"])])
}
const pool = Statechart.make(Pool)
const replace = Migration.make({
  migrationId: "replace-worker",
  from: pool,
  to: pool,
  rejection: Schema.Never,
  migrate: (source) =>
    pool.restore({
      _tag: "Running",
      configuration: [new Pool()],
      dispositions: [Migration.replace(Option.getOrThrow(source.child(workers, "active")), workers)],
    }),
})

it.effect(backend + " / upgrades a tree of named releases and keeps its child", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const options = { storage: config, runnerHost: host, runnerPort: 41203 }
    const started = yield* Deferred.make<void>()
    const bindings = { emits: { Started: () => Effect.asVoid(Deferred.succeed(started, undefined)) } }
    const app = (named: ReturnType<typeof version>, migrationSources: App.MigrationSource[] = []) =>
      App.make({
        name: "pool",
        rpc: [],
        registrations: Layer.merge(pool.toLayer(undefined, named), worker.toLayer(bindings, named)),
        migrationSources,
      })
    const rootId = Statechart.id("batch")
    const child = Effect.gen(function* () {
      return (yield* (yield* pool.client)(rootId).child(workers, "active")).id
    })
    const before = yield* Effect.gen(function* () {
      yield* (yield* pool.client)(rootId).start()
      yield* Deferred.await(started)
      return yield* child
    }).pipe(Effect.provide(Node.layer(app(version(one)), options), { local: true }))
    const upgradeWorker = Migration.make({
      migrationId: "worker-2",
      from: worker,
      to: worker,
      rejection: Schema.Never,
      migrate: () => worker.restore({ _tag: "Running", configuration: [new Worker()] }),
    })
    const move = Node.migrateTree({
      rootId,
      declaration: Migration.make({
        migrationId: "pool-2",
        from: pool,
        to: pool,
        rejection: Schema.Never,
        migrate: (source) =>
          pool.restore({
            _tag: "Running",
            configuration: [new Pool()],
            dispositions: [Migration.retain(Option.getOrThrow(source.child(workers, "active")), workers)],
          }),
      }),
      child: () => Option.some(StatechartMigration.child(upgradeWorker)),
    })
    // One in each form.
    const second = app(version(two, one), [
      pool.registration(undefined, version(one)),
      yield* worker.registration(bindings, version(one)),
    ])
    yield* Effect.gen(function* () {
      expect((yield* move).committed.map(({ chartName }) => chartName)).toEqual([worker.name, pool.name])
      expect((yield* move).root._tag).toBe("AlreadyMigrated")
      expect(yield* child).toBe(before)
    }).pipe(Effect.provide(Node.layer(second, options), { local: true }))
  }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect(backend + " / waits for durable child cancellation before replacing a running worker", () =>
  Effect.gen(function* () {
    const { config } = yield* storage
    const first = yield* Deferred.make<void>()
    const next = yield* Deferred.make<void>()
    let born = 0
    const app = App.make({
      name: "pool",
      rpc: [],
      registrations: Layer.merge(
        pool.toLayer(),
        worker.toLayer({
          emits: { Started: () => Effect.asVoid(Deferred.succeed(born++ === 0 ? first : next, undefined)) },
        }),
      ),
    })
    yield* Effect.gen(function* () {
      const parent = (yield* pool.client)(Statechart.id("batch"))
      yield* parent.start()
      yield* Deferred.await(first)
      const original = yield* parent.child(workers, "active")
      const instance = { chartName: worker.name, instanceId: original.id }
      const inspect = yield* StatechartInspect
      expect((yield* inspect.headCheckpoint(instance))?.status).toBe("running")
      const result = yield* Node.migrateTree({
        declaration: replace,
        rootId: parent.id,
        child: StatechartMigration.noChildren,
      })
      expect(result.root._tag).toBe("Migrated")
      expect((yield* inspect.headCheckpoint(instance))?.status).toBe("cancelled")
      yield* Deferred.await(next)
      expect((yield* parent.child(workers, "active")).id).not.toBe(original.id)
    }).pipe(Effect.provide(Node.layer(app, { storage: config })))
  }).pipe(Effect.scoped, TestClock.withLive),
)

it.effect("rejects plain, missing and malformed PostgreSQL configuration without disclosing a URL", () =>
  Effect.gen(function* () {
    const app = App.make(example)
    // @ts-expect-error Raw connection strings cannot cross this boundary.
    const plain = Node.layer(app, { storage: { kind: "postgres", databaseUrl: "plain-canary" } })
    const missing = Node.layer(app, { storage: { kind: "postgres" } })
    const malformed = Node.layer(app, {
      storage: {
        kind: "postgres",
        databaseUrl: Redacted.make("not a url with secret-canary"),
      },
    })
    for (const attempt of [plain, missing, malformed]) {
      const failure = yield* Effect.flip(Layer.build(attempt))
      expect(failure).toBeInstanceOf(App.InvalidDeploymentConfigError)
      expect(JSON.stringify(failure)).not.toContain("canary")
      expect(String(failure)).not.toContain("canary")
    }
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({}))),
)

it.effect(
  backend + " / releases the listener on startup failure, interruption and shutdown with an open socket",
  () =>
    Effect.gen(function* () {
      const { config } = yield* storage
      const options = { host, port: yield* availablePort, storage: config }
      const failed = { _tag: "HookFailed" } as const
      let releases = 0
      const registration = Layer.effectDiscard(
        Effect.addFinalizer(() =>
          Effect.sync(() => {
            releases++
          }),
        ),
      )
      const app = { ...example, registrations: Layer.merge(example.registrations, registration) }
      const order: number[] = []
      const boot = App.make({
        ...app,
        beforeServe: Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              order.push(releases)
            }),
          )
          return yield* Effect.fail(failed)
        }),
      })
      expect(yield* Effect.flip(Node.serve(boot, options))).toEqual(failed)
      expect(order).toEqual([0])
      expect(releases).toBe(1)
      const entered = yield* Deferred.make<void>()
      const gated = App.make({
        ...app,
        beforeServe: Effect.andThen(Deferred.succeed(entered, undefined), Effect.never),
      })
      const main = yield* Node.run(gated, options).pipe(Effect.forkScoped)
      yield* Deferred.await(entered)
      yield* Fiber.interrupt(main)
      expect(releases).toBe(2)
      const lifetime = yield* Scope.fork(yield* Effect.scope, "sequential")
      const server = yield* Node.serve(App.make(app), options).pipe(Scope.provide(lifetime))
      const socket = yield* socketWithoutReplies(server.rpcUrl)
      const closed = yield* Deferred.make<number>()
      socket.addEventListener("close", (event) => Deferred.doneUnsafe(closed, Effect.succeed(event.code)))
      yield* Scope.close(lifetime, Exit.void)
      expect(yield* Deferred.await(closed)).toBe(1001)
      expect(yield* server.ready).toBe(false)
      expect(releases).toBe(3)
    }).pipe(Effect.scoped, TestClock.withLive),
)
