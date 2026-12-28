import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { PlatformServices } from "alchemy/Util/PlatformServices"
import { PgClient } from "@effect/sql-pg"
import * as App from "@radiantops/motive-alchemy"
import * as Node from "@radiantops/motive-alchemy/node"
import { State, Statechart } from "@radiantops/motive"
import { ConfigProvider, Effect, Layer, Redacted, Schedule } from "effect"
import { SqlClient } from "effect/sql"
import { expect, it } from "vitest"
import { pgConfig, postgres } from "../../motive-storage/test/backend.js"
import { nodeBundle } from "../src/internal/nodeBundle.js"
import { serviceEntry } from "../src/internal/entryBootstrap.js"
import { AlchemyContext } from "alchemy/AlchemyContext"
import { availablePort, checkStartup } from "./startup.js"

class Live extends State.Atomic<Live>()("Live") {}
const chart = Statechart.make(Live)
const example = { name: "startup", registrations: chart.toLayer(), rpc: [] }
const configure = (values: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(values))

it.each(["command", "E2B bundle"])(
  "boots the generated %s with isolated SQLite despite an ambient database URL",
  async (mode) => {
    const directory = await mkdtemp(join(tmpdir(), "motive-boot-"))
    const database = join(directory, "boot.sqlite")
    const secrets = join(directory, "env.json")
    const token = "motive-token-" + randomUUID()
    const port = await availablePort()
    await writeFile(secrets, JSON.stringify({ API_TOKEN: token }), { mode: 0o600 })
    const args: string[] = []
    const entry = fileURLToPath(new URL("./fixtures/server.ts", import.meta.url))
    if (mode === "E2B bundle") {
      const bundle = await Effect.runPromise(nodeBundle(entry).pipe(Effect.provide(PlatformServices)))
      assert.deepEqual(
        bundle.files.map((file) => file.path),
        ["server.mjs"],
      )
      const path = join(directory, "server.mjs")
      await writeFile(path, bundle.files[0].content)
      args.push(path)
    } else {
      const generated = await Effect.runPromise(
        serviceEntry(entry).pipe(
          Effect.provideService(AlchemyContext, { dev: false, adopt: false, dotAlchemy: directory }),
          Effect.provide(PlatformServices),
        ),
      )
      args.push(generated.path)
    }
    const child = spawn(process.execPath, args, {
      cwd: new URL("../", import.meta.url),
      env: {
        HOST: "127.0.0.1",
        PORT: String(port),
        ALCHEMY_STACK_NAME: "Desk",
        ALCHEMY_STAGE: "startup",
        MOTIVE_STORAGE_KIND: "sqlite",
        MOTIVE_SQLITE_PATH: database,
        MOTIVE_STORAGE_PREFIX: "desk_store",
        MOTIVE_CLUSTER_PREFIX: "desk_bus",
        MOTIVE_RPC_PATH: "/desk/rpc",
        MOTIVE_WORKBENCH_PATH: "/unconfigured",
        DATABASE_URL: "poison",
        DATABASE_URL_FILE: join(directory, "missing"),
        MOTIVE_SECRETS_FILE: secrets,
      },
      stdio: ["ignore", "pipe", "pipe"],
    })
    const stopped = once(child, "exit")
    let logs = ""
    child.stderr.on("data", (chunk) => {
      logs += String(chunk)
    })
    child.stdout.on("data", (chunk) => {
      logs += String(chunk)
    })
    try {
      await Promise.race([
        checkStartup(port),
        stopped.then(() => {
          throw new Error("Bootstrap stopped early: " + logs.replaceAll(token, "<redacted>"))
        }),
      ])
      const db = new DatabaseSync(database, { readOnly: true })
      try {
        const tables = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table'")
          .all()
          .map((row) => row.name)
        expect(tables).toContain("desk_store_heads")
        expect(tables).toContain("desk_bus_runners")
        expect(tables).not.toContain("statechart_heads")
        expect(tables).not.toContain("cluster_runners")
      } finally {
        db.close()
      }
    } finally {
      child.kill("SIGTERM")
      await stopped
      await rm(directory, { recursive: true, force: true })
    }
    expect(logs.includes(token)).toBe(false)
  },
  60_000,
)

it("rejects unreadable or malformed secret files without partial installation or disclosure", async () => {
  const directory = await mkdtemp(join(tmpdir(), "motive-secrets-"))
  const file = join(directory, "env.json")
  const sentinel = randomUUID()
  const key = "MOTIVE_TEST_" + randomUUID().replaceAll("-", "")
  try {
    for (const data of [
      undefined,
      "{" + sentinel,
      JSON.stringify({ [key]: sentinel, "bad-key": "no" }),
      JSON.stringify({ [key]: sentinel, BAD: 123 }),
    ]) {
      if (data !== undefined) await writeFile(file, data, { mode: 0o600 })
      const error = await Effect.runPromise(
        Node.loadSecrets.pipe(configure({ MOTIVE_SECRETS_FILE: file }), Effect.flip),
      )
      expect(error).toMatchObject({ _tag: "InvalidDeploymentConfigError", field: "MOTIVE_SECRETS_FILE" })
      expect(JSON.stringify(error).includes(sentinel)).toBe(false)
      expect(process.env[key]).toBeUndefined()
    }
  } finally {
    delete process.env[key]
    await rm(directory, { recursive: true, force: true })
  }
})

it("uses configured probe and workbench paths only for an explicitly authorized workbench", async () => {
  const app = App.make({
    ...example,
    workbench: App.workbench({ charts: [chart], authorize: () => Effect.void }),
  })
  await Effect.runPromise(
    Effect.gen(function* () {
      const server = yield* Node.serve(app)
      expect(server.host).toBe("127.0.0.1")
      expect(server.readyUrl).toBe(server.url + "/ready")
      expect(server.healthUrl).toBe(server.url + "/alive")
      expect(server.workbenchUrl).toBe(server.url + "/board")
      for (const path of ["/ready", "/alive", "/board"]) {
        const response = yield* Effect.promise(() => fetch(server.url + path))
        expect(response.status).toBe(200)
        yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve())
      }
    }).pipe(
      Effect.scoped,
      configure({
        HOST: "127.0.0.1",
        PORT: "0",
        MOTIVE_HEALTH_PATH: "/alive",
        MOTIVE_READY_PATH: "/ready",
        MOTIVE_WORKBENCH_PATH: "/board",
        MOTIVE_SQLITE_PATH: ":memory:",
      }),
    ),
  )
})

it("prefers explicit options even over malformed environment values", async () => {
  const app = App.make(example)
  const server = await Effect.runPromise(
    Node.serve(app, {
      host: "127.0.0.1",
      port: 0,
      runnerHost: "runner",
      runnerPort: 8081,
      rpcPath: "/explicit",
      storage: { kind: "sqlite", sqlitePath: ":memory:", storagePrefix: "store", clusterPrefix: "bus" },
    }).pipe(
      Effect.scoped,
      configure({
        HOST: "bad host",
        PORT: "99999",
        MOTIVE_RUNNER_HOST: "bad runner",
        MOTIVE_RUNNER_PORT: "-3",
        MOTIVE_STORAGE_KIND: "postgres",
        DATABASE_URL: "poison",
        MOTIVE_RPC_PATH: "bad-path",
        MOTIVE_CLUSTER_PREFIX: "bad-prefix",
        MOTIVE_STORAGE_PREFIX: "bad-prefix",
      }),
    ),
  )
  expect(server.rpcUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/explicit$/)
})

it("rejects invalid environment settings and never silently substitutes SQLite for PostgreSQL", async () => {
  for (const values of [
    { PORT: "not-a-port" },
    { PORT: "1.5" },
    { PORT: "65536" },
    { PORT: "-1" },
    { MOTIVE_RUNNER_PORT: "65536" },
    { MOTIVE_STORAGE_KIND: "unknown" },
    { MOTIVE_STORAGE_KIND: "postgres" },
    { MOTIVE_STORAGE_KIND: "postgres", DATABASE_URL_FILE: "/missing/motive-test-db" },
  ]) {
    const failure = await Effect.runPromise(
      Layer.build(Node.layer(App.make(example))).pipe(
        Effect.scoped,
        Effect.flip,
        configure({ MOTIVE_SQLITE_PATH: ":memory:", ...values }),
      ),
    )
    expect(["ConfigError", "InvalidDeploymentConfigError"]).toContain(failure._tag)
  }
})

it.runIf(postgres)(
  "registers two PostgreSQL replicas with different platform identities and one cluster prefix",
  async () => {
    const pg = pgConfig()
    const databaseUrl =
      "postgresql://postgres:" +
      encodeURIComponent(Redacted.value(pg.password)) +
      "@" +
      pg.host +
      ":" +
      String(pg.port) +
      "/postgres"
    const directory = await mkdtemp(join(tmpdir(), "motive-replicas-"))
    const file = join(directory, "database_url")
    const prefix = "bus_" + randomUUID().slice(0, 8)
    const app = App.make(example)
    const boot = (env: Record<string, string>) =>
      Node.serve(app, { host: "127.0.0.1", port: 0 }).pipe(
        configure({
          MOTIVE_STORAGE_KIND: "postgres",
          DATABASE_URL: "poison",
          DATABASE_URL_FILE: file,
          MOTIVE_CLUSTER_PREFIX: prefix,
          MOTIVE_STORAGE_PREFIX: prefix + "_store",
          MOTIVE_RUNNER_PORT: "35432",
          HOSTNAME: "shared-host",
          ...env,
        }),
      )
    try {
      await writeFile(file, databaseUrl + "\n", { mode: 0o600 })
      await Effect.runPromise(
        Effect.gen(function* () {
          yield* boot({ FLY_MACHINE_ID: "first" })
          yield* boot({ FLY_MACHINE_ID: "second", FLY_PRIVATE_IP: "fd00::2" })
          const sql = yield* SqlClient.SqlClient
          // Cluster registers a runner in the background, after its server has started.
          const runners = yield* sql<{
            address: string
          }>`SELECT address FROM ${sql(prefix + "_runners")} ORDER BY address`.pipe(
            Effect.repeat({ until: (rows) => rows.length > 1, schedule: Schedule.spaced(20), times: 200 }),
          )
          expect(runners.map((r) => r.address).sort()).toEqual(["fd00::2:35432", "first:35432"])
        }).pipe(Effect.scoped, Effect.provide(PgClient.layer(pg))),
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it("creates missing parent directories for file-based SQLite paths automatically", async () => {
  const directory = await mkdtemp(join(tmpdir(), "motive-sqlite-dir-"))
  const nested = join(directory, ".motive", "desk.db")
  const app = App.make(example)
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const server = yield* Node.serve(app, {
          host: "127.0.0.1",
          port: 0,
          storage: { kind: "sqlite", sqlitePath: nested },
        })
        const ready = yield* Effect.promise(() => fetch(server.readyUrl))
        expect(ready.status).toBe(200)
        yield* Effect.promise(() => ready.body?.cancel() ?? Promise.resolve())
      }).pipe(Effect.scoped),
    )
    const db = new DatabaseSync(nested, { readOnly: true })
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((row) => row.name)
      expect(tables).toContain("statechart_heads")
      expect(tables).toContain("statechart_cluster_runners")
    } finally {
      db.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it("preserves custom descriptor prefixes and RPC path when deployment env omits overrides", async () => {
  const directory = await mkdtemp(join(tmpdir(), "motive-desc-defaults-"))
  const database = join(directory, "custom.sqlite")
  const app = App.make({
    ...example,
    storagePrefix: "desk_custom_sc",
    clusterPrefix: "desk_custom_cl",
    rpcPath: "/desk/custom-rpc",
  })
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const server = yield* Node.serve(app)
        expect(server.rpcUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/desk\/custom-rpc$/)
        expect(server.healthUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/healthz$/)
        expect(server.readyUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/readyz$/)
        const rpcProbe = yield* Effect.promise(() => fetch(server.url + "/desk/custom-rpc"))
        expect(rpcProbe.status).toBe(426)
        yield* Effect.promise(() => rpcProbe.body?.cancel() ?? Promise.resolve())
      }).pipe(
        Effect.scoped,
        configure({
          HOST: "127.0.0.1",
          PORT: "0",
          MOTIVE_STORAGE_KIND: "sqlite",
          MOTIVE_SQLITE_PATH: database,
        }),
      ),
    )
    const db = new DatabaseSync(database, { readOnly: true })
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((row) => row.name)
      expect(tables).toContain("desk_custom_sc_heads")
      expect(tables).toContain("desk_custom_cl_runners")
      expect(tables).not.toContain("statechart_heads")
      expect(tables).not.toContain("cluster_runners")
    } finally {
      db.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
