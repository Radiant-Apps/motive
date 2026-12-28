import { channel } from "node:diagnostics_channel"
import { mkdtemp, rm } from "node:fs/promises"
import { Socket } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Queue, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { IDBFactory } from "fake-indexeddb"
import { Statechart, type Resource } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { layerSingle, RecoveryReadiness } from "@radiantops/motive-cluster"
import type { ViewRpc } from "@radiantops/motive-rpc"
import {
  StatechartStorage,
  type Storage,
  driver as storageDriver,
  driverStorage,
} from "@radiantops/motive-storage/internal"
import * as Send from "../../motive/fixtures/Send.js"
import { connect } from "../../motive-rpc/test/transport.js"
import {
  BrowserInspect,
  BrowserStatechartClient,
  BrowserStatechartEngine,
  IndexedDbStorage,
  type PortLike,
  type SharedWorkerConnectEvent,
  type SharedWorkerHostLike,
} from "../src/index.js"
import { Protocol, deriveBrowserEventPrimaryKey, type ClientWireMessage } from "../src/internal.js"
import {
  BrowserSendChart,
  Composer,
  Delivering,
  Idle,
  RetryBlocked,
  SendRpcGroup,
  SendViewRpc,
  StagingRpc,
  browserRegistration,
  retryOffer,
  submitted,
  type SendRpcClient,
  type SubmittedEdit,
} from "./vision-send-model.js"

const A = submitted("A", "private A")
const B = submitted("B", "private B")
const target = { chartName: Send.SendChart.name, instanceId: "thread" }
const composerId = Statechart.id("editor")
const editor = { chartName: BrowserSendChart.name, instanceId: composerId }
const idle = BrowserSendChart.at(Idle)
const blocked = BrowserSendChart.at(RetryBlocked)

const database = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "vision-send-"))),
  (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
).pipe(Effect.map((dir) => join(dir, "thread.sqlite")))

function storage(filename: string, receiptTtlMs = 60000) {
  return StatechartStorage.layerSqlite({ filename }, { prefix: "vision", receiptTtlMs })
}

// Opened afresh between generations, before a new runner can claim the interrupted duty.
function records({ db, duties }: Storage) {
  const { sql } = db
  return {
    duties: duties.list(target),
    receipts: sql<{ editId: string; seq: number | null }>`SELECT json_extract(receipt_key, '$') AS editId,
      position_seq AS seq FROM ${db.table("receipts")}
      WHERE chart_name='Send' AND instance_id='thread' AND address='Submit' ORDER BY receipt_key`,
    transcript: sql<{ revision: number; paragraph: string }>`SELECT revision,paragraph
      FROM transcript WHERE published_by IS NOT NULL ORDER BY revision`,
    staged: sql<{ submission: string; text: string }>`SELECT submission,text FROM submissions
      WHERE erased_by IS NULL ORDER BY submission`,
    erased: sql<{ submission: string; commitId: string }>`SELECT submission,erased_by AS commitId
      FROM submissions WHERE text IS NULL ORDER BY submission`,
  }
}

interface Faults {
  readonly holdFirstReply?: boolean
  readonly holdErasure?: Deferred.Deferred<void>
  readonly prepare?: (
    grant: Resource.Grant,
    persist: Effect.Effect<number>,
  ) => Effect.Effect<number, { readonly _tag: "Conflict"; readonly at: number }>
  readonly receiptTtlMs?: number
}

function providers(store: Storage, faults: Faults) {
  return Effect.gen(function* () {
    const { sql } = store.db
    yield* sql`CREATE TABLE IF NOT EXISTS submissions (
      submission TEXT PRIMARY KEY, text TEXT, digest TEXT NOT NULL, erased_by TEXT UNIQUE)`
    yield* sql`CREATE TABLE IF NOT EXISTS transcript (
      revision INTEGER PRIMARY KEY, paragraph TEXT NOT NULL, prepared_by TEXT UNIQUE, published_by TEXT UNIQUE)`
    const stages: SubmittedEdit[] = []
    const preparations: string[] = []
    const grants = new Map<string, Resource.Grant>()
    const released = new Map<string, Resource.Disposition>()
    const releases = yield* Queue.unbounded<string>()
    const abandoned = yield* Queue.unbounded<string>()
    const authorized = yield* Queue.unbounded<{
      key: string
      commit: Resource.Commit
      evidence: { readonly editId: string; readonly messageId: string } | undefined
    }>()
    const erased = yield* Queue.unbounded<string>()

    // A retry may offer the same material after erasure. Keep the tombstone and let
    // Submit adjudicate replay, changed bytes and receipt expiry in the chart store.
    const stageEdit = (edit: SubmittedEdit) =>
      Effect.gen(function* () {
        stages.push(edit)
        yield* sql`INSERT INTO submissions (submission,text,digest)
          VALUES (${edit.edit.submission},${edit.text},${edit.contentDigest})
          ON CONFLICT(submission) DO NOTHING`.pipe(Effect.orDie)
      })
    const stage = StagingRpc.toLayer({ Stage: stageEdit })
    const submission = Send.Submission.toLayer(
      Send.Submission.of({
        acquire: ({ key, grant }) =>
          Effect.gen(function* () {
            const [row] = yield* sql<{ text: string }>`SELECT text FROM submissions
              WHERE submission=${key} AND text IS NOT NULL`.pipe(Effect.orDie)
            if (!row) return yield* Effect.fail({ _tag: "Unreadable" as const, key })
            grants.set(grant.arming, grant)
            return row
          }),
        release: () => Effect.void,
        releaseGrant: ({ grant, disposition }) =>
          Effect.gen(function* () {
            released.set(grant.id, disposition)
            yield* Queue.offer(releases, grant.id)
          }),
        settle: ({ _tag, key, commit, evidence }) =>
          Effect.gen(function* () {
            if (_tag !== "Acknowledge" || !evidence || key !== "t/" + evidence.editId)
              return yield* Effect.die("Missing submission acknowledgement")
            yield* Queue.offer(authorized, { key, commit, evidence })
            if (faults.holdErasure) yield* Deferred.await(faults.holdErasure)
            yield* sql`UPDATE submissions SET text=NULL,erased_by=${commit.id}
              WHERE submission=${key} AND erased_by IS NULL`.pipe(Effect.orDie)
            yield* Queue.offer(erased, key)
          }),
      }),
    )
    const transcript = Send.Transcript.toLayer(
      Send.Transcript.of({
        prepare: ({ material, grant }) => {
          preparations.push(material.append)
          const revision = material.base + 1
          const persist = sql`INSERT INTO transcript (revision,paragraph,prepared_by)
            VALUES (${revision},${material.append},${grant.id}) ON CONFLICT(prepared_by) DO NOTHING`.pipe(
            Effect.orDie,
            Effect.as(revision),
          )
          return faults.prepare ? faults.prepare(grant, persist) : persist
        },
        abandon: ({ grant }) =>
          Effect.gen(function* () {
            const rows = yield* sql`DELETE FROM transcript WHERE prepared_by=${grant.id}
              AND published_by IS NULL RETURNING revision`.pipe(Effect.orDie)
            if (rows.length) yield* Queue.offer(abandoned, grant.id)
          }),
        settle: ({ _tag, key, commit }) =>
          _tag === "Publish"
            ? sql`UPDATE transcript SET published_by=${commit.id} WHERE revision=${key} AND published_by IS NULL`.pipe(
                Effect.orDie,
                Effect.asVoid,
              )
            : Effect.die("Unexpected transcript settlement"),
      }),
    )
    const resources = Layer.mergeAll(
      submission,
      transcript,
      Layer.succeed(Send.DecodeRevision)(Number),
      Layer.succeed(Send.EncodeRevision)(String),
    )
    return {
      stage,
      stageEdit,
      resources,
      stages,
      preparations,
      grants,
      released,
      releases,
      abandoned,
      authorized,
      erased,
    }
  })
}

// connect() owns a real NodeHttpServer and RpcClient over one loopback WebSocket.
// Capture only the accepted TCP socket during this connection's handshake.
function openSocket(stage: Effect.Success<ReturnType<typeof providers>>["stage"], holdFirstReply = false) {
  return Effect.gen(function* () {
    const sockets: Socket[] = []
    const capture = (message: unknown) => {
      if (message && typeof message === "object" && "socket" in message && message.socket instanceof Socket)
        sockets.push(message.socket)
    }
    const accepted = channel("net.server.socket")
    const commands: Extract<ViewRpc.Request, { operation: "send" }>["payload"][] = []
    const handlers = SendViewRpc.toLayer({
      authorize: (request) =>
        Effect.sync(() => {
          if (request.operation !== "send") return
          commands.push(request.payload)
          // Hold the outgoing frames before dispatch. Incoming requests still reach SQLite.
          if (holdFirstReply && commands.length === 1) sockets[0]?.cork()
        }),
    })
    const connection = yield* Effect.acquireUseRelease(
      Effect.sync(() => accepted.subscribe(capture)),
      () =>
        Effect.gen(function* () {
          const { rpc, upgrades } = yield* connect("websocket", SendRpcGroup).pipe(
            Effect.provide(Layer.merge(handlers, stage)),
          )
          const remote = SendViewRpc.client(rpc, "thread")
          yield* remote.read("head")
          if (upgrades() !== 1 || sockets.length !== 1 || sockets[0]?.remoteAddress !== "127.0.0.1")
            throw new Error("Expected one loopback WebSocket")
          return { rpc, remote, commands, socket: sockets[0] }
        }),
      () => Effect.sync(() => accepted.unsubscribe(capture)),
    )
    return connection
  })
}

function server(filename: string, faults: Faults = {}) {
  return Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope)
    const layer = layerSingle().pipe(Layer.provideMerge(storage(filename, faults.receiptTtlMs)))
    const context = yield* Layer.buildWithMemoMap(layer, yield* Layer.makeMemoMap, scope)
    const store = storageDriver(Context.get(context, StatechartStorage).db)
    const bindings = yield* providers(store, faults)
    const start = Effect.gen(function* () {
      yield* Send.AuditChart.register({ activities: { Scan: () => Effect.void } })
      yield* Send.SendChart.register({
        activities: { Write: Send.write },
        timers: { Deadline: ({ input }) => input.milliseconds },
        retries: { Backoff: ({ input }) => ({ times: input.limit }) },
      })
      yield* (yield* RecoveryReadiness).awaitReady
      const local = (yield* Send.SendChart.client)(Statechart.id("thread"))
      if (!(yield* store.head(target))) yield* local.start({ thread: "t", head: 0 })
      const ws = yield* openSocket(bindings.stage, faults.holdFirstReply)
      return { local, ...ws }
    })
    const live = yield* start.pipe(
      Effect.provide(bindings.resources),
      Effect.provideContext(context),
      Scope.provide(scope),
    )
    return { ...live, ...bindings, rows: records(store), stop: Scope.close(scope, Exit.void) }
  })
}

type Request = Extract<ClientWireMessage, { kind: "Request" }>
interface Barrier {
  readonly requests: Request[]
  readonly held: Queue.Queue<Request>
}
function intercept(port: MessagePort, post: (data: unknown) => void): PortLike {
  return {
    postMessage: post,
    start: () => port.start(),
    close: () => port.close(),
    addEventListener: (type, listener) => port.addEventListener(type, listener),
    removeEventListener: (type, listener) => port.removeEventListener(type, listener),
  }
}

// Real MessageChannels preserve structured cloning and port ordering. Only the
// SharedWorker connect event and the IndexedDB host need substitutes in Node.
function browser() {
  const indexedDB = new IDBFactory()
  const pending: PortLike[] = []
  let connectPort: ((event: SharedWorkerConnectEvent) => void) | undefined
  let barrier: Barrier | undefined
  const host: SharedWorkerHostLike = {
    addEventListener(_, listener) {
      connectPort = listener
      for (const port of pending.splice(0)) listener({ ports: [port] })
    },
    removeEventListener(_, listener) {
      if (connectPort === listener) connectPort = undefined
    },
  }
  function workerFactory() {
    const { port1, port2 } = new MessageChannel()
    const sent = new Map<string, Request>()
    const tab = intercept(port1, (data) => {
      const parsed = barrier && Protocol.parseClientWireMessage(data)
      if (barrier && parsed?._tag === "Valid" && parsed.message.kind === "Request") {
        const request = structuredClone(parsed.message)
        if (request.op.op === "Send" || request.op.op === "Interrupt") {
          barrier.requests.push(request)
          if (request.generation === "gen-1") sent.set(request.requestId, request)
        }
      }
      port1.postMessage(data)
    })
    const worker = intercept(port2, (data) => {
      const parsed = barrier && Protocol.parseWorkerWireMessage(data)
      if (barrier && parsed?._tag === "Valid" && parsed.message.kind === "Response") {
        const request = sent.get(parsed.message.requestId)
        if (request && parsed.message.ok) {
          Queue.offerUnsafe(barrier.held, request)
          return
        }
      }
      port2.postMessage(data)
    })
    if (connectPort) connectPort({ ports: [worker] })
    else pending.push(worker)
    return { port: tab }
  }
  const tab = Effect.gen(function* () {
    const page = BrowserStatechartClient.layerResident({
      workerUrl: "https://motive.local/send.js",
      workerName: "vision-send",
      workerFactory,
    })
    const context = yield* Layer.buildWithMemoMap(page, yield* Layer.makeMemoMap, yield* Effect.scope)
    const client = yield* BrowserSendChart.client.pipe(Effect.provideContext(context))
    const inspect = Context.get(context, BrowserInspect)
    return {
      composer: client(composerId),
      client,
      inspect,
      engine: Context.get(context, Engine.StatechartEngine),
    }
  })
  function boot(generationId: string, rpc: SendRpcClient) {
    return Effect.gen(function* () {
      const retire = yield* Deferred.make<void>()
      const layer = BrowserStatechartEngine.layer(browserRegistration(rpc), {
        generationId,
        beforeReady: Effect.void,
      }).pipe(
        Layer.provide(
          IndexedDbStorage.layer({
            database: "vision",
            namespace: "send",
            durability: "strict",
            indexedDB,
          }),
        ),
      )
      const worker = yield* Effect.forkScoped(
        BrowserStatechartEngine.runResident(layer, {
          worker: host,
          lockName: "vision-send",
          onRetire: Deferred.await(retire),
        }),
      )
      return { retire: Effect.andThen(Deferred.succeed(retire, undefined), Fiber.join(worker)) }
    })
  }
  return {
    tab,
    boot,
    hold: (gate: Barrier) => {
      barrier = gate
    },
  }
}

const firstRevision = { revision: 1, paragraph: "private A" }
const bothRevisions = [firstRevision, { revision: 2, paragraph: "private B" }]
const receiptA = { editId: "A", seq: 2 }
const retiredA = { editId: "A", positionSeq: 2 }
const submit = ({ edit, contentDigest }: SubmittedEdit) => ({
  instanceId: "thread",
  messageId: edit.editId,
  event: { _tag: "Submit", edit, contentDigest },
})

for (const expired of [false, true]) {
  const title = expired
    ? "ReceiptExpired leaves A blocked after the lost reply, without another append"
    : "Tab 2 retries A after both restarts, preserves draft B, then sends and retires B"
  it.effect(title, () =>
    Effect.gen(function* () {
      const file = yield* database
      const holdErasure = yield* Deferred.make<void>()
      const receiptTtlMs = expired ? 0 : 60000
      const first = yield* server(file, { holdFirstReply: true, holdErasure, receiptTtlMs })
      const pages = browser()
      const worker = yield* pages.boot("gen-1", first.rpc)
      const tab1 = yield* pages.tab
      const tab2 = yield* pages.tab
      yield* tab1.composer.start()
      expect(Option.getOrThrow(yield* tab2.inspect.headCheckpoint(editor)).seq).toBe(1)
      yield* tab1.composer.send.EditDraft({ draft: A })
      expect((yield* tab1.composer.send.SendDraft(A))._tag).toBe("Handled")

      const due = yield* Queue.take(first.authorized)
      expect(due).toMatchObject({ key: "t/A", evidence: { editId: "A" } })
      expect(first.stages).toEqual([A])
      expect(first.commands).toEqual([submit(A)])
      expect(first.preparations).toEqual([A.text])
      expect(yield* first.rows.receipts).toEqual([receiptA])
      expect(yield* first.rows.transcript).toEqual([firstRevision])
      const committed = yield* first.local.snapshot
      expect(Option.getOrThrow(committed.at(Send.Send))).toMatchObject({ head: 1, queue: [] })
      expect(due.commit.seq).toBe(committed.seq)
      expect(first.socket.writableCorked).toBeGreaterThan(0)
      expect(first.socket.writableLength).toBeGreaterThan(0)
      first.socket.destroy()
      const lost = retryOffer(yield* tab1.composer.awaitPresent(blocked))
      expect(lost.reason).toEqual({
        _tag: "ReplyLost",
        cause: expect.stringMatching(/^Socket(Close|Read)Error$/),
      })
      expect(lost).toMatchObject({ pending: A, queue: [A], draft: Option.some(A), retired: [] })

      yield* tab1.composer.send.EditDraft({ draft: B })
      const offer = { ...lost, draft: Option.some(B) }
      expect(yield* tab1.composer.read(retryOffer)).toEqual(Option.some(offer))
      const previous = yield* tab1.composer.snapshot
      // Seed a neighboring staged copy as a witness against over-broad cleanup.
      yield* first.stageEdit(B)
      yield* first.stop
      const disk = yield* Effect.gen(function* () {
        const rows = records(yield* driverStorage)
        return {
          owing: (yield* rows.duties).filter((job) => job.kind === "Acknowledge"),
          staged: yield* rows.staged,
          erased: yield* rows.erased,
          transcript: yield* rows.transcript,
          receipts: yield* rows.receipts,
        }
      }).pipe(Effect.provide(storage(file, receiptTtlMs)))
      expect(disk.owing).toMatchObject([
        {
          id: due.commit.id,
          seq: due.commit.seq,
          status: "delivering",
          attempts: 1,
        },
      ])
      const settlement = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Json))(
        disk.owing[0]?.payload_json ?? "null",
      )
      expect(settlement).toMatchObject({
        kind: "Settlement",
        operation: { _tag: "Acknowledge", key: "t/A", evidence: due.evidence },
      })
      expect(disk.staged).toEqual([A, B].map(({ edit, text }) => ({ submission: edit.submission, text })))
      expect(disk.erased).toEqual([])
      expect(disk.transcript).toEqual([firstRevision])
      expect(disk.receipts).toEqual([receiptA])

      const second = yield* server(file, { receiptTtlMs })
      expect(yield* Queue.take(second.authorized)).toEqual(due)
      expect(yield* Queue.take(second.erased)).toBe("t/A")
      const erasedA = { submission: "t/A", commitId: due.commit.id }
      expect(yield* second.rows.erased).toEqual([erasedA])
      expect(yield* second.rows.staged).toEqual([{ submission: "t/B", text: B.text }])
      expect(yield* second.remote.read("head")).toEqual(Option.some(1))
      yield* worker.retire
      const successor = yield* pages.boot("gen-2", second.rpc)
      const head = Option.getOrThrow(yield* tab2.inspect.headCheckpoint(editor))
      expect(head.seq).toBe(previous.seq)
      expect(yield* tab2.composer.read(retryOffer)).toEqual(Option.some(offer))
      expect((yield* tab2.composer.send.RetryDelivery())._tag).toBe("Handled")
      if (expired) {
        const failed = retryOffer(yield* tab2.composer.awaitPresent(blocked))
        expect(failed).toEqual({
          ...offer,
          reason: { _tag: "ReceiptExpired", address: "Submit", key: "A" },
        })
      } else {
        const restored = yield* tab2.composer.awaitPresent(idle)
        const state = Option.getOrThrow(restored.at(Composer))
        expect(state.retired).toEqual([retiredA])
        expect(state.queue).toEqual([])
        expect(state.draft).toEqual(Option.some(B))
      }
      expect(second.stages).toEqual([A])
      expect(second.commands).toEqual([submit(A)])
      expect(second.preparations).toEqual([])
      expect(yield* second.rows.receipts).toEqual([expired ? { editId: "A", seq: null } : receiptA])
      expect(yield* second.rows.transcript).toEqual([firstRevision])
      expect(yield* second.rows.staged).toEqual([{ submission: "t/B", text: B.text }])
      expect(yield* second.rows.erased).toEqual([erasedA])
      expect((yield* second.rows.duties).some((job) => job.id === due.commit.id)).toBe(false)

      if (!expired) {
        expect((yield* tab2.composer.send.SendDraft(B))._tag).toBe("Handled")
        const done = Option.getOrThrow((yield* tab1.composer.awaitPresent(idle)).at(Composer))
        expect(yield* Queue.take(second.erased)).toBe("t/B")
        const dueB = yield* Queue.take(second.authorized)
        expect(dueB).toMatchObject({ key: "t/B", evidence: { editId: "B" } })
        const receipts = yield* second.rows.receipts
        expect(receipts).toMatchObject([receiptA, { editId: "B" }])
        expect(receipts[1]?.seq).toBeGreaterThan(due.commit.seq)
        expect(done.retired).toEqual([retiredA, { editId: "B", positionSeq: receipts[1]?.seq }])
        expect(done.draft).toEqual(Option.none())
        expect(done.queue).toEqual([])
        expect(second.stages).toEqual([A, B])
        expect(second.commands).toEqual([submit(A), submit(B)])
        expect(second.preparations).toEqual([B.text])
        expect(yield* second.remote.read("head")).toEqual(Option.some(2))
        expect(yield* second.rows.transcript).toEqual(bothRevisions)
        expect(yield* second.rows.staged).toEqual([])
        expect(yield* second.rows.erased).toEqual([
          erasedA,
          { submission: "t/B", commitId: dueB.commit.id },
        ])
      }
      yield* successor.retire
    }).pipe(Effect.scoped, Effect.timeout("10 seconds"), TestClock.withLive),
  )
}

it.effect("a failed append retains A, its cause and B's place in the server queue until RetryNow", () =>
  Effect.gen(function* () {
    const preparing = yield* Deferred.make<void>()
    const fail = yield* Deferred.make<void>()
    let reject = true
    const live = yield* server(yield* database, {
      holdFirstReply: true,
      prepare: (_, persist) =>
        Effect.gen(function* () {
          if (!reject) return yield* persist
          yield* Deferred.succeed(preparing, undefined)
          yield* Deferred.await(fail)
          return yield* Effect.fail({ _tag: "Conflict" as const, at: 0 })
        }),
    })
    const pages = browser()
    const worker = yield* pages.boot("gen-1", live.rpc)
    const { composer } = yield* pages.tab
    yield* composer.start()
    yield* composer.send.EditDraft({ draft: A })
    yield* composer.send.SendDraft(A)
    yield* Deferred.await(preparing)
    yield* composer.send.EditDraft({ draft: B })
    yield* composer.send.SendDraft(B)
    const waiting = yield* composer.snapshot
    expect(Option.getOrThrow(waiting.at(Delivering)).pending).toEqual(A)
    expect(Option.getOrThrow(waiting.at(Composer))).toMatchObject({
      queue: [A, B],
      draft: Option.some(B),
      retired: [],
    })
    expect(live.commands).toEqual([submit(A)])
    live.socket.uncork()
    const admitted = Option.getOrThrow((yield* composer.awaitPresent(idle)).at(Composer))
    expect(admitted.retired.map(({ editId }) => editId)).toEqual(["A", "B"])
    expect(live.commands).toEqual([submit(A), submit(B)])
    expect(yield* live.remote.read("pending")).toEqual(Option.some(A.edit))
    const queue = [A.edit, B.edit]
    expect(Option.getOrThrow((yield* live.local.snapshot).at(Send.Send)).queue).toEqual(queue)

    yield* Deferred.succeed(fail, undefined)
    const stalled = Send.failure(yield* live.local.awaitPresent(Send.SendChart.at(Send.Blocked)))
    expect(stalled.pending).toEqual(A.edit)
    expect(stalled.queue).toEqual(queue)
    if (stalled.reason._tag !== "AppendFailed") throw new Error("Expected the original append failure")
    expect(Cause.findErrorOption(stalled.reason.cause)).toEqual(Option.some({ _tag: "Conflict", at: 0 }))
    expect(yield* live.remote.read("failure")).toEqual(Option.some(stalled))
    expect(yield* live.remote.read("head")).toEqual(Option.some(0))
    expect(live.preparations).toEqual([A.text, A.text, A.text])
    expect(yield* live.rows.transcript).toEqual([])
    expect(yield* live.rows.erased).toEqual([])

    reject = false
    const receipt = yield* live.remote.send.RetryNow()
    const erased = [yield* Queue.take(live.erased), yield* Queue.take(live.erased)]
    expect(erased.sort()).toEqual(["t/A", "t/B"])
    expect(live.stages).toEqual([A, B])
    expect(live.preparations).toEqual([A.text, A.text, A.text, A.text, B.text])
    expect(yield* live.remote.read("head", { after: receipt.position })).toEqual(Option.some(2))
    expect(yield* live.remote.read("failure")).toEqual(Option.none())
    expect(yield* live.rows.transcript).toEqual(bothRevisions)
    expect(Option.getOrThrow((yield* live.local.snapshot).at(Send.Send)).queue).toEqual([])
    yield* worker.retire
  }).pipe(Effect.scoped, Effect.timeout("10 seconds"), TestClock.withLive),
)

it.effect(
  "a late preparation after Deadline cannot finish RetryNow or release its grant",
  () =>
    Effect.gen(function* () {
      const attempts = yield* Queue.unbounded<Resource.Grant>()
      const first = yield* Deferred.make<void>()
      const second = yield* Deferred.make<void>()
      let attempt = 0
      const live = yield* server(yield* database, {
        // An external store can finish an already-issued operation after cancellation.
        prepare: (grant, persist) =>
          Effect.uninterruptible(
            Effect.gen(function* () {
              const barrier = ++attempt === 1 ? first : second
              yield* Queue.offer(attempts, grant)
              yield* Deferred.await(barrier)
              return yield* persist
            }),
          ),
      })
      yield* Effect.addFinalizer(() =>
        Effect.andThen(Deferred.succeed(first, undefined), Deferred.succeed(second, undefined)),
      )
      yield* live.rpc.Stage(A)
      yield* live.remote.send.Submit(Send.staged(A.edit, A.text))
      const old = yield* Queue.take(attempts)
      const grant1 = live.grants.get(old.arming)
      if (!grant1) throw new Error("Attempt 1 did not acquire its submission")
      yield* TestClock.adjust(30000)
      const timedOut = Send.failure(yield* live.local.awaitPresent(Send.SendChart.at(Send.Blocked)))
      expect(timedOut).toEqual({ pending: A.edit, reason: { _tag: "TimedOut" }, queue: [A.edit] })
      yield* live.remote.send.RetryNow()
      const current = yield* Queue.take(attempts)
      const grant2 = live.grants.get(current.arming)
      if (!grant2) throw new Error("Attempt 2 did not acquire its submission")
      expect(grant2.id).not.toBe(grant1.id)
      expect(grant2.arming).not.toBe(grant1.arming)
      // The first attempt still runs, so it keeps its grant.
      expect(live.released.has(grant1.id)).toBe(false)

      yield* Deferred.succeed(first, undefined)
      // Abandon returns this ID only after deleting the row written by the late operation.
      expect(yield* Queue.take(live.abandoned)).toBe(old.id)
      yield* Queue.take(live.releases).pipe(Effect.repeat({ until: (id) => id === grant1.id }))
      expect(live.released.get(grant1.id)).toBe("Cancelled")
      const stillSending = yield* live.local.snapshot
      expect(Option.getOrThrow(stillSending.at(Send.Sending)).pending).toEqual(A.edit)
      expect(Option.getOrThrow(stillSending.at(Send.Send)).head).toBe(0)
      expect(stillSending.activities).toMatchObject([{ ref: current.arming, status: "Running" }])
      const ledger = Send.SendChart.resource(Send.Submission).ledger
      const held = Option.getOrThrow(yield* live.local.read(ledger)).requests
      const granted = held.find(
        ({ claimant }) => claimant.ref === grant2.arming && claimant.attempt === grant2.attempt,
      )
      expect(granted).toMatchObject({ status: "Granted", key: "t/A" })
      expect(live.released.has(grant2.id)).toBe(false)
      expect(yield* live.rows.transcript).toEqual([])
      expect(yield* live.rows.erased).toEqual([])

      yield* Deferred.succeed(second, undefined)
      expect(yield* Queue.take(live.erased)).toBe("t/A")
      yield* Queue.take(live.releases).pipe(Effect.repeat({ until: (id) => id === grant2.id }))
      expect(live.released.get(grant2.id)).toBe("Succeeded")
      expect(yield* live.remote.read("head")).toEqual(Option.some(1))
      expect(yield* live.rows.transcript).toEqual([firstRevision])
      expect(live.preparations).toEqual([A.text, A.text])
    }).pipe(Effect.scoped),
  10000,
)

it.effect(
  "reusing A with changed content reaches the server and surfaces Submit Conflict in the worker",
  () =>
    Effect.gen(function* () {
      const live = yield* server(yield* database, { holdFirstReply: true })
      const pages = browser()
      const worker = yield* pages.boot("gen-1", live.rpc)
      const { composer } = yield* pages.tab
      yield* composer.start()
      yield* composer.send.EditDraft({ draft: A })
      yield* composer.send.SendDraft(A)
      expect(yield* Queue.take(live.erased)).toBe("t/A")
      const changed = submitted("A", "different material")
      expect(changed.contentDigest).not.toBe(A.contentDigest)
      // A receipt for the original bytes cannot clear even a draft that reused A's key.
      yield* composer.send.EditDraft({ draft: changed })
      live.socket.uncork()
      const settled = Option.getOrThrow((yield* composer.awaitPresent(idle)).at(Composer))
      expect(settled.draft).toEqual(Option.some(changed))
      expect(settled.retired).toEqual([retiredA])
      // Use an independent local receipt space so the browser cannot reject the key first.
      const other = (yield* pages.tab).client(Statechart.id("other-editor"))
      yield* other.start()
      yield* other.send.EditDraft({ draft: changed })
      expect((yield* other.send.SendDraft(changed))._tag).toBe("Handled")
      expect(retryOffer(yield* other.awaitPresent(blocked))).toEqual({
        reason: { _tag: "Conflict", address: "Submit", key: "A" },
        pending: changed,
        queue: [changed],
        draft: Option.some(changed),
        retired: [],
      })
      expect(live.commands).toEqual([submit(A), submit(changed)])
      expect(live.stages).toEqual([A, changed])
      expect(live.preparations).toEqual([A.text])
      expect(yield* live.rows.receipts).toEqual([receiptA])
      expect(yield* live.rows.transcript).toEqual([firstRevision])
      expect(yield* live.rows.staged).toEqual([])
      expect(yield* live.remote.read("head")).toEqual(Option.some(1))
      yield* worker.retire
    }).pipe(Effect.scoped, Effect.timeout("10 seconds"), TestClock.withLive),
)

it.effect(
  "generation loss reports unknown unkeyed outcomes and replays only the original keyed bytes",
  () =>
    Effect.gen(function* () {
      const live = yield* server(yield* database)
      const pages = browser()
      const first = yield* pages.boot("gen-1", live.rpc)
      const { client, engine, inspect, composer } = yield* pages.tab
      const unkeyed = client(Statechart.id("unkeyed"))
      const interrupted = client(Statechart.id("interrupt"))
      const raw = client(Statechart.id("raw"))
      for (const handle of [composer, unkeyed, interrupted, raw]) yield* handle.start()
      yield* composer.send.EditDraft({ draft: A })

      // Drop only the four successful replies. Retirement and its acknowledgement
      // still cross the real ports, with all four callers waiting for an answer.
      const held = yield* Queue.unbounded<Request>()
      const requests: Request[] = []
      pages.hold({ held, requests })
      const edit = yield* Effect.forkScoped(Effect.flip(unkeyed.send.EditDraft({ draft: B })))
      const stop = yield* Effect.forkScoped(Effect.flip(interrupted.interrupt))
      const send = yield* Effect.forkScoped(composer.send.SendDraft(A))
      const draft = { ...B }
      const event = Object.assign({ _tag: "EditDraft", draft }, { [Engine.EventPrimaryKeyTypeId]: "raw-B" })
      const sendRaw = yield* Effect.forkScoped(engine.send(raw.chartName, raw.id, event))
      const waiting = yield* Queue.takeN(held, 4)
      expect(waiting).toHaveLength(4)
      expect(requests).toHaveLength(4)
      expect(waiting.every((request) => request.generation === "gen-1")).toBe(true)
      const original = (id: string) =>
        waiting.find(({ op }) => "instanceId" in op && op.instanceId === id)?.op
      expect(original(unkeyed.id)).toEqual({
        op: "Send",
        chartName: editor.chartName,
        instanceId: unkeyed.id,
        event: { _tag: "EditDraft", draft: B },
      })
      expect(original(interrupted.id)).toEqual({
        op: "Interrupt",
        chartName: editor.chartName,
        instanceId: interrupted.id,
      })
      expect(original(composer.id)).toEqual({
        op: "Send",
        ...editor,
        messageId: "A",
        primaryKeyHeader: deriveBrowserEventPrimaryKey("SendDraft", "A"),
        event: { _tag: "SendDraft", ...A },
      })
      expect(original(raw.id)).toEqual({
        op: "Send",
        chartName: editor.chartName,
        instanceId: raw.id,
        event: { _tag: "EditDraft", draft: B },
        messageId: "raw-B",
      })
      draft.text = "mutated by the caller after posting"
      const before = yield* composer.awaitPresent(idle)
      expect(Option.getOrThrow(before.at(Composer)).retired).toEqual([retiredA])
      expect(yield* Queue.take(live.erased)).toBe("t/A")
      yield* first.retire
      const second = yield* pages.boot("gen-2", live.rpc)

      expect(yield* Fiber.join(edit)).toMatchObject({
        _tag: "GenerationOutcomeUnknown",
        generation: "gen-1",
        operation: "Send",
        instanceId: unkeyed.id,
      })
      expect(yield* Fiber.join(stop)).toMatchObject({
        _tag: "GenerationOutcomeUnknown",
        generation: "gen-1",
        operation: "Interrupt",
        instanceId: interrupted.id,
      })
      expect(yield* Fiber.join(send)).toMatchObject({ _tag: "Handled", position: { seq: 3 } })
      expect(yield* Fiber.join(sendRaw)).toMatchObject({
        outcome: "Handled",
        address: "EditDraft",
        key: "raw-B",
        position: { seq: 2 },
      })
      const retries = requests.filter((request) => request.generation === "gen-2")
      expect(requests).toHaveLength(6)
      expect(retries.map(({ op }) => JSON.stringify(op)).sort()).toEqual(
        [JSON.stringify(original(composer.id)), JSON.stringify(original(raw.id))].sort(),
      )
      expect(Option.getOrThrow(yield* inspect.headCheckpoint(editor)).seq).toBe(before.seq)
      expect(Option.getOrThrow((yield* composer.snapshot).at(Composer)).retired).toEqual([retiredA])
      for (const handle of [raw, unkeyed]) {
        const snapshot = yield* handle.snapshot
        expect(snapshot.seq).toBe(2)
        expect(Option.getOrThrow(snapshot.at(Composer)).draft).toEqual(Option.some(B))
      }
      expect(yield* interrupted.snapshot).toMatchObject({ _tag: "Interrupted", seq: 2 })
      expect(live.commands).toEqual([submit(A)])
      expect(yield* live.rows.transcript).toEqual([firstRevision])
      yield* second.retire
    }).pipe(Effect.scoped, Effect.timeout("10 seconds"), TestClock.withLive),
)
