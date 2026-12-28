import { type Context, Effect, Schema } from "effect"
import type { Migration } from "@radiantops/motive"
import {
  Identity,
  ResourceProtocol as Protocol,
  ResourceScheduling as Scheduling,
  type Mount,
  type Snapshot,
} from "@radiantops/motive/driver"
import type { Target } from "./StorageContract.js"

export function reject(message: string): never {
  throw new TypeError(message)
}
export const record = (value: unknown): value is Record<PropertyKey, unknown> =>
  typeof value === "object" && value !== null
export const defined = <T>(v: T | undefined, message: string): T => (v === undefined ? reject(message) : v)
export function json(x: unknown) {
  const output = JSON.stringify(x, (_key, value: unknown) => {
    if (typeof value === "number" && !Number.isFinite(value)) reject("NonFinite")
    if (typeof value === "bigint" || typeof value === "symbol" || typeof value === "function")
      reject("NonJson")
    return value
  })
  return defined(output, "NonJson")
}

export function codec(schema: Schema.Constraint) {
  return Schema.make<Schema.Codec<unknown, unknown, object, object>>(schema.ast)
}
export type Mode = "encode" | "decode"
export function convert(mode: Mode, schema: Schema.Constraint | undefined, value: unknown) {
  const json = Schema.toCodecJson(codec(schema ?? Schema.Void))
  return mode === "decode"
    ? Schema.decodeUnknownEffect(json)(value)
    : Schema.encodeUnknownEffect(json)(value)
}

const str = Schema.String
const id = Schema.NonEmptyString
const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const optional = Schema.optionalKey
const list = Schema.Array
const target = { chartName: str, instanceId: str }
export const path = list(Schema.Union([str, natural]))
export const claim = {
  id,
  owner: id,
  path,
  key: Schema.Unknown,
  keyId: str,
  permits: positive,
  contention: Schema.Literals(["Wait", "FailFast"]),
  serviceClass: optional(str),
}

// IndexedDB checkpoints and worker replies carry the same flat provider image.
// Each coordinate owns its requester. Retention is indexed by keyId only after decoding.
export const storedLedger = Schema.Struct({
  open: Schema.Boolean,
  profile: Schema.Unknown,
  capacity: Schema.NullOr(natural),
  next: positive,
  exclusive: Schema.Boolean,
  classes: list(str),
  policy: Schema.Union([
    Schema.TaggedStruct("fifo", {}),
    Schema.TaggedStruct("strictPriority", {}),
    Schema.TaggedStruct("boundedPriority", { maximumOvertakes: natural }),
    Schema.TaggedStruct("weightedFair", { weights: Schema.Record(str, positive) }),
  ]),
  totals: optional(Schema.Record(str, Schema.Tuple([str, str]))),
  entries: list(
    Schema.Struct({
      ...claim,
      requester: Schema.Struct({
        ...target,
        mount: natural,
        ref: id,
        attempt: positive,
        key: optional(str),
      }),
      order: natural,
      overtakes: natural,
      finish: optional(Schema.Tuple([str, str])),
      status: Schema.Literals(["Waiting", "Granted"]),
    }),
  ),
  retention: list(
    Schema.Struct({
      keyId: str,
      key: Schema.Unknown,
      generation: id,
      deadline: optional(Schema.Finite),
      detached: Schema.Boolean,
    }),
  ),
})
const readLedger = Schema.decodeUnknownEffect(Schema.fromJsonString(storedLedger))
const flatten = Schema.encodeEffect(storedLedger)

export function expiryId(provider: string, generation: string) {
  return Identity.digest(json(["Expiry", provider, generation]))
}

export function encodeProviderLedger(p: Protocol.Provider) {
  return Effect.gen(function* () {
    const { entries, capacity, ...meta } = p.ledger
    const key = (value: unknown) => convert("encode", p.resource.spec.key, value)
    const ledger: typeof storedLedger.Type = {
      ...meta,
      capacity: capacity === Infinity ? null : capacity,
      open: p.open,
      profile: yield* convert("encode", p.resource.spec.profile, p.profile),
      entries: yield* Effect.forEach(entries, ({ finish, ...entry }) =>
        Effect.map(key(entry.key), (key) => ({
          ...entry,
          ...(finish && { finish: Scheduling.writeFinish(finish) }),
          key,
          requester: defined(p.owners[entry.id], "MissingGrantOwner"),
        })),
      ),
      retention: yield* Effect.forEach(Object.values(p.retention), (item) =>
        Effect.map(key(item.key), (key) => ({ ...item, key })),
      ),
    }
    // A new request has more fields in memory than are saved. Leave them out now, or it would look changed once it has
    // been read back.
    return json(yield* flatten(ledger))
  })
}

export function decodeProviderLedger(
  who: Target,
  m: Mount,
  ledgerJson: string,
): Effect.Effect<Protocol.Provider, Schema.SchemaError, object> {
  if (m.site.kind !== "Provider") return reject("InvalidProviderMount")
  return restoreProvider(who, Protocol.providerId(who, m), m.index, m.site.source, ledgerJson)
}

export function restoreProvider(
  who: Target,
  id: string,
  mount: number,
  source: Protocol.Provider["resource"],
  ledgerJson: string,
): Effect.Effect<Protocol.Provider, Schema.SchemaError, object> {
  return Effect.gen(function* () {
    const {
      open,
      profile,
      capacity,
      entries,
      totals: saved,
      retention: held,
      ...meta
    } = yield* readLedger(ledgerJson)
    const key = (value: unknown) => convert("decode", source.spec.key, value)
    const owners: Record<string, Protocol.Requester> = Object.create(null)
    const retention: Record<string, Protocol.Retention> = Object.create(null)
    const coordinates: Protocol.Coordinate[] = []
    for (const { requester, finish, ...item } of entries) {
      if (Object.hasOwn(owners, item.id)) return reject("DuplicateGrant")
      owners[item.id] = Object.freeze(requester)
      coordinates.push(
        Object.freeze({
          ...item,
          ...(finish !== undefined && { finish: Scheduling.readFinish(finish) }),
          key: yield* key(item.key),
        }),
      )
    }
    for (const item of held) {
      if (Object.hasOwn(retention, item.keyId)) return reject("DuplicateRetention")
      retention[item.keyId] = Object.freeze({ ...item, key: yield* key(item.key) })
    }
    const unscored = {
      ...meta,
      classes: Object.freeze(meta.classes),
      policy: Object.freeze(meta.policy),
      capacity: capacity ?? Infinity,
      entries: Object.freeze(coordinates),
    }
    return Object.freeze({
      ...who,
      id,
      mount,
      resource: source,
      open,
      profile: yield* convert("decode", source.spec.profile, profile),
      ledger: Scheduling.restore(unscored, saved),
      owners: Object.freeze(owners),
      retention: Object.freeze(retention),
    }) satisfies Protocol.Provider
  })
}

/** Keep serviceful key encoding outside the synchronous kernel. Replaying a
 * proposal consumes already answered questions in the same deterministic order. */
class NeedKey {
  constructor(
    readonly index: number,
    readonly encode: Effect.Effect<string, Schema.SchemaError>,
  ) {}
}
export function withKeys<A>(
  contextFor: (provider?: string) => Context.Context<object>,
  run: (policy: Protocol.Options) => A,
) {
  return Effect.gen(function* () {
    const answers: string[] = []
    let n = 0
    const policy: Protocol.Options = {
      keyIdentity(source, value, provider) {
        if (Protocol.nativeKey(source)) return Protocol.canonical(value)
        const index = n++
        const stored = answers[index]
        if (stored !== undefined) return stored
        throw new NeedKey(
          index,
          Schema.encodeUnknownEffect(codec(source.spec.key))(value).pipe(
            Effect.provideContext(contextFor(provider)),
            Effect.map(Protocol.canonical),
          ),
        )
      },
    }
    const attempt = Effect.try({ try: () => run(policy), catch: (error) => ({ error }) })
    while (true) {
      n = 0
      const result = yield* Effect.result(attempt)
      if (result._tag === "Success") return result.success
      const { error } = result.failure
      if (!(error instanceof NeedKey)) return yield* Effect.die(error)
      answers[error.index] = yield* error.encode
    }
  })
}

// Retained work keeps the original generation even when its mount moves.
// Keep the address evidence alongside decoded frames, including diary reads.
const addresses = new WeakMap<Snapshot.Frame, readonly Migration.RetainedAddress[]>()
export const aliasesOf = (frame: Snapshot.Frame) => addresses.get(frame) ?? []
export function remember(frame: Snapshot.Frame, aliases?: readonly Migration.RetainedAddress[]) {
  if (aliases?.length) {
    const refs = new Set(Object.values(frame.work).flatMap((c) => Object.values(c.rows).map((m) => m.ref)))
    if (aliases.some((a) => !refs.has(a.ref))) return reject("InvalidRetainedAddress")
    addresses.set(frame, aliases)
  }
  return frame
}
export const Addresses = Schema.Array(
  Schema.Struct({
    ref: Schema.NonEmptyString,
    origin: Schema.NonEmptyString,
    destination: Schema.NonEmptyString,
  }),
)
