import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { Socket } from "node:net"
import { Statechart, type Resource } from "@radiantops/motive"
import { layerSingle, RecoveryReadiness } from "@radiantops/motive-cluster"
import { StatechartStorage, driverStorage } from "@radiantops/motive-storage/internal"
import { Deferred, Effect, Layer, Option, Schema } from "effect"
import { HttpRouter } from "effect/http"
import { RpcSerialization, RpcServer } from "effect/rpc"
// The workspace's RPC transport already installs the Node adapter.
import * as NodeHttpServer from "../../motive-rpc/node_modules/@effect/platform-node/dist/NodeHttpServer.js"
import * as Send from "../../motive/fixtures/Send.js"
import { SendRpcGroup, SendViewRpc, StagingRpc, SubmittedEdit } from "./vision-send-model.js"

const [, , filename, portArg] = process.argv
assert(filename && portArg)
const port = Number(portArg)
const crash = port === 0
const web = createServer()
let socket: Socket | undefined
web.on("upgrade", (request) => {
  assert.equal(request.url, "/rpc")
  assert.equal(request.headers.upgrade?.toLowerCase(), "websocket")
  assert.equal(request.socket.remoteAddress, "127.0.0.1")
  report("origin", request.headers.origin)
  socket = request.socket
})

function report(kind: string, value: unknown) {
  assert(typeof process.send === "function")
  process.send({ kind, value })
}

const program = Effect.gen(function* () {
  const store = yield* driverStorage
  const { sql } = store.db
  yield* sql`CREATE TABLE IF NOT EXISTS submissions (
    submission TEXT PRIMARY KEY, text TEXT, digest TEXT NOT NULL, erased_by TEXT UNIQUE)`
  yield* sql`CREATE TABLE IF NOT EXISTS transcript (
    revision INTEGER PRIMARY KEY, paragraph TEXT NOT NULL, prepared_by TEXT UNIQUE, published_by TEXT UNIQUE)`

  // A retry can restage the same bytes, but must never resurrect erased material.
  const stage = ({ edit, text, contentDigest }: SubmittedEdit) =>
    sql`INSERT INTO submissions (submission,text,digest)
      VALUES (${edit.submission},${text},${contentDigest})
      ON CONFLICT(submission) DO NOTHING`.pipe(Effect.orDie, Effect.asVoid)
  const staging = StagingRpc.toLayer({
    Stage: (edit) => Effect.tap(stage(edit), () => Effect.sync(() => report("stage", edit))),
  })
  const held = yield* Deferred.make<Resource.Commit>()
  const neighbor = yield* Deferred.make<unknown>()
  if (crash)
    process.once("message", (value: unknown) => Deferred.doneUnsafe(neighbor, Effect.succeed(value)))
  const submission = Send.Submission.toLayer(
    Send.Submission.of({
      acquire: ({ key }) =>
        Effect.gen(function* () {
          const [row] = yield* sql<{ text: string }>`SELECT text FROM submissions
            WHERE submission=${key} AND text IS NOT NULL`.pipe(Effect.orDie)
          if (!row) return yield* Effect.fail({ _tag: "Unreadable" as const, key })
          return row
        }),
      release: () => Effect.void,
      releaseGrant: () => Effect.void,
      settle: ({ _tag, key, commit, evidence }) =>
        Effect.gen(function* () {
          assert.equal(_tag, "Acknowledge")
          assert(evidence && key === "t/" + evidence.editId)
          report("acknowledge", { key, commit, evidence })
          if (crash && key === "t/A") {
            yield* Deferred.succeed(held, commit)
            return yield* Effect.never
          }
          yield* sql`UPDATE submissions SET text=NULL,erased_by=${commit.id}
            WHERE submission=${key} AND erased_by IS NULL`.pipe(Effect.orDie)
          report("erased", key)
        }),
    }),
  )
  const transcript = Send.Transcript.toLayer(
    Send.Transcript.of({
      prepare: ({ material, grant }) => {
        const revision = material.base + 1
        report("prepare", material)
        return sql`INSERT INTO transcript (revision,paragraph,prepared_by)
          VALUES (${revision},${material.append},${grant.id}) ON CONFLICT(prepared_by) DO NOTHING`.pipe(
          Effect.orDie,
          Effect.as(revision),
        )
      },
      abandon: ({ grant }) =>
        sql`DELETE FROM transcript WHERE prepared_by=${grant.id} AND published_by IS NULL`.pipe(
          Effect.orDie,
          Effect.asVoid,
        ),
      settle: ({ _tag, key, commit }) =>
        _tag === "Publish"
          ? sql`UPDATE transcript SET published_by=${commit.id}
              WHERE revision=${key} AND published_by IS NULL`.pipe(Effect.orDie, Effect.asVoid)
          : Effect.die("Unexpected transcript settlement"),
    }),
  )
  const resources = Layer.mergeAll(
    submission,
    transcript,
    Layer.succeed(Send.DecodeRevision)(Number),
    Layer.succeed(Send.EncodeRevision)(String),
  )
  const handlers = SendViewRpc.toLayer({
    authorize: (request) =>
      Effect.sync(() => {
        if (request.operation !== "send") return
        assert(socket)
        // Stop outbound frames before dispatch, leaving inbound traffic and the
        // entire decision, publication and acknowledgement path untouched.
        if (crash) socket.cork()
        report("submit", request.payload)
      }),
  })
  const routes = RpcServer.layerHttp({ group: SendRpcGroup, path: "/rpc", protocol: "websocket" }).pipe(
    Layer.provide(Layer.merge(handlers, staging)),
    Layer.provide(RpcSerialization.layerJson),
  )
  const server = HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port })),
  )

  return yield* Effect.gen(function* () {
    yield* Send.AuditChart.register({ activities: { Scan: () => Effect.void } })
    yield* Send.SendChart.register({
      activities: { Write: Send.write },
      timers: { Deadline: ({ input }) => input.milliseconds },
      retries: { Backoff: ({ input }) => ({ times: input.limit }) },
    })
    yield* (yield* RecoveryReadiness).awaitReady
    const thread = (yield* Send.SendChart.client)(Statechart.id("thread"))
    if (crash) yield* thread.start({ thread: "t", head: 0 })
    const { head } = Option.getOrThrow((yield* thread.snapshot).at(Send.Send))
    yield* Layer.build(server)
    const address = web.address()
    assert(address && typeof address !== "string")
    report("ready", { port: address.port, head, pid: process.pid })
    if (crash) {
      const commit = yield* Deferred.await(held)
      const snapshot = yield* thread.snapshot
      assert.equal(snapshot.seq, commit.seq)
      assert.equal(Option.getOrThrow(snapshot.at(Send.Send)).head, 1)
      assert(socket && socket.writableCorked > 0 && socket.writableLength > 0)
      const bytes = socket.writableLength
      socket.destroy()
      report("dropped", { seq: snapshot.seq, bytes })
      // Stage the draft witnessed by both tabs without submitting it yet.
      const edit = yield* Schema.decodeUnknownEffect(SubmittedEdit)(yield* Deferred.await(neighbor))
      yield* stage(edit)
      report("seeded", edit.edit.submission)
    }
    return yield* Effect.never
  }).pipe(Effect.provide(resources))
})

const storage = StatechartStorage.layerSqlite({ filename }, { prefix: "vision", receiptTtlMs: 60000 })
const cluster = layerSingle().pipe(Layer.provideMerge(storage))
await Effect.runPromise(program.pipe(Effect.provide(cluster), Effect.scoped))
