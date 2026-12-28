import { expect, it } from "@effect/vitest"
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  SchemaGetter,
  Tracer,
} from "effect"
import { TestClock } from "effect/testing"
import { expectTypeOf } from "expect-type"
import {
  Activity,
  Provenance,
  Query,
  Retry,
  Rules,
  Runtime,
  State,
  Statechart,
  StatechartEngine as Engine,
  States,
  Timer,
} from "@radiantops/motive"
import { evidence } from "../src/Evidence.js"

const { CurrentCorrelation, annotateCorrelation, correlationOf, withCorrelation } = Provenance
const Request = Schema.Struct({ requestSecret: Schema.String })
const registered = { requestSecret: "private-registration" }
const started = { requestSecret: "private-start" }
const sent = { requestSecret: "private-command" }

class Format extends Context.Service<Format, (n: number) => string>()("CorrelationFormat") {}
const Label = Schema.Struct({
  id: Schema.String.pipe(
    Schema.decodeTo(Schema.Finite, {
      decode: SchemaGetter.transform((s: string) => Number(s.slice(1))),
      encode: SchemaGetter.transformEffect((n: number) => Effect.map(Format, (format) => format(n))),
    }),
  ),
})

it.effect("encodes with services, replaces or shallowly merges in scope, and freezes owned JSON", () =>
  Effect.gen(function* () {
    const fields = { requestSecret: "first", nested: { previous: true }, keep: [{ x: 1 }] }
    const replace = withCorrelation(CurrentCorrelation, Label, { id: 12 })
    expectTypeOf(replace).toEqualTypeOf<
      Effect.Effect<Option.Option<Provenance.CorrelationEnvelope>, Schema.SchemaError, Format>
    >()
    const patch = { nested: { current: true }, ...sent }
    const inside = yield* Effect.gen(function* () {
      const before = yield* CurrentCorrelation
      expect(yield* replace).toEqual(Option.some({ id: "#12" }))
      const merged = yield* CurrentCorrelation.pipe(annotateCorrelation(Schema.Unknown, patch))
      expect(merged).toEqual(Option.some({ ...fields, ...patch }))
      expect(yield* annotateCorrelation(CurrentCorrelation, Label, { id: 2 })).toEqual(
        Option.some({ ...fields, id: "#2" }),
      )
      expect(yield* CurrentCorrelation).toBe(before)
      return Option.getOrThrow(merged)
    }).pipe(
      withCorrelation(Schema.Unknown, fields),
      Effect.provideService(Format, (n) => "#" + n),
    )
    fields.keep[0]!.x = 2
    patch.nested.current = false
    expect(inside.keep).toEqual([{ x: 1 }])
    expect(inside.nested).toEqual({ current: true })
    expect(Object.isFrozen(inside)).toBe(true)
    expect(Object.isFrozen(inside.keep)).toBe(true)
    expect(Object.isFrozen(inside.nested)).toBe(true)
    expect(yield* CurrentCorrelation).toEqual(Option.none())
    expect(yield* annotateCorrelation(CurrentCorrelation, Request, sent)).toEqual(Option.some(sent))
  }),
)

it.effect("rejects non-record and non-JSON encodings before the wrapped operation", () =>
  Effect.gen(function* () {
    let ran = false
    const target = Effect.sync(() => {
      ran = true
    })
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    for (const invalid of [
      42,
      "string",
      null,
      [],
      { id: undefined },
      { id: 1n },
      { id: Infinity },
      new Date(0),
      { id: new Date(0) },
      new Map(),
      cycle,
      { [Symbol()]: "hidden" },
    ]) {
      const error = yield* Effect.flip(target.pipe(withCorrelation(Schema.Unknown, invalid)))
      expect(Schema.isSchemaError(error)).toBe(true)
    }
    const error = yield* Effect.flip(annotateCorrelation(target, Schema.NonEmptyString, ""))
    expect(Schema.isSchemaError(error)).toBe(true)
    expect(ran).toBe(false)
  }),
)

function recorder() {
  const spans: Tracer.Span[] = []
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    },
  })
  return { spans, tracer }
}

function coordinates(spans: readonly Tracer.Span[], name: string) {
  return spans.filter((span) => span.name === name).map((span) => Object.fromEntries(span.attributes))
}
function step(chart: string, id: string, seq: number, stimulus: string, cause = "ExternalAdmission") {
  return {
    "motive.chart.name": chart,
    "motive.instance.id": id,
    "motive.stimulus": stimulus,
    "motive.step.seq": seq,
    "motive.causation.type": cause,
  }
}

it.effect(
  "hides admission context from guards, updates and Queries and traces fast steps and early interruption",
  () => {
    const { spans, tracer } = recorder()
    const reads: unknown[] = []
    function observe() {
      reads.push(Fiber.getCurrent()?.getRef(CurrentCorrelation))
    }
    const Change = Schema.TaggedStruct("Change", { value: Schema.String })
    const rules = Rules.of<typeof Fast>()
    class Fast extends State.Atomic<Fast>()("Fast", {
      last: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))),
    }) {
      static rules = rules(this, ({ on }) => [
        on(Change)
          .when(() => {
            observe()
            return true
          })
          .update(Fast, ({ event }) => {
            observe()
            return Query.gen(function* () {
              yield* Fast
              observe()
              return { last: event.value }
            })
          }),
      ])
    }
    const chart = Statechart.make(Fast, { accepts: [Change] })
    return Effect.gen(function* () {
      yield* chart.register().pipe(withCorrelation(Request, registered))
      const bind = yield* chart.client
      const client = bind(Statechart.id("fast"))
      yield* withCorrelation(client.start(), Request, started)
      yield* client.send.Change({ value: "secret-event" }).pipe(withCorrelation(Request, sent))
      expect(reads).toEqual([Option.none(), Option.none(), Option.none()])
      yield* client.interrupt.pipe(withCorrelation(Request, registered))
      const unborn = bind(Statechart.id("early"))
      yield* unborn.interrupt.pipe(withCorrelation(Request, sent))
      const rows = (yield* client.timeline()).entries
      expect(rows.map((entry) => correlationOf(entry.provenance))).toEqual([
        Option.some(started),
        Option.some(sent),
        Option.some(registered),
      ])
      expect(correlationOf((yield* unborn.timeline()).entries[0]!.provenance)).toEqual(Option.some(sent))
      expect(coordinates(spans, "Statechart.execute")).toEqual([
        step("Fast", "fast", 1, "Start"),
        step("Fast", "fast", 2, "Event"),
        step("Fast", "fast", 3, "Interrupt"),
        step("Fast", "early", 1, "Interrupt"),
      ])
    }).pipe(Effect.provide(Engine.layerMemory), Effect.withTracer(tracer))
  },
)

const Run = Schema.TaggedStruct("Run", { payload: Schema.String })
const Perform = Activity.make("Perform", { input: Schema.String, success: Schema.String })
const Worker = Perform.as("Worker")
const rules = Rules.of<typeof Process>()
class Process extends State.Compound<Process>()("Process") {
  static states = States.make(() => [Ready, Busy, Finished])
}
class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Run, Busy, ({ event }) => ({ payload: event.payload }))])
}
class Busy extends State.Atomic<Busy>()("Busy", { payload: Schema.String }) {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(Worker, ({ state }) => state.payload),
    on(Worker.Done, Finished, ({ event }) => event.value),
  ])
}
class Finished extends State.Done<Finished>()("Finished", Schema.String) {}
const processChart = Statechart.make(Process, { accepts: [Run] })

it.effect(
  "traces activity and execute coordinates without payloads, correlation or durable span identifiers",
  () => {
    const live = recorder()
    const stale = recorder()
    const seen: unknown[] = []
    return Effect.gen(function* () {
      yield* processChart
        .register({
          activities: {
            Perform: ({ input, provenance }) =>
              Effect.gen(function* () {
                const span = yield* Effect.orDie(Effect.currentSpan)
                seen.push([
                  input,
                  yield* CurrentCorrelation,
                  correlationOf(provenance),
                  span.name,
                  (yield* Effect.tracer) === live.tracer,
                ])
                return "private-output"
              }),
          },
        })
        .pipe(
          withCorrelation(Request, registered),
          Effect.withSpan("registration"),
          Effect.withTracer(stale.tracer),
        )
      const client = (yield* processChart.client)(Statechart.id("process"))
      yield* client.start().pipe(withCorrelation(Request, started))
      yield* client.send.Run({ payload: "private-input" }).pipe(withCorrelation(Request, sent))
      yield* client.awaitTerminal
      expect(seen).toEqual([
        ["private-input", Option.some(sent), Option.some(sent), "Statechart.activity", true],
      ])
      expect(coordinates(stale.spans, "Statechart.activity")).toEqual([])
      expect(
        coordinates(live.spans, "Statechart.activity"),
        "OTel activity attributes must contain structural coordinates only",
      ).toEqual([
        {
          "motive.chart.name": "Process",
          "motive.instance.id": "process",
          "motive.activity.tag": "Perform",
          "motive.activity.occurrence": "Worker",
          "motive.activity.state": "Busy",
          "motive.activity.attempt": 1,
        },
      ])
      expect(coordinates(live.spans, "Statechart.execute")).toEqual([
        step("Process", "process", 1, "Start"),
        step("Process", "process", 2, "Event"),
        step("Process", "process", 3, "Outcome", "CommittedIntent"),
      ])
      const rows = (yield* client.timeline()).entries
      const causes = rows.map((row) => row.provenance)
      expect(causes.map(correlationOf)).toEqual([
        Option.some(started),
        Option.some(sent),
        Option.some(sent),
      ])
      const durable = JSON.parse(JSON.stringify(causes))
      expect(durable).toEqual([
        { _tag: "ExternalAdmission", admissionId: JSON.stringify(["Process", "process", 1]) },
        { _tag: "ExternalAdmission", admissionId: JSON.stringify(["Process", "process", 2]) },
        {
          _tag: "CommittedIntent",
          owner: { chartName: "Process", instanceId: "process" },
          seq: 2,
          actionIndex: 0,
        },
      ])
      expect(correlationOf({ ...causes[1]! })).toEqual(Option.none())
      const span = live.spans[0]!
      const diagnostic = evidence(Cause.die({ traceId: span.traceId, spanId: span.spanId, ...sent }))
      expect(diagnostic).toEqual([{ kind: "Die", index: 0 }])
    }).pipe(
      Effect.provide(Engine.layerMemory),
      Effect.annotateSpans("private-ambient", "private-value"),
      Effect.withTracer(live.tracer),
    )
  },
)

it.effect("an uncorrelated discarded admission clears toLayer context even with zero diary retention", () =>
  Effect.gen(function* () {
    const observed: unknown[] = []
    const layer = processChart.toLayer({
      activities: {
        Perform: ({ provenance }) =>
          Effect.gen(function* () {
            observed.push(yield* CurrentCorrelation, correlationOf(provenance))
            return "result"
          }),
      },
    })
    yield* Layer.build(layer).pipe(withCorrelation(Request, registered))
    const client = (yield* processChart.client)(Statechart.id("absent"))
    yield* client.start().pipe(withCorrelation(Request, started))
    yield* client.send.Run({ payload: "input" }, { discard: true })
    yield* client.awaitTerminal
    expect(observed).toEqual([Option.none(), Option.none()])
    expect((yield* client.timeline()).entries).toEqual([])
  }).pipe(Effect.provide(Engine.layerMemoryWith({ timelineRetention: 0 }))),
)
it.effect(
  "retains the original request through timer, retry, Activity progress and emission despite a later send",
  () => {
    const Wake = Timer.relative("Wake")
    const Other = Schema.TaggedStruct("Other", {})
    const Progress = Schema.TaggedStruct("Progress", {})
    const Note = Schema.TaggedStruct("Note", {})
    const Retryable = Schema.TaggedStruct("Retryable", {})
    const Work = Activity.make("Work", {
      success: Schema.Void,
      error: Retryable,
      sends: [Progress],
      emits: [Note],
    })
    const Again = Retry.make("Again")
    const timed = Rules.of<typeof Timed>()
    class Timed extends State.Compound<Timed>()("Timed") {
      static states = States.make(() => [Waiting, Attempt, End])
      static rules = timed(this, ({ on }) => [on(Other)])
    }
    class Waiting extends State.Atomic<Waiting>()("Waiting") {
      static rules = timed(this, ({ on, arm }) => [arm(Wake), on(Wake.Done, Attempt)])
    }
    class Attempt extends State.Atomic<Attempt>()("Attempt") {
      static rules = timed(this, ({ invoke, on }) => [
        invoke(Work).retry(Again),
        on(Progress),
        on(Work.Done, End),
        on(Work.Error, End),
      ])
    }
    class End extends State.Done<End>()("End") {}
    const chart = Statechart.make(Timed, { accepts: [Other] })
    const { spans, tracer } = recorder()
    return Effect.gen(function* () {
      const seen: unknown[] = []
      const delivered = yield* Deferred.make<void>()
      const capture = (label: string, provenance: Engine.Provenance) =>
        Effect.gen(function* () {
          seen.push([label, yield* CurrentCorrelation, correlationOf(provenance)])
        })
      yield* chart
        .register({
          timers: { Wake: ({ provenance }) => Effect.as(capture("timer", provenance), 100) },
          activities: {
            Work: ({ provenance, send, emit }) =>
              Effect.gen(function* () {
                const attempt = yield* Runtime.CurrentAttempt
                yield* capture("activity-" + attempt, provenance)
                if (attempt === 1) return yield* Effect.fail(Retryable.make({}))
                yield* send(Progress.make({}))
                yield* emit(Note.make({}))
              }),
          },
          retries: {
            Again: ({ provenance }) => Effect.as(capture("retry", provenance), Schedule.recurs(1)),
          },
          emits: {
            Note: ({ provenance }) =>
              Effect.andThen(
                capture("emit", provenance),
                Effect.asVoid(Deferred.succeed(delivered, undefined)),
              ),
          },
        })
        .pipe(withCorrelation(Request, registered))
      const client = (yield* chart.client)(Statechart.id("timed"))
      yield* client.start().pipe(withCorrelation(Request, started))
      yield* client.send.Other().pipe(withCorrelation(Request, sent))
      yield* TestClock.adjust(99)
      expect(seen).toHaveLength(1)
      yield* TestClock.adjust(1)
      yield* client.awaitTerminal
      yield* Deferred.await(delivered)
      expect(seen).toEqual(
        ["timer", "activity-1", "retry", "activity-2", "emit"].map((label) => [
          label,
          Option.some(started),
          Option.some(started),
        ]),
      )
      const rows = (yield* client.timeline()).entries
      expect(rows[1]!.provenance._tag).toBe("ExternalAdmission")
      expect(correlationOf(rows[1]!.provenance)).toEqual(Option.some(sent))
      for (const row of rows.slice(2)) {
        expect(row.provenance._tag).toBe("CommittedIntent")
        expect(correlationOf(row.provenance)).toEqual(Option.some(started))
      }
      expect(coordinates(spans, "Statechart.execute").map((s) => s["motive.stimulus"])).toEqual([
        "Start",
        "Event",
        "Timer",
        "WaitRetry",
        "Retry",
        "Progress",
        "ActivityEmit",
        "Outcome",
      ])
      expect(coordinates(spans, "Statechart.activity").map((s) => s["motive.activity.attempt"])).toEqual([
        1, 2,
      ])
    }).pipe(Effect.provide(Engine.layerMemory), Effect.withTracer(tracer))
  },
)

it.effect(
  "carries the triggering admission across child birth, sends, subscribed emits and terminal outcome",
  () =>
    Effect.gen(function* () {
      const Finish = Schema.TaggedStruct("Finish", {})
      const Result = Schema.TaggedStruct("Result", {})
      const childRules = Rules.of<typeof Child>()
      class Child extends State.Compound<Child>()("Child") {
        static states = States.make(() => [Open, Closed])
      }
      class Open extends State.Atomic<Open>()("Open") {
        static rules = childRules(this, ({ on }) => [on(Finish, Closed).emit(Result)])
      }
      class Closed extends State.Done<Closed>()("Closed") {}
      const child = Statechart.make(Child, { accepts: [Finish] })
      const parentRules = Rules.of<typeof Parent>()
      class Parent extends State.Compound<Parent>()("Parent") {
        static states = States.make(() => [Active, Complete])
      }
      class Active extends State.Atomic<Active>()("Active") {
        static rules = parentRules(this, ({ on, spawn }) => [
          spawn(child),
          on(Finish).send(child.events.Finish),
          on(child.emits.Result),
          on(child.Done, Complete),
        ])
      }
      class Complete extends State.Done<Complete>()("Complete") {}
      const parent = Statechart.make(Parent, { accepts: [Finish] })
      const emission = yield* Deferred.make<unknown>()
      yield* child
        .register({
          emits: {
            Result: ({ provenance }) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(emission, [yield* CurrentCorrelation, correlationOf(provenance)])
              }),
          },
        })
        .pipe(withCorrelation(Request, registered))
      yield* parent.register()
      const client = (yield* parent.client)(Statechart.id("root"))
      yield* client.start().pipe(withCorrelation(Request, started))
      const handle = yield* client.child(child)
      yield* client.send.Finish().pipe(withCorrelation(Request, sent))
      yield* client.awaitTerminal
      expect(yield* Deferred.await(emission)).toEqual([Option.some(sent), Option.some(sent)])
      const childRows = (yield* handle.timeline()).entries
      const parentRows = (yield* client.timeline()).entries
      expect(childRows.map((r) => [r.provenance._tag, correlationOf(r.provenance)])).toEqual([
        ["CommittedIntent", Option.some(started)],
        ["CommittedIntent", Option.some(sent)],
      ])
      expect(parentRows.map((r) => [r.provenance._tag, correlationOf(r.provenance)])).toEqual([
        ["ExternalAdmission", Option.some(started)],
        ["ExternalAdmission", Option.some(sent)],
        ["CommittedIntent", Option.some(sent)],
        ["CommittedIntent", Option.some(sent)],
      ])
      for (const row of parentRows.slice(2)) {
        expect(row.provenance).toMatchObject({
          owner: { chartName: child.name, instanceId: handle.id },
          seq: 2,
        })
      }
    }).pipe(Effect.provide(Engine.layerMemory)),
)
