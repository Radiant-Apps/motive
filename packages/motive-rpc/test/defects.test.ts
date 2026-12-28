import { once } from "node:events"
import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schema, Stream } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Rpc, RpcServer } from "effect/rpc"
import { TestClock } from "effect/testing"
import { Query, Rules, State, Statechart, StatechartEngine, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { journal } from "../../motive/test/author-errors.js"
import { connect, protocols } from "./transport.js"

const Go = Schema.TaggedStruct("Go", {})
const rules = Rules.of<typeof Desk>()
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = rules(this, ({ on }) => [on(Go)])
}
const desk = Statechart.make(Desk, { accepts: [Go] })
const views = View.make(desk)
  .withView("name", desk.select(Query.of("desk")), { schema: Schema.String, error: Schema.Never })
  .withSend([Go])
const endpoint = ViewRpc.make(views)
const group = endpoint.group.merge(InspectRpc.group).merge(OpsRpc.group)

const secret = "private: "
/** A bug below the RPC server. Which value it dies with does not matter. */
const dies = (what: string) => Effect.die(new Error(secret + what))
const allow = () => Effect.void
const own = { chartName: desk.name, instanceId: "one" }
const event = { _tag: "Go" }

/** The memory engine, with some of its operations replaced. */
const engine = (change: (real: Engine.Driver) => Partial<Engine.Driver>) =>
  Layer.effect(
    Engine.StatechartEngine,
    Effect.map(Engine.StatechartEngine, (real) => ({ ...real, ...change(real) })),
  )
const broken = Layer.mergeAll(
  engine((real) => ({
    send: () => dies("send"),
    readView: () => dies("read"),
    // The instance "late" gives a frame first, and "one" stays healthy.
    observeView: (surface, id, view, options) => {
      if (id === "one") return real.observeView(surface, id, view, options)
      const failed = Stream.fromEffect(dies("observe"))
      return id === "late"
        ? Stream.concat(Stream.take(real.observeView(surface, "one", view, options), 1), failed)
        : failed
    },
  })),
  Layer.succeed(Engine.StatechartOps, {
    redriveOutbox: () => dies("wake"),
    listParked: () => dies("list"),
    redriveParked: () => dies("redrive"),
    interruptParked: () => dies("interrupt"),
    disposition: () => dies("disposition"),
    incident: () => dies("incident"),
  }),
)
const reader: InspectRpc.Reader = {
  headCheckpoint: () => dies("reader"),
  members: () => dies("reader"),
  steps: () => dies("reader"),
  outboxPending: () => dies("rows"),
  instancesByStatus: () => dies("reader"),
  parkJournal: () => dies("reader"),
}
const handlers = Layer.mergeAll(
  endpoint.toLayer(ViewRpc.allowAll),
  InspectRpc.toLayer(Effect.succeed(reader), allow),
  OpsRpc.toLayer(
    { authorize: allow, authorizeRow: allow, redactIncident: Effect.succeed },
    { inspect: Effect.succeed(reader), mailbox: Effect.succeed({ wake: () => dies("wake") }) },
  ),
)
const memory = StatechartEngine.layerMemory
/** Everything a client can see of a failed request. */
const failure = <A, E>(call: Effect.Effect<A, E>) =>
  Effect.timeout(call, "3 seconds").pipe(
    Effect.sandbox,
    Effect.flip,
    Effect.map((cause) => ({
      text: Cause.pretty(cause),
      error: cause.reasons.find(Cause.isFailReason)?.error,
    })),
  )
const started = Effect.gen(function* () {
  yield* desk.register()
  yield* (yield* desk.client)(Statechart.id("one")).start()
})

for (const protocol of protocols)
  it.effect(protocol + " / a defect below the server ends one request and stays in its log", () => {
    const log = journal()
    return Effect.gen(function* () {
      yield* started
      const { rpc } = yield* connect(protocol, group)
      const observe = rpc["Statechart/Desk/observe"]
      const view = { instanceId: "one", view: "name" }
      const open = yield* Deferred.make<void>()
      const healthy = yield* observe(view).pipe(
        Stream.tap(() => Deferred.succeed(open, undefined)),
        Stream.runDrain,
        Effect.forkScoped,
      )
      yield* Deferred.await(open)
      const target = { ...own }
      const park = { target, expectedIncidentId: "x" }
      const cases = [
        ["send", "Unknown", "send", failure(rpc["Statechart/Desk/send"]({ instanceId: "one", event }))],
        ["read", "Read", "read", failure(rpc["Statechart/Desk/read"](view))],
        ["observe", "Read", "observe", failure(Stream.runDrain(observe({ ...view, instanceId: "early" })))],
        ["steps", "Read", "reader", failure(rpc["StatechartInspect/steps"](target))],
        ["listParked", "Read", "list", failure(rpc["StatechartOps/listParked"]({ chartName: desk.name }))],
        [
          "incident",
          "Read",
          "incident",
          failure(rpc["StatechartOps/incident"]({ target, incidentId: "x" })),
        ],
        [
          "disposition",
          "Read",
          "disposition",
          failure(rpc["StatechartOps/disposition"]({ target, requestId: "x" })),
        ],
        ["redriveParked", "Unknown", "redrive", failure(rpc["StatechartOps/redriveParked"](park))],
        ["interruptParked", "Unknown", "interrupt", failure(rpc["StatechartOps/interruptParked"](park))],
        ["redriveOutbox", "Unknown", "wake", failure(rpc["StatechartOps/redriveOutbox"]({ target }))],
        [
          "redriveOutbox",
          "Unknown",
          "rows",
          failure(rpc["StatechartOps/redriveOutbox"]({ target, rowIds: ["x"] })),
        ],
      ] as const
      for (const [operation, phase, text, call] of cases) {
        const { text: seen, error } = yield* call
        expect(seen).not.toContain(secret)
        expect(error).toMatchObject({
          _tag: "StorageError",
          operation,
          phase,
          evidence: [{ kind: "Die", index: 0 }],
        })
        const entries = log.entries.splice(0).filter((entry) => entry.level === "ERROR")
        expect(entries).toHaveLength(1)
        expect(entries[0]!.cause).toContain(secret + text)
        expect(entries[0]!.annotations).toMatchObject({ chartName: desk.name, operation })
      }
      const frames: unknown[] = []
      const failed = yield* observe({ ...view, instanceId: "late" }).pipe(
        Stream.runForEach((frame) => Effect.sync(() => frames.push(frame.value))),
        Effect.flip,
      )
      expect(frames).toEqual([{ _tag: "Some", value: "desk" }])
      expect(failed).toMatchObject({ _tag: "StorageError", operation: "observe" })
      // None of these ended the other request on the connection.
      expect(healthy.pollUnsafe()).toBeUndefined()
      yield* Fiber.interrupt(healthy)
    }).pipe(
      Effect.scoped,
      Effect.provide(
        handlers.pipe(
          Layer.provideMerge(broken),
          Layer.provideMerge(memory),
          Layer.provideMerge(log.logger),
        ),
      ),
      TestClock.withLive,
    )
  })

it.live("unary HTTP / a defect below the server gives a StorageError without its text", () => {
  const log = journal()
  const http = ViewHttpApi.make(views)
  const web = createServer()
  return Effect.gen(function* () {
    const routes = HttpApiBuilder.layer(http.api).pipe(Layer.provide(http.toLayer({ authorize: allow })))
    yield* Layer.build(
      HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
      ),
    )
    const address = web.address()
    if (!address || typeof address === "string") throw new Error("Missing TCP address")
    for (const [operation, phase, body] of [
      ["send", "Unknown", { instanceId: "one", event }],
      ["read", "Read", { instanceId: "one", view: "name" }],
    ] as const) {
      const response = yield* Effect.promise(() =>
        fetch(`http://127.0.0.1:${address.port}/statecharts/Desk/${operation}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      )
      expect(response.status).toBe(500)
      expect(yield* Effect.promise(() => response.json())).toEqual({
        _tag: "StorageError",
        ...own,
        operation,
        phase,
        evidence: [{ kind: "Die", index: 0 }],
      })
      expect(log.about(secret + operation)).toHaveLength(1)
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(broken.pipe(Layer.provideMerge(memory), Layer.provideMerge(log.logger))),
  )
})

/** Exactly what leaves the server when the engine answers a send like this. */
const reply = (
  change: Parameters<typeof engine>[0],
  tag: "send" | "read" | "observe",
  cancel?: Deferred.Deferred<void>,
) =>
  Effect.gen(function* () {
    yield* started
    const done = yield* Deferred.make<object>()
    // @effect-diagnostics-next-line unstableApiUsage:off
    const server = yield* RpcServer.makeNoSerialization(endpoint.group, {
      onFromServer: (message) =>
        Effect.gen(function* () {
          if (message._tag === "Chunk" && cancel) yield* Deferred.succeed(cancel, undefined)
          if (message._tag === "Exit" || message._tag === "Defect") yield* Deferred.succeed(done, message)
        }),
    })
    const payload = tag === "send" ? { instanceId: "one", event } : { instanceId: "one", view: "name" }
    const write = (message: object) => server.write(0, message as Parameters<typeof server.write>[1])
    yield* write({ _tag: "Request", id: "1", tag: "Statechart/Desk/" + tag, payload, headers: {} })
    if (cancel) {
      yield* Deferred.await(cancel)
      yield* write({ _tag: "Interrupt", requestId: "1", interruptors: [] })
    }
    const last = yield* Effect.timeout(Deferred.await(done), "3 seconds")
    return last as { readonly exit: Exit.Exit<unknown, { readonly _tag: string }> }
  }).pipe(
    Effect.scoped,
    Effect.provide(
      endpoint
        .toLayer(ViewRpc.allowAll)
        .pipe(Layer.provideMerge(engine(change)), Layer.provideMerge(memory)),
    ),
  )

const tagOf = (reason: Cause.Reason<{ readonly _tag: string }>) =>
  Cause.isFailReason(reason) ? reason.error._tag : reason._tag
const tagsOf = (exit: Exit.Exit<unknown, { readonly _tag: string }>) =>
  Exit.isFailure(exit) ? exit.cause.reasons.map(tagOf) : []

for (const tag of ["send", "observe"] as const)
  it.live("a defect while a cancelled " + tag + " cleans up stays in the log", () => {
    const log = journal()
    return Effect.gen(function* () {
      const waiting = yield* Deferred.make<void>()
      const { exit } = yield* reply(
        (real) => ({
          send: () =>
            Deferred.succeed(waiting, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => dies("clean up")),
            ),
          observeView: (...args) => real.observeView(...args).pipe(Stream.ensuring(dies("clean up"))),
        }),
        tag,
        waiting,
      )
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(log.about(secret)).toHaveLength(1)
    }).pipe(Effect.provide(log.logger))
  })

it.live("a typed error, an interruption and an error of Motive's own are told apart", () => {
  const log = journal()
  const tags = (change: Partial<Engine.Driver>, tag: Parameters<typeof reply>[1]) =>
    Effect.map(
      reply(() => change, tag),
      ({ exit }) => tagsOf(exit),
    )
  const told = (send: Engine.Driver["send"]) => tags({ send }, "send")
  const typed = Cause.makeFailReason(new Engine.InstanceNotStarted(own))
  const both = Cause.fromReasons([typed, Cause.makeDieReason(new Error(secret + "after"))])
  return Effect.gen(function* () {
    expect(yield* told(() => Effect.failCause(Cause.fromReasons([typed])))).toEqual(["InstanceNotStarted"])
    expect(yield* told(() => Effect.interrupt)).toEqual(["Interrupt"])
    expect(log.entries).toEqual([])
    // A typed error is still the answer when a defect came with it.
    expect(yield* told(() => Effect.failCause(both))).toEqual(["InstanceNotStarted"])
    expect(log.entries.splice(0)).toMatchObject([{ cause: expect.stringContaining(secret + "after") }])
    expect(yield* tags({ readView: () => Effect.failCause(both) }, "read")).toEqual(["InstanceNotStarted"])
    expect(yield* tags({ observeView: () => Stream.failCause(both) }, "observe")).toEqual([
      "InstanceNotStarted",
    ])
    expect(log.entries.splice(0)).toMatchObject(
      ["read", "observe"].map((operation) => ({
        cause: expect.stringContaining(secret + "after"),
        annotations: { operation },
      })),
    )
    // The client gets no trace of this one, so the log has to name it.
    expect(yield* told(() => Effect.die(new Engine.InputMismatch(own)))).toEqual(["StorageError"])
    expect(log.entries).toMatchObject([{ cause: expect.stringContaining("InputMismatch") }])
  }).pipe(Effect.provide(log.logger))
})

const missing = Cause.makeFailReason(new Engine.InstanceNotStarted(own))
const stored = Cause.makeFailReason(
  new Engine.StorageError({ ...own, operation: "below", phase: "Read", evidence: [] }),
)
const died = Cause.makeDieReason(new Error(secret + "mixed"))
const stopped = Cause.makeInterruptReason(1)
/** An engine whose requests all fail for these reasons at once. */
const failing = (...reasons: readonly Cause.Reason<Engine.InstanceNotStarted | Engine.StorageError>[]) => {
  const failed = Effect.failCause(Cause.fromReasons(reasons))
  return { send: () => failed, readView: () => failed, observeView: () => Stream.fromEffect(failed) }
}

for (const tag of ["send", "read", "observe"] as const)
  it.live("a " + tag + " that fails for several reasons answers with all of them but the defects", () => {
    const log = journal()
    return Effect.gen(function* () {
      for (const [first, last] of [
        [missing, stored],
        [stopped, missing],
        [missing, stopped],
      ] as const) {
        const { exit } = yield* reply(() => failing(first, died, last), tag)
        expect(tagsOf(exit)).toEqual([first, last].map(tagOf))
        expect(log.entries.splice(0)).toMatchObject([{ cause: expect.stringContaining(secret + "mixed") }])
      }
    }).pipe(Effect.provide(log.logger))
  })

for (const protocol of protocols)
  it.live(protocol + " / a client gets every reason of a failed request", () =>
    Effect.gen(function* () {
      const { rpc } = yield* connect(protocol, endpoint.group)
      const client = endpoint.client(rpc, "one")
      const view = { instanceId: "one", view: "name" }
      for (const request of [
        Effect.exit(rpc["Statechart/Desk/send"]({ instanceId: "one", event })),
        Effect.exit(rpc["Statechart/Desk/read"](view)),
        Effect.exit(Stream.runDrain(rpc["Statechart/Desk/observe"](view))),
        Effect.exit(client.send.Go()),
        Effect.exit(client.read("name")),
        Effect.exit(Stream.runDrain(client.observe("name"))),
      ])
        expect(tagsOf(yield* request)).toEqual(["InstanceNotStarted", "StorageError"])
    }).pipe(
      Effect.scoped,
      Effect.provide(
        endpoint
          .toLayer(ViewRpc.allowAll)
          .pipe(Layer.provideMerge(engine(() => failing(missing, stored))), Layer.provideMerge(memory)),
      ),
    ),
  )

const fixed = "The RPC server could not complete the request. The server's log has the reason."
const row = { mountId: "a", memberKey: "b" }
/** Rows that fail only when Effect encodes the reply. */
const late = {
  throws: {
    ...row,
    get member(): Schema.JsonObject {
      throw new Error(secret + "throws")
    },
  },
  bare: {
    ...row,
    get member(): Schema.JsonObject {
      throw secret + "bare"
    },
  },
  // Its type is wrong, which only a host's own reader can do.
  mismatch: Object.defineProperty({ ...row, member: {} }, "member", { value: secret + "mismatch" }),
  // Effect describes a private record in the same words as an invalid request.
  key: described({ [secret + "key"]: "x" }),
  input: described({ x: secret + "input" }),
  own: {
    ...row,
    get member(): Schema.JsonObject {
      throw new Engine.GenerationOutcomeUnknown({ ...own, operation: "Send", generation: secret + "own" })
    },
  },
}
function described(record: object) {
  return {
    ...row,
    get member(): Schema.JsonObject {
      const amounts = Schema.Record(Schema.String, Schema.Finite)
      const result = Schema.decodeUnknownResult(amounts)(record, { reportInput: true })
      throw result._tag === "Failure" ? result.failure.message : "decoded"
    },
  }
}
// With this option Effect also puts the value into its description of a mismatch.
// @effect-diagnostics-next-line unstableApiUsage:off
const inspection = InspectRpc.group.annotateRpcs(Rpc.ParseOptions, { reportInput: true })
for (const protocol of ["websocket", "http"] as const) {
  for (const kind of ["throws", "bare", "mismatch", "key", "input", "own"] as const)
    it.live(protocol + " / a reply that cannot be encoded stays in the log: " + kind, () => {
      const log = journal()
      const members = () => Effect.succeed([late[kind]])
      return Effect.gen(function* () {
        const { rpc } = yield* connect(protocol, inspection)
        const { text } = yield* failure(rpc["StatechartInspect/members"](own))
        expect(text).toContain(fixed)
        expect(text).not.toContain(secret)
        expect(log.about(secret + kind)).toMatchObject([
          { level: "ERROR", annotations: { rpc: "StatechartInspect/members" } },
        ])
      }).pipe(
        Effect.scoped,
        Effect.provide(
          InspectRpc.toLayer(Effect.succeed({ ...reader, members }), allow).pipe(
            Layer.provideMerge(log.logger),
          ),
        ),
      )
    })
  it.live(protocol + " / an invalid request is described in the log", () => {
    const log = journal()
    return Effect.gen(function* () {
      const { path } = yield* connect(protocol, InspectRpc.group)
      const tag = "StatechartInspect/members"
      for (const [request, reason] of [
        [{ payload: { ...own, chartName: 5 } }, 'Expected string\n  at ["chartName"]'],
        [{ payload: { chartName: "Desk" } }, 'Missing key\n  at ["instanceId"]'],
        [{ payload: own, headers: 5 }, "Invalid request headers"],
      ] as const) {
        const body = JSON.stringify({ _tag: "Request", id: "1", tag, headers: [], ...request })
        // Motive's own client cannot send any of these.
        const reply = yield* Effect.promise(async () => {
          if (protocol === "http")
            return (await fetch("http://" + path, { method: "POST", body: body + "\n" })).text()
          const socket = new WebSocket("ws://" + path)
          socket.addEventListener("open", () => socket.send(body))
          const [message] = await once(socket, "message")
          socket.close()
          return String(message.data)
        })
        expect(JSON.parse(reply)).toMatchObject({ exit: { cause: [{ _tag: "Die", defect: fixed }] } })
        expect(log.entries.splice(0)).toMatchObject([
          { level: "ERROR", annotations: { rpc: tag }, cause: expect.stringContaining(reason) },
        ])
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(
        InspectRpc.toLayer(Effect.succeed(reader), allow).pipe(Layer.provideMerge(log.logger)),
      ),
    )
  })
}

for (const protocol of protocols)
  for (const kind of ["ensuring", "scope"] as const)
    it.live(protocol + " / a failing " + kind + " finalizer ends an observation with an error", () => {
      const log = journal()
      const changed = engine((real) => ({
        observeView: (...args) => {
          const first = Stream.take(real.observeView(...args), 1)
          const cleanup = dies("close")
          return kind === "ensuring"
            ? Stream.ensuring(first, cleanup)
            : Stream.unwrap(
                Effect.as(
                  Effect.addFinalizer(() => cleanup),
                  first,
                ),
              )
        },
      }))
      return Effect.gen(function* () {
        yield* started
        const { rpc } = yield* connect(protocol, endpoint.group)
        const frames = rpc["Statechart/Desk/observe"]({ instanceId: "one", view: "name" })
        const { text, error } = yield* failure(Stream.runDrain(frames))
        expect(text).not.toContain(secret)
        expect(error).toMatchObject({
          _tag: "StorageError",
          operation: "observe",
          phase: "Read",
          evidence: [{ kind: "Die", index: 0 }],
        })
        expect(log.about(secret + "close")).toHaveLength(1)
      }).pipe(
        Effect.scoped,
        Effect.provide(
          endpoint
            .toLayer(ViewRpc.allowAll)
            .pipe(Layer.provideMerge(changed), Layer.provideMerge(memory), Layer.provideMerge(log.logger)),
        ),
      )
    })
