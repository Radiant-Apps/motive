import { Function as Fn, Option, Pipeable } from "effect"
import type { FamilyFact, Readable, ReadOf } from "./Occurrence.js"
import { isSite } from "./Occurrence.js"
import { isClass, definition } from "./State.js"
import type { Fact, Ref, Meta, ChildData, Regions } from "./State.js"
import type { Of as EventOf, Triggers, Members } from "./Event.js"
import { fail, isRecord, Violation } from "./Types.js"

/** Queries are lazy programs. Assembly never executes an author's generator. */
export interface Instruction<A = unknown, Strict = never, Optional = never, Event = never> {
  readonly kind:
    | "strict"
    | "optional"
    | "substate"
    | "substates"
    | "event"
    | "query"
    | "each"
    | "optionEach"
    | "depth"
    | "ancestry"
    | "done"
  readonly subject: unknown
  readonly facts?: readonly [A, Strict, Optional, Event]
}
export type Step = Instruction<unknown, unknown, unknown, unknown>
// Infer one tuple per instruction. Nested generators share the same projection
// for their result, strict and optional reads, and event requirements.
type Facts<Q> = Q extends Instruction<infer A, infer S, infer O, infer E> ? readonly [A, S, O, E] : never
export type StrictReadsOf<Q> = Facts<Q>[1]
export type OptionalReadsOf<Q> = Facts<Q>[2]
export type EventReadsOf<Q> = Facts<Q>[3]
export type ResultOf<Q> = Facts<Q>[0]
export type Any = Of<unknown, unknown, unknown, unknown, unknown>
export type ContextOf<Q> = Q extends Of<unknown, unknown, unknown, infer C, unknown> ? C : unknown
export interface Of<A, S = never, O = never, C = unknown, E = never>
  extends Instruction<A, S, O, E>, Pipeable.Pipeable {
  readonly context?: C
  readonly run: (read: (step: Step) => unknown) => A
  [Symbol.iterator](): Generator<Instruction<A, S, O, E>, A, unknown>
}
/** Only individual reads can be optional. A composed Query may depend on
 * several subjects and cannot give absence a single meaning. */
export interface Reference<A, S = never> extends Of<A, S> {
  readonly subject: Ref | Readable
}
const references = new WeakMap<object, "each" | "depth" | "Compound" | "Parallel">()
function reference<A, S>(
  strict: Of<A, S>,
  subject: Ref | Readable,
  kind: "each" | "Compound" | "Parallel",
): Reference<A, S> {
  references.set(strict, kind)
  return Object.assign(strict, { subject })
}
// Preserve only statically visible family inputs. Neither a generator nor
// the callback of a flatMap may be sampled to discover further dependencies.
const families = new WeakMap<object, readonly Step[]>()
export function familyReadsOf(value: unknown): readonly Step[] {
  return (isRecord(value) && families.get(value)) || []
}
function query<A, S, O, E, C = unknown>(
  kind: Step["kind"],
  subject: unknown,
  run: Of<A>["run"],
  inputs?: readonly unknown[],
): Of<A, S, O, C, E> {
  const result: Of<A, S, O, C, E> = {
    kind,
    subject,
    run,
    pipe() {
      return Pipeable.pipeArguments(this, arguments)
    },
    *[Symbol.iterator]() {
      return (yield this) as A
    },
  }
  if (kind === "each" || kind === "optionEach") families.set(result, [{ kind, subject }])
  else if (inputs) {
    const reads = inputs.flatMap(familyReadsOf)
    if (reads.length) families.set(result, reads.length === 1 ? reads : [...new Set(reads)])
  }
  return result
}
export function isQuery(value: unknown): value is Any {
  return isRecord(value) && typeof value.run === "function" && "subject" in value
}
export function read<A, S = never, O = never, E = never>(
  kind: Step["kind"],
  subject: unknown,
): Of<A, S, O, unknown, E> {
  const instruction = query<A, S, O, E>(kind, subject, (f) => f({ kind, subject }) as A)
  if (kind === "depth") references.set(instruction, kind)
  return instruction
}
export function gen<Y extends Step, A>(
  make: () => Generator<Y, A, unknown>,
): Of<A, StrictReadsOf<Y>, OptionalReadsOf<Y>, unknown, EventReadsOf<Y>> {
  return query("query", make, (resolve) => {
    const g = make()
    let item = g.next()
    while (!item.done) {
      const step = item.value
      item = g.next("run" in step && typeof step.run === "function" ? step.run(resolve) : resolve(step))
    }
    return item.value
  })
}
export function fn<Args extends readonly unknown[], Y extends Step, A>(
  make: (...args: Args) => Generator<Y, A, unknown>,
) {
  return (...args: Args) => gen(() => make(...args))
}
export function of<A>(value: A): Of<A> {
  return query("query", value, () => value)
}
type Combined<A, Q> = Of<A, StrictReadsOf<Q>, OptionalReadsOf<Q>, ContextOf<Q>, EventReadsOf<Q>>
export const map: {
  <A, B>(f: (a: A) => B): <S, O, C, E>(q: Of<A, S, O, C, E>) => Of<B, S, O, C, E>
  <A, S, O, C, E, B>(q: Of<A, S, O, C, E>, f: (a: A) => B): Of<B, S, O, C, E>
} = Fn.dual(2, <A, S, O, C, E, B>(q: Of<A, S, O, C, E>, f: (a: A) => B): Of<B, S, O, C, E> =>
  query("query", q, (read) => f(q.run(read)), [q]),
)
export const flatMap: {
  <A, B, T, U, D, F>(
    f: (a: A) => Of<B, T, U, D, F>,
  ): <S, O, C, E>(q: Of<A, S, O, C, E>) => Of<B, S | T, O | U, C & D, E | F>
  <A, S, O, C, E, B, T, U, D, F>(
    q: Of<A, S, O, C, E>,
    f: (a: A) => Of<B, T, U, D, F>,
  ): Of<B, S | T, O | U, C & D, E | F>
} = Fn.dual(
  2,
  <A, S, O, C, E, B, T, U, D, F>(
    q: Of<A, S, O, C, E>,
    f: (a: A) => Of<B, T, U, D, F>,
  ): Of<B, S | T, O | U, C & D, E | F> => query("query", q, (read) => f(q.run(read)).run(read), [q]),
)
export const zip: {
  <R extends Any>(
    right: R,
  ): <L extends Any>(left: L) => Combined<readonly [ResultOf<L>, ResultOf<R>], L | R>
  <L extends Any, R extends Any>(left: L, right: R): Combined<readonly [ResultOf<L>, ResultOf<R>], L | R>
} = Fn.dual(2, (left: Any, right: Any) =>
  query("query", [left, right], (read) => [left.run(read), right.run(read)] as const, [left, right]),
)
export const zipWith: {
  <A, B, R extends Any>(
    right: R,
    f: (left: A, right: ResultOf<R>) => B,
  ): <L extends Of<A, unknown, unknown, unknown, unknown>>(left: L) => Combined<B, L | R>
  <B, L extends Any, R extends Any>(
    left: L,
    right: R,
    f: (left: ResultOf<L>, right: ResultOf<R>) => B,
  ): Combined<B, L | R>
} = Fn.dual(3, (left: Any, right: Any, f: (l: unknown, r: unknown) => unknown) =>
  query("query", [left, right], (read) => f(left.run(read), right.run(read)), [left, right]),
)
type Collection = readonly Any[] | Readonly<Record<string, Any>>
type Queries<C extends Collection> = C extends readonly Any[] ? C[number] : C[keyof C]
export function all<const C extends Collection>(
  items: C,
): Combined<{ readonly [K in keyof C]: ResultOf<C[K]> }, Queries<C>>
export function all(items: Collection): unknown {
  return query(
    "query",
    items,
    (read) =>
      Array.isArray(items)
        ? items.map((q: Any) => q.run(read))
        : Object.fromEntries(Object.entries(items).map(([k, q]: [string, Any]) => [k, q.run(read)])),
    Object.values(Object.getOwnPropertyDescriptors(items))
      .filter((d) => d.enumerable)
      .map((d) => d.value),
  )
}
export function each<F extends Readable>(family: F): Reference<ReadOf<F>, FamilyFact<F>> {
  return reference(read("each", family), family, "each")
}
export function optionEach<F extends Readable>(
  family: F,
): Of<Option.Option<ReadOf<F>>, never, FamilyFact<F>> {
  return read("optionEach", family)
}
export const ancestry = read<readonly import("./Snapshot.js").Identity[]>("ancestry", "all")
export const instanceId = read<string>("ancestry", "instanceId")
export const rootInstanceId = read<string>("ancestry", "rootInstanceId")
export const ancestryDepth = read<number>("ancestry", "ancestryDepth")
export function option<F extends Readable>(family: F): Of<Option.Option<ReadOf<F>>, never, FamilyFact<F>>
export function option<S extends Ref>(state: S): Of<Option.Option<Meta<S>["data"]>, never, Meta<S>>
export function option<A, S>(instruction: Reference<A, S>): Of<Option.Option<A>, never, S>
export function option(depth: Of<number>): Of<Option.Option<number>>
export function option(input: Ref | Readable | Any): unknown {
  if (isClass(input)) return read("optional", input)
  if (isSite(input) && "mode" in input && (input.mode === "each" || input.mode === "batch"))
    return optionEach(input)
  const kind = references.get(input)
  if (!kind || !("run" in input)) return fail("InvalidQuerySubject", "option")
  const { subject } = input
  if (kind === "each") return read("optionEach", subject)
  if (kind === "depth")
    return query("query", subject, (resolve) => {
      try {
        return Option.some(input.run(resolve))
      } catch (error) {
        if (error instanceof Violation && error._tag === "ContractDepthRequiresRecursiveGroup")
          return Option.none()
        throw error
      }
    })
  const parent = read<Option.Option<unknown>>("optional", subject)
  return query("query", subject, (resolve) => {
    if (!isClass(subject) || definition(subject).kind !== kind)
      return fail("HierarchyReadRequiresExpectedStateKind")
    // Resolve the parent first. A foreign reference must still fail, as must
    // a malformed hierarchy underneath a parent that is actually present.
    return Option.map(parent.run(resolve), () => input.run(resolve))
  })
}
export function substate<S extends Ref<Fact<"Compound">>>(state: S): Reference<ChildData<S>, Meta<S>> {
  return reference(read("substate", state), state, "Compound")
}
export function substates<S extends Ref<Fact<"Parallel">>>(state: S): Reference<Regions<S>, Meta<S>> {
  return reference(read("substates", state), state, "Parallel")
}
export function compound<S extends Ref<Fact<"Compound">>>(
  state: S,
): Reference<{ state: Meta<S>["data"]; substate: ChildData<S> }, Meta<S>> {
  const child = substate(state)
  return reference(
    query("query", state, (resolve) => ({
      state: resolve({ kind: "strict", subject: state }),
      substate: child.run(resolve),
    })),
    state,
    "Compound",
  )
}
export function parallel<S extends Ref<Fact<"Parallel">>>(
  state: S,
): Reference<{ state: Meta<S>["data"]; substates: Regions<S> }, Meta<S>> {
  const children = substates(state)
  return reference(
    query("query", state, (resolve) => ({
      state: resolve({ kind: "strict", subject: state }),
      substates: children.run(resolve),
    })),
    state,
    "Parallel",
  )
}
export function event<const E extends Triggers>(
  trigger: E & NoInfer<import("./Rules.js").TriggerCheck<E>>,
): Of<EventOf<E>, never, never, unknown, { readonly accepts: Members<E> }> {
  return read("event", trigger)
}
export { snapshotArgs, evaluateSnapshot } from "./Read.js"
