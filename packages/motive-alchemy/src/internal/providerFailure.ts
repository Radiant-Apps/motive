import { Cause, Effect, Redacted } from "effect"

/** Keep provider I/O interruptible. The handler must still run when cancellation
 * itself causes a provider finalizer to die with private data. */
export function protectProvider<E extends Error>(error: () => E) {
  return <A, E2, R>(operation: Effect.Effect<A, E2, R>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.catchCause(restore(operation), (cause) => providerFailure(error(), cause)),
    )
}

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
