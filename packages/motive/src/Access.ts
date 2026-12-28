import { Effect } from "effect"

/** A policy can succeed with no value or return a definite boolean. TypeScript
 * allows a value-returning function where a void function is expected, including
 * Effect's variance witness. Also check the iterator result so that an optional
 * boolean cannot silently satisfy the void branch. */
export type AccessCheck<E, R = never> =
  | Effect.Effect<boolean, E, R>
  | (Effect.Effect<void, E, R> & Iterable<Effect.Effect<void, E, R>, void>)

/** An untyped host can also return a non-Effect or an unexpected success value. */
export function admitted<E, R>(check: () => Effect.Effect<unknown, E, R>): Effect.Effect<boolean, E, R> {
  return Effect.suspend(() => {
    const answer = check()
    return Effect.isEffect(answer) ? answer : Effect.die(new TypeError("It did not return an Effect."))
  }).pipe(Effect.map((answer) => answer === true || answer === undefined))
}
