import {
  ResourceLedger,
  Selection,
  type ChangesError,
  type Child,
  type Frame,
  type SnapshotError,
  type StateRef,
  type Statechart,
  type StatechartClient,
} from "@radiantops/motive"
import { observeLedger } from "@radiantops/motive/driver"
import { type Cause, Effect, Option, type Stream } from "effect"
import { AsyncResult, Atom } from "effect/reactivity"
import { UiAtom } from "effect/ui"

export type FullClient = Pick<
  StatechartClient.Component<StateRef, never>,
  "id" | "chartName" | "read" | "observe" | "children"
> & {
  readonly send: object
  readonly changes: Stream.Stream<Frame, ChangesError>
  childOption<S extends Single>(
    site: S,
    snapshot?: Frame,
  ): Effect.Effect<Option.Option<StatechartClient.ChildClient<S>>, SnapshotError>
}
export type ReadError = ChangesError | SnapshotError | Cause.NoSuchElementError
type Result<A, E = ReadError> = AsyncResult.AsyncResult<A, E>
type Frames = Atom.Atom<Result<Frame>>
type Root<C extends FullClient> = Parameters<C["read"]>[0]["root"]
type Single = Child.Any & { readonly mode: "single" }
type Family = Child.Any & { readonly mode: "batch" | "each" }
type Member<S extends Child.Any> = ChartSource<StatechartClient.ChildClient<S>>
type Members<S extends Family> = ReadonlyMap<string, Member<S>>

export interface Observation<R extends StateRef, A, E = ReadError> extends UiAtom.Shared<
  string,
  Result<Option.Option<A>, E>
> {
  readonly selection: Statechart.Selection<R, A>
}

/** UI reads borrow the client. Its own sends retain constructor arity, codec
 * services, failures and receipts. A child source never acquires root authority. */
export interface ChartSource<C extends FullClient> {
  readonly _tag: "ChartSource"
  readonly key: C["id"]
  readonly client: C
  readonly send: C["send"]
  observe<A>(selection: Statechart.Selection<Root<C>, A>): Observation<Root<C>, A>
  child<S extends Single>(site: S): UiAtom.Shared<string, Result<Option.Option<Member<S>>>>
  children<S extends Family>(family: S): UiAtom.Shared<string, Result<Members<S>>>
  member<S extends Family>(family: S): UiAtom.Family<string, string, Result<Option.Option<Member<S>>>>
}

// AtomRegistry owns the running stream, including teardown. This weak key only
// identifies the atom, even when independent components wrap the same client.
const changes = new WeakMap<FullClient, Frames>()
function frames(client: FullClient): Frames {
  let atom = changes.get(client)
  if (atom === undefined) {
    atom = Atom.make(client.changes).pipe(Atom.setIdleTTL(0))
    changes.set(client, atom)
  }
  return atom
}

type LedgerReader = <A>(selection: Statechart.Selection<StateRef, A>) => Option.Option<A>
const ledgers = new WeakMap<FullClient, Atom.Atom<Result<LedgerReader>>>()
function ledger(client: FullClient) {
  let atom = ledgers.get(client)
  if (!atom) {
    atom = Atom.make(observeLedger(client)).pipe(Atom.setIdleTTL(0))
    ledgers.set(client, atom)
  }
  return atom
}

export function observe<R extends StateRef, A>(
  name: string,
  source: FullClient | ((get: Atom.AtomContext) => FullClient | undefined),
  selection: Statechart.Selection<R, A>,
): Observation<R, A> {
  const isLedger = ResourceLedger.isLedger(selection)
  const atom = Atom.readable(
    (get) => {
      const client = typeof source === "function" ? source(get) : source
      if (!client) return AsyncResult.initial<Option.Option<A>, ReadError>()
      return isLedger
        ? AsyncResult.map(get(ledger(client)), (read) => read(selection))
        : AsyncResult.map(get(frames(client)), (frame) => Selection.option(selection, frame))
    },
    // Reopen the shared stream. Recomputing this atom would only read its
    // failure again.
    typeof source === "function"
      ? undefined
      : (refresh) => (isLedger ? refresh(ledger(source)) : refresh(frames(source))),
  ).pipe(Atom.setIdleTTL(0))
  return Object.assign(UiAtom.share(atom, { name }), { selection })
}

function previous<A>(get: Atom.AtomContext): A | undefined {
  const current = get.self<Result<A>>()
  return Option.isSome(current) && current.value._tag === "Success" ? current.value.value : undefined
}

export function fromClient<C extends FullClient>(client: C): ChartSource<C> {
  const source = frames(client)
  const name = client.chartName + "/" + client.id
  // A member read and a list read must agree on the actual child client,
  // even when the parent builds fresh handles for each lookup.
  const families = new WeakMap<Family, object>()
  // A lookup starts from the current frame, so refreshing one reopens the stream.
  const lookup = <A>(atom: Atom.Atom<Result<A>>) =>
    Atom.readable(atom.read, (refresh) => refresh(source)).pipe(Atom.setIdleTTL(0))
  function children<S extends Family>(family: S) {
    const existing = families.get(family) as UiAtom.Shared<string, Result<Members<S>>> | undefined
    if (existing) return existing
    const members = Atom.make((get) => {
      const before = previous<Members<S>>(get)
      return Effect.gen(function* () {
        const snapshot = yield* get.result(source)
        const clients = yield* client.children(family, snapshot)
        const next = new Map<string, Member<S>>()
        for (const [key, current] of clients) {
          const prior = before?.get(key)
          next.set(key, prior?.key === current.id ? prior : fromClient(current))
        }
        const members: Members<S> = next
        return members
      })
    })
    const shared = UiAtom.share(lookup(members), { name: name + "/" + family.name })
    families.set(family, shared)
    return shared
  }
  return {
    _tag: "ChartSource",
    key: client.id,
    client,
    send: client.send,
    observe: (selection) => observe(name, client, selection),
    child<S extends Single>(site: S) {
      const found = Atom.make((get) => {
        const before = previous<Option.Option<Member<S>>>(get)
        return Effect.gen(function* () {
          const snapshot = yield* get.result(source)
          const found = yield* client.childOption(site, snapshot)
          return Option.map(found, (current) =>
            before && Option.isSome(before) && before.value.key === current.id
              ? before.value
              : fromClient(current),
          )
        })
      })
      return UiAtom.share(lookup(found), { name: name + "/" + site.name })
    },
    children,
    member<S extends Family>(family: S) {
      const all = children(family)
      return UiAtom.family(
        Atom.family((key: string) =>
          Atom.mapResult(all.atom, (members) => Option.fromUndefinedOr(members.get(key))).pipe(
            Atom.setIdleTTL(0),
          ),
        ),
        { name: all.name + "/member" },
      )
    },
  }
}
