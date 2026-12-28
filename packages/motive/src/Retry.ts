import type { Schedule, Schema, Effect } from "effect"
export interface Options {
  readonly input?: Schema.Constraint
  readonly version?: string
}
export interface Retry<N extends string = string, D extends Options = Options> {
  readonly kind: "Retry"
  readonly name: N
  readonly spec: D
}
export interface RetryOptions<E, R> {
  readonly times?: number
  readonly schedule?: Schedule.Schedule<unknown, E, never, R>
  readonly while?: (error: E) => boolean | Effect.Effect<boolean, never, R>
  readonly until?: (error: E) => boolean | Effect.Effect<boolean, never, R>
}
export type Policy<E, R> = Schedule.Schedule<unknown, E, never, R> | RetryOptions<E, R>
export type Handler<T extends Retry, Failure, R = unknown> = (
  args: import("./Runtime.js").Arguments & {
    readonly error: Failure
    readonly input: T["spec"] extends { input: infer S extends Schema.Constraint } ? S["Type"] : undefined
  },
) => Policy<Failure, R> | Effect.Effect<Policy<Failure, R>, never, R>
export function make<const N extends string, const D extends Options = {}>(name: N, spec?: D): Retry<N, D>
export function make(name: string, spec: Options = {}): Retry {
  if (spec.version !== undefined && !spec.version) throw new TypeError("RetryNeedsVersion")
  if (!name) throw new TypeError("RetryNeedsName")
  return Object.freeze({ kind: "Retry", name, spec })
}
