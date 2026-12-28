import { Context, Effect, Function, Option, Schema } from "effect"
import type * as Engine from "./Engine.js"

export const CorrelationEnvelope = Schema.Record(Schema.String, Schema.Json)
export type CorrelationEnvelope = typeof CorrelationEnvelope.Type

export const CurrentCorrelation = Context.Reference<Option.Option<CorrelationEnvelope>>(
  "@radiantops/motive/Provenance/CurrentCorrelation",
  { defaultValue: Option.none },
)

type Correlate = {
  <S extends Schema.Top>(
    schema: S,
    value: S["Type"],
  ): <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Schema.SchemaError, R | S["EncodingServices"]>
  <A, E, R, S extends Schema.Top>(
    effect: Effect.Effect<A, E, R>,
    schema: S,
    value: S["Type"],
  ): Effect.Effect<A, E | Schema.SchemaError, R | S["EncodingServices"]>
}

// Schema.Json validates nested objects without cloning them. A caller must
// remain free to change its original input after an admission has returned.
function own(envelope: CorrelationEnvelope): CorrelationEnvelope {
  const copy = structuredClone(envelope)
  const pending: Schema.Json[] = [copy]
  while (pending.length) {
    const value = pending.pop()
    if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value)
      for (const field of Object.values(value)) pending.push(field)
    }
  }
  return copy
}

function scope(merge: boolean): Correlate {
  return Function.dual(
    3,
    <A, E, R, S extends Schema.Top>(effect: Effect.Effect<A, E, R>, schema: S, value: S["Type"]) =>
      Effect.gen(function* () {
        const encoded = yield* Schema.encodeEffect(schema)(value)
        // Record alone can turn Date and Map instances into empty records.
        const json = yield* Schema.decodeUnknownEffect(Schema.Json)(encoded)
        const fields = own(
          yield* Schema.decodeUnknownEffect(CorrelationEnvelope, { onExcessProperty: "error" })(json),
        )
        const current = merge ? yield* CurrentCorrelation : Option.none()
        const envelope = Option.isSome(current) ? Object.freeze({ ...current.value, ...fields }) : fields
        return yield* Effect.provideService(effect, CurrentCorrelation, Option.some(envelope))
      }),
  )
}

/** Replace the ambient envelope for the duration of an Effect. */
export const withCorrelation = scope(false)
/** Shallowly merge encoded fields, giving the newest value precedence. */
export const annotateCorrelation = scope(true)

// In-process metadata follows the exact causal object. No keys, values or
// tracing identifiers are added to the provenance exported by a driver.
const correlations = new WeakMap<Engine.Provenance, Option.Option<CorrelationEnvelope>>()
export function attachCorrelation<P extends Engine.Provenance>(
  provenance: P,
  correlation: Option.Option<CorrelationEnvelope>,
): P {
  if (Option.isSome(correlation)) correlations.set(provenance, correlation)
  else correlations.delete(provenance)
  return provenance
}
export function correlationOf(provenance: Engine.Provenance): Option.Option<CorrelationEnvelope> {
  return correlations.get(provenance) ?? Option.none()
}
export function inheritCorrelation<P extends Engine.Provenance>(child: P, parent: Engine.Provenance): P {
  return attachCorrelation(child, correlationOf(parent))
}
