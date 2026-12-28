import type { DateTime, Duration, Effect, Schema } from "effect"
import * as Occurrence from "./Occurrence.js"
import type { WorkOutcome } from "./Event.js"
export interface Options {
  readonly input?: Schema.Constraint
}
export interface Timer<
  N extends string = string,
  D extends Options = Options,
  K extends "relative" | "absolute" = "relative" | "absolute",
> {
  readonly kind: "Timer"
  readonly name: N
  readonly spec: D
  readonly clock: K
  readonly tag: string
  readonly mode?: Occurrence.Mode
}
export interface Definition<N extends string, D extends Options, K extends Timer["clock"]> extends Timer<
  N,
  D,
  K
> {
  readonly tag: N
  readonly Done: WorkOutcome<N, "Done", void>
  as<const A extends string>(
    name: A & Occurrence.Name<A, N>,
  ): Timer<A, D, K> & { readonly tag: N; readonly Done: WorkOutcome<A, "Done", void> }
  each<const A extends string>(
    name: A & Occurrence.Name<A, N>,
  ): Timer<A, D, K> & { readonly tag: N } & Occurrence.Family<A, "each", void, never, "Timer">
}
export type Handler<T extends Timer, R> = (
  args: import("./Runtime.js").Arguments & {
    readonly input: T["spec"] extends { input: infer S extends Schema.Constraint } ? S["Type"] : undefined
  },
) => T["clock"] extends "relative"
  ? Duration.Input | Effect.Effect<Duration.Input, never, R>
  : DateTime.Utc | Effect.Effect<DateTime.Utc, never, R>
function make<const N extends string, const D extends Options, const K extends "relative" | "absolute">(
  clock: K,
  name: N,
  spec: D,
): unknown {
  return Object.freeze(Occurrence.decorate({ kind: "Timer", clock, name, tag: name, spec }))
}
/** Declare a delay with `const Reminder = Timer.relative("Reminder")`.
 * Bind a duration at registration. Pair `arm(Reminder)` with `on(Reminder.Done)`. */
export function relative<const N extends string, const D extends Options = {}>(
  name: N,
  options?: D,
): Definition<N, D, "relative">
export function relative(name: string, options: Options = {}) {
  return make("relative", name, options)
}
export function absolute<const N extends string, const D extends Options = {}>(
  name: N,
  options?: D,
): Definition<N, D, "absolute">
export function absolute(name: string, options: Options = {}) {
  return make("absolute", name, options)
}
