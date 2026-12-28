import { Effect } from "effect"

/** Whether an access check that an app wrote lets the caller in. TypeScript accepts an
 * Effect of a boolean where one of void is asked for, so `false` has to refuse. Plain
 * JavaScript can return something that is no Effect, and running that would never end. */
export function admitted<E, R>(check: () => Effect.Effect<unknown, E, R>): Effect.Effect<boolean, E, R> {
  return Effect.suspend(() => {
    const answer = check()
    return Effect.isEffect(answer) ? answer : Effect.die(new TypeError("It did not return an Effect."))
  }).pipe(Effect.map((answer) => answer !== false))
}
