import { expect, it } from "@effect/vitest"
import { Cause, DateTime, Deferred, Effect, Fiber, Layer, Option, Schema, Stream } from "effect"
import {
  Query,
  Rules,
  State,
  Statechart,
  States,
  StatechartEngine as Engine,
  Simulator,
  View,
} from "@radiantops/motive"
import { SemanticComparison } from "@radiantops/motive/driver"
import { type Contract, type EngineFactory, observation, ok, disposition } from "./contract.js"
import { TicketChart, Assigned, banner } from "../fixtures/Ticket.js"
import { operator, reader } from "../fixtures/Boundaries.js"

export function core<E>(contract: Contract, layer: EngineFactory<E>) {
  const Open = Schema.TaggedStruct("Open", {})
  const Close = Schema.TaggedStruct("Close", {})
  const Finish = Schema.TaggedStruct("Finish", {})
  const zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
  const rules = Rules.of<typeof Door>()
  class Door extends State.Compound<Door>()("Door", { opens: zero }) {
    static states = States.make(() => [Closed, Opened, Done])
  }
  class Closed extends State.Atomic<Closed>()("Closed") {
    static rules = rules(this, ({ on }) => [
      on(Open, Opened).update(Door, ({ target }) => ({ opens: target.opens + 1 })),
    ])
  }
  class Opened extends State.Atomic<Opened>()("Opened") {
    static rules = rules(this, ({ on }) => [
      on(Close, Closed),
      on(
        Finish,
        Done,
        Query.gen(function* () {
          return { opens: (yield* Door).opens }
        }),
      ),
    ])
  }
  class Done extends State.Done<Done>()("Done", Schema.Struct({ opens: Schema.Int })) {}
  const make = () => Statechart.make(Door, { accepts: [Open, Close, Finish] })
  const door = make()
  const id = Statechart.id("one")
  const name = door.name
  const open = Open.make({}),
    close = Close.make({}),
    finish = Finish.make({})
  const accept = (e: Engine.StatechartEngine["Service"]) => Effect.flatMap(door.registration(), e.register)
  const first = Effect.fnUntraced(function* (e: Engine.StatechartEngine["Service"]) {
    yield* accept(e)
    const reply = yield* e.send(name, id, open)
    if (reply.outcome !== "Handled" || !("result" in reply)) throw Error(reply.outcome)
    return reply
  })
  contract(1, function* (e) {
    const error = yield* Effect.flip(e.register({ ...(yield* door.registration()) }))
    expect(error).toMatchObject({ _tag: "InvalidRegistrable" })
    expect(error).toMatchObject({ reason: "UnrecognizedRegistration" })
  })
  contract(2, function* (e) {
    const missing: Effect.Effect<void, Engine.Fault> = Reflect.apply(e.register, e, [door])
    const error = yield* Effect.flip(missing)
    expect(error._tag).toBe("InvalidRegistrable")
    expect(error).toMatchObject({ reason: "MissingBindings" })
  })
  contract(3, function* (e) {
    yield* accept(e)
    expect((yield* first(e)).outcome).toBe("Handled")
  })
  contract(4, function* (e) {
    yield* accept(e)
    expect(yield* Effect.flip(e.register(yield* make().registration()))).toMatchObject({
      _tag: "ChartRegistrationConflict",
      chartName: name,
    })
  })
  contract(5, function* (e) {
    const { meta, result } = yield* first(e)
    expect(meta.seq).toBe(2)
    expect(result.snapshot.configuration).toEqual(["", "Opened"])
    expect(result.snapshot.states[0]).toMatchObject({ opens: 1 })
    const sim = yield* Simulator.make(door)
    expect(observation(result.snapshot)).toEqual(observation(ok(sim.send(open)).snapshot))
  })
  contract(6, function* (e) {
    const reply = yield* first(e)
    const s = yield* e.snapshot(name, id)
    const sim = yield* Simulator.make(door)
    expect(observation(s)).toEqual(observation(reply.result.snapshot))
    expect(observation(s)).toEqual(observation(ok(sim.send(open)).snapshot))
    expect(s).toMatchObject({
      _tag: "Running",
      seq: 2,
      history: {},
      timers: [],
      activities: [],
      configuration: ["", "Opened"],
    })
    expect(s.states[0]).toMatchObject({ opens: 1 })
    expect(Object.isFrozen(s)).toBe(true)
  })
  contract(7, function* (e) {
    const seen: AdmissionScheduled[] = []
    class AdmissionScheduled extends Schema.TaggedClass<
      AdmissionScheduled,
      { readonly brand: unique symbol }
    >()("AdmissionScheduled", { at: Schema.DateTimeUtcFromString }) {}
    const table = Rules.of<typeof Admission>()
    class Admission extends State.Atomic<Admission>()("Admission", { scheduledAt: zero }) {
      static rules = table(this, ({ on }) => [
        on(AdmissionScheduled)
          .when(({ event }) => {
            seen.push(event)
            return true
          })
          .update(Admission, ({ event }) => {
            seen.push(event)
            return { scheduledAt: DateTime.toEpochMillis(event.at) }
          }),
      ])
    }
    const chart = Statechart.make(Admission, { accepts: [AdmissionScheduled] })
    yield* e.register(yield* chart.registration())
    const payload = { _tag: "AdmissionScheduled", at: "1970-01-01T00:00:01.000Z" }
    expect((yield* e.send(chart.name, id, payload)).outcome).toBe("Handled")
    expect((yield* e.timeline(chart.name, id)).entries.at(-1)?.event).toEqual(payload)
    expect(seen).toHaveLength(2)
    expect(seen[0]).toBeInstanceOf(AdmissionScheduled)
    expect(seen[0]).toBe(seen[1])
    expect((yield* e.snapshot(chart.name, id)).states[0]).toMatchObject({ scheduledAt: 1000 })
    expect((yield* Effect.flip(e.send(chart.name, id, seen[0])))._tag).toBe("MalformedEvent")
    const sim = yield* Simulator.make(chart)
    expect(observation(yield* e.snapshot(chart.name, id))).toEqual(
      observation(ok(sim.send(seen[0]!)).snapshot),
    )
  })
  contract(8, function* (e) {
    yield* accept(e)
    yield* e.start(name, id)
    const before = yield* e.snapshot(name, id)
    expect(yield* e.send(name, id, close)).toMatchObject({ outcome: "Refused" })
    expect((yield* Effect.flip(e.send(name, id, { _tag: "Unknown" })))._tag).toBe(
      "EventTagMustBelongToChartAlphabet",
    )
    const sim = yield* Simulator.make(door)
    const refused = ok(sim.send(close))
    expect(observation(yield* e.snapshot(name, id), "Refused")).toEqual(
      observation(refused.snapshot, disposition(refused.trace)),
    )
    expect(observation(before, "Started")).toEqual(observation(sim.snapshot, "Started"))
    expect((yield* e.timeline(name, id)).entries).toHaveLength(1)
  })
  contract(18, function* (e) {
    yield* accept(e)
    yield* e.start(name, id)
    const ready = yield* Deferred.make<void>()
    const listener = yield* e.changes(name, id).pipe(
      Stream.tap(() => Deferred.succeed(ready, undefined)),
      Stream.take(3),
      Stream.runCollect,
      Effect.forkScoped,
    )
    yield* Deferred.await(ready)
    yield* e.send(name, id, open)
    yield* e.send(name, id, close)
    const events = yield* Fiber.join(listener)
    expect(events.map((c) => c.snapshot.configuration)).toEqual([
      ["", "Closed"],
      ["", "Opened"],
      ["", "Closed"],
    ])
    const one = yield* Simulator.make(door)
    const two = ok(one.send(open)),
      three = ok(two.send(close))
    expect(events.map(({ snapshot }, i) => observation(snapshot, i ? "Handled" : "Started"))).toEqual([
      observation(one.snapshot, "Started"),
      observation(two.snapshot),
      observation(three.snapshot),
    ])
  })
  contract(19, function* (e) {
    yield* accept(e)
    for (const missing of [
      Effect.flip(Stream.runHead(e.changes(name, id))),
      Effect.flip(e.awaitTerminal(name, id)),
      Effect.flip(e.snapshot(name, id)),
    ]) {
      expect(yield* missing).toMatchObject({ _tag: "InstanceNotStarted", chartName: name, instanceId: id })
    }
    expect(yield* e.timeline(name, id)).toMatchObject({ entries: [] })
    yield* e.send(name, id, open)
    const change = yield* Stream.runHead(e.changes(name, id))
    expect(Option.getOrThrow(change).cursor.seq).toBe(2)
  })
  contract(20, function* (e) {
    yield* first(e)
    const wait = yield* Effect.forkScoped(e.awaitTerminal(name, id))
    yield* e.send(name, id, finish)
    const s = yield* Fiber.join(wait)
    expect(s).toMatchObject({ _tag: "Done", configuration: ["", "Done"], seq: 3, value: { opens: 1 } })
    expect(s.states[0]).toMatchObject({ opens: 1 })
    const sim = yield* Simulator.make(door)
    expect(observation(s)).toEqual(observation(ok(ok(sim.send(open)).send(finish)).snapshot))
  })
  contract(21, function* (e) {
    const table = Rules.of<typeof Probe>()
    const input = Schema.Struct({ marker: Schema.String })
    class Probe extends State.Compound<Probe>()("Probe", input) {
      static states = States.make(() => [Work, Complete])
      static rules = table(this, ({ exit }) => [
        exit().update(Probe, ({ target }) => ({ marker: target.marker + ":terminal" })),
      ])
    }
    class Work extends State.Atomic<Work>()("Work") {
      static rules = table(this, ({ on, exit }) => [
        exit().update(Probe, ({ target }) => ({ marker: target.marker + ":exited" })),
        on(
          Finish,
          Complete,
          Query.gen(function* () {
            return { marker: (yield* Probe).marker, exited: false }
          }),
        ),
      ])
    }
    class Complete extends State.Done<Complete>()(
      "Complete",
      Schema.Struct({ marker: Schema.String, exited: Schema.Boolean }),
    ) {}
    const chart = Statechart.make(Probe, {
      input,
      accepts: [Finish],
      init: ({ input }) => [new Probe(input)],
    })
    const payload = yield* Schema.encodeEffect(input)({ marker: "start" })
    expect(yield* Schema.decodeEffect(input)(payload)).toEqual({ marker: "start" })
    expect(String(yield* Effect.flip(Schema.decodeUnknownEffect(input)({ marker: 7 })))).toContain("marker")
    yield* e.register(yield* chart.registration())
    yield* e.start(chart.name, id, Engine.StartInput.make({ input: payload }))
    yield* e.send(chart.name, id, finish)
    const s = yield* e.awaitTerminal(chart.name, id)
    expect(s.value).toEqual({ marker: "start:exited", exited: false })
    expect(s.states[0]).toMatchObject({ marker: "start:exited:terminal" })
    const sim = yield* Simulator.make(chart, { input: payload })
    expect(observation(s)).toEqual(observation(ok(sim.send(finish)).snapshot))
  })
  contract(22, function* (e) {
    const Fail = Schema.TaggedStruct("Fail", {})
    const table = Rules.of<typeof Faulty>()
    class Faulty extends State.Compound<Faulty>()("Faulty") {
      static states = States.make(() => [OpenState, Failed])
    }
    class OpenState extends State.Atomic<OpenState>()("OpenState") {
      static rules = table(this, ({ on }) => [on(Fail, Failed, () => ({ code: "declared" }))])
    }
    class Failed extends State.Error<Failed>()("Failed", Schema.Struct({ code: Schema.String })) {}
    const chart = Statechart.make(Faulty, { accepts: [Fail] })
    yield* e.register(yield* chart.registration())
    yield* e.send(chart.name, id, Fail.make({}))
    const s = yield* e.awaitTerminal(chart.name, id)
    expect(s).toMatchObject({ _tag: "Error", configuration: ["", "Failed"] })
    expect(Cause.squash(s.cause!)).toEqual({ code: "declared" })
    const sim = yield* Simulator.make(chart)
    expect(observation(s)).toEqual(observation(ok(sim.send(Fail.make({}))).snapshot))
  })
  contract(23, function* (e) {
    yield* accept(e)
    const client = (yield* door.client)(id)
    yield* client.send.Open()
    const wait = yield* Effect.forkScoped(client.awaitTerminal)
    yield* client.send.Finish()
    const terminal = yield* Fiber.join(wait)
    expect(terminal).toMatchObject({
      _tag: "Done",
      configuration: ["", "Done"],
      seq: 3,
      value: { opens: 1 },
    })
    const sim = yield* Simulator.make(door)
    expect(observation(terminal)).toEqual(observation(ok(ok(sim.send(open)).send(finish)).snapshot))
  })
  contract(25, function* (e) {
    expect(yield* Effect.flip(e.send("not-registered", id, open))).toMatchObject({
      _tag: "ChartNotRegistered",
      chartName: "not-registered",
    })
  })
  contract(38, function* (e) {
    yield* accept(e)
    yield* e.start(name, id)
    const before = yield* e.snapshot(name, id)
    expect(yield* e.send(name, id, close)).toMatchObject({ outcome: "Refused" })
    const sim = yield* Simulator.make(door)
    const refused = ok(sim.send(close))
    expect(observation(yield* e.snapshot(name, id), "Refused")).toEqual(
      observation(refused.snapshot, disposition(refused.trace)),
    )
    expect(observation(before, "Started")).toEqual(observation(sim.snapshot, "Started"))
    expect(before.seq).toBe(1)
  })
  contract(39, function* (e, ops) {
    yield* first(e)
    expect(yield* ops.listParked(name)).toEqual([])
  })
  contract(40, function* (e) {
    yield* accept(e)
    expect(yield* e.timeline(name, id)).toMatchObject({ entries: [] })
    let sim = yield* Simulator.make(door)
    for (const command of [open, close, open]) {
      yield* e.send(name, id, command)
      sim = ok(sim.send(command))
      expect(observation(yield* e.snapshot(name, id))).toEqual(observation(sim.snapshot))
    }
    const a = yield* e.timeline(name, id, { limit: 2 })
    const b = yield* e.timeline(name, id, { limit: 2, fromSeq: a.next! })
    expect(a.entries.map((s) => s.snapshot.seq)).toEqual([1, 2])
    expect(b.entries.map((s) => s.snapshot.seq)).toEqual([3, 4])
    expect([a.next, b.next]).toEqual([3, 5])
    // An event that was sent keeps its fields. See `Engine.Row`.
    expect([...a.entries, ...b.entries].slice(1).map((row) => row.event)).toEqual([open, close, open])
    expect(yield* e.timeline(name, id, { fromSeq: b.next! })).toMatchObject({ entries: [] })
    for (const row of [...a.entries, ...b.entries]) {
      expect(row.seq).toBe(row.snapshot.seq)
      expect(Number.isFinite(row.occurredAt)).toBe(true)
      expect(row.event).toBeDefined()
      expect(Array.isArray(row.trace)).toBe(true)
      expect(row.provenance._tag).toBe("ExternalAdmission")
      expect(row.snapshot).toMatchObject({ history: [], timers: [], activities: [] })
      expect(row.snapshot.facets).toBeDefined()
    }
  })

  it.effect("SemanticComparison shares Started, Handled, Refused and Handled across three tiers", () =>
    Effect.gen(function* () {
      const e = yield* Engine.StatechartEngine
      const handle = (yield* door.client)(id)
      const clientStart = yield* handle.start()
      const other = Statechart.id("other")
      const engineStart = yield* e.start(name, other)
      let sim = yield* Simulator.make(door)
      const opens = door.select(
        Query.gen(function* () {
          return (yield* Door).opens
        }),
      )
      const compare = Effect.fnUntraced(function* (
        status: SemanticComparison.OperationDisposition,
        engineStatus: string,
        clientStatus: string,
      ) {
        const snapshot = yield* e.snapshot(name, other)
        const expected = SemanticComparison.observe(sim.snapshot, opens.evaluate(sim.snapshot), status)
        expect(engineStatus).toBe(status)
        expect(clientStatus).toBe(status)
        expect(SemanticComparison.observe(snapshot, opens.evaluate(snapshot), status)).toEqual(expected)
        expect(
          SemanticComparison.observe(yield* handle.snapshot, yield* handle.read(opens), status),
        ).toEqual(expected)
        return expected.sequence
      })
      const seq = [yield* compare("Started", engineStart.outcome, clientStart.outcome)]
      for (const command of [open, open, close]) {
        sim = ok(sim.send(command))
        const a = yield* e.send(name, other, command)
        const b = yield* handle.send[command._tag]()
        seq.push(yield* compare(disposition(sim.trace), a.outcome, b.outcome))
      }
      expect(seq).toEqual([1, 2, 2, 3])
    }).pipe(Effect.provide(door.toLayer().pipe(Layer.provideMerge(layer("comparison"))))),
  )

  it.effect("Ticket client, server views, causal reads and Some(null) vs None", () =>
    Effect.gen(function* () {
      const engine = yield* Engine.StatechartEngine
      const ticket = (yield* TicketChart.client)(Statechart.id("42"))
      expect((yield* Statechart.registered(TicketChart)).chart).toBe(TicketChart)
      expect(Option.isSome(Statechart.clientForChart(TicketChart, ticket))).toBe(true)
      expect((yield* ticket.send.Assign({ assignee: "Sam" })).outcome).toBe("NotStarted")
      yield* ticket.start({ ticketId: "42" })
      const operatorHandle = yield* View.client(operator, "42")
      const readerHandle = yield* View.client(reader, "42")
      const nullable = TicketChart.at(Assigned).select(Query.of<null>(null))
      const optional = reader.withView("nullable", nullable, { schema: Schema.Null, error: Schema.Never })
      expect(readerHandle.id).toBe("42")
      expect(readerHandle).not.toHaveProperty("send")
      expect((yield* engine.readView(optional, "42", "nullable")).value).toEqual({ _tag: "None" })
      const result = yield* operatorHandle.send.Assign({ assignee: "Sam" })
      expect(result._tag).toBe("Handled")
      expect(result).not.toHaveProperty("snapshot")
      expect(result.position).toEqual({ chart: "Ticket", instance: "42", seq: 2 })
      expect(yield* readerHandle.read("banner", { after: result.position })).toEqual(
        Option.some({ id: "42", who: "Sam" }),
      )
      expect((yield* engine.readView(optional, "42", "nullable")).value).toEqual({
        _tag: "Some",
        value: null,
      })
      expect(
        (yield* Effect.flip(
          engine.readView(optional, "42", "nullable", { after: { ...result.position, instance: "43" } }),
        ))._tag,
      ).toBe("PositionMismatch")
      yield* ticket.send.Pause({ reason: "waiting" })
      expect(yield* ticket.read(banner)).toEqual(Option.none())
      yield* ticket.send.Resume()
      expect(yield* ticket.read(banner)).toEqual(Option.some({ id: "42", who: "Sam" }))
      yield* ticket.send.Resolve({ summary: "done" })
      expect((yield* ticket.awaitTerminal).value).toEqual({ assignee: "Sam", summary: "done" })
    }).pipe(Effect.provide(TicketChart.toLayer().pipe(Layer.provideMerge(layer("views"))))),
  )
}
