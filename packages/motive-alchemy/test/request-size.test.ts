import { createHash } from "node:crypto"
import { createServer } from "node:http"
import { type AddressInfo, connect as dial } from "node:net"
import type { Duplex } from "node:stream"
import { WebSocket as NodeWebSocket } from "@effect/platform-node/NodeWS"
import { expect, it } from "@effect/vitest"
import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import * as App from "@radiantops/motive-alchemy"
import { connect, type RequestTooLarge } from "@radiantops/motive-alchemy/client"
import * as Node from "@radiantops/motive-alchemy/node"
import {
  Cause,
  ConfigProvider,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Schedule,
  Schema,
  Stream,
} from "effect"
import type { RpcClientError } from "effect/rpc"
import { Socket } from "effect/socket"
import { TestClock } from "effect/testing"
import { expectTypeOf } from "vitest"

const Write = Schema.TaggedStruct("Write", { text: Schema.String })
const rules = Rules.of<typeof Note>()
class Note extends State.Atomic<Note>()("Note", {
  size: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = rules(this, ({ on }) => [
    on(Write).update(Note, ({ event }) => ({ size: event.text.length })),
  ])
}
const chart = Statechart.make(Note, { accepts: [Write] })
const size = chart.select(
  Query.gen(function* () {
    return (yield* Note).size
  }),
)
const surface = View.make(chart)
  .withView("size", size, { schema: Schema.Int, error: Schema.Never })
  .withSend(Write)
const app = App.make({
  name: "notes",
  registrations: chart.toLayer(),
  rpc: [App.expose(surface, { authorize: () => Effect.void })],
  beforeServe: Effect.gen(function* () {
    yield* (yield* chart.client)(Statechart.id("1")).start()
  }),
})
const host = "127.0.0.1"
const serve = (options?: App.NodeServerOptions) =>
  Node.serve(app, { host, port: 0, storage: { kind: "sqlite", sqlitePath: ":memory:" }, ...options })
const small = 65536
const live = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(Effect.timeout("20 seconds"), Effect.scoped, TestClock.withLive)

/** What a View shows, one value at a time, and why it ended. */
const watch = <E>(view: Stream.Stream<Option.Option<number>, E>) =>
  Effect.gen(function* () {
    const values = yield* Queue.unbounded<number>()
    const ended = yield* view.pipe(
      Stream.runForEach((value) => Queue.offer(values, Option.getOrThrow(value))),
      Effect.flip,
      Effect.forkScoped,
    )
    return { next: Queue.take(values), ended }
  })
const closed = (code: number) => ({ _tag: "RpcClientError", reason: { _tag: "SocketCloseError", code } })

it.effect("counts the bytes of a request, and sends one that is exactly as large as allowed", () =>
  Effect.gen(function* () {
    // The server has the same limit, so it would refuse what the client counts wrong.
    const server = yield* serve({ maxRequestSize: small })
    const note = (yield* connect([surface], server.rpcUrl, { maxRequestSize: small })).Note("1")
    // Requests have a number. It keeps two digits from here on.
    for (let i = 0; i < 10; i++) yield* note.read("size")
    for (const letter of ["x", "ü", "語", "😀", '"', "\\", "\n", "\0", "\ud83d", "\u2028"]) {
      const each = Buffer.byteLength(JSON.stringify(letter)) - 2
      const refused = (text: string) =>
        note.send.Write({ text }).pipe(
          Effect.as({ bytes: 0, maxBytes: 0 }),
          Effect.catchTag("RequestTooLarge", ({ bytes, maxBytes }) => Effect.succeed({ bytes, maxBytes })),
        )
      const rest = (yield* refused(letter.repeat(small))).bytes - small * each
      const times = Math.floor((small - rest) / each)
      const text = letter.repeat(times) + "x".repeat(small - rest - times * each)
      expect(yield* refused(text + "x")).toEqual({ bytes: small + 1, maxBytes: small })
      expect(yield* note.send.Write({ text })).toMatchObject({ _tag: "Handled" })
      expect(yield* note.read("size")).toEqual(Option.some(text.length))
    }
  }).pipe(live),
)

it.effect("fails only the send if the client allows less than the server", () =>
  Effect.gen(function* () {
    const server = yield* serve()
    const note = (yield* connect([surface], server.rpcUrl, { maxRequestSize: small })).Note("1")
    const view = yield* watch(note.observe("size"))
    expect(yield* view.next).toBe(0)
    const send = note.send.Write({ text: "x".repeat(small) })
    expectTypeOf<
      Extract<Effect.Error<typeof send>, RequestTooLarge | RpcClientError.RpcClientError>
    >().toEqualTypeOf<RequestTooLarge | RpcClientError.RpcClientError>()
    // A read sends nothing of the application's, so its type does not have the error.
    const read = note.read("size")
    expectTypeOf<Extract<Effect.Error<typeof read>, RequestTooLarge>>().toEqualTypeOf<never>()
    const answer = yield* send.pipe(
      Effect.catchTag("RequestTooLarge", ({ bytes, maxBytes }) => Effect.succeed({ bytes, maxBytes })),
    )
    expect(answer).toEqual({ bytes: expect.any(Number), maxBytes: small })
    expect((yield* Effect.flip(send)).message).toContain("raise maxRequestSize in connect, on the server")
    // The same View still delivers, over the same connection.
    yield* note.send.Write({ text: "short" })
    expect(yield* view.next).toBe(5)
  }).pipe(live),
)

it.effect("closes the connection with 1009 if the client allows more than the server", () =>
  Effect.gen(function* () {
    const server = yield* serve({ maxRequestSize: small })
    const note = (yield* connect([surface], server.rpcUrl)).Note("1")
    const view = yield* watch(note.observe("size"))
    expect(yield* view.next).toBe(0)
    expect(yield* Effect.flip(note.send.Write({ text: "x".repeat(small) }))).toMatchObject(closed(1009))
    // Every other call on the connection fails too. The next one connects again.
    expect(yield* Fiber.join(view.ended)).toMatchObject(closed(1009))
    const again = yield* note.read("size").pipe(Effect.retry(Schedule.spaced("50 millis")))
    expect(again).toEqual(Option.some(0))
  }).pipe(live),
)

// A browser sends its own Origin and cookies. Node has to be told.
const browser = (origin: string) => {
  const open = (url: string) => new NodeWebSocket(url, { headers: { Origin: origin } })
  // @effect-diagnostics-next-line unstableApiUsage:off
  return Layer.succeed(Socket.WebSocketConstructor, open)
}

for (const [name, gatewaySize, serverSize] of [
  ["gateway", small, 2 ** 25],
  ["server behind the gateway", 2 ** 25, small],
] as const)
  it.effect("closes the connection with 1009 if the client allows more than the " + name, () =>
    Effect.gen(function* () {
      const server = yield* serve({ maxRequestSize: serverSize })
      const gateway = yield* Node.serveGateway({
        originUrl: server.url,
        allowInsecureLoopback: true,
        authenticateSession: () => Effect.succeed({}),
        maxRequestSize: gatewaySize,
      })
      const target = { url: gateway.rpcUrl, webSocket: browser(gateway.url) }
      const note = (yield* connect([surface], target, { maxRequestSize: 2 ** 25 })).Note("1")
      const view = yield* watch(note.observe("size"))
      expect(yield* view.next).toBe(0)
      // Most of it is still on its way when the limit is passed.
      expect(yield* Effect.flip(note.send.Write({ text: "x".repeat(2 ** 24) }))).toMatchObject(closed(1009))
      expect(yield* Fiber.join(view.ended)).toMatchObject(closed(1009))
      const next = (yield* connect([surface], target)).Note("1")
      expect(yield* next.read("size")).toEqual(Option.some(0))
    }).pipe(live),
  )

/** A gateway in front of a server that answers the upgrade and nothing else. The
 * test sends what comes after that by hand, so that messages can cross. */
const byHand = Effect.gen(function* () {
  const upgraded = yield* Deferred.make<Duplex>()
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => createServer()),
    (server) => Effect.sync(() => server.close()),
  )
  server.on("upgrade", (request, socket) => {
    const key = request.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    const accept = createHash("sha1").update(key).digest("base64")
    socket.on("error", () => {})
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    Deferred.doneUnsafe(upgraded, Effect.succeed(socket))
  })
  yield* Effect.callback<void>((resume) => {
    server.listen(0, host, () => resume(Effect.void))
  })
  const gateway = yield* Node.serveGateway({
    originUrl: `http://${host}:${(server.address() as AddressInfo).port}`,
    allowInsecureLoopback: true,
    authenticateSession: () => Effect.succeed({}),
    maxRequestSize: small,
  })
  const origin = Effect.acquireRelease(Deferred.await(upgraded), (socket) =>
    Effect.sync(() => socket.destroy()),
  )
  return { gateway, origin }
})
const arrives = (socket: Duplex) =>
  Effect.callback<Buffer>((resume) => {
    socket.once("data", (data) => resume(Effect.succeed(data)))
  })
const tooLarge = Buffer.from([0x88, 2, 1009 >> 8, 1009 & 255])

it.effect("lets the gateway's 1009 arrive while the server keeps sending", () =>
  Effect.gen(function* () {
    const { gateway, origin } = yield* byHand
    const browser = yield* Effect.acquireRelease(
      Effect.sync(() => dial({ port: gateway.port, host, allowHalfOpen: true })),
      (socket) => Effect.sync(() => socket.destroy()),
    )
    browser.on("error", () => {})
    browser.write(
      `GET /rpc HTTP/1.1\r\nHost: ${new URL(gateway.url).host}\r\nOrigin: ${gateway.url}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${"A".repeat(22)}==\r\n\r\n`,
    )
    expect(String(yield* arrives(browser))).toContain("HTTP/1.1 101")
    const server = yield* origin
    const ended = yield* Deferred.make<void>()
    server.once("close", () => Deferred.doneUnsafe(ended, Effect.void))
    // The start of a request of 16 MiB. The gateway refuses it, and closes the server's side.
    const length = Buffer.alloc(8)
    length.writeBigUInt64BE(2n ** 24n)
    browser.write(Buffer.concat([Buffer.from([0x81, 0xff]), length, Buffer.alloc(4)]))
    expect(yield* arrives(browser)).toEqual(tooLarge)
    // The server had one more message on its way.
    yield* arrives(server)
    server.write(Buffer.from([0x81, 2, 0x7b, 0x7d, 0x88, 2, 1000 >> 8, 1000 & 255]))
    server.end()
    yield* Deferred.await(ended)
    // The browser is still sending. If the gateway has cut it off, this fails, and
    // a real browser reports a lost connection.
    const sent = yield* Effect.callback<Error | null | undefined>((resume) => {
      browser.write(Buffer.alloc(2 ** 24), (error) => resume(Effect.succeed(error)))
    })
    expect(sent ?? "sent").toBe("sent")
  }).pipe(live),
)

it.effect("lets the server's 1009 arrive while the browser keeps sending", () =>
  Effect.gen(function* () {
    const { gateway, origin } = yield* byHand
    const closed = yield* Deferred.make<number>()
    const answered = yield* Deferred.make<void>()
    const browser = yield* Effect.acquireRelease(
      Effect.sync(() => new NodeWebSocket(gateway.rpcUrl, { headers: { Origin: gateway.url } })),
      (socket) => Effect.sync(() => socket.terminate()),
    )
    browser.on("error", () => {})
    browser.once("pong", () => Deferred.doneUnsafe(answered, Effect.void))
    browser.once("close", (code) => {
      Deferred.doneUnsafe(closed, Effect.succeed(code))
      Deferred.doneUnsafe(answered, Effect.void)
    })
    const server = yield* origin
    server.write(tooLarge)
    // The gateway confirms the close, and waits for the server to end the connection.
    yield* arrives(server)
    browser.send("{}")
    browser.ping()
    yield* Deferred.await(answered)
    server.end()
    expect(yield* Deferred.await(closed)).toBe(1009)
  }).pipe(live),
)

it.effect("takes the limit from the option, then from the environment, and checks it", () =>
  Effect.gen(function* () {
    const environment = (value: string) =>
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown({ MOTIVE_MAX_REQUEST_SIZE: value }),
      )
    const accepts = (server: Node.RunningNodeHost) =>
      Effect.gen(function* () {
        const note = (yield* connect([surface], server.rpcUrl, { maxRequestSize: 2 ** 23 })).Note("1")
        return Exit.isSuccess(yield* Effect.exit(note.send.Write({ text: "x".repeat(2 ** 22) })))
      })
    expect(yield* accepts(yield* serve())).toBe(false)
    expect(yield* accepts(yield* environment("8388608")(serve()))).toBe(true)
    expect(yield* accepts(yield* environment("8388608")(serve({ maxRequestSize: small })))).toBe(false)
    const wrong = { _tag: "InvalidDeploymentConfigError", field: "maxRequestSize" }
    expect(yield* Effect.flip(environment("1000")(serve()))).toMatchObject(wrong)
    for (const maxRequestSize of [small - 1, 1e6 + 0.5, 2 ** 30 + 1]) {
      expect(yield* Effect.flip(serve({ maxRequestSize }))).toMatchObject(wrong)
      const gateway = Node.serveGateway({
        originUrl: "https://notes.example.org",
        publicUrl: "https://example.org",
        authenticateSession: () => Effect.succeed({}),
        maxRequestSize,
      })
      expect(yield* Effect.flip(gateway)).toMatchObject(wrong)
      const client = yield* Effect.exit(connect([surface], "ws://localhost/rpc", { maxRequestSize }))
      expect(Exit.isFailure(client) && Cause.squash(client.cause)).toMatchObject(wrong)
    }
  }).pipe(live),
)

it.effect("answers an HTTP request without reading its body", () =>
  Effect.gen(function* () {
    const server = yield* serve()
    for (const [path, status] of [
      ["/rpc", 426],
      ["/healthz", 200],
      ["/nowhere", 404],
    ] as const) {
      // The body never comes, so only a server that doesn't wait for it can answer.
      const answer = yield* Deferred.make<string>()
      const socket = yield* Effect.acquireRelease(
        Effect.sync(() => dial(server.port, host)),
        (socket) => Effect.sync(() => socket.destroy()),
      )
      socket.once("data", (data) => Deferred.doneUnsafe(answer, Effect.succeed(String(data))))
      socket.write(`POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1073741824\r\n\r\n{`)
      expect(yield* Deferred.await(answer)).toContain("HTTP/1.1 " + status)
    }
  }).pipe(live),
)
