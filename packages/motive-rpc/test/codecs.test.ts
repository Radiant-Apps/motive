import { expect, it } from "@effect/vitest"
import { Effect, Layer, Option, PrimaryKey, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { expectTypeOf } from "expect-type"
import { Query, Rules, State, Statechart, View } from "@radiantops/motive"
import { Engine, PrimaryKeyAssertionTypeId } from "@radiantops/motive/driver"
import { ViewRpc } from "@radiantops/motive-rpc"
import { DecodeRevision, EncodeRevision, Revision } from "../../motive/fixtures/Send.js"
import { TicketChart } from "../../motive/fixtures/Ticket.js"
import { journal } from "../../motive/test/author-errors.js"
import { open, tickets } from "./fixtures.js"
import { backends, connect, engine, protocols } from "./transport.js"

for (const backend of backends)
  for (const protocol of protocols) {
    it.effect(
      backend +
        " / " +
        protocol +
        " / isolates server encoders from caller decoders for values and refusals",
      () => {
        const selection = TicketChart.select(Query.of<number>(7))
        const endpoint = ViewRpc.make(
          View.make(TicketChart)
            .withView("revision", selection, { schema: Revision, error: Schema.Never })
            .withView("private", selection, {
              schema: Schema.Finite,
              error: Revision,
              authorize: () => Effect.fail(19),
            }),
        )
        const encoded: number[] = []
        const decoded: string[] = []
        const handlers = endpoint.toLayer(ViewRpc.allowAll).pipe(
          Layer.provide(
            Layer.succeed(EncodeRevision, (n) => {
              encoded.push(n)
              return "v" + n
            }),
          ),
          Layer.provideMerge(engine(backend)),
        )
        const decode = Effect.provideService(DecodeRevision, (s) => {
          decoded.push(s)
          return Number(s.slice(1))
        })
        return Effect.gen(function* () {
          yield* open
          const { rpc } = yield* connect(protocol, endpoint.group)
          const ticket = endpoint.client(rpc, "42")
          const read = ticket.read("revision")
          const denial = Stream.runHead(ticket.observe("private"))
          expectTypeOf<Effect.Services<typeof read>>().toEqualTypeOf<DecodeRevision>()
          expectTypeOf<Effect.Services<typeof denial>>().toEqualTypeOf<DecodeRevision>()
          expect(yield* decode(read)).toEqual(Option.some(7))
          expect(yield* decode(Stream.runHead(ticket.observe("revision")))).toEqual(
            Option.some(Option.some(7)),
          )
          expect(yield* Effect.flip(decode(ticket.read("private")))).toBe(19)
          expect(yield* Effect.flip(decode(denial))).toBe(19)
          expect(encoded).toEqual([7, 7, 19, 19])
          expect(decoded).toEqual(["v7", "v7", "v19", "v19"])
        }).pipe(Effect.scoped, Effect.provide(handlers), TestClock.withLive)
      },
    )
  }

it.effect("rejects foreign receipts and frames below the requested floor without poisoning a handle", () =>
  Effect.gen(function* () {
    const position = { chart: "Ticket", instance: "42", seq: 2 } as const
    const frame = { value: { _tag: "None" }, position: { ...position, seq: 1 } } as const
    const ticket = ViewRpc.make(tickets()).client(
      {
        "Statechart/Ticket/read": () => Effect.succeed(frame),
        "Statechart/Ticket/observe": () => Stream.make(frame),
        "Statechart/Ticket/send": () =>
          Effect.succeed({
            _tag: "Handled",
            position: { ...position, instance: "other" },
          }),
      },
      "42",
    )
    expect(yield* Effect.flip(ticket.send.Resume())).toBeInstanceOf(Engine.PositionMismatch)
    expect(yield* ticket.read("assignee")).toEqual(Option.none())
    expect(yield* Effect.flip(ticket.read("assignee", { after: position }))).toBeInstanceOf(
      Engine.PositionMismatch,
    )
    expect(
      yield* Effect.flip(Stream.runHead(ticket.observe("assignee", { after: position }))),
    ).toBeInstanceOf(Engine.PositionMismatch)
  }),
)

class TaggedRevision
  extends Schema.TaggedClass<TaggedRevision, { readonly brand: unique symbol }>()("TaggedRevision", {
    revision: Revision,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return "rev-" + this.revision
  }
}
const revRules = Rules.of<typeof RevisionBoard>()
class RevisionBoard extends State.Atomic<RevisionBoard>()("RevisionBoard", {
  last: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = revRules(this, ({ on }) => [
    on(TaggedRevision).update(RevisionBoard, ({ event }) => ({ last: event.revision })),
  ])
}
const revisionBoard = Statechart.make(RevisionBoard, { accepts: [TaggedRevision] })
const lastRevision = revisionBoard.select(
  Query.gen(function* () {
    return (yield* RevisionBoard).last
  }),
)

for (const backend of backends) {
  it.effect(
    backend +
      " / rejects keyed sends when RPC and registration decoder services derive different primary keys",
    () => {
      const endpoint = ViewRpc.make(
        View.make(revisionBoard)
          .withView("last", lastRevision, { schema: Schema.Finite, error: Schema.Never })
          .withSend(TaggedRevision),
      )
      const encode = Layer.succeed(EncodeRevision, (n) => "v" + n)
      const registrationDecode = Layer.succeed(DecodeRevision, (s) => Number(s.slice(1)))
      const rpcDecode = Layer.succeed(DecodeRevision, (s) => Number(s.slice(1)) + 100)
      const handlers = endpoint
        .toLayer(ViewRpc.allowAll)
        .pipe(Layer.provide(rpcDecode), Layer.provideMerge(engine(backend)))
      return Effect.gen(function* () {
        yield* revisionBoard.register().pipe(Effect.provide(Layer.merge(registrationDecode, encode)))
        const local = (yield* revisionBoard.client)(Statechart.id("rev-1"))
        yield* local.start()
        const { rpc } = yield* connect("memory", endpoint.group)
        const fault = yield* Effect.flip(
          rpc["Statechart/RevisionBoard/send"]({
            instanceId: "rev-1",
            event: { _tag: "TaggedRevision", revision: "v7" },
          }),
        )
        expect(fault).toBeInstanceOf(Engine.StepDefect)
        expect(yield* local.read(lastRevision)).toEqual(Option.some(0))
        expect((yield* local.snapshot).seq).toBe(1)
        const matching = yield* Effect.flip(
          endpoint.client(rpc, "rev-1").send.TaggedRevision({ revision: 7 }).pipe(Effect.provide(encode)),
        )
        expect(matching).toBeInstanceOf(ViewRpc.ProviderIdentityHeaderViolation)
      }).pipe(Effect.scoped, Effect.provide(handlers), TestClock.withLive)
    },
  )
}

it.effect("names the event and the field that is not valid, before it sends anything", () =>
  Effect.gen(function* () {
    const endpoint = ViewRpc.make(tickets())
    const handlers = endpoint.toLayer(ViewRpc.allowAll).pipe(Layer.provideMerge(engine("memory")))
    return yield* Effect.gen(function* () {
      yield* open
      const { rpc } = yield* connect("memory", endpoint.group)
      const ticket = endpoint.client(rpc, "42")
      const fault = yield* Effect.flip(ticket.send.Assign({ assignee: "" }))
      expect(fault).toEqual(
        new Engine.MalformedEvent({
          chartName: "Ticket",
          instanceId: "42",
          address: "Assign",
          field: "assignee",
        }),
      )
    }).pipe(Effect.scoped, Effect.provide(handlers), TestClock.withLive)
  }),
)

const UnkeyedCond = Schema.TaggedStruct("ConditionalEvent", { id: Schema.NonEmptyString })
class KeyedCond
  extends Schema.TaggedClass<KeyedCond, { readonly brand: unique symbol }>()("ConditionalEvent", {
    id: Schema.NonEmptyString,
  })
  implements PrimaryKey.PrimaryKey
{
  [PrimaryKey.symbol]() {
    return "k-" + this.id
  }
}
const keyedRules = Rules.of<typeof KeyedCondBoard>()
class KeyedCondBoard extends State.Atomic<KeyedCondBoard>()("CondBoard", {
  hits: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = keyedRules(this, ({ on }) => [
    on(KeyedCond).update(KeyedCondBoard, ({ state }) => ({ hits: state.hits + 1 })),
  ])
}
const keyedCondChart = Statechart.make(KeyedCondBoard, { accepts: [KeyedCond] })
const keyedCondHits = keyedCondChart.select(
  Query.gen(function* () {
    return (yield* KeyedCondBoard).hits
  }),
)
const unkeyedRules = Rules.of<typeof UnkeyedCondBoard>()
class UnkeyedCondBoard extends State.Atomic<UnkeyedCondBoard>()("CondBoard", {
  hits: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
}) {
  static rules = unkeyedRules(this, ({ on }) => [
    on(UnkeyedCond).update(UnkeyedCondBoard, ({ state }) => ({ hits: state.hits + 1 })),
  ])
}
const unkeyedCondChart = Statechart.make(UnkeyedCondBoard, { accepts: [UnkeyedCond] })
const unkeyedCondHits = unkeyedCondChart.select(
  Query.gen(function* () {
    return (yield* UnkeyedCondBoard).hits
  }),
)

for (const backend of backends)
  for (const [rpcKeyed, regKeyed] of [
    [true, false],
    [false, true],
  ] as const) {
    it.effect(
      backend +
        " / rejects RPC vs registration keyedness disagreement (" +
        (rpcKeyed ? "rpc keyed / reg unkeyed" : "rpc unkeyed / reg keyed") +
        ")",
      () => {
        const endpoint = rpcKeyed
          ? ViewRpc.make(
              View.make(keyedCondChart)
                .withView("hits", keyedCondHits, { schema: Schema.Int, error: Schema.Never })
                .withSend(KeyedCond),
            )
          : ViewRpc.make(
              View.make(unkeyedCondChart)
                .withView("hits", unkeyedCondHits, { schema: Schema.Int, error: Schema.Never })
                .withSend(UnkeyedCond),
            )
        const log = journal()
        const handlers = endpoint
          .toLayer(ViewRpc.allowAll)
          .pipe(Layer.provideMerge(engine(backend)), Layer.provideMerge(log.logger))
        return Effect.gen(function* () {
          if (regKeyed) yield* keyedCondChart.register()
          else yield* unkeyedCondChart.register()
          const local = regKeyed
            ? (yield* keyedCondChart.client)(Statechart.id("cond-1"))
            : (yield* unkeyedCondChart.client)(Statechart.id("cond-1"))
          yield* local.start()
          const { rpc } = yield* connect("memory", endpoint.group)
          const smuggled = {
            _tag: "ConditionalEvent",
            id: "1",
            [Engine.EventPrimaryKeyTypeId]: "spoof",
            [PrimaryKeyAssertionTypeId]: regKeyed ? "k-1" : null,
          }
          const fault = yield* Effect.flip(
            rpc["Statechart/CondBoard/send"]({ instanceId: "cond-1", event: smuggled }),
          )
          expect(fault).toBeInstanceOf(Engine.StepDefect)
          // A client cannot see what is wrong, so the server's log says it.
          expect(log.about("ViewAndRegistrationDisagree")).toHaveLength(1)
          const read = { instanceId: "cond-1", view: "hits" }
          expect(yield* Effect.flip(rpc["Statechart/CondBoard/read"](read))).toBeInstanceOf(
            Engine.InvalidView,
          )
          expect(
            yield* Effect.flip(Stream.runHead(rpc["Statechart/CondBoard/observe"](read))),
          ).toBeInstanceOf(Engine.InvalidView)
          expect(log.about("ViewAndRegistrationDisagree")).toHaveLength(3)
          expect((yield* local.snapshot).seq).toBe(1)
        }).pipe(Effect.scoped, Effect.provide(handlers), TestClock.withLive)
      },
    )
  }

it.effect("omits undefined optional event fields before checking the RPC payload", () =>
  Effect.gen(function* () {
    const Write = Schema.TaggedStruct("Write", {
      note: Schema.optional(Schema.String),
      edits: Schema.Array(Schema.Struct({ note: Schema.optional(Schema.NullOr(Schema.String)) })),
    })
    class Draft extends State.Atomic<Draft>()("Draft") {
      static rules = Rules.of<typeof Draft>()(this, ({ on }) => [on(Write)])
    }
    const chart = Statechart.make(Draft, { accepts: [Write] })
    const endpoint = ViewRpc.make(View.make(chart).withSend(Write))
    const position = { chart: chart.name, instance: "42", seq: 2 }
    const events: unknown[] = []
    const client = endpoint.client(
      {
        "Statechart/Draft/send": ({ event }) => {
          events.push(event)
          return Effect.succeed({ _tag: "Handled", position })
        },
      },
      "42",
    )
    const receipt = yield* client.send.Write({
      note: undefined,
      edits: [{ note: undefined }, { note: null }],
    })
    expect(receipt.position).toEqual(position)
    expect(events).toStrictEqual([{ _tag: "Write", edits: [{}, { note: null }] }])
  }),
)
