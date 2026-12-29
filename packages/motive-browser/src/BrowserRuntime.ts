import {
  Cause,
  Clock,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  Option,
  PrimaryKey,
  Schedule,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from "effect"
import { Incident, Migration, Statechart } from "@radiantops/motive"
import {
  admitKey,
  admitRequest,
  deliveryGap,
  grantHolders,
  idle,
  inTimer,
  isClosing,
  isIdle,
  keyRefusal,
  keyMismatch,
  malformedEvent,
  malformedInput,
  newIncidentId,
  outbound,
  readAfterTimeout,
  viewFrames,
  retryDelay,
  outcomes,
  Registry as Registrations,
  report,
  reportChild,
  reportRefused,
  reportUnseen,
  stopped as stoppedAt,
  TreeUpgrade,
  unheard,
  unmade,
  Used,
  whileOpen,
  withOriginal,
  workPlace,
} from "@radiantops/motive/internal"
import * as AcceptedEvents from "./AcceptedEvents.js"
import type { WireIntent } from "./Protocol.js"
import * as BrowserMigration from "./BrowserMigration.js"
import { birthIdentity, isTerminal, stopsChild, Terminal, tree } from "./BrowserMigrationTree.js"
import { expiryId, aliasesOf, remember } from "./SnapshotCodec.js"
import {
  Engine,
  compile,
  Delivery,
  Snapshot,
  Kernel,
  Deadline,
  Identity,
  ActivityHost,
  ResourceProtocol as Protocol,
  evidence,
  isRegistration,
  outgoingMessage,
  readMessage,
  isView,
  projectView,
  ruleDigest,
  PrimaryKeyAssertionTypeId,
  type Activation,
  type Registration,
  type Decision,
  type StepMeta,
  type Intent,
  type Stimulus,
  type Declaration,
  type Host,
  type Mount,
} from "@radiantops/motive/driver"
import type {
  Grant,
  Target,
  BirthRow,
  DutyRow,
  DutyEnqueue,
  HeadRow,
  MigrationCommit,
  StepCommitInput,
  MemberPut,
  MemberRemoval,
  ProviderLedgerRow,
  PublicationObligationRow,
  ProviderObligationRow,
  ParkDispositionRow,
} from "./StorageContract.js"
import {
  deriveBrowserEventPrimaryKey,
  type WireChangeFrame,
  type WireSnapshotPayload,
  type WireLedgerPayload,
  type WireSendReply,
} from "./WireContract.js"
import {
  record,
  reject,
  defined,
  mount,
  parse,
  json,
  wireSafe,
  startInput,
  convert,
  encodeMember,
  encodeFrame,
  decodeWireSnapshot,
  decodeProviderLedger,
  encodeProviderLedger,
  computeReverse,
  rewindFrame,
  slot,
  locateProvider,
  providerAddress,
  bindings,
  useKey,
  inputSchema,
  chartExit,
  header,
  coordinate,
  eventOf,
  encodePacket as packet,
  unpackPacket,
  validate,
  type Message,
  type WireFrame,
  type Reverse,
  type StoredMember,
} from "./BrowserCodec.js"

export interface RuntimeOptions {
  /** Source releases supply old codecs without taking over live registration. */
  readonly migrationSources?: readonly Registration[]
  readonly generationId?: string
  /** Limit the wait for a unary View read's requested position. Defaults to 30 seconds. */
  readonly readAfterTimeoutMillis?: number
  readonly receiptTtlMs?: number
  readonly maximumDynamicOccurrencesPerInstance?: number
  readonly trace?: boolean
  readonly retention?: number
}
export type Call<A> = Effect.Effect<A, Engine.Fault>
export const keyOf = (who: Target) => JSON.stringify([who.chartName, who.instanceId])
export const whoOf = (who: Target): Target => ({ chartName: who.chartName, instanceId: who.instanceId })
export const position = (who: Target, seq: number) => ({
  chart: who.chartName,
  instance: who.instanceId,
  seq,
})
export function defect(who: Target, error: unknown, phase: Engine.StepDefect["phase"] = "Decision") {
  const law =
    typeof error === "object" && error !== null && "_tag" in error && typeof error._tag === "string"
      ? error._tag
      : undefined
  const original = Cause.isCause(error) ? error : Cause.die(error)
  return withOriginal(
    new Engine.StepDefect({ ...whoOf(who), phase, evidence: evidence(original), ...(law && { law }) }),
    original,
  )
}

function bound(
  value: unknown,
): value is Effect.Effect<
  unknown,
  object | string | number | boolean | bigint | symbol | null | undefined,
  object
> {
  return Effect.isEffect(value)
}
export function call(handler: (args: unknown) => unknown, args: unknown, context: Context.Context<object>) {
  return Effect.suspend(() => {
    const result = handler(args)
    if (!bound(result)) return Effect.succeed(result)
    return Effect.provideContext(result, context).pipe(Effect.orDie)
  })
}
export function handler(table: unknown, address: string) {
  let value = table
  for (const part of address.split("/")) value = record(value) ? value[part] : undefined
  return typeof value === "function" ? (args: unknown): unknown => value(args) : undefined
}
export class Registry extends Registrations {
  /** The step of each machine that the log has called unreadable. */
  readonly unreadable = new Map<string, number>()
  override with(reg: Registration) {
    return Object.assign(super.with(reg), { unreadable: new Map<string, number>() })
  }
  provider(id: string) {
    return locateProvider(this, id)
  }
}
export function valid(who: Target, root = false) {
  if (
    !Identity.valid(who.chartName, 139) ||
    !Identity.valid(who.instanceId, 255) ||
    (root && who.instanceId.startsWith("child-"))
  )
    throw new Engine.InvalidStatechartIdentity(whoOf(who))
}
/** Fail with one error of a failure. Only the log hears what was thrown beside it. */
function failWith<E>(who: Target, cause: Cause.Cause<unknown>, reason: Cause.Reason<unknown>, error: E) {
  const rest = Cause.fromReasons(cause.reasons.filter((other) => other !== reason))
  return Effect.andThen(reportUnseen(rest, outcomes.unseen, whoOf(who)), Effect.fail(error))
}
/** Recover only a declared error class. Defects retain sanitized Cause evidence. */
export function protect<A, E, R>(
  who: Target,
  body: Effect.Effect<A, E, R>,
  phase: Engine.StorageError["phase"] = "BeforeCommit",
): Effect.Effect<A, Engine.Fault, R> {
  return Effect.catchCause(body, (cause) => {
    if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(Cause.interrupt())
    for (const r of cause.reasons) {
      if (Cause.isInterruptReason(r)) continue
      const value = Cause.isFailReason(r) ? r.error : r.defect
      const error = Engine.Fault.is(value) ? value : Cause.isDieReason(r) && keyRefusal(who, value)
      if (error) return failWith(who, cause, r, error)
    }
    return Effect.fail(defect(who, cause, phase === "Read" ? "Export" : "Decision"))
  })
}
/** Warn about work that goes on. A logger that throws must not stop it. */
function warning(at: object, ...message: readonly unknown[]) {
  return Effect.ignoreCause(Effect.logWarning(...message)).pipe(Effect.annotateLogs({ ...at }))
}
/** Warn about work that is tried again. An error that Motive made itself, for
 * example because the database is closed, has no original. Then log `detail`. */
function warn(error: unknown, message: string, at: object, detail: unknown) {
  return Effect.flatMap(report(error, message, at, "Warn"), (told) =>
    told ? Effect.void : warning(at, message, detail),
  )
}
export function operation<E extends Engine.Fault>(schema: Schema.Schema<E>) {
  const is = Schema.is(schema)
  return <A>(body: Call<A>) =>
    Effect.mapError(Effect.tapError(body, reportRefused), (e): E => {
      if (is(e)) return e
      throw e
    })
}

export function routes(reg: Registration, owner: Target): Snapshot.Facets["delegations"] {
  const result: Record<string, Protocol.Binding> = Object.create(null)
  const chosen = new Map<string, Protocol.Binding>()
  for (const requirement of reg.program.requirements) {
    const slot = requirement.slot
    const route = slot ? reg.ledger.destinations.get(slot) : undefined
    if (!slot || !route || requirement.reason !== "Unresolved") {
      const requirements = reg.program.requirements.map((r) => ({
        resource: r.source.tag,
        direction: r.direction,
        path: r.path,
        ...(r.slot && { slot: r.slot }),
        reason: r.reason,
        candidatePaths: r.candidatePaths,
      }))
      throw new Engine.ResourceRequirementsNotClosed({ ...owner, requirements })
    }
    let binding = chosen.get(slot)
    if (!binding) {
      const instanceId = Identity.id(typeof route.route === "function" ? route.route(owner) : route.route)
      const foreign = { chartName: route.program.chart.name, instanceId, mount: route.mount }
      if (foreign.chartName === owner.chartName && foreign.instanceId === owner.instanceId)
        return reject("SameRootResourceDestination")
      binding = { foreign, provider: Protocol.providerId(foreign, route.program.mounts[route.mount]!) }
      chosen.set(slot, binding)
    }
    result[useKey(requirement)] = binding
  }
  return Object.freeze(result)
}

class Need {
  constructor(
    readonly key: string,
    readonly evaluate: Effect.Effect<string | boolean, Schema.SchemaError>,
  ) {}
}
/** Kernel evaluation is synchronous. As in the memory host, suspend on the
 * first service-dependent answer and replay against the same locked inputs.
 * No provider I/O or Activity execution occurs in this boundary. */
export function evaluate<A>(
  registry: Registry,
  reg: Registration,
  root: Target,
  run: (policy: Protocol.Options) => A,
) {
  return Effect.gen(function* () {
    const answers = new Map<string, string | boolean>()
    let ordinal = 0
    const policy: Protocol.Options = {
      keyIdentity(source, value, provider) {
        if (Protocol.nativeKey(source)) return Protocol.canonical(value)
        const id = "key/" + ordinal++
        const stored = answers.get(id)
        if (typeof stored === "string") return stored
        const context = provider ? registry.provider(provider).reg.context : reg.context
        const codec = Schema.make<Schema.Codec<unknown, unknown, object, object>>(source.spec.key.ast)
        throw new Need(
          id,
          Schema.encodeUnknownEffect(codec)(value).pipe(
            Effect.provideContext(context),
            Effect.map(Protocol.canonical),
          ),
        )
      },
      authorize(p, claimant, use, binding, claim) {
        const target = binding.foreign
        if (!target) return false
        const { reg: owner, source, m } = registry.provider(binding.provider)
        if (
          source !== use.source ||
          Protocol.providerId(target, m) !== binding.provider ||
          (p && (p.id !== binding.provider || p.mount !== m.index))
        )
          return false
        const fn = handler(owner.ledger.authorized.get(m.index), claim ? "input" : "output")
        if (!fn) return false
        const id = JSON.stringify([
          binding.provider,
          claimant.ref,
          claimant.attempt,
          use.direction,
          claim?.id,
        ])
        const answer = answers.get(id)
        if (typeof answer === "boolean") return answer
        const args = Object.freeze({
          provider: target,
          consumerRoot: root,
          claimant,
          ...(claim && {
            key: claim.key,
            permits: claim.permits,
            ...(claim.serviceClass !== undefined && { serviceClass: claim.serviceClass }),
          }),
        })
        throw new Need(
          id,
          call(fn, args, owner.context).pipe(
            Effect.map((value) =>
              typeof value === "boolean" ? value : reject("ResourcePolicyMustReturnBoolean"),
            ),
          ),
        )
      },
    }
    const propose = () => {
      ordinal = 0
      try {
        return { value: run(policy) }
      } catch (error) {
        if (!(error instanceof Need)) throw error
        return { request: error }
      }
    }
    while (true) {
      const result = propose()
      if (!result.request) return result.value
      answers.set(result.request.key, yield* result.request.evaluate)
    }
  })
}

function timer(
  act: Activation,
  tag: string,
  args: Deadline.TimerArgs,
  clock: "relative" | "absolute",
  provenance: Engine.Provenance,
) {
  const f: unknown = defined(act.handlers.timers?.[tag], "MissingTimerBinding")
  const resolve =
    typeof f === "function"
      ? call((arg: unknown) => f(arg), { ...args, provenance }, act.context)
      : Effect.succeed(f)
  return Effect.map(resolve, (when) => Deadline.resolve(args.meta.receivedAt, timerInput(when), clock))
}
export function stamp(registry: Registry, act: Activation, d: Decision, provenance: Engine.Provenance) {
  const who = { chartName: act.reg.program.chart.name, instanceId: d.meta.instanceId }
  return Effect.gen(function* () {
    const deadlines = new Map<string, number>()
    for (const item of d.plan) {
      if (item._tag === "Start" && item.member.status === "Running") {
        const m = act.reg.program.mounts[item.member.mount]!
        if (m.site.kind === "Child") registry.require(m.tag)
        if (m.site.kind === "Timer") {
          const args = Deadline.args(act.reg.program, item.member, d.meta)
          deadlines.set(
            item.member.ref,
            yield* timer(act, m.tag, args, m.site.clock, provenance).pipe(inTimer(who, m.tag, args)),
          )
        }
      }
      if (item._tag === "Expiry") {
        const { provider, retention } = item
        const t = defined(provider.resource.expiration, "MissingExpiration")
        const a = yield* registry.get(provider)
        const args = Deadline.expiration(a.reg.program, provider, retention, d.meta)
        deadlines.set(
          retention.generation,
          yield* timer(a, t.tag, args, t.clock, provenance).pipe(inTimer(who, t.tag, args)),
        )
      }
    }
    return Deadline.stamp(d, deadlines)
  })
}
interface ReplyPlan {
  readonly plan: WireIntent[]
  readonly delegated: { providerId: string; mount: number; ledgerJson: string }[]
}
export interface Domain {
  readonly reply?: ReplyPlan
  readonly registry: Registry
  readonly used: Used
  readonly act: Activation
  readonly owner: Target
  readonly epoch: number
  readonly store: DatabaseService
  readonly preparing: ReadonlyMap<string, ReadonlySet<string>>
  readonly options: Pick<Kernel.Options, "startId" | "trace" | "maximumDynamicOccurrencesPerInstance">
}
export function fold(
  domain: Domain,
  previous: Snapshot.Frame | undefined,
  stimulus: Kernel.Stimulus | undefined,
  input: unknown,
  facets: Pick<Snapshot.Facets, "ancestors" | "depth" | "delegations">,
  book: Protocol.LedgerTable,
  now: number,
  messageId: string,
  provenance: Engine.Provenance,
) {
  const { registry, act, owner, epoch } = domain
  const { reg } = act
  return evaluate(registry, reg, facets.ancestors[0] ?? owner, (policy) => {
    const options: Kernel.Options = {
      ...domain.options,
      ...policy,
      ...facets,
      book,
      ownerEpoch: epoch,
      beginOnArm: true,
      now,
      messageId,
      provenance,
      instanceId: owner.instanceId,
    }
    if (previous && stimulus) return Kernel.step(reg.program, previous, stimulus, options)
    if (stimulus?._tag === "Interrupt" || stimulus?._tag === "Cancel") {
      const snapshot = new Snapshot.Frame(
        reg.program,
        owner.instanceId,
        1,
        Object.freeze([]),
        Object.freeze({}),
        Snapshot.empty,
        stimulus._tag === "Cancel" ? "Cancelled" : "Interrupted",
      )
      return {
        outcome: "Handled",
        committed: true,
        snapshot,
        book,
        plan: [],
        trace: [],
        family: [],
        microsteps: 0,
        meta: { instanceId: owner.instanceId, seq: 1, receivedAt: now, messageId },
      } satisfies Decision
    }
    return Kernel.boot(reg.program, input, options)
  }).pipe(Effect.flatMap((d) => stamp(registry, act, d, provenance)))
}

type Release = Extract<Intent, { _tag: "Release" }>
type Settlement = Extract<Intent, { _tag: "Settle" }>
export type Operation =
  | Settlement["operation"]
  | (Release["acquisition"] & { readonly disposition: Release["disposition"] })
export type Task =
  | { readonly kind: "Abandon"; readonly operation: ReturnType<typeof Protocol.operation> }
  | {
      readonly kind: "Activity"
      readonly mountId: string
      readonly key?: string
      readonly ref: string
      readonly attempt: number
      readonly meta: StepMeta
    }
  | { readonly kind: "Birth" | "Cancel"; readonly target: Target }
  | { readonly kind: "Send"; readonly target: Target; readonly address: string; readonly event: unknown }
  | {
      readonly kind: "Emit"
      readonly address: string
      readonly event: unknown
      readonly origin: object
      readonly provenance: Engine.Provenance
    }
  | { readonly kind: "Deliver"; readonly target: Target; readonly message: Message }
  | {
      readonly kind: "Wake"
      readonly target: Protocol.Requester
      readonly refusal?: "Closed" | "ExceedsCapacity"
    }
  | {
      readonly kind: "Expiry"
      readonly target: Target
      readonly provider: string
      readonly key: unknown
      readonly generation: string
    }
  | {
      readonly kind: "Settlement"
      readonly provider: string
      readonly operation: Operation
      readonly confirmation?: Message
    }
export const workId = (member: Snapshot.Member) =>
  Identity.digest(json(["Run", member.ref, member.attempt, member.status]))
export const child = (name: string, m: Snapshot.Member) => ({
  chartName: name,
  instanceId: Identity.child(m),
})
type SavedTask = Task & { readonly sender?: Migration.Release }
const target = Schema.Struct({ chartName: Schema.String, instanceId: Schema.String })
const message = Schema.Struct({ header: Schema.toEncoded(Delivery.Header) })
const occurrence = {
  ref: Schema.NonEmptyString,
  attempt: Schema.Int.check(Schema.isGreaterThan(0)),
  key: Schema.optionalKey(Schema.String),
}
function saved<F extends Schema.Struct.Fields>(fields: F) {
  return Schema.is(Schema.Struct(fields))
}
// The structure this release relies on before a chart's own codecs take over.
const readable: Record<Task["kind"], (task: unknown) => boolean> = {
  Abandon: saved({
    operation: Schema.Struct({
      provider: Schema.String,
      grant: Schema.Struct({ arming: Schema.String }),
    }),
  }),
  Activity: saved({ mountId: Schema.String, ...occurrence }),
  Birth: saved({ target }),
  Cancel: saved({ target }),
  Send: saved({ target, address: Schema.String }),
  Emit: saved({ address: Schema.String }),
  Deliver: saved({ target, message }),
  Wake: saved({
    target: Schema.Struct({
      ...target.fields,
      mount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      ...occurrence,
    }),
    refusal: Schema.optionalKey(Schema.Literals(["Closed", "ExceedsCapacity"])),
  }),
  Expiry: saved({ target, provider: Schema.String, generation: Schema.String }),
  Settlement: saved({
    provider: Schema.String,
    operation: Schema.Union([
      Schema.Struct({
        _tag: Schema.Literals(["Consume", "Publish", "Acknowledge", "Expire"]),
        order: Schema.Int.check(Schema.isGreaterThan(0)),
        disposition: Schema.optionalKey(Schema.Never),
      }),
      Schema.Struct({ _tag: Schema.optionalKey(Schema.Never), disposition: Schema.String }),
    ]),
    confirmation: Schema.optionalKey(message),
    target: Schema.optionalKey(Schema.Never),
  }),
}
const delivered = ["Timer", "Retry", "ChildEmit", "ChildOutcome"]
/** The duty kind `plan` writes for this work. Undefined when it never writes such
 * a delivery, or when a publication lacks the confirmation that would end it. */
function dutyKind(task: Task): string | undefined {
  switch (task.kind) {
    case "Cancel":
      return "Stop"
    case "Deliver": {
      const { _tag } = task.message.header.packet
      return delivered.includes(_tag) ? _tag : undefined
    }
    case "Settlement": {
      if (!("_tag" in task.operation)) return "Release"
      const confirmed = task.confirmation?.header.packet._tag === "Published"
      return confirmed === (task.operation._tag === "Publish") ? task.operation._tag : undefined
    }
    default:
      return task.kind
  }
}
/** Undefined for work this release cannot read. A newer release may have saved
 * it, so callers must leave the duty in place and never treat it as stale. */
export function taskOf(row: Pick<DutyRow, "kind" | "payloadJson">): SavedTask | undefined {
  try {
    const task = parse<SavedTask | null>(row.payloadJson)
    if (
      record(task) &&
      Object.hasOwn(readable, task.kind) &&
      readable[task.kind](task) &&
      dutyKind(task) === row.kind
    )
      return task
  } catch {
    // Malformed JSON is unreadable too.
  }
  return undefined
}
function resourceOperation(
  registry: Registry,
  id: string,
  mode: "encode" | "decode",
  op: Operation,
): Effect.Effect<Operation, import("effect").Schema.SchemaError> {
  const { reg, source } = registry.provider(id)
  return Effect.gen(function* () {
    const key = yield* convert(reg, mode, source.spec.key, op.key)
    const profile = yield* convert(reg, mode, source.spec.profile, op.profile)
    if ("_tag" in op && op._tag === "Acknowledge") {
      const evidence = yield* convert(reg, mode, source.evidence, op.evidence)
      return { ...op, key, profile, evidence }
    }
    return { ...op, key, profile }
  })
}

/** The plan is encoded before external effects run. Secondary child emissions
 * use a disjoint action index even when the same emit also has a host binding. */
export function plan(
  domain: Domain,
  d: Decision,
  stimulus: Stimulus | undefined,
  birth: BirthRow | undefined,
  sent: number,
  provenance: Engine.Provenance,
  previous?: Registration,
) {
  const { registry, act, owner, reply } = domain
  const { reg } = act
  return Effect.gen(function* () {
    const rows: DutyEnqueue[] = []
    const births: BirthRow[] = [],
      closed: Target[] = [],
      stopped: Snapshot.Member[] = [],
      retireDuties: string[] = []
    const putPublications: PublicationObligationRow[] = [],
      putObligations: ProviderObligationRow[] = []
    const parentMount = yield* Effect.gen(function* () {
      if (
        !birth ||
        (d.snapshot._tag === "Running" && !d.plan.some((item) => item._tag === "Emit")) ||
        d.snapshot._tag === "Cancelled" ||
        stimulus?._tag === "Expire"
      )
        return
      const parent = defined(
        yield* domain.store.head({
          chartName: birth.parentChartName,
          instanceId: birth.parentInstanceId,
        }),
        "MissingParent",
      )
      const alias = parse<WireFrame>(parent.headJson).aliases?.find(
        (a) => a.origin === birth.siteId && a.ref === birth.generation,
      )
      const id = alias ? alias.destination : birth.siteId
      return defined(
        parse<Migration.Manifest>(parent.lineageJson).mounts.find((m) => m.id === id),
        "UnknownMount",
      )
    })
    function upward() {
      const b = defined(birth, "MissingBirth")
      const key = b.memberKey
      return {
        target: { chartName: b.parentChartName, instanceId: b.parentInstanceId },
        member: key === null ? {} : { key },
        ref: b.generation,
        attempt: b.attempt,
      }
    }
    function add(
      index: number,
      task: Task,
      kind: string,
      destination: string,
      lane: string | null = null,
      deadline?: number,
      id?: string,
    ) {
      const commit = Protocol.commit(owner, d.meta.seq, index, domain.options.startId)
      const row: DutyEnqueue = {
        id: id ?? commit.id,
        chartName: owner.chartName,
        instanceId: owner.instanceId,
        seq: d.meta.seq,
        actionIndex: index,
        kind,
        source: stimulus || previous ? "Step" : "Boot",
        destination,
        lane,
        payloadJson: json(outgoingMessage(reg, kind, task)),
        nextDeliverAt: deadline ?? 0,
      }
      rows.push(row)
      return row
    }
    // Reuse the exact encodings made for delivery. Only a member that the
    // snapshot cannot supply (in particular, a Stop) needs a separate image.
    function reference(m: Mount, member: Snapshot.Member) {
      const { ref, key } = member
      const address = { mountId: m.id, ref, ...(key !== undefined && { key }) }
      return Snapshot.member(d.snapshot, m.index, key) === member
        ? Effect.succeed(address)
        : Effect.map(encodeMember(registry, reg, member), (value) => ({ ...address, member: value }))
    }
    for (const [index, item] of d.plan.entries()) {
      switch (item._tag) {
        case "Stop": {
          const member = item.member
          stopped.push(member)
          const m = (previous ?? reg).program.mounts[member.mount]!
          if (reply) reply.plan.push({ _tag: "Stop", ...(yield* reference(m, member)) })
          if (m.site.kind === "Child" && member.status === "Running") {
            const target = child(m.tag, member)
            closed.push(target)
            // Closing the edge makes earlier sends stale. Stop must not
            // wait for a decoder that may never be deployed.
            if (!previous) add(index, { kind: "Cancel", target }, "Stop", target.instanceId)
          } else if (!previous) retireDuties.push(workId(member))
          break
        }
        case "Start": {
          const member = item.member
          const m = reg.program.mounts[member.mount]!
          if (reply) reply.plan.push({ _tag: "Start", ...(yield* reference(m, member)) })
          const coords = { ...coordinate(member), ...(member.key !== undefined && { key: member.key }) }
          if (member.status === "Retrying" || m.site.kind === "Timer") {
            const type = member.status === "Retrying" ? "Retry" : "Timer"
            const message = yield* packet(registry, reg, { ...coords, mount: m.index, _tag: type })
            add(
              index,
              { kind: "Deliver", message, target: owner },
              type,
              member.ref,
              null,
              defined(member.deadline, "MissingDeadline"),
              workId(member),
            )
          } else if (m.site.kind === "Activity" && member.status === "Running") {
            add(
              index,
              { kind: "Activity", mountId: Delivery.site(member.ref), ...coords, meta: d.meta },
              "Activity",
              member.ref,
              null,
              undefined,
              workId(member),
            )
          } else if (m.site.kind === "Child" && member.status === "Running") {
            const target = child(m.tag, member)
            const input = yield* convert(reg, "encode", inputSchema(m), member.input)
            const delegation = yield* bindings(reg, "encode", m.uses, member.bindings ?? {})
            births.push({
              parentChartName: owner.chartName,
              parentInstanceId: owner.instanceId,
              chartName: target.chartName,
              instanceId: target.instanceId,
              // A child kept under another name can retry. Its reference still names the original site.
              siteId: Delivery.site(member.ref),
              memberKey: member.key ?? null,
              generation: member.ref,
              attempt: member.attempt,
              parentSeq: d.meta.seq,
              delegationsJson: json(delegation),
              inputJson: json(input),
              ancestryJson: json({ ancestors: d.snapshot.ancestry, depth: member.depth ?? 0 }),
              createdAt: d.meta.receivedAt,
            })
            add(index, { kind: "Birth", target }, "Birth", target.instanceId, "child/" + target.instanceId)
          }
          break
        }
        case "Send": {
          const m = reg.program.mounts[item.member.mount]!
          if (m.site.kind !== "Child") return reject("InvalidSend")
          const target = child(m.tag, item.member)
          const event = yield* convert(
            reg,
            "encode",
            eventOf(m.site.spec.accepts ?? [], item.address),
            item.event,
          )
          if (reply)
            reply.plan.push({
              _tag: "Send",
              ...(yield* reference(m, item.member)),
              address: item.address,
              event,
            })
          add(
            index,
            { kind: "Send", target, event, address: item.address },
            "Send",
            target.instanceId,
            "child/" + target.instanceId,
          )
          break
        }
        case "Emit": {
          const event =
            item.origin.phase === "activity" &&
            stimulus?._tag === "ActivityEmit" &&
            stimulus.wire !== undefined
              ? stimulus.wire
              : yield* convert(
                  reg,
                  "encode",
                  eventOf(reg.program.chart.published, item.address),
                  item.event,
                )
          reply?.plan.push({ ...item, event })
          if (isIdle(act) || handler(act.handlers.emits, item.address))
            add(
              index,
              { kind: "Emit", address: item.address, event, origin: item.origin, provenance },
              "Emit",
              item.address,
              "emit/" + item.address,
            )
          if (parentMount?.subscriptions.includes(item.address)) {
            const up = upward()
            const h = header(up.member, {
              _tag: "ChildEmit",
              ref: up.ref,
              attempt: up.attempt,
              n: ++sent,
              address: item.address,
            })
            add(
              index + d.plan.length + 1,
              { kind: "Deliver", target: up.target, message: { header: h, event } },
              "ChildEmit",
              "parent",
              "parent",
            )
          }
          break
        }
        case "Wake": {
          reply?.plan.push(item)
          const { target, refusal } = item
          add(index, { kind: "Wake", target, ...(refusal && { refusal }) }, "Wake", target.ref)
          break
        }
        case "Expiry": {
          const { provider, retention } = item
          const value = d.book[provider.id]?.retention[retention.keyId]
          if (!value && !reply) break
          const target = whoOf(provider)
          const key = yield* convert(
            registry.require(target.chartName, target),
            "encode",
            provider.resource.spec.key,
            (value ?? retention).key,
          )
          reply?.plan.push({ _tag: "Expiry", provider: provider.id, retention: { ...retention, key } })
          if (!value) break
          add(
            index,
            { kind: "Expiry", provider: provider.id, target, key, generation: value.generation },
            "Expiry",
            provider.id,
            null,
            defined(value.deadline, "MissingExpiry"),
            expiryId(provider.id, value.generation),
          )
          break
        }
        case "Release":
        case "Settle": {
          const id = item.provider.id
          const value =
            item._tag === "Release"
              ? { ...item.acquisition, disposition: item.disposition }
              : item.operation
          const encoded = yield* resourceOperation(registry, id, "encode", value)
          if (reply) {
            if ("disposition" in encoded) reply.plan.push({ _tag: "Release", operation: encoded })
            else reply.plan.push({ _tag: "Settle", operation: encoded })
          }
          const kind = item._tag === "Release" ? "Release" : item.operation._tag
          let confirmation: Message | undefined
          if (item._tag === "Settle" && kind === "Publish") {
            if (stimulus?._tag !== "Publish") return reject("MissingPublication")
            const { provider, path, keyId } = item.operation
            confirmation = yield* packet(registry, reg, {
              ...stimulus,
              _tag: "Published",
              confirmation: { provider, path, keyId: defined(keyId, "MissingKey") },
            })
          }
          const row = add(
            index,
            { kind: "Settlement", provider: id, operation: encoded, ...(confirmation && { confirmation }) },
            kind,
            id,
          )
          const obligation = {
            ...owner,
            providerId: id,
            obligationId: row.id,
            payloadJson: row.payloadJson,
          }
          if (confirmation && item._tag === "Settle")
            putPublications.push({
              ...obligation,
              path: json(item.operation.path),
              keyId: defined(item.operation.keyId, "MissingKey"),
            })
          else
            putObligations.push({
              ...obligation,
              nextDeliverAt: null,
              kind: item._tag === "Release" ? "Release" : "Settlement",
            })
          break
        }
      }
    }
    if (
      birth &&
      stimulus?._tag !== "Expire" &&
      d.snapshot._tag !== "Running" &&
      d.snapshot._tag !== "Cancelled"
    ) {
      const up = upward()
      const h = header(up.member, {
        _tag: "ChildOutcome",
        ref: up.ref,
        attempt: up.attempt,
        through: sent,
      })
      const outcome =
        d.snapshot._tag === "Done"
          ? Exit.succeed(d.snapshot.value)
          : d.snapshot.cause
            ? Exit.failCause(d.snapshot.cause)
            : Exit.die("ChildInterrupted")
      const exit = yield* convert(reg, "encode", chartExit(reg), outcome)
      // Subscribed emits share the parent lane and must precede the outcome.
      add(
        2 * d.plan.length + 1,
        { kind: "Deliver", target: up.target, message: { header: h, exit } },
        "ChildOutcome",
        "parent",
        "parent",
      )
    }
    // A claim made under another epoch is durable evidence that a prior
    // generation could have staged output. Taking over makes that claim pending
    // again and clears its epoch, but keeps its attempts. This generation knows
    // exactly which hooks it entered. Decide cleanup with Stop, never from a
    // volatile finalizer.
    let cleanup = 2 * d.plan.length + 2
    let claims: readonly DutyRow[] | undefined
    for (const member of stopped) {
      const m = (previous ?? reg).program.mounts[member.mount]!
      if (
        member.status !== "Running" ||
        m.site.kind !== "Activity" ||
        !m.uses.some((u) => u.direction === "Output")
      )
        continue
      const run = workId(member)
      const started = domain.preparing.get(run)
      claims ??= yield* domain.store.listDuties(owner)
      const claim = claims.find((d) => d.id === run)
      const interrupted =
        claim &&
        (claim.attempts > 1 ||
          claim.status === "failed" ||
          (claim.attempts > 0 && claim.claimEpoch !== domain.epoch))
      const providers = new Set<string>()
      for (const use of m.uses) {
        if (use.direction !== "Output") continue
        const id = member.bindings?.[useKey(use)]?.provider
        if (id && (interrupted || started?.has(id))) providers.add(id)
      }
      for (const id of providers) {
        if (
          stimulus?._tag === "Publish" &&
          stimulus.ref === member.ref &&
          stimulus.attempt === member.attempt &&
          stimulus.outputs.some((o) => o.provider === id)
        )
          continue
        const provider = defined(d.book[id], "MissingPreparationProvider")
        const operation = Protocol.operation(provider, member, [])
        const { source, reg } = registry.provider(id)
        const profile = yield* convert(reg, "encode", source.spec.profile, operation.profile)
        const obligationId = Identity.digest(json(["Abandon/v1", run, id]))
        const row = add(
          cleanup++,
          { kind: "Abandon", operation: { ...operation, profile } },
          "Abandon",
          id,
          null,
          undefined,
          obligationId,
        )
        putObligations.push({
          ...owner,
          providerId: id,
          obligationId,
          kind: "Abandon",
          payloadJson: row.payloadJson,
          nextDeliverAt: null,
        })
      }
    }
    const ownership = births.map(({ chartName, instanceId, parentChartName, parentInstanceId }) => ({
      chartName,
      instanceId,
      parentChartName,
      parentInstanceId,
      open: true,
    }))
    return {
      duties: rows,
      through: sent,
      births,
      ownership,
      closeOwnership: closed,
      retireDuties,
      putPublications,
      putObligations,
      stopped,
    }
  })
}

function timerInput(when: unknown): Deadline.When {
  if (
    (DateTime.isDateTime(when) && DateTime.isUtc(when)) ||
    Duration.isDuration(when) ||
    typeof when === "bigint" ||
    typeof when === "number"
  )
    return when
  if (Array.isArray(when) && when.length === 2 && when.every((n) => typeof n === "number"))
    return [when[0]!, when[1]!]
  if (typeof when === "string") {
    const result: unknown = Reflect.apply(Duration.fromInputUnsafe, undefined, [when])
    if (Duration.isDuration(result)) return result
  }
  if (
    record(when) &&
    Object.keys(when).every((key) => typeof when[key] === "number" || typeof when[key] === "bigint")
  )
    return Duration.fromInputUnsafe(when)
  return reject("InvalidTimerInput")
}

type State = {
  readonly row: HeadRow
  readonly frame: Snapshot.Frame | undefined
  readonly payload: WireSnapshotPayload
  readonly book: Protocol.LedgerTable
  readonly images: Map<string, ProviderLedgerRow>
}
// An activity reads its owner. Other work only needs that checkpoint if
// it ends in a decision by the running owner, as in Cluster's runDue.
function needsOwner(row: HeadRow, task: Task) {
  if (task.kind === "Activity") return true
  if (row.status !== "running") return false
  if (task.kind === "Settlement") return task.confirmation !== undefined
  return "target" in task && keyOf(task.target) === keyOf(row)
}

/** Whether a duty runs code of its owner's chart, or ends in a step of its owner.
 * The rest settles or stops something elsewhere, or gives a result to another
 * machine. A machine that has ended only dismisses what still comes to it, but a
 * redrive repeats a decision. */
function needsHandlers(owner: HeadRow, task: Task) {
  if (task.kind === "Activity" || task.kind === "Emit") return true
  if (isTerminal(owner.status) && owner.resolving === null) return false
  if (task.kind === "Settlement") return task.confirmation !== undefined
  return "target" in task && task.kind !== "Cancel" && keyOf(task.target) === keyOf(owner)
}

interface Mailbox {
  readonly semaphore: Semaphore.Semaphore
  /** Calls that wait for handlers. They run in the order in which they came. */
  readonly line: Semaphore.Semaphore
  /** Tells what waits for handlers that the machine may have ended. */
  readonly ended: Pulse
  grant?: Grant
  blocked?: Registration
  warned?: number
}
interface Active {
  readonly fiber: Fiber.Fiber<void>
  readonly owner: string
  readonly job: DutyRow
  readonly attempt?: number
  stopped: boolean
  /** Whether it has begun to take its Resources or to run, so that it can have
   * something to clean up. */
  entered: boolean
  /** Where this Activity is, once its worker knows that. A migration can move it. */
  at: Pick<Snapshot.Member, "mount" | "key"> | undefined
}
class Pulse {
  private gate = Deferred.makeUnsafe<void>()
  wait() {
    return Deferred.await(this.gate)
  }
  notify = Effect.sync(() => {
    const previous = this.gate
    this.gate = Deferred.makeUnsafe()
    Deferred.doneUnsafe(previous, Effect.void)
  })
}
const origin = (job: DutyRow): Engine.Provenance => ({
  _tag: "CommittedIntent",
  owner: whoOf(job),
  seq: job.seq,
  actionIndex: job.actionIndex,
})
const claimOf = (job: DutyRow) => ({
  id: job.id,
  epoch: defined(job.claimEpoch ?? undefined, "MissingClaim"),
  attempt: job.attempts,
})
const interrupted = (cause: Cause.Cause<unknown>) => Cause.hasInterruptsOnly(cause)

/** The operation of a StorageError if another write has saved the machine first. */
const movedOn = "StaleEpochOrSequence"

function load(
  store: DatabaseService,
  registry: Registry,
  reg: Registration,
  row: HeadRow,
  initial: Snapshot.Facets["delegations"] = {},
  write = true,
  complete = false,
): Effect.Effect<State, Engine.StorageError | Engine.CheckpointIncompatible> {
  const who = whoOf(row)
  return Effect.gen(function* () {
    if (row.seq && row.lineageJson !== Protocol.canonical(reg.manifest)) return reject("ManifestMismatch")
    const images = new Map<string, ProviderLedgerRow>()
    // A removed provider leaves its row behind, and this chart cannot read it.
    const mounted = new Set(
      reg.program.providers.map((i) => Protocol.providerId(who, reg.program.mounts[i]!)),
    )
    const providers = mounted.size
      ? (yield* store.providerLedgers(who)).filter((p) => mounted.has(p.providerId))
      : []
    for (const p of providers) images.set(p.providerId, p)
    const families = row.seq > 0 && (complete || reg.program.mounts.some((m) => m.mode !== "single"))
    const members = families ? yield* store.members(who) : []
    // An upgrade does not wait for its turn, so it can be saved between these reads. Then
    // they do not belong together. Find out before any codec of the app sees them.
    if ((mounted.size || families) && (yield* store.headSequence(who)) !== row.seq)
      return yield* new Engine.StorageError({
        ...who,
        operation: movedOn,
        phase: write ? "BeforeCommit" : "Read",
        evidence: [],
      })
    const payload: WireSnapshotPayload = {
      seq: row.seq,
      headJson: row.headJson,
      members: members.map(({ mountId, memberKey, memberJson }) => ({ mountId, memberKey, memberJson })),
      providers: providers.map(({ providerId, revision, ledgerJson }) => ({
        providerId,
        revision,
        ledgerJson,
      })),
    }
    const frame = row.seq ? yield* decodeWireSnapshot(reg, who.instanceId, payload, registry) : undefined
    const book: Record<string, Protocol.Provider> = { ...frame?.facets.providers }
    for (const { provider: id } of Object.values(frame?.facets.delegations ?? initial)) {
      if (images.has(id)) continue
      const provider = yield* store.providerLedger(id)
      if (!provider) continue
      images.set(id, provider)
      book[id] = yield* decodeProviderLedger(registry, provider)
    }
    registry.unreadable.delete(keyOf(who))
    return { row, frame, payload, images, book: Object.freeze(book) }
  }).pipe(
    Effect.catchCause(
      (cause): Effect.Effect<never, Engine.CheckpointIncompatible | Engine.StorageError> => {
        if (interrupted(cause)) return Effect.interrupt
        for (const reason of cause.reasons)
          if (Cause.isFailReason(reason) && reason.error instanceof Engine.StorageError)
            return failWith(who, cause, reason, reason.error)
        const error = new Engine.CheckpointIncompatible({
          ...who,
          seq: row.seq,
          phase: write ? "BeforeCommit" : "Read",
          artifact: "Head",
          evidence: evidence(cause),
        })
        // Every read and every scan meets the same saved state, so log this once.
        // A machine that another release has saved is expected during an update.
        const id = keyOf(who)
        const known = registry.unreadable.get(id) === row.seq
        const foreign = row.seq > 0 && row.lineageJson !== Protocol.canonical(reg.manifest)
        if (known || foreign) return Effect.fail(error)
        registry.unreadable.set(id, row.seq)
        const told = report(cause, outcomes.unreadable, { ...who, seq: row.seq })
        return Effect.andThen(told, Effect.fail(error))
      },
    ),
  )
}
type Extra = Pick<
  StepCommitInput,
  | "birthDigest"
  | "receipt"
  | "sentKey"
  | "consumeDuty"
  | "consumeTimer"
  | "consumeEvent"
  | "clearResolving"
  | "cleanupEpoch"
>
// Mount indexes are program-local. Match by durable address and build the
// full destination image when programs or keyed occurrence names change.
function migrationDeltas(old: State, frame: Snapshot.Frame): Kernel.MemberDelta[] {
  const deltas: Kernel.MemberDelta[] = []
  const unseen = new Map(old.payload.members.map((row) => [slot(row), row]))
  for (const cohort of Object.values(frame.work))
    for (const after of Object.values(cohort.rows)) {
      if (after.key === undefined) continue
      const mountId = frame.program.mounts[after.mount]!.id
      unseen.delete(slot({ mountId, memberKey: json(after.key) }))
      deltas.push({ mountId, key: after.key, before: undefined, after })
    }
  for (const row of unseen.values())
    deltas.push({
      mountId: row.mountId,
      key: parse<string>(row.memberKey),
      before: undefined,
      after: undefined,
    })
  return deltas
}
function prepare(
  domain: Domain,
  state: State,
  birth: BirthRow | undefined,
  d: Decision,
  s: Stimulus | undefined,
  event: unknown,
  provenance: Engine.Provenance,
  extra: Extra,
  job?: DutyRow,
  source?: Registration,
) {
  const { registry, owner, act, epoch } = domain
  const { reg } = act
  return Effect.gen(function* () {
    const { stopped, ...effects } = yield* plan(domain, d, s, birth, state.row.through, provenance, source)
    const { snapshot: frame } = d
    if (!source && state.frame && aliasesOf(state.frame).length) {
      const refs = new Set(
        Object.values(frame.work).flatMap((c) => Object.values(c.rows).map((m) => m.ref)),
      )
      remember(
        frame,
        aliasesOf(state.frame).filter((a) => refs.has(a.ref)),
      )
    }
    if (extra.cleanupEpoch) effects.closeOwnership.push(owner)
    yield* validate(registry, reg, frame)
    const providerLedgers: ProviderLedgerRow[] = []
    const deleteObligations: { providerId: string; obligationId: string }[] = []
    const deletePublications: { providerId: string; obligationId: string }[] = []
    const providers: ProviderLedgerRow[] = []
    const versions: Record<string, number> = Object.create(null)
    for (const p of Object.values(d.book)) {
      let image = state.images.get(p.id)
      const before = state.book[p.id]
      if (!image || before !== p) {
        const ledgerJson = yield* encodeProviderLedger(registry.require(p.chartName, p), p)
        image = {
          ...whoOf(p),
          providerId: p.id,
          revision: (image?.revision ?? 0) + 1,
          ledgerJson,
          updatedAt: d.meta.receivedAt,
        }
        providerLedgers.push(image)
        for (const item of Object.values(before?.retention ?? {}))
          if (!p.retention[item.keyId])
            deleteObligations.push({ providerId: p.id, obligationId: item.keyId })
        for (const item of Object.values(p.retention)) {
          if (item === before?.retention[item.keyId]) continue
          effects.putObligations.push({
            ...whoOf(p),
            providerId: p.id,
            obligationId: item.keyId,
            kind: "Retention",
            nextDeliverAt: defined(item.deadline, "MissingExpiry"),
            payloadJson: json({ generation: item.generation, keyId: item.keyId }),
          })
        }
      }
      if (keyOf(p) === keyOf(owner)) {
        providers.push(image)
        versions[p.id] = image.revision
      } else if (domain.reply) {
        domain.reply.delegated.push({ providerId: p.id, mount: p.mount, ledgerJson: image.ledgerJson })
      }
    }
    if (job && job.kind === "Publish")
      deletePublications.push({ providerId: job.destination, obligationId: job.id })
    const wire = yield* encodeFrame(registry, reg, frame, versions)
    const deltas = source
      ? migrationDeltas(state, frame)
      : state.frame && s
        ? Kernel.memberDeltas(d, state.frame, s)
        : Kernel.memberDeltas(d)
    const putMembers: MemberPut[] = [],
      removeMembers: MemberRemoval[] = []
    const members = new Map(state.payload.members.map((row) => [slot(row), row]))
    for (const delta of deltas) {
      const key = { mountId: delta.mountId, memberKey: json(delta.key) }
      if (delta.after) {
        const encoded = { ...key, memberJson: json(yield* encodeMember(registry, reg, delta.after)) }
        members.set(slot(key), encoded)
        putMembers.push(encoded)
      } else {
        members.delete(slot(key))
        removeMembers.push(key)
      }
    }
    const payload: WireSnapshotPayload = {
      seq: frame.seq,
      headJson: json(wire),
      members: [...members.values()],
      providers: providers.map(({ providerId, revision, ledgerJson }) => ({
        providerId,
        revision,
        ledgerJson,
      })),
    }
    const step = {
      ...owner,
      seq: frame.seq,
      occurredAt: d.meta.receivedAt,
      eventJson: json(event),
      provenanceJson: json(provenance),
      traceJson: json(d.trace ?? []),
      undoJson: json(computeReverse(state.frame && state.payload, payload)),
      rules: ruleDigest(reg.program),
    }
    const input: StepCommitInput = {
      target: owner,
      epoch,
      previousSeq: state.row.seq,
      status: frame._tag.toLowerCase(),
      headJson: payload.headJson,
      ...((source || !state.row.seq) && { lineageJson: Protocol.canonical(reg.manifest) }),
      step,
      putMembers,
      removeMembers,
      providerLedgers,
      deleteObligations,
      deletePublications,
      ...effects,
      ...extra,
    }
    return { payload, input, stopped }
  })
}

export function admitted(reg: Registration, who: Target, raw: unknown) {
  return Effect.gen(function* () {
    if (!record(raw) || typeof raw._tag !== "string") return yield* new Engine.MalformedEvent(who)
    const address = raw._tag
    const decode = Object.hasOwn(reg.decoders, address) ? reg.decoders[address] : undefined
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
export function stimulus(
  env: Domain,
  frame: Snapshot.Frame,
  task: Exclude<Task, { kind: "Expiry" }>,
): Effect.Effect<Stimulus | undefined, Schema.SchemaError | Engine.Fault> {
  const { registry, act } = env
  const { reg } = act
  return Effect.gen(function* () {
    switch (task.kind) {
      case "Deliver":
        return yield* unpackPacket(registry, reg, frame, task.message)
      case "Wake":
        return Delivery.resolveWake(frame, task.target, task.refusal)
      case "Send": {
        const decode = defined(reg.decoders[task.address], "InvalidChildAddress")
        return { _tag: "Event" as const, address: task.address, event: yield* decode(task.event) }
      }
      case "Cancel":
        return { _tag: "Cancel" as const }
      case "Settlement":
        return task.confirmation ? yield* unpackPacket(registry, reg, frame, task.confirmation) : undefined
      case "Birth":
      case "Emit":
      case "Abandon":
      case "Activity":
        return
    }
  })
}

interface Replay {
  readonly disposition: Engine.Disposition
  readonly commandJson: string
}
export type Command =
  | { kind: "Start"; input?: Engine.StartInput }
  | {
      kind: "Send"
      raw: unknown
      event: unknown
      address: string
      key?: string
      sentKey?: string
      accepted?: string
      browser?: boolean
    }
  | { kind: "Interrupt"; replay?: Replay }
  | { kind: "CancelChild"; cleanupEpoch: string; ref: string; attempt: number }
  /** The message holds only evidence of what an Activity threw. `thrown` has the original. */
  | { kind: "Deliver"; message: Message; job?: DutyRow; thrown?: Cause.Cause<unknown> }
  | { kind: "Work"; task: SavedTask; job: DutyRow; replay?: Replay }
  | { kind: "Expire"; provider: string; generation: string }
export type Result =
  | { kind: "Duplicate"; d: Decision }
  | { kind: "Step"; d: Decision; payload: WireSnapshotPayload; reply?: ReplyPlan }
  | { kind: "Start"; ack: Engine.StartAck }
  | { kind: "Interrupt"; frame: Snapshot.Frame }
  | { kind: "Receipt"; receipt: Engine.CommandReceipt }
  | { kind: "Parked"; incidentId: string }
  | { kind: "Stale" | "Refused" | "NotStarted" }
/** Where saved work belongs, for the log. A migration can have moved a running
 * Activity since its row was read. */
function placeOf({ charts }: Registry, active: ReadonlyMap<string, Active>, job: DutyRow) {
  const { id: duty, kind, destination } = job
  const task = kind === "Activity" ? taskOf(job) : undefined
  const program = charts.get(job.chartName)?.program
  if (task?.kind !== "Activity" || !program) return { duty, kind, destination }
  const at = active.get(task.ref)?.at
  const m = at ? program.mounts[at.mount] : program.mounts.find(({ id }) => id === task.mountId)
  return { duty, kind, destination, ...(m && workPlace(program, m)) }
}
/** The step needs the handlers of this machine, which are not made. It has saved
 * nothing. */
export interface Unmade {
  readonly kind: "Unmade"
  readonly who: Target
}
const isUnmade = (result: unknown): result is Unmade => record(result) && result.kind === "Unmade"
const dispositionRow = (d: Engine.Disposition, commandJson: string): ParkDispositionRow => ({
  ...d.target,
  incidentId: d.incidentId,
  requestId: d.requestId,
  commandJson,
  dispositionJson: json(d),
})
const terminalStatus = Schema.decodeUnknownSync(Terminal)
const decodeDisposition = Schema.decodeUnknownSync(Engine.Disposition)
function parked(row: HeadRow) {
  return new Engine.InstanceParked({
    ...whoOf(row),
    incidentId: defined(row.incidentId ?? undefined, "IncidentRequired"),
  })
}

function checkMigration<A, E>(read: BrowserMigration.Read, work: Effect.Effect<A, E>) {
  return work.pipe(
    Effect.tapCause((cause) => report(cause, outcomes.unmigrated, whoOf(read.target))),
    Effect.catchCause((cause): Call<never> => {
      if (interrupted(cause)) return Effect.interrupt
      for (const reason of cause.reasons)
        if (Cause.isFailReason(reason) && Engine.Fault.is(reason.error)) return Effect.fail(reason.error)
      return Effect.fail(
        new Engine.CheckpointIncompatible({
          ...read.target,
          seq: read.head.seq,
          phase: "BeforeCommit",
          artifact: "Plan",
          evidence: evidence(cause),
        }),
      )
    }),
  )
}

/** Cursors and retry journals live in the member codecs. Compare the rest of
 * the resume plan with durable obligations before running a declaration. */
function resumeMigration(read: BrowserMigration.Read, registry: Registry, snapshot: Snapshot.Frame) {
  return Effect.gen(function* () {
    const holders = grantHolders(snapshot)
    const image = yield* read.db.resume(read.target, holders)
    const jobs = new Map(image.duties.map((d) => [d.id, d]))
    const owed = new Map(image.publications.map((o) => [o.obligationId, o]))
    const publications: Migration.Publication[] = []
    const boundOutputs: Migration.BoundOutput[] = []
    for (const job of image.duties) {
      if (job.kind !== "Publish") continue
      const task = taskOf(job)
      const row = owed.get(job.id)
      if (
        task?.kind !== "Settlement" ||
        !task.confirmation ||
        !("_tag" in task.operation) ||
        task.operation._tag !== "Publish" ||
        row?.payloadJson !== job.payloadJson ||
        task.provider !== row.providerId
      )
        return reject("InvalidCommittedPublication")
      const { packet } = yield* Schema.decodeEffect(Delivery.Header)(task.confirmation.header)
      const { provider, operation } = task
      if (
        packet._tag !== "Published" ||
        packet.confirmation.provider !== provider ||
        !Equal.equals(packet.confirmation.path, operation.path) ||
        packet.confirmation.keyId !== operation.keyId ||
        row.path !== json(operation.path) ||
        row.keyId !== operation.keyId
      )
        return reject("InvalidCommittedPublication")
      yield* resourceOperation(registry, provider, "decode", operation)
      publications.push({ id: job.id, provider, path: operation.path })
      owed.delete(job.id)
    }
    if (owed.size) return reject("MissingCommittedPublication")
    const aliases = aliasesOf(snapshot)
    const origins = new Map(aliases.map((a) => [a.ref, a.origin]))
    const children = new Map(image.births.map((b) => [keyOf(b), b]))
    const births: Migration.ChildBirth[] = []
    const further = new Set(holders.map(keyOf))
    for (const cohort of Object.values(snapshot.work))
      for (const member of Object.values(cohort.rows)) {
        const m = snapshot.program.mounts[member.mount]!
        if (member.status === "Running" && m.site.kind === "Child") {
          const row = children.get(keyOf(child(m.tag, member)))
          const birth = row && birthIdentity(row)
          if (
            !birth ||
            birth.ref !== member.ref ||
            birth.attempt !== member.attempt ||
            !Equal.equals(birth.ancestry.slice(0, -1), snapshot.ancestry)
          )
            return reject("MissingChildBirth")
          births.push(birth)
          further.delete(keyOf(birth.child))
        }
        if ((member.status === "Running" || member.status === "Waiting") && m.site.kind === "Activity")
          for (const use of m.uses) {
            const id = useKey(use)
            const binding = member.bindings?.[id]
            if (use.direction === "Output" && binding?.foreign)
              boundOutputs.push({
                status: member.status === "Waiting" ? "Requested" : "Authorized",
                ref: member.ref,
                attempt: member.attempt,
                use: id,
                binding,
              })
          }
        if (member.status !== "Retrying" && (member.status !== "Running" || m.site.kind === "Child"))
          continue
        const job = defined(jobs.get(workId(member)), "MissingResumeDuty")
        const task = taskOf(job)
        if (member.status === "Retrying" || m.site.kind === "Timer") {
          if (
            task?.kind !== "Deliver" ||
            keyOf(task.target) !== keyOf(read.target) ||
            job.nextDeliverAt !== member.deadline
          )
            return reject("InvalidResumeDeadline")
          const header = yield* Schema.decodeEffect(Delivery.Header)(task.message.header)
          if (
            header.packet._tag !== (member.status === "Retrying" ? "Retry" : "Timer") ||
            Migration.resolve(snapshot, header, aliases) !== member
          )
            return reject("InvalidResumeAddress")
        } else if (
          task?.kind !== "Activity" ||
          task.mountId !== (origins.get(member.ref) ?? m.id) ||
          task.key !== member.key ||
          task.ref !== member.ref ||
          task.attempt !== member.attempt
        )
          return reject("InvalidResumeActivity")
      }
    for (const holder of further) {
      const row = children.get(holder)
      births.push(defined(row && birthIdentity(row), "MissingChildBirth"))
    }
    Migration.source({ chart: read.from, snapshot, publications, births, boundOutputs })
    return { jobs: image.duties, publications, births, boundOutputs }
  })
}

const sourceOf = (m: Mount | undefined) => (m?.site.kind === "Provider" ? m.site.source : undefined)
/** A provider that holds nothing can still owe work, some of it from other
 * machines. Refuse a change of provider while the new chart could not finish
 * it. The commit compares the provider's revision, which a new settlement or
 * release changes. An Abandon does not, but this worker is the only writer and
 * saves it in a form that the new chart reads. */
function checkProviders(read: BrowserMigration.Read, store: DatabaseService, registry: Registry) {
  const { target, head } = read
  const [from, to] = [compile(read.from), compile(read.to)]
  return Effect.gen(function* () {
    for (const i of from.providers) {
      const m = from.mounts[i]!
      if (sourceOf(m) === sourceOf(to.mounts.find((n) => n.id === m.id))) continue
      const id = Protocol.providerId(target, m)
      const owed = [
        ...(yield* store.providerObligations(id)).filter((row) => row.kind !== "Retention"),
        ...(yield* store.publicationObligations(id)),
      ]
      for (const { payloadJson } of owed)
        yield* Effect.gen(function* () {
          const { reg, source } = registry.provider(id)
          const task = parse<SavedTask>(payloadJson)
          if (task.kind === "Settlement") yield* resourceOperation(registry, id, "decode", task.operation)
          else if (task.kind === "Abandon")
            yield* convert(reg, "decode", source.spec.profile, task.operation.profile)
        }).pipe(
          Effect.catchCause((cause) =>
            interrupted(cause)
              ? Effect.interrupt
              : Effect.fail(
                  withOriginal(
                    new Engine.CheckpointIncompatible({
                      ...target,
                      seq: head.seq,
                      phase: "BeforeCommit",
                      artifact: `The provider ${JSON.stringify(m.tag)} still owes work that the new chart cannot finish.`,
                      evidence: [],
                    }),
                    cause,
                  ),
                ),
          ),
        )
    }
  })
}

type Hook = Registration["resources"][number]["hooks"][number]
const hookOf = { Abandon: "abandon", Release: "releaseGrant", Settlement: "settle" } as const
/** Ended work can owe calls to a provider that nothing in the new chart uses, so
 * nothing else requires its handlers. Refuse here if they are missing. The
 * machine would park on the first of those calls. Every lease owes its release,
 * whichever machine holds it. */
function checkHandlers(
  read: BrowserMigration.Read,
  store: DatabaseService,
  /** The handlers of the new chart. This fails while its setup does. */
  made: Call<Activation>,
  /** Providers for which a cancelled Activity can be preparing an output. */
  preparing: ReadonlySet<string> = new Set(),
) {
  const { target, head } = read
  const { mounts, providers } = compile(read.to)
  return Effect.gen(function* () {
    for (const i of providers) {
      const m = mounts[i]!
      const id = Protocol.providerId(target, m)
      const hooks = new Set<Hook>(preparing.has(id) ? ["abandon"] : [])
      for (const { kind } of yield* store.providerObligations(id))
        if (kind !== "Retention") hooks.add(hookOf[kind])
      if ((yield* store.publicationObligations(id)).length) hooks.add("settle")
      const ledger = yield* store.providerLedger(id)
      if (ledger && parse<{ entries: readonly unknown[] }>(ledger.ledgerJson).entries.length)
        hooks.add("releaseGrant")
      if (!hooks.size) continue
      const { resources } = yield* made
      for (const hook of hooks)
        if (!handler(resources[m.tag], hook))
          return yield* new Engine.CheckpointIncompatible({
            ...target,
            seq: head.seq,
            phase: "BeforeCommit",
            artifact:
              `The provider ${JSON.stringify(m.tag)} still owes work that the new chart cannot finish. ` +
              `Supply its ${hook} handler with the new chart, or let the old release finish the work first.`,
            evidence: [],
          })
    }
  })
}

function prepareMigration(
  env: Domain,
  read: BrowserMigration.Read,
  from: Registration,
  old: State,
  jobs: readonly DutyRow[],
  birth: BirthRow | undefined,
  decision: BrowserMigration.Plan,
  made: Call<Activation>,
) {
  const { target, head, epoch, migrationId } = read
  return checkMigration(
    read,
    Effect.gen(function* () {
      yield* checkProviders(read, env.store, env.registry)
      remember(decision.snapshot, decision.aliases)
      const event = { _tag: "Migrate", migrationId, sourceSeq: head.seq, epoch }
      const provenance = { _tag: "ExternalAdmission" as const, admissionId: decision.meta.messageId }
      // A parent waiting to retry has already consumed its child's outcome.
      const liveBirth = head.status === "running" ? birth : undefined
      const { input, payload, stopped } = yield* prepare(
        env,
        old,
        liveBirth,
        decision,
        undefined,
        event,
        provenance,
        {},
        undefined,
        from,
      )
      const outputs = stopped.flatMap((member) =>
        from.program.mounts[member.mount]!.uses.flatMap((use) =>
          use.direction === "Output" ? (member.bindings?.[useKey(use)]?.provider ?? []) : [],
        ),
      )
      if (outputs.length) yield* checkHandlers(read, env.store, made, new Set(outputs))
      const frame = yield* decodeWireSnapshot(env.act.reg, target.instanceId, payload, env.registry)
      if (
        !Equal.equals(decision.snapshot.value, frame.value) ||
        !Equal.equals(
          decision.snapshot.cause?.reasons.filter(Cause.isFailReason).map((r) => r.error),
          frame.cause?.reasons.filter(Cause.isFailReason).map((r) => r.error),
        )
      )
        return reject("InvalidTerminalResult")
      const retained = new Set(decision.retained.map(workId))
      const retiring = jobs.filter(
        (job) => ["Activity", "Timer", "Retry"].includes(job.kind) && !retained.has(job.id),
      )
      const gated = input.duties?.some((d) => d.kind === "Release")
      const duties = (input.duties ?? []).map((d) =>
        gated && ["Release", "Activity", "Wake"].includes(d.kind)
          ? { ...d, lane: "migration/" + epoch }
          : d,
      )
      const children: MigrationCommit["children"][number][] = decision.cancelled.map((b) => ({
        target: b.child,
        ref: b.ref,
        attempt: b.attempt,
        cancelled: true,
      }))
      for (const member of decision.retained) {
        const m = frame.program.mounts[member.mount]!
        if (m.site.kind === "Child" && member.status === "Running")
          children.push({
            target: child(m.tag, member),
            ref: member.ref,
            attempt: member.attempt,
            cancelled: false,
            inputJson: json(yield* convert(env.act.reg, "encode", inputSchema(m), member.input)),
          })
      }
      // Include closed mounts. One of them may have a row that an earlier chart left.
      const mounted = frame.program.providers.map((i) =>
        Protocol.providerId(target, frame.program.mounts[i]!),
      )
      const ids = new Set([...Object.keys({ ...old.book, ...decision.book }), ...mounted])
      const revisions = Array.from(ids, (providerId) => ({
        providerId,
        revision: old.images.get(providerId)?.revision ?? 0,
      }))
      // A child that ended by itself did not close the link to its parent.
      const closeOwnership = [...(input.closeOwnership ?? []), ...decision.cancelled.map((b) => b.child)]
      return {
        input: { ...input, duties, closeOwnership },
        epoch,
        migrationId,
        children,
        revisions,
        retire: retiring.map((d) => d.id),
      }
    }),
  )
}

/** Commands from outside a machine that start something new. */
const starts = new Set<Command["kind"]>(["Start", "Send", "Expire"])
/** Whether the step of a command can run the chart's handlers. */
const needs = (cmd: Command) =>
  cmd.kind === "Work"
    ? cmd.task.kind !== "Cancel" && cmd.task.kind !== "Expiry"
    : cmd.kind === "Start" || cmd.kind === "Send" || cmd.kind === "Deliver"
export function makeBrowserRuntime(
  store: DatabaseService,
  options: RuntimeOptions = {},
  deferRecovery = false,
) {
  return Effect.gen(function* () {
    const timeout = readAfterTimeout(options.readAfterTimeoutMillis)
    const activations = yield* Scope.make()
    const registry = new Registry(activations, Effect.runForkWith(yield* Effect.context()))
    const tracked = (used: Used) => registry.track(used)
    const generation = options.generationId ?? crypto.randomUUID()
    const pulse = new Pulse(),
      alarms = new Pulse()
    const boxes = new Map<string, Mailbox>()
    const sharedBook = yield* Semaphore.make(1)
    const active = new Map<string, Active>()
    // Stopped handlers that still clean up, by the site that they left. A
    // migration can move work, so its saved name can be of another site.
    const leaving = new Map<string, Set<Fiber.Fiber<void>>>()
    const siteOf = ({ owner, at }: Active) => at && json([owner, at.mount, at.key ?? null])
    const preparing = new Map<string, Set<string>>()
    const handlers = yield* Scope.make()
    let sealed = false,
      closed = false
    yield* Effect.addFinalizer((exit) =>
      Effect.suspend(() => {
        closed = true
        for (const item of active.values()) item.stopped = true
        return Scope.close(handlers, exit).pipe(Effect.ensuring(Scope.close(activations, exit)))
      }),
    )
    const wake = Effect.andThen(pulse.notify, alarms.notify)
    function boxOf(target: Target) {
      const id = keyOf(target)
      let box = boxes.get(id)
      if (!box) {
        box = {
          semaphore: Semaphore.makeUnsafe(1),
          line: Semaphore.makeUnsafe(1),
          ended: new Pulse(),
        }
        boxes.set(id, box)
      }
      return box
    }
    function serial<A, E>(target: Target, run: (box: Mailbox) => Effect.Effect<A, E>) {
      return Effect.suspend(() => {
        const box = boxOf(target)
        return box.semaphore.withPermits(1)(run(box))
      })
    }
    const making = new Map<string, Fiber.Fiber<void>>()
    /** Make the handlers of a machine in a fiber that no turn waits for. What the machine
     * owes can run afterwards, or has a new time to wait for. After an interrupt the scan
     * also has to look, because a redrive can have come since. */
    const forkMake = (who: Target, end: Effect.Effect<unknown> = Effect.void) =>
      Effect.ignore(registry.make(who, activations)).pipe(
        Effect.ensuring(Effect.andThen(end, alarms.notify)),
        Effect.forkIn(handlers, { startImmediately: true }),
      )
    /** Start to make the handlers of a machine, unless a try runs or has just failed.
     * Do not wait for it in a turn, because a chart's code can take long or never
     * end. A caller that leaves does not stop it. */
    function makeHandlers(who: Target) {
      return Effect.gen(function* () {
        const key = keyOf(who)
        if (making.has(key) || !registry.lacks(who)) return
        if (registry.rests(who) > (yield* Clock.currentTimeMillis)) return
        const end = Effect.sync(() => making.delete(key))
        const fiber = yield* forkMake(who, end)
        if (!fiber.pollUnsafe()) making.set(key, fiber)
      }).pipe(Effect.uninterruptible)
    }
    /** Stop to make the handlers of a machine that has ended, unless it owes work that
     * needs them. Another machine that waits for them keeps the setup going. This does
     * not wait until the setup has stopped. */
    function settleHandlers(who: Target) {
      return Effect.gen(function* () {
        const running = making.get(keyOf(who))
        if (!running) return
        const row = yield* store.head(who)
        if (!row || !isTerminal(row.status)) return
        const owes = (yield* store.listDuties(who)).some((d) => {
          const task = taskOf(d)
          return !task || needsHandlers(row, task)
        })
        if (!owes) running.interruptUnsafe()
      }).pipe(Effect.ignore)
    }
    const hasEnded = (who: Target) => Effect.andThen(boxOf(who).ended.notify, settleHandlers(who))
    /** Wait until the handlers are made, or until that has failed. */
    const awaitHandlers = (who: Target) =>
      Effect.flatMap(makeHandlers(who), () => {
        const running = making.get(keyOf(who))
        return running ? Effect.asVoid(Fiber.await(running)) : Effect.void
      })
    /** The same for work of another machine, which can need them after this one has
     * ended. It has a fiber of its own, and leaves without waiting until that stops. */
    const borrowHandlers = (who: Target) =>
      Effect.acquireUseRelease(forkMake(who), Fiber.await, (fiber) =>
        Effect.sync(() => fiber.interruptUnsafe()),
      )
    /** The handlers of a machine for work that runs beside its turns. Work keeps the
     * registration that it has chosen, also while the setup of a newer one runs. */
    function handlersOf(registry: Registry, who: Target) {
      return Effect.gen(function* () {
        const ready = yield* registry.getReady(who)
        if (ready) return ready
        yield* borrowHandlers(who)
        const made = yield* registry.getReady(who)
        if (made) return made
        return yield* registry.refusal(who, yield* Clock.currentTimeMillis) ?? unmade(who.chartName)
      })
    }
    /** What a step runs with. It has no handlers while they are not made. */
    const present = (registry: Registry, who: Target) =>
      Effect.map(registry.getReady(who), (made) => made ?? idle(registry.require(who.chartName, who)))
    function reserve(target: Target, box: Mailbox) {
      return Effect.gen(function* () {
        return (box.grant ??= yield* store.reserve(whoOf(target)))
      })
    }
    /** What `body` uses stays open until it ends. */
    function using<A, E>(body: (used: Used, registry: Registry) => Effect.Effect<A, E>, from = registry) {
      return Effect.suspend(() => {
        const used = new Used()
        return Effect.ensuring(body(used, from.track(used)), Effect.sync(used.end))
      })
    }
    /** No migration reaches a machine that has ended or is about to. Read its
     * checkpoint with the release that saved it, if this worker still has it. */
    function releaseOf(reg: Registration, row: HeadRow, current = registry) {
      const now = { reg, registry: current }
      if (!row.seq || row.lineageJson === Protocol.canonical(reg.manifest)) return now
      const source = options.migrationSources?.find(
        (r) => isRegistration(r) && Protocol.canonical(r.manifest) === row.lineageJson,
      )
      return source ? { reg: source, registry: current.with(source) } : now
    }
    function mailbox<A, E>(
      who: Target,
      body: (env: Domain, row: HeadRow) => Effect.Effect<A, E>,
      ends: (row: HeadRow) => boolean = () => false,
    ): Call<A> {
      const owner = whoOf(who)
      return protect(
        owner,
        serial(owner, (box) =>
          using((used, registry) =>
            Effect.gen(function* () {
              valid(owner)
              if (closed) return yield* new Engine.RuntimeStopped(owner)
              const act = yield* present(registry, owner)
              const grant = yield* reserve(owner, box)
              const row = defined(yield* store.head(owner), "MissingReservation")
              if (row.epoch !== grant.epoch) return yield* new Engine.RuntimeStopped(owner)
              const opened = ends(row) ? releaseOf(act.reg, row, registry) : { reg: act.reg, registry }
              const { providers, requirements } = opened.reg.program
              const env: Domain = {
                registry: opened.registry,
                used,
                owner,
                act: { ...act, reg: opened.reg },
                epoch: grant.epoch,
                store,
                preparing,
                options: {
                  startId: row.startId,
                  trace: options.trace ?? true,
                  maximumDynamicOccurrencesPerInstance:
                    options.maximumDynamicOccurrencesPerInstance ?? 4096,
                },
              }
              const action = body(env, row)
              // The same book can be changed from independent consumer mailboxes.
              // Serialize only decisions that can touch a shared provider.
              return yield* providers.length || requirements.length
                ? sharedBook.withPermits(1)(action)
                : action
            }),
          ),
        ),
      )
    }
    /** Every handler that is interrupted goes through here. Work that starts at
     * the site that it leaves waits until it has cleaned up. */
    function stop(item: Active) {
      const { fiber } = item
      const site = siteOf(item)
      if (site && item.entered && !item.stopped) {
        const fibers = leaving.get(site) ?? new Set()
        leaving.set(site, fibers.add(fiber))
        fiber.addObserver(() => {
          fibers.delete(fiber)
          if (!fibers.size) leaving.delete(site)
        })
      }
      item.stopped = true
      fiber.interruptUnsafe()
    }
    /** The parked machines above a child, the highest first. */
    function parkedAbove(birth: BirthRow) {
      const { ancestors } = parse<{ ancestors: Target[] }>(birth.ancestryJson)
      return Effect.map(
        Effect.forEach(ancestors, (target) => store.head(target)),
        (rows) => rows.flatMap((row) => (row?.incidentId ? [row] : [])),
      )
    }
    /** The store saves nothing for a child below a parked machine. Name that
     * machine: the highest one that nobody is redriving, if there is one. Keep
     * the store's own error if the step may be saved, or if a machine above
     * cannot be read. */
    function belowParked(birth: BirthRow | undefined, error: Engine.StorageError) {
      return Effect.gen(function* () {
        if (!birth || error.operation !== "OwnershipFenceClosed" || error.phase !== "BeforeCommit")
          return yield* error
        const row = blocking(yield* Effect.mapError(parkedAbove(birth), () => error))
        return yield* row ? parked(row) : error
      })
    }
    const blocking = (above: readonly HeadRow[]) => above.find(({ resolving }) => !resolving) ?? above[0]
    function commit(
      env: Domain,
      state: State,
      birth: BirthRow | undefined,
      d: Decision,
      s: Stimulus | undefined,
      event: unknown,
      provenance: Engine.Provenance,
      extra: Extra,
      job?: DutyRow,
    ) {
      return Effect.gen(function* () {
        const { payload, input, stopped } = yield* prepare(
          env,
          state,
          birth,
          d,
          s,
          event,
          provenance,
          extra,
          job,
        )
        yield* Effect.uninterruptible(
          Effect.gen(function* () {
            yield* Effect.catchTag(store.commitStep(input), "StorageError", (e) => belowParked(birth, e))
            // An old machine that ends now owes work that this release can do.
            delete boxes.get(keyOf(env.owner))?.blocked
            if (input.status !== "running") yield* hasEnded(env.owner)
            for (const member of stopped) {
              const run = workId(member)
              preparing.delete(run)
              logged.delete(run)
              if (job?.id === run && s && "finish" in s) continue
              const item = active.get(member.ref)
              if (item?.job.id === run) stop(item)
            }
            yield* wake
          }),
        )
        return payload
      })
    }
    const declare = (chart: Declaration) =>
      operation(Engine.DeclareError)(
        Effect.gen(function* () {
          if (sealed) return yield* Effect.die(new TypeError("BrowserVocabularySealed"))
          if (!Statechart.isStatechart(chart))
            return yield* new Engine.InvalidRegistrable({ chartName: "", reason: "UnrecognizedChart" })
          const existing = registry.declared.get(chart.name)
          if (existing && existing !== chart)
            return yield* new Engine.ChartRegistrationConflict({ chartName: chart.name })
          registry.declared.set(chart.name, chart)
        }),
      )
    const register = (reg: unknown) =>
      operation(Engine.RegisterError)(
        Effect.gen(function* () {
          if (sealed) return yield* Effect.die(new TypeError("BrowserVocabularySealed"))
          if (!isRegistration(reg)) {
            if (Statechart.isStatechart(reg))
              return yield* new Engine.InvalidRegistrable({
                chartName: reg.name,
                reason: "MissingBindings",
              })
            return yield* new Engine.InvalidRegistrable({
              chartName: "",
              reason: "UnrecognizedRegistration",
            })
          }
          const { chart } = reg.program
          yield* declare(chart)
          registry.register(reg)
          yield* alarms.notify
        }),
      )

    function boot(
      env: Domain,
      row: HeadRow,
      birth: BirthRow | undefined,
      provenance: Engine.Provenance,
      now: number,
      id: string,
      input: Engine.StartInput | undefined,
      cancel: boolean,
      extra: Extra,
      sender?: Migration.Release,
    ) {
      const { owner, act, registry } = env,
        { reg } = act
      const schema = reg.program.chart.input
      return Effect.gen(function* () {
        const raw = birth ? parse<unknown>(birth.inputJson) : input?.input
        const digest = cancel && !birth ? undefined : Identity.digest(Protocol.canonical(raw))
        if (!cancel && !birth && (!!schema !== !!input || (input && input._tag !== "Input")))
          return yield* new Engine.MalformedInput(owner)
        const read = Effect.suspend(() =>
          schema
            ? Schema.decodeUnknownEffect(
                Schema.make<Schema.Codec<unknown, unknown, object, object>>(schema.ast),
              )(raw).pipe(
                Effect.provideContext(reg.context),
                Effect.mapError((error) => malformedInput(owner, schema, error)),
              )
            : Effect.void,
        )
        if (row.seq) {
          if (!birth && row.birthDigest !== digest) {
            // As in the client, input has to be valid before it can be other input.
            yield* read
            // An interrupt before the first start saves no digest, so there is no
            // earlier input to compare, also after a migration.
            if (row.birthDigest !== null) return yield* new Engine.InputMismatch(owner)
          }
          return
        }
        const decode = <A>(codec: Effect.Effect<A, Schema.SchemaError>) =>
          Effect.flatten(readMessage(reg, owner, row.seq, sender, codec))
        const value = cancel
          ? undefined
          : birth
            ? yield* decode(convert(reg, "decode", schema, raw))
            : yield* read
        const delegations = cancel
          ? {}
          : birth
            ? yield* decode(bindings(reg, "decode", reg.program.requirements, parse(birth.delegationsJson)))
            : routes(reg, owner)
        const facets = {
          ...(birth
            ? parse<{ ancestors: Target[]; depth: number }>(birth.ancestryJson)
            : { ancestors: [], depth: 0 }),
          delegations,
        }
        const state = yield* load(store, registry, reg, row, delegations)
        const s: Stimulus | undefined = cancel ? { _tag: birth ? "Cancel" : "Interrupt" } : undefined
        const d = yield* fold(env, undefined, s, value, facets, state.book, now, id, provenance)
        yield* commit(env, state, birth, d, s, { _tag: s?._tag ?? "Start" }, provenance, {
          ...extra,
          ...(digest !== undefined && { birthDigest: digest }),
        })
        return d.snapshot
      })
    }
    function complete(job: DutyRow) {
      const claim = claimOf(job)
      return Effect.andThen(store.completeDuty(claim.id, claim.epoch, claim.attempt), alarms.notify)
    }
    /** The open redrive of this machine, if it names this work or if no work is given. */
    function pendingResolution(row: HeadRow, job?: DutyRow) {
      return Effect.gen(function* () {
        if (!row.incidentId || !row.resolving) return
        const entry = yield* store.parkDisposition(whoOf(row), row.resolving)
        if (!entry || entry.incidentId !== row.incidentId) return
        const disposition = decodeDisposition(parse(entry.dispositionJson))
        return disposition.outcome === "Queued" && (!job || disposition.pending.includes(job.id))
          ? { disposition, commandJson: entry.commandJson }
          : undefined
      })
    }
    // A successful external replay can discharge an obligation without a
    // statechart step. Keep the receipt tied to the same incident and epoch.
    function finishExternal(job: DutyRow) {
      return mailbox(whoOf(job), (_env, row) => settledExternal(row, job))
    }
    function settledExternal(row: HeadRow, job: DutyRow) {
      return Effect.uninterruptible(
        Effect.gen(function* () {
          const replay = yield* pendingResolution(row, job)
          const claim = claimOf(job)
          const resolution =
            replay &&
            dispositionRow(
              { ...replay.disposition, seq: row.seq, outcome: "ReplayCommitted", pending: [] },
              replay.commandJson,
            )
          yield* store.completeDuty(job.id, claim.epoch, claim.attempt, resolution)
          yield* wake
        }),
      )
    }
    /** The parent of this child has left, and its Stop will retire this claim.
     * Keep the claim until then, as evidence that output could have been staged.
     * A redrive still needs its answer now, because an open incident holds the Stop. */
    function leaveToParent(row: HeadRow, job: DutyRow) {
      return Effect.gen(function* () {
        const replay = yield* pendingResolution(row, job)
        if (!replay) return
        const { disposition, commandJson } = replay
        yield* store.setResolving(
          whoOf(row),
          row.epoch,
          disposition.incidentId,
          disposition.requestId,
          true,
          {
            disposition: dispositionRow(
              { ...disposition, outcome: "ReplayCommitted", seq: row.seq, pending: [] },
              commandJson,
            ),
          },
        )
        yield* wake
      })
    }
    function open(who: Target) {
      return Effect.gen(function* () {
        let at = who
        const seen = new Set<string>()
        while (at.instanceId.startsWith("child-")) {
          if (seen.has(keyOf(at))) return reject("CyclicBirth")
          seen.add(keyOf(at))
          const edge = yield* store.ownership(at)
          if (!edge?.open) return false
          at = { chartName: edge.parentChartName, instanceId: edge.parentInstanceId }
        }
        return true
      })
    }

    function keyOfSend({ key, address, raw }: { key?: string; address: string; raw: unknown }) {
      if (key === undefined) return
      return { key, address, contentDigest: Identity.digest(Protocol.canonical(raw)) }
    }
    /** The receipt of an event that this machine has already applied. */
    function receiptOf(owner: Target, keyed: ReturnType<typeof keyOfSend>, now: number, sentKey?: string) {
      return Effect.gen(function* () {
        if (!keyed) return
        const { address, key, contentDigest } = keyed
        const receipt = yield* store.lookupReceipt(owner, address, key, contentDigest, now, sentKey)
        if (receipt instanceof Engine.Conflict || receipt instanceof Engine.ReceiptExpired)
          return yield* receipt
        return receipt
      })
    }
    /** Run one step. If a registration that it uses closes first, a failure does
     * not count, and saved work stays saved. */
    function apply(domain: Domain, row: HeadRow, cmd: Command): Call<Result | Unmade> {
      const run = whileOpen(domain.used.closed, step(domain, row, cmd))
      // The worker logs why its own work failed.
      if ("job" in cmd && cmd.job && !("replay" in cmd && cmd.replay)) return run
      // So does the line of accepted events.
      if (cmd.kind === "Send" && cmd.accepted !== undefined) return run
      return Effect.tapError(run, (error) => {
        const { chartName, instanceId } = domain.owner
        return error._tag === "RuntimeStopped"
          ? report(error, outcomes.closed, { chartName, instanceId, closed: error.chartName }, "Warn")
          : Effect.void
      })
    }
    function step(env: Domain, initial: HeadRow, cmd: Command): Call<Result | Unmade> {
      const { act, owner, registry, used } = env,
        { reg } = act
      return protect(
        owner,
        Effect.gen(function* () {
          let row = initial
          const now = yield* Clock.currentTimeMillis
          const job = "job" in cmd ? cmd.job : undefined
          const work = cmd.kind === "Work" ? cmd.task : undefined
          const savedReplay = "replay" in cmd ? cmd.replay : undefined
          const replay =
            savedReplay ?? (job && row.resolving ? yield* pendingResolution(row, job) : undefined)
          const accepted = cmd.kind === "Send" ? cmd.accepted : undefined
          const id = job?.id ?? accepted ?? crypto.randomUUID()
          const provenance: Engine.Provenance = job
            ? origin(job)
            : { _tag: "ExternalAdmission", admissionId: id }
          const stale = Effect.gen(function* () {
            if (job && cmd.kind !== "Deliver") {
              if (savedReplay) {
                if (cmd.kind === "Work") {
                  const resolved = dispositionRow(
                    { ...savedReplay.disposition, outcome: "ReplayCommitted", seq: row.seq, pending: [] },
                    savedReplay.commandJson,
                  )
                  if (
                    !(yield* store.setResolving(
                      owner,
                      env.epoch,
                      savedReplay.disposition.incidentId,
                      savedReplay.disposition.requestId,
                      true,
                      { disposition: resolved },
                    ))
                  )
                    return reject("StaleReplayResolution")
                  yield* wake
                }
              } else {
                yield* replay ? settledExternal(row, job) : complete(job)
              }
            }
            return { kind: "Stale" } as const
          })
          const keyed = cmd.kind === "Send" ? keyOfSend(cmd) : undefined
          const sentKey = cmd.kind === "Send" ? cmd.sentKey : undefined
          if (keyed && sentKey !== undefined) {
            const original = yield* receiptOf(owner, { ...keyed, key: sentKey }, now)
            if (original) return { kind: "Receipt", receipt: original } as const
            yield* admitKey(owner, "MessageId", keyed.key, keyed.address)
          }
          const saved = yield* receiptOf(owner, keyed, now, sentKey)
          if (saved) return { kind: "Receipt", receipt: saved } as const
          if (row.incidentId && !replay) return yield* parked(row)
          // The chart's registration has closed. Its handlers get nothing new, but
          // the results of work that already runs are still saved.
          if (
            isClosing(reg) &&
            (work ? !["Settlement", "Cancel"].includes(work.kind) : starts.has(cmd.kind))
          )
            return yield* stoppedAt(owner)
          const birth = owner.instanceId.startsWith("child-") ? yield* store.birth(owner) : undefined
          if (
            cmd.kind === "CancelChild" &&
            (!birth || birth.generation !== cmd.ref || birth.attempt !== cmd.attempt)
          )
            return reject("ChildMigrationAcknowledgementMismatch")
          let orphaned = false
          if (
            owner.instanceId.startsWith("child-") &&
            cmd.kind !== "CancelChild" &&
            work?.kind !== "Cancel" &&
            work?.kind !== "Expiry" &&
            cmd.kind !== "Expire" &&
            (!birth || !(yield* open(owner)))
          ) {
            if (job) return yield* stale
            // Only an operator interrupts a child, to clear its incident. Its
            // parent has left, so end it as the parent's Stop would have.
            if (cmd.kind !== "Interrupt" || !birth) {
              // Accepting a child's outcome closes the link too, so a finished child
              // keeps its status. Its parent ends any other.
              const status = isTerminal(row.status) ? row.status : "cancelled"
              return yield* new Engine.InstanceEnded({ ...owner, status })
            }
            orphaned = true
          }
          // A machine without handlers can end, but it can do nothing new. Nothing
          // that reaches an ended one needs any, or a child that its parent has left.
          // A redrive repeats work of a parked one.
          if (isIdle(act) && (!row.seq || row.status === "running" || replay) && needs(cmd))
            return { kind: "Unmade", who: owner } as const
          const consume: Extra =
            cmd.kind === "CancelChild"
              ? { cleanupEpoch: cmd.cleanupEpoch }
              : job && !savedReplay
                ? { consumeDuty: claimOf(job) }
                : accepted !== undefined
                  ? { consumeEvent: accepted }
                  : {}
          const interrupt =
            cmd.kind === "Interrupt" || cmd.kind === "CancelChild" || work?.kind === "Cancel"
          if (cmd.kind === "Start" || work?.kind === "Birth" || (!row.seq && interrupt)) {
            const frame = yield* boot(
              env,
              row,
              birth,
              provenance,
              now,
              id,
              cmd.kind === "Start" ? cmd.input : undefined,
              interrupt,
              consume,
              work?.sender,
            )
            if (!frame && job) return yield* stale
            if (interrupt) return { kind: "Interrupt", frame: defined(frame, "MissingInterrupt") } as const
            return {
              kind: "Start",
              ack: {
                outcome: frame ? "Started" : "AlreadyStarted",
                position: position(owner, frame?.seq ?? row.seq),
              },
            } as const
          }
          if (!row.seq) {
            if (birth) return yield* new Engine.InstanceNotStarted(owner)
            if (reg.program.chart.input || cmd.kind !== "Send") return { kind: "NotStarted" } as const
            yield* boot(env, row, undefined, provenance, now, id, undefined, false, {})
            row = defined(yield* store.head(owner), "MissingBirth")
          }
          // Only an expiry still changes a machine that has ended. Answer the rest
          // without its checkpoint, which this release may not be able to read.
          if (isTerminal(row.status)) {
            if (cmd.kind === "Send")
              return yield* new Engine.InstanceEnded({ ...owner, status: row.status })
            if ((job && work?.kind !== "Expiry") || cmd.kind === "CancelChild") return yield* stale
          }
          const state = yield* load(store, registry, reg, row)
          const frame = defined(state.frame, "MissingHead")
          if (
            frame._tag !== "Running" &&
            work?.kind !== "Expiry" &&
            cmd.kind !== "Expire" &&
            work?.kind !== "Settlement"
          ) {
            if (cmd.kind === "Interrupt") {
              if (replay) {
                const resolved = dispositionRow(
                  { ...replay.disposition, outcome: "Interrupted", seq: row.seq, pending: [] },
                  replay.commandJson,
                )
                if (
                  !(yield* store.setResolving(
                    owner,
                    env.epoch,
                    replay.disposition.incidentId,
                    replay.disposition.requestId,
                    true,
                    { disposition: resolved, interrupt: true },
                  ))
                )
                  return yield* stale
                yield* wake
              }
              return { kind: "Interrupt", frame } as const
            }
            if (cmd.kind === "Send")
              return yield* new Engine.InstanceEnded({
                ...owner,
                status: terminalStatus(frame._tag.toLowerCase()),
              })
            return yield* stale
          }
          const thrown = cmd.kind === "Deliver" ? cmd.thrown : undefined
          let failed: Cause.Cause<unknown> | undefined
          let s: Stimulus | undefined
          if (cmd.kind === "Send") s = { _tag: "Event", event: cmd.event, address: cmd.address }
          else if (interrupt)
            s = { _tag: work || cmd.kind === "CancelChild" || orphaned ? "Cancel" : "Interrupt" }
          else if (cmd.kind === "Deliver") s = yield* unpackPacket(registry, reg, frame, cmd.message)
          else if (cmd.kind === "Expire" || work?.kind === "Expiry") {
            const expiry =
              cmd.kind === "Expire" ? cmd : work?.kind === "Expiry" ? work : reject("InvalidExpiry")
            const p = defined(state.book[expiry.provider], "MissingExpiryProvider")
            const item = Object.values(p.retention).find((r) => r.generation === expiry.generation)
            if (!item) return yield* stale
            s = { _tag: "Expire", generation: item.generation, provider: p.id, key: item.key }
          } else if (work && job) {
            const received = yield* used.judge(
              yield* readMessage(reg, owner, row.seq, work.sender, stimulus(env, frame, work)),
            )
            if (Exit.isFailure(received)) {
              if (!birth) return yield* park(env, row, job, received.cause, replay)
              failed = received.cause
              s = { _tag: "Escalate", cause: Cause.die({ _tag: "ChildContractMismatch" }) }
            } else s = received.value
          }
          if (!s) return yield* stale
          // The deadline of a published key comes from its provider's handlers.
          if (s._tag === "Publish")
            for (const { provider } of s.outputs) {
              const p = state.book[provider]
              if (!p?.resource.expiration) continue
              // Reading the key has chosen a registration, maybe not the newest.
              if (!(yield* registry.getReady(p))) return { kind: "Unmade", who: whoOf(p) } as const
            }
          const decide = (step: Stimulus) =>
            fold(env, frame, step, undefined, frame.facets, state.book, now, id, provenance)
          let retried: Decision | undefined
          if (s._tag === "ChildOutcome" && Exit.isFailure(s.exit)) {
            const member = defined(Snapshot.member(frame, s.mount, s.key), "ChildMissing")
            const mount = reg.program.mounts[member.mount]!
            // Rebuild the parent's policy at the last committed evaluation. The
            // journal, absolute deadline and replacement wake share this transaction.
            if (mount.declaration.retry && member.childThrough === s.through) {
              const retry = yield* ActivityHost.retryChild(
                {
                  act,
                  member,
                  mount,
                  meta: { instanceId: owner.instanceId, seq: row.seq + 1, receivedAt: now, messageId: id },
                  provenance,
                  scope: act.scope,
                  current: () => true,
                  providers: () => state.book,
                  bindings: () => reject("ChildPolicyHasNoProviderHooks"),
                  submit: (step) =>
                    protect(
                      owner,
                      Effect.map(decide(step), (d) => {
                        s = step
                        retried = d
                        return d
                      }),
                    ),
                },
                s.exit,
                s.through,
              )
              if (!retry) act.retries.delete(member.ref)
            }
          }
          let d = retried
          if (!d) {
            const result = yield* used.judge(yield* Effect.exit(decide(s)))
            if (Exit.isFailure(result)) {
              if (!job || interrupted(result.cause)) return yield* Effect.failCause(result.cause)
              if (!birth) {
                // The rule that should have handled this failure failed too. Tell both.
                if (thrown)
                  withOriginal(
                    result.cause,
                    Cause.fromReasons([Cause.makeDieReason(thrown), ...result.cause.reasons]),
                  )
                return yield* park(env, row, job, result.cause, replay)
              }
              failed = result.cause
              s = { _tag: "Escalate", cause: Cause.die({ _tag: "ChildDecisionFailed" }) }
              d = yield* decide(s)
            } else d = result.value
          }
          if (d.outcome === "Gap") return deliveryGap()
          if (cmd.kind === "Deliver" && d.outcome === "Duplicate") return { kind: "Duplicate", d } as const
          if (!d.committed) return cmd.kind === "Send" ? ({ kind: "Refused" } as const) : yield* stale
          if (
            !birth &&
            job &&
            d.snapshot._tag === "Escalated" &&
            d.snapshot.cause &&
            Cause.hasDies(d.snapshot.cause)
          )
            // A child has told the log what it threw.
            return yield* park(env, row, job, withOriginal(d.snapshot.cause, thrown ?? Cause.empty), replay)
          const receipt = keyed
            ? Engine.CommandReceipt.make({
                ...keyed,
                outcome: "Handled",
                position: position(owner, d.meta.seq),
                ...(options.receiptTtlMs !== undefined && { expiresAt: now + options.receiptTtlMs }),
              })
            : undefined
          const event =
            cmd.kind === "Send"
              ? cmd.raw
              : cmd.kind === "Deliver" && s._tag === "Progress" && s.packet._tag === "Send"
                ? cmd.message.event
                : { _tag: s._tag }
          const end =
            cmd.kind !== "Deliver" ||
            "finish" in s ||
            d.plan.some((item) => item._tag === "Stop" && job && workId(item.member) === job.id)
          const clear =
            replay && end
              ? {
                  incidentId: replay.disposition.incidentId,
                  clearIncident: true,
                  disposition: dispositionRow(
                    {
                      ...replay.disposition,
                      outcome: interrupt ? "Interrupted" : "ReplayCommitted",
                      seq: d.meta.seq,
                      pending: [],
                    },
                    replay.commandJson,
                  ),
                }
              : undefined
          const reply: ReplyPlan | undefined =
            cmd.kind === "Send" && cmd.browser ? { plan: [], delegated: [] } : undefined
          const payload = yield* commit(
            reply ? { ...env, reply } : env,
            state,
            birth,
            d,
            s,
            event,
            provenance,
            {
              ...(end ? consume : {}),
              ...(receipt && { receipt }),
              ...(sentKey !== undefined && { sentKey }),
              ...(clear && { clearResolving: clear }),
            },
            job,
          )
          if (failed && job)
            yield* report(failed, outcomes.ended, { ...owner, ...placeOf(registry, active, job) })
          if (interrupt) return { kind: "Interrupt", frame: d.snapshot } as const
          return { kind: "Step", d, payload, ...(reply && { reply }) } as const
        }),
      )
    }
    /** Take a turn of the machine. If the step needs handlers that are not made,
     * wait for them outside of the turn, and take another one. It fails if they
     * cannot be made, unless it `stays`. The wait also ends with the machine. */
    function turns<A>(owner: Target, turn: Call<A | Unmade>, stays = false): Call<A> {
      return Effect.gen(function* () {
        while (true) {
          // Listen before the turn reads the machine, which can end right after.
          const ended = boxOf(owner).ended.wait()
          const result = yield* turn
          if (!isUnmade(result)) return result
          const { who } = result
          // An Activity saves its result in an uninterruptible region. It can
          // still be stopped here, where nothing of the result is saved.
          const over = yield* Effect.interruptible(
            Effect.raceFirst(
              Effect.as(keyOf(who) === keyOf(owner) ? awaitHandlers(who) : borrowHandlers(who), false),
              Effect.as(ended, true),
            ),
          )
          if (over || !registry.lacks(who)) continue
          const now = yield* Clock.currentTimeMillis
          const refusal = registry.refusal(who, now)
          if (stays) yield* Effect.interruptible(Effect.sleep(Math.max(100, registry.rests(who) - now)))
          else if (refusal) return yield* refusal
        }
      })
    }
    const submit = (owner: Target, cmd: Command): Call<Result> => {
      const kind = cmd.kind === "Work" ? cmd.task.kind : cmd.kind
      const expires = kind === "Expire" || kind === "Expiry"
      const cancels = kind === "Cancel" || kind === "CancelChild"
      const turn = <A>(body: (env: Domain, row: HeadRow) => Call<A>) =>
        mailbox(
          owner,
          body,
          (row) => cancels || kind === "Interrupt" || (expires && row.status !== "running"),
        )
      return turns(
        owner,
        expires || cancels ? turn((env, row) => apply(env, row, cmd)) : events.behind(owner, cmd, turn),
        // An Activity would have to run again for a result that is refused.
        cmd.kind === "Deliver" && !!cmd.job,
      )
    }
    /** `submit` for a call from outside. Calls keep their order while they wait. */
    function submitInLine(owner: Target, cmd: Command): Call<Result> {
      return Effect.suspend(() => boxOf(owner).line.withPermits(1)(submit(owner, cmd)))
    }
    /** Whether another release than the one here saved this machine. */
    const isForeign = (row: HeadRow) =>
      row.seq > 0 && row.lineageJson !== Protocol.canonical(registry.require(row.chartName).manifest)
    /** Whether this machine takes no step until it is resolved or upgraded. */
    const stands = (row: HeadRow, foreign = isForeign(row)) =>
      row.incidentId !== null || (foreign && !isTerminal(row.status))
    /** Whether this machine cannot take an event because its handlers are not made. */
    const lacks = (row: HeadRow) => !isTerminal(row.status) && registry.lacks(row)
    /** Start to make the handlers of a machine, or look again once the next try may
     * begin. */
    function revisitHandlers(who: Target, now: number) {
      return Effect.andThen(makeHandlers(who), () =>
        Effect.sync(() => {
          const rests = registry.lacks(who) ? registry.rests(who) : 0
          if (rests > now) revisit = Math.min(revisit ?? Infinity, rests)
        }),
      )
    }
    const events = yield* AcceptedEvents.make({
      store,
      scope: handlers,
      notify: alarms.notify,
      closed: () => closed,
      protect,
      mailbox,
      within: (env, step) =>
        using(
          (used, registry) => step({ ...env, used, registry: registry.keep(env.owner, env.act) }),
          env.registry,
        ),
      apply,
      stands,
      lacks,
      makeHandlers: revisitHandlers,
      refused: warnRefused,
      decode: ({ act, owner }, raw) => admitted(act.reg, owner, raw),
      visit: (owner) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) => {
          const reg = registry.charts.open(owner.chartName)
          return reg ? visit(owner, reg, now) : Effect.void
        }),
      belowParked: (owner) =>
        Effect.gen(function* () {
          const birth = owner.instanceId.startsWith("child-") ? yield* store.birth(owner) : undefined
          const row = birth && blocking(yield* parkedAbove(birth))
          // Nothing waits for a parent that has left.
          if (row && (yield* open(owner))) return yield* parked(row)
        }),
      redriven: (job) =>
        Effect.gen(function* () {
          const sender = yield* store.head(whoOf(job))
          return !!sender && !!(yield* pendingResolution(sender, job))
        }),
    })
    /** Store an event for a machine that may be busy, and return. */
    function accept(who: Target, { raw, address, key }: { raw: unknown; address: string; key?: string }) {
      const owner = whoOf(who)
      const keyed = { raw, ...(key !== undefined && { key }) }
      return Effect.gen(function* () {
        const { program } = registry.require(owner.chartName)
        if (closed) return yield* new Engine.RuntimeStopped(owner)
        const now = yield* Clock.currentTimeMillis
        if (yield* receiptOf(owner, keyOfSend({ ...keyed, address }), now)) return
        yield* events.accept(owner, keyed, !program.chart.input)
      })
    }
    function start(chartName: string, instanceId: string, input?: Engine.StartInput) {
      const who = { chartName, instanceId }
      return operation(Engine.StartError)(
        protect(
          who,
          Effect.gen(function* () {
            valid(who, true)
            const checked = yield* startInput(who, input)
            const answer = yield* submitInLine(who, { kind: "Start", ...(checked && { input: checked }) })
            return answer.kind === "Start" ? answer.ack : reject("InvalidStartReply")
          }),
        ),
      )
    }
    function interrupt(chartName: string, instanceId: string) {
      const who = { chartName, instanceId }
      return operation(Engine.InterruptError)(
        protect(
          who,
          Effect.gen(function* () {
            valid(who, true)
            const answer = yield* submit(who, { kind: "Interrupt" })
            return answer.kind === "Interrupt" ? answer.frame : reject("InvalidInterruptReply")
          }),
        ),
      )
    }
    function command(
      who: Target,
      input: unknown,
      opts?: {
        readonly messageId?: string
        readonly primaryKeyHeader?: string
        readonly browser?: boolean
        readonly discard?: boolean
      },
    ) {
      return operation(Engine.SendError)(
        protect(
          who,
          Effect.gen(function* () {
            valid(who)
            const raw = yield* Effect.try({
              try: () => wireSafe(input, true),
              catch: () => new Engine.MalformedEvent(who),
            })
            const { event, address, derived } = yield* admitted(registry.open(who), who, raw)
            const carried = record(input) ? input[Engine.EventPrimaryKeyTypeId] : undefined
            const assertion = record(input) ? input[PrimaryKeyAssertionTypeId] : undefined
            if (carried !== undefined && typeof carried !== "string")
              return yield* new Engine.MalformedEvent(who)
            if (opts?.messageId !== undefined && carried !== undefined && opts.messageId !== carried)
              return yield* keyMismatch(who, address)
            const key = opts?.messageId ?? carried
            // A retry from a previous worker must still agree with its own
            // header and assertion. A different key can only recover a receipt.
            if (
              key !== undefined &&
              key !== derived &&
              (assertion === undefined || assertion === key) &&
              (opts?.primaryKeyHeader === undefined ||
                opts.primaryKeyHeader === deriveBrowserEventPrimaryKey(address, key)) &&
              (derived !== null || assertion !== undefined || opts?.primaryKeyHeader !== undefined)
            ) {
              yield* admitKey(who, "MessageId", key, address)
              const receipt = yield* receiptOf(
                who,
                keyOfSend({ raw, address, key }),
                yield* Clock.currentTimeMillis,
              )
              if (receipt) return opts?.discard ? undefined : ({ kind: "Receipt", receipt } as const)
            }
            if (assertion !== undefined && assertion !== derived) return yield* keyMismatch(who, address)
            const expected = derived === null ? undefined : deriveBrowserEventPrimaryKey(address, derived)
            if (opts?.primaryKeyHeader !== undefined && opts.primaryKeyHeader !== expected)
              return yield* new Engine.GenerationProtocolFailure({
                generation,
                reason: "ProviderIdentityHeaderViolation",
                evidence: [{ kind: "Fail", index: 0 }],
              })
            if (key !== undefined && derived !== null && key !== derived)
              return yield* keyMismatch(who, address)
            const effective = derived ?? key
            yield* admitKey(who, "MessageId", effective, address)
            const sent = { raw, address, ...(effective !== undefined && { key: effective }) }
            if (opts?.discard) return yield* accept(who, sent)
            return yield* submitInLine(who, {
              kind: "Send",
              event,
              ...sent,
              ...(opts?.browser && { browser: true }),
            })
          }),
        ),
      )
    }
    function send(
      chartName: string,
      instanceId: string,
      event: unknown,
      opts: Engine.DiscardSendOptions,
    ): Effect.Effect<void, Engine.SendError>
    function send(
      chartName: string,
      instanceId: string,
      event: unknown,
      opts?: Engine.SendOptions,
    ): Effect.Effect<Engine.SendAck, Engine.SendError>
    function send(
      chartName: string,
      instanceId: string,
      event: unknown,
      opts?: Engine.DiscardSendOptions | Engine.SendOptions,
    ): Effect.Effect<void | Engine.SendAck, Engine.SendError> {
      const who = { chartName, instanceId }
      return Effect.map(command(who, event, opts), (answer) => {
        if (!answer) return
        if (answer.kind === "Receipt") return answer.receipt
        if (answer.kind === "Refused" || answer.kind === "NotStarted") return { outcome: answer.kind }
        if (answer.kind !== "Step") return reject("InvalidSendReply")
        return {
          outcome: "Handled" as const,
          position: position(who, answer.d.meta.seq),
          meta: answer.d.meta,
          result: answer.d,
        }
      })
    }
    function wireSend(
      who: Target,
      input: unknown,
      opts?: {
        readonly messageId?: string
        readonly primaryKeyHeader?: string
        readonly discard?: boolean
      },
    ): Effect.Effect<WireSendReply | void, Engine.SendError> {
      return Effect.map(command(whoOf(who), input, { ...opts, browser: true }), (answer) => {
        if (!answer) return
        if (answer.kind === "Receipt") return answer
        if (answer.kind === "Refused" || answer.kind === "NotStarted") return { kind: answer.kind }
        if (answer.kind !== "Step") return reject("InvalidSendReply")
        const { d } = answer
        const { plan, delegated } = defined(answer.reply, "MissingReplyPlan")
        return {
          kind: "Step",
          position: position(who, d.meta.seq),
          meta: d.meta,
          outcome: d.outcome,
          committed: d.committed,
          microsteps: d.microsteps,
          trace: d.trace ?? [],
          family: d.family,
          plan,
          ...(delegated.length && { delegated }),
          snapshot: answer.payload,
        }
      })
    }

    function snapshot(
      reg: Registration,
      seq: number,
      frame: WireFrame,
      members: Iterable<MemberPut>,
      providers: WireSnapshotPayload["providers"],
    ) {
      const facets: Record<string, unknown> = Object.create(null)
      for (const n of reg.program.nodes)
        if (Object.hasOwn(frame.states, n.id)) facets[n.path] = frame.states[n.id]
      const byKind: Record<"Activity" | "Timer" | "Child", object[]> = {
        Activity: [],
        Timer: [],
        Child: [],
      }
      function add(id: string, stored: unknown) {
        const m = reg.program.mounts.find((m) => m.id === id)
        if (m && m.site.kind !== "Provider" && stored && typeof stored === "object") {
          const { ref, key, attempt, status, deadline, revision, microstep, ordinal } = parse<StoredMember>(
            json(stored),
          )
          byKind[m.site.kind].push({
            occurrence: m.name,
            statePath: reg.program.nodes[m.owner]!.path,
            ref,
            key,
            attempt,
            status,
            deadline,
            position: { revision, microstep, ordinal },
          })
        }
      }
      for (const [id, c] of Object.entries(frame.work)) add(id, c.single)
      for (const row of members) add(row.mountId, parse(row.memberJson))
      return Object.freeze({
        _tag: frame.status,
        seq,
        facets,
        configuration: Object.keys(facets),
        history: Object.keys(frame.history),
        children: byKind.Child,
        activities: byKind.Activity,
        timers: byKind.Timer,
        ...(providers.length && {
          providers: Object.fromEntries(providers.map((p) => [p.providerId, parse<unknown>(p.ledgerJson)])),
        }),
        ...(frame.status === "Done" && { value: frame.result }),
        ...((frame.status === "Error" || frame.status === "Escalated") && { cause: frame.result }),
      })
    }
    /** The ledgers that a step names, by the revision that it saw. */
    function seen(payload: WireSnapshotPayload, rows: readonly ProviderLedgerRow[] | undefined) {
      const { providers } = parse<WireFrame>(payload.headJson)
      return Object.entries(providers).map(([providerId, revision]) => {
        const row = rows?.find((r) => r.providerId === providerId)
        if (row?.revision !== revision) return reject("HistoryGap")
        return { providerId, revision, ledgerJson: row.ledgerJson }
      })
    }
    function gap(owner: Target, expected: number, observed: number) {
      return new Engine.ChangesHistoryGap({
        ...owner,
        expected: Number.isSafeInteger(expected) ? expected : 0,
        observed,
      })
    }

    const retained = Math.max(0, Math.min(store.retention, options.retention ?? store.retention))
    function read<A, E>(
      who: Target,
      fn: (reg: Registration, head: HeadRow | undefined) => Effect.Effect<A, E>,
    ) {
      return protect(
        who,
        serial(who, () =>
          Effect.gen(function* () {
            valid(who)
            const reg = registry.require(who.chartName)
            const action = Effect.gen(function* () {
              return yield* fn(reg, yield* store.head(who))
            }).pipe(
              // `load` found that an upgrade was saved in the middle of this.
              Effect.retry({
                while: (error) => error instanceof Engine.StorageError && error.operation === movedOn,
                times: 3,
              }),
            )
            return yield* reg.program.providers.length ? sharedBook.withPermits(1)(action) : action
          }),
        ),
        "Read",
      )
    }
    function current(
      who: Target,
      after?: number,
      resume = false,
      ended = false,
    ): Call<{ snapshot: Snapshot.Frame; payload: WireSnapshotPayload; revision: number }> {
      return Effect.gen(function* () {
        while (true) {
          const wait = pulse.wait()
          const value = yield* read(who, (reg, row) =>
            Effect.gen(function* () {
              if (!row?.seq) return yield* new Engine.InstanceNotStarted(who)
              if (row.incidentId) return yield* parked(row)
              if (row.status === "running" && !(yield* open(who))) return
              if (after !== undefined) {
                if (!Number.isSafeInteger(after) || after < 1 || after > row.seq)
                  return yield* gap(who, after, row.seq)
                if (
                  resume &&
                  (after <= row.seq - retained || !(yield* store.stepsRange(who, after, after, 1)).length)
                )
                  return yield* gap(who, after, row.seq)
              }
              const opened = ended ? releaseOf(reg, row) : { reg, registry }
              const state = yield* load(store, opened.registry, opened.reg, row, {}, false)
              let payload = state.payload
              let snapshot = defined(state.frame, "MissingHead")
              if (after !== undefined && after + 1 < row.seq) {
                for (const step of yield* store.stepsDesc(who, after + 2, row.seq, row.seq - after - 1)) {
                  if (payload.seq !== step.seq) return yield* gap(who, payload.seq, step.seq)
                  payload = rewindFrame(payload, parse(step.undoJson))
                }
                if (payload.seq !== after + 1) return yield* gap(who, after + 1, payload.seq)
                const [ledgers] = yield* store.providerLedgersAt(who, [payload.seq])
                payload = { ...payload, providers: seen(payload, ledgers) }
                snapshot = yield* decodeWireSnapshot(reg, who.instanceId, payload, registry)
              }
              return {
                snapshot,
                payload,
                revision: payload.providers.reduce((sum, p) => sum + p.revision, 0),
              }
            }),
          )
          if (value) return value
          yield* wait
        }
      })
    }
    const readSnapshot: Engine.Driver["snapshot"] = (chartName, instanceId) =>
      operation(Engine.SnapshotError)(Effect.map(current({ chartName, instanceId }), (r) => r.snapshot))
    function changes(who: Target, start?: number) {
      return Stream.unfold<
        number | undefined,
        { snapshot: Snapshot.Frame; payload: WireSnapshotPayload; revision: number },
        Engine.ChangesError,
        never
      >(start, (after) =>
        operation(Engine.ChangesError)(
          Effect.gen(function* () {
            while (true) {
              const wait = pulse.wait()
              const next = yield* current(who, after, start === after)
              if (next.snapshot.seq !== after) return [next, next.snapshot.seq] as const
              if (next.snapshot._tag !== "Running") return
              yield* wait
            }
          }),
        ),
      ).pipe(Stream.takeUntil(({ snapshot }) => snapshot._tag !== "Running"))
    }
    function observeLedger(who: Target) {
      return Stream.unfold<
        string | undefined,
        { snapshot: Snapshot.Frame; payload: WireSnapshotPayload; revision: number },
        Engine.SnapshotError,
        never
      >(undefined, (token) =>
        operation(Engine.SnapshotError)(
          Effect.gen(function* () {
            while (true) {
              const wait = pulse.wait()
              const next = yield* current(who)
              const stamp = next.snapshot.seq + "/" + next.revision
              if (stamp !== token) return [next, stamp] as const
              yield* wait
            }
          }),
        ),
      ).pipe(
        Stream.takeUntil(
          ({ snapshot }) =>
            snapshot._tag !== "Running" &&
            Object.values(snapshot.facets.providers).every(
              (p) => !p.ledger.entries.length && !Object.keys(p.retention).length,
            ),
        ),
      )
    }
    const ledger = ({
      snapshot,
      revision,
    }: {
      snapshot: Snapshot.Frame
      revision: number
    }): Engine.Ledger =>
      Object.freeze({
        snapshot,
        revision,
        providers: Object.freeze(Object.values(snapshot.facets.providers)),
      })
    const views =
      (limit?: number): Engine.Driver["observeView"] =>
      (surface, instanceId, view, opts) => {
        const who = { chartName: surface.chart.name, instanceId }
        if (!isView(surface)) return Stream.fail(new Engine.UnknownView({ ...who, view }))
        const frames = Stream.unfold<number | undefined, Snapshot.Frame, Engine.ViewError, never>(
          undefined,
          (prior) =>
            operation(Engine.ViewError)(
              Effect.gen(function* () {
                while (true) {
                  const next = pulse.wait()
                  const snapshot = yield* readSnapshot(who.chartName, who.instanceId)
                  if (prior !== snapshot.seq) return [snapshot, snapshot.seq] as const
                  if (snapshot._tag !== "Running") return
                  yield* next
                }
              }),
            ),
        ).pipe(Stream.takeUntil((snapshot) => snapshot._tag !== "Running"))
        return viewFrames(frames, who, opts?.after, limit).pipe(
          Stream.mapEffect((snapshot) =>
            operation(Engine.ViewError)(
              projectView(surface, view, snapshot).pipe(
                Effect.provideContext(registry.require(who.chartName).context),
                Effect.map((value) => ({ position: position(who, snapshot.seq), value })),
              ),
            ),
          ),
          Stream.changesWith((a, b) => Protocol.same(a.value, b.value)),
        )
      }

    const timeline: Engine.Driver["timeline"] = (chartName, instanceId, options) => {
      const who = { chartName, instanceId }
      return operation(Engine.TimelineError)(
        read(who, (reg, row) =>
          Effect.gen(function* () {
            const entries: Engine.Row[] = []
            const size = Math.min(1000, Math.max(1, options?.limit ?? 100))
            if (!row?.seq || retained === 0) return { entries }
            const first = (yield* store.stepsRange(who, 1, row.seq, 1))[0]
            if (!first) return { entries }
            const from = Math.max(first.seq, options?.fromSeq ?? 1, row.seq - retained + 1)
            if (from > row.seq) return { entries }
            let { payload } = yield* load(store, registry, reg, row, {}, false)
            const steps = yield* store.stepsDesc(who, from, row.seq, row.seq - from + 1)
            const page = steps.flatMap((s) => (s.seq < from + size ? [s.seq] : []))
            const ledgers = new Map(
              (yield* store.providerLedgersAt(who, page)).map((rows, i) => [page[i], rows]),
            )
            for (const step of steps) {
              if (step.seq !== payload.seq) return reject("HistoryGap")
              const reverse = parse<Reverse>(step.undoJson)
              if (step.seq < from + size)
                entries.push({
                  seq: step.seq,
                  occurredAt: step.occurredAt,
                  event: parse(step.eventJson),
                  trace: parse(step.traceJson),
                  rules: step.rules ?? null,
                  provenance: parse(step.provenanceJson),
                  snapshot: snapshot(
                    reg,
                    step.seq,
                    parse(payload.headJson),
                    payload.members,
                    seen(payload, ledgers.get(step.seq)),
                  ),
                })
              if (step.seq > from) payload = rewindFrame(payload, reverse)
            }
            entries.reverse()
            return {
              entries,
              ...(entries.length === size && { next: entries.at(-1)!.seq + 1 }),
            }
          }),
        ),
      )
    }
    const driver: Engine.Driver = {
      declare,
      register,
      start,
      send,
      interrupt,
      timeline,
      observeView: views(),
      snapshot: readSnapshot,
      readView: (...args) => views(timeout)(...args).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
      resourceLedger: (chartName, instanceId) =>
        operation(Engine.SnapshotError)(Effect.map(current({ chartName, instanceId }), ledger)),
      observeLedger: (chartName, instanceId) =>
        Stream.map(observeLedger({ chartName, instanceId }), ledger),
      changes: (chartName, instanceId, opts) =>
        Stream.map(changes({ chartName, instanceId }, opts?.after?.seq), ({ snapshot }) => ({
          cursor: { seq: snapshot.seq },
          snapshot,
        })),
      awaitTerminal: (chartName, instanceId) =>
        operation(Engine.ChangesError)(
          Effect.gen(function* () {
            while (true) {
              const next = pulse.wait()
              const { snapshot } = yield* current({ chartName, instanceId })
              if (snapshot._tag !== "Running") return snapshot
              yield* next
            }
          }),
        ),
    }

    function park(env: Domain, row: HeadRow, job: DutyRow, failed: Cause.Cause<unknown>, replay?: Replay) {
      const { owner, epoch } = env
      const cause = evidence(failed)
      return Effect.gen(function* () {
        const incidentId = newIncidentId()
        const local = [...(yield* store.listDuties(owner)), ...(yield* store.acceptedEvents(owner))]
        // `commitPark` does not hold back a Stop.
        const others = local.filter((j) => j.status === "failed" || (j.kind !== "Stop" && !outbound(j)))
        const jobs = [job, ...others.filter((j) => j.id !== job.id)]
        // Other work can fail while a redrive runs. The new incident ends that redrive too.
        replay ??= yield* pendingResolution(row)
        const source = whoOf(job)
        const duties = jobs.map((j) => {
          const duty: Engine.Duty = {
            id: j.id,
            kind: j.kind,
            source: j.source,
            owner,
            seq: j.seq,
            actionIndex: j.actionIndex,
            destination: j.destination,
            state: j.id === job.id || j.status === "failed" ? "Failed" : "Deferred",
            attempts: j.attempts,
            ...(j.id === job.id && { failure: cause }),
          }
          return {
            ...owner,
            incidentId,
            dutyId: j.id,
            seq: j.seq,
            actionIndex: j.actionIndex,
            // A redrive needs the delivery of failed work. An accepted event does not fail,
            // and there can be many. Its data must not stay here once it is applied.
            dutyJson: json(j.source === "Held" ? duty : { ...duty, delivery: j }),
          }
        })
        const resolution =
          replay &&
          dispositionRow(
            { ...replay.disposition, outcome: "StillParked", pending: jobs.map((j) => j.id) },
            replay.commandJson,
          )
        const localClaim = keyOf(source) === keyOf(owner)
        yield* store.commitPark({
          ...(localClaim && { failedDuty: job }),
          ...(resolution && { resolution }),
          target: owner,
          epoch,
          incident: {
            ...owner,
            incidentId,
            seq: row.seq,
            causeJson: json({ cause, ...Incident.context(owner, job.kind, job.id, origin(job)) }),
            occurredAt: yield* Clock.currentTimeMillis,
          },
          duties,
        })
        // The next write can fail as well, so log this now.
        for (const { id } of jobs) logged.delete(id)
        const at = { ...owner, ...placeOf(registry, active, job), incidentId }
        const told = yield* report(failed, outcomes.parked, at)
        if (!told && job.kind === "ChildOutcome") yield* reportChild(source, at)
        // A redrive runs the failed work again and waits for its handler, so stop
        // that one too. After a discarded send it can still run. This fiber can be
        // part of the work that it stops, so do not let that keep back the rest.
        yield* Effect.uninterruptible(
          Effect.gen(function* () {
            for (const item of active.values())
              if (item.owner === keyOf(owner) && item.job.kind === "Activity") stop(item)
            yield* wake
          }),
        )
        // The journal now owns the exact failed packet. A child outbox
        // must not block its parent lane after handing the packet over.
        if (!localClaim && !replay) yield* complete(job)
        return { kind: "Parked", incidentId } as const
      })
    }
    function incidents(chartName: string, lookup?: { target: Target; incidentId: string }) {
      return Effect.map(Effect.tapError(store.parkIncidents(chartName, lookup), reportRefused), (rows) =>
        rows
          .filter(({ incident }) => lookup || !incident.instanceId.startsWith("child-"))
          .map(({ incident: i, duties }) =>
            Schema.decodeUnknownSync(Engine.Incident)({
              target: whoOf(i),
              incidentId: i.incidentId,
              seq: i.seq,
              occurredAt: i.occurredAt,
              ...(Array.isArray(parse(i.causeJson))
                ? { cause: parse(i.causeJson), ...Incident.context(whoOf(i), "Engine", i.incidentId) }
                : parse<object>(i.causeJson)),
              duties: duties.map((d) => parse(d.dutyJson)),
            }),
          ),
      )
    }
    function resolve(request: Engine.ParkRequest, interrupt: boolean) {
      const { target, expectedIncidentId: incidentId, dutyId } = request
      return operation(Engine.ResolveError)(
        turns(
          target,
          mailbox(
            target,
            (env, row) =>
              Effect.gen(function* () {
                yield* admitRequest(target, request.requestId)
                const requestId = request.requestId ?? crypto.randomUUID()
                const conflict = () =>
                  Effect.flatMap(store.head(target), (head) =>
                    Effect.fail(
                      new Engine.ParkIncidentConflict({
                        ...target,
                        expected: incidentId,
                        ...(head?.incidentId && { current: head.incidentId }),
                      }),
                    ),
                  )
                const commandJson = Protocol.canonical({ ...request, requestId, interrupt })
                const prior = yield* store.parkDisposition(target, requestId)
                if (prior) {
                  if (prior.commandJson !== commandJson) return yield* conflict()
                  return decodeDisposition(parse(prior.dispositionJson))
                }
                if (row.incidentId !== incidentId || (interrupt ? dutyId !== undefined : row.resolving))
                  return yield* conflict()
                const [record] = yield* store.parkIncidents(target.chartName, { target, incidentId })
                const selected = record?.duties
                  .map((r) => parse<Engine.Duty & { delivery: DutyRow }>(r.dutyJson))
                  .find((d) => d.state === "Failed" && (!dutyId || d.id === dutyId))
                if (!selected) return yield* conflict()
                const job = selected.delivery
                const local = keyOf(job) === keyOf(target)
                // Local work runs from its live duty. Only a child's packet, whose
                // duty is gone, runs from the journal.
                const live = local ? (yield* store.listDuties(target)).find((d) => d.id === job.id) : job
                const task = live && taskOf(live)
                const queued: Engine.Disposition = {
                  target,
                  requestId,
                  incidentId,
                  outcome: "Queued",
                  seq: row.seq,
                  pending: [job.id],
                }
                const replay = { disposition: queued, commandJson }
                if (interrupt) {
                  // Commit Interrupt (or terminal park-clear) + Interrupted disposition in ONE
                  // transaction without pre-marking head.resolving or re-enabling failed work.
                  const replaced = Effect.map(store.head(target), (head) => head?.incidentId !== incidentId)
                  const result = yield* Effect.catchTag(
                    apply(env, row, { kind: "Interrupt", replay }),
                    "StorageError",
                    // Another machine can take the redriven work, and so end the
                    // incident, after this one read its own row. An interrupt that
                    // may have been saved ends the incident too, so that is no conflict.
                    (error) =>
                      Effect.flatMap(replaced, (gone) =>
                        gone && error.phase === "BeforeCommit" ? conflict() : Effect.fail(error),
                      ),
                  )
                  if (result.kind !== "Interrupt")
                    return (yield* replaced) ? yield* conflict() : reject("MissingInterrupt")
                } else if (!live) return yield* conflict()
                else if (!task) {
                  return yield* new Engine.CheckpointIncompatible({
                    ...target,
                    seq: row.seq,
                    artifact: "Duty",
                    phase: "BeforeCommit",
                    evidence: [],
                  })
                } else if (local) {
                  if (
                    !(yield* store.setResolving(target, env.epoch, incidentId, requestId, false, {
                      disposition: dispositionRow(queued, commandJson),
                      dutyId: job.id,
                    }))
                  )
                    return yield* conflict()
                  // The scheduler reclaims local work in the current epoch. Its commit
                  // consumes that claim before the deferred duties become eligible.
                  return queued
                } else {
                  // A child handed its delivery to this journal. Apply it directly so commitStep
                  // or commitPark commits the final disposition atomically without stranding
                  // head.resolving if the worker restarts mid-replay.
                  const result = yield* apply(env, row, { kind: "Work", task, job, replay })
                  if (isUnmade(result)) return result
                }
                const done = defined(yield* store.parkDisposition(target, requestId), "MissingResolution")
                return decodeDisposition(parse(done.dispositionJson))
              }),
            () => interrupt,
          ),
        ),
      )
    }
    const ops: Engine.Ops = {
      redriveOutbox: (chartName, instanceId, ids) =>
        operation(Engine.ResolveError)(
          protect(
            { chartName, instanceId },
            Effect.suspend(() => {
              valid({ chartName, instanceId })
              registry.require(chartName)
              return Effect.tap(store.redriveOutbox({ chartName, instanceId }, ids), () => wake)
            }),
          ),
        ),
      listParked: (chartName) => incidents(chartName),
      incident: (target, incidentId) =>
        Effect.map(incidents(target.chartName, { target, incidentId }), (all) => all[0]),
      disposition: (target, id) =>
        Effect.map(Effect.tapError(store.parkDisposition(target, id), reportRefused), (row) =>
          row ? decodeDisposition(parse(row.dispositionJson)) : undefined,
        ),
      // The store can save the request and lose the answer, so wake the scan then too.
      redriveParked: (r) => Effect.ensuring(resolve(r, false), wake),
      interruptParked: (r) => Effect.ensuring(resolve(r, true), wake),
    }

    /** The unfinished releases that a start must still wait for. Read the owed
     * cleanup last, so that a grant released in between counts twice, not never. */
    const occupied = (claims: readonly Protocol.Claim[]) =>
      Effect.gen(function* () {
        const holders: ActivityHost.Holder[] = []
        for (const { provider, id } of claims) {
          const owed = Effect.map(store.providerObligations(provider), (rows) =>
            rows.filter((row) => row.kind === "Release"),
          )
          if (!(yield* owed).length) continue
          const { ledgerJson } = defined(yield* store.providerLedger(provider), "MissingProvider")
          const held = yield* owed
          const ledger = parse<Parameters<typeof Protocol.vacant>[0]>(ledgerJson)
          const releases = held.map((row) => row.payloadJson)
          if (Protocol.vacant(ledger, id, releases)) continue
          for (const row of held) holders.push({ ...whoOf(row), provider })
        }
        return holders
      })
    function runActivity(
      job: DutyRow,
      task: Extract<Task, { kind: "Activity" }>,
      live: () => boolean,
      turn: Effect.Effect<unknown>,
      used: Used,
    ): Call<void> {
      const owner = whoOf(job)
      const registry = tracked(used)
      return protect(
        owner,
        Effect.gen(function* () {
          yield* awaitHandlers(owner)
          const { state, env } = yield* mailbox(owner, (env, row) =>
            Effect.map(load(store, registry.keep(owner, env.act), env.act.reg, row), (state) => ({
              state,
              env,
            })),
          )
          // They cannot be made, or a newer registration came in between.
          if (isIdle(env.act)) return yield* unmade(owner.chartName)
          const { act, epoch } = env,
            { reg } = act
          const alias =
            state.frame &&
            aliasesOf(state.frame).find((a) => a.ref === task.ref && a.origin === task.mountId)
          const m = mount(reg, alias?.destination ?? task.mountId)
          let member = state.frame && Snapshot.member(state.frame, m.index, task.key)
          if (
            !member ||
            member.status !== "Running" ||
            member.ref !== task.ref ||
            member.attempt !== task.attempt
          )
            return yield* finishExternal(job)
          // A second delivery of this work can take its place in the table.
          const item = () => defined(active.get(task.ref), "MissingWork")
          item().at ??= member
          const leave = mailbox(owner, (_env, row) => leaveToParent(row, job))
          if (!(yield* open(owner))) return yield* leave
          // Work that was replaced before it could start must not wait here. Its
          // own releaseGrant waits for this fiber.
          yield* turn
          yield* ActivityHost.vacancy(owner, member, state.book, occupied, () => {
            const freed = pulse.wait()
            return (duration) => freed.pipe(Effect.timeoutOrElse({ duration, orElse: () => Effect.void }))
          })
          if (!live()) return
          // The parent can leave during these waits, before its Stop gets here.
          if (!(yield* open(owner))) return yield* leave
          const ordered = yield* Semaphore.make(1)
          const place = () => ({ ...owner, ...placeOf(registry, active, job) })
          function send(s: Stimulus): Call<Decision> {
            return ordered.withPermits(1)(
              protect(
                owner,
                Effect.gen(function* () {
                  const thrown =
                    "exit" in s && Exit.isFailure(s.exit) && Cause.hasDies(s.exit.cause)
                      ? s.exit.cause
                      : undefined
                  const tell = (outcome: string) =>
                    thrown ? report(thrown, outcome, place()) : Effect.void
                  if (!live()) return yield* Effect.andThen(tell(outcomes.late), Effect.interrupt)
                  const result = yield* protect(owner, packet(registry, reg, s)).pipe(
                    Effect.flatMap((message) =>
                      submit(owner, { kind: "Deliver", message, job, ...(thrown && { thrown }) }),
                    ),
                    Effect.tapCause(() =>
                      thrown
                        ? once(job, "failure", report(thrown, outcomes.unanswered, place()))
                        : Effect.void,
                    ),
                  )
                  if (result.kind === "Duplicate") return result.d
                  if (result.kind === "Step") {
                    yield* tell(result.d.snapshot._tag === "Escalated" ? outcomes.ended : outcomes.handled)
                    return result.d
                  }
                  // The entry of an incident has this too.
                  if (result.kind !== "Parked") yield* tell(outcomes.late)
                  return yield* Effect.interrupt
                }),
              ),
            )
          }
          const resourcesOf = ({ bindings }: Snapshot.Member) =>
            Effect.gen(function* () {
              const providers = new Map<string, Activation>()
              for (const binding of Object.values(bindings ?? {})) {
                const id = binding.provider
                if (providers.has(id)) continue
                const { who, source } = registry.provider(id)
                const bound = yield* handlersOf(registry, who)
                const recipe = bound.resources[source.tag]
                if (!recipe?.prepare) {
                  providers.set(id, bound)
                  continue
                }
                const provider = defined(state.book[id], "MissingPreparationProvider")
                providers.set(id, {
                  ...bound,
                  resources: {
                    ...bound.resources,
                    [source.tag]: {
                      ...recipe,
                      prepare: (args) =>
                        Effect.gen(function* () {
                          // Linearize entry to prepare with Stop, then release the
                          // mailbox before touching the provider.
                          yield* serial(owner, () =>
                            Effect.suspend(() => {
                              if (!live()) return Effect.interrupt
                              const begun = preparing.get(job.id) ?? new Set<string>()
                              begun.add(id)
                              preparing.set(job.id, begun)
                              return Effect.void
                            }),
                          )
                          return yield* ActivityHost.hook(bound, provider, "prepare", args)
                        }),
                      abandon: () => Effect.void,
                    },
                  },
                })
              }
              return providers
            })
          // Make the handlers of the Resources first. Nothing is saved for work that
          // cannot start because one of their registrations has closed.
          yield* resourcesOf(member)
          yield* used.open
          const cursor = defined(member.delivery, "MissingDelivery")
          if (!cursor.delivery || cursor.epoch !== epoch || job.attempts > 1) {
            const begin = {
              _tag: "Begin",
              ref: cursor.ref,
              attempt: cursor.attempt,
              epoch,
              delivery: cursor.delivery + 1,
            } as const
            const { snapshot } = yield* send({ ...member, _tag: "Progress", packet: begin })
            // A migration can have moved this work since it was read. Its old
            // site can be empty now, or have new work of its own.
            member = defined(
              Migration.resolve(snapshot, header(member, begin), aliasesOf(snapshot)),
              "MissingDelivery",
            )
          }
          const invocation = member
          // Wait for the stopped handlers that still clean up where this one
          // starts. A migration can move it meanwhile, so look again each time.
          // Do so before the Resources are taken, because the handler that this
          // one replaces can still use them, and again just before the start.
          const enter = protect(
            owner,
            Effect.gen(function* () {
              while (live()) {
                const here = item()
                const prior = leaving.get(siteOf(here) ?? "")
                if (!prior) {
                  here.entered = true
                  return { ...invocation, mount: here.at?.mount ?? invocation.mount }
                }
                const changed = pulse.wait()
                yield* Effect.raceFirst(Fiber.awaitAll([...prior]), changed)
                if (live() && !(yield* open(owner))) {
                  yield* leave
                  return undefined
                }
              }
              return undefined
            }),
          )
          member = yield* enter
          if (!member) return
          const providers = yield* resourcesOf(member)
          const host: Host = {
            act,
            member,
            mount: reg.program.mounts[member.mount]!,
            meta: task.meta,
            provenance: origin(job),
            scope: act.scope,
            providers: () => state.book,
            bindings: (p) => defined(providers.get(p.id), "MissingProvider"),
            closed: used.closed,
            encode: (schema, event) => convert(reg, "encode", schema, event),
            submit: send,
            current: live,
            enter,
          }
          yield* ActivityHost.run(host)
        }),
      )
    }

    /** Whether the step that emitted this event interrupted or cancelled the machine.
     * Only an expiry can follow that step. The name of a step does not tell, because
     * a chart can have an event with the same name. */
    function atItsEnd(job: DutyRow) {
      return Effect.gen(function* () {
        // A previous attempt may already have reached a real handler.
        if (job.attempts !== 1) return false
        const row = defined(yield* store.head(job), "MissingOwner")
        if (!["Interrupted", "Cancelled"].includes(parse<{ status: string }>(row.headJson).status))
          return false
        if (job.seq === row.seq) return true
        // A missing step could be the interrupt itself. Preserve the promise.
        const later = yield* store.stepsRange(job, job.seq + 1, row.seq)
        if (later.length !== row.seq - job.seq) return false
        return later.every((step) => step.eventJson === '{"_tag":"Expire"}')
      })
    }

    function perform(
      job: DutyRow,
      task: SavedTask,
      live: () => boolean,
      turn: Effect.Effect<unknown>,
      used: Used,
    ): Call<void> {
      const owner = whoOf(job)
      const { chartName, instanceId, seq, actionIndex } = job
      const commit = Object.freeze({ id: job.id, chartName, instanceId, seq, actionIndex })
      const registry = tracked(used)
      const invoke = (act: Activation, table: unknown, address: string, args: unknown) =>
        Effect.andThen(
          used.open,
          Effect.suspend(() =>
            call(defined(handler(table, address), "MissingBinding/" + address), args, act.context),
          ),
        )
      return protect(
        owner,
        Effect.gen(function* () {
          if (task.kind === "Activity") return yield* runActivity(job, task, live, turn, used)
          yield* turn
          // A failed confirmation parks the decision after the external
          // publication returned. Redrive only the saved confirmation.
          if (job.confirmedPublication && task.kind === "Settlement" && task.confirmation)
            return yield* Effect.asVoid(submit(owner, { kind: "Work", task, job }))
          if (task.kind === "Settlement" || task.kind === "Abandon") {
            const id = task.kind === "Settlement" ? task.provider : task.operation.provider
            const { who, source, reg } = registry.provider(id)
            const act = yield* handlersOf(registry, who)
            const op =
              task.kind === "Settlement"
                ? yield* resourceOperation(registry, id, "decode", task.operation)
                : {
                    ...task.operation,
                    profile: yield* convert(reg, "decode", source.spec.profile, task.operation.profile),
                  }
            const name =
              task.kind === "Abandon" ? "abandon" : "disposition" in op ? "releaseGrant" : "settle"
            const args = task.kind === "Abandon" ? op : { ...op, commit }
            yield* invoke(act, act.resources[source.tag], name, { ...args, provenance: origin(job) })
            if (task.kind === "Abandon" || !task.confirmation) return yield* finishExternal(job)
          } else if (task.kind === "Emit") {
            const act = yield* handlersOf(registry, owner)
            if (!handler(act.handlers.emits, task.address) && (yield* atItsEnd(job))) {
              yield* used.open
              yield* unheard(owner, task.address)
              return yield* finishExternal(job)
            }
            const event = yield* convert(
              act.reg,
              "decode",
              eventOf(act.reg.program.chart.published, task.address),
              task.event,
            )
            yield* invoke(act, act.handlers.emits, task.address, {
              event,
              origin: Delivery.emitOrigin(task.origin),
              provenance: task.provenance,
              stamp: commit,
              idempotencyKey: Identity.digest(job.id),
              redelivery: job.redriven ? "redriven" : job.attempts === 1 ? "fresh" : "reclaimed",
            })
            return yield* finishExternal(job)
          }
          const target = "target" in task ? whoOf(task.target) : owner
          yield* submit(target, { kind: "Work", task, job })
        }),
      )
    }
    /** Until this write lands, scans skip the claim. Repeating it is safe because
     * the store checks the claim's epoch and attempt. Closing the worker stops it. */
    function persist<A, E extends Engine.Fault>(write: Effect.Effect<A, E>) {
      return Effect.suspend(() => {
        let told = false
        return write.pipe(
          Effect.tapError((e) => {
            if (told || e._tag !== "StorageError") return Effect.void
            told = true
            return warn(e, "Could not save the result of a browser duty", whoOf(e), e.operation)
          }),
          Effect.retry({ while: (e) => e._tag === "StorageError", schedule: Schedule.spaced("1 second") }),
        )
      })
    }
    const backoff = (job: DutyRow) => Math.min(60_000, 100 * 2 ** job.attempts)
    function recordFailure(job: DutyRow, cause: Cause.Cause<unknown>) {
      const recorded = persist(
        mailbox(whoOf(job), (env, row) =>
          Effect.gen(function* () {
            // An earlier try can have been saved, or another incident can have
            // deferred this duty while the write was failing.
            const held = (yield* store.listDuties(env.owner)).some(
              (d) =>
                d.id === job.id &&
                d.status === "delivering" &&
                d.claimEpoch === job.claimEpoch &&
                d.attempts === job.attempts,
            )
            if (!held) return
            // The fold already escalated any child decision failure. A
            // worker failure leaves its claim due for another delivery.
            if (
              (job.kind === "Stop" && row.incidentId && !(yield* pendingResolution(row, job))) ||
              env.owner.instanceId.startsWith("child-")
            ) {
              // The open incident does not name this failure. Tell it here, once.
              const message = "Cannot finish delivery. The worker will retry."
              const at = { ...env.owner, ...placeOf(registry, active, job) }
              yield* once(job, "failure", warn(cause, message, at, evidence(cause)))
              const now = yield* Clock.currentTimeMillis
              const { epoch } = env
              yield* store.releaseDuty({ ...env.owner, epoch }, job, now + backoff(job))
              yield* alarms.notify
              return true
            }
            if (job.kind === "Activity" && !(yield* open(env.owner))) return yield* leaveToParent(row, job)
            return yield* park(env, row, job, cause)
          }),
        ),
      )
      return Effect.onExit(recorded, (exit) => {
        if (Exit.isSuccess(exit) && exit.value) return Effect.void
        const at = { ...whoOf(job), ...placeOf(registry, active, job) }
        return once(job, "failure", report(cause, outcomes.unanswered, at))
      })
    }
    type Entry =
      | "refused"
      | "failure"
      | "message"
      | "database"
      | "scan"
      | "overtaken"
      | "conflict"
      | "closed"
    /** What the log has about work that is tried again, up to five times a second.
     * This starts anew once the work succeeds or is stopped, or its machine parks. The
     * saved count of attempts would miss work that an earlier worker tried first. */
    const logged = new Map<string, Set<Entry>>()
    function once(job: DutyRow, entry: Entry, tell: Effect.Effect<boolean | void>) {
      return Effect.suspend(() => {
        if (logged.get(job.id)?.has(entry)) return Effect.void
        return Effect.map(tell, (told) => {
          if (told !== false) logged.set(job.id, new Set(logged.get(job.id)).add(entry))
        })
      })
    }
    function launch(job: DutyRow, grant: Grant, redriving: boolean, foreign: boolean) {
      return Effect.gen(function* () {
        const task = taskOf(job)
        // Only a store that ignores claimDuties' `include` hands this over.
        if (!task) return yield* store.releaseDuty(grant, job)
        const key = task.kind === "Activity" ? task.ref : job.id
        const previous = active.get(key)
        // Only a second delivery of the same grant stands for the first one.
        const again = task.kind === "Activity" && previous?.job.id === job.id
        // Then the claim of the first is over. Nobody has stopped it yet if the
        // store saved an incident and lost its answer.
        if (again && !previous.stopped) stop(previous)
        const turn = previous && !again ? Fiber.await(previous.fiber) : Effect.void
        const ended =
          task.kind === "Abandon" || (task.kind === "Settlement" && "disposition" in task.operation)
            ? task.operation.grant
            : undefined
        const holder = ended && active.get(ended.arming)
        let item: Active | undefined
        const live = () => !closed && !item?.stopped
        const used = new Used()
        const postpone = (delay: number) =>
          Effect.gen(function* () {
            if (job.kind === "Timer" || job.kind === "Retry") {
              // Migration checks this deadline against the checkpoint. Keep it
              // and hold this fiber, which any new attempt waits for, instead.
              yield* persist(store.releaseDuty(grant, job))
              yield* Effect.sleep(200)
            } else yield* persist(store.releaseDuty(grant, job, (yield* Clock.currentTimeMillis) + delay))
            yield* alarms.notify
          })
        const worker = Effect.gen(function* () {
          // Wait for the handler that used this grant, never for a later retry.
          if (holder && holder.attempt === ended.attempt) yield* Fiber.await(holder.fiber)
          if (!live()) return
          const hook = yield* Effect.forkChild(perform(job, task, live, turn, used))
          const exit = yield* Fiber.await(hook)
          if (!live() || Exit.isSuccess(exit)) {
            logged.delete(job.id)
            return
          }
          // Leave refused work at the front of its lane. Parking a machine
          // this release cannot open would also silence its timers after a
          // rollback. An operator's explicit retry needs a final disposition.
          if (
            !redriving &&
            (foreign ||
              (exit.cause.reasons.length > 0 &&
                exit.cause.reasons.every(
                  (r) => Cause.isFailReason(r) && r.error._tag === "CheckpointIncompatible",
                )))
          ) {
            const [refusal] = exit.cause.reasons.flatMap((r) =>
              Cause.isFailReason(r) && r.error._tag === "CheckpointIncompatible" ? [r.error] : [],
            )
            yield* once(
              job,
              "refused",
              warn(
                exit.cause,
                foreign
                  ? "Cannot deliver work owed by an incompatible machine"
                  : "Recipient cannot accept work",
                { ...whoOf(job), duty: job.id, ...(refusal && { recipient: whoOf(refusal) }) },
                exit.cause.reasons.map((r) =>
                  Cause.isFailReason(r) && r.error._tag === "CheckpointIncompatible" ? r.error.artifact : r,
                ),
              ),
            )
            return yield* postpone(backoff(job))
          }
          const some = (...tags: readonly Engine.Fault["_tag"][]) =>
            exit.cause.reasons.some((r) => Cause.isFailReason(r) && tags.includes(r.error._tag))
          const at = { ...whoOf(job), ...placeOf(registry, active, job) }
          if (some("InstanceParked", "StorageError", "ChartNotRegistered")) {
            const refusal = exit.cause.reasons.find(Cause.isFailReason)?.error
            // A reservation for an upgrade is no failure. BrowserMigration.ts logs one that
            // lasts long.
            if (refusal?._tag === "StorageError" && refusal.operation !== "MigrationFenceActive") {
              const overtaken = refusal.operation === movedOn
              // Nor is an upgrade that was saved during this step. The next try works.
              if (overtaken && !logged.get(job.id)?.has("overtaken"))
                yield* once(job, "overtaken", Effect.void)
              else {
                const message = overtaken
                  ? "Other writes keep changing this machine first, so this work is tried again."
                  : "The database failed, so this work is tried again."
                const tell = warn(exit.cause, message, at, refusal.operation)
                yield* once(job, overtaken ? "conflict" : "database", tell)
              }
            }
            yield* postpone(200)
          } else if (some("InvalidRegistrable")) {
            // The log has the cause already.
            yield* postpone(backoff(job))
          } else if (used.closed() || some("RuntimeStopped")) {
            // A failure after a registration closed does not count.
            yield* once(job, "closed", report(exit.cause, outcomes.closed, at, "Warn"))
            yield* postpone(backoff(job))
          } else if (outbound(job)) {
            const policy = registry.charts.open(job.chartName)?.options.redelivery
            const delay = retryDelay(policy, (job.failures ?? 0) + 1)
            const atTime = delay === undefined ? undefined : (yield* Clock.currentTimeMillis) + delay
            yield* persist(store.releaseDuty(grant, job, atTime, json(evidence(exit.cause))))
            yield* alarms.notify
            if (delay === undefined) {
              logged.delete(job.id)
              yield* report(exit.cause, "Outbound delivery exhausted", at)
            }
          } else {
            // If the store saved this and lost its answer, the next try finds nothing to
            // do. So wake the worker here, for whoever waited for this machine.
            yield* recordFailure(job, exit.cause)
            yield* wake
          }
        }).pipe(Effect.catch((error) => Effect.logError("Browser duty failed", error._tag)))
        const body = Effect.interruptible(worker)
        const fiber = yield* Effect.forkIn(
          previous && again ? Effect.andThen(ActivityHost.after(previous.fiber), body) : body,
          handlers,
          { uninterruptible: true },
        )
        item = {
          owner: keyOf(job),
          fiber,
          stopped: false,
          entered: false,
          at: previous?.at,
          job,
          ...(task.kind === "Activity" && { attempt: task.attempt }),
        }
        active.set(key, item)
        fiber.addObserver(() => {
          used.end()
          if (active.get(key) === item) active.delete(key)
        })
      })
    }
    function warnRefused(error: Engine.CheckpointIncompatible) {
      const box = boxes.get(keyOf(error))
      if (box?.warned === error.seq) return Effect.void
      if (box) box.warned = error.seq
      return warning({ ...whoOf(error), seq: error.seq }, "Cannot open checkpoint for pending work", error)
    }
    /** Whether a parked machine keeps this work from taking its step: the one that
     * takes it, or one above. `commitStep` decides the same, but only after the
     * handlers of that step have run. **Keep the two alike.** What is part of a
     * request comes from `consumeInputs` in IndexedDbStorage.ts, and which expiry
     * passes from `retainedExpiry` there. */
    function waitsForParked(sender: HeadRow, job: DutyRow) {
      return Effect.gen(function* () {
        const task = taskOf(job)
        if (!task) return false
        const target = "target" in task ? whoOf(task.target) : whoOf(sender)
        const own = keyOf(target) === keyOf(sender)
        const taker = own ? sender : yield* store.head(target)
        if (!own && taker?.incidentId) return true
        // An ended machine takes no work any more, except what it kept and that
        // still expires. The store saves both, whoever is parked above it.
        if (isTerminal(taker?.status)) return false
        // Notifications and cleanup take no step.
        const step =
          "target" in task ||
          task.kind === "Activity" ||
          (task.kind === "Settlement" && task.confirmation !== undefined)
        const birth = step ? yield* store.birth(target) : undefined
        if (!birth) return false
        // Of the work for other machines, only what the redrive names is part of
        // the operator's request.
        const requested = own ? sender.resolving !== null : !!(yield* pendingResolution(sender, job))
        const stops = (yield* parkedAbove(birth)).some((row) => stopsChild(row, requested))
        // Nothing waits for a parent that has left, least of all its Stop.
        return stops && (yield* open(target))
      })
    }
    /** Whether this work has to wait with the accepted events of the machine that takes
     * it. The scan looks again when their pause ends. */
    function waitsForEvents(sender: HeadRow, job: DutyRow, now: number) {
      const task = taskOf(job)
      const waits =
        task &&
        (task.kind === "Send" || task.kind === "Deliver" || task.kind === "Wake") &&
        events.paused(whoOf(task.target), now)
      // What an operator redrives goes past them.
      return waits
        ? Effect.map(pendingResolution(sender, job), (redriven) => !redriven)
        : Effect.succeed(false)
    }
    /** Which duties this machine can start now, if any. While the machine is parked
     * without a redrive, this is only a Stop for a child that it has left. */
    function claimable(
      box: Mailbox,
      grant: Grant,
      reg: Registration,
      row: HeadRow,
      now: number,
      foreign: boolean,
    ) {
      return Effect.gen(function* () {
        const known = (d: DutyRow) => taskOf(d) !== undefined
        const independent = (d: DutyRow) => {
          const task = taskOf(d)
          return task !== undefined && !needsOwner(row, task)
        }
        const parked = row.incidentId !== null && row.resolving === null
        const duties = (yield* store.listDuties(grant)).filter(
          (d) => !parked || d.kind === "Stop" || outbound(d),
        )
        const ready = duties.filter(
          (d) =>
            (d.status === "pending" || (d.status === "delivering" && d.claimEpoch !== grant.epoch)) &&
            d.nextDeliverAt <= now,
        )
        for (const d of ready) {
          if (known(d)) continue
          yield* once(
            d,
            "refused",
            warning({ ...whoOf(d), duty: d.id, kind: d.kind }, "Cannot read saved work"),
          )
        }
        // Do not try such work again before an operator has resolved the parked
        // machine, which wakes this scan, or before the events in front of it.
        const waiting = new Set<string>()
        for (const d of ready)
          if (
            d.attempts &&
            !outbound(d) &&
            ((yield* waitsForParked(row, d)) || (yield* waitsForEvents(row, d, now)))
          )
            waiting.add(d.id)
        if (ready.every((d) => waiting.has(d.id))) return undefined
        const except = (include: typeof known) => (d: DutyRow) => !waiting.has(d.id) && include(d)

        if (parked) return except((d) => (d.kind === "Stop" || outbound(d)) && known(d))
        // Its own work waits for its handlers. What it owes to others does not.
        const own = (d: DutyRow) => {
          const task = taskOf(d)
          return task !== undefined && needsHandlers(row, task)
        }
        if (registry.lacks(grant) && ready.some((d) => own(d) && !waiting.has(d.id))) {
          yield* revisitHandlers(grant, now)
          if (registry.lacks(grant)) return except((d) => known(d) && !own(d))
        }
        // Let replay record its outcome even if the owner refuses to open.
        if (row.resolving) return except(known)

        // IndexedDB cannot roll back a claim after an async decode. Check
        // before claiming, leaving independent lanes eligible.
        const due = ready.find((d) => known(d) && !independent(d) && !waiting.has(d.id))
        if (!due) return except(independent)
        const opens = yield* load(store, registry, reg, row).pipe(
          Effect.as(true),
          Effect.catchTags({
            CheckpointIncompatible: (e) => Effect.as(warnRefused(e), false),
            // Let delivery retry this machine alone. One failed read must
            // not stop recovery for the others.
            StorageError: (error) => {
              const { operation } = error
              if (operation === movedOn || operation === "MigrationFenceActive") return Effect.succeed(true)
              const at = { ...whoOf(due), ...placeOf(registry, active, due) }
              const message = "The database failed while the worker checked for pending work."
              // An entry of its own, so that a later failure of this work is still logged.
              return Effect.as(once(due, "scan", warn(error, message, at, operation)), true)
            },
          }),
        )
        if (opens) return except(known)
        if (duties.some(independent)) return except(independent)

        // Only a migration or a different registration can unblock a
        // manifest mismatch. Never cache a provider or decoder failure.
        if (foreign) box.blocked = reg
        return undefined
      })
    }
    // One machine whose records cannot be read must not stop the others. Its
    // work stays stored, and the scan returns to it after a growing pause.
    const failures = new Map<string, number>()
    let revisit: number | undefined
    function attempt<A, E>(id: string, who: Target, now: number, work: Effect.Effect<A, E>) {
      return work.pipe(
        Effect.tap(() => Effect.sync(() => failures.delete(id))),
        Effect.catchCause((cause) => {
          if (interrupted(cause)) return Effect.interrupt
          // This write may have claimed work that no fiber here will run. Fail
          // startup, so the next worker takes that claim over.
          for (const { error } of cause.reasons.filter(Cause.isFailReason))
            if (
              error instanceof Engine.StorageError &&
              (error.phase === "AfterCommit" || error.phase === "Unknown")
            )
              return Effect.fail(error)
          const count = (failures.get(id) ?? 0) + 1
          failures.set(id, count)
          revisit = Math.min(revisit ?? Infinity, now + Math.min(60_000, 100 * 2 ** count))
          if (count > 1) return Effect.void
          return warn(cause, "Cannot recover machine", whoOf(who), evidence(cause))
        }),
      )
    }
    /** Claim the due work of this machine and start it. */
    function visit(
      owner: Target,
      reg: Registration,
      now: number,
    ): Effect.Effect<number | void, Engine.StorageError> {
      return attempt(
        keyOf(owner),
        owner,
        now,
        serial(owner, (box) =>
          Effect.gen(function* () {
            if (box.blocked === reg) return
            const grant = yield* reserve(owner, box)
            const row = defined(yield* store.head(owner), "MissingReservation")
            const foreign = isForeign(row)
            if (!stands(row, foreign)) yield* events.resume(row, now)
            const include = yield* claimable(box, grant, reg, row, now, foreign)
            if (!include) return
            // A caller of awaitReady can leave. Nobody else would start what it had
            // claimed before the next worker.
            return yield* Effect.uninterruptible(
              Effect.gen(function* () {
                const jobs = yield* store.claimDuties(grant, now, 64, include)
                for (const job of jobs) yield* launch(job, grant, !!row.resolving, foreign)
                return jobs.length
              }),
            )
          }),
        ),
      )
    }
    const scanLock = yield* Semaphore.make(1)
    const recover = scanLock.withPermits(1)(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        // Keep the deadline even if a command clears the pause after we skip a duty.
        // A pause that starts during this scan signals the waiter.
        revisit = events.nextTry(now)
        for (const chartName of registry.charts.names()) {
          const reg = registry.charts.open(chartName)
          if (!reg) continue
          for (const { instanceId } of yield* store.liveInstancesWithDuties(chartName, now, 0xffff_ffff)) {
            const owner = { chartName, instanceId }
            if (events.followed(owner)) continue
            if ((yield* visit(owner, reg, now)) === 64) yield* alarms.notify
          }
        }
        for (const item of yield* store.dueObligations(now, 0xffff_ffff)) {
          if (item.kind !== "Retention" || !registry.charts.open(item.chartName)) continue
          const target = whoOf(item)
          yield* attempt(
            "expiry/" + json([item.providerId, item.obligationId]),
            target,
            now,
            Effect.gen(function* () {
              const { generation } = parse<{ generation: string }>(item.payloadJson)
              if (
                (yield* store.listDuties(target)).some(
                  (d) => d.id === expiryId(item.providerId, generation),
                )
              )
                return
              yield* submit(target, { kind: "Expire", provider: item.providerId, generation }).pipe(
                Effect.catchTag("CheckpointIncompatible", warnRefused),
              )
            }),
          )
        }
        return now
      }),
    )
    const registered = yield* Deferred.make<void>()
    const ready = Effect.gen(function* () {
      yield* Effect.tapError(recover, reportRefused)
      yield* Deferred.succeed(registered, undefined)
      if (revisit !== undefined) yield* alarms.notify
    })
    let scanFailed = false
    if (!deferRecovery) yield* Deferred.succeed(registered, undefined)
    yield* Effect.forkIn(
      Effect.forever(
        Effect.gen(function* () {
          yield* Deferred.await(registered)
          const next = alarms.wait()
          // Past deadlines were just considered. A migration or a change
          // to a lane signals the waiter, even if it happens during this scan.
          const scanned = yield* recover
          let earliest = revisit
          for (const name of registry.charts.names()) {
            if (!registry.charts.open(name)) continue
            const at = yield* store.nextDutyDeadline(name, scanned)
            if (at === undefined) continue
            // A store that ignores `after` returns past deadlines. Pause for them.
            const due = at > scanned ? at : scanned + 200
            if (earliest === undefined || due < earliest) earliest = due
          }
          scanFailed = false
          if (earliest === undefined) return yield* next
          const now = yield* Clock.currentTimeMillis
          yield* Effect.timeoutOrElse(next, {
            duration: Math.max(0, earliest - now),
            orElse: () => Effect.void,
          })
        }).pipe(
          Effect.catch((e) => {
            const again = scanFailed
            scanFailed = true
            return Effect.andThen(
              again ? Effect.void : warn(e, "Browser recovery", {}, e.operation),
              Effect.sleep(200),
            )
          }),
        ),
      ),
      handlers,
    )

    function quiesce(target: Target, retire?: readonly string[]) {
      // Taking the mailbox here pairs with claim-and-launch. Never hold it
      // while a producer finishes its finalizers or an in-flight submission.
      return Effect.gen(function* () {
        const ids = retire && new Set(retire)
        const producers = yield* serial(target, () =>
          Effect.sync(() => {
            const stopped: Active[] = []
            for (const item of active.values()) {
              if (
                item.owner !== keyOf(target) ||
                item.job.kind !== "Activity" ||
                (ids && !ids.has(item.job.id))
              )
                continue
              stop(item)
              stopped.push(item)
            }
            return stopped
          }),
        )
        yield* Fiber.awaitAll(producers.map((item) => item.fiber))
        // The fence prevents redelivery before commit. If it is revoked
        // during a finalizer, the original work must be recoverable again.
        if (retire && producers.length && store.migration) {
          const release = store.migration.releaseStopped(
            target,
            producers.map((item) => item.job),
          )
          // Fail this migration now, and still give the stopped work back.
          yield* release.pipe(
            Effect.tapError(reportRefused),
            Effect.tapError(() => Effect.forkIn(Effect.andThen(persist(release), alarms.notify), handlers)),
          )
        }
      })
    }

    /** The old release with this chart. If several have it, take the one that saved the machine. */
    function original(chart: Declaration, to: Registration, saved: string): Registration {
      const sources = options.migrationSources?.filter(
        (r) => isRegistration(r) && r.program.chart === chart,
      )
      const matches = (r: Registration) => Protocol.canonical(r.manifest) === saved
      // The new release may be in the list too. A machine that it has saved gets another
      // source, if there is one, so that no migration runs on it again. Without a version it
      // cannot be told from an old one with the same shape, so such a machine counts as old.
      const upgraded = !!to.manifest.lineage && matches(to)
      const source = sources?.find((reg) => matches(reg) !== upgraded) ?? sources?.[0]
      const program = compile(chart)
      return source ?? (to.program.chart === chart ? to : { ...to, program, manifest: program.manifest })
    }
    /** Say which step of the app is missing before anything is saved. */
    function checkRelease({ target, head, from, to }: BrowserMigration.Read) {
      const current = registry.charts.get(to.name)
      const saved = head.lineageJson
      if (!current || saved === Protocol.canonical(original(from, current, saved).manifest))
        return Effect.void
      return Effect.fail(
        new Engine.CheckpointIncompatible({
          ...target,
          seq: head.seq,
          phase: "BeforeCommit",
          artifact:
            saved === Protocol.canonical(current.manifest)
              ? current.manifest.lineage
                ? "This machine is already upgraded, and migrate can only upgrade it once. Use migrateTree, which leaves out what is upgraded."
                : "The current chart can already open this machine. Give every release a version with lineage, so that an upgrade can leave out what it has already upgraded."
              : "The chart that this upgrade starts from did not save this machine. Pass the registration that did, with the same lineage, in migrationSources.",
          evidence: [],
        }),
      )
    }
    const migration: BrowserMigration.Participant = {
      wake,
      store,
      cancelChild: ({ child, birth, epoch, holders = [] }) =>
        Effect.gen(function* () {
          const db = yield* BrowserMigration.storage(store)
          const image = yield* db.family(child)
          const { children, heads, edges } = tree(image)
          const match = image.births.find((b) => keyOf(b) === keyOf(child))
          if (!match || !Equal.equals(birthIdentity(match), birth))
            return yield* new BrowserMigration.ChildMigrationAcknowledgementMismatch(child)
          const released = new Set(holders.map(keyOf))
          // Stop each holder, whether or not the walk below would find it.
          const pending = [birth]
          for (const row of image.births) {
            if (!released.has(keyOf(row))) continue
            const entry = birthIdentity(row)
            if (!entry) return yield* new BrowserMigration.ChildMigrationAcknowledgementMismatch(child)
            if (row !== match) pending.push(entry)
            for (const target of entry.ancestry.slice(birth.ancestry.length - 1)) {
              const incidentId = heads.get(keyOf(target))?.incidentId
              if (incidentId) return yield* new Engine.InstanceParked({ ...target, incidentId })
            }
          }
          // One whose parent has just left it is not in this family. Its own `Stop` ends it after this try.
          if (holders.some((holder) => heads.get(keyOf(holder))?.status !== "running"))
            return yield* new Engine.StorageError({
              ...birth.parent,
              operation: "MigrationProviderChanged",
              phase: "BeforeCommit",
              evidence: [],
            })
          const seen = new Set<string>()
          for (const next of pending) {
            const id = keyOf(next.child)
            if (seen.has(id)) return yield* new BrowserMigration.MigrationCycleDetected(next.child)
            seen.add(id)
            for (const row of children[id] ?? []) {
              if (released.has(keyOf(row))) continue
              const status = heads.get(keyOf(row))?.status
              if (!edges.get(keyOf(row))?.open || (status && status !== "running" && status !== "unborn"))
                continue
              const entry = birthIdentity(row)
              if (!entry || !Equal.equals(entry.ancestry.slice(0, -1), next.ancestry))
                return yield* new BrowserMigration.ChildMigrationAcknowledgementMismatch(next.child)
              pending.push(entry)
            }
          }
          yield* Effect.forEach(
            pending.sort((a, b) => b.ancestry.length - a.ancestry.length),
            (entry) =>
              Effect.gen(function* () {
                yield* submit(entry.child, {
                  kind: "CancelChild",
                  ref: entry.ref,
                  attempt: entry.attempt,
                  cleanupEpoch: epoch,
                }).pipe(Effect.tapError(reportRefused))
                yield* quiesce(entry.child)
              }),
            { discard: true },
          )
          // One can also have ended by itself before it was cancelled.
          for (const entry of pending)
            if (!isTerminal((yield* store.head(entry.child))?.status))
              return yield* new BrowserMigration.ChildMigrationAcknowledgementMismatch(child)
          return { status: "cancelled" as const, birth }
        }),
      upgraded: ({ from, to, head }) => {
        const current = registry.charts.get(to.name)
        if (current?.program.chart !== to) return undefined
        const saved = head.lineageJson
        return TreeUpgrade.savedBy(saved, original(from, current, saved).manifest, current.manifest)
      },
      check: (read) =>
        checkMigration(read, Effect.andThen(checkRelease(read), checkProviders(read, store, registry))),
      decode: (read) =>
        checkMigration(
          read,
          Effect.gen(function* () {
            const { target, head } = read
            const to = registry.require(read.to.name)
            if (to.program.chart !== read.to) return reject("MigrationDestinationNotRegistered")
            yield* checkRelease(read)
            const from = original(read.from, to, head.lineageJson)
            const codecs = registry.with(from)
            // Tree preflight decodes the leaf before it sees the parent's
            // dispositions. Explain a missing pinned mount at that boundary.
            const { delegations } = parse<WireFrame>(head.headJson)
            for (const { provider } of Object.values(delegations)) {
              const [, chartName, , mountId] = providerAddress(provider)
              const owner = registry.charts.get(chartName)
              if (owner && !owner.program.providers.some((i) => owner.program.mounts[i]!.id === mountId))
                return yield* BrowserMigration.unsupportedMove(read)
            }
            const old = yield* load(store, codecs, from, head, {}, true, true)
            // Before the plan, which can cancel children that hold a lease.
            yield* checkHandlers(read, store, handlersOf(registry, target))
            const snapshot = defined(old.frame, "MissingMigrationSource")
            const birth = target.instanceId.startsWith("child-") ? yield* store.birth(target) : undefined
            const { jobs, ...obligations } = yield* resumeMigration(read, codecs, snapshot)
            return {
              snapshot,
              source: { manifest: from.manifest, ...obligations },
              options: {
                aliases: aliasesOf(snapshot),
                manifest: to.manifest,
                book: old.book,
                beginOnArm: true,
                cancelChild: (request) => migration.cancelChild({ ...request, epoch: read.epoch }),
              },
              prepare: (plan) =>
                using((used, registry) =>
                  Effect.gen(function* () {
                    const act = yield* present(registry, target)
                    const env: Domain = {
                      registry,
                      used,
                      owner: target,
                      act,
                      store,
                      preparing,
                      epoch: head.epoch,
                      options: {
                        startId: head.startId,
                        trace: options.trace ?? true,
                        maximumDynamicOccurrencesPerInstance:
                          options.maximumDynamicOccurrencesPerInstance ?? 4096,
                      },
                    }
                    const made = handlersOf(registry, target)
                    const write = yield* prepareMigration(env, read, from, old, jobs, birth, plan, made)
                    return {
                      write,
                      stop: quiesce(target, write.retire),
                      wake: Effect.andThen(
                        Effect.suspend(() => {
                          for (const member of plan.retained) {
                            const item = active.get(member.ref)
                            if (item) item.at = member
                          }
                          return serial(target, (box) =>
                            Effect.sync(() => {
                              delete box.blocked
                              for (const id of write.retire) {
                                preparing.delete(id)
                                logged.delete(id)
                              }
                            }),
                          )
                        }),
                        // The new release can have restored it as ended.
                        Effect.andThen(hasEnded(target), wake),
                      ),
                    }
                  }),
                ),
            } satisfies BrowserMigration.Decoded
          }),
        ),
    }

    return {
      driver,
      migration,
      ops,
      registry,
      generation,
      inspect: store.inspect,
      storeClosed: store.closed ?? Effect.never,
      storeId: store.storeId,
      database: store.database,
      namespace: store.namespace,
      awaitReady: ready,
      nudgeDeadlines: alarms.notify,
      sealVocabulary: () => {
        sealed = true
      },
      isSealed: () => sealed,
      registeredChartNames: () => registry.charts.names(),
      wireSnapshot: (who: Target) =>
        operation(Engine.SnapshotError)(Effect.map(current(who), (r) => r.payload)),
      wireInterrupt: (who: Target) =>
        Effect.andThen(
          interrupt(who.chartName, who.instanceId),
          operation(Engine.SnapshotError)(
            Effect.map(current(who, undefined, false, true), (r) => r.payload),
          ),
        ),
      wireLedger: (who: Target) =>
        operation(Engine.SnapshotError)(
          Effect.map(current(who), ({ revision, payload: snapshot }): WireLedgerPayload => ({
            revision,
            snapshot,
          })),
        ),
      wireChanges: (who: Target, after?: Engine.Cursor) =>
        Stream.map(changes(who, after?.seq), ({ payload: snapshot }): WireChangeFrame => ({
          cursor: { seq: snapshot.seq },
          snapshot,
        })),
      wireObserveLedger: (who: Target) =>
        Stream.map(observeLedger(who), ({ revision, payload: snapshot }): WireLedgerPayload => ({
          revision,
          snapshot,
        })),
      wireSend,
      deliverTimer: (target: Target, member: Snapshot.Member) =>
        protect(
          target,
          Effect.gen(function* () {
            const result = yield* submit(whoOf(target), {
              kind: "Deliver",
              message: { header: header(member, { ...coordinate(member), _tag: "Timer" }) },
            })
            return result.kind === "Step" ? result.d.outcome : ("Stale" as const)
          }),
        ),
    }
  })
}
export type BrowserRuntime = Effect.Success<ReturnType<typeof makeBrowserRuntime>>

type DatabaseService = typeof import("./StorageContract.js").IndexedDbStorageService.Service
