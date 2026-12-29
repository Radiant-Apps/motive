import { Cause, Context, Effect, Exit, Option, Schema } from "effect"
import { Migration, Statechart } from "@radiantops/motive"
import {
  compile,
  Delivery,
  Engine,
  Inspection,
  evidence,
  ResourceProtocol as Resource,
  Snapshot,
  type Declaration,
  type Intent,
  type Mount,
  type Program,
} from "@radiantops/motive/driver"
import { withOriginal } from "@radiantops/motive/internal"
import { eventOf, providerAddress, useKey } from "./BrowserCodec.js"
import type { MemberPut } from "./StorageContract.js"
import {
  BrowserWireVersion,
  type ClientWireMessage,
  type WorkerWireMessage,
  type WireChangeFrame,
  type WireFrameShape,
  type WireLedgerPayload,
  type WireSendReply,
  type WireSnapshotPayload,
} from "./WireContract.js"
import {
  Addresses,
  aliasesOf,
  claim,
  codec,
  convert,
  decodeProviderLedger,
  restoreProvider,
  encodeProviderLedger,
  type Mode,
  path,
  remember,
  withKeys,
} from "./SnapshotCodec.js"

const str = Schema.String
const id = Schema.NonEmptyString
const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const optional = Schema.optionalKey
const list = Schema.Array
const target = { chartName: str, instanceId: str }
const who = Schema.Struct(target)
const cursor = Schema.Struct({ seq: positive })
const page = { limit: optional(Schema.Int) }
const steps = { fromSeq: optional(Schema.Int), ...page }
const millis = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(-8640000000000000),
  Schema.isLessThanOrEqualTo(8640000000000000),
)
const after = { after: optional(Schema.Tuple([millis, str])), ...page }
const request = Schema.Union([
  Schema.Struct({ op: Schema.Literal("Start"), ...target, input: optional(Engine.StartInput) }),
  Schema.Struct({
    op: Schema.Literal("Send"),
    ...target,
    event: Schema.Unknown,
    messageId: optional(str),
    primaryKeyHeader: optional(str),
    discard: optional(Schema.Boolean),
  }),
  Schema.Struct({ op: Schema.Literals(["Snapshot", "ResourceLedger", "Interrupt"]), ...target }),
  Schema.Struct({ op: Schema.Literal("Timeline"), ...target, options: optional(Schema.Struct(steps)) }),
  Schema.Struct({
    op: Schema.Literal("RedriveOutbox"),
    ...target,
    rowIds: optional(Schema.NonEmptyArray(id).check(Schema.isUnique())),
  }),
  Schema.Struct({ op: Schema.Literal("ListParked"), chartName: str }),
  Schema.Struct({ op: Schema.Literals(["RedriveParked", "InterruptParked"]), request: Engine.ParkRequest }),
  Schema.Struct({ op: Schema.Literal("Disposition"), target: who, requestId: id }),
  Schema.Struct({ op: Schema.Literal("Incident"), target: who, incidentId: id }),
  Schema.Struct({ op: Schema.Literals(["InspectHeadCheckpoint", "InspectMembers"]), target: who }),
  Schema.Struct({ op: Schema.Literal("InspectSteps"), target: who, ...steps, toSeq: optional(Schema.Int) }),
  Schema.Struct({
    op: Schema.Literal("InspectOutboxPending"),
    target: who,
    after: optional(Schema.Tuple([Schema.Int, Schema.Int])),
    ...page,
  }),
  Schema.Struct({
    op: Schema.Literal("InspectInstancesByStatus"),
    chartName: str,
    status: Inspection.Status,
    ...after,
  }),
  Schema.Struct({ op: Schema.Literal("InspectParkJournal"), target: who, ...after }),
])
const stream = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("Changes"),
    ...target,
    after: optional(Schema.Struct({ seq: Schema.Int })),
  }),
  Schema.Struct({ op: Schema.Literal("ObserveLedger"), ...target }),
])
const version = Schema.Literal(BrowserWireVersion)
const header = { __motiveBrowser: version, generation: id }
const hello = Schema.Struct({
  __motiveBrowser: Schema.Finite,
  kind: Schema.Literal("Hello"),
  clientId: id,
  lock: optional(id),
})
const greeting = Schema.Struct({
  __motiveBrowser: Schema.Finite,
  kind: Schema.Literal("Greeting"),
  versions: list(Schema.Finite),
  status: id,
  lock: optional(id),
  reason: optional(id),
})
const client = Schema.Union([
  hello,
  Schema.Struct({ ...header, kind: Schema.Literal("Request"), requestId: id, op: request }),
  Schema.Struct({ ...header, kind: Schema.Literal("StreamOpen"), streamId: id, op: stream }),
  Schema.Struct({ ...header, kind: Schema.Literal("StreamClose"), streamId: id }),
  Schema.Struct({ ...header, kind: Schema.Literal("RetireAck") }),
  Schema.Struct({ ...header, kind: Schema.Literal("Heartbeat"), visible: Schema.Boolean }),
])
const worker = Schema.Union([
  greeting,
  Schema.Struct({
    ...header,
    kind: Schema.Literal("Welcome"),
    charts: list(id),
    storeId: id,
  }),
  Schema.Struct({
    ...header,
    kind: Schema.Literal("Response"),
    requestId: id,
    ok: Schema.Literal(true),
    value: Schema.Unknown,
  }),
  Schema.Struct({
    ...header,
    kind: Schema.Literal("Response"),
    requestId: id,
    ok: Schema.Literal(false),
    error: Schema.Unknown,
  }),
  Schema.Struct({ ...header, kind: Schema.Literal("StreamFrame"), streamId: id, frame: Schema.Unknown }),
  Schema.Struct({
    ...header,
    kind: Schema.Literal("StreamEnd"),
    streamId: id,
    error: optional(Schema.Unknown),
    streamLimit: optional(Schema.Literal(true)),
  }),
  Schema.Struct({ ...header, kind: Schema.Literal("Retiring") }),
  Schema.Struct({ ...header, kind: Schema.Literal("HeartbeatAck") }),
])

type Parsed<A> =
  | { readonly _tag: "Ignore" }
  | { readonly _tag: "Malformed"; readonly reason: string }
  | { readonly _tag: "Valid"; readonly message: A }
/** Releases of one wire version can differ. Ignore fields and kinds that only
 * the other release knows, and any other version except to say hello. */
function parser<A>(schema: Schema.ConstraintDecoder<A>, permanent: string, kinds: readonly string[]) {
  const decode = Schema.decodeUnknownOption(schema)
  return (raw: unknown): Parsed<A> => {
    if (typeof raw !== "object" || raw === null || !Object.hasOwn(raw, "__motiveBrowser"))
      return { _tag: "Ignore" }
    const message = decode(raw)
    if (Option.isSome(message)) return { _tag: "Valid", message: message.value }
    const { __motiveBrowser: spoken, kind } = raw as { __motiveBrowser: unknown; kind?: unknown }
    const known =
      kind === permanent ||
      (spoken === BrowserWireVersion && typeof kind === "string" && kinds.includes(kind))
    return known ? { _tag: "Malformed", reason: "Malformed Motive browser message" } : { _tag: "Ignore" }
  }
}
export const parseClientWireMessage = parser<ClientWireMessage>(client, "Hello", [
  "Request",
  "StreamOpen",
  "StreamClose",
  "RetireAck",
  "Heartbeat",
])
export const parseWorkerWireMessage = parser<WorkerWireMessage>(worker, "Greeting", [
  "Welcome",
  "Response",
  "StreamFrame",
  "StreamEnd",
  "Retiring",
  "HeartbeatAck",
])

// The JSON schema is an allowlist. In particular a TaggedError's stack and
// additional application fields must never be handed to structured clone.
const faultCodec = Schema.toCodecJson(Engine.Fault)
export const encodeWireFault = Schema.encodeSync(faultCodec)
const readFault = Schema.decodeUnknownOption(faultCodec)
export function protocolFailure(reason: string, generation?: string) {
  return new Engine.GenerationProtocolFailure({ reason, ...(generation && { generation }) })
}
export function decodeWireFault(raw: unknown, generation?: string): Engine.Fault {
  const parsed = readFault(raw)
  return Option.isSome(parsed) ? parsed.value : protocolFailure("Malformed worker failure", generation)
}
export function decodeWireFaultFor<E extends Engine.Fault>(
  schema: Schema.Constraint & { readonly Type: E },
  raw: unknown,
  generation?: string,
): E | Engine.GenerationProtocolFailure {
  const fault = decodeWireFault(raw, generation)
  return Schema.is(schema)(fault)
    ? fault
    : protocolFailure("Unexpected worker failure for this operation", generation)
}

const memberRow = Schema.Struct({ mountId: id, memberKey: str, memberJson: str })

const position = Schema.Struct({ chart: id, instance: id, seq: positive })
const payload = Schema.Struct({
  seq: positive,
  headJson: id,
  members: list(memberRow),
  providers: list(Schema.Struct({ providerId: id, revision: natural, ledgerJson: id })),
})
const trace = list(
  Schema.Struct({
    index: natural,
    trigger: str,
    exits: list(natural),
    entries: list(natural),
    winners: list(Schema.Struct({ source: natural, position: natural, branch: optional(natural) })),
  }),
)
const family = list(
  Schema.Struct({
    _tag: Schema.Literals(["Added", "Removed", "Settled", "Restarted"]),
    mount: natural,
    key: str,
    ref: id,
  }),
)
const origin = { ancestry: list(who), microstep: natural }
const memberRef = { mountId: id, ref: id, key: optional(str), member: optional(Schema.Unknown) }
const operation = {
  provider: id,
  owner: id,
  profile: Schema.Unknown,
  path,
  grant: Schema.Struct({ id, arming: id, attempt: positive }),
  key: Schema.Unknown,
}
const intent = Schema.Union([
  Schema.Struct({ _tag: Schema.Literals(["Start", "Stop"]), ...memberRef }),
  Schema.TaggedStruct("Send", { ...memberRef, address: id, event: Schema.Unknown }),
  Schema.TaggedStruct("Emit", {
    address: id,
    event: Schema.Unknown,
    origin: Schema.Union([
      Schema.Struct({
        ...origin,
        phase: Schema.Literals(["entry", "exit", "transition", "history"]),
        statePath: str,
      }),
      Schema.Struct({
        ...origin,
        phase: Schema.Literal("activity"),
        address: Schema.Struct({ statePath: str, occurrence: id, key: optional(str) }),
        subject: Schema.Struct({ ref: id, attempt: positive, epoch: positive, delivery: positive }),
        ordinal: positive,
      }),
    ]),
  }),
  Schema.TaggedStruct("Wake", {
    target: Schema.Struct({ ...target, ref: id, attempt: positive, mount: natural, key: optional(str) }),
    refusal: optional(Schema.Literals(["Closed", "ExceedsCapacity"])),
  }),
  Schema.TaggedStruct("Expiry", {
    provider: id,
    retention: Schema.Struct({
      keyId: str,
      key: Schema.Unknown,
      generation: id,
      deadline: optional(Schema.Finite),
      detached: Schema.Boolean,
    }),
  }),
  Schema.TaggedStruct("Release", {
    operation: Schema.Struct({
      ...operation,
      permits: positive,
      serviceClass: optional(str),
      disposition: Schema.Literals(["Succeeded", "Failed", "Interrupted", "Cancelled", "Superseded"]),
    }),
  }),
  Schema.TaggedStruct("Settle", {
    operation: Schema.Struct({
      ...operation,
      _tag: Schema.Literals(["Consume", "Publish", "Acknowledge", "Expire"]),
      order: positive,
      keyId: optional(str),
      evidence: optional(Schema.Unknown),
    }),
  }),
])
export type WireIntent = typeof intent.Type
const reply = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["NotStarted", "Refused"]) }),
  Schema.Struct({ kind: Schema.Literal("Receipt"), receipt: Engine.CommandReceipt }),
  Schema.Struct({
    kind: Schema.Literal("Step"),
    position,
    meta: Schema.Struct({ instanceId: id, seq: positive, receivedAt: Schema.Finite, messageId: str }),
    outcome: Schema.Literals(["Handled", "Refused", "Stale", "Duplicate", "Gap", "AlreadyTerminal"]),
    committed: Schema.Boolean,
    microsteps: natural,
    trace,
    family,
    plan: optional(list(intent)),
    delegated: optional(list(Schema.Struct({ providerId: id, mount: natural, ledgerJson: id }))),
    snapshot: payload,
  }),
])
const provenance = Schema.Union([
  Schema.TaggedStruct("ExternalAdmission", { admissionId: str }),
  Schema.TaggedStruct("CommittedIntent", { owner: who, seq: positive, actionIndex: natural }),
])
const rows = list(
  Schema.Struct({
    seq: positive,
    occurredAt: Schema.Finite,
    event: Schema.Unknown,
    provenance,
    snapshot: cursor,
    trace,
    rules: optional(Schema.NullOr(str)),
  }),
)
export const isWireSnapshotPayload: (raw: unknown) => raw is WireSnapshotPayload = Schema.is(payload)
export const isWireLedgerPayload: (raw: unknown) => raw is WireLedgerPayload = Schema.is(
  Schema.Struct({ revision: natural, snapshot: payload }),
)
export const isWireSendReply: (raw: unknown) => raw is WireSendReply = Schema.is(reply)
export const isWireChangeFrame: (raw: unknown) => raw is WireChangeFrame = Schema.is(
  Schema.Struct({ cursor, snapshot: payload }),
)
export const isStartAck: (raw: unknown) => raw is Engine.StartAck = Schema.is(
  Schema.Struct({ position, outcome: Schema.Literals(["Started", "AlreadyStarted"]) }),
)
export const isTimeline: (raw: unknown) => raw is Engine.Timeline = Schema.is(
  Schema.Struct({ entries: rows, next: optional(positive) }),
)
export const isIncident = Schema.is(Engine.Incident)
export const isDisposition = Schema.is(Engine.Disposition)

// Only stable ids cross the port. Rebind them to this tab's compiled program
// and run the same work, authority and terminal checks as a restored checkpoint.
const dictionary = <S extends Schema.Top>(value: S) => Schema.Record(str, value)
const binding = dictionary(
  Schema.Struct({
    provider: id,
    scope: optional(Schema.Unknown),
    foreign: optional(Schema.Struct({ ...target, mount: natural })),
  }),
)
const data = dictionary(Schema.Unknown)
const head = Schema.Struct({
  version: Schema.Literal(1),
  aliases: optional(Addresses),
  providers: dictionary(natural),
  status: Schema.Literals(["Running", "Done", "Error", "Escalated", "Interrupted", "Cancelled"]),
  result: optional(Schema.Unknown),
  states: data,
  history: dictionary(data),
  work: dictionary(Schema.Struct({ token: str, single: optional(Schema.Unknown) })),
  ancestors: list(who),
  delegations: binding,
  depth: natural,
})
const journal = Schema.Struct({
  policy: str,
  version: str,
  firstFailure: Schema.Unknown,
  evaluations: list(Schema.Struct({ at: Schema.Finite, error: Schema.Unknown })),
  deadline: Schema.Finite,
})
const memberSchema = Schema.Struct({
  revision: positive,
  microstep: natural,
  ordinal: natural,
  key: optional(str),
  ref: id,
  attempt: positive,
  input: Schema.Unknown,
  status: Schema.Literals(["Running", "Waiting", "Retrying", "Publishing", "Settled"]),
  exit: optional(Schema.Unknown),
  retryInput: optional(Schema.Unknown),
  retryJournal: optional(journal),
  publicationRetry: optional(journal),
  confirmed: optional(list(str)),
  deadline: optional(Schema.Finite),
  delivery: optional(Delivery.Cursor),
  childThrough: optional(natural),
  depth: optional(natural),
  claims: optional(
    list(
      Schema.Struct({
        ...claim,
        provider: id,
        aliases: optional(list(path)),
        grant: Schema.Struct({ id, arming: id, attempt: positive }),
      }),
    ),
  ),
  bindings: optional(binding),
  refusal: optional(Schema.Unknown),
  publications: optional(
    list(Schema.Struct({ provider: id, path, key: Schema.Unknown, keyId: optional(str) })),
  ),
})
const readHead = Schema.decodeUnknownSync(head)
const readMember = Schema.decodeUnknownSync(memberSchema)

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new TypeError("Missing checkpoint declaration")
  return value
}
function states(program: Program, mode: Mode, values: Readonly<Record<string, unknown>>) {
  return Effect.gen(function* () {
    const result: Record<string, unknown> = Object.create(null)
    for (const [key, value] of Object.entries(values)) {
      const node = required(
        mode === "decode" ? program.nodes.find((n) => n.id === key) : program.nodes[Number(key)],
      )
      if (!Schema.isSchema(node.ref)) throw new TypeError("Invalid state")
      result[mode === "decode" ? node.index : node.id] = yield* convert(mode, node.ref, value)
    }
    return Object.freeze(result)
  })
}
function decodeStates(program: Program, values: Readonly<Record<string, unknown>>) {
  return Effect.map(states(program, "decode", values), (record) => {
    const output: Record<number, object> = Object.create(null)
    for (const [index, state] of Object.entries(record)) {
      if (!state || typeof state !== "object") throw new TypeError("Expected state instance")
      output[Number(index)] = state
    }
    return Object.freeze(output)
  })
}
function terminal(program: Program, mode: Mode, status: Snapshot.Status, value: unknown) {
  const spec = program.chart.spec
  if (status === "Done") return convert(mode, spec.output, value)
  if (status === "Error" || status === "Escalated")
    return convert(mode, Schema.Cause(codec(spec.error), Schema.Defect()), value)
  if (value !== undefined) throw new TypeError("Unexpected terminal result")
  return Effect.undefined
}
function bindings(mode: Mode, uses: Mount["uses"], fields: Snapshot.Facets["delegations"]) {
  return Effect.gen(function* () {
    const result: Record<string, Resource.Binding> = Object.create(null)
    for (const [key, item] of Object.entries(fields)) {
      const use = required(
        uses.find((u) => JSON.stringify([u.source.tag, u.slot ?? null, u.direction]) === key),
      )
      result[key] = Object.freeze({
        ...item,
        ...("scope" in item && { scope: yield* convert(mode, required(use.source.scope), item.scope) }),
      })
    }
    return Object.freeze(result)
  })
}
type StoredMember = Omit<Snapshot.Member, "mount" | "exit"> & { readonly exit?: unknown }
function member(mode: Mode, m: Mount, row: StoredMember) {
  return Effect.gen(function* () {
    const site = m.site
    if (site.kind === "Provider") throw new TypeError("Unexpected provider member")
    const success = site.kind === "Child" ? site.spec.output : (m.successPlan?.durable ?? Schema.Void)
    const failure = site.kind === "Child" ? site.spec.error : (m.failure ?? Schema.Never)
    const retry = (record: Snapshot.RetryJournal) =>
      Effect.gen(function* () {
        const evaluations = yield* Effect.forEach(record.evaluations, ({ at, error }) =>
          Effect.map(convert(mode, failure, error), (error) => Object.freeze({ at, error })),
        )
        return Object.freeze({
          ...record,
          firstFailure: yield* convert(mode, failure, record.firstFailure),
          evaluations: Object.freeze(evaluations),
        })
      })
    const keys = <A extends Resource.Claim | Resource.Output>(items: readonly A[]) =>
      Effect.forEach(items, (item) => {
        const use = required(
          m.uses.find(
            (u) =>
              row.bindings?.[JSON.stringify([u.source.tag, u.slot ?? null, u.direction])]?.provider ===
              item.provider,
          ),
        )
        return Effect.map(convert(mode, use.source.spec.key, item.key), (key) =>
          Object.freeze({ ...item, key }),
        )
      })
    const { exit, ...fields } = row
    return Object.freeze({
      ...fields,
      input: yield* convert(mode, m.inputPlan?.durable ?? site.spec.input, row.input),
      ...(m.declaration.retry && {
        retryInput: yield* convert(mode, m.declaration.retry.spec.input, row.retryInput),
      }),
      ...(row.claims && { claims: Object.freeze(yield* keys(row.claims)) }),
      ...(row.publications && { publications: Object.freeze(yield* keys(row.publications)) }),
      ...(row.bindings && { bindings: yield* bindings(mode, m.uses, row.bindings) }),
      ...(row.retryJournal && { retryJournal: yield* retry(row.retryJournal) }),
      ...(row.publicationRetry && { publicationRetry: yield* retry(row.publicationRetry) }),
      ...(row.refusal !== undefined &&
        site.kind === "Activity" && { refusal: yield* convert(mode, failure, row.refusal) }),
      ...(exit !== undefined && {
        exit: yield* convert(mode, Schema.Exit(codec(success), codec(failure), Schema.Defect()), exit),
      }),
    })
  })
}
function decodeMember(m: Mount, value: unknown) {
  return Effect.map(member("decode", m, readMember(value)), ({ exit, ...fields }): Snapshot.Member => {
    if (exit !== undefined && !Exit.isExit(exit)) throw new TypeError("Invalid member exit")
    return Object.freeze({ ...fields, mount: m.index, ...(exit !== undefined && { exit }) })
  })
}
function decodeProviders(program: Program, instanceId: string, rows: WireSnapshotPayload["providers"]) {
  return Effect.gen(function* () {
    const result: Record<string, Resource.Provider> = Object.create(null)
    const owner = { chartName: program.chart.name, instanceId }
    for (const { providerId, ledgerJson } of rows) {
      const m = required(
        program.mounts.find(
          (m) => m.site.kind === "Provider" && Resource.providerId(owner, m) === providerId,
        ),
      )
      if (m.site.kind !== "Provider" || result[providerId]) throw new TypeError("Invalid provider")
      result[providerId] = yield* decodeProviderLedger(owner, m, ledgerJson)
    }
    return Object.freeze(result)
  })
}

const emptyContext = Context.makeUnsafe<object>(new Map())
type Step = Extract<WireSendReply, { kind: "Step" }>

function decodeIntent(
  frame: Snapshot.Frame,
  book: Resource.LedgerTable,
  item: WireIntent,
): Effect.Effect<Intent, Schema.SchemaError, object> {
  const { program } = frame
  return Effect.gen(function* () {
    const { _tag } = item
    switch (_tag) {
      case "Start":
      case "Stop":
      case "Send": {
        const m = required(program.mounts.find((m) => m.id === item.mountId))
        const member =
          item.member === undefined
            ? required(Snapshot.member(frame, m.index, item.key))
            : yield* decodeMember(m, item.member)
        if (member.ref !== item.ref || member.key !== item.key) throw new TypeError("Wrong plan member")
        if (_tag !== "Send") return { _tag, member }
        if (m.site.kind !== "Child") throw new TypeError("Invalid child send")
        const schema = eventOf(m.site.spec.accepts ?? [], item.address)
        const event = yield* convert("decode", schema, item.event)
        return { _tag, member, address: item.address, event }
      }
      case "Emit": {
        const schema = eventOf(program.chart.published, item.address)
        return { ...item, event: yield* convert("decode", schema, item.event) }
      }
      case "Wake":
        return item
      case "Expiry": {
        const provider = required(book[item.provider])
        const key = yield* convert("decode", provider.resource.spec.key, item.retention.key)
        return { _tag, provider, retention: { ...item.retention, key } }
      }
      case "Release":
      case "Settle": {
        const provider = required(book[item.operation.provider])
        const { resource } = provider
        const key = yield* convert("decode", resource.spec.key, item.operation.key)
        const profile = yield* convert("decode", resource.spec.profile, item.operation.profile)
        if (_tag === "Release") {
          const { disposition, ...fields } = item.operation
          return { _tag, provider, acquisition: { ...fields, key, profile }, disposition }
        }
        const op = item.operation
        const evidence =
          op._tag === "Acknowledge"
            ? { evidence: yield* convert("decode", required(resource.evidence), op.evidence) }
            : {}
        return { _tag, provider, operation: { ...op, key, profile, ...evidence } }
      }
    }
  })
}

/** Resolve live members against this exact commit. Stopped members and
 * delegated providers can be absent from the local snapshot. */
export function decodeWirePlan(
  frame: Snapshot.Frame,
  step: Pick<Step, "plan" | "delegated">,
  context: Context.Context<object> = emptyContext,
) {
  return Effect.gen(function* () {
    // Early v1 workers omitted the plan. Only a chart without work or
    // outward events proves that the missing plan was empty.
    if (!step.plan && (frame.program.mounts.length || frame.program.chart.published.length))
      throw new TypeError("Missing decision plan")
    const { providers, delegations } = frame.facets
    const book: Record<string, Resource.Provider> = Object.assign(Object.create(null), providers)
    for (const { providerId, mount, ledgerJson } of step.delegated ?? []) {
      if (book[providerId]) throw new TypeError("Duplicate plan provider")
      const use = required(
        frame.program.requirements.find((u) => delegations[useKey(u)]?.provider === providerId),
      )
      const [, chartName, instanceId] = providerAddress(providerId)
      book[providerId] = yield* restoreProvider(
        { chartName, instanceId },
        providerId,
        mount,
        use.source,
        ledgerJson,
      )
    }
    const plan = yield* Effect.forEach(step.plan ?? [], (item) => decodeIntent(frame, book, item))
    return { plan: Object.freeze(plan), book: Object.freeze(book) }
  }).pipe(
    Effect.provideContext(context),
    Effect.catchCause((cause) =>
      incompatible(frame.chartName, frame.instanceId, frame.seq, "Reply", "Plan", cause),
    ),
  )
}

function incompatible(
  chartName: string,
  instanceId: string,
  seq: number,
  phase: "Read" | "Reply",
  artifact: "Plan" | "Snapshot",
  cause: Cause.Cause<Schema.SchemaError>,
): Effect.Effect<never, Engine.CheckpointIncompatible> {
  if (Cause.hasInterruptsOnly(cause))
    return Effect.failCause(Cause.fromReasons<never>(cause.reasons.filter(Cause.isInterruptReason)))
  return Effect.fail(
    withOriginal(
      new Engine.CheckpointIncompatible({
        chartName,
        instanceId,
        seq,
        phase,
        artifact,
        evidence: evidence(cause),
      }),
      cause,
    ),
  )
}

export interface SnapshotOptions {
  readonly context?: Context.Context<object>
  readonly phase?: "Read" | "Reply"
}
export function decodeWireSnapshot(
  chartOrProgram: Declaration | Program,
  instanceId: string,
  wire: WireSnapshotPayload,
  options: SnapshotOptions = {},
): Effect.Effect<Snapshot.Frame, Engine.CheckpointIncompatible> {
  const chart = Statechart.isStatechart(chartOrProgram) ? chartOrProgram : chartOrProgram.chart
  return Effect.gen(function* () {
    const program = Statechart.isStatechart(chartOrProgram) ? compile(chartOrProgram) : chartOrProgram
    if (!isWireSnapshotPayload(wire)) throw new TypeError("Invalid snapshot envelope")
    const image = readHead(JSON.parse(wire.headJson))
    const values = yield* decodeStates(program, image.states)
    const active = Object.freeze(
      Object.keys(values)
        .map(Number)
        .sort((a, b) => a - b),
    )
    const history: Record<number, Snapshot.Data> = Object.create(null)
    for (const [id, record] of Object.entries(image.history)) {
      const node = required(program.nodes.find((n) => n.id === id))
      history[node.index] = yield* decodeStates(program, record)
    }
    const work: Record<number, { token: string; rows: Record<string, Snapshot.Member> }> =
      Object.create(null)
    for (const [id, cohort] of Object.entries(image.work)) {
      const m = required(program.mounts.find((m) => m.id === id))
      const rows: Record<string, Snapshot.Member> = Object.create(null)
      if (cohort.single !== undefined) rows[Snapshot.slot()] = yield* decodeMember(m, cohort.single)
      work[m.index] = { token: cohort.token, rows }
    }
    for (const row of wire.members) {
      const m = required(program.mounts.find((m) => m.id === row.mountId))
      const item = yield* decodeMember(m, JSON.parse(row.memberJson))
      const rows = required(work[m.index]).rows
      const slot = Snapshot.slot(item.key)
      if (item.key === undefined || JSON.stringify(item.key) !== row.memberKey || Object.hasOwn(rows, slot))
        throw new TypeError("Invalid member key")
      rows[slot] = item
    }
    for (const c of Object.values(work)) {
      Object.freeze(c.rows)
      Object.freeze(c)
    }
    const facets = Object.freeze({
      history: Object.freeze(history),
      work: Object.freeze(work),
      providers: yield* decodeProviders(program, instanceId, wire.providers),
      ancestors: Object.freeze(image.ancestors.map((a) => Object.freeze(a))),
      depth: image.depth,
      delegations: yield* bindings("decode", program.requirements, image.delegations),
    })
    const frame = new Snapshot.Frame(
      program,
      instanceId,
      wire.seq,
      active,
      values,
      facets,
      image.status,
      yield* terminal(program, "decode", image.status, image.result),
    )
    yield* withKeys(
      () => options.context ?? emptyContext,
      (policy) => Migration.validate(program, frame, image.aliases, policy),
    )
    return remember(frame, image.aliases)
  }).pipe(
    Effect.provideContext(options.context ?? emptyContext),
    Effect.catchCause((cause) =>
      incompatible(
        chart.name,
        instanceId,
        Number.isSafeInteger(wire?.seq) ? wire.seq : 0,
        options.phase ?? "Read",
        "Snapshot",
        cause,
      ),
    ),
  )
}

/** The inverse boundary is useful to worker adapters and in-process transports.
 * Keep family members and provider books separate from the checkpoint head. */
export function encodeWireSnapshot(
  frame: Snapshot.Frame,
  options: SnapshotOptions = {},
): Effect.Effect<WireSnapshotPayload, Schema.SchemaError> {
  return Effect.gen(function* () {
    const program = frame.program
    const history: Record<string, Readonly<Record<string, unknown>>> = Object.create(null)
    for (const [index, record] of Object.entries(frame.history))
      history[required(program.nodes[Number(index)]).id] = yield* states(program, "encode", record)
    const work: Record<string, WireFrameShape["work"][string]> = Object.create(null)
    const members: MemberPut[] = []
    for (const [index, cohort] of Object.entries(frame.work)) {
      const m = required(program.mounts[Number(index)])
      work[m.id] = { token: cohort.token }
      for (const { mount, ...row } of Object.values(cohort.rows)) {
        const item = yield* member("encode", required(program.mounts[mount]), row)
        if (row.key === undefined) work[m.id] = { token: cohort.token, single: item }
        else
          members.push({
            mountId: m.id,
            memberKey: JSON.stringify(row.key),
            memberJson: JSON.stringify(item),
          })
      }
    }
    const providers = yield* Effect.forEach(Object.values(frame.facets.providers), (p) =>
      Effect.map(encodeProviderLedger(p), (ledgerJson) => ({
        providerId: p.id,
        revision: frame.seq,
        ledgerJson,
      })),
    )
    const image: WireFrameShape = {
      version: 1,
      ...(aliasesOf(frame).length && { aliases: aliasesOf(frame) }),
      providers: Object.fromEntries(providers.map((p) => [p.providerId, p.revision])),
      status: frame._tag,
      result: yield* terminal(program, "encode", frame._tag, frame.result),
      states: yield* states(program, "encode", frame.data),
      history,
      work,
      ancestors: frame.facets.ancestors,
      depth: frame.facets.depth,
      delegations: yield* bindings("encode", program.requirements, frame.facets.delegations),
    }
    return { seq: frame.seq, headJson: JSON.stringify(image), members, providers }
  }).pipe(Effect.provideContext(options.context ?? emptyContext))
}
