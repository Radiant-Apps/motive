import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { PgClient } from "@effect/sql-pg"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import { ClusterStatechartEngine, RecoveryReadiness } from "@radiantops/motive-cluster"
import { SqlStatechartStorage, StatechartInspect } from "@radiantops/motive-storage"
import { DateTime, Effect, Layer, Option, PrimaryKey, Redacted, Schedule, Schema } from "effect"
import { RpcClient } from "effect/rpc"
import type { SqlClient, SqlError } from "effect/sql"

// Build motive, motive-storage and motive-cluster before setting MOTIVE_DOCKER_E2E=1.
// Node runs this same typed fixture as PID 1, resolving the built packages from the read-only workspace.
class Reserve
  extends Schema.TaggedClass<Reserve, { readonly brand: unique symbol }>()("Reserve", {
    key: Schema.NonEmptyString,
    sku: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return this.key
  }
}
const Pack = Schema.TaggedStruct("Pack", { bin: Schema.NonEmptyString })
const OfferPickup = Schema.TaggedStruct("OfferPickup", { bin: Schema.NonEmptyString, windowMs: Schema.Int })

const parcelRules = Rules.of<typeof Parcel>()
class Parcel extends State.Compound<Parcel>()("Parcel", { sku: Schema.NonEmptyString }) {
  static states = States.make(() => [Queued, Packed])
}
class Queued extends State.Atomic<Queued>()("Queued") {
  static rules = parcelRules(this, ({ on }) => [on(Pack, Packed, ({ event }) => ({ bin: event.bin }))])
}
class Packed extends State.Atomic<Packed>()("Packed", { bin: Schema.NonEmptyString }) {}
const ChildChart = Statechart.make(Parcel, {
  input: Schema.Struct({ sku: Schema.NonEmptyString }),
  init: ({ input }) => [new Parcel(input)],
  accepts: [Pack],
})

const DeadlineTimer = Timer.relative("Deadline", { input: Schema.Int })
const rules = Rules.of<typeof Reservation>()
class Reservation extends State.Compound<Reservation>()("Reservation") {
  static states = States.make(() => [Available, Held, Expired])
}
class Available extends State.Atomic<Available>()("Available") {
  static rules = rules(this, ({ on }) => [on(Reserve, Held, ({ event }) => ({ sku: event.sku }))])
}
class Held extends State.Compound<Held>()("Held", { sku: Schema.NonEmptyString }) {
  static states = States.make(() => [Preparing, Ready])
  static rules = rules(this, ({ spawn }) => [spawn(ChildChart, ({ state }) => ({ sku: state.sku }))])
}
class Preparing extends State.Atomic<Preparing>()("Preparing") {
  static rules = rules(this, ({ on }) => [
    on(OfferPickup, Ready, ({ event }) => ({ bin: event.bin, windowMs: event.windowMs })),
  ])
}
class Ready extends State.Atomic<Ready>()("Ready", { bin: Schema.NonEmptyString, windowMs: Schema.Int }) {
  static rules = rules(this, ({ arm, on }) => [
    arm(DeadlineTimer, ({ state }) => state.windowMs),
    on(DeadlineTimer.Done, Expired, ({ state }) => state.bin),
  ])
}
class Expired extends State.Done<Expired>()("Expired", Schema.String) {}
const RootChart = Statechart.make(Reservation, { accepts: [Reserve, OfferPickup] })

const command = new Reserve({ key: "K1", sku: "SKU-42" })
const bin = "A-17"
const rootKey = { chartName: RootChart.name, instanceId: Statechart.id("order-42") }

function database(): Layer.Layer<SqlClient.SqlClient, SqlError.SqlError> {
  const { PGHOST, POSTGRES_USER, POSTGRES_DB, POSTGRES_PASSWORD_FILE, MOTIVE_SQLITE_PATH } = process.env
  if (!PGHOST) {
    assert.equal(MOTIVE_SQLITE_PATH, "/data/motive.sqlite")
    return SqliteClient.layer({ filename: MOTIVE_SQLITE_PATH })
  }
  assert.match(PGHOST, /^motive-e2e-pg[12]-[a-f0-9-]+$/)
  assert(POSTGRES_USER && POSTGRES_DB && POSTGRES_PASSWORD_FILE)
  return PgClient.layer({
    host: PGHOST,
    username: POSTGRES_USER,
    database: POSTGRES_DB,
    password: Redacted.make(readFileSync(POSTGRES_PASSWORD_FILE, "utf8")),
  })
}

type Phase = "seed" | "resume" | "expire"
function runContainer(phase: Phase) {
  // Every container that replaces another one has to read the machine before this timer rings.
  const windowMs = 30_000
  const runtime = ClusterStatechartEngine.layerSingle({
    clusterPrefix: "e2e_cl",
    runnerStorage: "sql",
  }).pipe(
    Layer.provideMerge(SqlStatechartStorage.layerWith({ prefix: "e2e_sc" })),
    Layer.provide(database()),
  )
  return Effect.gen(function* () {
    yield* ChildChart.register()
    // A fresh resolution on recovery would postpone expiry beyond the test window.
    yield* RootChart.register({ timers: { Deadline: ({ input }) => (phase === "seed" ? input : 600_000) } })
    yield* (yield* RecoveryReadiness).awaitReady
    const inspect = yield* StatechartInspect
    const engine = yield* Engine.StatechartEngine
    const root = (yield* RootChart.client)(rootKey.instanceId)
    if (phase === "seed") {
      assert.equal((yield* root.start()).outcome, "Started")
      const sent = yield* root.send.Reserve(command)
      assert.equal(sent.outcome, "Handled")
      assert.equal(sent.position.seq, 2)
      // Birth is delivered asynchronously from the parent's committed outbox.
      const child = yield* root.child(ChildChart).pipe(
        Effect.retry({
          while: (error) => error._tag === "InstanceNotStarted",
          schedule: Schedule.spaced("25 millis"),
          times: 200,
        }),
      )
      assert.equal((yield* child.send.Pack({ bin })).outcome, "Handled")
      assert.equal((yield* root.send.OfferPickup({ bin, windowMs })).outcome, "Handled")
    }

    // Read both retained heads before submitting any command in a replacement process.
    const head = yield* inspect.headCheckpoint(rootKey)
    assert.equal(head?.status, "running")
    const frame = yield* root.snapshot
    assert.equal(frame.seq, 3)
    assert.equal(frame.seq, head.seq)
    assert.equal(Option.getOrThrow(frame.at(Held)).sku, command.sku)
    assert.equal(Option.getOrThrow(frame.at(Ready)).bin, bin)
    assert.equal(frame.children.length, 1)
    const child = yield* root.child(ChildChart, frame)
    assert.equal(child.id, Identity.child(frame.children[0]!))
    const childHead = yield* inspect.headCheckpoint({ chartName: ChildChart.name, instanceId: child.id })
    assert.equal(childHead?.status, "running")
    const parcel = yield* child.snapshot
    assert.equal(parcel.seq, 2)
    assert.equal(parcel.seq, childHead.seq)
    assert.equal(Option.getOrThrow(parcel.at(Parcel)).sku, command.sku)
    assert.equal(Option.getOrThrow(parcel.at(Packed)).bin, bin)
    const steps = yield* inspect.steps(rootKey)
    assert.deepEqual(
      steps.map((step) => step.seq),
      [1, 2, 3],
    )
    assert.equal(frame.timers.length, 1)
    const deadline = frame.timers[0]?.deadline
    assert.equal(deadline, DateTime.toEpochMillis(steps[2]!.occurredAt) + windowMs)

    // The driver exposes the full receipt. A fresh decision at the current head cannot satisfy this.
    const replay = engine.send(
      rootKey.chartName,
      rootKey.instanceId,
      yield* Schema.encodeEffect(Reserve)(command),
      {
        messageId: PrimaryKey.value(command),
      },
    )
    const receiptMeta = yield* replay
    assert(Schema.is(Engine.CommandReceipt)(receiptMeta))
    assert.equal(receiptMeta.key, "K1")
    assert.equal(receiptMeta.address, "Reserve")
    assert.deepEqual(receiptMeta.position, { chart: RootChart.name, instance: root.id, seq: 2 })
    const conflict = yield* Effect.flip(root.send.Reserve({ key: command.key, sku: "different" }))
    assert.equal(conflict._tag, "Conflict")
    assert.equal(conflict.key, command.key)
    assert.equal(conflict.address, receiptMeta.address)
    assert.deepEqual(yield* replay, receiptMeta)
    const unchanged = yield* inspect.headCheckpoint(rootKey)
    assert.equal(unchanged?.seq, frame.seq)
    assert.deepEqual(unchanged.head, head.head)
    assert(Date.now() < deadline, "the deadline must still be armed after replay and conflict")
    console.log(
      "checkpoint",
      JSON.stringify({
        rootSeq: frame.seq,
        rootHead: Identity.digest(JSON.stringify(head.head)),
        childId: child.id,
        childSeq: parcel.seq,
        childHead: Identity.digest(JSON.stringify(childHead.head)),
        deadlineIso: new Date(deadline).toISOString(),
        receiptMeta,
        conflict: conflict._tag,
      }),
    )
    if (phase === "expire") {
      const terminal = yield* root.awaitTerminal
      assert.equal(terminal._tag, "Done")
      assert.equal(terminal.value, bin)
      assert.equal(terminal.seq, frame.seq + 1)
      assert.equal(terminal.timers.length, 0)
      const settled = yield* inspect.headCheckpoint(rootKey)
      assert.equal(settled?.status, "done")
      assert.equal(settled.seq, terminal.seq)
      const [last] = yield* inspect.steps({ ...rootKey, fromSeq: terminal.seq })
      assert(last)
      assert.equal(last.event._tag, "Timer")
      const jitterMs = DateTime.toEpochMillis(last.occurredAt) - deadline
      assert(
        jitterMs >= 0 && jitterMs < 2_000,
        "timer missed its committed deadline by " + jitterMs + " ms",
      )
      console.log(
        "expired",
        JSON.stringify({
          seq: terminal.seq,
          firedIso: DateTime.formatIso(last.occurredAt),
          jitterMs,
        }),
      )
    }
    // Leave the runtime and SQL client live until Docker kills the process without running finalizers.
    return yield* Effect.never
  }).pipe(Effect.provide(runtime), Effect.runPromise)
}

const execute = promisify(execFile)
const workspace = fileURLToPath(new URL("../../../", import.meta.url))

function scenario() {
  const runId = randomUUID()
  const name = (role: string) => `motive-e2e-${role}-${runId}`
  const label = "motive.e2e.run=" + runId
  const invoke = (...args: string[]) => execute("docker", args, { timeout: 10_000 })
  const docker = async (...args: string[]) => {
    const { stdout, stderr } = await invoke(...args)
    return (args[0] === "logs" ? stdout + "\n" + stderr : stdout).trim()
  }
  const start = (role: string, ...args: string[]) =>
    docker("run", "--pull=never", "-d", "--name", name(role), "--label", label, ...args)
  const running = (id: string) => docker("inspect", "-f", "{{.State.Running}}", id)
  async function kill(id: string) {
    assert.equal(await running(id), "true")
    await docker("rm", "-f", id)
    assert.equal(await docker("ps", "-aq", "--filter", "id=" + id), "")
  }
  async function ready(id: string, probe: () => Promise<boolean>, checkLogs?: (logs: string) => void) {
    const limit = Date.now() + 60_000
    while (!(await probe())) {
      if (Date.now() > limit || (await running(id)) !== "true") {
        const logs = await docker("logs", id)
        checkLogs?.(logs)
        throw new Error(`Container ${id} failed to become ready\n${logs}`)
      }
      await delay(150)
    }
  }
  async function runner(role: string, phase: Phase, ...args: string[]) {
    const id = await start(
      role,
      ...args,
      "-v",
      workspace + ":/workspace:ro",
      "node:26.15.1-trixie-slim",
      "node",
      "/workspace/packages/motive-alchemy/test/docker-e2e.test.ts",
      phase,
    )
    let checkpoint: string | undefined
    await ready(id, async () => {
      const lines = (await docker("logs", id)).split("\n")
      checkpoint = lines.find((line) => line.startsWith("checkpoint "))
      const expired = lines.find((line) => line.startsWith("expired "))
      if (!checkpoint || (phase === "expire" && !expired)) return false
      console.log(role, id, checkpoint, expired ?? "")
      return true
    })
    assert(checkpoint)
    const proof: unknown = JSON.parse(checkpoint.slice("checkpoint ".length))
    return { id, proof }
  }
  async function cleanup(...after: (() => Promise<unknown>)[]) {
    // Discover by ownership label even if docker run failed after creating a container.
    const filter = ["--filter", "label=" + label]
    const errors: unknown[] = []
    for (const [list, remove] of [
      [
        ["ps", "-aq"],
        ["rm", "-f"],
      ],
      [
        ["volume", "ls", "-q"],
        ["volume", "rm"],
      ],
      [
        ["network", "ls", "-q"],
        ["network", "rm"],
      ],
    ] as const) {
      try {
        const owned = await docker(...list, ...filter)
        if (owned) await docker(...remove, ...owned.split("\n"))
        assert.equal(await docker(...list, ...filter), "")
      } catch (error) {
        errors.push(error)
      }
    }
    // A failed Docker command must never leave the password file behind.
    for (const remove of after) {
      try {
        await remove()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) throw new AggregateError(errors, "Docker cleanup failed for " + runId)
  }
  return { runId, name, label, docker, start, kill, ready, runner, cleanup }
}

if (import.meta.main) {
  const phase = process.argv[2]
  assert(phase === "seed" || phase === "resume" || phase === "expire")
  await runContainer(phase)
} else {
  const { it, expect, vi } = await import("vitest")
  const DockerTarget = await import("@radiantops/motive-alchemy/docker")
  const Motive = await import("@radiantops/motive-alchemy/platform")
  const Database = await import("@radiantops/motive-alchemy/database")
  const { connect } = await import("@radiantops/motive-alchemy/client")
  const { Desk, surface, default: DeskLive } = await import("./fixtures/server.js")
  const settings = <E>(layer: import("@radiantops/motive-alchemy/database").DatabaseLayer<never, E>) =>
    Effect.runPromise(Database.Database.pipe(Effect.provide(layer)))
  const dockerE2e = process.env.MOTIVE_DOCKER_E2E === "1"

  it("pins the protected SQLite and PostgreSQL 18 volume layouts", async () => {
    expect(
      await settings(Database.sqlite({ volume: "sqlite", filename: "/data/motive.sqlite", protect: true })),
    ).toMatchObject({
      _tag: "Sqlite",
      volume: "sqlite",
      filename: "/data/motive.sqlite",
      protect: true,
    })
    expect(
      await settings(DockerTarget.postgres({ volume: "pg", password: Redacted.make("test") })),
    ).toMatchObject({
      image: "postgres:18.4",
      volume: "pg",
      mountPath: "/var/lib/postgresql",
      protect: true,
    })
  })

  it.runIf(dockerE2e)(
    "applies the generated Docker startup with file secrets and two PostgreSQL runner identities",
    async () => {
      const Alchemy = await import("alchemy")
      const { State } = await import("alchemy/State")
      const Docker = await import("@alchemy.run/docker")
      const { stackFixture } = await import("./stack.js")
      const { availablePort, checkStartup } = await import("./startup.js")
      const { name, runId, label, docker, ready, cleanup } = scenario()
      const directory = await mkdtemp(join(tmpdir(), "motive-apply-"))
      const root = process.env.MOTIVE_DOCKER_VOLUME_ROOT
      const data = root && (await mkdtemp(join(root, name("data"))))
      const messages: unknown[] = []
      const password = randomUUID()
      const token = "motive-token-" + randomUUID()
      const replacement = "motive-token-" + randomUUID()
      const port = await availablePort()
      const id = "Desk"
      const storage = DockerTarget.postgres({
        volume: name("pg"),
        image: "postgres:18.4",
        protect: false,
        password: Redacted.make(password),
      })
      const spec = await settings(storage)
      assert(spec._tag === "DockerPostgres")
      const withStack = (secret: string) =>
        stackFixture(
          directory,
          messages,
          {
            CI: "true",
            MOTIVE_DOCKER_SECRET_ROOT: join(directory, "files"),
            API_TOKEN: secret,
          },
          id + runId.slice(0, 8),
        )
      // Authenticate on each replica's own published port. Keep both secrets
      // out of Docker arguments, inspect output and assertion diagnostics.
      const checkToken = (published: number, current: string, refused: string) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const client = yield* connect([surface], "ws://127.0.0.1:" + published + "/desk/rpc")
            const probe = (secret: string) =>
              client
                .Live("probe-" + published)
                .send.Probe()
                .pipe(RpcClient.withHeaders({ authorization: "Bearer " + secret }))
            expect((yield* probe(current))._tag).toBe("Handled")
            expect((yield* Effect.flip(probe(refused)))._tag).toBe("AccessDenied")
          }).pipe(Effect.scoped, Effect.timeout("15 seconds")),
        )
      const checkSecrets = (text: string) => {
        for (const value of [
          password,
          token,
          replacement,
          "postgresql://",
          "POSTGRES_PASSWORD=",
          "DATABASE_URL=",
          "API_TOKEN=",
        ])
          expect(
            text.includes(value),
            "Docker credentials escaped into a plan, state, log or inspect output",
          ).toBe(false)
      }
      const recovered = (id: string) =>
        ready(
          id,
          () =>
            docker("exec", id, "test", "-f", "/tmp/motive-recovered").then(
              () => true,
              () => false,
            ),
          checkSecrets,
        )
      const scan = (value: unknown) =>
        checkSecrets(
          JSON.stringify(value, function (this: Record<string, unknown>, key, value: unknown) {
            const raw = this[key]
            return Redacted.isRedacted(raw) ? Redacted.value(raw) : value
          }),
        )
      const backend = Layer.effect(
        State,
        Effect.map(State, (open) =>
          Effect.map(open, (store) => ({
            ...store,
            set(request) {
              scan(request)
              return store.set(request)
            },
          })),
        ),
      ).pipe(Layer.provide(Alchemy.localState()))
      const apply = (secret: string) =>
        withStack(secret)(
          Motive.providers(Docker.providers()),
          Desk.resource.pipe(
            Effect.map(({ url, readyUrl }) => ({ url, readyUrl })),
            Effect.provide(
              DeskLive.pipe(
                Layer.provide(
                  DockerTarget.host({
                    image: "node:26.15.1-trixie-slim",
                    network: name("network"),
                    replicas: 2,
                    port,
                  }).pipe(Layer.provide(storage)),
                ),
              ),
            ),
          ),
          (stack) =>
            Effect.gen(function* () {
              // Tag only Docker resources. The generated bundle is the sole
              // application mount, with no workspace or node_modules fallback.
              for (const resource of Object.values(stack.resources)) {
                if (!resource.Type.startsWith("Docker.")) continue
                const props = resource.Props
                props.labels = { ...props.labels, "motive.e2e.run": runId }
                if (resource.Type === Docker.Volume.Type && data)
                  props.driverOpts = { type: "none", o: "bind", device: data }
              }
              const plan = yield* Alchemy.Plan.make(stack)
              scan([
                plan,
                stack.bindings,
                Object.values(stack.actions).map((action) => [action.Input, action.Captures]),
              ])
              const result = yield* Alchemy.apply(plan)
              expect(result).toEqual({
                url: "http://127.0.0.1:" + String(port),
                readyUrl: "http://127.0.0.1:" + String(port) + "/readyz",
              })
              checkSecrets(JSON.stringify(result))
              const store = yield* yield* State
              const key = { stack: stack.name, stage: stack.stage }
              const fqns = yield* store.list(key)
              expect(fqns).toContain(id + "DatabaseUrl")
              for (const fqn of fqns) {
                const saved = yield* store.get({ ...key, fqn })
                scan(saved)
              }
              return plan
            }),
          backend,
        )
      try {
        await apply(token)
        const containers = (await docker("ps", "-aq", "--filter", "label=" + label)).split("\n")
        expect(containers).toHaveLength(3)
        const raw = await docker("inspect", ...containers)
        checkSecrets(raw)
        const inspected: Array<{
          Id: string
          Config: { Image: string; Hostname: string; Env: string[]; Labels: Record<string, string> }
          Mounts: Array<{ Source: string; Destination: string; RW: boolean }>
        }> = JSON.parse(raw)
        const database = inspected.find((box) => box.Config.Image === spec.image)
        assert(database)
        const apps = inspected.filter((box) => box !== database)
        const ports: number[] = []
        for (const box of inspected) {
          const mounts = box.Mounts.filter((mount) => mount.Destination.startsWith("/run/secrets/"))
          expect(mounts).toHaveLength(box === database ? 1 : 2)
          for (const mount of mounts) {
            expect(mount.RW).toBe(false)
            expect((await stat(mount.Source)).mode & 0o777).toBe(0o600)
          }
          if (box === database) {
            expect(box.Config.Env).toContain("POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password")
          } else {
            expect(box.Config.Env).toContain("DATABASE_URL_FILE=/run/secrets/database_url")
            expect(box.Config.Env).toContain("MOTIVE_SECRETS_FILE=/run/secrets/env.json")
            const binding = await docker("port", box.Id, String(port) + "/tcp")
            expect(binding, "the app must listen only on loopback").toMatch(/^127\.0\.0\.1:\d+$/)
            ports.push(Number(binding.split(":").at(-1)))
          }
        }
        expect(ports).toContain(port)
        expect(new Set(ports).size).toBe(2)
        for (const box of apps) {
          await recovered(box.Id)
          const status = await docker(
            "exec",
            box.Id,
            "node",
            "-e",
            "Promise.all(['/healthz','/readyz'].map(p => fetch('http://127.0.0.1:' + process.env.PORT + p).then(r => r.status))).then(r => console.log(r.join(',')))",
          )
          expect(status).toBe("200,503")
          expect(box.Config.Env).toContain("MOTIVE_RUNNER_HOST=" + box.Config.Hostname)
          await docker("exec", box.Id, "touch", "/tmp/motive-serve")
        }
        await checkStartup(port)
        for (const box of apps) {
          await vi.waitFor(
            async () => {
              const result = await docker(
                "exec",
                box.Id,
                "node",
                "-e",
                "fetch('http://127.0.0.1:' + process.env.PORT + '/readyz').then(r => console.log(r.status))",
              )
              expect(result).toBe("200")
            },
            { timeout: 30_000, interval: 300 },
          )
        }
        for (const published of ports) await checkToken(published, token, replacement)
        const rows = await docker(
          "exec",
          database.Id,
          "psql",
          "-U",
          spec.user,
          "-d",
          spec.database,
          "-Atc",
          "SELECT current_setting('server_version_num'), to_regclass('desk_store_heads'); SELECT address FROM desk_bus_runners ORDER BY address",
        )
        const addresses = apps.map((box) => box.Config.Hostname + ":34431").sort()
        expect(new Set(addresses).size).toBe(2)
        expect(rows.split("\n")).toEqual(["180004|desk_store_heads", ...addresses])
        for (const box of inspected) {
          const containerLogs = await docker("logs", box.Id)
          checkSecrets(containerLogs)
          expect(await docker("inspect", "-f", "{{.RestartCount}}", box.Id), containerLogs).toBe("0")
        }

        // Recreate the whole Alchemy stack between calls. A new file must
        // replace both readers because a bind mount pins its original inode.
        const envFile = apps[0]!.Mounts.find((m) => m.Destination === "/run/secrets/env.json")!.Source
        const before = await stat(envFile)
        const ids = async () => (await docker("ps", "-aq", "--filter", "label=" + label)).split("\n").sort()
        const unchanged = await apply(token)
        expect(unchanged.actions.DeskAppSecrets?.action).toBe("noop")
        expect(unchanged.resources.DeskApp?.action).toBe("noop")
        expect(await ids()).toEqual(containers.sort())
        expect((await stat(envFile)).ino).toBe(before.ino)
        const rotated = await apply(replacement)
        expect(rotated.actions.DeskAppSecrets?.action).toBe("run")
        expect(rotated.actions.DeskPostgresPassword?.action).toBe("noop")
        expect(rotated.actions.DeskDatabaseUrl?.action).toBe("noop")
        expect(rotated.resources.DeskPostgres?.action).toBe("noop")
        const after = await stat(envFile)
        expect(after.ino).not.toBe(before.ino)
        expect(after.mode & 0o777).toBe(0o600)
        const payload = readFileSync(envFile, "utf8")
        expect(payload.includes(replacement)).toBe(true)
        expect(payload.includes(token)).toBe(false)
        const current = await docker("inspect", ...(await ids()))
        checkSecrets(current)
        const boxes: typeof inspected = JSON.parse(current)
        expect(boxes).toHaveLength(3)
        expect(boxes.some((box) => box.Id === database.Id)).toBe(true)
        const rotatedPorts = []
        for (const old of apps) {
          const next = boxes.find((box) => box.Config.Hostname === old.Config.Hostname)
          assert(next)
          expect(next.Id).not.toBe(old.Id)
          expect(next.Config.Labels["motive.environment.version"]).not.toBe(
            old.Config.Labels["motive.environment.version"],
          )
          expect(next.Config.Labels["motive.database.version"]).toBe(
            old.Config.Labels["motive.database.version"],
          )
          await recovered(next.Id)
          await docker("exec", next.Id, "touch", "/tmp/motive-serve")
          const binding = await docker("port", next.Id, String(port) + "/tcp")
          expect(binding).toMatch(/^127\.0\.0\.1:\d+$/)
          rotatedPorts.push({ id: next.Id, published: Number(binding.split(":").at(-1)) })
        }
        expect(rotatedPorts.map((box) => box.published)).toContain(port)
        for (const { id, published } of rotatedPorts) {
          await checkStartup(published)
          await checkToken(published, replacement, token)
          checkSecrets(await docker("logs", id))
        }
        const stateDir = join(directory, "state")
        const files = (await readdir(stateDir, { recursive: true })).filter((file) =>
          file.endsWith(".json"),
        )
        expect(files.length).toBeGreaterThan(6)
        for (const file of files) checkSecrets(readFileSync(join(stateDir, file), "utf8"))
        await withStack(replacement)(
          Motive.providers(Docker.providers()),
          Effect.void,
          (stack) => Effect.flatMap(Alchemy.Plan.destroy(stack), Alchemy.apply),
          backend,
        )
        expect(await docker("ps", "-aq", "--filter", "label=" + label)).toBe("")
      } finally {
        await cleanup(
          () => rm(directory, { recursive: true, force: true }),
          async () => {
            if (data) await rm(data, { recursive: true })
          },
        )
        scan(messages)
        checkSecrets(JSON.stringify(messages))
      }
      expect(
        JSON.stringify(messages).includes("POSTGRES_PASSWORD_FILE"),
        "Expected Docker inspect debug output",
      ).toBe(true)
    },
    100_000,
  )

  // A release that ran as root filled the volume. The image that replaces it does not run as root.
  it.runIf(dockerE2e).each(["sqlite", "postgres"] as const)(
    "takes over the files of a root container and gives up root, with %s",
    async (kind) => {
      const Alchemy = await import("alchemy")
      const Docker = await import("@alchemy.run/docker")
      const { stackFixture } = await import("./stack.js")
      const { availablePort, checkStartup } = await import("./startup.js")
      const { name, runId, label, docker, ready, cleanup } = scenario()
      const directory = await mkdtemp(join(tmpdir(), "motive-user-"))
      const port = await availablePort()
      const storage = {
        sqlite: Database.sqlite({ volume: name("data"), filename: "/data/motive.sqlite", protect: false }),
        postgres: DockerTarget.postgres({
          volume: name("pg"),
          image: "postgres:18.4",
          protect: false,
          password: Redacted.make(randomUUID()),
        }),
      }[kind]
      const withStack = stackFixture(
        directory,
        [],
        {
          CI: "true",
          MOTIVE_DOCKER_SECRET_ROOT: join(directory, "files"),
          API_TOKEN: "motive-token-" + randomUUID(),
        },
        "User" + runId.slice(0, 8),
      )
      // The SQLite volume stays with Docker. A shared filesystem may not keep the owner of a file.
      const base = process.env.MOTIVE_DOCKER_VOLUME_ROOT
      const data = base && kind === "postgres" ? await mkdtemp(join(base, name("data"))) : undefined
      const images: string[] = []
      const deploy = async (image?: string) => {
        await withStack(
          Motive.providers(Docker.providers()),
          Desk.resource.pipe(
            Effect.provide(
              DeskLive.pipe(
                Layer.provide(
                  DockerTarget.host({
                    ...(image === undefined ? {} : { image }),
                    network: name("network"),
                    port,
                  }).pipe(Layer.provide(storage)),
                ),
              ),
            ),
          ),
          (stack) => {
            for (const resource of Object.values(stack.resources)) {
              if (!resource.Type.startsWith("Docker.") || resource.Type === Docker.Image.Type) continue
              resource.Props.labels = { ...resource.Props.labels, "motive.e2e.run": runId }
              if (resource.Type === Docker.Volume.Type && data)
                resource.Props.driverOpts = { type: "none", o: "bind", device: data }
            }
            return Effect.flatMap(Alchemy.Plan.make(stack), Alchemy.apply)
          },
          Alchemy.localState(),
        )
        const id = await docker(
          "ps",
          "-q",
          "--filter",
          "label=" + label,
          "--filter",
          "publish=" + String(port),
        )
        images.push(await docker("inspect", "-f", "{{.Config.Image}}", id))
        return id
      }
      const start = async (id: string) => {
        await ready(id, () =>
          docker("exec", id, "test", "-f", "/tmp/motive-recovered").then(
            () => true,
            () => false,
          ),
        )
        // The database URL is a secret. Every child process would get a variable of the server.
        expect(await docker("exec", id, "cat", "/tmp/motive-recovered")).toBe("DATABASE_URL unset")
        await docker("exec", id, "touch", "/tmp/motive-serve")
        await checkStartup(port)
        // Docker's own init and health check stay root, so look for the server alone.
        return docker(
          "exec",
          id,
          "sh",
          "-c",
          "for p in /proc/[0-9]*; do case $(tr '\\0' ' ' < $p/cmdline) in 'node '*server.mjs*) grep -E '^(Uid|Gid|Groups):' $p/status;; esac; done",
        )
      }
      const restart = async (id: string) => {
        await docker("exec", id, "rm", "/tmp/motive-recovered", "/tmp/motive-serve")
        await docker("restart", id)
      }
      const files = async (id: string) =>
        (await docker("exec", id, "stat", "-c", "%u %g %i %n", "/data", "/data/motive.sqlite")).split("\n")
      const root = "Uid:\t0\t0\t0\t0"
      const user = "Uid:\t1000\t1000\t1000\t1000\nGid:\t1000\t1000\t1000\t1000\nGroups:"
      try {
        const old = await deploy("node:26.15.1-trixie-slim")
        expect(await start(old)).toContain(root)
        const before = kind === "sqlite" ? await files(old) : []
        for (const line of before) expect(line).toMatch(/^0 0 /)

        const next = await deploy()
        expect(next).not.toBe(old)
        expect((await start(next)).trim()).toBe(user)
        if (kind === "sqlite") {
          expect(await files(next)).toEqual(before.map((line) => line.replace(/^0 0 /, "1000 1000 ")))

          // A restart begins as root again.
          await restart(next)
          expect((await start(next)).trim()).toBe(user)

          // The server stops if it would have to stay root, and says why. Files beside it do not matter.
          const fix = (command: string) =>
            docker(
              "run",
              "--rm",
              "--pull=never",
              "--volumes-from",
              next,
              "node:26.15.1-trixie-slim",
              "sh",
              "-c",
              command,
            )
          await docker("exec", next, "rm", "/tmp/motive-recovered", "/tmp/motive-serve")
          await docker("stop", next)
          await docker("update", "--restart=no", next)
          await fix("touch /data/other && chown 2000 /data/other /data/motive.sqlite")
          await docker("start", next)
          expect(await docker("wait", next)).toBe("1")
          const { stdout, stderr } = await execute("docker", ["logs", next])
          expect(stdout + stderr).toContain("/data/motive.sqlite belongs to user 2000")
          await fix("chown 0 /data/motive.sqlite")
          await docker("start", next)
          expect((await start(next)).trim()).toBe(user)
          expect(await docker("exec", next, "stat", "-c", "%u", "/data/other")).toBe("2000")
        }
        await withStack(
          Motive.providers(Docker.providers()),
          Effect.void,
          (stack) => Effect.flatMap(Alchemy.Plan.destroy(stack), Alchemy.apply),
          Alchemy.localState(),
        )
        expect(await docker("ps", "-aq", "--filter", "label=" + label)).toBe("")
      } finally {
        await cleanup(
          async () => {
            if (images[1]) await docker("image", "rm", "-f", images[1])
          },
          () => rm(directory, { recursive: true, force: true }),
          async () => {
            if (data) await rm(data, { recursive: true })
          },
        )
      }
    },
    120_000,
  )

  it.runIf(dockerE2e)(
    "changes the owner of the database alone, also after a stop halfway, and refuses links",
    async () => {
      const { name, label, docker, cleanup } = scenario()
      try {
        const args = [
          "--name",
          name("owner"),
          "--label",
          label,
          "--tmpfs",
          "/data",
          "-v",
          workspace + ":/workspace:ro",
        ]
        const script = "/workspace/packages/motive-alchemy/test/fixtures/leave-root.ts"
        expect(
          await docker("run", "--rm", "--pull=never", ...args, "node:26.15.1-trixie-slim", "node", script),
        ).toBe("done")
      } finally {
        await cleanup()
      }
    },
    60_000,
  )

  it.runIf(dockerE2e)(
    "recovers SQLite on a named volume after hard replacement of the sole writer",
    async () => {
      const { name, label, docker, runner, kill, cleanup } = scenario()
      const spec = await settings(
        Database.sqlite({ volume: name("sqlite"), filename: "/data/motive.sqlite" }),
      )
      assert(spec._tag === "Sqlite" && spec.volume)
      const args = [
        "--network=none",
        "-v",
        spec.volume + ":/data",
        "-e",
        "MOTIVE_SQLITE_PATH=" + spec.filename,
      ]
      try {
        await docker("volume", "create", "--label", label, spec.volume)
        const first = await runner("sqlite-r1", "seed", ...args)
        await kill(first.id)
        const second = await runner("sqlite-r2", "expire", ...args)
        expect(second.id).not.toBe(first.id)
        expect(second.proof).toEqual(first.proof)
      } finally {
        await cleanup()
      }
    },
    120_000,
  )

  it.runIf(dockerE2e)(
    "recovers PostgreSQL 18.4 across runner replacement and then database replacement",
    async () => {
      const { name, label, docker, start, ready, runner, kill, cleanup } = scenario()
      const password = randomUUID()
      const storage = await settings(
        DockerTarget.postgres({
          volume: name("pg18"),
          image: "postgres:18.4",
          password: Redacted.make(password),
        }),
      )
      assert(storage._tag === "DockerPostgres")
      const spec = storage
      const network = name("net")
      const passwordFile = join(tmpdir(), name("password"))
      const shared = [
        "--network",
        network,
        "-e",
        "POSTGRES_USER=" + spec.user,
        "-e",
        "POSTGRES_DB=" + spec.database,
        "-e",
        "POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password",
        "-v",
        passwordFile + ":/run/secrets/postgres_password:ro",
      ]
      async function postgres(role: string) {
        const id = await start(role, ...shared, "-v", spec.volume + ":" + spec.mountPath, spec.image)
        expect((await docker("inspect", id)).includes(password)).toBe(false)
        const mount = await docker(
          "inspect",
          "-f",
          '{{.Config.Image}} {{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}:{{.Destination}}{{end}}{{end}}',
          id,
        )
        assert.equal(mount, "postgres:18.4 " + spec.volume + ":/var/lib/postgresql")
        // The entrypoint's temporary init server accepts Unix sockets before TCP is ready.
        await ready(id, async () => {
          try {
            await docker("exec", id, "pg_isready", "-h", "127.0.0.1", "-U", spec.user, "-d", spec.database)
            return true
          } catch {
            return false
          }
        })
        const server = await docker(
          "exec",
          id,
          "psql",
          "-U",
          spec.user,
          "-d",
          spec.database,
          "-Atc",
          "SELECT current_setting('server_version_num'), current_setting('data_directory')",
        )
        assert.equal(server, "180004|/var/lib/postgresql/18/docker")
        const data = await docker(
          "exec",
          id,
          "ls",
          "-l",
          "/var/lib/postgresql/18/docker/PG_VERSION",
          "/var/lib/postgresql/18/docker/global/pg_control",
        )
        console.log(role, id, mount, server, data)
        return id
      }
      const connect = (role: string) => [...shared, "-e", "PGHOST=" + name(role)]
      // A disk-constrained Docker daemon can back its named volume on a separate shared filesystem.
      const base = process.env.MOTIVE_DOCKER_VOLUME_ROOT
      const directory = base && (await mkdtemp(join(base, spec.volume + "-")))
      const options = directory
        ? ["--opt", "type=none", "--opt", "o=bind", "--opt", "device=" + directory]
        : []
      try {
        await writeFile(passwordFile, password, { mode: 0o600, flag: "wx" })
        await docker("network", "create", "--internal", "--label", label, network)
        await docker("volume", "create", "--label", label, ...options, spec.volume)
        const db1 = await postgres("pg1")
        const first = await runner("pgr1", "seed", ...connect("pg1"))
        await kill(first.id)
        const second = await runner("pgr2", "resume", ...connect("pg1"))
        expect(second.id).not.toBe(first.id)
        expect(second.proof).toEqual(first.proof)
        await kill(second.id)
        await kill(db1)
        const db2 = await postgres("pg2")
        expect(db2).not.toBe(db1)
        const third = await runner("pgr3", "expire", ...connect("pg2"))
        expect([first.id, second.id]).not.toContain(third.id)
        expect(third.proof).toEqual(first.proof)
      } finally {
        await cleanup(
          () => rm(passwordFile, { force: true }),
          async () => {
            if (directory) await rm(directory, { recursive: true })
          },
        )
      }
    },
    180_000,
  )
}
