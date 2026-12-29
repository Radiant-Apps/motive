import { Cause, Context, Effect, Schema, type Scope } from "effect"
import { Entity } from "effect/cluster"
import { Migration } from "@radiantops/motive"
import {
  compile,
  Engine,
  evidence,
  Identity,
  type Declaration,
  type Registration,
  type ResourceProtocol as Protocol,
  type Mount,
} from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import {
  MessageSize,
  transactionFailure,
  type Database,
  type Target,
} from "@radiantops/motive-storage/internal"

export type Call<A> = Effect.Effect<A, Engine.Fault>
// The operation survives a persisted RPC reply. Trying to save the same value
// again cannot make it fit the PostgreSQL client's reply limit.
const sizeRefusals: readonly string[] = ["PostgresCheckpointExceedsMaxMessageSize", MessageSize.operation]
/** Whether Motive refused to save a value because of its size. In the phase `Read`,
 * somebody else saved it, and another server may be able to read it. */
export const tooLarge = (error: unknown): error is Engine.StorageError =>
  error instanceof Engine.StorageError &&
  error.phase === "BeforeCommit" &&
  sizeRefusals.includes(error.operation)
export function incidentEvidence(cause: Cause.Cause<unknown>): Engine.Incident["cause"] {
  return evidence(cause).map((entry) => {
    const reason = cause.reasons[entry.index]!
    const error = Cause.isFailReason(reason) ? reason.error : undefined
    return error instanceof Engine.StorageError && sizeRefusals.includes(error.operation)
      ? { ...entry, operation: error.operation }
      : entry
  })
}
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
  return Original.withOriginal(
    new Engine.StepDefect({ ...whoOf(who), phase, evidence: evidence(original), ...(law && { law }) }),
    original,
  )
}
export function reject(message: string): never {
  throw new TypeError(message)
}
export const record = (value: unknown): value is Record<PropertyKey, unknown> =>
  typeof value === "object" && value !== null
/** What a log may say about an event. Its message ID can come from its data. */
export const nameOf = (raw: unknown) => (record(raw) ? raw._tag : undefined)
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
export function parse<T>(source: string): T {
  return JSON.parse(source)
}
/** Another release may have written this. Undefined unless it is an object. */
export function readRecord(source: string) {
  try {
    const value: unknown = JSON.parse(source)
    return record(value) ? value : undefined
  } catch {
    return
  }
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
  return typeof value === "function" ? (value as (args: unknown) => unknown) : undefined
}
/** Everything a client needs to admit a command or decode a checkpoint. A
 * declaration cannot be activated or used as a runner registration. */
export type Codecs = Pick<Registration, "program" | "manifest" | "context" | "decoders">
export type Reader = Registry | Clients
type Alias = Protocol.Provider["alias"]
type Addresses = Readonly<Record<string, { readonly alias?: Alias }>>
type Declared = Codecs & { readonly explicit: boolean }

export class Clients {
  constructor(
    private readonly runners: Registry,
    private readonly declarations = new Map<string, Declared>(),
    private readonly addresses?: Addresses,
  ) {}
  get unreadable() {
    return this.runners.unreadable
  }
  private known(name: string) {
    return this.runners.charts.get(name) ?? this.declarations.get(name)
  }
  /** Check every name before publishing any of them. A child inherits its
   * parent's services until its own first declaration supplies them. */
  declare(chart: Declaration, context: Context.Context<object>) {
    const pending = new Map<string, Declared>()
    const visited = new Set<Declaration>()
    const add = (current: Declaration): Engine.ChartRegistrationConflict | undefined => {
      if (visited.has(current)) return
      visited.add(current)
      const { name } = current
      const known = this.known(name) ?? pending.get(name)
      if (known && known.program.chart !== current)
        return new Engine.ChartRegistrationConflict({ chartName: name })
      const program = known?.program ?? compile(current)
      const explicit = current === chart
      if (!known || (explicit && "explicit" in known && !known.explicit)) {
        const services = known ? Context.merge(known.context, context) : context
        pending.set(name, {
          explicit,
          program,
          manifest: program.manifest,
          context: services,
          decoders: Original.decoders(program, services),
        })
      }
      for (const { site } of program.mounts) {
        if (site.kind !== "Child") continue
        const child = Migration.childChart(site)
        if (child) {
          const conflict = add(child)
          if (conflict) return conflict
        }
      }
      return
    }
    const conflict = add(chart)
    if (conflict) return conflict
    for (const [name, codecs] of pending) this.declarations.set(name, codecs)
    return
  }
  register(reg: Registration) {
    const { chart } = reg.program
    const known = this.known(chart.name)
    if (known && known.program.chart !== chart)
      return new Engine.ChartRegistrationConflict({ chartName: chart.name })
    this.runners.register(reg)
    this.declarations.delete(chart.name)
    return
  }
  require(name: string): Codecs {
    return this.declarations.get(name) ?? this.runners.require(name)
  }
  open(who: Target): Codecs {
    return this.declarations.get(who.chartName) ?? this.runners.open(who)
  }
  providers(addresses: Addresses) {
    return new Clients(this.runners, this.declarations, addresses)
  }
  provider(id: string, alias = this.addresses?.[id]?.alias) {
    const address = providerAddress(id)
    return provider(address, this.require(address.chartName), alias)
  }
  with(reg: Registration) {
    // Pin only the saved chart. Other charts, including foreign providers,
    // still use this client's declarations.
    const declarations = new Map(this.declarations)
    declarations.delete(reg.program.chart.name)
    return new Clients(this.runners.with(reg), declarations)
  }
}

export class Registry extends Original.Registry {
  /** Checkpoints whose decoding error this process has already logged. */
  readonly unreadable = new Map<string, { readonly reg: Codecs; readonly seq: number }>()
  /** Warnings about accepted events that wait for a reader. */
  readonly unread = new Set<string>()
  /** A registration without what belongs to the request that made it. */
  readonly take: (reg: Registration) => Registration
  constructor(
    scope: Scope.Scope,
    run?: (effect: Effect.Effect<unknown>) => unknown,
    private readonly outside: (context: Context.Context<never>) => Context.Context<never> = (all) => all,
    private readonly addressOf?: (who: Target) => Context.Service.Shape<typeof Entity.CurrentAddress>,
  ) {
    super(scope, run)
    this.take = Original.without(outside)
  }
  override register(reg: Registration) {
    super.register(this.take(reg))
  }
  /** The handlers of a machine. They outlive what needs them here. */
  makeOther(who: Target, resident: Scope.Scope) {
    return Effect.updateContext(this.make(who, resident), (context: Context.Context<never>) => {
      const address = this.addressOf?.(who)
      // Their setup cannot wait for its own machine, whoever begins it.
      return address
        ? Context.add(this.outside(context), Entity.CurrentAddress, address)
        : this.outside(context)
    })
  }
  /** The registry for work with the handlers of another machine. A new one can have its
   * address after a purge, on any server. Until the work ends, a purge refuses. */
  meet(db: Database, who: Target): Effect.Effect<this, import("@radiantops/motive-storage").Failure> {
    if (this.life(who) !== undefined) return Effect.succeed(this)
    const read = db.sql<{ life: string }>`SELECT start_id AS life FROM ${db.table("heads")}
      WHERE chart_name=${who.chartName} AND instance_id=${who.instanceId}`
    return Effect.map(read, ([row]) => this.at(who, row?.life))
  }
  private readonly addresses?: Addresses
  private readonly providerSources?: ReadonlyMap<string, Registration>
  /** Scope the address translation to the book that this operation read. Another
   * machine of the same chart may still use an earlier release or a different move. */
  providers(addresses: Addresses) {
    return this.copy({ addresses })
  }
  historical(sources: ReadonlyMap<string, Registration>) {
    return this.copy({ providerSources: sources })
  }
  provider(id: string, alias = this.addresses?.[id]?.alias) {
    const address = providerAddress(id)
    return provider(
      address,
      this.providerSources?.get(id) ?? this.require(address.chartName, whoOf(address)),
      alias,
    )
  }
}
export function providerAddress(id: string) {
  const tuple: unknown = JSON.parse(id)
  if (
    !Array.isArray(tuple) ||
    tuple.length !== 4 ||
    tuple[0] !== "Provider/v1" ||
    !tuple.every((x) => typeof x === "string")
  )
    return reject("InvalidProviderId")
  const [, chartName, instanceId, mountId] = tuple
  return { chartName: String(chartName), instanceId: String(instanceId), mountId: String(mountId) }
}
/** A delegated provider can still be on a different release during a tree migration. */
export class ProviderMountMismatch extends Error {}
function provider<R extends Codecs>(
  { mountId, ...who }: ReturnType<typeof providerAddress>,
  reg: R,
  alias: Alias,
): { reg: R; m: Mount; source: Mount["uses"][number]["source"]; who: Target } {
  if (alias && (alias.origin !== mountId || reg.program.mounts.some((m) => m.id === mountId)))
    return reject("InvalidProviderAlias")
  const m = reg.program.mounts.find((m) => m.id === (alias?.destination ?? mountId))
  if (!m) throw new ProviderMountMismatch("UnknownProviderMount")
  if (m.site.kind !== "Provider") return reject("InvalidProviderMount")
  return { reg, m, source: m.site.source, who }
}
/** Reject before enqueue. An awaited persisted request can depend on its
 * caller's uncommitted writes even when the two mailboxes are different. */
export function checkAwait(db: Database, who: Target, name: string, mailbox = false) {
  return Effect.gen(function* () {
    const address = yield* Effect.serviceOption(Entity.CurrentAddress)
    if (
      mailbox &&
      address._tag === "Some" &&
      address.value.entityType === "Statechart/" + who.chartName &&
      address.value.entityId === who.instanceId
    )
      return yield* new Engine.RequestRoutingUnavailable({
        ...whoOf(who),
        operation: "AwaitedOwnMailbox" + name,
      })
    if ((yield* Effect.serviceOption(db.sql.transactionService))._tag === "Some")
      return yield* new Engine.RequestRoutingUnavailable({
        ...whoOf(who),
        operation: "Awaited" + (mailbox ? "PeerMailbox" : "") + name + "DuringTransaction",
      })
  })
}
export function mount(reg: Codecs, id: string): Mount {
  return defined(
    reg.program.mounts.find((m) => m.id === id),
    "UnknownMount",
  )
}
export function valid(who: Target, root = false) {
  if (
    !Identity.valid(who.chartName, 139) ||
    !Identity.valid(who.instanceId, 255) ||
    (root && who.instanceId.startsWith("child-"))
  )
    throw new Engine.InvalidStatechartIdentity(whoOf(who))
}
/** Cluster wraps the error of a message that it cannot store. It is still the
 * database that failed, not the chart. */
function unwrap(error: unknown) {
  try {
    return record(error) && error._tag === "PersistenceError" ? error.cause : error
  } catch {
    // An application's error can throw when it is read. It is no database error.
    return error
  }
}
const origins = new WeakMap<object, Cause.Cause<unknown>>()
/** These errors only carry what is safe to show. Remember what they came from. */
export const remember = <E extends object>(error: E, cause: Cause.Cause<unknown>) => {
  origins.set(error, cause)
  return error
}
export const originOf = (error: object) => origins.get(error)
export function storageFailure(
  who: Target,
  failed: Cause.Cause<unknown>,
  phase?: Engine.StorageError["phase"],
) {
  const cause = Cause.fromReasons(
    failed.reasons.map((r) =>
      Cause.isFailReason(r)
        ? Cause.makeFailReason(unwrap(r.error))
        : Cause.isDieReason(r)
          ? Cause.makeDieReason(unwrap(r.defect))
          : r,
    ),
  )
  // Storage refuses a message before it reaches the database.
  for (const r of cause.reasons) if (Cause.isFailReason(r) && tooLarge(r.error)) return r.error
  const error = transactionFailure(who, cause, phase)
  return error && remember(error, cause)
}
/** Only the command's retry decision needs to reach the transaction. Traces
 * and other annotations from the handler stay on the runner. */
export interface RetryNote {
  readonly at: Partial<Target> & { readonly event?: unknown }
  loss?: Effect.Effect<void>
}
export const RetryNote = Context.Service<RetryNote>("@radiantops/motive-cluster/RetryNote")
const retryOnly = Context.pick(RetryNote)
/** Recover only a declared error class. Defects retain sanitized Cause evidence. */
export function protect<A, E, R>(
  who: Target,
  body: Effect.Effect<A, E, R>,
  phase: Engine.StorageError["phase"] = "BeforeCommit",
): Effect.Effect<A, Engine.Fault, R> {
  return Effect.catchCause(body, (cause) => {
    if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(Cause.interrupt())
    for (const r of cause.reasons) {
      if (Cause.isFailReason(r) && Engine.Fault.is(r.error))
        return Effect.failCause(Cause.annotate(Cause.fail(r.error), retryOnly(Cause.reasonAnnotations(r))))
      if (!Cause.isDieReason(r)) continue
      if (Engine.Fault.is(r.defect)) return Effect.fail(r.defect)
      const refusal = Original.keyRefusal(who, r.defect)
      if (refusal) return Effect.fail(refusal)
    }
    // A binding can wrap the database's error in one of its own.
    return Effect.fail(storageFailure(who, cause, phase) ?? remember(defect(who, cause), cause))
  })
}
export function operation<E extends Engine.Fault>(schema: Schema.Schema<E>) {
  const is = Schema.is(schema)
  return <A>(body: Call<A>) =>
    Effect.mapError(Effect.tapError(body, Original.reportRefused), (e): E => {
      if (is(e)) return e
      throw e
    })
}
