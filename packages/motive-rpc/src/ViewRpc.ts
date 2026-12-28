import { Effect, Layer, Stream } from "effect"
import { type Rpc, RpcGroup } from "effect/rpc"
import type { View } from "@radiantops/motive"
import { Engine, Identity } from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import { prepare, type Policy, type Services } from "./Server.js"
import { type Event, commands } from "./Events.js"
import type { Installed, Views } from "./Projections.js"
import {
  AccessDenied,
  Frame,
  Handled,
  Read,
  ReadError,
  Send,
  SendError,
  makeRpc,
  mismatch,
  validPosition,
} from "./Protocol.js"

export { EventPrimaryKeyHeader, deriveEventPrimaryKey } from "./Events.js"
export { ProviderIdentityHeaderViolation, SendError } from "./Protocol.js"

/** Explicitly grant every caller access to this surface. */
export const allowAll: Policy<never> = Object.freeze({ authorize: () => Effect.void })

const read = makeRpc("read", { payload: Read, success: Frame, error: ReadError })
const observe = makeRpc("observe", { payload: Read, success: Frame, error: ReadError, stream: true })
const send = makeRpc("send", { payload: Send, success: Handled, error: SendError })

type Prefix<Name extends string> = `Statechart/${Name}/`
export type Rpcs<Name extends string, D extends Views, A extends Event> = Rpc.Prefixed<
  | (keyof D extends never ? never : typeof read | typeof observe)
  | ([A] extends [never] ? never : typeof send),
  Prefix<Name>
>
type Readers<Name extends string, E> = {
  readonly [K in `${Prefix<Name>}read`]: (request: Read) => Effect.Effect<Frame, ReadError | E>
} & {
  readonly [K in `${Prefix<Name>}observe`]: (request: Read) => Stream.Stream<Frame, ReadError | E>
}
type Sender<Name extends string, E> = {
  readonly [K in `${Prefix<Name>}send`]: (request: Send) => Effect.Effect<Handled, SendError | E>
}

export type Handle<
  Name extends string,
  D extends Views,
  A extends Event,
  Id extends string,
  E = never,
  SendE = E,
> = View.Bound<Name, D, A, Id, Engine.ViewClientError | AccessDenied | E, SendError | SendE, "remote">

export type { Request, Policy } from "./Server.js"

export interface Handlers<
  Name extends string,
  D extends Views,
  A extends Event,
  R = never,
> extends Layer.Layer<Rpc.ToHandler<Rpcs<Name, D, A>>, never, R | Services<D, A>> {}

/** The group is a normal Effect group. Build one client for a merged group and
 * bind any number of handles to it. Each binding owns its own write floor. */
export interface Group<Name extends string, D extends Views, A extends Event> {
  readonly group: RpcGroup.RpcGroup<Rpcs<Name, D, A>>
  toLayer<R = never>(policy: Policy<R>): Handlers<Name, D, A, R>
  client<const Id extends string, E = never, SendE = E>(
    rpc: (keyof D extends never ? {} : Readers<Name, E>) & ([A] extends [never] ? {} : Sender<Name, SendE>),
    instanceId: Id,
  ): Handle<Name, D, A, Id, E, SendE>
}

type Options = { readonly after?: Engine.Position; readonly positioned?: true }

export function make<C extends View.Source, D extends Views, A extends Event>(
  surface: View.Surface<C, D, A>,
): Group<C["name"], D, A>
export function make(surface: Installed): unknown {
  const { name, views, events, hasViews, handlers } = prepare(surface)
  const prefix = `Statechart/${name}/` as const
  const reader = read.prefix(prefix)
  const observer = observe.prefix(prefix)
  const sender = send.prefix(prefix)
  const reads = RpcGroup.make(reader, observer)
  const writes = RpcGroup.make(sender)
  const group = hasViews
    ? events.size
      ? reads.merge(writes)
      : reads
    : events.size
      ? writes
      : RpcGroup.make()

  function toLayer<R>(policy: Policy<R>) {
    const serve = handlers(policy)
    const readLayer = hasViews
      ? Layer.merge(
          reads.toLayerHandler(reader._tag, (payload, { headers }) => serve.read(payload, headers)),
          reads.toLayerHandler(observer._tag, (payload, { headers }) => serve.observe(payload, headers)),
        )
      : Layer.empty
    const writeLayer = events.size
      ? writes.toLayerHandler(sender._tag, (payload, { headers }) => serve.send(payload, headers))
      : Layer.empty
    return Layer.merge(readLayer, writeLayer)
  }

  function client<E>(rpc: Partial<Readers<string, E> & Sender<string, E>>, id: string) {
    if (!Identity.valid(id, 255)) throw new TypeError("InvalidStatechartIdentity")
    const get = rpc[reader._tag]
    const watch = rpc[observer._tag]
    const write = rpc[sender._tag]
    if ((hasViews && (!get || !watch)) || (events.size && !write)) throw new TypeError("MissingViewRpc")
    let observed: Engine.Position | undefined
    function request(view: string, options?: Options): Read {
      const floor = options?.after
      // Validate a caller's floor even if a larger local receipt is available.
      const after =
        observed && (!floor || (validPosition(floor, name, id) && floor.seq < observed.seq))
          ? observed
          : floor
      return { view, instanceId: id, ...(after !== undefined && { after }) }
    }
    const bound = commands(name, id, events, (input) =>
      Effect.flatMap(write!(input), ({ position }) => {
        if (!validPosition(position, name, id)) return Effect.fail(mismatch(name, id))
        if (!observed || position.seq > observed.seq) observed = Object.freeze(position)
        return Effect.succeed(
          Object.freeze({ _tag: "Handled" as const, position: Object.freeze(position) }),
        )
      }),
    )
    return Object.freeze({
      id,
      ...(events.size && { send: bound }),
      read: (view: string, options?: Options) =>
        Effect.gen(function* () {
          const payload = request(view, options)
          const { decode, refuse } = yield* views.select(payload)
          const frame = yield* get!(payload).pipe(
            Effect.catchIf((error) => error instanceof Engine.ViewRefused, refuse),
          )
          return yield* decode(frame, options?.positioned)
        }),
      observe: (view: string, options?: Options) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const payload = request(view, options)
            const { decode, refuse } = yield* views.select(payload)
            return watch!(payload).pipe(
              Original.catchInPull((pull) =>
                Effect.catchIf(pull, (error) => error instanceof Engine.ViewRefused, refuse),
              ),
              Stream.mapEffect((frame) => decode(frame, options?.positioned)),
            )
          }),
        ),
    })
  }
  return Object.freeze({ group, toLayer, client })
}
