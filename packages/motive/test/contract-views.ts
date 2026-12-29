import { expect, expectTypeOf, it } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Option, Schema, SchemaGetter, Stream } from "effect"
import { Query, State, Statechart, StatechartEngine as Engine, View } from "@radiantops/motive"
import { Resume, TicketChart } from "../fixtures/Ticket.js"
import { reader, operator } from "../fixtures/Boundaries.js"
import type { EngineFactory } from "./contract.js"

const id = Statechart.id("42")
const open = Effect.gen(function* () {
  yield* TicketChart.register()
  const ticket = (yield* TicketChart.client)(id)
  yield* ticket.start({ ticketId: "42" })
  return ticket
})
class Format extends Context.Service<Format, (n: number) => string>()("Format") {}
const Code = Schema.String.pipe(
  Schema.decodeTo(Schema.Finite, {
    decode: SchemaGetter.transform((s: string) => Number(s.slice(1))),
    encode: SchemaGetter.transformEffect((n: number) => Effect.map(Format, (format) => format(n))),
  }),
)

class Bell extends State.Atomic<Bell>()("Bell") {}
const bell = Statechart.make(Bell)

/** Views and positions. Each engine keeps one step, so that history runs out. */
export function views<E>(layer: EngineFactory<E>) {
  it.effect("local view reads and streams can supply value and refusal encoders at delivery", () =>
    Effect.gen(function* () {
      yield* open
      const number = TicketChart.select(Query.of<number>(7))
      const surface = View.make(TicketChart)
        .withView("n", number, { schema: Code, error: Schema.Never })
        .withView("denied", number, {
          schema: Schema.Finite,
          error: Code,
          authorize: () => Effect.fail(9),
        })
      const viewer = yield* View.client(surface, "42")
      const bound = View.bind(surface, yield* Engine.StatechartEngine, "42")
      const encoded: number[] = []
      const provide = Effect.provideService(Format, (n) => {
        encoded.push(n)
        return "v" + n
      })
      expect(yield* viewer.read("n").pipe(provide)).toEqual(Option.some(7))
      const observed = yield* Stream.runHead(bound.observe("n", { positioned: true })).pipe(provide)
      expect(Option.getOrThrow(observed).value).toEqual(Option.some(7))
      expect(yield* Effect.flip(bound.read("denied", { positioned: true })).pipe(provide)).toBe(9)
      expect(yield* Effect.flip(Stream.runHead(viewer.observe("denied"))).pipe(provide)).toBe(9)
      expect(encoded).toEqual([7, 7, 9, 9])
    }).pipe(Effect.provide(layer("view1", 1))),
  )
  it.effect(
    "causal reads and observations wait for a peer, then resume from current state even when history is gone",
    () =>
      Effect.gen(function* () {
        const ticket = yield* open
        const engine = yield* Engine.StatechartEngine
        const viewer = yield* View.client(reader, "42")
        const author = yield* View.client(operator, "42")
        const after = { chart: "Ticket", instance: "42", seq: 2 } as const
        // Every step is still here, but positions start at 1.
        const before = { ...after, seq: 0 }
        expect(
          yield* Effect.flip(Stream.runHead(engine.changes(ticket.chartName, id, { after: before }))),
        ).toBeInstanceOf(Engine.ChangesHistoryGap)
        const read = yield* Effect.forkScoped(viewer.read("banner", { after, positioned: true }), {
          startImmediately: true,
        })
        const observe = yield* Effect.forkScoped(
          Stream.runHead(viewer.observe("banner", { after, positioned: true })),
          { startImmediately: true },
        )
        expect(read.pollUnsafe()).toBeUndefined()
        expect(observe.pollUnsafe()).toBeUndefined()
        const receipt = yield* author.send.Assign({ assignee: "Sam" })
        // A later receipt on the same handle must not hide a bad position.
        expect(yield* Effect.flip(author.read("banner", { after: before }))).toBeInstanceOf(
          Engine.PositionMismatch,
        )
        const first = yield* Fiber.join(read)
        expect(first).toEqual({ position: receipt.position, value: Option.some({ id: "42", who: "Sam" }) })
        expect(Option.getOrThrow(yield* Fiber.join(observe))).toEqual(first)
        yield* ticket.send.Pause({ reason: "check" })
        yield* ticket.send.Resume()
        const current = Option.getOrThrow(
          yield* Stream.runHead(viewer.observe("banner", { after: first.position, positioned: true })),
        )
        expect(current.value).toEqual(first.value)
        expect(current.position.seq).toBe(4)
        // Only step 4 is left. The memory engine misses step 3, the next one. The
        // engines that store steps also need step 2 to resume, so they miss that.
        expect(
          yield* Effect.flip(
            Stream.runHead(engine.changes(ticket.chartName, id, { after: first.position })),
          ),
        ).toMatchObject({ _tag: "ChangesHistoryGap", expected: expect.toBeOneOf([2, 3]), observed: 4 })
        for (const seq of [5, 0, -1])
          expect(
            yield* Effect.flip(Stream.runHead(engine.changes(ticket.chartName, id, { after: { seq } }))),
          ).toBeInstanceOf(Engine.ChangesHistoryGap)
        for (const seq of [1.5, NaN, Infinity])
          expect(
            yield* Effect.flip(Stream.runHead(engine.changes(ticket.chartName, id, { after: { seq } }))),
          ).toMatchObject({ _tag: "ChangesHistoryGap", expected: 0, observed: 4 })
        yield* ticket.send.Resolve({ summary: "done" })
        expect(yield* Stream.runCollect(viewer.observe("banner", { positioned: true }))).toEqual([
          { position: { ...after, seq: 5 }, value: Option.none() },
        ])
      }).pipe(Effect.provide(layer("view2", 1))),
  )

  it.effect(
    "terminal below the floor fails both new and already waiting subscriptions, including reads",
    () =>
      Effect.gen(function* () {
        const ticket = yield* open
        const engine = yield* Engine.StatechartEngine
        const after = { chart: "Ticket", instance: "42", seq: 3 } as const
        const wait = Stream.runCollect(engine.observeView(reader, id, "banner", { after }))
        const pending = yield* Effect.forkScoped(Effect.flip(wait), { startImmediately: true })
        yield* ticket.interrupt
        expect(yield* Fiber.join(pending)).toMatchObject({ _tag: "PositionMismatch", floor: 3 })
        expect(yield* Effect.flip(wait)).toBeInstanceOf(Engine.PositionMismatch)
        for (const floor of [
          after,
          { ...after, instance: "other" },
          { ...after, chart: "Other" },
          { ...after, seq: 0 },
          { ...after, seq: -1 },
          { ...after, seq: NaN },
          { ...after, seq: 1.5 },
        ]) {
          expect(
            yield* Effect.flip(engine.readView(reader, id, "banner", { after: floor })),
          ).toBeInstanceOf(Engine.PositionMismatch)
          expect(
            yield* Effect.flip(Stream.runHead(engine.observeView(reader, id, "banner", { after: floor }))),
          ).toBeInstanceOf(Engine.PositionMismatch)
        }
        expect(yield* Effect.flip(engine.readView({ ...reader }, id, "banner"))).toBeInstanceOf(
          Engine.UnknownView,
        )
        expect(yield* Effect.flip(engine.readView(reader, id, "toString"))).toBeInstanceOf(
          Engine.UnknownView,
        )
        expect(yield* Effect.flip(engine.readView(reader, id, "missing"))).toBeInstanceOf(
          Engine.UnknownView,
        )
      }).pipe(Effect.provide(layer("view3", 1))),
  )

  it.effect(
    "checks permission on every delivery, even an equal value, and returns only the declared encoded refusal",
    () =>
      Effect.gen(function* () {
        const ticket = yield* open
        const engine = yield* Engine.StatechartEngine
        const access: number[] = []
        const projected: string[] = []
        const visible = Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.passthrough(),
            encode: SchemaGetter.transform((value: string) => {
              projected.push("encode")
              return value
            }),
          }),
        )
        const Denied = Schema.TaggedStruct("Denied", { at: Schema.FiniteFromString })
        const surface = View.make(TicketChart).withView(
          "public",
          TicketChart.select(
            Query.map(Query.of("visible"), (value) => {
              projected.push("select")
              return value
            }),
          ),
          {
            schema: visible,
            error: Denied,
            authorize: ({ id, position }) =>
              Effect.suspend(() => {
                expect(id).toEqual({ chart: "Ticket", view: "public" })
                access.push(position.seq)
                return position.seq === 1 ? Effect.void : Effect.fail(Denied.make({ at: position.seq }))
              }),
          },
        )
        const viewer = yield* View.client(surface, "42")
        const ready = yield* Deferred.make<void>()
        const seen: unknown[] = []
        const stream = viewer.observe("public").pipe(
          Stream.tap((value) => {
            seen.push(value)
            return Deferred.succeed(ready, undefined)
          }),
          Stream.runDrain,
          Effect.flip,
        )
        const observing = yield* Effect.forkScoped(stream)
        yield* Deferred.await(ready)
        yield* ticket.send.Assign({ assignee: "private name" })
        expect(yield* Fiber.join(observing)).toEqual({ _tag: "Denied", at: 2 })
        expect(seen).toEqual([Option.some("visible")])
        expect(yield* Effect.flip(viewer.read("public"))).toEqual({ _tag: "Denied", at: 2 })
        const wire = yield* Effect.flip(engine.readView(surface, id, "public"))
        expect(wire).toMatchObject({ _tag: "ViewRefused", reason: { _tag: "Denied", at: "2" } })
        expect(yield* Schema.encodeEffect(Schema.fromJsonString(Engine.ViewError))(wire)).not.toContain(
          "private name",
        )
        expect(access).toEqual([1, 2, 2, 2])
        expect(projected).toEqual(["select", "encode"])
        expect(yield* Effect.flip(engine.readView({ ...surface }, id, "public"))).toBeInstanceOf(
          Engine.UnknownView,
        )
        expect(access).toHaveLength(4)
        expect(yield* Effect.flip(engine.readView(surface, id, "banner"))).toBeInstanceOf(
          Engine.UnknownView,
        )
        expect(Engine.ViewId.make(surface.viewIds.public!)).toEqual({ chart: "Ticket", view: "public" })
      }).pipe(Effect.provide(layer("view4", 1))),
  )
  it.effect("an invalid event field gives the same error from every client and from the engine", () =>
    Effect.gen(function* () {
      const ticket = yield* open
      const engine = yield* Engine.StatechartEngine
      const author = yield* View.client(operator, "42")
      for (const send of [
        ticket.send.Assign({ assignee: "" }),
        ticket.send.Assign({ assignee: "" }, { discard: true }),
        author.send.Assign({ assignee: "" }),
        engine.send(ticket.chartName, id, { _tag: "Assign", assignee: "" }),
      ])
        expect(yield* Effect.flip(send)).toEqual(
          new Engine.MalformedEvent({
            chartName: "Ticket",
            instanceId: "42",
            address: "Assign",
            field: "assignee",
          }),
        )
      expect((yield* ticket.snapshot).seq).toBe(1)
    }).pipe(Effect.provide(layer("view6", 1))),
  )
  it.effect("recognizes a retry of the encoded input without running a changed decoder", () =>
    Effect.gen(function* () {
      let accepted = true
      const input = Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.checkEffect(() => Effect.succeed(accepted ? undefined : "expired")),
          encode: SchemaGetter.transform((s: string) => s),
        }),
      )
      const chart = Statechart.make(Bell, { input })
      yield* chart.register()
      const c = (yield* chart.client)(id)
      expect((yield* c.start("same")).outcome).toBe("Started")
      accepted = false
      expect((yield* c.start("same")).outcome).toBe("AlreadyStarted")
      expect((yield* Effect.flip(c.start("other")))._tag).toBe("MalformedInput")
    }).pipe(Effect.provide(layer("rvretry", 1))),
  )
  it.effect("start tells input that is not valid from other input, on the client and the engine", () =>
    Effect.gen(function* () {
      yield* TicketChart.register()
      yield* bell.register()
      const ticket = (yield* TicketChart.client)(id)
      const engine = yield* Engine.StatechartEngine
      const raw = (input: unknown, chart = "Ticket") =>
        engine.start(chart, id, Engine.StartInput.make({ input }))
      const target = { chartName: "Ticket", instanceId: "42" }
      const malformed = new Engine.MalformedInput({ ...target, field: "ticketId" })
      const invalid = Effect.gen(function* () {
        expect(yield* Effect.flip(ticket.start({ ticketId: "" }))).toEqual(malformed)
        expect(yield* Effect.flip(raw({ ticketId: "" }))).toEqual(malformed)
        expect(yield* Effect.flip(engine.start("Ticket", id))).toEqual(new Engine.MalformedInput(target))
      })
      yield* invalid
      expect((yield* ticket.start({ ticketId: "42" })).outcome).toBe("Started")
      yield* invalid
      expect((yield* ticket.start({ ticketId: "42" })).outcome).toBe("AlreadyStarted")
      for (const start of [ticket.start({ ticketId: "43" }), raw({ ticketId: "43" })])
        expect(yield* Effect.flip(start)).toEqual(new Engine.InputMismatch(target))
      // Interrupting an unborn machine records no caller input to conflict with.
      const closed = (yield* TicketChart.client)(Statechart.id("closed"))
      yield* closed.interrupt
      expect((yield* closed.start({ ticketId: "x" })).outcome).toBe("AlreadyStarted")
      expect((yield* Effect.flip(closed.start({ ticketId: "" })))._tag).toBe("MalformedInput")
      expect(yield* closed.snapshot).toMatchObject({ _tag: "Interrupted", seq: 1 })
      // This chart takes no input.
      expect(yield* Effect.flip(raw({}, "Bell"))).toEqual(
        new Engine.MalformedInput({ chartName: "Bell", instanceId: "42" }),
      )
    }).pipe(Effect.provide(layer("view7", 1))),
  )
  it.effect(
    "a refused command and a machine that never started or has ended are errors, each with its own type",
    () =>
      Effect.gen(function* () {
        yield* open
        const surface = View.make(TicketChart).withSend(Resume)
        const absent = yield* View.client(surface, "absent")
        const refused = yield* Effect.flip((yield* View.client(surface, "42")).send.Resume())
        expect(refused).toBeInstanceOf(View.EventRefused)
        expect(refused).toEqual(
          new View.EventRefused({ chartName: "Ticket", instanceId: "42", address: "Resume" }),
        )
        expect(String(refused)).toBe(
          'EventRefused: Ticket "42" refused Resume: no rule handles it in the current state.',
        )
        const oddId = Statechart.id('order "A"\n42')
        yield* (yield* TicketChart.client)(oddId).start({ ticketId: oddId })
        const odd = yield* Effect.flip((yield* View.client(surface, oddId)).send.Resume())
        expect(odd).toMatchObject({ instanceId: oddId })
        expect(odd.message).toContain(JSON.stringify(oddId))
        const unstarted = yield* Effect.flip(absent.send.Resume())
        expect(unstarted).toBeInstanceOf(Engine.InstanceNotStarted)
        expect(unstarted).toMatchObject({ chartName: "Ticket", instanceId: "absent" })
        const ended = (yield* TicketChart.client)(Statechart.id("ended"))
        yield* ended.start({ ticketId: "ended" })
        yield* ended.interrupt
        const late = Effect.flip((yield* View.client(surface, "ended")).send.Resume())
        expect(yield* late).toEqual(
          new Engine.InstanceEnded({ chartName: "Ticket", instanceId: "ended", status: "interrupted" }),
        )
        expect(yield* Effect.flip(ended.send.Resume())).toEqual(yield* late)
        // Each handler removes its own error from the type.
        const handled = absent.send.Resume().pipe(
          Effect.catchTags({
            EventRefused: () => Effect.succeed("refused"),
            InstanceNotStarted: (error) => Effect.succeed(error.instanceId),
          }),
        )
        expectTypeOf<Extract<Effect.Error<typeof handled>, View.Refusal>>().toBeNever()
        expect(yield* handled).toBe("absent")
      }).pipe(Effect.provide(layer("view5", 1))),
  )
}
