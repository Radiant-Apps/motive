import { Cause, Effect, Schema, Stream } from "effect"
import { Engine, evidence } from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import type { View } from "@radiantops/motive"
import {
  type Frame,
  type Read,
  answered,
  answeredStream,
  contained,
  mismatch,
  validPosition,
} from "./Protocol.js"

export type Views = Readonly<Record<string, View.Spec>>
export interface Installed extends View.Descriptor {
  readonly views: Views
  readonly send: View.Source["accepts"]
}

type Failure = object | string | number | boolean | bigint | symbol | null | undefined

function codec(spec: View.Spec) {
  const value = Schema.make<Schema.Codec<unknown, unknown, object, never>>(spec.schema.ast)
  const error = Schema.make<Schema.Codec<Failure, unknown, object, never>>(spec.error.ast)
  // The driver already ran the view encoder. Only lower its encoded side to
  // JSON here, so a transform or a serviceful encoder never runs twice.
  return {
    json: Schema.encodeUnknownEffect(Schema.toCodecJson(Schema.toEncoded(value))),
    decode: Schema.decodeUnknownEffect(Schema.toCodecJson(value)),
    refusal: Schema.decodeUnknownEffect(Schema.toCodecJson(error)),
  }
}

export function projections(surface: Installed) {
  const chartName = surface.chart.name
  const entries = new Map(Object.entries(surface.views).map(([key, spec]) => [key, codec(spec)]))
  function select(request: Read) {
    const { view, instanceId, after } = request
    const target = { chartName, instanceId, view }
    const entry = entries.get(view)
    if (!entry) return Effect.fail(new Engine.UnknownView(target))
    if (after && !validPosition(after, chartName, instanceId))
      return Effect.fail(mismatch(chartName, instanceId, after))
    const rejection = (cause: Cause.Cause<unknown>) =>
      new Engine.InvalidView({ ...target, evidence: evidence(cause) })
    const invalid = (cause: Cause.Cause<unknown>) => Original.withOriginal(rejection(cause), cause)
    // A client logs only what its codec throws, as it does for a command. A
    // value that its schema merely refuses can have private keys in its path.
    const decoded = contained(rejection, target, "The View was not delivered.")
    // The error leaves out why a View cannot be encoded, so the server logs it.
    const checked = <A, X, R>(effect: Effect.Effect<A, X, R>) =>
      effect.pipe(
        contained(invalid, target),
        Effect.tapError((error) => Original.report(error, "The View was not delivered.", target)),
      )
    return Effect.succeed({
      // The surface has already selected this View. Only the server can fix a
      // registration that does not recognize it.
      disagrees: () => checked(Effect.die(new TypeError("ViewAndRegistrationDisagree"))),
      encode: ({ position, value }: Engine.ViewResult): Effect.Effect<Frame, Engine.InvalidView> =>
        value._tag === "None"
          ? Effect.succeed({ position, value })
          : entry.json(value.value).pipe(
              Effect.map((data) => ({ position, value: { _tag: "Some" as const, value: data } })),
              checked,
            ),
      decode: ({ position, value }: Frame, positioned = false) =>
        Effect.gen(function* () {
          if (!validPosition(position, chartName, instanceId) || position.seq < (after?.seq ?? 1))
            return yield* mismatch(chartName, instanceId, after)
          const result = yield* value._tag === "None"
            ? Effect.succeedNone
            : entry.decode(value.value).pipe(Effect.asSome, decoded)
          return positioned ? Object.freeze({ position: Object.freeze(position), value: result }) : result
        }),
      refuse: (error: Engine.ViewRefused) => {
        if (error.chartName !== chartName || error.instanceId !== instanceId || error.view !== view)
          return Effect.fail(invalid(Cause.fail(error)))
        return entry.refusal(error.reason).pipe(decoded, Effect.flatMap(Effect.fail))
      },
    })
  }
  return {
    select,
    read: (request: Read) =>
      Effect.gen(function* () {
        const { encode, disagrees } = yield* select(request)
        const engine = yield* Engine.StatechartEngine
        const result = yield* engine
          .readView(surface, request.instanceId, request.view, request)
          .pipe(
            answered({ chartName, instanceId: request.instanceId, operation: "read" }, "Read"),
            Effect.catchTag("UnknownView", disagrees),
          )
        return yield* encode(result)
      }),
    observe: (request: Read) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const { encode, disagrees } = yield* select(request)
          const engine = yield* Engine.StatechartEngine
          return engine.observeView(surface, request.instanceId, request.view, request).pipe(
            answeredStream({ chartName, instanceId: request.instanceId, operation: "observe" }),
            Original.catchInPull((pull) => Effect.catchTag(pull, "UnknownView", disagrees)),
            Stream.mapEffect(encode),
          )
        }),
      ),
  }
}
