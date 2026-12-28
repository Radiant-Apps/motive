import type { Ref, Tag } from "./State.js"
import type { Multiple, NonEmpty, Problem } from "./Types.js"

/** Index the tuple positions by label, so distinct sibling tags cost one map. */
type Positions<C extends readonly Ref[]> = {
  [K in Extract<keyof C, `${number}`> as Tag<C[K]>]: K
}
type MoreThanOne<K, Full = K> = K extends unknown ? ([Full] extends [K] ? never : K) : never
type Duplicate<P> = { [K in keyof P]: [MoreThanOne<P[K]>] extends [never] ? never : K }[keyof P]
type Siblings<C extends readonly Ref[], D = Duplicate<Positions<C>>> = number extends C["length"]
  ? Problem<"FixedTupleRequired">
  : [D] extends [never]
    ? unknown
    : Problem<"SiblingTagsMustBeDistinct", D>
export interface List<C extends readonly Ref[], I = undefined> {
  readonly build: () => C
  readonly initial?: () => I
}
export function make<
  const C extends NonEmpty<Ref>,
  const I extends Ref | Multiple<Ref> | undefined = undefined,
>(build: () => C & Siblings<NoInfer<C>>, options?: { readonly initial: () => I }): List<C, I> {
  return Object.freeze({ build, ...options })
}
