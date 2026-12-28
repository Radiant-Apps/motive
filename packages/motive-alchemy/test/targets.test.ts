import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import net from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import sqliteDriver from "node:sqlite"
import { Duplex } from "node:stream"
import { PgClient } from "@effect/sql-pg"
import * as AWS from "@alchemy.run/aws"
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Daytona from "@alchemy.run/daytona"
import * as Docker from "@alchemy.run/docker"
import * as E2B from "@alchemy.run/e2b"
import * as Fly from "@alchemy.run/fly"
import * as Modal from "@alchemy.run/modal"
import * as Neon from "@alchemy.run/neon"
import * as Alchemy from "alchemy"
import * as Command from "alchemy/Command"
import { deepEqual, isResolved } from "alchemy/Diff"
import * as Output from "alchemy/Output"
import * as Provider from "alchemy/Provider"
import { findProviderByType } from "alchemy/Provider"
import { State } from "alchemy/State"
import { passphraseEncryption } from "alchemy/State/PassphraseEncryption"
import {
  Config,
  ConfigProvider,
  Context,
  Cause,
  Duration,
  Effect,
  Exit,
  Layer,
  Redacted,
  Result,
} from "effect"
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest"
import { CurrentRuntimeContext, packEnvValue } from "alchemy/RuntimeContext"
import { noopSession } from "alchemy/Report"
import { Unowned } from "alchemy/AdoptPolicy"
import { sealSlot } from "../src/internal/secretStore.js"
import { unwrapConfigError } from "../src/contracts.js"
import * as Motive from "../src/platform.js"
import * as Database from "../src/database.js"
import * as AwsTarget from "../src/aws.js"
import * as DockerTarget from "../src/docker.js"
import * as Edge from "../src/cloudflare.js"
import * as FlyTarget from "../src/fly.js"
import * as Local from "../src/local.js"
import * as NeonTarget from "../src/neon.js"
import * as Sandbox from "../src/sandbox.js"
import { modalConfig, modalHttpFixture, modalMessage } from "./fixtures/modal.js"
import { app, Desk } from "./fixtures/server.js"
import { coldPlan, stackFixture, type Program, type Providers } from "./stack.js"

const directory = mkdtempSync(join(tmpdir(), "motive-plan-"))
const entry = join(directory, "server.mjs")
const marker = join(directory, "executed")
const env = { API_TOKEN: "TOKEN_SENTINEL_88" }
const gatewaySecret = "GATEWAY_SECRET_SENTINEL_66"
const secretRoot = join(directory, "secrets")
const password = "PG_SECRET_SENTINEL_77"

const externalUrl = "postgresql://motive:TOP_SECRET_SENTINEL_99@db.internal:5432/app"
const external = Database.fromUrl(Redacted.make(externalUrl))
const neon = NeonTarget.postgres({ projectName: "desk", branchName: "preview" })
const sqliteStorage = Sandbox.ephemeralSqlite()
const vault = Sandbox.externalVault({
  read: () => Effect.die("unexpected plan-time vault read"),
  write: () => Effect.die("unexpected plan-time vault write"),
  connect: () => Effect.die("unexpected plan-time connect"),
})
const sealed = /^motive:secret:v1:[0-9a-f]{64}$/
const messages: unknown[] = []

function guardSql() {
  // Guard the actual drivers used by @effect/sql-sqlite-node and @effect/sql-pg, including
  // native ESM imports made by dependencies outside the Vitest module graph.
  const open = vi.spyOn(sqliteDriver, "DatabaseSync").mockImplementation(function () {
    throw new Error("plan opened SQLite")
  })
  const connect = vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => {
    throw new Error("plan opened a network or database socket")
  })
  syncBuiltinESMExports()
  return { open, connect }
}

let drivers: ReturnType<typeof guardSql>
beforeAll(() => {
  vi.stubEnv("ALCHEMY_HOME", directory)
  writeFileSync(
    entry,
    `import { writeFileSync } from "node:fs"
    writeFileSync(${JSON.stringify(marker)}, "executed")
    throw new Error("plan executed the application")
    export default {}`,
  )
  drivers = guardSql()
})

function checkPlanIsolation() {
  checkRedaction(messages.splice(0))
  expect(existsSync(secretRoot)).toBe(false)
  expect(existsSync(marker)).toBe(false)
  expect(drivers.open).not.toHaveBeenCalled()
  expect(drivers.connect).not.toHaveBeenCalled()
}
afterEach(checkPlanIsolation)

afterAll(() => {
  vi.restoreAllMocks()
  syncBuiltinESMExports()
  vi.unstubAllEnvs()
  rmSync(directory, { recursive: true, force: true })
})

const deployer = {
  CI: "true",
  POSTGRES_PASSWORD: password,
  DATABASE_URL: externalUrl,
  AWS_REGION: "us-east-1",
  AWS_ACCOUNT_ID: "123456789012",
  AWS_ACCESS_KEY_ID: "offline-fixture",
  AWS_SECRET_ACCESS_KEY: "offline-fixture",
  E2B_ACCESS_TOKEN: "offline-fixture",
  E2B_TEAM_ID: "offline-team",
  E2B_DOMAIN: "e2b.dev",
  MODAL_TOKEN_ID: "ak-fixture",
  MODAL_TOKEN_SECRET: "as-fixture",
  MODAL_SERVER_URL: "https://modal.example.org",
  MOTIVE_GATEWAY_SECRET: gatewaySecret,
  MOTIVE_DOCKER_SECRET_ROOT: secretRoot,
  CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
  CLOUDFLARE_API_TOKEN: "offline-fixture",
  MOTIVE_POSTGRES_MAX_MESSAGE_SIZE: "33554432",
  MOTIVE_MAX_REQUEST_SIZE: "4194304",
}
const withStack = stackFixture(directory, messages, deployer)

// Each declaration gets a fresh resource graph, as it would on a new CLI run.
// Keep the provider instances and state in the surrounding stack alive across
// deployments so a cache keyed by logical ID alone cannot hide behind a restart.
function inStage<A, E, R, B, F, S>(
  stage: string,
  program: Effect.Effect<A, E, R>,
  run: (stack: Alchemy.StackSpec<A>) => Effect.Effect<B, F, S>,
) {
  return Effect.gen(function* () {
    const { name } = yield* Alchemy.Stack
    const scope: Alchemy.Stack["Service"] = { name, stage, resources: {}, bindings: {}, actions: {} }
    return yield* Effect.gen(function* () {
      const output = yield* program
      return yield* run({ ...scope, output })
    }).pipe(Effect.provideService(Alchemy.Stack, scope), Effect.provideService(Alchemy.Stage, stage))
  })
}

function applyStage<A, E, R>(stage: string, program: Effect.Effect<A, E, R>, force = false) {
  return inStage(stage, program, (stack) =>
    Effect.gen(function* () {
      const plan = yield* Alchemy.Plan.make(stack, { force })
      const output = yield* Alchemy.apply(plan)
      return { plan, output }
    }),
  )
}

function encryptedState() {
  return Alchemy.localState().pipe(
    Layer.provide(passphraseEncryption({ passphrase: Redacted.make("test-state-passphrase") })),
    Layer.orDie,
  )
}

function desk<R>(host: Motive.HostLayer<R>, token = env.API_TOKEN, key = "API_TOKEN") {
  const build = Effect.gen(function* () {
    const runtime = yield* CurrentRuntimeContext
    if (!runtime) return yield* Effect.die("Expected Motive.App runtime")
    yield* runtime.set(key, Output.literal(Redacted.make(token)))
    return Layer.empty
  })
  const live = Desk.make({ main: entry, app }, build).pipe(Layer.provide(host))
  return Desk.resource.pipe(
    Effect.map(({ url, rpcUrl, capabilities }) => ({ url, rpcUrl, capabilities })),
    Effect.provide(live),
  )
}

async function plan<A, R>(providers: Providers<R>, program: Program<A, R | Motive.Providers>) {
  const result = await withStack(Motive.providers(providers), program, coldPlan)
  checkRedaction([result, Alchemy.Plan.describePlan(result)])
  expect(Object.values(result.resources).every((node) => node.action === "create")).toBe(true)
  return result
}

function checkRedaction(value: unknown) {
  const text = unwrapAllRedacted(value)
  for (const secret of [
    env.API_TOKEN,
    gatewaySecret,
    password,
    "TOP_SECRET_SENTINEL_99",
    "db.internal",
    "MODAL_SENTINEL",
    "E2B_SENTINEL",
    "VAULT_CANARY",
    "DAYTONA_SENTINEL",
    "FLY_SECRET_CANARY",
    "NEON_CANARY",
  ]) {
    expect(text.includes(secret), "exposed a credential in props, bindings, state, outputs or logs").toBe(
      false,
    )
  }
}

it("leaves unrelated Config errors alone", () => {
  expect(
    unwrapConfigError(new Config.ConfigError(new ConfigProvider.SourceError({ message: "other" }))),
  ).toBeUndefined()
})

it("plans a loopback Command.Dev with a generated bootstrap and sealed captures", async () => {
  const host = Local.host({ port: 4050 }).pipe(Layer.provide(Database.sqlite({ filename: "desk.sqlite" })))
  const result = await plan(Command.providers(), desk(host))
  expect(result.resources.DeskApp, "Local host overrode the app storage prefix").not.toHaveProperty(
    "props.env.MOTIVE_STORAGE_PREFIX",
  )
  expect(result.resources.DeskApp).toMatchObject({
    resource: { Type: "Command.Dev" },
    props: {
      command: expect.stringMatching(/^node '.*\/bundle\/server\.mjs'$/),
      port: 4050,
      shell: true,
      env: {
        HOST: "127.0.0.1",
        MOTIVE_SQLITE_PATH: "desk.sqlite",
        MOTIVE_RPC_PATH: "/desk/rpc",
        API_TOKEN: expect.stringMatching(sealed),
      },
    },
  })
})

it("protects Docker SQLite and mounts its parent directory with a separate secret file", async () => {
  const storage = Database.sqlite({ volume: "desk", filename: "/srv/db/desk.sqlite" })
  const result = await plan(Docker.providers(), desk(DockerTarget.host().pipe(Layer.provide(storage))))
  expect(result.resources.DeskApp).toMatchObject({
    props: {
      start: true,
      volumes: [{ containerPath: "/srv/db" }, { containerPath: "/run/secrets/env.json", readOnly: true }],
      environment: { MOTIVE_SQLITE_PATH: "/srv/db/desk.sqlite", MOTIVE_MAX_REQUEST_SIZE: "4194304" },
    },
  })
  expect(result.resources.DeskApp?.resource.Props.environment).not.toHaveProperty(
    "MOTIVE_POSTGRES_MAX_MESSAGE_SIZE",
  )
  expect(result.resources.DeskSqliteVolume).toMatchObject({
    resource: { Type: "Docker.Volume", RemovalPolicy: "protect" },
  })
  const context = result.resources.DeskImage!.resource.Props.build.context
  expect(readdirSync(context).sort()).toEqual(["Dockerfile", "bundle"])
  expect(readFileSync(join(context, "Dockerfile"), "utf8")).toContain("FROM node:26.15.1-trixie-slim")
  for (const file of readTreeFiles(context)) checkRedaction(readFileSync(file, "utf8"))
})

it("refuses a Docker volume that would hide the server", async () => {
  const at = (filename: string, options: DockerTarget.DockerHostOptions & { replicas?: 1 } = {}) =>
    plan(
      Docker.providers(),
      desk(DockerTarget.host(options).pipe(Layer.provide(Database.sqlite({ filename })))),
    )
  const own = { image: "example/desk" }
  for (const [filename, options] of [
    ["/app/desk.sqlite", {}],
    ["/app/server.mjs/desk.sqlite", {}],
    ["/app/server.mjs/db/desk.sqlite", {}],
    ["/opt/motive/server.mjs/desk.sqlite", own],
    ["/opt/motive/desk.sqlite", { dockerfile: "Dockerfile" }],
    ["/lib64/desk.sqlite", {}],
    ["/usr/local/bin/desk.sqlite", {}],
    ["/run/desk.sqlite", {}],
    ["/run/secrets/env.json/desk.sqlite", {}],
    ["/opt/desk.sqlite", own],
    ["/etc/ssl/desk.sqlite", own],
  ] as const)
    await expect(at(filename, options).then(() => undefined)).rejects.toThrow(
      "Give the database a directory of its own",
    )
  // The image chooses what is in this one.
  await at("/app/desk.sqlite", own)
  await at("/app/data/desk.sqlite")
  await at("/library/desk.sqlite")
  await at("db/desk.sqlite")
})

it("protects the PostgreSQL 18.4 volume and starts one app container per runner", async () => {
  const storage = DockerTarget.postgres({ volume: "desk-pg" })
  const host = DockerTarget.host({ replicas: 2 }).pipe(Layer.provide(storage))
  const result = await plan(Docker.providers(), desk(host))
  expect(result.resources.DeskPgVolume?.resource.RemovalPolicy).toBe("protect")
  expect(result.resources.DeskPostgres).toMatchObject({
    resource: { Type: "Docker.Container" },
    props: {
      image: "postgres:18.4",
      start: true,
      volumes: [
        { containerPath: "/var/lib/postgresql" },
        { containerPath: "/run/secrets/postgres_password", readOnly: true },
      ],
      environment: { POSTGRES_PASSWORD_FILE: "/run/secrets/postgres_password" },
    },
  })
  expect(result.resources.DeskPostgres?.resource.Props.environment).not.toHaveProperty("POSTGRES_PASSWORD")
  expect(Object.keys(result.actions).sort()).toEqual([
    "DeskAppSecrets",
    "DeskDatabaseUrl",
    "DeskPostgresPassword",
  ])
  for (const [index, resource] of [result.resources.DeskApp, result.resources.DeskApp2].entries()) {
    const hostname = "desk-app-" + String(index + 1)
    expect(resource).toMatchObject({
      resource: { Type: "Docker.Container" },
      props: {
        start: true,
        hostname,
        ports: [{ internal: 3000, external: index === 0 ? "127.0.0.1:3000" : "127.0.0.1:" }],
        environment: {
          MOTIVE_RUNNER_HOST: hostname,
          MOTIVE_SECRETS_FILE: "/run/secrets/env.json",
          DATABASE_URL_FILE: "/run/secrets/database_url",
          MOTIVE_POSTGRES_MAX_MESSAGE_SIZE: "33554432",
          MOTIVE_MAX_REQUEST_SIZE: "4194304",
        },
      },
    })
  }
})

it("refuses to destroy a volume unless the deployment explicitly disabled protection", async () => {
  const destroy = (protect: boolean) =>
    withStack(
      Motive.providers(Docker.providers()),
      desk(
        DockerTarget.host().pipe(
          Layer.provide(Database.sqlite({ filename: "desk.sqlite", volume: "desk", protect })),
        ),
      ),
      (stack) =>
        Effect.gen(function* () {
          const store = yield* yield* State
          const volume = stack.resources.DeskSqliteVolume
          if (!volume) return yield* Effect.die("Expected the Docker adapter to declare DeskSqliteVolume")
          yield* store.set({
            stack: stack.name,
            stage: stack.stage,
            fqn: volume.FQN,
            value: {
              resourceType: volume.Type,
              namespace: volume.Namespace,
              logicalId: volume.LogicalId,
              fqn: volume.FQN,
              instanceId: "existing-volume",
              providerVersion: 1,
              downstream: [],
              bindings: [],
              status: "created",
              props: { name: "desk" },
              attr: { name: "desk" },
              removalPolicy: volume.RemovalPolicy,
            },
          })
          return yield* Alchemy.Plan.destroy(stack)
        }),
    )
  await expect(destroy(true)).rejects.toMatchObject({
    _tag: "ProtectedResource",
    resources: [{ fqn: "DeskSqliteVolume", action: "delete" }],
  })
  await expect(destroy(false)).resolves.toMatchObject({
    deletions: { DeskSqliteVolume: { action: "delete" } },
  })
})

it("requests TLS for external PostgreSQL without weakening an existing sslmode", async () => {
  for (const [query, mode] of [
    ["?application_name=desk", "require"],
    ["?sslmode=verify-full", "verify-full"],
  ] as const) {
    const database = Database.fromUrl({ url: Redacted.make(externalUrl + query), ssl: true })
    const url = await withStack(
      Motive.providers(Alchemy.inMemoryState()),
      Effect.gen(function* () {
        const db = yield* Database.Database
        if (db._tag !== "Postgres") return yield* Effect.die("Expected PostgreSQL")
        return yield* Output.evaluate((yield* db.connect("Desk")).url, {})
      }).pipe(Effect.provide(database)),
      (stack) => Effect.succeed(stack.output),
    )
    expect(new URL(Redacted.value(url)).searchParams.getAll("sslmode")).toEqual([mode])
    if (mode !== "require") continue
    // Challenge the real driver with a server that refuses TLS. It must issue
    // SSLRequest first, then fail without ever sending a cleartext StartupMessage.
    const writes: string[] = []
    const stream = () =>
      new Duplex({
        read() {},
        write(chunk: Buffer, _, callback) {
          writes.push(chunk.toString("hex"))
          this.push(Buffer.from("N"))
          callback()
        },
      })
    const failure = await Effect.runPromise(
      Effect.flatMap(PgClient.PgClient, (sql) => sql`SELECT 1`).pipe(
        Effect.provide(PgClient.layer({ url, stream, connectTimeout: 1000 })),
        Effect.flip,
      ),
    )
    expect(writes).toEqual(["0000000804d2162f"])
    expect(failure.message).toContain("refused TLS")
  }
})
function modalLifecycleFixture(state: ReturnType<typeof Alchemy.localState> = Alchemy.inMemoryState()) {
  const http = modalHttpFixture()
  const probes = new Map<
    string,
    Parameters<NonNullable<Provider.ProviderService<Modal.Sandbox>["read"]>>[0]
  >()
  const deleted: string[] = []
  const providers = Layer.mergeAll(
    state,
    Modal.providers(),
    Provider.succeed(Modal.App, {
      read: () => Effect.undefined,
      reconcile: ({ id }) => Effect.succeed({ appId: "ap-1", name: id, environment: undefined, tags: {} }),
      delete: () => Effect.void,
    }),
    Provider.succeed(Modal.Volume, {
      read: () => Effect.undefined,
      reconcile: ({ news }) =>
        Effect.succeed({
          volumeId: "vo-1",
          name: news?.name ?? "desk",
          environment: undefined,
          version: 2 as const,
        }),
      delete: () => Effect.void,
    }),
    // Stub the base image build and secret store. No sandbox operation is stubbed.
    Provider.succeed(Modal.Sandbox, {
      stables: ["appId", "secretName"],
      diff: ({ id, fqn, instanceId, olds, news, output }) =>
        Effect.gen(function* () {
          probes.set(fqn, { id, fqn, instanceId, olds, output })
          if (!output || !isResolved<Modal.SandboxProps>(news)) return undefined
          const mounts = yield* Modal.modalMountsOf(news.mounts)
          return deepEqual(output.mounts, mounts) ? undefined : ({ action: "update" } as const)
        }),
      read: ({ output }) => Effect.succeed(output),
      reconcile: ({ id, news }) =>
        Effect.gen(function* () {
          return {
            appId: "ap-1",
            appName: "desk",
            environment: undefined,
            imageId: "im-1",
            secretName: id,
            secretId: "st-" + id,
            port: news.port ?? 8080,
            command: ["node", "server.mjs"],
            hash: "unchanged-image",
            mounts: yield* Modal.modalMountsOf(news.mounts),
          }
        }),
      delete: ({ fqn }) => {
        deleted.push(fqn)
        return Effect.void
      },
    }),
  )
  return { http, state, probes, deleted, providers }
}

it("destroys a running Modal sandbox from saved state in a fresh Node process without the app", async () => {
  const root = mkdtempSync(join(directory, "modal-state-"))
  const { http, state, providers } = modalLifecycleFixture(Alchemy.localState())
  vi.stubGlobal("fetch", http.fetch)
  try {
    await stackFixture(root, messages, modalConfig)(
      Motive.providers(providers),
      desk(Sandbox.modal({ database: external, ttl: "2 minutes" })),
      (stack) => Effect.flatMap(Alchemy.Plan.make(stack), Alchemy.apply),
      state,
    )
    expect(http.changes).toEqual(["create sb-1"])
    const rows = readTreeFiles(join(root, "state"))
    expect(rows.length).toBeGreaterThan(2)
    for (const row of rows) checkRedaction(readFileSync(row, "utf8"))
    // Only the fake cloud's running instances travel to the child. The real
    // Destroy implementation obtains its owner and sandbox IDs from disk.
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `
      import { destroyModal } from "./test/fixtures/modal.ts"
      import { readFileSync } from "node:fs"
      const result = await destroyModal(JSON.parse(readFileSync(0, "utf8")))
      console.log(JSON.stringify(result))
    `,
      ],
      {
        cwd: join(import.meta.dirname, ".."),
        input: JSON.stringify([...http.live]),
        env: { ...modalConfig, ALCHEMY_HOME: root, ALCHEMY_DIR: root },
        encoding: "utf8",
        timeout: 30000,
      },
    )
    if (child.error) throw child.error
    checkRedaction([child.stderr, child.stdout])
    if (child.status !== 0) throw new Error("Fresh destroy failed: " + child.stderr)
    expect(
      JSON.parse(child.stdout.trim().split("\n").at(-1)!),
      "Fresh destroy left a Modal sandbox running",
    ).toEqual({
      changes: ["terminate sb-1", "SecretDelete st-DeskSandbox", "ImageDelete im-1", "AppStop ap-1"],
      live: [],
    })
  } finally {
    if (globalThis.fetch === http.fetch) vi.unstubAllGlobals()
  }
}, 90000)

it("repairs drifted Modal revision tags and retains an unrelated user's sandbox", async () => {
  const { http, state, providers } = modalLifecycleFixture()
  vi.stubGlobal("fetch", http.fetch)
  try {
    const program = desk(Sandbox.modal({ database: external, ttl: "2 minutes" }))
    await withStack(
      Motive.providers(providers),
      Effect.gen(function* () {
        yield* applyStage("drift", program)
        const original = http.live.get("sb-1")!
        http.live.set("user", { ...original, "motive::stage": "other" })
        http.live.set("sb-1", { ...original, "motive::revision": "unexpected" })
        const repair = yield* applyStage("drift", program)
        expect(repair.plan.resources.DeskSandbox?.action).toBe("update")
        expect(http.changes).toEqual(["create sb-1", "terminate sb-1", "create sb-2"])
        expect(http.live.get("sb-2")).toEqual(original)
        expect(http.live.has("user")).toBe(true)
        const noop = yield* applyStage("drift", program)
        expect(noop.plan.resources.DeskSandbox?.action).toBe("noop")
      }),
      () => Effect.void,
      state,
    )
  } finally {
    if (globalThis.fetch === http.fetch) vi.unstubAllGlobals()
  }
}, 90000)

it("manages running Modal sandboxes across expiration rotation retries and teardown", async () => {
  const { http, state, probes, deleted, providers } = modalLifecycleFixture()
  const userSandbox = (id: string) =>
    Effect.gen(function* () {
      const app = yield* Modal.App("UserApp", {})
      yield* Modal.Sandbox(id, { app, main: entry })
    })
  const program = (token: string, ttl: number, replicas = 1, auxiliary = false) =>
    Effect.gen(function* () {
      const deployment = yield* desk(
        Sandbox.modal({
          database: external,
          ttl,
          replicas,
          ...(auxiliary ? { persistentVolume: "desk" } : {}),
        }),
        token,
      )
      yield* userSandbox("UserSandbox")
      return deployment
    })
  const destroy = (stage: string) =>
    inStage(stage, Effect.void, (stack) => Effect.flatMap(Alchemy.Plan.destroy(stack), Alchemy.apply))
  const before = "MODAL_SENTINEL_BEFORE"
  const after = "MODAL_SENTINEL_AFTER"
  const owner = {
    "motive::managed": "true",
    "motive::stack": "Motive",
    "motive::stage": "stage-a",
    "motive::fqn": "DeskSandbox",
  }
  http.live.set("user", { ...owner, "motive::stage": "user" })
  vi.stubGlobal("fetch", http.fetch)
  try {
    const recovered = await withStack(
      Motive.providers(providers),
      Effect.gen(function* () {
        const store = yield* yield* State
        const key = { stack: "Motive", stage: "stage-a", fqn: "DeskSandbox" }
        const initial = yield* applyStage("stage-a", program(before, 120_000))
        expect(initial.plan.resources.DeskSandbox?.action).toBe("create")
        expect(initial.plan.actions.DeskSandboxStart).toBeUndefined()
        const first = http.live.get("sb-1")
        expect(first).toEqual({ ...owner, "motive::revision": expect.stringMatching(/^[0-9a-f]{64}$/) })
        expect(http.changes).toEqual(["create sb-1"])
        const unchanged = yield* applyStage("stage-a", program(before, 120_000))
        expect(unchanged.plan.resources.DeskSandbox?.action).toBe("noop")
        expect(http.changes).toEqual(["create sb-1"])
        const saved = yield* store.get(key)
        checkRedaction([initial.plan, saved])
        expect(saved).toMatchObject({
          attr: {
            motiveManaged: true,
            motiveSandboxId: "sb-1",
            motiveStack: key.stack,
            motiveStage: key.stage,
            motiveFqn: key.fqn,
            motiveTimeoutSeconds: 120,
            motiveEnvRevision: expect.stringMatching(/^[0-9a-f]{64}$/),
            motiveRevision: first?.["motive::revision"],
          },
        })
        const read = () =>
          inStage("stage-a", program(before, 120_000), () =>
            Effect.gen(function* () {
              const provider = yield* findProviderByType<Modal.Sandbox>(Modal.Sandbox.Type)
              return yield* provider.read!(probes.get("DeskSandbox")!)
            }),
          )
        expect(yield* read()).toMatchObject({ motiveSandboxId: "sb-1" })
        http.live.delete("sb-1")
        expect(yield* read()).toBeUndefined()
        const expired = yield* applyStage("stage-a", program(before, 120_000))
        if (expired.plan.resources.DeskSandbox?.action !== "update") return false
        expect(http.changes).toEqual(["create sb-1", "create sb-2"])
        expect(http.live.get("sb-2")).toEqual(first)

        const rotated = yield* applyStage("stage-a", program(after, 120_000))
        expect(rotated.plan.resources.DeskSandbox?.action).toBe("update")
        expect(http.changes.slice(-2)).toEqual(["terminate sb-2", "create sb-3"])
        const previous = http.live.get("sb-3")!
        expect(previous["motive::revision"]).not.toBe(first?.["motive::revision"])
        const previousState = yield* store.get(key)
        if (!previousState) throw new Error("Missing Modal checkpoint")
        const timeout = yield* applyStage("stage-a", program(after, 180_000))
        expect(timeout.plan.resources.DeskSandbox?.action).toBe("update")
        expect(http.changes.slice(-2)).toEqual(["terminate sb-3", "create sb-4"])
        expect(http.live.get("sb-4")?.["motive::revision"]).not.toBe(previous["motive::revision"])

        // Lose the successful state write. Keep the just-created box running
        // alongside an older generation to exercise adoption and cleanup together.
        yield* store.set({ ...key, value: previousState })
        http.live.set("stale", previous)
        const retry = yield* applyStage("stage-a", program(after, 180_000))
        expect(retry.plan.resources.DeskSandbox?.action).toBe("update")
        expect(http.changes.at(-1)).toBe("terminate stale")
        expect(http.creates).toHaveLength(4)
        expect(yield* store.get(key)).toMatchObject({ attr: { motiveSandboxId: "sb-4" } })
        const scaled = yield* applyStage("stage-a", program(after, 180_000, 2))
        expect(scaled.plan.resources.DeskSandbox2?.action).toBe("create")
        expect(http.live.get("sb-5")).toMatchObject({ ...owner, "motive::fqn": "DeskSandbox2" })
        http.live.set("stranded", http.live.get("sb-5")!)
        const reduced = yield* applyStage("stage-a", program(after, 180_000))
        expect(reduced.plan.deletions.DeskSandbox2?.action).toBe("delete")
        expect(http.changes.slice(-2)).toEqual(["terminate sb-5", "terminate stranded"])
        expect(deleted).toContain("DeskSandbox2")
        expect([...http.live.keys()]).toEqual(["user", "sb-4"])

        const requests = http.lists.length
        yield* applyStage("user", userSandbox("DeskSandbox"))
        const sibling = yield* applyStage("user", userSandbox("DeskSandbox"))
        expect(sibling.plan.resources.DeskSandbox?.action).toBe("noop")
        expect(yield* store.get({ ...key, stage: "user" })).not.toHaveProperty("attr.motiveManaged")
        expect(yield* store.get({ ...key, fqn: "UserSandbox" })).not.toHaveProperty("attr.motiveManaged")
        yield* destroy("user")
        expect(http.lists).toHaveLength(requests)
        expect(http.creates).toHaveLength(5)
        yield* destroy("stage-a")
        expect(http.changes.at(-1)).toBe("terminate sb-4")

        yield* applyStage("mounted", program(after, 120_000))
        const mounted = yield* applyStage("mounted", program(after, 120_000, 1, true))
        expect(mounted.plan.resources.DeskSandbox?.action).toBe("update")
        expect(http.changes.slice(-2)).toEqual(["terminate sb-6", "create sb-7"])
        // Remove the sandbox while retaining its protected auxiliary volume.
        yield* applyStage(
          "mounted",
          Effect.asVoid(Modal.Volume("DeskVolume", { name: "desk" }).pipe(Alchemy.RemovalPolicy.protect())),
        )
        expect(http.changes.at(-1)).toBe("terminate sb-7")
        return true
      }),
      (stack) => Effect.succeed(stack.output),
      state,
    )
    if (!recovered) throw new Error("Modal ignored an expired sandbox")
    expect([...http.live.keys()]).toEqual(["user"])
    expect(http.creates).toHaveLength(7)
    for (const request of http.lists) {
      expect(request.text(1)).toBe("ap-1")
      expect(request.numbers.get(4) ?? 0).toBe(0)
      expect(request.tags(5)).toEqual({
        ...owner,
        "motive::stage": expect.stringMatching(/^(stage-a|mounted)$/),
        "motive::fqn": expect.stringMatching(/^DeskSandbox2?$/),
      })
    }
    for (const [index, request] of http.creates.entries()) {
      const definition = modalMessage(request.all(2)[0]!)
      expect(request.text(1)).toBe("ap-1")
      expect(definition.text(3)).toBe("im-1")
      expect(definition.text(4)).toBe(index === 4 ? "st-DeskSandbox2" : "st-DeskSandbox")
      expect(definition.numbers.get(7)).toBe(index === 3 || index === 4 ? 180 : 120)
      expect(definition.text(30)).toBeUndefined()
      expect(definition.all(40)).toEqual([])
      expect(JSON.stringify(request.tags(4))).not.toMatch(/MODAL_SENTINEL|postgresql:/)
    }
    const mountedMount = modalMessage(modalMessage(http.creates[6]!.all(2)[0]!).all(13)[0]!)
    expect(mountedMount.text(1)).toBe("vo-1")
    expect(mountedMount.text(2)).toBe("/data")
  } finally {
    if (globalThis.fetch === http.fetch) vi.unstubAllGlobals()
  }
}, 120000)

function readTreeFiles(rootDir: string): string[] {
  if (!existsSync(rootDir)) return []
  const files: string[] = []
  for (const item of readdirSync(rootDir, { withFileTypes: true })) {
    const full = join(rootDir, item.name)
    if (item.isDirectory()) files.push(...readTreeFiles(full))
    else files.push(full)
  }
  return files
}

function unwrapAllRedacted(value: unknown): string {
  return JSON.stringify(value, function (this: Record<string, unknown>, key, current: unknown) {
    const raw = this[key]
    return Redacted.isRedacted(raw) ? Redacted.value(raw) : current
  })
}

const makeOrigin = (host: string, pass: string) => ({
  scheme: "postgresql" as const,
  host,
  port: 5432,
  database: "neondb",
  user: "neondb_owner",
  password: Redacted.make(pass),
})
const projectAttrs = (name: string, uri: string, pooled: string, pass: string, pooledPass: string) => ({
  projectId: "proj-" + name,
  projectName: name,
  region: "aws-us-east-1" as const,
  pgVersion: 18 as const,
  defaultBranchId: "br-main-" + name,
  defaultBranchName: "main",
  databaseName: "neondb",
  roleName: "neondb_owner",
  connectionUri: uri,
  pooledConnectionUri: pooled,
  origin: makeOrigin("ep-proj.us-east-1.aws.neon.tech", pass),
  pooledOrigin: makeOrigin("ep-proj-pooler.us-east-1.aws.neon.tech", pooledPass),
  historyRetentionSeconds: 86400,
  enableLogicalReplication: false,
  migrationsDir: undefined,
  migrationsTable: undefined,
  migrationsHashes: {},
  importHashes: {},
})
const branchAttrs = (
  projectId: string,
  name: string,
  branchDirectUri: string,
  branchPooledUri: string,
  directPass: string,
  pooledPass: string,
) => ({
  branchId: "br-" + name,
  branchName: name,
  projectId,
  parentBranchId: undefined,
  parentLsn: undefined,
  parentTimestamp: undefined,
  initSource: undefined,
  protected: false,
  default: false,
  expiresAt: undefined,
  databaseName: "neondb",
  roleName: "neondb_owner",
  connectionUri: branchDirectUri,
  pooledConnectionUri: branchPooledUri,
  origin: makeOrigin("ep-prod.us-east-1.aws.neon.tech", directPass),
  pooledOrigin: makeOrigin("ep-prod-pooler.us-east-1.aws.neon.tech", pooledPass),
  migrationsDir: undefined,
  migrationsTable: undefined,
  migrationsHashes: {},
  importHashes: {},
})

const pgAttrs = (name: string, region: string, directUri: string, pooledUri: string) => ({
  clusterId: "mpg-123",
  name,
  status: "ready",
  region,
  plan: "basic",
  orgSlug: "personal",
  disk: 10,
  postgisEnabled: false,
  engine: "postgres",
  replicas: 1,
  mpgdClusterId: "fly-mpg-123",
  connectionUri: directUri,
  pooledConnectionUri: pooledUri,
  migrationsDir: undefined,
  migrationsTable: undefined,
  migrationsHashes: {},
  importHashes: {},
})

function flyApplicationProviders(writtenSecrets: Record<string, string>) {
  const flyApp = Provider.succeed(Fly.App, {
    stables: ["appName"],
    read: () => Effect.undefined,
    reconcile: ({ news }) => {
      const appName = news?.name ?? "desk"
      return Effect.succeed({
        appId: "app-" + appName,
        appName,
        internalNumericId: undefined,
        network: undefined,
        status: "deployed",
        orgSlug: "personal",
        machineCount: 1,
        volumeCount: 0,
        url: "https://" + appName + ".fly.dev",
      })
    },
    delete: () => Effect.void,
  })
  const flyIp = Provider.succeed(Fly.IpAssignment, {
    read: () => Effect.undefined,
    reconcile: () =>
      Effect.succeed({
        appName: "desk",
        ip: "203.0.113.10",
        type: "shared_v4" as const,
        region: "global",
        serviceName: undefined,
        shared: true,
        network: undefined,
        createdAt: "2026-01-01T00:00:00Z",
      }),
    delete: () => Effect.void,
  })
  const flySecret = Provider.succeed(Fly.Secret, {
    stables: ["appName", "name", "createdAt"],
    read: () => Effect.undefined,
    reconcile: ({ id, news }) => {
      const secretName = news.name ?? id
      const plain = Redacted.isRedacted(news.value) ? Redacted.value(news.value) : news.value
      writtenSecrets[secretName] = plain
      return Effect.succeed({
        appName: "desk",
        name: secretName,
        digest: "sha256-digest",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        version: undefined,
      })
    },
    delete: () => Effect.void,
  })
  const flyService = Provider.succeed(Fly.Service, {
    read: () => Effect.undefined,
    reconcile: () =>
      Effect.succeed({
        appName: "desk",
        machineId: "m-1",
        machineIds: ["m-1"],
        name: "desk-1",
        region: "iad",
        regions: ["iad"],
        state: "started",
        url: "https://desk.fly.dev",
        endpoints: [],
        privateUrl: undefined,
        imageRef: undefined,
        count: 1,
        mounts: [],
        replicas: [],
        code: { hash: "sha256-bundle" },
      }),
    delete: () => Effect.void,
  })
  return Layer.mergeAll(Fly.providers(), flyApp, flyIp, flySecret, flyService)
}

it("checks host and sandbox topology at the offending argument on both supported compilers", () => {
  const cwd = mkdtempSync(join(import.meta.dirname, "../.topology-consumer-"))
  try {
    const valid = [
      'import { Config, Context, Layer, Redacted } from "effect"',
      'import * as Output from "alchemy/Output"',
      'import type { Providers as FlyProviders } from "@alchemy.run/fly"',
      ...["database", "aws", "cloudflare", "docker", "local", "fly", "neon", "sandbox"].map(
        (name) =>
          "import * as " +
          name[0]!.toUpperCase() +
          name.slice(1) +
          ' from "@radiantops/motive-alchemy/' +
          name +
          '"',
      ),
      'class Credentials extends Context.Service<Credentials, string>()("Credentials") {}',
      "declare const deferred: Output.Output<string | Redacted.Redacted<string>, Credentials>",
      "declare const replicas: number",
      "declare const vault: Sandbox.E2BVault",
      'const sqlite = Database.sqlite({ filename: "desk.db" })',
      "const ephemeral = Sandbox.ephemeralSqlite()",
      'const named = Object.assign(ephemeral, {label:"test"})',
      'const managed = Neon.postgres({projectName: "desk", pgVersion: 18})',
      'const pg = Database.fromUrl({url: Config.Redacted("PG_URL"), ssl: true})',
      "const external: Database.ExternalPostgresLayer<Credentials> = Database.fromUrl(deferred)",
      "const generic: Database.DatabaseLayer = pg",
      "const compatible: Database.DatabaseLayer<never, never> = ephemeral",
      "Local.host().pipe(Layer.provide(sqlite))",
      "Docker.host({replicas: 1}).pipe(Layer.provide(sqlite))",
      'Docker.host({replicas}).pipe(Layer.provide(Docker.postgres({volume: "pg"})))',
      'Aws.fargate({domain:"desk.example.org"}).pipe(Layer.provide(Aws.rds()))',
      "const fly = Fly.service().pipe(Layer.provide(Fly.postgres()))",
      "type Same<A, B> = [A, B] extends [B, A] ? (0 extends 1 & A ? false : true) : false",
      "const exactFly: Same<Layer.Services<typeof fly>, FlyProviders> = true",
      "const exactPostgres: Same<Layer.Services<ReturnType<typeof Fly.postgres>>, FlyProviders> = true",
      "Fly.service({ replicas: 2 }).pipe(Layer.provide(managed))",
      'Sandbox.e2b({database: external, ttl: 1000, replicas: 2, persistentVolume: "aux", vault})',
      'Sandbox.daytona({database: managed, ttl: 1000, replicas: 2, persistentVolume: "aux", vault})',
      'Sandbox.modal({database: pg, ttl: 1000, replicas, persistentVolume: "aux"})',
      "Sandbox.modal({database: ephemeral, ttl: 1000, replicas: 1})",
      "const sandbox = Sandbox.modal({database: external, ttl: 1000})",
      "declare const credential: Credentials",
      "const needsCredentials: Extract<Layer.Services<typeof sandbox>, Credentials> = credential",
    ]
    const invalid: Array<readonly [string, string]> = [
      ["Local.host({replicas: 2})", "replicas"],
      ["Docker.host({replicas: 2}).pipe(Layer.provide(sqlite))", "Layer.provide"],
      ["Docker.host({replicas}).pipe(Layer.provide(sqlite))", "Layer.provide"],
      ['Aws.fargate({domain:"desk.example.org"}).pipe(Layer.provide(sqlite))', "Layer.provide"],
      ["Fly.service().pipe(Layer.provide(sqlite))", "Layer.provide"],
      ["Sandbox.modal({database: sqlite, ttl: 1000})", "database"],
      ['Sandbox.modal({database:named,ttl: 1000,persistentVolume:"bad"})', "persistentVolume"],
      ["Sandbox.modal({database:named,ttl: 1000,replicas:2})", "replicas"],
      ["Sandbox.modal({database: Fly.postgres(), ttl: 1000})", "database"],
      ["Sandbox.modal({database: Aws.rds(), ttl: 1000})", "database"],
      ["Sandbox.e2b({database: pg, ttl: 1000})", "{database"],
      ["Sandbox.daytona({database: pg, ttl: 1000})", "{database"],
      ['Sandbox.e2b({database: pg, ttl: 1000, vault: {apiKey:"raw"}})', "apiKey"],
      ["Sandbox.modal({database: pg})", "{database"],
      ['Database.fromUrl("postgresql://unsealed")', '"postgresql'],
      ["const missing: Database.ExternalPostgresLayer = external", "missing"],
      ["Local.deploy", "deploy"],
      ["Docker.sqlite", "sqlite"],
      ["Neon.database", "database"],
      ["Cloudflare.gateway('Desk', {})", "{}"],
    ]
    for (const name of ["e2b", "daytona", "modal"]) {
      const call =
        "Sandbox." + name + "({ database: ephemeral, ttl: 1000, " + (name === "modal" ? "" : "vault, ")
      invalid.push(
        [call + 'persistentVolume: "bad" })', "persistentVolume"],
        [call + "replicas: 2 })", "replicas"],
      )
    }
    const expected = invalid.map(([line, token], i) => [valid.length + i + 1, line.indexOf(token) + 1])
    writeFileSync(
      join(cwd, "tsconfig.json"),
      JSON.stringify({
        extends: "../../../tsconfig.base.json",
        compilerOptions: { types: ["node"], skipLibCheck: true },
        files: ["consumer.ts"],
      }),
    )
    writeFileSync(join(cwd, "consumer.ts"), [...valid, ...invalid.map(([line]) => line)].join("\n") + "\n")
    for (const compiler of ["typescript", "typescript-ts6"]) {
      const run = spawnSync(
        process.execPath,
        [
          join(cwd, "../../../node_modules", compiler, "bin/tsc"),
          "--noEmit",
          "--pretty",
          "false",
          "-p",
          "tsconfig.json",
        ],
        { cwd, encoding: "utf8", timeout: 45000 },
      )
      if (run.error) throw run.error
      const text = run.stdout + run.stderr
      expect(run.status).toBe(compiler === "typescript" ? 1 : 2)
      const errors = text
        .split("\n")
        .filter((line) => line.includes("error TS"))
        .map((line) => /^consumer\.ts\((\d+),(\d+)\): error TS/.exec(line)?.slice(1).map(Number))
      expect({ compiler, errors }).toEqual({ compiler, errors: expected })
      expect(text).toContain("RequiresPostgres")
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}, 100_000)

const sqlite = Database.sqlite({ filename: "desk.db" })
const testHosts = Layer.mergeAll(
  Command.providers(),
  Docker.providers(),
  AWS.providers(),
  // Deliberately erase the multi-writer proof to exercise runtime validation.
  Layer.succeed(Database.MultiWriterDatabase, true),
).pipe(
  Layer.provideMerge(Fly.providers()),
  Layer.provideMerge(Neon.providers()),
  Layer.provideMerge(E2B.providers()),
  Layer.provideMerge(Daytona.providers()),
  Layer.provideMerge(Modal.providers()),
)

type TestHost = Motive.HostLayer<Layer.Success<typeof testHosts>>
function refuse(host: TestHost, expected: object, description = JSON.stringify(expected)) {
  return withStack(Motive.providers(testHosts), Effect.result(desk(host)), (stack) =>
    Effect.sync(() => {
      expect(Result.isFailure(stack.output), `Host accepted ${description}`).toBe(true)
      if (Result.isSuccess(stack.output)) return
      const error = stack.output.failure
      expect(error).toBeInstanceOf(Config.ConfigError)
      const domain = unwrapConfigError(error)
      expect(domain).toMatchObject(expected)
      expect(error.cause.cause).toBe(domain)
      expect(Object.keys(stack.resources)).toEqual([])
      expect(Object.keys(stack.actions)).toEqual([])
    }),
  )
}

const invalid = (field: string) => ({ _tag: "InvalidDeploymentConfigError", field })
const writer = { _tag: "UnsupportedReplicaTopologyError", replicas: 2, storage: "sqlite" }

it("rejects invalid databases and replica counts before a vendor resource exists", async () => {
  expect.hasAssertions()
  const extra: Local.LocalHostOptions = JSON.parse('{"replicas":2}')
  await refuse(Layer.provide(DockerTarget.host({ replicas: 2 }), sqlite), writer, "a second SQLite writer")
  await refuse(Local.host(extra).pipe(Layer.provide(sqlite)), writer)
  await refuse(Local.host(extra).pipe(Layer.provide(external)), invalid("replicas"))
  await refuse(Layer.provide(FlyTarget.service(), sqlite), invalid("database"))
  await refuse(Layer.provide(AwsTarget.fargate({ domain: "desk.example.org" }), sqlite), invalid("storage"))
  await refuse(
    DockerTarget.host().pipe(
      Layer.provide(DockerTarget.postgres({ volume: "desk", mountPath: "/var/lib/postgresql/data" })),
    ),
    {
      _tag: "PostgresVolumeMountError",
      image: "postgres:18.4",
      expectedMountPath: "/var/lib/postgresql",
    },
    "a PostgreSQL 18 data subdirectory",
  )
  await refuse(
    Local.host().pipe(Layer.provide(NeonTarget.postgres({ projectName: "" }))),
    invalid("projectName"),
  )
  await refuse(Local.host().pipe(Layer.provide(Database.fromUrl(Redacted.make("unsafe")))), invalid("url"))
  await refuse(
    Local.host().pipe(Layer.provide(Database.sqlite({ filename: ":memory:" }))),
    invalid("filename"),
  )
  await refuse(DockerTarget.host({ port: -1 }).pipe(Layer.provide(sqlite)), invalid("port"))
  await refuse(
    Local.host({ allowedOrigins: ["https://desk.example/path"] }).pipe(Layer.provide(sqlite)),
    invalid("allowedOrigins"),
  )
  await refuse(
    DockerTarget.host({ allowedOrigins: ["null"] }).pipe(Layer.provide(sqlite)),
    invalid("allowedOrigins"),
  )
  await refuse(
    FlyTarget.service({ allowedOrigins: ["ftp://desk.example"] }).pipe(Layer.provide(external)),
    invalid("allowedOrigins"),
  )
  await refuse(
    AwsTarget.fargate({ domain: "desk.example.org", allowedOrigins: ["https://desk.example/sub"] }).pipe(
      Layer.provide(external),
    ),
    invalid("allowedOrigins"),
  )
  await refuse(FlyTarget.service({ replicas: 0 }).pipe(Layer.provide(external)), invalid("replicas"))
  await refuse(
    FlyTarget.service().pipe(Layer.provide(FlyTarget.postgres({ volumeSizeGb: 0 }))),
    invalid("volumeSizeGb"),
  )
})

for (const kind of ["e2b", "daytona", "modal"] as const) {
  it(kind + " refuses erased SQLite volume and replica combinations before provisioning", async () => {
    expect.hasAssertions()
    const host = (overrides: object): TestHost => {
      // The base object is legal. A dynamic configuration can still introduce invalid keys.
      const options = { database: sqliteStorage, ttl: 1000, vault, ...overrides }
      return Sandbox[kind](options)
    }
    await refuse(
      host({ persistentVolume: "desk" }),
      invalid("persistentVolume"),
      "SQLite on a persistent volume",
    )
    await refuse(host({ replicas: 2 }), writer)
    await refuse(host({ database: sqlite }), invalid("database"))
    const forged = { filename: "desk.db", ephemeral: true }
    await refuse(host({ database: Database.sqlite(forged) }), invalid("database"))
    await refuse(host({ database: Sandbox.ephemeralSqlite(":memory:") }), invalid("filename"))
    await refuse(host({ database: FlyTarget.postgres() }), invalid("database"))
    for (const ttl of [undefined, "0 seconds", -1000, Number.NaN, Infinity, "-Infinity"])
      await refuse(host({ ttl }), invalid("ttl"))
    if (kind === "modal") {
      for (const ttl of ["25 hours", Duration.nanos(86_400_000_000_001n)])
        await refuse(host({ ttl }), invalid("ttl"))
    } else {
      const unsafeAdapter = {
        read: vault.read,
        write: vault.write,
        connect: vault.connect,
        apiKey: "VAULT_CANARY",
      }
      for (const bad of [
        undefined,
        "VAULT_CANARY",
        Redacted.make("VAULT_CANARY"),
        { read: vault.read, write: vault.write },
        { ...vault, apiKey: "VAULT_CANARY" },
        Sandbox.externalVault(unsafeAdapter),
      ])
        await refuse(host({ vault: bad }), invalid("vault"), "credentials without an external vault")
      if (kind === "e2b")
        await refuse(
          host({ vault: Sandbox.externalVault({ read: vault.read, write: vault.write }) }),
          invalid("vault"),
          "an E2B vault without a connector",
        )
    }
  })
}

for (const target of ["aws", "fly"] as const) {
  it(`uses explicit origins, then deployer origins, then the published HTTPS origin on ${target}`, async () => {
    const origins = (configured?: string, allowedOrigins?: readonly string[]) => {
      const options = allowedOrigins === undefined ? {} : { allowedOrigins }
      const host: TestHost =
        target === "aws"
          ? AwsTarget.fargate({
              ...options,
              domain: {
                name: "Desk.example.org",
                cert: "arn:aws:acm:us-east-1:123456789012:certificate/offline",
                dns: { type: "AWS.Route53", zone: "Z000000000000000" },
              },
              availabilityZones: ["us-east-1a", "us-east-1b"],
            }).pipe(Layer.provide(external))
          : FlyTarget.service({ ...options, appName: "desk" }).pipe(Layer.provide(external))
      const fixture = stackFixture(directory, messages, {
        ...deployer,
        ...(configured === undefined ? {} : { MOTIVE_ALLOWED_ORIGINS: configured }),
      })
      return fixture(Motive.providers(testHosts), Effect.result(desk(host)), ({ output, resources }) =>
        Effect.succeed(
          Result.isFailure(output)
            ? { error: unwrapConfigError(output.failure), resources: Object.keys(resources) }
            : resources.DeskService?.Props.env.MOTIVE_ALLOWED_ORIGINS,
        ),
      )
    }
    const published = target === "aws" ? "https://desk.example.org" : "https://desk.fly.dev"
    expect(await origins()).toBe(published)
    expect(await origins("https://a.example, https://b.example")).toBe(
      "https://a.example,https://b.example",
    )
    // The default ConfigProvider treats an empty environment value as absent.
    expect(await origins("")).toBe(published)
    expect(await origins("https://a.example/path")).toMatchObject({
      error: invalid("MOTIVE_ALLOWED_ORIGINS"),
      resources: [],
    })
    expect(await origins("https://a.example/path", ["https://app.example"])).toBe("https://app.example")
    expect(await origins("https://a.example", [])).toBe("")
  })
}

it("refuses a wrong limit of the deployer before it declares a server", async () => {
  const docker = DockerTarget.host()
  const alone = docker.pipe(Layer.provide(sqlite))
  const postgres = docker.pipe(Layer.provide(external))
  const local = Local.host({ command: "noop" })
  const gateway = Edge.gateway().pipe(Layer.provide(alone))
  const vendors = Layer.provideMerge(testHosts, Cloudflare.providers())
  const outcome = (name: string, value: string, host: Motive.HostLayer<Layer.Success<typeof vendors>>) =>
    stackFixture(directory, messages, { ...deployer, [name]: value })(
      Motive.providers(vendors),
      Effect.result(desk(host)),
      ({ output, resources }) =>
        Effect.succeed({
          error: Result.isFailure(output) ? output.failure : undefined,
          resources: Object.keys(resources),
        }),
    )
  const request = "MOTIVE_MAX_REQUEST_SIZE"
  const message = "MOTIVE_POSTGRES_MAX_MESSAGE_SIZE"
  for (const [name, host, value] of [
    [request, alone, "1000"],
    [request, alone, "1073741825"],
    [message, postgres, "1000"],
    [message, local.pipe(Layer.provide(external)), "1073741825"],
    // The servers would take this, but a Worker receives at most 32 MiB.
    [request, gateway, "33554433"],
  ] as const) {
    const { error, resources } = await outcome(name, value, host)
    expect(error && unwrapConfigError(error)).toMatchObject(invalid(name))
    expect(resources).toEqual([])
  }
  for (const [name, host] of [
    [request, alone],
    [request, gateway],
    [message, postgres],
  ] as const) {
    const { error, resources } = await outcome(name, "4MB", host)
    expect(error).toBeInstanceOf(Config.ConfigError)
    expect(error?.message).toContain(name)
    expect(resources).toEqual([])
  }
  // An empty variable counts as not set.
  for (const [name, value, host] of [
    [request, "", alone],
    [request, "33554432", gateway],
    [request, "1073741824", alone],
  ] as const)
    expect((await outcome(name, value, host)).resources).toContain("DeskApp")
})

it("rejects shared runner identity captures on every host", async () => {
  const hosts: TestHost[] = [
    Local.host({ command: "noop" }).pipe(Layer.provide(sqlite)),
    DockerTarget.host().pipe(Layer.provide(sqlite)),
    FlyTarget.service().pipe(Layer.provide(external)),
    Sandbox.modal({ database: sqliteStorage, ttl: 1000 }),
  ]
  for (const [i, key] of [
    "MOTIVE_RUNNER_HOST",
    "MOTIVE_RUNNER_PORT",
    "HOSTNAME",
    "FLY_PRIVATE_IP",
    "FLY_MACHINE_ID",
  ].entries()) {
    for (const host of [hosts[i % hosts.length]!, hosts[1]!]) {
      await withStack(Motive.providers(testHosts), Effect.result(desk(host, env.API_TOKEN, key)), (stack) =>
        Effect.sync(() => {
          expect(Result.isFailure(stack.output), `Accepted shared runner identity ${key}`).toBe(true)
          if (Result.isSuccess(stack.output)) return
          expect(unwrapConfigError(stack.output.failure)).toMatchObject(invalid("env"))
          checkRedaction(stack.resources)
        }),
      )
    }
  }
}, 90000)

/** Inspect the value handed to the backend, including transient creating /
 * replacing rows, before any optional state encryption. */
function guardedState<R = never>(backend?: Layer.Layer<State, never, R>) {
  const checkpoints: string[] = []
  const state = Layer.effect(
    State,
    Effect.map(State, (open) =>
      Effect.map(open, (store) => ({
        ...store,
        set(request) {
          const raw = unwrapAllRedacted(request)
          checkRedaction(raw)
          checkpoints.push(raw)
          return store.set(request)
        },
        setOutput(request) {
          checkRedaction(request)
          return store.setOutput(request)
        },
      })),
    ),
  ).pipe(Layer.provide(backend ?? Alchemy.inMemoryState()))
  return { state, checkpoints }
}

it("uses the E2B provider's real replacement rules, then connects from the vault after mounts attach", async () => {
  const created: E2B.SandboxProps[] = []
  const events: string[] = []
  const live = new Map<string, string>()
  const secrets = new Map<string, Redacted.Redacted<string>>()
  const apiKey = Redacted.make("VAULT_CANARY_API_KEY")
  const writes: Sandbox.SandboxSecret[] = []
  const started: string[] = []
  let failure: "InvalidPid" | "LaunchFailed" | undefined
  const vault = Sandbox.externalVault({
    read: (address) =>
      Effect.sync(() => {
        expect(address.provider).toBe("e2b")
        expect(address.fqn).toBe("DeskSandbox")
        if (address.kind === "apiKey") return apiKey
        const value = secrets.get(JSON.stringify(address))
        if (!value) throw new Error("Missing sandbox credential")
        return value
      }),
    write: (address, value) =>
      Effect.sync(() => {
        writes.push(address)
        secrets.set(JSON.stringify(address), value)
      }),
    connect: (access) =>
      Effect.sync(() => {
        const { sandboxId } = access
        expect(live.has(sandboxId)).toBe(true)
        expect(access.apiKey).toBe(apiKey)
        expect(Redacted.value(access.trafficAccessToken)).toBe("VAULT_CANARY_" + sandboxId)
        const files: string[] = []
        return {
          files: {
            exists: () => Effect.succeed(false),
            makeDir: () => Effect.void,
            write: (path, content) =>
              Effect.sync(() => {
                checkRedaction(Buffer.from(content).toString("utf8"))
                files.push(path)
              }),
          },
          start: (command) =>
            Effect.sync(() => {
              expect(command[0]).toBe("node")
              expect(files).toContain(command[1])
              expect(command[1]).toMatch(/\/server\.mjs$/)
              if (failure === "LaunchFailed") throw new Error("VAULT_CANARY_LAUNCH")
              if (failure === "InvalidPid") return { pid: -1 }
              events.push("start " + sandboxId)
              started.push(sandboxId)
              return { pid: started.length }
            }),
        } satisfies Sandbox.SandboxConnection
      }),
  })
  const { state, checkpoints } = guardedState()
  let connection = "NEON_CANARY_ONE"
  const project = () =>
    projectAttrs(
      "desk",
      "postgresql://motive:" + connection + "@neon.internal/app",
      "pooled",
      connection,
      "pooled",
    )
  const base = E2B.providers()
  const sandbox = Provider.effect(
    E2B.Sandbox,
    Effect.gen(function* () {
      const original = yield* findProviderByType<E2B.Sandbox>(E2B.Sandbox.Type)
      expect(typeof original.diff).toBe("function")
      return {
        ...original,
        read: ({ output }) => Effect.succeed(output),
        reconcile: ({ news }) =>
          Effect.sync(() => {
            expect(news.mounts).toMatchObject([{ path: "/data", volume: { name: "desk" } }])
            expect(news.network).toMatchObject({ allowPublicTraffic: false })
            expect(news.memory).toBe(false)
            expect(news.autoResume).toBe(false)
            if (!news.metadata?.motiveEnvRevision)
              throw new Error("E2B omitted the environment revision from sandbox metadata")
            created.push(news)
            const sandboxId = "sb-" + String(created.length)
            const runner = news.env?.MOTIVE_RUNNER_HOST
            if (!runner || [...live.values()].includes(runner))
              throw new Error("Overlapping runner identity")
            live.set(sandboxId, runner)
            events.push("mounted " + sandboxId)
            return {
              sandboxId,
              templateId: news.template.templateId,
              templateBuild: undefined,
              mounts: news.mounts ?? [],
              domain: "e2b.dev",
              trafficAccessToken: Redacted.make("VAULT_CANARY_" + sandboxId),
              metadata: news.metadata ?? {},
              cpuCount: 1,
              memoryMB: 512,
            }
          }),
        delete: ({ output }) =>
          Effect.sync(() => {
            events.push("delete " + output.sandboxId)
            live.delete(output.sandboxId)
          }),
      } satisfies Provider.ProviderService<E2B.Sandbox>
    }),
  ).pipe(Layer.provideMerge(base))
  const providers = Motive.providers(
    Layer.mergeAll(
      Neon.providers(),
      state,
      Provider.succeed(Neon.Project, {
        read: ({ output }) => Effect.succeed(output && project()),
        reconcile: () => Effect.succeed(project()),
        lookup: () => Effect.succeed(project()),
        delete: () => Effect.void,
      }),
      Provider.succeed(E2B.Volume, {
        read: ({ output }) => Effect.succeed(output),
        reconcile: () => Effect.succeed({ volumeId: "vol-1", name: "desk" }),
        delete: () => Effect.void,
      }),
    ).pipe(Layer.provideMerge(sandbox)),
  )
  const apply = (token: string, managed = false) =>
    applyStage(
      managed ? "neon" : "external",
      desk(
        Sandbox.e2b({
          template: "existing-node",
          ttl: "2 minutes",
          persistentVolume: "desk",
          vault,
          database: managed ? NeonTarget.postgres({ projectName: "desk" }) : external,
        }),
        token,
      ),
    )
  await withStack(
    providers,
    Effect.gen(function* () {
      const initial = yield* apply("E2B_SENTINEL_BEFORE")
      const rotated = yield* apply("E2B_SENTINEL_AFTER")
      const unchanged = yield* apply("E2B_SENTINEL_AFTER")
      const managed = yield* apply("E2B_SENTINEL_AFTER", true)
      connection = "NEON_CANARY_TWO"
      const changed = yield* apply("E2B_SENTINEL_AFTER", true)
      const stable = yield* apply("E2B_SENTINEL_AFTER", true)
      for (const { plan, output } of [initial, rotated, unchanged, managed, changed, stable]) {
        expect(Object.values(plan.resources).some((node) => node.resource.Type === E2B.ApiKey.Type)).toBe(
          false,
        )
        checkRedaction([plan, output])
        expect(output.capabilities.protectedResources).toContain("DeskVolume")
        expect(plan.resources.DeskVolume?.resource.RemovalPolicy).toBe("protect")
      }
      expect(initial.plan.resources.DeskSandbox?.action).toBe("create")
      for (const { plan } of [rotated, changed]) {
        expect(plan.resources.DeskSandbox?.action).toBe("replace")
        expect(plan.actions.DeskSandboxStart?.action).toBe("run")
      }
      for (const { plan } of [unchanged, stable]) {
        expect(plan.resources.DeskSandbox?.action).toBe("noop")
        expect(plan.actions.DeskSandboxStart?.action).toBe("noop")
      }
    }),
    () => Effect.void,
    state,
  )
  expect(checkpoints.length).toBeGreaterThan(10)
  expect(checkpoints.some((row) => row.includes("motive:secret:v1:"))).toBe(true)
  expect(created).toHaveLength(4)
  expect(new Set(created.map((box) => box.env?.MOTIVE_RUNNER_HOST)).size).toBe(4)
  expect(new Set(created.map((box) => box.metadata?.motiveEnvRevision)).size).toBe(4)
  expect(new Set(created.map((box) => box.metadata?.motiveProgram)).size).toBe(1)
  expect(created[0]?.env?.API_TOKEN).toBe(packEnvValue(Redacted.make("E2B_SENTINEL_BEFORE")))
  expect(created[1]?.env?.API_TOKEN).toBe(packEnvValue(Redacted.make("E2B_SENTINEL_AFTER")))
  expect(created[2]?.env?.DATABASE_URL).toContain("NEON_CANARY_ONE")
  expect(created[3]?.env?.DATABASE_URL).toContain("NEON_CANARY_TWO")
  for (const [i, box] of created.entries()) {
    expect(box.metadata?.motiveEnvRevision).toMatch(/^[0-9a-f]{64}$/)
    expect(box.env?.MOTIVE_RUNNER_HOST).toMatch(/^desk-sandbox-1-[0-9a-f]{12}$/)
    expect(writes[i]).toEqual({
      stack: "Motive",
      stage: i < 2 ? "external" : "neon",
      fqn: "DeskSandbox",
      provider: "e2b",
      sandboxId: "sb-" + String(i + 1),
      kind: "trafficAccessToken",
    })
  }
  expect(started).toEqual(["sb-1", "sb-2", "sb-3", "sb-4"])
  expect(events.indexOf("delete sb-1")).toBeGreaterThan(events.indexOf("mounted sb-2"))
  expect(events.indexOf("delete sb-3")).toBeGreaterThan(events.indexOf("mounted sb-4"))

  await withStack(
    providers,
    Effect.gen(function* () {
      for (const reason of ["LaunchFailed", "InvalidPid"] as const) {
        failure = reason
        const exit = yield* Effect.exit(apply("E2B_SENTINEL_" + reason))
        if (Exit.isSuccess(exit)) throw new Error("Sandbox startup should have failed")
        const error = Cause.squash(exit.cause)
        expect(error).toMatchObject({ _tag: "SandboxStartError", reason })
        checkRedaction([Cause.pretty(exit.cause), error])
      }
    }),
    () => Effect.void,
    state,
  )
}, 90000)

it("blocks E2B.ApiKey creation before the vendor can mint an unrecoverable secret", async () => {
  const mint = vi.fn<Provider.ProviderService<E2B.ApiKey>["reconcile"]>(() =>
    Effect.succeed({ apiKeyId: "key", name: "name", key: Redacted.make("VAULT_CANARY"), mask: "****" }),
  )
  const vendor = Provider.succeed(E2B.ApiKey, {
    read: () =>
      Effect.succeed(
        Unowned({ apiKeyId: "key", name: "name", key: Redacted.make("VAULT_CANARY"), mask: "****" }),
      ),
    reconcile: mint,
    delete: () => Effect.void,
  })
  await withStack(
    Motive.providers(vendor),
    Effect.gen(function* () {
      const provider = yield* findProviderByType<E2B.ApiKey>(E2B.ApiKey.Type)
      const input = {
        id: "Other",
        fqn: "Other",
        instanceId: "v1",
        session: noopSession,
        bindings: [],
        olds: undefined,
        output: undefined,
        news: {},
      }
      const attrs = yield* provider.read!({ ...input, olds: {} })
      expect(Unowned.is(attrs)).toBe(true)
      expect(attrs).not.toHaveProperty("key")
      expect(attrs).not.toHaveProperty("mask")
      const exit = yield* Effect.exit(provider.reconcile(input))
      if (Exit.isSuccess(exit)) throw new Error("Minted an E2B API key")
      expect(Cause.pretty(exit.cause)).toContain("external vault")
    }),
    () => Effect.void,
  )
  expect(mint).not.toHaveBeenCalled()
})

it("rounds Daytona TTL up and keeps private preview credentials and the process environment outside state", async () => {
  const { state, checkpoints } = guardedState()
  const writes: Array<[Sandbox.SandboxSecret, string]> = []
  const vault = Sandbox.externalVault({
    read: () => Effect.die("Unexpected preview read"),
    write: (address, value) =>
      Effect.sync(() => {
        writes.push([address, Redacted.value(value)])
      }),
  })
  const box = {
    sandboxId: "db-1",
    name: "desk",
    organizationId: "org",
    snapshot: undefined,
    state: "started" as const,
    target: "us",
    cpu: 1,
    memory: 1,
    disk: 1,
    gpu: 0,
    sandboxClass: undefined,
    autoDestroyAt: undefined,
    linkedSandboxId: undefined,
    labels: {},
    public: false,
    toolboxProxyUrl: "https://tools.example.org",
    url: "https://private.example.org/?access_token=DAYTONA_SENTINEL",
    previewToken: Redacted.make("DAYTONA_SENTINEL_TOKEN"),
    program: {
      port: 3000,
      sessionId: "session",
      commandId: "command",
      codeHash: "bundle",
      envHash: "env",
      previewToken: "DAYTONA_SENTINEL",
    },
    derivedSnapshot: undefined,
  }
  const providers = Layer.mergeAll(
    Daytona.providers(),
    state,
    Provider.succeed(Daytona.Sandbox, {
      read: ({ output }) => Effect.succeed(output && box),
      reconcile: ({ news }) =>
        Effect.sync(() => {
          expect(news.ttl).toBe(60000)
          expect(news.public).toBe(false)
          expect(news.env?.MOTIVE_SQLITE_PATH).toBe("relative.db")
          expect(news.env?.API_TOKEN).toEqual(Redacted.make(packEnvValue(Redacted.make(env.API_TOKEN))))
          return box
        }),
      delete: () => Effect.void,
    }),
  )
  await withStack(
    Motive.providers(providers),
    Effect.gen(function* () {
      const program = desk(
        Sandbox.daytona({
          database: Sandbox.ephemeralSqlite("relative.db"),
          vault,
          ttl: Duration.nanos(1n),
        }),
      )
      const { plan, output } = yield* applyStage("private", program)
      checkRedaction([plan, output])
      expect(output.capabilities.persistence).toBe("ephemeral-sandbox")
      expect(output.url).toBe("http://127.0.0.1:3000")
      const store = yield* yield* State
      const saved = yield* store.get({ stack: "Motive", stage: "private", fqn: "DeskSandbox" })
      expect(saved).not.toHaveProperty("attr.url")
      expect(saved).not.toHaveProperty("attr.previewToken")
      expect(saved).not.toHaveProperty("attr.program.previewToken")
      expect(saved).toHaveProperty("attr.program.commandId", "command")
      const unchanged = yield* applyStage("private", program)
      expect(unchanged.plan.resources.DeskSandbox?.action).toBe("noop")
      checkRedaction([saved, unchanged])
    }),
    () => Effect.void,
    state,
  )
  expect(checkpoints.length).toBeGreaterThan(2)
  expect(writes.map(([address, value]) => [address.kind, value])).toEqual([
    ["previewUrl", box.url],
    ["previewToken", "DAYTONA_SENTINEL_TOKEN"],
  ])
  expect(writes[0]?.[0]).toMatchObject({
    stack: "Motive",
    stage: "private",
    provider: "daytona",
    fqn: "DeskSandbox",
    sandboxId: "db-1",
  })
})

function managedProviders() {
  const written: Record<string, string> = {}
  let generation = 1
  let mismatch = false
  let unowned = false
  let unavailable = false
  const lookups: string[] = []
  const uri = (kind: string, stage: string) =>
    "postgresql://motive:NEON_CANARY_" +
    kind +
    "_" +
    stage +
    "_" +
    String(generation) +
    "@server.internal/app"
  const unsafe = "NEON_CANARY_POOLED"
  const attrs = (stage: string) => ({
    project: {
      ...projectAttrs("desk", uri("project", stage), uri("pool", stage), "NEON_CANARY_PROJECT", unsafe),
      debug: { unsafe },
    },
    branch: {
      ...branchAttrs(
        "proj-desk",
        "preview",
        uri("branch", stage),
        uri("pool", stage),
        "NEON_CANARY_BRANCH",
        unsafe,
      ),
      debug: { unsafe },
    },
    postgres: { ...pgAttrs("db", "iad", uri("fly", stage), uri("pool", stage)), debug: { unsafe } },
  })
  const lookup = (kind: "project" | "branch" | "postgres") =>
    Effect.gen(function* () {
      const stage = yield* Alchemy.Stage
      lookups.push(stage + "/" + kind)
      if (unavailable) return yield* Effect.die(new Error("NEON_CANARY_LOOKUP"))
      const values = attrs(stage)
      if (unowned)
        return {
          project: Unowned(values.project),
          branch: Unowned(values.branch),
          postgres: Unowned(values.postgres),
        }
      if (!mismatch) return values
      return {
        project: { ...values.project, projectId: "replaced-project" },
        branch: { ...values.branch, branchId: "replaced-branch" },
        postgres: { ...values.postgres, clusterId: "replaced-postgres" },
      }
    })
  const providers = Layer.mergeAll(
    Provider.succeed(Neon.Project, {
      stables: ["projectId", "defaultBranchId"],
      read: () => Effect.undefined,
      reconcile: () => Effect.map(Alchemy.Stage, (stage) => attrs(stage).project),
      lookup: () => Effect.map(lookup("project"), (value) => value.project),
      delete: () => Effect.void,
    }),
    Provider.succeed(Neon.Branch, {
      stables: ["branchId", "projectId"],
      read: () => Effect.undefined,
      reconcile: () => Effect.map(Alchemy.Stage, (stage) => attrs(stage).branch),
      lookup: () => Effect.map(lookup("branch"), (value) => value.branch),
      delete: () => Effect.void,
    }),
    Provider.succeed(Fly.Postgres, {
      stables: ["clusterId", "name"],
      read: () => Effect.undefined,
      reconcile: () => Effect.map(Alchemy.Stage, (stage) => attrs(stage).postgres),
      lookup: () => Effect.map(lookup("postgres"), (value) => value.postgres),
      delete: () => Effect.void,
    }),
  ).pipe(Layer.provideMerge(Neon.providers()), Layer.provideMerge(flyApplicationProviders(written)))
  return {
    providers,
    lookups,
    written,
    uri,
    rotate: () => generation++,
    replace: () => {
      mismatch = true
    },
    outage: () => {
      unavailable = true
    },
    disown: () => {
      unowned = true
    },
  }
}

for (const { name, database, ids, source, storage } of [
  {
    name: "Neon",
    database: neon,
    ids: ["DeskNeonProject", "DeskNeonBranch"],
    source: "branch",
    storage: "neon",
  },
  {
    name: "Fly Postgres",
    database: FlyTarget.postgres({ appName: "db" }),
    ids: ["DeskPostgres"],
    source: "fly",
    storage: "postgres",
  },
] as const) {
  for (const encrypted of [false, true]) {
    it(
      "keeps " +
        name +
        " credentials out of " +
        (encrypted ? "encrypted" : "plain") +
        " local state and every checkpoint",
      async () => {
        const root = mkdtempSync(join(directory, "state-proof-"))
        const fixture = stackFixture(root, messages, { CI: "true" })
        const { state, checkpoints } = guardedState(encrypted ? encryptedState() : Alchemy.localState())
        const db = managedProviders()
        const storageLayer: Database.PostgresDatabaseLayer<Fly.Providers | Neon.Providers> = database
        const program = (token: string) =>
          desk(FlyTarget.service({ replicas: 2 }).pipe(Layer.provide(storageLayer)), token)
        const before = "FLY_SECRET_CANARY_BEFORE"
        const after = "FLY_SECRET_CANARY_AFTER"
        const apply = (token: string) =>
          fixture(
            Motive.providers(db.providers),
            program(token),
            (stack) =>
              Effect.gen(function* () {
                const plan = yield* Alchemy.Plan.make(stack)
                const output = yield* Alchemy.apply(plan)
                const store = yield* yield* State
                const key = { stack: stack.name, stage: stack.stage }
                const rows = yield* Effect.forEach(yield* store.list(key), (fqn) =>
                  store.get({ ...key, fqn }),
                )
                checkRedaction([rows, plan, output, stack.bindings, messages])
                for (const fqn of ids) {
                  const saved = yield* store.get({ ...key, fqn })
                  for (const field of [
                    "connectionUri",
                    "pooledConnectionUri",
                    "origin",
                    "pooledOrigin",
                    "debug",
                  ])
                    expect(saved).not.toHaveProperty("attr." + field)
                }
                const secret = yield* store.get({ ...key, fqn: "DeskSecret_API_TOKEN" })
                const service = yield* store.get({ ...key, fqn: "DeskService" })
                expect(unwrapAllRedacted(secret)).toContain("motive:secret:v1:")
                const revision =
                  service && "props" in service ? service.props.env.MOTIVE_SECRETS_VERSION : undefined
                expect(revision).toContain("API_TOKEN=/motive:secret:v1:")
                const origins =
                  service && "props" in service ? service.props.env.MOTIVE_ALLOWED_ORIGINS : undefined
                expect(origins).toMatch(/^https:\/\/[a-z0-9-]+\.fly\.dev$/)
                return { plan, output, revision }
              }),
            state,
          )
        const first = await apply(before)
        expect(first.output.capabilities).toMatchObject({ target: "fly", storage, protectedResources: ids })
        expect(db.written.DATABASE_URL).toBe(db.uri(source, "test"))
        expect(db.written.API_TOKEN).toBe(packEnvValue(Redacted.make(before)))
        const unchanged = await apply(before)
        expect(unchanged.plan.resources.DeskService?.action).toBe("noop")
        expect(unchanged.plan.resources.DeskSecret_DATABASE_URL?.action).toBe("noop")
        expect(unchanged.revision).toBe(first.revision)
        expect(db.lookups).toContain(storage === "neon" ? "test/branch" : "test/postgres")
        const rotated = await apply(after)
        expect(rotated.plan.resources.DeskService?.action).toBe("update")
        expect(rotated.plan.resources.DeskSecret_API_TOKEN?.action).toBe("update")
        expect(rotated.revision).not.toBe(first.revision)
        expect(db.written.API_TOKEN).toBe(packEnvValue(Redacted.make(after)))
        db.rotate()
        const changed = await apply(after)
        expect(changed.plan.resources.DeskSecret_DATABASE_URL?.action).toBe("update")
        expect(changed.revision).not.toBe(rotated.revision)
        expect(db.written.DATABASE_URL).toBe(db.uri(source, "test"))
        const files = readTreeFiles(join(root, "state"))
        expect(files.length).toBeGreaterThan(6)
        for (const file of files) checkRedaction(readFileSync(file, "utf8"))
        expect(checkpoints.length).toBeGreaterThan(files.length)
      },
      90000,
    )
  }
}

it("isolates direct Neon and Fly credentials by stack, stage, FQN and physical id across provider reuse", async () => {
  const db = managedProviders()
  const { state } = guardedState()
  const cases: ReadonlyArray<
    readonly [string, string, Database.PostgresDatabaseLayer<Fly.Providers | Neon.Providers>]
  > = [
    ["postgres", "fly", FlyTarget.postgres({ appName: "db" })],
    ["project", "project", NeonTarget.postgres({ projectName: "desk" })],
    ["branch", "branch", neon],
  ] as const
  await withStack(
    Motive.providers(Layer.merge(db.providers, state)),
    Effect.gen(function* () {
      for (const [name, kind, database] of cases) {
        const host = FlyTarget.service().pipe(Layer.provide(database))
        const stages = [name + "-one", name + "-two"]
        const markers = new Set<string>()
        for (const stage of stages) {
          const { plan } = yield* applyStage(stage, desk(host))
          checkRedaction(plan)
          expect(db.written.DATABASE_URL).toBe(db.uri(kind, stage))
          const row = yield* (yield* yield* State).get({
            stack: "Motive",
            stage,
            fqn: "DeskSecret_API_TOKEN",
          })
          const marker = unwrapAllRedacted(row).match(/motive:secret:v1:[a-f0-9]{64}/)?.[0]
          if (!marker) throw new Error("Missing stage-specific marker")
          markers.add(marker)
        }
        expect(markers.size).toBe(2)
        for (const stage of stages) {
          const { plan } = yield* applyStage(stage, desk(host))
          expect(
            plan.resources.DeskSecret_DATABASE_URL?.action,
            `${kind === "fly" ? "Fly" : "Neon"} reused a credential from another stage`,
          ).toBe("noop")
          expect(db.lookups).toContain(stage + "/" + name)
        }
      }
      for (const [change, reason] of [
        [db.replace, "Replaced"],
        [db.disown, "Unowned"],
        [db.outage, "LookupFailed"],
      ] as const) {
        change()
        for (const [name, , database] of cases) {
          const host = FlyTarget.service().pipe(Layer.provide(database))
          const exit = yield* Effect.exit(applyStage(name + "-one", desk(host)))
          if (Exit.isSuccess(exit))
            throw new Error("A replacement database supplied credentials to the old generation")
          expect(Cause.pretty(exit.cause)).toContain("Unable to resolve direct PostgreSQL connection URI")
          expect(Cause.pretty(exit.cause)).toContain(reason)
          checkRedaction(Cause.pretty(exit.cause))
          checkRedaction(exit.cause)
        }
      }
    }),
    () => Effect.void,
    state,
  )
}, 90000)

it("hydrates only transient Command.Dev writes in live and local mode and retains Unowned", async () => {
  const modes = ["live", "local"] as const
  const writes: { mode: string; news: Command.DevProps }[] = []
  const reads: Command.DevProps[] = []
  const reply = Unowned({ url: "http://localhost:4000", debug: Redacted.make(env.API_TOKEN) })
  const variant = (mode: "live" | "local"): Provider.ProviderService<Command.Dev> => {
    const write = ({ news }: { news: Command.DevProps }) =>
      Effect.sync(() => {
        writes.push({ mode, news })
        return reply
      })
    const handler: Provider.ProviderService<Command.Dev> = {
      mode,
      stables: ["url"],
      list: () => Effect.succeed([]),
      read: ({ olds }) =>
        Effect.sync(() => {
          reads.push(olds)
          return reply
        }),
      observe: () => Effect.succeed(reply),
      precreate: write,
      reconcile: write,
      delete: () => Effect.void,
    }
    return Object.freeze(handler)
  }
  const live = variant("live")
  const local = variant("local")
  const vendor = Provider.succeed(
    Command.Dev,
    Object.freeze({
      ...live,
      modes: Object.freeze({
        live: Effect.succeed(live),
        local: Effect.succeed(local),
      }),
    }),
  )
  const id = "DeskApp"
  const slot = sealSlot(Command.Dev.Type, id, "API_TOKEN", Output.literal(env.API_TOKEN))
  await withStack(Motive.providers(vendor), slot, ({ output }) =>
    Effect.gen(function* () {
      const revision = output.revision
      if (typeof revision !== "string") throw new Error("Missing literal marker")
      const news = Object.freeze({
        command: "node server.mjs",
        env: Object.freeze({ API_TOKEN: revision, PORT: "4000" }),
      })
      for (const mode of modes) {
        const original = mode === "live" ? live : local
        const provider = yield* findProviderByType<Command.Dev>(Command.Dev.Type, mode)
        expect(provider).not.toBe(original)
        expect(provider.mode).toBe(mode)
        expect(provider.stables).toEqual(["url"])
        const input = {
          id,
          fqn: id,
          instanceId: "one",
          session: noopSession,
          bindings: [],
          output: undefined,
          olds: undefined,
          news,
        }
        const attrs = [
          yield* provider.precreate!(input),
          yield* provider.reconcile(input),
          yield* provider.read!({ ...input, olds: news }),
          yield* provider.observe!(input),
        ]
        expect(reads.at(-1)).toBe(news)
        for (const row of attrs) {
          expect(Unowned.is(row)).toBe(true)
          expect(row).toEqual({ url: reply.url })
        }
        checkRedaction([attrs, input])
        const updates = writes.filter((row) => row.mode === mode)
        expect(updates).toHaveLength(2)
        for (const row of updates) {
          expect(row.news).not.toBe(news)
          expect(row.news.env).not.toBe(news.env)
          expect(row.news.env?.API_TOKEN).toEqual(Redacted.make(env.API_TOKEN))
          expect(row.news.env?.PORT).toBe("4000")
        }
        expect(news.env.API_TOKEN).toMatch(sealed)
        const other = { command: "other", env: { PUBLIC: "other" } }
        const result = yield* provider.reconcile({ ...input, id: "User", fqn: "User", news: other })
        expect(writes.at(-1)?.news).toBe(other)
        expect(result).toBe(reply)
      }
    }),
  )
})

it("retains a deferred URL's service and evaluates it only after the host is built", async () => {
  class Credentials extends Context.Service<Credentials, Redacted.Redacted<string>>()("test/Credentials") {}
  const use = vi.fn<() => void>()
  const source = Output.fromEffect(
    Effect.gen(function* () {
      use()
      return yield* Credentials
    }),
  )
  const database = Database.fromUrl({ url: source, ssl: true })
  const program = desk(Local.host({ command: "noop" }).pipe(Layer.provide(database))).pipe(
    Effect.provideService(Credentials, Redacted.make(externalUrl)),
  )
  const seen: Command.DevProps[] = []
  const vendor = Provider.succeed(Command.Dev, {
    read: () => Effect.undefined,
    reconcile: ({ news }) =>
      Effect.sync(() => {
        seen.push(news)
        return { url: undefined, debug: news.env }
      }),
    delete: () => Effect.void,
  })
  const { state, checkpoints } = guardedState()
  expect(use).not.toHaveBeenCalled()
  await withStack(
    Motive.providers(vendor),
    program,
    (stack) =>
      Effect.gen(function* () {
        expect(use).not.toHaveBeenCalled()
        checkRedaction([stack.bindings, stack.resources.DeskApp?.Props])
        const plan = yield* Alchemy.Plan.make(stack)
        const output = yield* Alchemy.apply(plan)
        checkRedaction([plan, output, checkpoints])
      }),
    state,
  )
  expect(use).toHaveBeenCalled()
  expect(seen).toHaveLength(1)
  expect(seen[0]?.env?.DATABASE_URL).toEqual(Redacted.make(externalUrl + "?sslmode=require"))
  expect(seen[0]?.env?.API_TOKEN).toEqual(Redacted.make(packEnvValue(Redacted.make(env.API_TOKEN))))
})
