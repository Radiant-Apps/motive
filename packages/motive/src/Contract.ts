import { Schema } from "effect"
import { outcomeCodec } from "./Declaration.js"
import { compile, useKey } from "./Compile.js"
import { valid } from "./Identity.js"
import { canonical } from "./ResourceProtocol.js"
import * as Ev from "./Event.js"
import * as Child from "./Child.js"
import type * as State from "./State.js"
import * as Statechart from "./Statechart.js"
import type * as Work from "./Work.js"
import type { IfBad, Problem, Same } from "./Types.js"
import { fail, isRecord } from "./Types.js"

export type Closed<R extends State.Ref, B extends Child.Spec> = Statechart.Chart<
  R,
  Child.Accepted<B>,
  Child.Input<B>
> &
  Child.Site<B>
type Outcome<R extends State.Ref, B extends Child.Spec> = (Same<
  State.Success<R>,
  B["output"]["Type"]
> extends true
  ? unknown
  : Problem<"ContractOutputMustMatchClosure">) &
  (Same<Statechart.BoundaryFailure<R>, B["error"]["Type"]> extends true
    ? unknown
    : Problem<"ContractErrorMustMatchClosure">)
type Declared<R extends State.Ref> = Statechart.Listened<R>
type Names<E> = Ev.Name<E>
type Public<R extends State.Ref> = Names<Extract<Declared<R>, Ev.Address<Ev.SchemaEvent, string, "public">>>
type Hidden<R extends State.Ref> = Names<
  Extract<Declared<R>, Ev.Address<Ev.SchemaEvent, string, "private">>
>
type ContractEvents<R extends State.Ref, A> = IfBad<
  Exclude<Names<A>, Names<Declared<R>>>,
  "AcceptedEventMustBelongToChart"
> &
  IfBad<Exclude<Public<R>, Names<A>>, "ContractMissingPublicEvent"> &
  IfBad<Extract<Hidden<R>, Names<A>>, "InternalEventCannotBeAccepted">
type Difference<A, B> = Exclude<A, B> | Exclude<B, A>
type Checks<R extends State.Ref, B extends Child.Spec> = Statechart.RootCheck<R> &
  Work.ContractCheck<R, B> &
  Outcome<R, B> &
  ContractEvents<R, Child.Accepted<B>> &
  IfBad<
    Difference<Names<Child.Emitted<B>>, Names<Statechart.Emitted<R>>>,
    "ContractEmitsMustMatchClosure"
  > &
  (Same<B["name"], State.Tag<R>> extends true ? unknown : Problem<"ContractRootNameMustMatch", B["name"]>)
export type Contract<B extends Child.Spec> = Child.Site<B> & {
  make<R extends State.Ref, const Seeds extends Statechart.SeedsTuple = Statechart.SeedsTuple>(
    root: R & NoInfer<Checks<R, B>>,
    ...options: Statechart.InitOptions<R, Child.Input<B>, Seeds>
  ): Closed<R, B>
}
interface Interface extends Omit<Child.Member, "accepts" | "emits"> {
  readonly accepts?: Ev.Vocabulary
  readonly emits?: Ev.Vocabulary
}
interface Named extends Interface {
  readonly name: string
  readonly recursive?: { readonly maximumDepth: number }
}
type Normalized<B> = {
  readonly [K in keyof B]: K extends "accepts" | "emits"
    ? B[K] extends readonly Ev.Event[]
      ? Same<B[K][number], Ev.Leaves<B[K]>> extends true
        ? B[K]
        : readonly Ev.Leaves<B[K]>[]
      : readonly Ev.Leaves<B[K]>[]
    : B[K]
}
type Boundary<B> = Extract<Normalized<B>, Child.Spec>
type Members = Readonly<Record<string, Interface>>
type Handles<M extends Members> = {
  readonly [K in keyof M & string]: Contract<Boundary<M[K] & { readonly name: K }>>
}
type Completed<M extends Members> = {
  readonly [K in keyof M & string]: { readonly name: K; readonly root: State.Ref }
}
type Validate<M extends Members> = { [K in keyof M]: Child.Check<M[K]> }
export function contract<const M extends Members, const C extends Completed<M>>(
  group: {
    readonly recursive: { readonly maximumDepth: number }
    readonly members: M & NoInfer<Validate<M>>
  },
  build: (members: NoInfer<Handles<M>>) => C & Record<Exclude<keyof C, keyof M>, never>,
): C
export function contract<const B extends Named>(spec: B & NoInfer<Child.Check<B>>): Contract<Boundary<B>>
export function contract(
  input: Named | { readonly recursive: { readonly maximumDepth: number }; readonly members: Members },
  build?: unknown,
): unknown {
  if (
    input.recursive &&
    (!Number.isSafeInteger(input.recursive.maximumDepth) || input.recursive.maximumDepth < 0)
  )
    fail("RecursiveDepthMustBeNatural")
  if (!("members" in input)) return handle(input).site
  if (typeof build !== "function" || !Object.keys(input.members).length)
    return fail("RecursiveGroupNeedsMembers")
  const owners = Object.entries(input.members).map(([name, spec]) =>
    handle({ ...spec, name, recursive: input.recursive }),
  )
  const members = Object.fromEntries(owners.map((o) => [o.site.name, o.site]))
  const charts: unknown = build(members)
  if (!isRecord(charts) || Object.keys(charts).length !== owners.length)
    return fail("ContractGroupMustCloseEveryMember")
  for (const owner of owners) {
    if (!owner.closed() || charts[owner.site.name] !== owner.closed())
      fail("ContractGroupMustCloseOwnMember", owner.site.name)
  }
  return charts
}
function sameSchema(expected: Schema.Constraint, actual: Schema.Constraint) {
  return (
    expected.ast === actual.ast ||
    canonical(Schema.toRepresentation(expected)) === canonical(Schema.toRepresentation(actual))
  )
}
function checkResources(chart: import("./Declaration.js").Chart, spec: Child.Spec) {
  const promised = new Map<string, import("./Resource.js").Base>()
  const slotted = new Set<string>()
  const add = (m: import("./Resource.js").AnyMarker, slot?: string) => {
    const { resource: source, direction } = m[Marker]
    const key = useKey({ source, direction, ...(slot && { slot }) })
    if (slot) slotted.add(key)
    promised.set(key, source)
  }
  for (const m of spec.resources ?? []) add(m)
  for (const { slot, resources } of spec.slots ?? []) for (const m of resources) add(m, slot.name)
  const actual = new Map(
    compile(chart).requirements.map((u) => {
      if (u.slot) slotted.add(useKey(u))
      return [useKey(u), u.source]
    }),
  )
  for (const key of new Set([...actual.keys(), ...promised.keys()])) {
    if (actual.get(key) !== promised.get(key))
      fail(!slotted.has(key) ? "ContractResourcesMustMatchClosure" : "ContractSlotsMustMatchClosure", key)
  }
}
function handle(raw: Named) {
  if (!valid(raw.name, 139)) fail("InvalidStatechartIdentity", raw.name)
  const spec: Child.Spec = Object.freeze({
    ...raw,
    output: outcomeCodec(raw.output),
    error: outcomeCodec(raw.error),
    accepts: Ev.vocabulary(raw.accepts ?? []),
    emits: Ev.vocabulary(raw.emits ?? []),
  })

  let closed: object | undefined
  const slots: Record<string, unknown> = Object.create(null)
  function checkUses(resources: readonly import("./Resource.js").AnyMarker[]) {
    const seen = new Set<string>()
    for (const m of resources) {
      const data = m[Marker]
      const key = data.resource.tag + "." + data.direction
      if (seen.has(key)) fail("DuplicateResourceRequirement", key)
      seen.add(key)
    }
  }
  checkUses(spec.resources ?? [])
  for (const { slot, resources } of spec.slots ?? []) {
    if (!isSlot(slot)) fail("InvalidResourceSlot")
    if (!resources.length || slot.name in slots) fail("ContractSlotNamesMustBeUnique", slot.name)
    checkUses(resources)
    if (resources.some((m) => m[Marker].resource !== slot.source))
      fail("SlotRequiresMatchingResource", slot.name)
    slots[slot.name] = slot
  }
  const common = Child.create(spec, slots)
  return {
    closed: () => closed,
    site: Object.freeze(
      Object.assign(common, {
        make(root: State.Ref, options?: Statechart.RuntimeOptions) {
          if (closed) return fail("ContractMayCloseOnce", spec.name)
          const chart = Statechart.assemble(
            root,
            spec.accepts ?? [],
            spec.input,
            options,
            false,
            spec,
            slots,
          )
          if (chart.name !== spec.name) return fail("ContractRootNameMustMatch", spec.name)
          if (!sameSchema(spec.output, chart.output))
            return fail("ContractOutputMustMatchClosure", spec.name)
          if (!sameSchema(spec.error, chart.boundaryError))
            return fail("ContractErrorMustMatchClosure", spec.name)
          checkResources(chart, spec)
          const promised = new Set((spec.accepts ?? []).map(Ev.name))
          for (const name of chart.publicEvents)
            if (!promised.has(name)) fail("ContractMissingPublicEvent", name)
          const published = spec.emits ?? []
          if (
            published.length !== chart.published.length ||
            published.some(
              (e) =>
                !chart.published.some(
                  (p) => Ev.name(e) === Ev.name(p) && Ev.address(e).schema === Ev.address(p).schema,
                ),
            )
          )
            fail("ContractEmitsMustMatchClosure")
          closed = chart
          return closed
        },
      }),
    ),
  }
}
import { isSlot, Marker } from "./Resource.js"
