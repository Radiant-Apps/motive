import type * as Ev from "./Event.js"
import type { EventReadsOf } from "./Query.js"
import type { Args, Output, Patch, Producer, Returns } from "./Rules.js"
import type * as State from "./State.js"
import type { Timer } from "./Timer.js"
import type { Exact, IfBad, Problem } from "./Types.js"

export interface Action {
  readonly kind: "update" | "emit" | "restart" | "cancel"
  readonly ref: State.Ref | Ev.Event | Timer
  readonly input: unknown
}
type Context = Pick<Args<State.Fact, never>, "meta">
type Check<P, V> = undefined extends P
  ? unknown
  : Exact<Output<P>, V> & IfBad<EventReadsOf<Returns<P>>, "QueryEventMustMatchTrigger">
type SingleTimer = Timer & { readonly Done: Ev.WorkOutcome }

/** Keep the inferred type nameable even for a fallback into a placed state. */
export interface Declaration<M extends State.Fact, E extends Ev.Event = never> {
  readonly source: State.Ref<State.Fact<"History">>
  readonly target: () => State.Ref<M>
  readonly producer?: unknown
  readonly actions: readonly Action[]
  readonly emits: readonly E[]
  emit<const D extends Ev.Event>(
    event: D & NoInfer<{} extends Ev.Input<D> ? unknown : Problem<"EmittedEventNeedsProducer">>,
  ): Declaration<M, E | D>
  emit<const D extends Ev.Event, const P extends Producer<Context> | undefined>(
    event: D,
    producer: P & {} & NoInfer<Check<P, Ev.Input<D>>>,
  ): Declaration<M, E | D>
  update<
    const S extends State.Ref,
    const P extends Producer<Context & { readonly target: State.DataOf<S> }> | undefined,
  >(
    state: S,
    producer: P & {} & NoInfer<Check<P, Patch<S>>>,
  ): Declaration<M, E>
  restart(timer: SingleTimer): Declaration<M, E>
  cancel(timer: SingleTimer): Declaration<M, E>
}
export type Any = Declaration<State.Fact, Ev.Event>
const declarations = new WeakSet<object>()
export function isHistoryDefault(value: unknown): value is Any {
  return typeof value === "object" && value !== null && declarations.has(value)
}
export function register<A extends object>(declaration: A): A {
  declarations.add(declaration)
  return Object.freeze(declaration)
}
type Real<T extends State.Ref> = State.Meta<T>["kind"] extends "History"
  ? Problem<"HistoryTargetMustBeReal">
  : unknown
export function make<const T extends State.Ref>(
  source: State.Ref<State.Fact<"History">>,
  target: () => T &
    NoInfer<
      Real<T> & (State.Needs<State.Meta<T>> extends true ? Problem<"HistoryTargetNeedsProducer"> : unknown)
    >,
): Declaration<State.Meta<T>>
export function make<const T extends State.Ref, const P extends Producer<Context> | undefined>(
  source: State.Ref<State.Fact<"History">>,
  target: () => T & NoInfer<Real<T>>,
  producer: P & {} & NoInfer<Check<P, State.Input<State.Meta<T>>>>,
): Declaration<State.Meta<T>>
export function make(source: State.Ref, target: () => State.Ref, producer?: unknown): unknown {
  function build(actions: readonly Action[]): object {
    const add = (kind: Action["kind"], ref: Action["ref"], input?: unknown) =>
      build([...actions, Object.freeze({ kind, ref, input })])
    return register({
      source,
      target,
      producer,
      actions: Object.freeze(actions),
      emits: Object.freeze(actions.filter((a) => a.kind === "emit").map((a) => a.ref)),
      emit: (event: Ev.Event, p?: unknown) => add("emit", event, p),
      update: (state: State.Ref, p: unknown) => add("update", state, p),
      restart: (timer: Timer) => add("restart", timer),
      cancel: (timer: Timer) => add("cancel", timer),
    })
  }
  return build([])
}
