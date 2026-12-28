import { Cause, Effect, Predicate, PrimaryKey, Schema } from "effect"
import { Engine, Identity, PrimaryKeyAssertionTypeId, eventName, evidence } from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import { View } from "@radiantops/motive"
import {
  ProviderIdentityHeaderViolation,
  type Handled,
  Send,
  type SendError,
  answered,
  type Target,
  concerns,
  contained,
  mismatch,
  validPosition,
} from "./Protocol.js"

export const EventPrimaryKeyHeader = "x-motive-event-primary-key"
export function deriveEventPrimaryKey(address: string, key: string) {
  return "sha256-" + Identity.digest("motive/keyed-send/v1\n" + JSON.stringify([address, key]))
}
export type Event = View.Source["accepts"][number]
export type Decoders<A extends Event> = A extends {
  readonly prefix: string
  readonly schema: infer S extends Schema.Constraint
}
  ? S["DecodingServices"]
  : A extends Schema.Constraint
    ? A["DecodingServices"]
    : never

function primary(value: unknown) {
  if (!PrimaryKey.isPrimaryKey(value)) return undefined
  const key: unknown = PrimaryKey.value(value)
  if (typeof key !== "string") throw new TypeError("InvalidPrimaryKey")
  return key
}
export function eventsOf(events: readonly Event[]) {
  return new Map(
    events.map((event) => {
      const address = eventName(event)
      const schema = "prefix" in event ? event.schema : event
      const codec = Schema.make<Schema.Codec<unknown, unknown, object, object>>(schema.ast)
      return [
        address,
        {
          make: (props: unknown) => Effect.suspend(() => codec.makeEffect(props)),
          encode: Schema.encodeUnknownEffect(codec),
          decode: Schema.decodeUnknownEffect(codec),
        },
      ]
    }),
  )
}
type Events = ReturnType<typeof eventsOf>

/** The errors that say nothing about another machine if they are about the one
 * that was called. Not in the list: `ResourceProviderUnavailable`, because a
 * provider's ID contains the ID of its owner, and `ChildArmingDefect`,
 * `KeyTooLong` and `ResourceRequirementsNotClosed`, which can name the chart of
 * a child. */
const disclosed: ReadonlySet<string> = new Set<Engine.SendError["_tag"]>([
  "ChartNotRegistered",
  "CheckpointIncompatible",
  "Conflict",
  "EventTagMustBelongToChartAlphabet",
  "GenerationDisconnected",
  "GenerationOutcomeUnknown",
  "GenerationProtocolFailure",
  "InstanceEnded",
  "InstanceNotStarted",
  "InstanceParked",
  "InvalidRegistrable",
  "InvalidStatechartIdentity",
  "MalformedEvent",
  "ReceiptExpired",
  "RequestCapacityExceeded",
  "RequestRoutingUnavailable",
  "RuntimeStopped",
  "StepDefect",
  "StorageError",
])
/** What a remote caller gets instead of such an error. The name, ID and
 * position of the other machine can be private, so only the server's log has
 * them. Whether this send may have been saved is never left out. */
function withheld(
  error: Engine.SendError,
  target: Target,
): Effect.Effect<never, Engine.InstanceParked | Engine.KeyTooLong | Engine.StorageError> {
  if (error._tag === "InstanceParked")
    return Effect.fail(new Engine.InstanceParked({ ...target, incidentId: error.incidentId }))
  // The caller can send a shorter key. Only the name of a family stays here, because
  // a family of children has the name of their chart. The error's text has that name.
  if (error._tag === "KeyTooLong" && concerns(error, target)) {
    const { kind, bytes, limit } = error
    if (kind !== "FamilyKey") return Effect.fail(error)
    return Effect.andThen(
      Original.report(new Error(error.message), Original.outcomes.refused, target),
      Effect.fail(new Engine.KeyTooLong({ ...target, kind, bytes, limit })),
    )
  }
  return Effect.andThen(
    Original.reportRelated(error, target),
    Effect.fail(
      new Engine.StorageError({
        ...target,
        operation: "RelatedMachineUnavailable",
        phase: phaseOf(error),
        evidence: [],
      }),
    ),
  )
}
function phaseOf(error: Engine.SendError): Engine.StorageError["phase"] {
  if (error._tag === "StorageError") return error.phase
  if (error._tag !== "CheckpointIncompatible") return "Unknown"
  // The step was saved, and then its reply could not be read.
  return error.phase === "Reply" ? "AfterCommit" : error.phase
}

export function dispatch(
  engine: Engine.Driver,
  chartName: string,
  events: Events,
  { instanceId, event, messageId }: Send,
  header: string | undefined,
): Effect.Effect<Handled, SendError, object> {
  const target = { chartName, instanceId }
  const malformed = () => new Engine.MalformedEvent(target)
  return Effect.gen(function* () {
    if (typeof event._tag !== "string") return yield* malformed()
    const address = event._tag
    const selected = events.get(address)
    if (!selected) return yield* new Engine.EventTagMustBelongToChartAlphabet({ ...target, address })
    // Only an event that fails its schema is the caller's mistake. A decoder or key
    // that throws is this server's, and its log has what was thrown.
    const checked = contained(
      (cause) =>
        Cause.hasDies(cause)
          ? new Engine.StepDefect({ ...target, phase: "Decision", evidence: evidence(cause) })
          : Original.malformedEvent(target, address, cause),
      { ...target, address },
      Original.outcomes.refused,
    )
    // Decode under the selected class, then give the driver the original encoded
    // bytes and qualified tag. Receipts are indexed by (address, key) in both engines.
    const key = yield* selected
      .decode({ ...event, _tag: address.split("/").at(-1) })
      .pipe(Effect.map(primary), checked)
    if (
      (messageId !== undefined && messageId !== key) ||
      (header !== undefined && (key === undefined || header !== deriveEventPrimaryKey(address, key)))
    ) {
      return yield* new ProviderIdentityHeaderViolation()
    }
    // Non-serializing RPC can receive symbol properties. Strip them and assert the
    // RPC-verified PrimaryKey identity separately from raw-engine EventPrimaryKeyTypeId.
    const raw = Object.fromEntries(Object.entries(event))
    Object.defineProperty(raw, PrimaryKeyAssertionTypeId, { value: key ?? null })
    // The event is valid here. If the registration disagrees, the server has two
    // definitions of it, and no caller can fix that.
    const disagrees = () => checked(Effect.die(new TypeError("ViewAndRegistrationDisagree")))
    const ack = yield* engine
      .send(chartName, instanceId, raw, key === undefined ? {} : { messageId: key })
      .pipe(
        // This has to come first. Otherwise an error about another machine that came
        // with a defect would pass the next check.
        answered({ ...target, operation: "send" }, "Unknown"),
        Effect.catchIf(
          (error) => !disclosed.has(error._tag) || !concerns(error, target),
          (error) => withheld(error, target),
        ),
        Effect.catchTags({ MalformedEvent: disagrees, EventTagMustBelongToChartAlphabet: disagrees }),
      )
    if (ack.outcome === "Refused") return yield* new View.EventRefused({ ...target, address })
    if (ack.outcome !== "Handled") return yield* new Engine.InstanceNotStarted(target)
    if (!validPosition(ack.position, chartName, instanceId)) return yield* mismatch(chartName, instanceId)
    // A first send can carry a native Decision and a replay can carry a receipt.
    // Neither belongs on the wire, even with a non-serializing protocol.
    return { _tag: "Handled" as const, position: ack.position }
  })
}

export function commands<E>(
  chartName: string,
  instanceId: string,
  events: Events,
  send: (request: Send) => Effect.Effect<Handled, E>,
) {
  const tree: Record<string, unknown> = Object.create(null)
  for (const [address, codec] of events) {
    const target = { chartName, instanceId }
    // What the schema or key of an event throws is a bug in the chart. This error
    // does not say so, and here no server logs it.
    const checked = contained(
      (cause) => Original.malformedEvent(target, address, cause),
      { ...target, address },
      Original.outcomes.refused,
    )
    const path = address.split("/")
    let node = tree
    for (const part of path.slice(0, -1)) {
      const next = (node[part] ??= Object.create(null))
      if (!Predicate.isObject(next)) throw new TypeError("AmbiguousEventAddress")
      node = next
    }
    const label = path.at(-1)!
    if (Object.hasOwn(node, label)) throw new TypeError("AmbiguousEventAddress")
    node[label] = (props: unknown = {}) =>
      Effect.gen(function* () {
        const value = yield* codec.make(props).pipe(checked)
        const encoded = yield* codec.encode(value).pipe(Effect.map(Original.eventJson), checked)
        const body = yield* Schema.decodeUnknownEffect(Send.fields.event)(encoded).pipe(checked)
        const event = { ...body, _tag: address }
        const messageId = yield* Effect.sync(() => primary(value)).pipe(checked)
        return yield* send({ instanceId, event, ...(messageId !== undefined && { messageId }) })
      })
  }
  return Object.freeze(tree)
}
