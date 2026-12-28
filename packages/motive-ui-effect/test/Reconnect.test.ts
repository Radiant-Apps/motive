import { once } from "node:events"
import type { Duplex } from "node:stream"
import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema, Stream } from "effect"
import { RpcClientError } from "effect/rpc"
import { TestClock } from "effect/testing"
import { Statechart, StatechartEngine, View } from "@radiantops/motive"
import { AccessDenied, ViewRpc } from "@radiantops/motive-rpc"
import { ChartUI, fromView } from "@radiantops/motive-ui-effect"
import { layer, play, TestHost } from "@radiantops/motive-ui-effect/testing"
import { connect } from "../../motive-rpc/test/transport.js"
import { Assigned, owner, TicketChart } from "../../motive/fixtures/Ticket.js"

const Fault = Schema.Union([AccessDenied, RpcClientError.RpcClientError])
const { RuntimeStopped } = StatechartEngine
const Live = Layer.mergeAll(StatechartEngine.layerMemory, layer)

const started = Effect.gen(function* () {
  yield* TicketChart.register()
  const local = (yield* TicketChart.client)(Statechart.id("42"))
  yield* local.start({ ticketId: "T-42" })
  yield* local.send.Assign({ assignee: "Sam" })
  return local
})

// Time stands still for the retries until a test moves it. The sockets are
// real, so their messages need a moment of real time.
const pause = TestClock.withLive(Effect.sleep("20 millis"))
const elapse = Effect.fnUntraced(function* (seconds: number) {
  for (let i = 0; i < seconds * 2; i++) {
    yield* TestClock.adjust("500 millis")
    yield* pause
  }
})

let panels = 0
/** One component on its own real connection, already showing Sam. */
const open = Effect.fnUntraced(function* (
  protocol: "websocket" | "http",
  authorize: () => Effect.Effect<void, StatechartEngine.RuntimeStopped> = () => Effect.void,
) {
  const surface = View.make(TicketChart).withView("owner", TicketChart.at(Assigned).select(owner), {
    schema: Schema.String,
    error: RuntimeStopped,
    authorize,
  })
  const endpoint = ViewRpc.make(surface)
  // A server that lets the reader in and has nothing to say.
  let silent = false
  const engine = yield* StatechartEngine.StatechartEngine
  const { rpc, sockets, cut, refuse } = yield* connect(protocol, endpoint.group).pipe(
    Effect.provide(endpoint.toLayer(ViewRpc.allowAll)),
    Effect.provideService(StatechartEngine.StatechartEngine, {
      ...engine,
      observeView: (...args) => Stream.suspend(() => (silent ? Stream.empty : engine.observeView(...args))),
    }),
  )
  const handle = endpoint.client(rpc, "42")
  const opens: unknown[] = []
  const failures: unknown[] = []
  const counted = {
    ...handle,
    observe: (view: "owner", options: { after?: { seq: number }; positioned: true }) =>
      Stream.suspend(() => {
        opens.push(options.after?.seq)
        return handle
          .observe(view, options as never)
          .pipe(Stream.tapError((error) => Effect.sync(() => void failures.push(error))))
      }),
  } as unknown as typeof handle
  const view = fromView(surface, counted, "owner", { session: {}, fault: Fault })
  const ui = yield* play(
    ChartUI.view({
      name: "Reconnect" + panels++,
      chart: view,
      queries: { owner: view },
      view: (h) =>
        h.p.children(
          ChartUI.render(h.queries.owner, {
            initial: () => "Loading",
            failure: () => "Hidden",
            absent: () => "Unassigned",
            present: (who, waiting) => who + (waiting ? " (reconnecting)" : ""),
          }),
        ),
    }),
    {},
  )
  const reads = Effect.fnUntraced(function* (text: string) {
    for (let i = 0; i < 200; i++) {
      yield* TestHost.settle
      if (ui.root.text() === text) return
      yield* pause
    }
    throw new Error(`Expected ${text}, but the page shows ${ui.root.text()}`)
  })
  yield* reads("Sam")
  return { reads, sockets, cut, refuse, opens, failures, silence: () => void (silent = true) }
})

it.effect("hides the value on a refusal, even when its error can also mean a lost connection", () =>
  Effect.gen(function* () {
    const local = yield* started
    let authorized = true
    const { reads, opens } = yield* open("websocket", () =>
      authorized ? Effect.void : Effect.fail(new RuntimeStopped({ chartName: "Ticket", instanceId: "42" })),
    )
    authorized = false
    yield* local.send.Assign({ assignee: "Ada" })
    yield* reads("Hidden")
    yield* elapse(1)
    yield* reads("Hidden")
    expect(opens).toEqual([undefined])
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

it.effect("reopens an HTTP stream that is cut partway", () =>
  Effect.gen(function* () {
    const local = yield* started
    const { reads, cut, opens } = yield* open("http")
    cut()
    yield* reads("Sam (reconnecting)")
    yield* local.send.Assign({ assignee: "Ada" })
    yield* elapse(1)
    yield* reads("Ada")
    expect(opens).toEqual([undefined, 2])
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

it.effect("reopens an HTTP stream whose response a proxy ends early", () =>
  Effect.gen(function* () {
    const local = yield* started
    const { reads, sockets, opens, failures } = yield* open("http")
    // Finish the HTTP body without an RPC Exit. Writing the chunk bypasses Node's
    // ServerResponse, so retire the socket before fetch can reuse it behind that open response.
    for (const socket of sockets) {
      socket.end("0\r\n\r\n")
      yield* Effect.promise(() => once(socket, "close"))
    }
    yield* reads("Sam (reconnecting)")
    expect(failures).toMatchObject([{ reason: { _tag: "RpcClientDefect", cause: { _tag: "Request" } } }])
    yield* local.send.Assign({ assignee: "Ada" })
    yield* TestClock.adjust("1 second")
    yield* reads("Ada")
    expect(opens).toEqual([undefined, 2])
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

it.effect("recovers after a temporary HTTP status and stops at any other", () =>
  Effect.gen(function* () {
    yield* started
    const temporary = [408, 429, 502, 503, 504]
    const panes = yield* Effect.forEach([...temporary, 401, 403, 500], (status) =>
      Effect.map(open("http"), (pane) => ({ status, ...pane })),
    )
    for (const { status, refuse, cut } of panes) {
      refuse(status)
      cut()
    }
    for (const { reads } of panes) yield* reads("Sam (reconnecting)")
    yield* elapse(1)
    for (const { refuse } of panes) refuse()
    yield* elapse(3)
    for (const { status, reads } of panes) yield* reads(temporary.includes(status) ? "Sam" : "Hidden")
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

it.effect("hides the value half a minute after the connection was lost, and keeps trying", () =>
  Effect.gen(function* () {
    const local = yield* started
    const { reads, cut, refuse } = yield* open("websocket")
    refuse(403)
    cut()
    yield* reads("Sam (reconnecting)")
    yield* elapse(29)
    yield* reads("Sam (reconnecting)")
    yield* elapse(1)
    yield* reads("Hidden")
    yield* local.send.Assign({ assignee: "Ada" })
    yield* elapse(20)
    yield* reads("Hidden")
    refuse()
    yield* elapse(20)
    yield* reads("Ada")
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

it.effect("hides the value half a minute after the last of many lost connections", () =>
  Effect.gen(function* () {
    yield* started
    const { reads, cut, refuse, opens } = yield* open("http")
    // Each loss leaves an outage behind. Only the last may hide the value.
    for (let i = 0; i < 5; i++) {
      cut()
      yield* reads("Sam (reconnecting)")
      const before = opens.length
      while (opens.length === before) {
        yield* TestClock.adjust("100 millis")
        yield* TestHost.settle
      }
      yield* reads("Sam")
    }
    // A temporary status keeps the stream retrying for the rest of the test.
    refuse(503)
    cut()
    yield* reads("Sam (reconnecting)")
    yield* elapse(29)
    yield* reads("Sam (reconnecting)")
    yield* elapse(1)
    yield* reads("Hidden")
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

for (const protocol of ["websocket", "http"] as const) {
  it.effect("hides the value when a reopened " + protocol + " stream ends without one", () =>
    Effect.gen(function* () {
      yield* started
      const { reads, cut, silence, opens } = yield* open(protocol)
      silence()
      cut()
      yield* reads("Sam (reconnecting)")
      yield* elapse(5)
      yield* reads("Hidden")
      const tries = opens.length
      yield* elapse(31)
      yield* reads("Hidden")
      expect(opens).toHaveLength(tries)
    }).pipe(Effect.scoped, Effect.provide(Live)),
  )

  // Its stream ends too, but sends the last value first.
  for (const [end, shows] of [
    ["interrupt", "Sam"],
    ["resolve", "Unassigned"],
  ] as const)
    it.effect(
      "keeps the last value of a machine that ends by " + end + " while " + protocol + " is down",
      () =>
        Effect.gen(function* () {
          const local = yield* started
          const { reads, cut } = yield* open(protocol)
          cut()
          yield* reads("Sam (reconnecting)")
          yield* end === "interrupt" ? local.interrupt : local.send.Resolve({ summary: "Done" })
          yield* elapse(5)
          yield* reads(shows)
          yield* elapse(31)
          yield* reads(shows)
        }).pipe(Effect.scoped, Effect.provide(Live)),
    )
}

it.effect("waits longer each time while the connection keeps dropping", () =>
  Effect.gen(function* () {
    yield* started
    const { reads, cut, opens } = yield* open("http")
    const drop = Effect.gen(function* () {
      cut()
      yield* reads("Sam (reconnecting)")
      const before = opens.length
      let waited = 0
      while (opens.length === before) {
        yield* TestClock.adjust("100 millis")
        yield* TestHost.settle
        waited += 100
      }
      yield* reads("Sam")
      return waited
    })
    // Each delay is up to a fifth shorter or longer than planned.
    expect(yield* drop).toBeLessThanOrEqual(600)
    yield* drop
    yield* drop
    expect(yield* drop).toBeGreaterThanOrEqual(1350)
    yield* elapse(10)
    expect(yield* drop).toBeLessThanOrEqual(600)
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

it.effect("hides the value when an HTTP stream carries bad data", () =>
  Effect.gen(function* () {
    yield* started
    const { reads, sockets, opens } = yield* open("http")
    // One more chunk of the open response, with a line that is not JSON.
    const line = "{oops}\n"
    for (const socket of sockets) socket.write(line.length.toString(16) + "\r\n" + line + "\r\n")
    yield* reads("Hidden")
    yield* elapse(1)
    expect(opens).toHaveLength(1)
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

it.effect("hides the value when a gateway answers a reopened stream with a page and status 200", () =>
  Effect.gen(function* () {
    yield* started
    const { reads, refuse, cut } = yield* open("http")
    refuse(200, "")
    cut()
    yield* reads("Sam (reconnecting)")
    yield* elapse(1)
    yield* reads("Hidden")
  }).pipe(Effect.scoped, Effect.provide(Live)),
)

// An unmasked close frame, as a server sends it.
const close = (sockets: ReadonlySet<Duplex>, code: number) => {
  for (const socket of sockets) socket.write(Buffer.from([0x88, 2, code >> 8, code & 255]))
}

it.effect("reopens a WebSocket only for a close that is known to be temporary", () =>
  Effect.gen(function* () {
    yield* started
    const temporary = [1001, 1009, 1012, 1013, 1014]
    const final = [1000, 1002, 1003, 1007, 1008, 1010, 1011, 3000, 3003, 4001, 4401, 4403]
    const panes = yield* Effect.forEach([...temporary, ...final], (code) =>
      Effect.map(open("websocket"), (pane) => ({ code, ...pane })),
    )
    for (const { code, sockets } of panes) close(sockets, code)
    for (const { code, reads } of panes) if (!temporary.includes(code)) yield* reads("Hidden")
    yield* elapse(5)
    const reopened: number[] = []
    for (const { code, reads, opens } of panes) {
      yield* reads(temporary.includes(code) ? "Sam" : "Hidden")
      if (opens.length > 1) reopened.push(code)
    }
    expect(reopened).toEqual(temporary)
  }).pipe(Effect.scoped, Effect.provide(Live)),
)
