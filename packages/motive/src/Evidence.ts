import { Cause, Context, References, Schema, Tracer } from "effect"
import type { Provenance } from "./Engine.js"
import { CurrentCorrelation, correlationOf } from "./Provenance.js"
import { isRecord, Violation } from "./Types.js"

// Runtime.call merges registration services over the live fiber. Keep that
// fiber's tracer and span, and replace registration correlation even for None.
const withoutTracing = Context.omit(
  Tracer.Tracer,
  Tracer.ParentSpan,
  References.CurrentStackFrame,
  References.TracerEnabled,
  References.TracerSpanAnnotations,
  References.TracerSpanLinks,
  References.TracerTimingEnabled,
)
export function executionContext<R>(context: Context.Context<R>, provenance: Provenance) {
  return Context.add(withoutTracing(context), CurrentCorrelation, correlationOf(provenance))
}

/** Diagnostic evidence is intentionally payload-free. Native failures,
 * exception messages and annotations can all contain private material. */
export const Evidence = Schema.Array(
  Schema.Struct({
    kind: Schema.Literals(["Fail", "Die", "Interrupt"]),
    index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
)
export type Evidence = typeof Evidence.Type
export function evidenceOf(error: unknown): Evidence {
  return evidence(Cause.isCause(error) ? error : Cause.fail(error))
}
export function evidence(cause: Cause.Cause<unknown>): Evidence {
  return Object.freeze(
    cause.reasons.map((reason, index) =>
      Object.freeze({
        kind: Cause.isFailReason(reason)
          ? ("Fail" as const)
          : Cause.isDieReason(reason)
            ? ("Die" as const)
            : ("Interrupt" as const),
        index,
      }),
    ),
  )
}
/** What an application threw, or a plain error in its place. Looking at an object
 * can run its code, which can throw again. A revoked Proxy always does. This looks
 * once at what the engines look at later. An object that resists only loses its
 * details in the log. No client depends on this check. */
export function readable(thrown: unknown): unknown {
  try {
    if (thrown instanceof Violation && isRecord(thrown.context)) evidenceOf(thrown.context.cause)
    evidenceOf(thrown)
    return thrown
  } catch {
    return new Error("The error [could not be read]")
  }
}
