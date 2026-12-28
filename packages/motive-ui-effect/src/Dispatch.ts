import { Effect, type Exit, type Layer, Predicate, Schema } from "effect"
import { Command } from "effect/ui"

export const Message = Schema.TaggedStruct("Send", {
  target: Schema.NullOr(Schema.String),
  address: Schema.String,
  fields: Schema.Unknown,
})
export type Message = typeof Message.Type

/** Only delivery runs in a UI Command. Constructor defaults, encoding,
 * admission and decisions all run in the original Motive send Effect. */
export class Forward extends Command.Service<Forward>()("@radiantops/motive-ui-effect/Send", {
  args: Message,
  mode: "queue",
  group: ["target"],
}) {}

export interface Binding {
  readonly _tag: "ChartSource" | "ViewSource"
  readonly send: object
}
export type Bindings = Binding | Readonly<Record<string, Binding>>
export type Vocabulary<B> = B extends Binding
  ? B["send"]
  : {
      readonly [K in keyof B]: B[K] extends Binding ? B[K]["send"] : never
    }
export type Constructors<S> = {
  readonly [K in keyof S]: S[K] extends (...args: infer Args) => unknown
    ? (...args: Args) => Message
    : Constructors<S[K]>
}
type Calls<S> = S extends (...args: never[]) => infer Call
  ? Call
  : {
      [K in keyof S]: Calls<S[K]>
    }[keyof S]
export type Services<S> = Effect.Services<Calls<S>>
export type ResultHandler<S, R> = (
  result: Exit.Exit<Effect.Success<Calls<S>>, Effect.Error<Calls<S>>>,
  message: Message,
) => Effect.Effect<void, never, R>

function addresses(tree: object, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "function" ? [prefix + key] : addresses(value, prefix + key + "/"),
  )
}

export function single(bindings: Bindings): bindings is Binding {
  return bindings._tag === "ChartSource" || bindings._tag === "ViewSource"
}

export function constructors(names: readonly string[], target: string | null): object {
  const tree: Record<string, unknown> = Object.create(null)
  for (const address of names) {
    const path = address.split("/")
    const leaf = path.pop()!
    let node = tree
    for (const key of path) node = (node[key] ??= Object.create(null)) as Record<string, unknown>
    node[leaf] = (fields: unknown = {}): Message => ({ _tag: "Send", target, address, fields })
  }
  return tree
}

export function messages<B extends Bindings>(bindings: B): Constructors<Vocabulary<B>> {
  const tree = single(bindings)
    ? constructors(addresses(bindings.send), null)
    : Object.fromEntries(
        Object.entries(bindings).map(([key, source]) => [key, constructors(addresses(source.send), key)]),
      )
  return tree as Constructors<Vocabulary<B>>
}

function command<S>(send: object, message: Message) {
  let leaf: unknown = send
  for (const key of message.address.split("/")) {
    if (!leaf || typeof leaf !== "object" || !Object.hasOwn(leaf, key))
      throw new TypeError("Unknown Motive command")
    leaf = Reflect.get(leaf, key)
  }
  if (typeof leaf !== "function") throw new TypeError("Expected a Motive command")
  // The finite send tree produced the message. Resolving its qualified
  // address recovers one of the same tree's Effects, without a discard flag.
  return leaf as (
    fields: unknown,
  ) => Effect.Effect<Effect.Success<Calls<S>>, Effect.Error<Calls<S>>, Services<S>>
}

export function forwarding<S, R>(
  find: (target: string | null) => object,
  onResult: ResultHandler<S, R> | undefined,
): Layer.Layer<Forward, never, Services<S> | R> {
  return Forward.toLayer(
    Effect.gen(function* () {
      const services = yield* Effect.context<Services<S> | R>()
      return (message) => {
        const run = command<S>(find(message.target), message)(message.fields)
        const handled = onResult
          ? Effect.flatMap(Effect.exit(run), (exit) => onResult(exit, message))
          : Effect.catch(Effect.asVoid(run), (failure) =>
              // Projected clients model a declined command in E. Give it
              // the same default UI behavior as a local refusal receipt.
              Predicate.isTagged(failure, "EventRefused") ||
              Predicate.isTagged(failure, "InstanceNotStarted")
                ? Effect.void
                : // Nothing was sent. A long text must not take the page down.
                  Predicate.isTagged(failure, "RequestTooLarge")
                  ? Effect.logWarning("A send was too large. Handle it in onResult.", failure)
                  : Effect.die(failure),
            )
        return Effect.provide(handled, services)
      }
    }),
  )
}
