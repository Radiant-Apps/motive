import { Option } from "effect"
import type { Chart } from "./Declaration.js"
import * as Guard from "./Guard.js"
import { snapshotArgs } from "./Read.js"
import { Frame } from "./Snapshot.js"
import * as State from "./State.js"
import type * as Query from "./Query.js"
import type { Selection } from "./Statechart.js"
import { fail } from "./Types.js"

export type Of<C extends { readonly root: State.Ref }, A> = Selection<C["root"], A>
export type ResultOf<S> = S extends Selection<State.Ref, infer A> ? A : never
export declare const Perspective: unique symbol
export type SnapshotAt<P> = Frame & { readonly [Perspective]: P }
const selections = new WeakSet<object>()
export function isSelection(value: unknown): value is Selection<State.Ref, unknown> {
  return typeof value === "function" && selections.has(value)
}
export function option<A>(selection: Selection<State.Ref, A>, snapshot: Frame): Option.Option<A> {
  if (!isSelection(selection)) return fail("SelectionRequired")
  return selection.evaluate(snapshot)
}
export function make<A>(
  chart: () => Chart,
  root: State.Ref,
  source: State.Ref,
  project: (s: Frame, read: ReturnType<typeof snapshotArgs>) => A,
  condition?: Guard.Structural,
): Selection<State.Ref, A> {
  function evaluate(snapshot: Frame): Option.Option<A> {
    if (!(snapshot instanceof Frame)) return fail("SnapshotRequired")
    const read = snapshotArgs(chart(), snapshot, source)
    if (!snapshot.data[snapshot.program.resolve(source)] || (condition && !Guard.test(condition, read)))
      return Option.none()
    return Option.some(project(snapshot, read))
  }
  const selection = Object.assign((s: Frame) => Option.getOrThrow(evaluate(s)), { root, source, evaluate })
  selections.add(selection)
  return Object.freeze(selection)
}
export function at(chart: () => Chart, root: State.Ref, source: State.Ref, condition?: Guard.Structural) {
  const presence = make(chart, root, source, (s) => s, condition)
  return Object.freeze({
    root,
    source,
    ...(condition && { condition }),
    presence,
    isPresent: (s: Frame) => Option.isSome(presence.evaluate(s)),
    select: (q?: Query.Any) =>
      make(
        chart,
        root,
        source,
        (_s, read) => {
          if (q) return q.run(read)
          const state = read({ kind: "strict", subject: source })
          const kind = State.definition(source).kind
          return kind === "Compound"
            ? { state, substate: read({ kind: "substate", subject: source }) }
            : kind === "Parallel"
              ? { state, substates: read({ kind: "substates", subject: source }) }
              : state
        },
        condition,
      ),
  })
}
