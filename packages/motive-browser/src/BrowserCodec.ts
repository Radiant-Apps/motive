import { Migration } from "@radiantops/motive"
import { Effect, Exit, Schema } from "effect"
import {
  Delivery,
  Engine,
  FieldCodec,
  ResourceProtocol as Protocol,
  Snapshot,
  eventName,
  type Mount,
  type Registration,
  type Stimulus,
} from "@radiantops/motive/driver"
import type { MemberPut, MemberRemoval, Target } from "./StorageContract.js"
import type { WireFrameShape, WireSnapshotPayload } from "./WireContract.js"
import {
  aliasesOf,
  remember,
  Addresses,
  codec as schema,
  convert as convertValue,
  decodeProviderLedger as decodeLedger,
  defined,
  encodeProviderLedger as encodeLedger,
  json,
  type Mode,
  record,
  reject,
  withKeys as withKeyIdentity,
} from "./SnapshotCodec.js"

export { defined, json, type Mode, record, reject }
export function parse<T>(source: string): T {
  return JSON.parse(source)
}

export function mount(reg: Registration, id: string): Mount {
  return defined(
    reg.program.mounts.find((m) => m.id === id),
    "UnknownMount",
  )
}

export interface Registry {
  /** `who` is the machine whose code runs with it. */
  require(name: string, who?: Target): Registration
}
const ProviderAddress = Schema.Tuple([
  Schema.Literal("Provider/v1"),
  Schema.String,
  Schema.String,
  Schema.String,
])
export const providerAddress = Schema.decodeUnknownSync(Schema.fromJsonString(ProviderAddress))
export function locateProvider(
  registry: Registry,
  id: string,
): { reg: Registration; m: Mount; who: Target; source: Protocol.Provider["resource"] } {
  const [, chartName, instanceId, mountId] = providerAddress(id)
  const who = { chartName, instanceId }
  const reg = registry.require(chartName, who)
  const m = mount(reg, mountId)
  if (m.site.kind !== "Provider") return reject("InvalidProviderMount")
  return { reg, m, who, source: m.site.source }
}
function local(reg: Registration, registry?: Registry): Registry {
  return {
    require: (name, who) =>
      name === reg.program.chart.name
        ? reg
        : (registry?.require(name, who) ?? reject("ProviderChartNotDeclared")),
  }
}

const fault = Schema.toCodecJson(Engine.Fault)
export const encodeFault = Schema.encodeSync(fault)
export const decodeFault = Schema.decodeUnknownSync(fault)

/** Copy wire data before admission. Metadata symbols are read on the original
 * envelope only. Do not let a toJSON method coerce live objects into commands. */
export function wireSafe(value: unknown, omitUndefined = false): Schema.Json {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value
  if (Array.isArray(value)) return Array.from(value, (v) => wireSafe(v, omitUndefined))
  if (!record(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    return reject("EncodedDataRequired")
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => !omitUndefined || v !== undefined)
      .map(([k, v]) => [k, wireSafe(v, omitUndefined)]),
  )
}
/** Structured clone preserves the required input key even for Schema.Void.
 * Only the top-level value may be undefined. Keep it distinct from JSON null. */
export function startInput(who: Target, input: Engine.StartInput | undefined) {
  return Effect.try({
    try: () => {
      if (input === undefined) return
      if (input._tag !== "Input" || !Object.hasOwn(input, "input")) return reject("InvalidStartInput")
      const raw = input.input
      return Engine.StartInput.make({ input: raw === undefined ? undefined : wireSafe(raw) })
    },
    catch: () => new Engine.MalformedInput(who),
  })
}
export function convert(reg: Registration, mode: Mode, s: Schema.Constraint | undefined, value: unknown) {
  return convertValue(mode, s, value).pipe(Effect.provideContext(reg.context))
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
export function chartExit(reg: Registration) {
  const spec = reg.program.chart.spec
  return Schema.Exit(schema(spec.output), schema(spec.error), Schema.Defect())
}
export function useKey(u: Mount["uses"][number]) {
  return JSON.stringify([u.source.tag, u.slot ?? null, u.direction])
}
type Bindings = Snapshot.Facets["delegations"]
export function bindings(reg: Registration, mode: Mode, uses: Mount["uses"], value: Bindings) {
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

export function journal(reg: Registration, mode: Mode, m: Mount, j: Snapshot.RetryJournal) {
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
  registry: Registry,
  mode: Mode,
  items: readonly T[],
) {
  return Effect.forEach(items, (item) => {
    const p = locateProvider(registry, item.provider)
    return Effect.map(convert(p.reg, mode, p.source.spec.key, item.key), (key) =>
      Object.freeze({ ...item, key }),
    )
  }).pipe(Effect.map((items) => Object.freeze(items)))
}
export type StoredMember = Omit<Snapshot.Member, "mount" | "exit"> & { readonly exit?: unknown }
export function member(registry: Registry, reg: Registration, mode: Mode, m: Mount, row: StoredMember) {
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
export function decodeMember(registry: Registry, reg: Registration, m: Mount, value: StoredMember) {
  return Effect.map(member(registry, reg, "decode", m, value), ({ exit, ...row }): Snapshot.Member => {
    if (exit !== undefined && !Exit.isExit(exit)) return reject("InvalidExit")
    return Object.freeze({ ...row, mount: m.index, ...(exit !== undefined && { exit }) })
  })
}
type Data = Readonly<Record<string, unknown>>
export interface WireFrame extends WireFrameShape {
  readonly work: Readonly<Record<string, { readonly token: string; readonly single?: StoredMember }>>
  readonly delegations: Bindings
}
function stateSchema(ref: object) {
  if (!Schema.isSchema(ref)) return reject("StateSchemaRequired")
  return ref
}
function encodeData(reg: Registration, data: Snapshot.Data) {
  return Effect.gen(function* () {
    const all: Record<string, unknown> = Object.create(null)
    for (const [index, value] of Object.entries(data)) {
      const node = reg.program.nodes[Number(index)]!
      all[node.id] = yield* convert(reg, "encode", stateSchema(node.ref), value)
    }
    return all
  })
}
function decodeData(reg: Registration, stored: Data) {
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
function result(reg: Registration, mode: Mode, status: Snapshot.Status, value: unknown) {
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
  registry: Registry,
  reg: Registration,
  instance: string,
  seq: number,
  wire: WireFrame,
  members: Iterable<MemberPut>,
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
      const m = mount(reg, row.mountId)
      const item = yield* decodeMember(registry, reg, m, parse<StoredMember>(row.memberJson))
      if (item.key === undefined || JSON.stringify(item.key) !== row.memberKey || !work[m.index])
        return reject("InvalidMemberKey")
      if (Object.hasOwn(work[m.index]!.rows, Snapshot.slot(item.key))) return reject("DuplicateMember")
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
    return remember(frame, aliases)
  })
}

type Event = Registration["program"]["chart"]["accepts"][number]

export function eventOf(events: readonly Event[], address: string): Schema.Constraint {
  const e = defined(
    events.find((e) => eventName(e) === address),
    "UnknownEvent",
  )
  return "prefix" in e ? e.schema : e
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

export function encodePacket(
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

export function unpackPacket(
  registry: Registry,
  reg: Registration,
  frame: Snapshot.Frame,
  msg: Message,
): Effect.Effect<Stimulus | undefined, Schema.SchemaError> {
  return Effect.gen(function* () {
    const h = yield* Schema.decodeEffect(Delivery.Header)(msg.header)
    const current = Migration.resolve(frame, h, aliasesOf(frame))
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

type ProviderImage = WireSnapshotPayload["providers"][number]
export function encodeProviderLedger(reg: Registration, p: Protocol.Provider) {
  return encodeLedger(p).pipe(Effect.provideContext(reg.context))
}
export function decodeProviderLedger(registry: Registry, row: ProviderImage) {
  return Effect.suspend(() => {
    const { reg, who, m } = locateProvider(registry, row.providerId)
    return decodeLedger(who, m, row.ledgerJson).pipe(Effect.provideContext(reg.context))
  })
}

export const slot = (row: MemberRemoval) => json([row.mountId, row.memberKey])
export function encodeWireSnapshot(reg: Registration, frame: Snapshot.Frame, registry?: Registry) {
  return Effect.gen(function* () {
    const codecs = local(reg, registry)
    const providers = yield* Effect.forEach(Object.values(frame.facets.providers), (p) =>
      Effect.map(encodeProviderLedger(reg, p), (ledgerJson) => ({
        providerId: p.id,
        revision: frame.seq,
        ledgerJson,
      })),
    )
    const versions = Object.fromEntries(providers.map((p) => [p.providerId, p.revision]))
    const headJson = json(yield* encodeFrame(codecs, reg, frame, versions))
    const members: MemberPut[] = []
    for (const row of Object.values(frame.work))
      for (const m of Object.values(row.rows)) {
        if (m.key !== undefined)
          members.push({
            mountId: reg.program.mounts[m.mount]!.id,
            memberKey: json(m.key),
            memberJson: json(yield* encodeMember(codecs, reg, m)),
          })
      }
    return { seq: frame.seq, headJson, members, providers } satisfies WireSnapshotPayload
  })
}

export function decodeWireSnapshot(
  reg: Registration,
  instanceId: string,
  payload: WireSnapshotPayload,
  registry?: Registry,
) {
  return Effect.gen(function* () {
    const codecs = local(reg, registry)
    const providers: Record<string, Protocol.Provider> = Object.create(null)
    for (const row of payload.providers) {
      if (Object.hasOwn(providers, row.providerId)) return reject("DuplicateProvider")
      providers[row.providerId] = yield* decodeProviderLedger(codecs, row)
    }
    const frame = yield* decodeFrame(
      codecs,
      reg,
      instanceId,
      payload.seq,
      parse(payload.headJson),
      payload.members,
      Object.freeze(providers),
    )
    yield* validate(codecs, reg, frame)
    return frame
  })
}

export function withKeys<A>(registry: Registry, reg: Registration, run: (policy: Protocol.Options) => A) {
  return withKeyIdentity(
    (provider) => (provider ? locateProvider(registry, provider).reg.context : reg.context),
    run,
  )
}
export function validate(registry: Registry, reg: Registration, frame: Snapshot.Frame) {
  return withKeys(registry, reg, (policy) =>
    Migration.validate(reg.program, frame, aliasesOf(frame), policy),
  )
}

export interface Reverse {
  readonly fields: readonly FieldCodec.Difference[]
  readonly removed: readonly MemberRemoval[]
  /** The members that the step removed. */
  readonly replaced: readonly MemberPut[]
  /** The old values of the members that it changed. */
  readonly changed: readonly (MemberRemoval & { readonly fields: readonly FieldCodec.Difference[] })[]
}
/** Record old values only. No previous snapshot goes in the diary. */
export function computeReverse(
  previous: WireSnapshotPayload | undefined,
  next: WireSnapshotPayload,
): Reverse {
  if (!previous) return { fields: [], removed: [], replaced: [], changed: [] }
  const removed: MemberRemoval[] = []
  const changed: Reverse["changed"][number][] = []
  const before = new Map(previous.members.map((row) => [slot(row), row]))
  for (const row of next.members) {
    const { mountId, memberKey, memberJson } = row
    const earlier = before.get(slot(row))
    before.delete(slot(row))
    if (!earlier) removed.push({ mountId, memberKey })
    else if (earlier.memberJson !== memberJson) {
      const fields = FieldCodec.differences(parse(earlier.memberJson), parse(memberJson))
      changed.push({ mountId, memberKey, fields })
    }
  }
  const fields = FieldCodec.differences(parse(previous.headJson), parse(next.headJson))
  return { fields, removed, replaced: [...before.values()], changed }
}

/** Only the new working image is changed. A subscriber can keep a prior
 * encoded frame while the history reader continues past it. The ledgers do
 * not rewind. The store has them for each step. */
export function rewindFrame(current: WireSnapshotPayload, reverse: Reverse): WireSnapshotPayload {
  const { fields, removed, replaced, changed } = reverse
  if (![fields, removed, replaced, changed].every(Array.isArray)) return reject("InvalidHistory")
  function revert(source: string, differences: Reverse["fields"], document: FieldCodec.Document) {
    const wire = parse<unknown>(source)
    FieldCodec.revert(wire, differences, document)
    return json(wire)
  }
  const members = new Map(current.members.map((row) => [slot(row), row]))
  for (const row of removed) if (!members.delete(slot(row))) return reject("InvalidHistoryMember")
  for (const { mountId, memberKey, fields } of changed) {
    const id = slot({ mountId, memberKey })
    const { memberJson } = defined(members.get(id), "InvalidHistoryMember")
    members.set(id, { mountId, memberKey, memberJson: revert(memberJson, fields, "member") })
  }
  for (const row of replaced) members.set(slot(row), row)
  return {
    seq: current.seq - 1,
    headJson: revert(current.headJson, fields, "head"),
    members: [...members.values()],
    providers: current.providers,
  }
}
