/** A diagnostic is a required, unforgeable field on an otherwise inferred argument. */
export declare const problem: unique symbol
export interface Problem<Law extends string, Detail = never> {
  readonly [problem]: readonly [Law, Detail]
}

export type IfBad<Bad, Law extends string> = [Bad] extends [never] ? unknown : Problem<Law, Bad>
export type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
export type IsAny<A> = 0 extends 1 & A ? true : false
export type IsUnion<A, All = A> = A extends unknown ? ([All] extends [A] ? false : true) : never
export type NonEmpty<A> = readonly [A, ...A[]]
export type Multiple<A> = readonly [A, A, ...A[]]

/** An intersection can overwrite 0 or "0" without changing the array's numeric index signature. */
type ExtraFields<A, B> = B extends readonly unknown[]
  ? { [K in keyof A as K extends number | `${number}` ? K : never]: B[number] } & Record<
      Exclude<keyof A, keyof B | keyof unknown[] | `${number}`>,
      never
    >
  : Record<Exclude<keyof A, keyof B>, never>
/** Compare one complete allowed shape at a time. A union's common keys lose the discriminant. */
type Fits<A, B> = B extends unknown
  ? A extends B
    ? A extends object
      ? A extends ExtraFields<A, B>
        ? true
        : never
      : true
    : never
  : never
export type Invalid<A, B> =
  IsAny<A> extends true
    ? { readonly supplied: "any"; readonly expected: B }
    : A extends unknown
      ? [Fits<A, B>] extends [never]
        ? { readonly supplied: A; readonly expected: B }
        : never
      : never
export type Exact<A, B> = IfBad<Invalid<A, B>, "ExactConstructorInputRequired">
export type Distinct<Keys extends readonly PropertyKey[], Seen = never> = number extends Keys["length"]
  ? Problem<"FixedTupleRequired">
  : Keys extends readonly [infer K, ...infer Tail extends readonly PropertyKey[]]
    ? [K] extends [never]
      ? Distinct<Tail, Seen>
      : K extends Seen
        ? Problem<"DuplicateDeclaration", K>
        : Distinct<Tail, Seen | K>
    : unknown

export class Violation<Law extends string = string> extends TypeError {
  constructor(
    readonly _tag: Law,
    readonly detail = "",
    readonly context?: unknown,
  ) {
    super(detail ? _tag + " (" + detail + ")" : _tag)
  }
}
export function fail(law: string, detail = "", context?: unknown): never {
  throw new Violation(law, detail, context)
}
export function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return value !== null && (typeof value === "object" || typeof value === "function")
}
