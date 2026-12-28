import { Effect, type Schema } from "effect"
import {
  type Intent,
  type Registration,
  type ResourceProtocol as Protocol,
} from "@radiantops/motive/driver"
import { convert, decodeMember, encodeMember, type StoredMember } from "./Codec.js"
import { eventOf } from "./Packets.js"
import { operation, type Operation } from "./Plan.js"
import { defined, mount, reject, type Registry, type Codecs, type Reader } from "./Runtime.js"

// A cross-runner caller joins this compact answer to the exact position in
// storage. Only changed members travel with the plan. Providers are references,
// never executable handlers, credentials, material or complete ledger copies.
export type WireIntent =
  | Extract<Intent, { _tag: "Wake" | "Emit" }>
  | { readonly _tag: "Start" | "Stop"; readonly mountId: string; readonly member: StoredMember }
  | {
      readonly _tag: "Send"
      readonly mountId: string
      readonly member: StoredMember
      readonly address: string
      readonly event: unknown
    }
  | { readonly _tag: "Expiry"; readonly provider: string; readonly retention: Protocol.Retention }
  | { readonly _tag: "Settle" | "Release"; readonly provider: string; readonly operation: Operation }

export function encode(
  registry: Registry,
  reg: Registration,
  intent: Intent,
): Effect.Effect<WireIntent, Schema.SchemaError> {
  return Effect.gen(function* () {
    const { _tag } = intent
    switch (_tag) {
      case "Wake":
        return intent
      case "Emit":
        return {
          ...intent,
          event: yield* convert(
            reg,
            "encode",
            eventOf(reg.program.chart.published, intent.address),
            intent.event,
          ),
        }
      case "Start":
      case "Stop":
      case "Send": {
        const m = reg.program.mounts[intent.member.mount]!
        const member = yield* encodeMember(registry, reg, intent.member)
        if (_tag !== "Send") return { _tag, mountId: m.id, member }
        if (m.site.kind !== "Child") return reject("InvalidChildSend")
        return {
          _tag,
          mountId: m.id,
          member,
          address: intent.address,
          event: yield* convert(
            reg,
            "encode",
            eventOf(m.site.spec.accepts ?? [], intent.address),
            intent.event,
          ),
        }
      }
      case "Expiry": {
        const { retention, provider } = intent
        const p = registry.provider(provider.id)
        const key = yield* convert(p.reg, "encode", p.source.spec.key, retention.key)
        return { _tag, provider: provider.id, retention: { ...retention, key } }
      }
      case "Settle":
      case "Release": {
        const provider = intent.provider.id
        const value =
          _tag === "Release" ? { ...intent.acquisition, disposition: intent.disposition } : intent.operation
        return { _tag, provider, operation: yield* operation(registry, provider, "encode", value) }
      }
    }
  })
}
export function decode(
  registry: Reader,
  reg: Codecs,
  book: Protocol.LedgerTable,
  item: WireIntent,
): Effect.Effect<Intent, Schema.SchemaError> {
  return Effect.gen(function* () {
    const { _tag } = item
    switch (_tag) {
      case "Wake":
        return item
      case "Emit":
        return {
          ...item,
          event: yield* convert(
            reg,
            "decode",
            eventOf(reg.program.chart.published, item.address),
            item.event,
          ),
        }
      case "Start":
      case "Stop":
      case "Send": {
        const m = mount(reg, item.mountId)
        const member = yield* decodeMember(registry, reg, m, item.member)
        if (_tag !== "Send") return { _tag, member }
        if (m.site.kind !== "Child") return reject("InvalidChildSend")
        return {
          _tag,
          member,
          address: item.address,
          event: yield* convert(
            reg,
            "decode",
            eventOf(m.site.spec.accepts ?? [], item.address),
            item.event,
          ),
        }
      }
      case "Expiry": {
        const provider = defined(book[item.provider], "MissingProvider")
        const p = registry.provider(provider.id)
        const key = yield* convert(p.reg, "decode", p.source.spec.key, item.retention.key)
        return { _tag, provider, retention: { ...item.retention, key } }
      }
      case "Release":
      case "Settle": {
        const provider = defined(book[item.provider], "MissingProvider")
        const decoded = yield* operation(registry, item.provider, "decode", item.operation)
        if (_tag === "Release" && "disposition" in decoded) {
          const { disposition, ...acquisition } = decoded
          return { _tag, provider, acquisition, disposition }
        }
        if (_tag === "Settle" && "_tag" in decoded) return { _tag, provider, operation: decoded }
        return reject("InvalidSettlement")
      }
    }
  })
}
