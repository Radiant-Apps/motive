import { spawnSync } from "node:child_process"
import { request, createServer } from "node:http"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import net from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import sqlite from "node:sqlite"
import * as AWS from "@alchemy.run/aws"
import * as Daytona from "@alchemy.run/daytona"
import * as Docker from "@alchemy.run/docker"
import * as E2B from "@alchemy.run/e2b"
import * as Fly from "@alchemy.run/fly"
import * as Modal from "@alchemy.run/modal"
import * as Neon from "@alchemy.run/neon"
import * as Binding from "alchemy/Binding"
import * as Database from "@radiantops/motive-alchemy/database"
import * as DockerTarget from "@radiantops/motive-alchemy/docker"
import * as FlyTarget from "@radiantops/motive-alchemy/fly"
import * as NeonTarget from "@radiantops/motive-alchemy/neon"
import * as Sandbox from "@radiantops/motive-alchemy/sandbox"
import { app as probeApp, Desk as Probe } from "./fixtures/server.js"
import * as Cloudflare from "@alchemy.run/cloudflare"
import { WebSocket as NodeWebSocket } from "@effect/platform-node/NodeWS"
import * as App from "@radiantops/motive-alchemy"
import * as Browser from "@radiantops/motive-alchemy/client"
import * as Node from "@radiantops/motive-alchemy/node"
import { Statechart } from "@radiantops/motive"
import { AccessDenied } from "@radiantops/motive-rpc"
import * as Aws from "@radiantops/motive-alchemy/aws"
import * as Edge from "@radiantops/motive-alchemy/cloudflare"
import * as Motive from "@radiantops/motive-alchemy/platform"
import * as Alchemy from "alchemy"
import { Unowned } from "alchemy/AdoptPolicy"
import * as Output from "alchemy/Output"
import * as Provider from "alchemy/Provider"
import { noopSession } from "alchemy/Report"
import { Resource } from "alchemy/Resource"
import { State } from "alchemy/State"
import { encodeState } from "alchemy/State/StateEncoding"
import {
  Cause,
  Config,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Scope,
  Stream,
} from "effect"
import { RpcClient } from "effect/rpc"
import { Socket } from "effect/socket"
import { afterAll, expect, it, vi } from "vitest"
import { awsSecret, edgeSecret, flySecret, protect } from "../src/internal/secretStore.js"
import { workerScript } from "../src/internal/workerGateway.js"
import Api from "./platform/api.js"
import DeskLive, { counts } from "./platform/desk.live.js"
import { Desk, TicketChart, TicketSurface } from "./platform/desk.js"
import { coldPlan, stackFixture } from "./stack.js"

const dir = mkdtempSync(join(tmpdir(), "motive-platform-"))
const messages: unknown[] = []
const tokens = ["ticket-canary-98c974b2", "edge-canary-23542d13"]
const session = stackFixture(dir, messages, {
  CI: "true",
  TICKET_TOKEN: tokens[0]!,
  MOTIVE_GATEWAY_SECRET: tokens[1]!,
  MOTIVE_MAX_REQUEST_SIZE: "4194304",
  AWS_REGION: "us-east-1",
  AWS_ACCOUNT_ID: "123456789012",
  AWS_ACCESS_KEY_ID: "offline-fixture",
  AWS_SECRET_ACCESS_KEY: "offline-fixture",
  CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
  CLOUDFLARE_API_TOKEN: "offline-fixture",
})

const origin = Aws.fargate({
  domain: {
    name: "desk.example.org",
    cert: "arn:aws:acm:us-east-1:123456789012:certificate/offline",
    dns: { type: "AWS.Route53", zone: "Z000000000000000" },
  },
  replicas: 2,
  availabilityZones: ["us-east-1a", "us-east-1b"],
}).pipe(Layer.provide(Aws.rds({ database: "desk", engineVersion: "18.4" })))
const target = Layer.unwrap(
  Effect.gen(function* () {
    const sessionAuth = yield* Cloudflare.Workers.Worker("SessionVerifier", {
      script: "export default { fetch() { return new Response(null, { status: 401 }) } }",
      workersDev: false,
    })
    return Edge.gateway({ credential: Config.Redacted("MOTIVE_GATEWAY_SECRET"), sessionAuth })
  }),
).pipe(Layer.provide(origin))
const live = DeskLive.pipe(Layer.provide(target))
const vendors = AWS.providers().pipe(Layer.provideMerge(Cloudflare.providers()))
const outputs = Effect.gen(function* () {
  const desk = yield* Desk.resource
  const api = yield* Api
  return { desk: desk.url, api: api.url }
}).pipe(Effect.provide(live))

afterAll(() => rmSync(dir, { recursive: true, force: true }))

// Walking the original graph catches literal Output payloads and Redacted
// values that JSON.stringify intentionally elides. Avoid cycles via identity.
function leaks(value: unknown, seen = new WeakSet<object>()): number {
  if (typeof value === "string") return tokens.filter((token) => value.includes(token)).length
  if (value === null || typeof value !== "object" || seen.has(value)) return 0
  seen.add(value)
  if (Redacted.isRedacted(value)) return leaks(encodeState(value), seen)
  if (value instanceof Map) return leaks([...value], seen)
  return Object.entries(value).reduce((n, [k, v]) => n + leaks(k, seen) + leaks(v, seen), 0)
}

it("plans one real ECS → S3 → Motive → Worker binding per deployment in a shared session", async () => {
  const stack = Alchemy.Stack(
    "Support",
    {
      providers: Motive.providers(vendors),
      state: Alchemy.inMemoryState(),
    },
    Effect.gen(function* () {
      // Inspect even partial construction. Fargate rejects reserved AWS captures
      // and duplicate secret slots before a faulty graph can become a plan.
      const { resources } = yield* Alchemy.Stack
      const before = counts.constructions
      const result = yield* Effect.exit(outputs)
      const credentials = Object.values(resources)
        .map(({ Type }) => Type)
        .filter((type) => type === "AWS.IAM.User" || type === "AWS.IAM.AccessKey")
      expect(credentials, "S3 used an IAM user instead of the ECS task role").toEqual([])
      expect(
        counts.constructions - before,
        "ECS constructed the same deployment twice",
      ).toBeLessThanOrEqual(1)
      return yield* result
    }),
  )
  vi.stubEnv("ALCHEMY_HOME", dir)
  const sql = vi.spyOn(sqlite, "DatabaseSync").mockImplementation(function () {
    throw new Error("Unexpected SQLite acquisition")
  })
  const connections = vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => {
    throw new Error("Unexpected plan-time connection")
  })
  const listeners = vi.spyOn(net.Server.prototype, "listen").mockImplementation(() => {
    throw new Error("Unexpected listener")
  })
  syncBuiltinESMExports()
  try {
    await session(Layer.empty, Effect.void, () =>
      Effect.gen(function* () {
        let lastBucket: unknown
        for (let round = 1; round <= 2; round++) {
          const compiled = yield* stack
          yield* Effect.gen(function* () {
            const plan = yield* coldPlan(compiled)
            const db = yield* yield* State
            const rows = yield* db.list({ stack: compiled.name, stage: compiled.stage })
            expect(rows).toHaveLength(0)
            const resources = Object.values(compiled.resources)
            expect(counts).toEqual({ constructions: round, runtimeLayers: 0, activities: 0 })
            expect(sql).toHaveBeenCalledTimes(0)
            expect(connections).toHaveBeenCalledTimes(0)
            expect(listeners).toHaveBeenCalledTimes(0)
            const bucket = compiled.resources.Archive
            expect(bucket?.Type).toBe("AWS.S3.Bucket")
            expect(bucket).not.toBe(lastBucket)
            lastBucket = bucket
            expect(compiled.resources.Desk?.Type).toBe("Motive.App")
            expect(compiled.resources.DeskService?.Type).toBe("AWS.ECS.Service")
            expect(compiled.resources.Api?.Type).toBe("Cloudflare.Worker")
            const statements = (compiled.bindings.DeskService ?? []).flatMap(
              ({ data }) => data.policyStatements ?? [],
            )
            expect(statements).toHaveLength(1)
            expect(statements[0]).toMatchObject({ Effect: "Allow", Action: ["s3:PutObject"] })
            expect(Output.upstreamAny(statements[0]).Archive).toBe(bucket)
            const service = compiled.resources.DeskService?.Props
            expect(service.env.ALCHEMY_CAPABILITIES).toContain("Motive.App:Desk")
            expect(service.env.ALCHEMY_CAPABILITIES).toContain("AWS.S3.PutObject")
            expect(service.env).toHaveProperty("MOTIVE_SECRETS_VERSION")
            // Keep the database revision fixed. A token-only rotation still
            // has to change the task even when the secret ARN stays the same.
            const versions = service.env.MOTIVE_SECRETS_VERSION
            const unchanged = Object.fromEntries(
              Object.keys(Output.upstreamAny(versions)).map((id) => [id, { versionId: "unchanged" }]),
            )
            const rollout = (versionId: string) =>
              Output.evaluate<string>(versions, {
                ...unchanged,
                DeskInitializePostgres: "db-v1",
                DeskSecret_TICKET_TOKEN: { versionId },
              })
            const before = yield* rollout("token-v1")
            const after = yield* rollout("token-v2")
            expect(after, "ECS task ignored a token-only rotation").not.toBe(before)
            expect(after).toContain("TICKET_TOKEN=token-v2")
            expect(Object.keys(service.secrets)).toContain("TICKET_TOKEN")
            expect(Object.keys(service.secrets)).toContain("MOTIVE_DATABASE_PASSWORD")
            expect(Output.upstreamAny(service.secrets.MOTIVE_DATABASE_PASSWORD)).toHaveProperty(
              "DeskInitializePostgres",
            )
            expect(compiled.resources.DeskDatabase?.Props).toMatchObject({
              manageMasterUserPassword: true,
              publiclyAccessible: false,
              storageEncrypted: true,
              engineVersion: "18.4",
            })
            expect(compiled.resources.DeskDatabase?.Props).not.toHaveProperty("masterUserPassword")
            const worker = compiled.bindings.Api?.flatMap(({ data }) => data.bindings ?? [])
            expect(worker).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ type: "service", name: "MOTIVE_Desk_SERVICE" }),
                expect.objectContaining({ type: "secrets_store_secret", name: "MOTIVE_Desk_CREDENTIAL" }),
              ]),
            )
            expect(Output.upstreamAny(worker).DeskGateway).toBe(compiled.resources.DeskGateway)
            const gateway = compiled.bindings.DeskGateway?.flatMap(({ data }) => data.bindings ?? [])
            expect(gateway).toContainEqual(
              expect.objectContaining({ type: "service", name: "MOTIVE_SESSION_AUTH" }),
            )
            expect(Output.upstreamAny(gateway).SessionVerifier).toBe(compiled.resources.SessionVerifier)
            expect(compiled.resources.DeskGateway?.Props.script).toBe(workerScript)
            expect(compiled.resources.DeskGateway?.Props.env.MOTIVE_MAX_REQUEST_SIZE).toBe("4194304")
            expect(service.env.MOTIVE_MAX_REQUEST_SIZE).toBe("4194304")
            expect(Object.keys(plan.actions)).toEqual(["DeskInitializePostgres"])
            for (const value of [
              plan,
              rows,
              resources.map((r) => r.Props),
              compiled.bindings,
              Object.values(compiled.actions).map((a) => [a.Input, a.Captures]),
              messages,
              readFileSync(join(service.context, "bundle/server.mjs"), "utf8"),
            ])
              expect(leaks(value)).toBe(0)
          }).pipe(Effect.provideContext(compiled.services))
        }
      }),
    )
  } finally {
    vi.restoreAllMocks()
    syncBuiltinESMExports()
    vi.unstubAllEnvs()
  }
}, 90_000)

for (const [type, key, publicAttrs] of [
  [awsSecret, "secretString", { secretName: "desk", secretArn: "arn:desk", versionId: "v1" }],
  [edgeSecret, "value", { secretName: "desk", storeId: "store", secretId: "s1" }],
  [flySecret, "value", { name: "TOKEN", appName: "desk", version: 3 }],
] as const) {
  it("resolves only a transient copy for " + type + " and preserves vendor ownership", async () => {
    type Props = Partial<Record<"secretString" | "value", Redacted.Redacted<string>>>
    type Secret = Resource<typeof type, Props, object>
    const raw = tokens[0]!
    const writes: Props[] = []
    const reads: Props[] = []
    const reply = Unowned({ ...publicAttrs, secretString: Redacted.make(raw), value: raw, debug: { raw } })
    const vendor = Provider.succeed(Resource<Secret>(type), {
      read(input) {
        reads.push(input.olds)
        return Effect.succeed(reply)
      },
      reconcile(input) {
        writes.push(input.news)
        return Effect.succeed(reply)
      },
      precreate(input) {
        writes.push(input.news)
        return Effect.succeed(reply)
      },
      delete: () => Effect.void,
    })
    const id = "DeskCredential"
    const program = protect(type, id, Output.literal(raw), () => raw)
    await session(Motive.providers(vendor), program, ({ output }) =>
      Effect.gen(function* () {
        if (!Redacted.isRedacted(output)) throw new Error("Expected a sealed literal")
        if (leaks(output)) throw new Error("Secret store returned an unsealed credential")
        const marker = Redacted.value(output)
        expect(marker).toMatch(/^motive:secret:v1:[0-9a-f]{64}$/)
        const provider = yield* Provider.findProviderByType<Secret>(type)
        const news: Props = Object.freeze({ [key]: output })
        const input = {
          id,
          fqn: id,
          instanceId: "1",
          news,
          session: noopSession,
          bindings: [],
          output: undefined,
          olds: undefined,
        }
        const attrs = [
          yield* provider.precreate!(input),
          yield* provider.reconcile(input),
          yield* provider.read!({ ...input, olds: news }),
        ]
        expect(reads).toEqual([news])
        expect(writes).toHaveLength(2)
        for (const props of writes) {
          expect(props).not.toBe(news)
          expect(Redacted.value(props[key]!)).toBe(raw)
        }
        expect(input.news).toBe(news)
        expect(Redacted.value(news[key]!)).toBe(marker)
        for (const result of attrs) {
          expect(result).toEqual(publicAttrs)
          expect(Unowned.is(result)).toBe(true)
        }
        expect(leaks([input, attrs])).toBe(0)
        const lost = { ...input, news: { [key]: Redacted.make("motive:secret:v1:" + "0".repeat(64)) } }
        for (const invalid of [lost, { ...input, fqn: "OtherSlot" }]) {
          const exit = yield* Effect.exit(provider.reconcile(invalid))
          if (Exit.isSuccess(exit)) throw new Error("An unresolved secret reached the vendor")
          expect(Cause.pretty(exit.cause)).toContain("Unresolved Motive secret reference")
          expect(leaks(Cause.pretty(exit.cause))).toBe(0)
        }
        expect(writes).toHaveLength(2)
      }),
    )
  })
}

it("keeps the built browser entry points independent of Node, deployment providers and credentials", () => {
  for (const name of ["client", "index", "contracts", "App"]) {
    for (const extension of ["js", "d.ts"]) {
      const file = join(import.meta.dirname, "../dist", name + "." + extension)
      const source = readFileSync(file, "utf8")
      expect(source).not.toMatch(/["'](?:node:|alchemy(?:\/|["'])|@alchemy\.run\/)/)
      expect(source).not.toMatch(/MOTIVE_GATEWAY_SECRET|x-motive-gateway-token/i)
      expect(leaks(source)).toBe(0)
    }
  }
})

it("pins downstream client and implementation errors to the offending arguments without suppressions", () => {
  // Use the built package's self-reference. Workspace paths would hide declaration regressions.
  const cwd = mkdtempSync(join(import.meta.dirname, "../.platform-consumer-"))
  try {
    const valid = [
      'import * as App from "@radiantops/motive-alchemy"',
      'import * as Browser from "@radiantops/motive-alchemy/client"',
      'import * as Node from "@radiantops/motive-alchemy/node"',
      'import type * as Motive from "@radiantops/motive-alchemy/platform"',
      'import { Effect } from "effect"',
      'import { Desk, TicketSurface } from "../test/platform/desk.js"',
      'import DeskLive, { app, build } from "../test/platform/desk.live.js"',
      "const live: typeof DeskLive = Desk.make({ main: import.meta.url, app }, build)",
      'const browser = Browser.connect([TicketSurface], "wss://desk.example.org/rpc")',
      "declare const client: Effect.Success<typeof browser>",
      "declare const service: Motive.Client<typeof Desk.surfaces>",
      "const connected: typeof browser = service.connect()",
      'client.Ticket("42").read("assignee")',
      'client.Ticket("42").send.Assign({ assignee: "Sam" })',
      'const ticket = client.Ticket("42")',
      "const mismatchedApp = App.make({ ...app, rpc: [] })",
    ]
    const invalid = [
      ['ticket.read("privateNotes")', '"privateNotes"', 2345],
      ["ticket.send.Resolve()", "Resolve", 2339],
      ["ticket.interrupt()", "interrupt", 2339],
      ["client.Inspect", "Inspect", 2339],
      ["Desk.make({ main: import.meta.url, app: mismatchedApp }, build)", "app:", 2375],
      ['Node.serveGateway({ originUrl: "https://desk.example.org" })', "{ originUrl", 2741],
    ] as const
    const expected = invalid.map(([call, token, code], offset) => [
      valid.length + offset + 1,
      call.indexOf(token) + 1,
      code,
    ])
    writeFileSync(
      join(cwd, "tsconfig.json"),
      JSON.stringify({
        extends: "../../../tsconfig.base.json",
        compilerOptions: { types: ["node"], skipLibCheck: true },
        files: ["consumer.ts"],
      }),
    )
    function compile(lines: readonly string[]) {
      writeFileSync(join(cwd, "consumer.ts"), lines.join("\n") + "\n")
      const run = spawnSync(
        process.execPath,
        [
          join(cwd, "../../../node_modules/typescript/bin/tsc"),
          "--noEmit",
          "--pretty",
          "false",
          "-p",
          "tsconfig.json",
        ],
        { cwd, encoding: "utf8", timeout: 45_000 },
      )
      if (run.error) throw run.error
      return { status: run.status, output: run.stdout + run.stderr }
    }
    expect(compile(valid)).toEqual({ status: 0, output: "" })
    const { status, output } = compile([...valid, ...invalid.map(([call]) => call)])
    expect(status).toBe(1)
    const errors = output
      .split("\n")
      .filter((line) => line.includes("error TS"))
      .map((line) => /^consumer\.ts\((\d+),(\d+)\): error TS(\d+):/.exec(line)?.slice(1).map(Number))
    expect(errors).toEqual(expected)
    expect(output).toContain("MotiveAppSurfacesMustMatch")
    expect(output).toContain("authenticateSession")
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}, 100_000)

const loopback = "127.0.0.1"
const gatewayToken = "server-only-658b75844d"
const user = "Bearer verified-member"
const cookie = "session=valid"
const authenticated = {
  headers: { authorization: user, "x-motive-user": "42" },
}
const authenticateSession = ({ headers }: Node.SessionUpgradeRequest) =>
  headers.cookie === cookie ? Effect.succeed(authenticated) : Effect.fail(new Node.SessionDenied())

function upgrade(url: string, headers: App.RequestHeaders) {
  return Effect.promise(
    (signal) =>
      new Promise<number | undefined>((resolve, reject) => {
        const attempt = request(url, {
          signal,
          headers: {
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
            ...headers,
          },
        })
        attempt.once("error", reject)
        attempt.once("upgrade", (response, socket) => {
          socket.destroy()
          resolve(response.statusCode)
        })
        attempt.once("response", (response) => {
          response.resume()
          resolve(response.statusCode)
        })
        attempt.end()
      }),
  )
}

it("rejects insecure origins, invalid paths, credentials and missing session policies before listening", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const missing = { originUrl: "https://desk.example.org" } as Node.GatewayOptions
        expect(yield* Effect.flip(Node.serveGateway(missing))).toBeInstanceOf(
          App.MissingAuthorizationPolicyError,
        )
        for (const options of [
          { originUrl: "http://127.0.0.1" },
          { originUrl: "http://external.example.org", allowInsecureLoopback: true },
          { originUrl: "http://127.0.0.1.example.org", allowInsecureLoopback: true },
          { originUrl: "https://user:pwd@external.example.org" },
          { originUrl: "https://external.example.org?secret=x" },
          { originUrl: "https://external.example.org/../" },
          { originUrl: "https://external.example.org", rpcPath: "/healthz" },
          { originUrl: "https://external.example.org", gatewayToken: "" },
          { originUrl: "https://external.example.org", publicUrl: "https://external.example.org" },
        ]) {
          const error = yield* Effect.flip(
            Node.serveGateway({
              authenticateSession,
              publicUrl: "https://desk.example.org",
              ...options,
            }),
          )
          expect(error).toBeInstanceOf(App.InvalidDeploymentConfigError)
        }
        for (const url of [
          "https://desk.example.org",
          "file:///rpc",
          "/rpc",
          "ws://user:pwd@desk.example.org",
          "wss://user@desk.example.org",
          "ws://@desk.example.org",
          "ws://desk.example.org/rpc#secret",
        ]) {
          const exit = yield* Effect.exit(Browser.connect([TicketSurface], url))
          if (Exit.isSuccess(exit)) throw new Error("Insecure socket URL accepted")
          expect(Cause.pretty(exit.cause)).toContain("credential-free")
          expect(Cause.pretty(exit.cause)).not.toContain("pwd")
        }
      }),
    ),
  )
})

it("denies unauthenticated browser upgrades and proxies a scoped, session-authenticated Ticket stream", async () => {
  const admissions: App.RequestHeaders[] = []
  const handshake: string[] = []
  const frames: string[] = []
  const sockets: NodeWebSocket[] = []
  const app = App.make({
    name: "desk",
    registrations: TicketChart.toLayer({ activities: { ArchiveAssignment: () => Effect.void } }),
    beforeServe: Effect.gen(function* () {
      yield* (yield* TicketChart.client)(Statechart.id("42")).start()
    }),
    rpc: [
      App.expose(TicketSurface, {
        authorize: ({ payload }, headers) => {
          admissions.push(headers)
          return payload.instanceId === "42" &&
            headers.authorization === user &&
            headers["x-motive-gateway-token"] === gatewayToken &&
            headers["x-motive-user"] === "42"
            ? Effect.void
            : Effect.fail(new AccessDenied())
        },
      }),
    ],
  })
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const origin = yield* Node.serve(app, {
            host: loopback,
            port: 0,
            storage: { kind: "sqlite", sqlitePath: ":memory:" },
          })
          const lifetime = yield* Scope.fork(yield* Effect.scope, "sequential")
          const verified: App.RequestHeaders[] = []
          const gateway = yield* Node.serveGateway({
            originUrl: origin.url,
            allowInsecureLoopback: true,
            gatewayToken: Redacted.make(gatewayToken),
            stripHeaders: ["X-Role"],
            authenticateSession: (request) => {
              verified.push(request.headers)
              return authenticateSession(request)
            },
          }).pipe(Scope.provide(lifetime))
          for (const url of [gateway.healthUrl, gateway.readyUrl]) {
            const response = yield* Effect.promise(() => fetch(url))
            expect(response.status).toBe(200)
            expect(yield* Effect.promise(() => response.json())).toMatchObject({ name: "desk" })
          }
          const url = gateway.url + "/rpc"
          const sessionHeaders = { Origin: gateway.url, Cookie: cookie }
          expect((yield* Effect.promise(() => fetch(url))).status).toBe(426)
          expect(yield* upgrade(url, { Origin: gateway.url })).toBe(401)
          expect(yield* upgrade(url, { Origin: gateway.url, Cookie: "session=invalid" })).toBe(401)
          expect(yield* upgrade(url, { Origin: gateway.url, "X-Motive-Gateway-Token": gatewayToken })).toBe(
            401,
          )
          expect(yield* upgrade(url, { Cookie: cookie })).toBe(403)
          expect(yield* upgrade(url, { Cookie: cookie, Origin: "https://evil.example" })).toBe(403)
          expect(yield* upgrade(url, { ...sessionHeaders, Host: "evil.example" })).toBe(403)
          expect(yield* upgrade(gateway.url + "/inspect", sessionHeaders)).toBe(404)
          expect(yield* upgrade(url, { ...sessionHeaders, Upgrade: "h2c" })).toBe(400)
          expect(admissions).toHaveLength(0)
          const spoofed = {
            "X-Motive-Gateway-Token": "spoof",
            Authorization: "Bearer spoof",
            "X-Motive-User": "spoof",
            "X-Role": "owner",
            "X-Forwarded-User": "spoof",
          }
          // Browsers attach their own Origin and Cookie. Simulate that handshake
          // on Node while exercising the unmodified public URL-only client.
          class BrowserSocket extends NodeWebSocket {
            constructor(url: string, protocols?: string | string[]) {
              super(url, protocols, { headers: { ...sessionHeaders, ...spoofed } })
              sockets.push(this)
              this.on("upgrade", (response) => handshake.push(...response.rawHeaders))
              this.on("message", (message) =>
                frames.push(
                  new TextDecoder().decode(Array.isArray(message) ? Buffer.concat(message) : message),
                ),
              )
            }
          }
          vi.stubGlobal("WebSocket", BrowserSocket)
          const client = yield* Browser.connect([TicketSurface], gateway.rpcUrl)
          const ticket = client.Ticket("42")
          const initial = yield* Deferred.make<void>()
          const observed: unknown[] = []
          const stream = yield* ticket.observe("assignee").pipe(
            Stream.take(2),
            Stream.runForEach((assignee) => {
              observed.push(assignee)
              return Deferred.succeed(initial, undefined)
            }),
            Effect.forkScoped,
          )
          yield* Deferred.await(initial)
          expect(yield* ticket.send.Assign({ assignee: "Sam" })).toMatchObject({ _tag: "Handled" })
          yield* Fiber.join(stream)
          expect(observed).toEqual([Option.none(), Option.some("Sam")])
          expect(yield* ticket.read("assignee").pipe(RpcClient.withHeaders(spoofed))).toEqual(
            Option.some("Sam"),
          )
          expect(yield* Effect.flip(client.Ticket("other").read("assignee"))).toBeInstanceOf(AccessDenied)
          expect(sockets).toHaveLength(1)
          expect(sockets[0]?.readyState).toBe(NodeWebSocket.OPEN)
          // @effect-diagnostics-next-line unstableApiUsage:off
          const webSocket = Layer.succeed(Socket.WebSocketConstructor, (url, options) => {
            if (!Array.isArray(options)) throw new Error("Missing socket protocols")
            return new BrowserSocket(url, options)
          })
          const second = yield* Browser.connect([TicketSurface], {
            url: new URL(gateway.rpcUrl),
            protocols: ["motive"],
            webSocket,
          })
          expect(yield* second.Ticket("42").read("assignee")).toEqual(Option.some("Sam"))
          expect(sockets[1]?.protocol).toBe("motive")
          expect(admissions.length).toBeGreaterThanOrEqual(5)
          for (const headers of admissions) {
            expect(headers).toMatchObject({
              ...authenticated.headers,
              "x-motive-gateway-token": gatewayToken,
            })
            expect(headers.cookie).toBeUndefined()
            expect(headers["x-role"]).toBeUndefined()
            expect(headers["x-forwarded-user"]).toBeUndefined()
          }
          for (const headers of verified) {
            for (const key of Object.keys(spoofed)) expect(headers[key.toLowerCase()]).toBeUndefined()
          }
          expect(handshake.length).toBeGreaterThan(0)
          expect(frames.length).toBeGreaterThan(0)
          expect([...handshake, ...frames].join("\n")).not.toContain(gatewayToken)
          const closed = Promise.all(
            sockets.map((socket) => new Promise<void>((resolve) => socket.once("close", () => resolve()))),
          )
          yield* Scope.close(lifetime, Exit.void)
          yield* Effect.promise(() => closed)
          expect(sockets.every((socket) => socket.readyState === NodeWebSocket.CLOSED)).toBe(true)
        }).pipe(Effect.timeout("20 seconds")),
      ),
    )
  } finally {
    vi.unstubAllGlobals()
  }
})

it("refuses origin redirects and never returns an upstream credential or error to a browser", async () => {
  let redirected = 0
  const redirect = createServer((req, res) => {
    if (req.url === "/bypass") redirected++
    res.writeHead(302, { Location: "/bypass", "X-Motive-Gateway-Token": gatewayToken }).end(gatewayToken)
  })
  redirect.on("upgrade", (req, socket) => {
    if (req.url === "/bypass") redirected++
    socket.end("HTTP/1.1 302 Found\r\nLocation: /bypass\r\nConnection: close\r\n\r\n")
  })
  await new Promise<void>((resolve) => redirect.listen(0, loopback, resolve))
  try {
    const bound = redirect.address()
    if (!bound || typeof bound === "string") throw new Error("Expected a loopback TCP address")
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const gateway = yield* Node.serveGateway({
            originUrl: "http://" + loopback + ":" + bound.port,
            allowInsecureLoopback: true,
            gatewayToken,
            authenticateSession,
          })
          const response = yield* Effect.promise(() => fetch(gateway.readyUrl))
          expect(response.status).toBe(502)
          expect(response.headers.get("X-Motive-Gateway-Token")).toBeNull()
          expect(yield* Effect.promise(() => response.text())).not.toContain(gatewayToken)
          expect(yield* upgrade(gateway.url + "/rpc", { Origin: gateway.url, Cookie: cookie })).toBe(502)
          expect(redirected).toBe(0)
        }),
      ),
    )
  } finally {
    await new Promise<void>((resolve) => redirect.close(() => resolve()))
  }
})

const deskOrigin = "https://desk.example.org"
const edgeOrigin = "https://edge.example.org"
const upgradeHeaders = { Upgrade: "websocket", Origin: edgeOrigin, Cookie: cookie }

it("pins the Edge target, gates browser sessions and consumes the machine credential before forwarding", async () => {
  const forward = vi.fn<NonNullable<Edge.GatewayHandlerOptions["fetch"]>>(async (request, init) => {
    expect(init.redirect).toBe("manual")
    return new Response("origin", {
      status: request.url.endsWith("/readyz") ? 503 : 200,
      headers: {
        "X-Motive-Gateway-Token": gatewayToken,
        "X-Motive-Forward-Authorization": user,
        "X-Motive-Forward-User": "42",
        "X-Origin": "desk",
      },
    })
  })
  const options = { originUrl: deskOrigin, gatewaySecret: gatewayToken, fetch: forward }
  const browser = new Request(edgeOrigin + "/rpc", { headers: upgradeHeaders })
  const health = new Request(edgeOrigin + "/healthz")
  for (const originUrl of [
    "http://desk.example.org",
    "https://user:pass@desk.example.org",
    "http://localhost.example.org",
    "ws://desk.example.org",
    "https://desk.example.org/extra",
    "https://desk.example.org#fragment",
    "https://desk.example.org?token=x",
    edgeOrigin,
  ]) {
    const handler = Edge.createGatewayHandler({ ...options, originUrl, allowInsecureLoopback: true })
    expect((await handler(health)).status).toBe(400)
  }
  const handler = Edge.createGatewayHandler(options)
  expect((await handler(new Request("http://edge.example.org/healthz"))).status).toBe(400)
  expect((await handler(browser)).status).toBe(401)
  expect(
    (
      await handler(
        new Request(edgeOrigin + "/rpc", {
          headers: { ...upgradeHeaders, Origin: "https://evil.example" },
        }),
      )
    ).status,
  ).toBe(403)
  expect(
    (await handler(new Request(edgeOrigin + "/rpc", { headers: { Cookie: cookie, Upgrade: "websocket" } })))
      .status,
  ).toBe(403)
  expect((await handler(new Request(edgeOrigin + "/inspect", { headers: upgradeHeaders }))).status).toBe(
    404,
  )
  expect((await handler(new Request(edgeOrigin + "/readyz", { headers: upgradeHeaders }))).status).toBe(400)
  expect(
    (
      await handler(
        new Request(edgeOrigin + "/rpc", {
          headers: { ...upgradeHeaders, "X-Motive-Gateway-Token": gatewayToken },
        }),
      )
    ).status,
  ).toBe(401)
  for (const decision of [
    () => new Response(null, { status: 401 }),
    () => new Response(null, { status: 200 }),
    () => Response.redirect("https://evil.example"),
    () => {
      throw new Error(gatewayToken)
    },
  ]) {
    const deny = Edge.createGatewayHandler({ ...options, authenticateSession: decision })
    const denied = await deny(browser)
    expect(denied.status).toBe(401)
    expect(await denied.text()).not.toContain(gatewayToken)
  }
  expect(forward).not.toHaveBeenCalled()
  for (const [path, status] of [
    ["/healthz", 200],
    ["/readyz", 503],
  ] as const) {
    const response = await handler(
      new Request(edgeOrigin + path, { headers: { Cookie: cookie, Authorization: "spoof" } }),
    )
    expect(response.status).toBe(status)
    expect(await response.text()).toBe("origin")
    expect(Object.fromEntries(response.headers), "A private header reached the caller").toEqual({
      "content-type": "text/plain;charset=UTF-8",
      "x-origin": "desk",
    })
    expect(forward.mock.calls.at(-1)?.[0].url).toBe(deskOrigin + path)
    expect([...forward.mock.calls.at(-1)![0].headers]).toEqual([])
  }
  const machine = new Request(edgeOrigin + "/rpc", {
    headers: { "X-Motive-Gateway-Token": gatewayToken, Authorization: user, Upgrade: "websocket" },
  })
  expect((await handler(machine)).status).toBe(200)
  const forwarded = forward.mock.calls.at(-1)!
  expect(forwarded[1]).toEqual({ redirect: "manual" })
  expect(forwarded[0].headers.get("Authorization")).toBe(user)
  expect(forwarded[0].headers.has("X-Motive-Gateway-Token")).toBe(false)
  expect(forwarded[0].url).toBe(deskOrigin + "/rpc")
  const redirect = Edge.createGatewayHandler({
    ...options,
    fetch: async () => Response.redirect("https://evil.example"),
  })
  expect((await redirect(machine)).status).toBe(502)
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    const local = { ...options, originUrl: "http://" + host + ":8090" }
    expect((await Edge.createGatewayHandler(local)(health)).status).toBe(400)
    expect(
      (await Edge.createGatewayHandler({ ...local, allowInsecureLoopback: true })(health)).status,
    ).toBe(200)
  }
})

// Node's Fetch implementation has no 101 response or accepted Worker socket.
// Simulate only those platform primitives and run the actual emitted script.
class WorkerSocket extends EventTarget {
  readyState = 0
  sent: unknown[] = []
  accept() {
    this.readyState = 1
  }
  closed?: number
  close(code = 1000) {
    this.readyState = 3
    this.closed ??= code
    this.dispatchEvent(Object.assign(new Event("close"), { code }))
  }
  send(value: unknown) {
    this.sent.push(value)
  }
  receive(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }))
  }
}

class WorkerResponse extends Response {
  readonly webSocket?: WorkerSocket
  constructor(body: BodyInit | null, init: ResponseInit & { webSocket?: WorkerSocket }) {
    super(body, init.status === 101 ? { ...init, status: 200 } : init)
    if (init.webSocket) this.webSocket = init.webSocket
  }
  override get status() {
    return this.webSocket ? 101 : super.status
  }
}

it("runs the same session verifier and frame filtering in the Edge helper and generated Worker", async () => {
  const source = "data:text/javascript;base64," + Buffer.from(workerScript).toString("base64")
  const { default: worker } = (await import(/* @vite-ignore */ source)) as {
    default: { fetch(request: Request, env: Record<string, unknown>): Promise<Response> }
  }
  const rpcPath = "/custom/socket"
  const verify = vi.fn<NonNullable<Edge.GatewayHandlerOptions["authenticateSession"]>>(async (request) => {
    if (request.headers.get("Cookie") !== cookie) return new Response(null, { status: 401 })
    return new Response(null, {
      status: 204,
      headers: {
        "X-Motive-Forward-Authorization": user,
        // The origin could not tell this from a header forged by a direct caller.
        "X-Motive-Forward-User": "42",
        "X-Motive-Gateway-Token": "fake",
      },
    })
  })
  const originSockets: WorkerSocket[] = []
  const edgeSockets: WorkerSocket[] = []
  const forward = vi.fn<NonNullable<Edge.GatewayHandlerOptions["fetch"]>>(async (request, init) => {
    expect(init.redirect).toBe("manual")
    const webSocket = new WorkerSocket()
    originSockets.push(webSocket)
    return new WorkerResponse(null, {
      status: 101,
      webSocket,
      headers: {
        "X-Motive-Gateway-Token": gatewayToken,
        "Set-Cookie": "machine=" + gatewayToken,
        "X-Reflected": request.headers.get("Authorization") ?? "",
      },
    })
  })
  const gatewaySecret = { get: async () => gatewayToken }
  const handler = Edge.createGatewayHandler({
    originUrl: deskOrigin,
    rpcPath,
    gatewaySecret,
    authenticateSession: verify,
    fetch: forward,
  })
  const env = {
    MOTIVE_ORIGIN: deskOrigin,
    MOTIVE_RPC_PATH: rpcPath,
    MOTIVE_GATEWAY_SECRET: gatewaySecret,
    MOTIVE_SESSION_AUTH: { fetch: verify },
  }
  const spoofed = {
    ...upgradeHeaders,
    "X-Motive-Gateway-Token": "spoof",
    Authorization: "Bearer spoof",
    "X-Forwarded-User": "owner",
    "X-Motive-User": "owner",
    "X-Motive-Forward-Authorization": "spoof",
  }
  const url = edgeOrigin + rpcPath
  try {
    vi.stubGlobal("fetch", forward)
    vi.stubGlobal("Response", WorkerResponse)
    vi.stubGlobal(
      "WebSocketPair",
      class {
        0 = new WorkerSocket()
        1 = new WorkerSocket()
        constructor() {
          edgeSockets.push(this[1])
        }
      },
    )
    for (const handle of [
      handler,
      (request: Request) => worker.fetch(request, env),
      (request: Request) => worker.fetch(request, { ...env, MOTIVE_MAX_REQUEST_SIZE: "" }),
    ]) {
      verify.mockClear()
      forward.mockClear()
      expect(
        (await handle(new Request(url, { headers: { ...spoofed, Origin: "https://evil.example" } })))
          .status,
      ).toBe(403)
      expect((await handle(new Request(url, { headers: { ...spoofed, Cookie: "" } }))).status).toBe(401)
      expect(verify).not.toHaveBeenCalled()
      expect(
        (await handle(new Request(url, { headers: { ...spoofed, Cookie: "session=fake" } }))).status,
      ).toBe(401)
      expect(forward).not.toHaveBeenCalled()
      const response = await handle(new Request(url, { headers: spoofed }))
      expect(response.status).toBe(101)
      expect([...response.headers]).toEqual([])
      expect(verify).toHaveBeenCalledTimes(2)
      const verification = verify.mock.calls.at(-1)![0]
      expect(verification.url).toBe(edgeOrigin + "/session")
      expect(verification.redirect).toBe("manual")
      expect(Object.fromEntries(verification.headers)).toEqual({ origin: edgeOrigin, cookie })
      expect(forward).toHaveBeenCalledTimes(1)
      const [upstream, init] = forward.mock.calls[0]!
      expect(upstream.url).toBe(deskOrigin + rpcPath)
      expect(init).toEqual({ redirect: "manual" })
      expect(Object.fromEntries(upstream.headers)).toEqual({ authorization: user, upgrade: "websocket" })
      const edge = edgeSockets.at(-1)!
      const host = originSockets.at(-1)!
      expect([edge.readyState, host.readyState]).toEqual([1, 1])
      const request = { _tag: "Request", headers: Object.entries(spoofed), payload: { id: "42" } }
      const ping = { _tag: "Ping" }
      edge.receive(JSON.stringify([request, ping]))
      expect(host.sent, "Gateway forwarded browser-supplied RPC headers").toEqual([
        JSON.stringify([{ ...request, headers: [] }, ping]),
      ])
      host.receive('"Sam"')
      expect(edge.sent).toEqual(['"Sam"'])
      host.close()
      expect(edge.closed).toBe(1000)
    }
    // Umlauts take two bytes, and a request can come as text or as bytes.
    const text = (bytes: number) => JSON.stringify("ü".repeat(20) + "x".repeat(bytes - 42))
    const binary = (bytes: number) => new TextEncoder().encode(text(bytes)).buffer
    const limited = Edge.createGatewayHandler({
      originUrl: deskOrigin,
      rpcPath,
      gatewaySecret,
      authenticateSession: verify,
      fetch: forward,
      maxRequestSize: 65536,
    })
    const configured = { ...env, MOTIVE_MAX_REQUEST_SIZE: "65536" }
    for (const [handle, max] of [
      [handler, 2 ** 22],
      [(request: Request) => worker.fetch(request, env), 2 ** 22],
      [limited, 65536],
      [(request: Request) => worker.fetch(request, configured), 65536],
    ] as const) {
      for (const encode of [text, binary]) {
        await handle(new Request(url, { headers: spoofed }))
        const edge = edgeSockets.at(-1)!
        const host = originSockets.at(-1)!
        edge.receive(encode(max))
        expect(host.sent).toHaveLength(1)
        edge.receive(encode(max + 1))
        expect(host.sent).toHaveLength(1)
        expect([edge.closed, host.closed]).toEqual([1009, 1000])
      }
      await handle(new Request(url, { headers: spoofed }))
      originSockets.at(-1)!.close(1009)
      expect(edgeSockets.at(-1)!.closed, "The origin refused a request because of its size").toBe(1009)
    }
    // With the flag pedantic_wpt, a Worker may close with 1000 or 3000 to 4999 only.
    for (const handle of [handler, (request: Request) => worker.fetch(request, env)]) {
      await handle(new Request(url, { headers: spoofed }))
      const edge = edgeSockets.at(-1)!
      const close = edge.close.bind(edge)
      edge.close = (code) => {
        if (code !== 1000) throw new DOMException("Invalid close code", "InvalidAccessError")
        close(code)
      }
      originSockets.at(-1)!.close(1009)
      expect(edge.closed, "The browser kept a socket without a server").toBe(1000)
    }
    const sized = (maxRequestSize: number) => () =>
      Edge.createGatewayHandler({ originUrl: deskOrigin, gatewaySecret, maxRequestSize })
    // A Worker receives no message above 32 MiB.
    expect(sized(2 ** 25)).not.toThrow()
    for (const wrong of [1000, 2 ** 25 + 1]) expect(sized(wrong)).toThrow(App.InvalidDeploymentConfigError)
  } finally {
    vi.unstubAllGlobals()
  }
})

// The same Motive implementation must construct once against the actual
// host, even for multiple replicas. No runtime Layer is acquired in a plan.
it("constructs once on the Fly, Docker and sandbox hosts and keeps provider credentials private", async () => {
  const main = join(dir, "host-identity.mjs")
  writeFileSync(
    main,
    "globalThis.hostIdentityProbe = globalThis.__ALCHEMY_HOST_IDENTITY__; export default {}",
  )
  const vendors = Fly.providers().pipe(
    Layer.provideMerge(Neon.providers()),
    Layer.provideMerge(Docker.providers()),
    Layer.provideMerge(E2B.providers()),
    Layer.provideMerge(Daytona.providers()),
    Layer.provideMerge(Modal.providers()),
  )
  const vault = Sandbox.externalVault({
    read: () => Effect.die("no vendor credential reads while planning"),
    write: () => Effect.die("no vendor credential writes while planning"),
    connect: () => Effect.die("no sandbox connects while planning"),
  })
  const pg = Database.fromUrl(Output.literal("postgresql://motive:" + tokens[1] + "@db.invalid/app"))
  const neon = NeonTarget.postgres({ projectName: "desk", branchName: "preview" })
  const ttl = "2 minutes"
  const cases: ReadonlyArray<
    readonly [
      Motive.HostLayer<Layer.Success<typeof vendors>>,
      string,
      string,
      string[],
      (stack: Alchemy.StackSpec) => void,
    ]
  > = [
    [
      FlyTarget.service({ replicas: 2 }).pipe(Layer.provide(FlyTarget.postgres())),
      Fly.Service.Type,
      "DeskService",
      ["DeskPostgres"],
      (stack) => {
        checkFly(stack)
        expect(stack.resources.DeskPostgres?.Props.pgMajorVersion).toBe(18)
      },
    ],
    [
      FlyTarget.service({ replicas: 2 }).pipe(Layer.provide(neon)),
      Fly.Service.Type,
      "DeskService",
      ["DeskNeonProject", "DeskNeonBranch"],
      checkFly,
    ],
    [
      DockerTarget.host({ replicas: 2 }).pipe(Layer.provide(pg)),
      Docker.Container.Type,
      "DeskApp",
      [],
      (stack) => {
        expect(stack.resources.DeskApp2?.Type).toBe(Docker.Container.Type)
        expect(Object.keys(stack.actions).sort()).toEqual(["DeskAppSecrets", "DeskDatabaseUrl"])
      },
    ],
    [
      Sandbox.e2b({ database: Sandbox.ephemeralSqlite(), ttl, vault }),
      E2B.Sandbox.Type,
      "DeskSandbox",
      [],
      (stack) => {
        checkE2B(stack)
        expect(stack.resources.DeskTemplate?.Props.image).toBe("node:26.15.1-trixie-slim")
        expect(stack.resources.DeskSandbox2).toBeUndefined()
        expect(stack.bindings.Desk?.[0]?.data.capabilities.persistence).toBe("paused-sandbox")
      },
    ],
    [
      Sandbox.e2b({ database: neon, ttl, template: "node", replicas: 2, persistentVolume: "desk", vault }),
      E2B.Sandbox.Type,
      "DeskSandbox",
      ["DeskNeonProject", "DeskNeonBranch", "DeskVolume"],
      (stack) => {
        checkE2B(stack)
        expect(stack.resources.DeskSandbox2?.Type).toBe(E2B.Sandbox.Type)
        expect(stack.resources.DeskTemplate).toBeUndefined()
      },
    ],
    [
      Sandbox.daytona({ database: pg, ttl, replicas: 2, persistentVolume: "desk", vault }),
      Daytona.Sandbox.Type,
      "DeskSandbox",
      ["DeskVolume"],
      (stack) => {
        expect(stack.resources.DeskSandbox2?.Type).toBe(Daytona.Sandbox.Type)
      },
    ],
    [
      Sandbox.modal({ database: pg, ttl, replicas: 2, persistentVolume: "desk" }),
      Modal.Sandbox.Type,
      "DeskSandbox",
      ["DeskVolume"],
      (stack) => {
        expect(stack.resources.DeskApp?.Type).toBe(Modal.App.Type)
        expect(stack.resources.DeskSandbox2?.Type).toBe(Modal.Sandbox.Type)
      },
    ],
  ]
  for (const [host, type, id, protectedIds, verify] of cases) {
    const constructions: unknown[] = []
    const build = Effect.gen(function* () {
      constructions.push(yield* Binding.Host)
      yield* Config.Redacted("TICKET_TOKEN")
      return Layer.empty
    })
    const live = Probe.make({ main, app: probeApp }, build).pipe(Layer.provide(host))
    await session(
      Motive.providers(vendors),
      Probe.resource.pipe(Effect.asVoid, Effect.provide(live)),
      (stack) =>
        Effect.gen(function* () {
          const plan = yield* coldPlan(stack)
          expect(constructions).toHaveLength(1)
          expect(constructions[0]).toBe(stack.resources[id])
          expect(stack.resources[id]?.Type).toBe(type)
          expect(stack.resources.Desk?.Type).toBe("Motive.App")
          const rows = Object.values(stack.resources)
          expect(
            rows
              .filter((row) => row.RemovalPolicy === "protect")
              .map((row) => row.LogicalId)
              .sort(),
          ).toEqual(protectedIds.sort())
          expect(
            rows.some((row) => [E2B.ApiKey.Type, "AWS.IAM.User", "AWS.IAM.AccessKey"].includes(row.Type)),
          ).toBe(false)
          expect(
            leaks([
              plan,
              stack.bindings,
              rows.map((row) => row.Props),
              messages,
              Object.values(stack.actions).map((action) => [action.Input, action.Captures]),
            ]),
          ).toBe(0)
          verify(stack)
        }),
    )
  }
}, 60000)

function checkFly(stack: Alchemy.StackSpec) {
  const service = stack.resources.DeskService!.Props
  expect(service.count).toBe(2)
  expect(service.isExternal).toBe(true)
  expect(service.env).toHaveProperty("MOTIVE_SECRETS_VERSION")
  expect(service.env).not.toHaveProperty("TICKET_TOKEN")
  expect(stack.resources.DeskSecret_TICKET_TOKEN?.Type).toBe(Fly.Secret.Type)
  expect(stack.resources.DeskSecret_DATABASE_URL?.Type).toBe(Fly.Secret.Type)
  expect(stack.resources.DeskAddress?.Type).toBe(Fly.IpAssignment.Type)
  expect(stack.resources.DeskApp?.Type).toBe(Fly.App.Type)
  const bundle = readFileSync(service.main, "utf8")
  expect(bundle).toMatch(/hostIdentityProbe\s*=\s*["']Fly\.OIDC["']/)
  expect(bundle).toContain("/.fly/api")
  expect(bundle).toContain("/v1/tokens/oidc")
  expect(leaks(bundle)).toBe(0)
}

function checkE2B(stack: Alchemy.StackSpec) {
  expect(stack.actions.DeskSandboxStart).toBeDefined()
  expect(stack.resources.DeskSandbox?.Props).toMatchObject({ autoResume: false, memory: false })
}
