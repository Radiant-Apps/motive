import { Cause, Clock, Effect, Exit, PrimaryKey, Schema } from "effect"
import {
  Delivery,
  Engine,
  Identity,
  type Registration,
  type Snapshot,
  type Stimulus,
  ResourceProtocol as Protocol,
} from "@radiantops/motive/driver"
import { admitKey, keyMismatch, malformedEvent, withOriginal } from "@radiantops/motive/internal"
import { convert, exitSchema, journal, keys } from "./Codec.js"
import { defined, json, parse, record, reject, whoOf, type Registry, type Codecs } from "./Runtime.js"
import type { Storage, Target } from "@radiantops/motive-storage/internal"

type Event = Registration["program"]["chart"]["accepts"][number]
export function eventOf(events: readonly Event[], address: string): Schema.Constraint {
  for (const e of events) {
    const schema = "prefix" in e ? e.schema : e
    const prefix = "prefix" in e ? e.prefix : ""
    const fields: unknown = Reflect.get(schema, "fields")
    const tag = record(fields) ? fields._tag : undefined
    if (!tag || (typeof tag !== "object" && typeof tag !== "function")) continue
    const literal: unknown = Reflect.get(tag, "literal") ?? Reflect.get(Reflect.get(tag, "ast"), "literal")
    if (typeof literal === "string" && prefix + literal === address) return schema
  }
  return reject("UnknownEvent")
}
/** Read an event and its `PrimaryKey`, without a check of the key's length. */
export function read(reg: Codecs, who: Target, raw: unknown) {
  return Effect.gen(function* () {
    if (!record(raw) || typeof raw._tag !== "string") return yield* new Engine.MalformedEvent(who)
    const address = raw._tag
    const decode = reg.decoders[address]
    if (!decode) return yield* new Engine.EventTagMustBelongToChartAlphabet({ ...who, address })
    const payload = address.includes("/") ? { ...raw, _tag: address.split("/").at(-1) } : raw
    const event = yield* decode(payload).pipe(
      Effect.mapError((error) => malformedEvent(who, address, error)),
    )
    const keyed = PrimaryKey.isPrimaryKey(event)
    const derived = keyed ? PrimaryKey.value(event) : null
    if (keyed && typeof derived !== "string") return yield* new Engine.MalformedEvent(who)
    return { event, address, derived }
  })
}
/** Compare a fresh submission to the key found by the receiving release. */
export function checkKey(
  who: Target,
  { address, derived }: { address: string; derived: string | null },
  key?: string,
  expectedKey?: string | null,
): Effect.Effect<void, Engine.MalformedEvent | Engine.KeyTooLong> {
  if (
    (expectedKey !== undefined && derived !== expectedKey) ||
    (derived !== null && key !== undefined && derived !== key)
  )
    return Effect.fail(keyMismatch(who, address))
  return admitKey(who, "MessageId", derived ?? key, address)
}
export function admitted(
  reg: Codecs,
  who: Target,
  raw: unknown,
  key?: string,
  expectedKey?: string | null,
) {
  return Effect.tap(read(reg, who, raw), (found) => checkKey(who, found, key, expectedKey))
}
/** The submitted key names this command even if the current release would
 * derive a different one. Conflict and expiry are conclusive answers too. */
export function previous(store: Storage, who: Target, raw: unknown, key: string, now: number) {
  if (!record(raw) || typeof raw._tag !== "string") return Effect.undefined
  return store.receipt(who, raw._tag, key, Identity.digest(Protocol.canonical(raw)), now, true)
}

/** A caller can retry with another release's key. Never use a receipt to
 * reconcile contradictory claims about the key within a single request. */
export function changedKey(
  key: string | undefined,
  derived: string | null,
  expected: string | null | undefined,
) {
  return (
    key !== undefined &&
    key !== derived &&
    (expected === key || (expected === undefined && derived !== null))
  )
}

/** Encode an event that is stored for its machine, after the last check that its
 * sender hears of. JSON can lose a value, for example a field that is undefined,
 * so check what the server of the machine will get. The `PrimaryKey` of the event
 * goes with it, because the server of the machine never adds a key. */
export const accept = (
  store: Storage,
  reg: Codecs,
  who: Target,
  command: { readonly raw: unknown; readonly key?: string; readonly expectedKey?: string | null },
) =>
  Effect.gen(function* () {
    const raw = yield* Effect.try({
      try: () => parse<unknown>(json(command.raw)),
      catch: () => new Engine.MalformedEvent(who),
    })
    const { key, expectedKey } = command
    const { address, derived } = yield* read(reg, who, raw)
    yield* admitKey(who, "MessageId", key, address)
    if (key !== undefined && changedKey(key, derived, expectedKey)) {
      const prior = yield* previous(store, who, raw, key, yield* Clock.currentTimeMillis)
      if (prior && "outcome" in prior) return prior
      if (prior) return yield* prior
    }
    yield* checkKey(who, { address, derived }, key, expectedKey)
    return json({ ...command, raw, ...(derived !== null && { key: derived }) })
  })
/** Another release took this event, because the sender's own has read it. Which
 * one is not saved, so any event that cannot be read here waits for it. Its
 * schema can also throw here. */
export function readable<A, E, R>(who: Target, seq: number, read: Effect.Effect<A, E, R>) {
  return Effect.catchCauseIf(
    read,
    (cause) => !Cause.hasInterrupts(cause),
    (cause) => {
      const error = new Engine.CheckpointIncompatible({
        ...whoOf(who),
        seq,
        artifact: "Event",
        phase: "BeforeCommit",
        evidence: [],
      })
      const thrown = cause.reasons.filter(Cause.isDieReason)
      if (thrown.length) withOriginal(error, Cause.fromReasons(thrown))
      return Effect.fail(error)
    },
  )
}
export interface Message {
  readonly header: Delivery.Header
  readonly address?: string
  readonly event?: unknown
  readonly exit?: unknown
  readonly outputs?: readonly Protocol.Output[]
  readonly journal?: Snapshot.RetryJournal
}
export function header(
  member: Pick<Snapshot.Member, "key">,
  packet: Delivery.Header["packet"],
): Delivery.Header {
  return {
    mountId: Delivery.site(packet.ref),
    ...(member.key !== undefined && { key: member.key }),
    packet,
  }
}
export const coordinate = (m: Pick<Snapshot.Member, "ref" | "attempt">) => ({
  ref: m.ref,
  attempt: m.attempt,
})

export function packet(
  registry: Registry,
  reg: Registration,
  s: Stimulus,
): Effect.Effect<Message, Schema.SchemaError> {
  return Effect.gen(function* () {
    if (!("mount" in s)) return reject("MissingDelivery")
    const m = reg.program.mounts[s.mount]!
    const ref = coordinate(s)
    switch (s._tag) {
      case "Progress":
      case "ActivityEmit": {
        const h = header(s, s.packet)
        if (s.packet._tag === "Begin") return { header: h }
        const kind = s._tag === "Progress" ? "sends" : "emits"
        const { schema } = Delivery.resolveEvent(m, kind, s.address)
        const event = s.wire !== undefined ? s.wire : yield* convert(reg, "encode", schema, s.event)
        return { header: h, address: defined(s.address, "MissingAddress"), event }
      }
      case "WaitRetry":
      case "Outcome":
      case "Publish": {
        const h = header(s, s.finish)
        const retry = "journal" in s ? s.journal : undefined
        return {
          header: h,
          ...("exit" in s && { exit: yield* convert(reg, "encode", exitSchema(m), s.exit) }),
          ...(s._tag === "Publish" && { outputs: yield* keys(registry, "encode", s.outputs) }),
          ...(retry && { journal: yield* journal(reg, "encode", m, retry) }),
        }
      }
      case "Timer":
      case "Retry":
        return { header: header(s, { ...ref, _tag: s._tag }) }
      case "Published":
        return { header: header(s, { ...ref, _tag: s._tag, confirmation: s.confirmation }) }
      default:
        return reject("InvalidActivityMessage")
    }
  })
}

export function unpack(
  registry: Registry,
  reg: Registration,
  frame: Snapshot.Frame,
  msg: Message,
): Effect.Effect<Stimulus | undefined, Schema.SchemaError> {
  return Effect.gen(function* () {
    const h = yield* Schema.decodeEffect(Delivery.Header)(msg.header)
    const current = Delivery.resolve(frame, h)
    if (!current) return
    const m = reg.program.mounts[current.mount]!
    const cursor = {
      mount: current.mount,
      ...(current.key !== undefined && { key: current.key }),
      ...coordinate(current),
    }
    const p = h.packet
    switch (p._tag) {
      case "Begin":
        return { ...cursor, _tag: "Progress" as const, packet: p }
      case "Send":
      case "Emit": {
        const kind = p._tag === "Send" ? "sends" : "emits"
        const { address, schema } = Delivery.resolveEvent(m, kind, msg.address)
        const event = yield* convert(reg, "decode", schema, msg.event)
        if (p._tag === "Send") return { ...cursor, _tag: "Progress" as const, packet: p, event, address }
        return { ...cursor, _tag: "ActivityEmit" as const, packet: p, event, address, wire: msg.event }
      }
      case "Finish": {
        const j = msg.journal ? yield* journal(reg, "decode", m, msg.journal) : undefined
        if (j && msg.exit === undefined)
          return { ...cursor, _tag: "WaitRetry" as const, finish: p, journal: j }
        const exit = yield* convert(reg, "decode", exitSchema(m), msg.exit)
        if (!Exit.isExit(exit)) return reject("InvalidExit")
        if (msg.outputs)
          return {
            ...cursor,
            _tag: "Publish" as const,
            exit,
            finish: p,
            outputs: yield* keys(registry, "decode", msg.outputs),
            ...(j && { journal: j }),
          }
        return { ...cursor, _tag: "Outcome" as const, exit, finish: p }
      }
      case "Published":
        return { ...cursor, _tag: p._tag, confirmation: p.confirmation }
      case "Timer":
      case "Retry":
        return { ...cursor, _tag: p._tag }
      case "ChildEmit": {
        if (m.site.kind !== "Child") return reject("MissingChild")
        // The child's chart may no longer declare an event nobody wants.
        const event = m.subscriptions.includes(p.address)
          ? yield* convert(reg, "decode", eventOf(m.site.spec.emits ?? [], p.address), msg.event)
          : undefined
        return { ...cursor, _tag: p._tag, n: p.n, address: p.address, event }
      }
      case "ChildOutcome": {
        const exit = yield* convert(reg, "decode", exitSchema(m), msg.exit)
        if (!Exit.isExit(exit)) return reject("InvalidChildOutcome")
        return { ...cursor, _tag: p._tag, through: p.through, exit }
      }
      case "ChildRetry":
        return {
          ...cursor,
          _tag: p._tag,
          through: p.through,
          journal: yield* journal(reg, "decode", m, defined(msg.journal, "MissingJournal")),
        }
    }
  })
}
