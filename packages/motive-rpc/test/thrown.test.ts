import { createServer } from "node:http"
import { NodeHttpServer } from "@effect/platform-node"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import * as ViewHttpApi from "@radiantops/motive-rpc/http"
import { expect, it } from "@effect/vitest"
import {
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  PrimaryKey,
  Schema,
  SchemaGetter,
  SchemaTransformation,
  Stream,
} from "effect"
import { TestClock } from "effect/testing"
import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { Engine } from "@radiantops/motive/driver"
import { InspectRpc, OpsRpc, ViewRpc } from "@radiantops/motive-rpc"
import { journal } from "../../motive/test/author-errors.js"
import { backends, connect, engine, protocols } from "./transport.js"

const secret = "private: "
function boom(what: string): string {
  throw new Error(secret + what)
}
const same = SchemaGetter.transform((text: string) => text)
/** A string whose decoder or encoder throws a plain exception. */
const broken = (side: "decode" | "encode") =>
  Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: side === "decode" ? SchemaGetter.transform(() => boom(side)) : same,
      encode: side === "encode" ? SchemaGetter.transform(() => boom(side)) : same,
    }),
  )
const Decoded = Schema.TaggedStruct("Decoded", { text: broken("decode") })
const Stopped = Schema.TaggedStruct("Stopped", {
  text: Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect(() => Effect.interrupt),
      encode: same,
    }),
  ),
})
class Keyed
  extends Schema.TaggedClass<Keyed, { readonly brand: unique symbol }>()("Keyed", { id: Schema.String })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol](): string {
    return boom("key")
  }
}
/** The server decodes an event with its own services before the engine decodes
 * it again with those of the registration. */
const Registered = Context.Reference("test/Registered", { defaultValue: () => false })
const Again = Schema.TaggedStruct("Again", {
  text: Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect((text: string) =>
        Effect.map(Registered, (again) => (again ? boom("second decode") : text)),
      ),
      encode: same,
    }),
  ),
})
class KeyedAgain
  extends Schema.TaggedClass<KeyedAgain, { readonly brand: unique symbol }>()("KeyedAgain", {
    id: Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((id: string) =>
          Effect.map(Registered, (again) => (again ? "again" : id)),
        ),
        encode: same,
      }),
    ),
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol](): string {
    return this.id === "again" ? boom("second key") : this.id
  }
}
/** The engine can encode this value, and then it cannot be written as JSON. */
class Sketch {
  readonly lines = 3
}
const Drawn = Schema.declare((value): value is Sketch => value instanceof Sketch, {
  toCodecJson: () =>
    Schema.link<Sketch>()(
      Schema.String,
      SchemaTransformation.transform({ decode: () => new Sketch(), encode: () => boom("json") }),
    ),
})
/** This encodes, but plain JSON of the value itself throws. */
class Card {
  toJSON(): string {
    return boom("comparison")
  }
}
const Dealt = Schema.declare((value): value is Card => value instanceof Card, {
  toCodecJson: () =>
    Schema.link<Card>()(
      Schema.String,
      SchemaTransformation.transform({ decode: () => new Card(), encode: () => "card" }),
    ),
})
const Encoded = Schema.TaggedStruct("Encoded", { text: broken("encode") })

const rules = Rules.of<typeof Desk>()
const Dealing = Schema.TaggedStruct("Dealing", {})
class Desk extends State.Atomic<Desk>()("Desk") {
  static rules = rules(this, ({ on }) => [
    on(Decoded),
    on(Stopped),
    on(Keyed),
    on(Encoded),
    on(Again),
    on(KeyedAgain),
    on(Dealing),
  ])
}
const desk = Statechart.make(Desk, {
  accepts: [Decoded, Stopped, Keyed, Encoded, Again, KeyedAgain, Dealing],
})
const text = desk.select(Query.of<string>("visible"))
const plain = { schema: Schema.String, error: Schema.Never }
const views = View.make(desk)
  .withView("encoded", text, { schema: broken("encode"), error: Schema.Never })
  .withView("decoded", text, { schema: broken("decode"), error: Schema.Never })
  .withView(
    "selected",
    desk.select(
      Query.gen(function* () {
        yield* Desk
        return boom("selection")
      }),
    ),
    plain,
  )
  .withView("authorized", text, {
    ...plain,
    authorize: () => Effect.asVoid(Effect.succeed(boom("authorize"))),
  })
  .withView("stopped", text, { ...plain, authorize: () => Effect.interrupt })
  .withView("drawn", desk.select(Query.of(new Sketch())), { schema: Drawn, error: Schema.Never })
  .withView("dealt", desk.select(Query.of(new Card())), { schema: Dealt, error: Schema.Never })
  // NaN has no plain JSON, and a View can hold it.
  // @effect-diagnostics-next-line schemaNumber:off
  .withView("endless", desk.select(Query.of<number>(NaN)), { schema: Schema.Number, error: Schema.Never })
  .withView("refused", text, {
    schema: Schema.String,
    error: broken("encode"),
    authorize: () => Effect.fail("denied"),
  })
  .withView("refusal", text, {
    schema: Schema.String,
    error: broken("decode"),
    authorize: () => Effect.fail("denied"),
  })
  .withSend([Decoded, Stopped, Keyed, Encoded, Again, KeyedAgain])
const endpoint = ViewRpc.make(views)

/** Typed failures only. A defect would carry the author's exception. */
function told(exit: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(exit)) return "success"
  expect(Cause.pretty(exit.cause)).not.toContain(secret)
  return exit.cause.reasons.map((reason) =>
    Cause.isFailReason(reason) && typeof reason.error === "object" && reason.error && "_tag" in reason.error
      ? reason.error._tag
      : reason._tag,
  )
}

for (const protocol of protocols)
  it.effect(protocol + " / an interrupted policy reports its cleanup defect only to the host", () => {
    const log = journal()
    const policy = endpoint.toLayer({
      authorize: () => Effect.interrupt.pipe(Effect.ensuring(Effect.die(new Error(secret + "cleanup")))),
    })
    return Effect.gen(function* () {
      yield* desk.register()
      const { rpc } = yield* connect(protocol, endpoint.group)
      const call = rpc["Statechart/Desk/read"]({ instanceId: "one", view: "encoded" })
      expect(told(yield* Effect.exit(call))).toEqual(["Interrupt"])
      expect(log.about(secret + "cleanup")).toMatchObject([
        { level: "ERROR", annotations: { chartName: desk.name, instanceId: "one", operation: "read" } },
      ])
    }).pipe(
      Effect.scoped,
      Effect.provide(policy.pipe(Layer.provideMerge(engine("memory")), Layer.provideMerge(log.logger))),
      TestClock.withLive,
    )
  })

for (const backend of backends) {
  it.effect(backend + " / distinguishes bad input from a broken decoder or key over HTTP", () => {
    const http = ViewHttpApi.make(View.make(desk).withSend([Decoded, Keyed]))
    const web = createServer()
    const routes = HttpApiBuilder.layer(http.api).pipe(
      Layer.provide(http.toLayer({ authorize: () => Effect.void })),
    )
    return Effect.gen(function* () {
      yield* desk.register()
      yield* Layer.build(
        HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
          Layer.provide(NodeHttpServer.layer(() => web, { host: "127.0.0.1", port: 0 })),
        ),
      )
      const address = web.address()
      if (!address || typeof address === "string") throw new Error("Missing TCP address")
      const post = (event: object) =>
        Effect.promise(async () => {
          const response = await fetch(`http://127.0.0.1:${address.port}/statecharts/Desk/send`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ instanceId: "one", event }),
          })
          const text = await response.text()
          expect(text).not.toContain(secret)
          const error: { _tag: string } = JSON.parse(text)
          return [response.status, error._tag]
        })
      expect(yield* post({ _tag: "Decoded", text: 1 })).toEqual([400, "MalformedEvent"])
      expect(yield* post({ _tag: "Decoded", text: "x" })).toEqual([500, "StepDefect"])
      expect(yield* post({ _tag: "Keyed", id: "x" })).toEqual([500, "StepDefect"])
    }).pipe(Effect.scoped, Effect.provide(engine(backend)), TestClock.withLive)
  })
  for (const protocol of protocols)
    it.effect(backend + " / " + protocol + " / keeps what an author's code throws from a client", () => {
      const log = journal()
      const errors = () => log.entries.splice(0).filter((entry) => entry.level === "ERROR")
      return Effect.gen(function* () {
        yield* desk.register().pipe(Effect.provideService(Registered, true))
        yield* (yield* desk.client)(Statechart.id("one")).start()
        // A server that fails while it decodes also ends its connection, so
        // every case gets its own.
        const open = () => connect(protocol, endpoint.group)
        type Rpc = Effect.Success<ReturnType<typeof open>>["rpc"]
        const call = <A, E>(use: (rpc: Rpc) => Effect.Effect<A, E>) =>
          Effect.scoped(Effect.flatMap(open(), ({ rpc }) => use(rpc))).pipe(
            Effect.timeout("3 seconds"),
            Effect.exit,
            Effect.map(told),
          )
        const send = (event: { readonly _tag: string; readonly [key: string]: Schema.Json }) =>
          call((rpc) => rpc["Statechart/Desk/send"]({ instanceId: "one", event }))
        for (const event of [
          { _tag: "Decoded", text: "x" },
          { _tag: "Keyed", id: "x" },
        ]) {
          expect(yield* send(event)).toEqual(["StepDefect"])
          const entries = errors()
          expect(entries).toHaveLength(1)
          expect(entries[0]!.cause).toContain(secret)
          expect(entries[0]!.annotations).toMatchObject({
            chartName: "Desk",
            instanceId: "one",
            address: event._tag,
          })
        }
        // A client can send these at will, so they stay out of the log.
        expect(yield* send({ _tag: "Decoded", text: 1 })).toEqual(["MalformedEvent"])
        expect(yield* send({ _tag: "Stopped", text: "x" })).toEqual(["Interrupt"])
        expect(errors()).toEqual([])
        expect(yield* send({ _tag: "Again", text: "x" })).toEqual(["StepDefect"])
        expect(yield* send({ _tag: "KeyedAgain", id: "x" })).toEqual(["StepDefect"])
        const stopped = { instanceId: "one", view: "stopped" }
        expect(yield* call((rpc) => rpc["Statechart/Desk/read"](stopped))).toEqual(["Interrupt"])
        for (const view of ["encoded", "selected", "authorized", "refused", "drawn"]) {
          const request = { instanceId: "one", view }
          errors()
          expect(yield* call((rpc) => rpc["Statechart/Desk/read"](request))).toEqual(["InvalidView"])
          const entries = errors()
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({ annotations: { chartName: "Desk", instanceId: "one", view } })
          expect(entries[0]!.cause).toContain(secret)
          expect(yield* call((rpc) => Stream.runHead(rpc["Statechart/Desk/observe"](request)))).toEqual([
            "InvalidView",
          ])
        }
        // The client's own codecs run in the client, so its log has what they threw.
        const one = (rpc: Rpc) => endpoint.client(rpc, "one")
        errors()
        for (const [use, tag, place] of [
          [(rpc: Rpc) => one(rpc).read("decoded"), "InvalidView", { view: "decoded" }],
          [(rpc: Rpc) => one(rpc).read("refusal"), "InvalidView", { view: "refusal" }],
          [(rpc: Rpc) => one(rpc).send.Encoded({ text: "x" }), "MalformedEvent", { address: "Encoded" }],
          [(rpc: Rpc) => one(rpc).send.Keyed({ id: "x" }), "MalformedEvent", { address: "Keyed" }],
        ] as const) {
          expect(yield* call<unknown, unknown>(use)).toEqual([tag])
          const entries = errors()
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({
            annotations: { chartName: "Desk", instanceId: "one", ...place },
          })
          expect(entries[0]!.cause).toContain(secret)
        }
      }).pipe(
        Effect.scoped,
        Effect.provide(
          endpoint
            .toLayer(ViewRpc.allowAll)
            .pipe(Layer.provideMerge(engine(backend)), Layer.provideMerge(log.logger)),
        ),
        TestClock.withLive,
      )
    })
  for (const protocol of protocols)
    it.effect(backend + " / " + protocol + " / denies when a host's policy throws", () => {
      const log = journal()
      const target = { chartName: desk.name, instanceId: "one" }
      const denies = { authorize: () => Effect.asVoid(Effect.succeed(boom("policy"))) }
      const dies = () => Effect.die(new Error(secret + "policy"))
      const read = () => Effect.die(new Error(secret + "reader"))
      const reader: InspectRpc.Reader = {
        headCheckpoint: () => Effect.asVoid(Effect.succeed(boom("reader"))) as Effect.Effect<undefined>,
        members: read,
        steps: read,
        outboxPending: read,
        instancesByStatus: read,
        parkJournal: read,
      }
      const layers = Layer.mergeAll(
        endpoint.toLayer(denies),
        InspectRpc.toLayer(Effect.succeed(reader), ({ payload }) =>
          payload.chartName === desk.name ? Effect.void : dies(),
        ),
        OpsRpc.toLayer({
          authorize: ({ operation }) => (operation === "listParked" ? dies() : Effect.void),
          authorizeRow: () => Effect.asVoid(Effect.succeed(boom("row"))),
        }),
      )
      return Effect.gen(function* () {
        yield* desk.register()
        const ended = <A, E>(call: Effect.Effect<A, E>) =>
          call.pipe(Effect.timeout("3 seconds"), Effect.exit, Effect.map(told))
        const { rpc } = yield* connect(protocol, endpoint.group.merge(InspectRpc.group).merge(OpsRpc.group))
        const view = { instanceId: "one", view: "encoded" }
        expect(yield* ended(rpc["Statechart/Desk/read"](view))).toEqual(["AccessDenied"])
        expect(yield* ended(Stream.runHead(rpc["Statechart/Desk/observe"](view)))).toEqual(["AccessDenied"])
        const event = { _tag: "Encoded", text: "x" }
        expect(yield* ended(rpc["Statechart/Desk/send"]({ instanceId: "one", event }))).toEqual([
          "AccessDenied",
        ])
        expect(yield* ended(rpc["StatechartOps/listParked"]({ chartName: desk.name }))).toEqual([
          "AccessDenied",
        ])
        const redrive = { target, expectedIncidentId: "x", dutyId: "y" }
        expect(yield* ended(rpc["StatechartOps/redriveParked"](redrive))).toEqual(["AccessDenied"])
        const steps = rpc["StatechartInspect/steps"]
        expect(yield* ended(steps({ ...target, chartName: "Other" }))).toEqual(["AccessDenied"])
        for (const failed of [
          yield* Effect.flip(steps(target)),
          yield* Effect.flip(rpc["StatechartInspect/headCheckpoint"](target)),
        ]) {
          expect(failed).toMatchObject({ _tag: "StorageError", phase: "Read", ...target })
          expect(JSON.stringify(failed)).not.toContain(secret)
        }
        const entries = log.entries.filter((entry) => entry.level === "ERROR")
        expect(entries.map((entry) => entry.annotations.operation)).toEqual([
          "read",
          "observe",
          "send",
          "listParked",
          "redriveParked",
          "steps",
          "steps",
          "headCheckpoint",
        ])
        expect(entries.every((entry) => entry.cause?.includes(secret))).toBe(true)
      }).pipe(
        Effect.scoped,
        Effect.provide(layers.pipe(Layer.provideMerge(engine(backend)), Layer.provideMerge(log.logger))),
        TestClock.withLive,
      )
    })
  for (const protocol of protocols)
    it.effect(backend + " / " + protocol + " / keeps observing a value that cannot be compared", () =>
      Effect.gen(function* () {
        yield* desk.register()
        const own = (yield* desk.client)(Statechart.id("one"))
        yield* own.start()
        const { rpc } = yield* connect(protocol, endpoint.group)
        for (const [view, value] of [
          ["dealt", "card"],
          ["endless", "NaN"],
        ] as const) {
          const frames = yield* rpc["Statechart/Desk/observe"]({ instanceId: "one", view }).pipe(
            Stream.tap(() => own.send.Dealing()),
            Stream.take(2),
            Stream.runCollect,
            Effect.timeout("3 seconds"),
          )
          expect(frames.map((frame) => frame.value)).toEqual([
            { _tag: "Some", value },
            { _tag: "Some", value },
          ])
        }
      }).pipe(
        Effect.scoped,
        Effect.provide(endpoint.toLayer(ViewRpc.allowAll).pipe(Layer.provideMerge(engine(backend)))),
        TestClock.withLive,
      ),
    )
  it.effect(backend + " / keeps what a View's code throws from a local caller", () =>
    Effect.gen(function* () {
      yield* desk.register()
      yield* (yield* desk.client)(Statechart.id("one")).start()
      const local = yield* View.client(views, "one")
      for (const view of ["encoded", "decoded", "selected", "authorized", "refused", "refusal"] as const) {
        expect(told(yield* Effect.exit(local.read(view)))).toEqual(["InvalidView"])
        expect(told(yield* Effect.exit(Stream.runHead(local.observe(view))))).toEqual(["InvalidView"])
      }
    }).pipe(Effect.scoped, Effect.provide(engine(backend)), TestClock.withLive),
  )
}

it.effect("a rejected View must not put its value in a client's log", () => {
  const log = journal()
  const value = "guest-10427"
  const strict = Schema.Record(Schema.String, Schema.Int)
  const old = ViewRpc.make(
    View.make(desk).withView("guest", desk.select(Query.of<Readonly<Record<string, number>>>({})), {
      schema: strict,
      error: Schema.Never,
    }),
  )
  const frame = {
    position: { chart: desk.name, instance: "one", seq: 1 },
    value: { _tag: "Some" as const, value: { [value]: "invalid" } },
  }
  const client = old.client(
    {
      "Statechart/Desk/read": () => Effect.succeed(frame),
      "Statechart/Desk/observe": () => Stream.make(frame),
    },
    "one",
  )
  return Effect.gen(function* () {
    expect((yield* Effect.flip(client.read("guest")))._tag).toBe("InvalidView")
    expect(log.about(value)).toEqual([])
  }).pipe(Effect.provide(log.logger))
})

for (const protocol of protocols)
  it.effect(protocol + " / a client gets the engine's error, also if something else throws with it", () => {
    const log = journal()
    const own = { chartName: desk.name, instanceId: "one" }
    const both = Cause.fromReasons([
      Cause.makeFailReason(new Engine.InstanceNotStarted(own)),
      Cause.makeDieReason(new Error(secret + "after")),
    ])
    const failing = Layer.effect(
      Engine.StatechartEngine,
      Effect.map(Engine.StatechartEngine, (real) => ({ ...real, send: () => Effect.failCause(both) })),
    )
    return Effect.gen(function* () {
      yield* desk.register()
      const { rpc } = yield* connect(protocol, endpoint.group)
      const event = { _tag: "Encoded", text: "x" }
      const sent = rpc["Statechart/Desk/send"]({ instanceId: "one", event })
      expect(told(yield* Effect.exit(sent))).toEqual(["InstanceNotStarted"])
      expect(log.about(secret + "after")).toMatchObject([{ annotations: { ...own, operation: "send" } }])
    }).pipe(
      Effect.scoped,
      Effect.provide(
        endpoint
          .toLayer(ViewRpc.allowAll)
          .pipe(
            Layer.provideMerge(failing),
            Layer.provideMerge(engine("memory")),
            Layer.provideMerge(log.logger),
          ),
      ),
      TestClock.withLive,
    )
  })
