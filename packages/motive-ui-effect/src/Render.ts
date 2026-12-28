import type { View } from "@radiantops/motive"
import { Cause, type Option } from "effect"
import type { AsyncResult } from "effect/reactivity"

/** Sent in place of the last value once its connection has been lost too long. */
export interface Lost<E> {
  readonly lost: E
}

export interface Cases<A, E, I, F = I, B = I, P = I> {
  readonly initial: () => I
  readonly failure: (cause: Cause.Cause<E>) => F
  /** While `waiting`, the source is reopening and this may be out of date. */
  readonly absent: (waiting: boolean) => B
  readonly present: (value: A, waiting: boolean) => P
}

/** Only a successful delivery grants access to a value. Failure may still
 * contain previousSuccess, even with dropPrevious on a stream query. */
export function render<A, E, I, F, B, P>(
  result: AsyncResult.AsyncResult<Option.Option<A> | View.Positioned<A, string, string> | Lost<E>, E>,
  cases: Cases<A, E, I, F, B, P>,
): I | F | B | P {
  switch (result._tag) {
    case "Initial":
      return cases.initial()
    case "Failure":
      return cases.failure(result.cause)
    case "Success": {
      if ("lost" in result.value) return cases.failure(Cause.fail(result.value.lost))
      const option = "position" in result.value ? result.value.value : result.value
      return option._tag === "None"
        ? cases.absent(result.waiting)
        : cases.present(option.value, result.waiting)
    }
  }
}
