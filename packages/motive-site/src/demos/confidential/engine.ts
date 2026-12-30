import {
  Activity,
  Incident,
  Resource,
  Retry,
  Rules,
  Selection,
  State,
  Statechart,
  StatechartEngine,
} from "@radiantops/motive"
import { Cause, Deferred, Effect, Layer, Logger, Option, References, Result, Schema, Stream } from "effect"
import { open, CountWords as OpenActivity } from "../../lessons/wave2d/charts/private02.js"
import { count, sentinel } from "../../lessons/wave2d/charts/private03.js"
import { serialize } from "../../lessons/wave2d/serialize.js"
import { waitForPark } from "../operations/waitForPark.js"

export const text = "Withhold draft.md from publication " + sentinel
export const scenarios = {
  clean: "Clean count",
  copy: "Copy excerpt",
  key: "Put text in the key",
  parse: "Fail with ParseError",
  acquire: "Fail in acquire",
  caught: "Catch the defect",
  park: "Leave it unhandled",
  log: "Log in the handler",
}
export type Scenario = keyof typeof scenarios | "field"
function scan(label: string, data: string) {
  return { label, data, matches: data.split(sentinel).length - 1 }
}
type Scan = ReturnType<typeof scan>
const json = (label: string, value: unknown) => scan(label, JSON.stringify(value, null, 2))
const id = Statechart.id("draft")
export const unmounted = Effect.gen(function* () {
  const client = (yield* open.client)(id)
  const start = yield* Effect.result(client.start())
  if (Result.isSuccess(start)) return yield* Effect.die("Unexpected open root")
  if (start.failure._tag !== "ResourceRequirementsNotClosed") return yield* start.failure
  const { entries } = yield* client.timeline()
  return { error: start.failure._tag, entries, seq: entries.at(-1)?.seq ?? 0 }
}).pipe(
  Effect.provide(
    open
      .toLayer({
        activities: {
          CountWords: OpenActivity.of(({ input }) => Effect.succeed(count(input.document))),
        },
      })
      .pipe(Layer.provideMerge(StatechartEngine.layerMemory)),
  ),
)

class ParseError extends Schema.TaggedClass<ParseError, { readonly brand: unique symbol }>()("ParseError", {
  excerpt: Schema.String,
}) {}
const Unreadable = Schema.TaggedStruct("Unreadable", { excerpt: Schema.String })
const DraftFile = Resource.make("DraftFile", {
  key: Schema.NonEmptyString,
  resource: Schema.Struct({ text: Schema.String }),
  acquisitionError: Unreadable,
})
const DraftFiles = DraftFile.as("DraftFiles")
const CountWords = Activity.make("CountWords", {
  input: Schema.Struct({ document: DraftFile.Input }),
  success: Schema.Union([Schema.Int, Schema.Struct({ words: Schema.Int, preview: Schema.String })]),
  error: ParseError,
})
const Again = Retry.make("Again")

function counter(mode: Scenario, native: Scan[]) {
  const rules = Rules.of<typeof Counting>()
  class Counting extends State.Atomic<Counting>()("Counting", {
    unsafeText: Schema.optionalKey(Schema.String),
    words: Schema.optionalKey(Schema.Int),
    preview: Schema.optionalKey(Schema.String),
    failure: Schema.optionalKey(Schema.String),
  }) {
    static rules = rules(this, ({ provide, invoke, on }) => [
      provide(DraftFiles),
      invoke(CountWords, () => ({ document: DraftFile.acquire(mode === "key" ? text : "draft.md") })).retry(
        Again,
      ),
      on(CountWords.Done).update(Counting, ({ event }) =>
        typeof event.value === "number" ? { words: event.value } : event.value,
      ),
      on(CountWords.Error).update(Counting, ({ event }) =>
        "excerpt" in event.error
          ? { failure: event.error._tag, preview: event.error.excerpt }
          : { failure: event.error._tag },
      ),
      ...(mode === "park"
        ? []
        : [
            on(CountWords.Defect).update(Counting, ({ event }) => {
              // In-process probe only. Keep native errors out of the returned patch.
              native.push(
                json("event.defect", String(event.defect)),
                json(
                  "event.incident.cause",
                  event.incident.cause.reasons.map((r) =>
                    Cause.isDieReason(r) ? String(r.defect) : r._tag,
                  ),
                ),
                json("Incident.redact(…).cause", Incident.redact(event.incident).cause),
              )
              return { failure: "Defect" }
            }),
          ]),
    ])
  }
  const chart = Statechart.make(Counting, {
    input: Schema.Boolean,
    init: ({ input }) => [new Counting(input ? { unsafeText: text } : {})],
  })
  return { chart, projection: chart.at(Counting).select() }
}

const mounted = counter("clean", [])
export const requirements = (provider: boolean) =>
  (provider ? mounted.chart : open).resourceRequirements.length

export function runCounter(mode: Scenario) {
  return Effect.gen(function* () {
    const native: Scan[] = []
    const logs: unknown[] = []
    const reported = yield* Deferred.make<void>()
    const logger = Logger.make(({ message, cause }) => {
      // Count each message once, even when the stack repeats it.
      logs.push({
        message,
        errors: cause.reasons.map((r) => (Cause.isDieReason(r) ? String(r.defect) : r._tag)),
      })
      Deferred.doneUnsafe(reported, Effect.void)
    })
    const { chart, projection } = counter(mode, native)
    const trace: [string, string][] = []
    const admitted = yield* Deferred.make<void>()
    const retry = yield* Deferred.make<void>()
    const released = yield* Deferred.make<void>()
    const withRetry = mode === "parse" || mode === "acquire"
    const hooks = DraftFile.of({
      acquire: ({ key, grant }) =>
        Effect.gen(function* () {
          yield* Deferred.await(grant.attempt === 1 ? admitted : retry)
          trace.push(["acquire", key])
          if (mode === "acquire") return yield* Effect.fail(Unreadable.make({ excerpt: sentinel }))
          return { text }
        }),
      release: ({ value, exit }) =>
        Effect.sync(() => {
          trace.push(["release", "value.text · " + count(value) + " words · " + exit._tag])
        }),
      releaseGrant: (request) =>
        Effect.gen(function* () {
          trace.push([
            "releaseGrant",
            request.disposition +
              " · commit #" +
              request.commit.seq +
              ("value" in request ? " · value present" : " · value absent"),
          ])
          if (request.grant.attempt === (withRetry ? 2 : 1)) yield* Deferred.succeed(released, undefined)
        }),
    })
    const handlers = {
      activities: {
        CountWords: CountWords.of(({ input }) =>
          Effect.gen(function* () {
            const document = input.document
            trace.push(["CountWords", document.text])
            const excerpt = document.text.split(" ").at(-1)!
            if (mode === "parse") return yield* Effect.fail(new ParseError({ excerpt }))
            if (mode === "caught" || mode === "park") return yield* Effect.die(new Error(excerpt))
            if (mode === "log") {
              trace.push(["Effect.log", excerpt])
              yield* Effect.log(excerpt)
            }
            const words = count(document)
            return mode === "copy" ? { words, preview: excerpt } : words
          }),
        ),
      },
      retries: { Again: () => ({ times: withRetry ? 1 : 0 }) },
    }
    const live = chart
      .toLayer(handlers)
      .pipe(Layer.provide(DraftFile.toLayer(hooks)), Layer.provideMerge(StatechartEngine.layerMemory))
    return yield* Effect.gen(function* () {
      const engine = yield* StatechartEngine.StatechartEngine
      const ops = yield* StatechartEngine.StatechartOps
      const client = (yield* chart.client)(id)
      const start = yield* client.start(mode === "field")
      const before = yield* client.snapshot
      const { unsafeText } = Option.getOrThrow(Selection.option(projection, before))
      if (unsafeText !== undefined) trace.push(["init", "unsafeText: " + unsafeText])
      const member = before.activities[0]!
      const scans = [
        json("Snapshot at admission", JSON.parse(serialize(before))),
        json("Activity input", member.input),
        json("Admitted claims", member.claims),
        json(
          "Provider ledger",
          Object.values(before.facets.providers).map((p) => p.ledger.entries),
        ),
      ]
      yield* Deferred.succeed(admitted, undefined)
      if (withRetry) {
        const next = yield* engine.changes(chart.name, id).pipe(
          Stream.map(({ snapshot }) => snapshot.activities[0]?.retryJournal),
          Stream.filter((journal) => journal !== undefined),
          Stream.runHead,
        )
        scans.push(json("Retry journal", Option.getOrThrow(next)))
        yield* Deferred.succeed(retry, undefined)
      }
      let outcome: string
      if (mode === "park") {
        const head = yield* waitForPark(ops, chart.name)
        const incident = yield* ops.incident(head.target, head.incidentId)
        if (!incident) return yield* Effect.die("Missing parked incident")
        scans.push(json("Stored incident", incident))
        outcome = "Root parked"
      } else {
        yield* Deferred.await(released)
        const after = yield* client.snapshot
        const selected = Selection.option(projection, after)
        const result = Option.getOrThrow(selected)
        outcome = result.failure ?? "Word count: " + result.words
        if (result.words !== undefined) {
          const cleanup = trace.findIndex(([step]) => step === "releaseGrant")
          trace.splice(cleanup, 0, ["Commit #" + after.seq, "words: " + result.words])
        }
        scans.push(
          json("Outcome snapshot", JSON.parse(serialize(after))),
          json("Committed state", after.states),
          json("Public Selection", selected),
        )
      }
      if (mode === "caught" || mode === "park" || mode === "log") yield* Deferred.await(reported)
      const { entries } = yield* engine.timeline(chart.name, id)
      const last = entries.at(-1)!
      scans.push(json("Timeline row #" + last.seq, last), json("Timeline event", last.event ?? null))
      return {
        start: start.outcome,
        outcome,
        trace,
        scans,
        native,
        logs: json("Host Effect logger", logs),
        seq: last.seq,
      }
    }).pipe(
      Effect.provide(live),
      Effect.provideService(Logger.CurrentLoggers, new Set([logger])),
      Effect.provideService(References.MinimumLogLevel, "Info"),
    )
  }).pipe(Effect.timeout("5 seconds"))
}

export type Report = Effect.Success<ReturnType<typeof runCounter>>
