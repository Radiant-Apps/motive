import { Cause, Effect, Redacted } from "effect"

/** Vendor failures can contain credentials. Keep the original Cause available
 * in process, outside the fields Alchemy traverses and unwraps for state. */
export function providerFailure<E extends Error>(error: E, cause: Cause.Cause<unknown>) {
  if (Cause.hasInterruptsOnly(cause))
    return Effect.failCause(
      Cause.fromReasons<never>(
        cause.reasons
          .filter(Cause.isInterruptReason)
          .map((reason) => Cause.makeInterruptReason(reason.fiberId)),
      ),
    )
  Object.defineProperty(error, "cause", { value: Redacted.make(cause), enumerable: false })
  return Effect.fail(error)
}
