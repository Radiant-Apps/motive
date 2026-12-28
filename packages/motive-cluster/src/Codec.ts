import { Effect, Exit, Schema } from "effect"
import type { Migration } from "@radiantops/motive"
import {
  Snapshot,
  type Registration,
  type Mount,
  type ResourceProtocol as Protocol,
} from "@radiantops/motive/driver"
import { defined, mount, parse, reject, type Codecs, type Reader, type Registry } from "./Runtime.js"
import type { MemberRow } from "@radiantops/motive-storage/internal"

export type Mode = "encode" | "decode"
const schema = (s: Schema.Constraint) => Schema.make<Schema.Codec<unknown, unknown, object, object>>(s.ast)
export function convert(reg: Codecs, mode: Mode, s: Schema.Constraint | undefined, value: unknown) {
  const codec = Schema.toCodecJson(schema(s ?? Schema.Void))
  return (
    mode === "encode" ? Schema.encodeUnknownEffect(codec)(value) : Schema.decodeUnknownEffect(codec)(value)
  ).pipe(Effect.provideContext(reg.context))
}
export function inputSchema(m: Mount) {
  if (m.site.kind === "Provider") return reject("InvalidWork")
  return m.inputPlan?.durable ?? m.site.spec.input
}
export function failureSchema(m: Mount) {
  return m.site.kind === "Child" ? m.site.spec.error : (m.failure ?? Schema.Never)
}
export function exitSchema(m: Mount) {
  const success = m.site.kind === "Child" ? m.site.spec.output : (m.successPlan?.durable ?? Schema.Void)
  return Schema.Exit(schema(success), schema(failureSchema(m)), Schema.Defect())
}
export function chartExit(reg: Codecs) {
  const spec = reg.program.chart.spec
  return Schema.Exit(schema(spec.output), schema(spec.error), Schema.Defect())
}
export function useKey(u: Mount["uses"][number]) {
  return JSON.stringify([u.source.tag, u.slot ?? null, u.direction])
}
type Bindings = Snapshot.Facets["delegations"]
export function bindings(reg: Codecs, mode: Mode, uses: Mount["uses"], value: Bindings) {
  return Effect.gen(function* () {
    const result: Record<string, Protocol.Binding> = Object.create(null)
    for (const [key, item] of Object.entries(value)) {
      if (!("scope" in item)) {
        result[key] = item
        continue
      }
      const source = defined(
        uses.find((u) => useKey(u) === key),
        "UnexpectedDelegation",
      ).source
      result[key] = {
        ...item,
        scope: yield* convert(reg, mode, defined(source.scope, "ScopeRequired"), item.scope),
      }
    }
    return Object.freeze(result)
  })
}

export function journal(reg: Codecs, mode: Mode, m: Mount, j: Snapshot.RetryJournal) {
  const error = (e: unknown) => convert(reg, mode, failureSchema(m), e)
  return Effect.gen(function* () {
    const firstFailure = yield* error(j.firstFailure)
    const evaluations = yield* Effect.forEach(j.evaluations, (row) =>
      Effect.map(error(row.error), (error) => Object.freeze({ at: row.at, error })),
    )
    return Object.freeze({ ...j, firstFailure, evaluations: Object.freeze(evaluations) })
  })
}

export function keys<T extends { readonly provider: string; readonly key: unknown }>(
  registry: Reader,
  mode: Mode,
  items: readonly T[],
) {
  return Effect.forEach(items, (item) => {
    const p = registry.provider(item.provider)
    return Effect.map(convert(p.reg, mode, p.source.spec.key, item.key), (key) =>
      Object.freeze({ ...item, key }),
    )
  }).pipe(Effect.map((items) => Object.freeze(items)))
}
export type StoredMember = Omit<Snapshot.Member, "mount" | "exit"> & { readonly exit?: unknown }
export function member(registry: Reader, reg: Codecs, mode: Mode, m: Mount, row: StoredMember) {
  return Effect.gen(function* () {
    const {
      input,
      retryInput,
      claims,
      bindings: grants,
      exit,
      retryJournal,
      publicationRetry,
      publications,
      refusal,
      ...base
    } = row
    const mapped = {
      ...base,
      input: yield* convert(reg, mode, inputSchema(m), input),
      ...(m.declaration.retry && {
        retryInput: yield* convert(reg, mode, m.declaration.retry.spec.input, retryInput),
      }),
      ...(claims && { claims: yield* keys(registry, mode, claims) }),
      ...(grants && { bindings: yield* bindings(reg, mode, m.uses, grants) }),
      ...(exit !== undefined && { exit: yield* convert(reg, mode, exitSchema(m), exit) }),
      ...(retryJournal && { retryJournal: yield* journal(reg, mode, m, retryJournal) }),
      ...(publicationRetry && { publicationRetry: yield* journal(reg, mode, m, publicationRetry) }),
      ...(publications && { publications: yield* keys(registry, mode, publications) }),
      ...(refusal !== undefined && {
        refusal:
          m.site.kind === "Activity" ? yield* convert(reg, mode, failureSchema(m), refusal) : refusal,
      }),
    }
    return Object.freeze(mapped)
  })
}
export function encodeMember(registry: Registry, reg: Registration, value: Snapshot.Member) {
  const { mount: index, ...row } = value
  return member(registry, reg, "encode", reg.program.mounts[index]!, row)
}
export function decodeMember(registry: Reader, reg: Codecs, m: Mount, value: StoredMember) {
  return Effect.map(member(registry, reg, "decode", m, value), ({ exit, ...row }): Snapshot.Member => {
    if (exit !== undefined && !Exit.isExit(exit)) return reject("InvalidExit")
    return Object.freeze({ ...row, mount: m.index, ...(exit !== undefined && { exit }) })
  })
}
type Data = Readonly<Record<string, unknown>>
export interface WireFrame {
  readonly version: 1
  readonly aliases?: readonly Migration.RetainedAddress[]
  readonly providers: Readonly<Record<string, number>>
  readonly status: Snapshot.Status
  readonly result?: unknown
  readonly states: Data
  readonly history: Readonly<Record<string, Data>>
  readonly work: Readonly<Record<string, { readonly token: string; readonly single?: StoredMember }>>
  readonly ancestors: readonly Snapshot.Identity[]
  readonly delegations: Bindings
  readonly depth: number
}
// Retained work keeps the original generation even when its mount moves.
// Keep the address evidence alongside decoded frames, including diary reads.
const addresses = new WeakMap<Snapshot.Frame, readonly Migration.RetainedAddress[]>()
export const aliasesOf = (frame: Snapshot.Frame) => addresses.get(frame) ?? []
export function remember(frame: Snapshot.Frame, aliases?: readonly Migration.RetainedAddress[]) {
  if (aliases?.length) addresses.set(frame, aliases)
  return frame
}
const Addresses = Schema.Array(
  Schema.Struct({
    ref: Schema.NonEmptyString,
    origin: Schema.NonEmptyString,
    destination: Schema.NonEmptyString,
  }),
)
function stateSchema(ref: object) {
  if (!Schema.isSchema(ref)) return reject("StateSchemaRequired")
  return ref
}
function encodeData(reg: Codecs, data: Snapshot.Data) {
  return Effect.gen(function* () {
    const all: Record<string, unknown> = Object.create(null)
    for (const [index, value] of Object.entries(data)) {
      const node = reg.program.nodes[Number(index)]!
      all[node.id] = yield* convert(reg, "encode", stateSchema(node.ref), value)
    }
    return all
  })
}
function decodeData(reg: Codecs, stored: Data) {
  return Effect.gen(function* () {
    const data: Record<number, object> = Object.create(null)
    for (const [id, value] of Object.entries(stored)) {
      const node = defined(
        reg.program.nodes.find((n) => n.id === id),
        "UnknownState",
      )
      const state = yield* convert(reg, "decode", stateSchema(node.ref), value)
      if (!state || typeof state !== "object") return reject("StateRequired")
      data[node.index] = state
    }
    return Object.freeze(data)
  })
}
function result(reg: Codecs, mode: Mode, status: Snapshot.Status, value: unknown) {
  const spec = reg.program.chart.spec
  if (status === "Done") return convert(reg, mode, spec.output, value)
  if (status === "Error" || status === "Escalated")
    return convert(reg, mode, Schema.Cause(schema(spec.error), Schema.Defect()), value)
  return Effect.undefined
}
/** A cohort contributes its token only. The head never carries a family roster,
 * a provider book, a handler or staged material. */
export function encodeFrame(
  registry: Registry,
  reg: Registration,
  s: Snapshot.Frame,
  providers: WireFrame["providers"],
): Effect.Effect<WireFrame, Schema.SchemaError> {
  return Effect.gen(function* () {
    const history: Record<string, Data> = Object.create(null)
    for (const [index, data] of Object.entries(s.history))
      history[s.program.nodes[Number(index)]!.id] = yield* encodeData(reg, data)
    const work: Record<string, WireFrame["work"][string]> = Object.create(null)
    for (const [index, c] of Object.entries(s.work)) {
      const m = s.program.mounts[Number(index)]!
      const single = c.rows[Snapshot.slot()]
      work[m.id] = { token: c.token, ...(single && { single: yield* encodeMember(registry, reg, single) }) }
    }
    return {
      version: 1 as const,
      ...(aliasesOf(s).length && { aliases: aliasesOf(s) }),
      providers,
      status: s._tag,
      result: yield* result(reg, "encode", s._tag, s.result),
      states: yield* encodeData(reg, s.data),
      history,
      work,
      ancestors: s.facets.ancestors,
      depth: s.facets.depth,
      delegations: yield* bindings(reg, "encode", reg.program.requirements, s.facets.delegations),
    }
  })
}
export function decodeFrame(
  registry: Reader,
  reg: Codecs,
  instance: string,
  seq: number,
  wire: WireFrame,
  members: Iterable<MemberRow>,
  providers: Protocol.LedgerTable,
) {
  return Effect.gen(function* () {
    if (wire.version !== 1) return reject("UnknownFormat")
    const data = yield* decodeData(reg, wire.states)
    const active = Object.freeze(
      Object.keys(data)
        .map(Number)
        .sort((x, y) => x - y),
    )
    const history: Record<number, Snapshot.Data> = Object.create(null)
    for (const [id, stored] of Object.entries(wire.history)) {
      const node = defined(
        reg.program.nodes.find((n) => n.id === id),
        "UnknownHistory",
      )
      history[node.index] = yield* decodeData(reg, stored)
    }
    const work: Record<number, { token: string; rows: Record<string, Snapshot.Member> }> =
      Object.create(null)
    for (const [id, cohort] of Object.entries(wire.work)) {
      const m = mount(reg, id)
      const rows: Record<string, Snapshot.Member> = Object.create(null)
      if (cohort.single) rows[Snapshot.slot()] = yield* decodeMember(registry, reg, m, cohort.single)
      work[m.index] = { token: cohort.token, rows }
    }
    for (const row of members) {
      const m = mount(reg, row.mount_id)
      const item = yield* decodeMember(registry, reg, m, parse<StoredMember>(row.member_json))
      if (item.key === undefined || JSON.stringify(item.key) !== row.member_key || !work[m.index])
        return reject("InvalidMemberKey")
      work[m.index]!.rows[Snapshot.slot(item.key)] = item
    }
    for (const cohort of Object.values(work)) {
      Object.freeze(cohort.rows)
      Object.freeze(cohort)
    }
    const facets = Object.freeze({
      work: Object.freeze(work),
      history: Object.freeze(history),
      providers,
      delegations: yield* bindings(reg, "decode", reg.program.requirements, wire.delegations),
      ancestors: Object.freeze(wire.ancestors.map((item) => Object.freeze(item))),
      depth: wire.depth,
    })
    const frame = new Snapshot.Frame(
      reg.program,
      instance,
      seq,
      active,
      data,
      facets,
      wire.status,
      yield* result(reg, "decode", wire.status, wire.result),
    )
    if (wire.aliases === undefined) return frame
    const aliases = yield* Schema.decodeEffect(Addresses)(wire.aliases)
    const refs = new Set(Object.values(work).flatMap((c) => Object.values(c.rows).map((m) => m.ref)))
    if (aliases.some((a) => !refs.has(a.ref))) return reject("InvalidRetainedAddress")
    return remember(frame, aliases)
  })
}
