import { Cause, Context, Effect, Exit, Schema, Scope } from "effect"
import type { Fiber } from "effect"
import type * as Engine from "./Engine.js"
import { CheckpointIncompatible, CurrentAttempt, CurrentInstance, InvalidRegistrable } from "./Engine.js"
import type { Member, Identity } from "./Snapshot.js"
import { useKey, compile } from "./Compile.js"
import { isChart, type Chart } from "./Declaration.js"
import * as Migration from "./Migration.js"
import { evidenceOf, readable } from "./Evidence.js"
import { report, withOriginal } from "./Original.js"
import type { Program, Mount } from "./Compile.js"
import type { StepMeta } from "./Decision.js"
import { canonical, nativeKey } from "./ResourceProtocol.js"
import type { LedgerTable, Provider } from "./ResourceProtocol.js"
import * as ResourceLedger from "./ResourceLedger.js"
import * as Port from "./Port.js"
import * as Resource from "./Resource.js"
import { fail, isRecord, Violation } from "./Types.js"

export { CurrentAttempt, CurrentInstance }
/** Runtime adapters store heterogeneous handler results behind one registration.
 * The declaration's Layer checks each concrete service before erasure. */
export type FailureValue = object | string | number | boolean | bigint | symbol | null | undefined
export type Services = object
export function isBoundEffect(u: unknown): u is Effect.Effect<unknown, FailureValue, Services> {
  return Effect.isEffect(u)
}
export type Handler = (args: unknown) => unknown
export interface Address {
  readonly statePath: string
  readonly occurrence: string
  readonly key?: string
}
export interface Arguments {
  readonly subject: Member
  readonly address: Address
  readonly meta: StepMeta
  readonly provenance: Engine.Provenance
}
export interface Bindings {
  readonly activities?: Readonly<
    Record<string, Handler | { readonly handler: Handler; readonly includeAttempt?: boolean }>
  >
  readonly timers?: Readonly<Record<string, Handler>>
  readonly retries?: Readonly<Record<string, Handler>>
  readonly emits?: Readonly<Record<string, unknown>>
}
const registered: unique symbol = Symbol("Registration")
const registrations = new WeakSet<object>()
export interface Registration {
  readonly [registered]: true
  readonly manifest: Migration.Manifest
  readonly program: Program
  readonly context: Context.Context<Services>
  readonly ledger: ResourceLedger.Registration
  readonly options: Engine.RegistrationOptions
  readonly build: Effect.Effect<Readonly<Record<string, unknown>>, never, Services>
  readonly ports: readonly Port.Descriptor[]
  readonly resources: readonly {
    readonly source: Resource.Base
    readonly hooks: readonly Resource.Hook[]
  }[]
  readonly fast: boolean
  readonly decoders: Readonly<Record<string, (raw: unknown) => Effect.Effect<unknown, Schema.SchemaError>>>
}
/** Stamp application payloads when queued. A later worker may run another build. */
export function outgoingMessage(reg: Registration, kind: string, task: object) {
  const { lineage } = reg.manifest
  if (!lineage || !["Birth", "Send", "ChildEmit", "ChildOutcome"].includes(kind)) return task
  return { ...task, sender: { release: lineage.release, build: lineage.build } }
}

/** Always try the recipient's decoder. If it fails for an unlisted build,
 * refuse the delivery so its sender can retry it after deployment. */
export function readMessage<A, E>(
  reg: Registration,
  owner: Identity,
  seq: number,
  sender: Migration.Release | undefined,
  decode: Effect.Effect<A, E>,
) {
  return Effect.gen(function* () {
    const result = yield* Effect.exit(decode)
    if (Exit.isSuccess(result)) return result
    if (Cause.hasInterruptsOnly(result.cause)) return yield* Effect.interrupt
    if (
      !reg.manifest.lineage ||
      !Schema.is(Migration.Release)(sender) ||
      Migration.readsMessages(reg.manifest, sender)
    )
      return result
    return yield* new CheckpointIncompatible({
      chartName: owner.chartName,
      instanceId: owner.instanceId,
      seq,
      phase: "BeforeCommit",
      artifact: `Cannot decode message from release ${JSON.stringify(sender.release)}, build ${JSON.stringify(sender.build)}. Check the payload and deploy a compatible decoder.`,
      evidence: [],
    })
  })
}
export interface Activation {
  readonly reg: Registration
  readonly scope: Scope.Closeable
  readonly context: Context.Context<Services>
  readonly handlers: Bindings
  readonly resources: Readonly<Record<string, Resource.Handlers<Resource.Base>>>
  readonly fibers: Map<string, Fiber.Fiber<unknown, unknown>>
  readonly retries: Map<
    string,
    {
      readonly attempt: number
      readonly next: (at: number, error: unknown) => Effect.Effect<number | undefined>
    }
  >
}
export function handler(bindings: unknown, key: string): Handler | undefined {
  const h = isRecord(bindings) ? bindings[key] : undefined
  return typeof h === "function" ? (h as Handler) : undefined
}
export function destination(table: unknown, address: string): Handler | undefined {
  let value: unknown = table
  for (const k of address.split("/")) value = isRecord(value) ? value[k] : undefined
  return typeof value === "function" ? (value as Handler) : undefined
}
export function capture<A, E>(
  effect: Effect.Effect<A, E, Services>,
  context: Context.Context<Services>,
): Effect.Effect<A, E> {
  return Effect.provideContext(effect, context)
}
export function encodeKey(source: Resource.Base, key: unknown, context: Context.Context<Services>) {
  if (nativeKey(source)) return Effect.sync(() => canonical(key))
  const schema = Schema.make<Schema.Codec<unknown, unknown, Services, Services>>(source.spec.key.ast)
  return Effect.map(capture(Schema.encodeUnknownEffect(schema)(key), context), canonical)
}
export function call(f: Handler, args: unknown, context: Context.Context<Services>) {
  return Effect.suspend(() => {
    const result = f(args)
    return isBoundEffect(result) ? capture(result, context) : Effect.succeed(result)
  })
}
export function isRegistration(value: unknown): value is Registration {
  return isRecord(value) && registrations.has(value)
}
/** Takes registrations over without what `leave` takes out of the context of
 * the fiber that made them. Engines compare registrations, so each one always
 * gives the same result. */
export function without(leave: (context: Context.Context<never>) => Context.Context<never>) {
  const taken = new WeakMap<Registration, Registration>()
  const take = (reg: Registration) => {
    const { mapUnsafe } = leave(Context.makeUnsafe<never>(reg.context.mapUnsafe))
    if (mapUnsafe.size === reg.context.mapUnsafe.size) return reg
    const context = Context.makeUnsafe<Services>(mapUnsafe)
    const copy = Object.freeze({ ...reg, context, decoders: decoders(reg.program, context) })
    registrations.add(copy)
    return copy
  }
  return (reg: Registration): Registration => {
    const result = taken.get(reg) ?? take(reg)
    taken.set(reg, result)
    return result
  }
}
/** Statechart.registration provides the typed binding and service checks. */
export function captureRegistration(
  chart: Chart,
  build: object,
  options: Engine.RegistrationOptions = {},
): Effect.Effect<Registration, InvalidRegistrable> {
  return Effect.withFiber((fiber) =>
    Effect.try({
      try: () => {
        if (!isChart(chart)) throw new InvalidRegistrable({ chartName: "", reason: "UnrecognizedChart" })
        if (!build || typeof build !== "object")
          throw new InvalidRegistrable({ chartName: chart.name, reason: "MissingBindings" })
        const program = compile(chart)
        let manifest = program.manifest
        if (options.lineage !== undefined) {
          try {
            manifest = Migration.versioned(manifest, options.lineage)
          } catch (cause) {
            throw withOriginal(
              new InvalidRegistrable({
                chartName: chart.name,
                reason: "InvalidLineage",
                evidence: evidenceOf(cause),
                ...(cause instanceof Violation && { law: cause._tag }),
              }),
              cause,
            )
          }
        }
        const reg = makeRegistration(
          program,
          manifest,
          Context.makeUnsafe<Services>(fiber.context.mapUnsafe),
          build,
          options,
        )
        registrations.add(reg)
        return reg
      },
      catch: (thrown) => {
        const cause = readable(thrown)
        if (cause instanceof InvalidRegistrable) return cause
        return withOriginal(
          new InvalidRegistrable({
            chartName: chart?.name ?? "",
            reason: "InvalidBindings",
            evidence: evidenceOf(cause),
            ...(cause instanceof Violation && { law: cause._tag }),
          }),
          cause,
        )
      },
    }).pipe(
      Effect.tapError((error) =>
        report(error, "The state machine could not be registered.", { chartName: error.chartName }),
      ),
    ),
  )
}
export function decoders(program: Program, context: Context.Context<Services>): Registration["decoders"] {
  const all: Record<string, (raw: unknown) => Effect.Effect<unknown, Schema.SchemaError>> =
    Object.create(null)
  for (const [key, event] of Object.entries(program.events)) {
    const schema = "prefix" in event ? event.schema : event
    const decode = Schema.decodeUnknownEffect(
      Schema.make<Schema.Codec<unknown, unknown, Services, Services>>(schema.ast),
    )
    all[key] = (raw) => capture(decode(raw), context)
  }
  return Object.freeze(all)
}
function makeRegistration(
  program: Program,
  manifest: Migration.Manifest,
  context: Context.Context<Services>,
  build: object,
  options: Engine.RegistrationOptions,
): Registration {
  const ports = new Map<string, Port.Descriptor>()
  function collect(member: object) {
    const descriptor = Port.owner(member)
    if (!descriptor) {
      if ("port" in member) fail("InvalidPortMember")
      return
    }
    if (ports.has(descriptor.name) && ports.get(descriptor.name) !== descriptor)
      fail("PortDefinitionConflict", descriptor.name)
    ports.set(descriptor.name, descriptor)
  }
  for (const event of program.chart.published) collect(event)
  const delivery = options.redelivery
  if (
    delivery !== undefined &&
    (!delivery ||
      typeof delivery !== "object" ||
      Array.isArray(delivery) ||
      (delivery.maxAttempts !== undefined &&
        (!Number.isSafeInteger(delivery.maxAttempts) || delivery.maxAttempts < 1)) ||
      (delivery.schedule !== undefined && typeof delivery.schedule !== "function"))
  )
    fail("InvalidRedelivery")
  const ledger = ResourceLedger.register(program, options)
  const resources = new Map<Resource.Base, Set<Resource.Hook>>()
  for (const m of program.mounts) {
    if (m.site.kind === "Provider") {
      const source = m.site.source
      const hooks = resources.get(source) ?? new Set<Resource.Hook>()
      const policy = ledger.authorized.get(m.index)
      if (source.success === "Consume" || source.evidence || source.expiration) hooks.add("settle")
      for (const [direction, operations] of [
        ["Input", Resource.inputs],
        ["Output", Resource.outputs],
      ] as const)
        if (
          handler(policy, direction.toLowerCase()) ||
          program.mounts.some((consumer) =>
            consumer.uses.some(
              (use) =>
                use.direction === direction && program.bindings[consumer.index]![useKey(use)] === m.index,
            ),
          )
        )
          for (const op of operations) hooks.add(op)
      resources.set(source, hooks)
    }
    if (m.site.kind === "Activity") collect(m.site)
  }
  if (!isBoundEffect(build)) {
    if (!isRecord(build) || Array.isArray(build)) fail("InvalidRegistrable")
    for (const mount of program.mounts) {
      if (mount.site.kind === "Activity" && !Port.owner(mount.site)) {
        const value = isRecord(build.activities) ? build.activities[mount.tag] : undefined
        if (typeof value !== "function" && !handler(value, "handler"))
          fail("MissingActivityBinding", mount.tag)
      }
      const timer =
        mount.site.kind === "Timer"
          ? mount.tag
          : mount.site.kind === "Provider"
            ? mount.site.source.expiration?.tag
            : undefined
      if (timer && (!isRecord(build.timers) || build.timers[timer] === undefined))
        fail("MissingTimerBinding", timer)
      const policy = mount.declaration.retry?.name
      if (policy && !handler(build.retries, policy)) fail("MissingRetryBinding", policy)
    }
  }
  const bindings = Effect.map(
    isBoundEffect(build) ? Effect.orDie(build) : Effect.succeed(build),
    (handlers) => (isRecord(handlers) ? handlers : fail("InvalidRegistrable")),
  )
  return Object.freeze({
    [registered]: true as const,
    program,
    manifest,
    build: bindings,
    options: Object.freeze({
      ...(delivery && { redelivery: Object.freeze({ ...delivery }) }),
      ...(options.slots && { slots: Object.freeze({ ...options.slots }) }),
      ...(options.access && { access: Object.freeze([...options.access]) }),
      ...(manifest.lineage && { lineage: manifest.lineage }),
    }),
    ledger,
    context,
    ports: Object.freeze([...ports.values()]),
    resources: Object.freeze([...resources].map(([source, hooks]) => ({ source, hooks: [...hooks] }))),
    fast: !program.mounts.length && !program.chart.published.length && !Effect.isEffect(build),
    decoders: decoders(program, context),
  })
}
export function activation(
  reg: Registration,
  who: Identity,
  scope: Scope.Closeable,
): Effect.Effect<Activation> {
  const context = Context.add(Context.add(reg.context, CurrentInstance, who), ScopeKey, scope)
  const evaluate = (value: unknown) =>
    isBoundEffect(value) ? Effect.orDie(capture(value, context)) : Effect.succeed(value)
  return Effect.gen(function* () {
    const handlers = yield* capture(reg.build, context)
    const activities: Record<string, NonNullable<Bindings["activities"]>[string]> = {
      ...(isRecord(handlers.activities)
        ? (handlers.activities as NonNullable<Bindings["activities"]>)
        : {}),
    }
    const emits: Record<string, unknown> = { ...(isRecord(handlers.emits) ? handlers.emits : {}) }
    for (const descriptor of reg.ports) {
      const { name } = descriptor
      const bound = Context.getOrUndefined(context, Port.service(name)) ?? fail("PortBindingRequired", name)
      if (bound.descriptor !== descriptor) fail("PortDefinitionConflict", name)
      const implemented = yield* evaluate(bound.build)
      for (const job of descriptor.jobs) {
        if (activities[name + "." + job]) fail("DuplicatePortBinding", job)
        activities[name + "." + job] = handler(implemented, job) ?? fail("PortBindingRequired", job)
      }
      for (const fact of descriptor.facts) {
        if (emits[name + "." + fact]) fail("DuplicatePortBinding", fact)
        emits[name + "." + fact] = handler(implemented, fact) ?? fail("PortBindingRequired", fact)
      }
    }
    const resources: Record<string, Resource.Handlers<Resource.Base>> = Object.create(null)
    for (const { source, hooks } of reg.resources) {
      const tag = source.tag
      const service = Context.getOrUndefined(context, Resource.service(tag))
      // A migration can end the last use of a provider that still owes cleanup.
      // Its hooks stay available as long as the application supplies them.
      if (!hooks.length && service?.source !== source) continue
      const bound = service ?? fail("ResourceBindingRequired", tag)
      if (bound.source !== source) fail("ResourceContractConflict", tag)
      const h = yield* evaluate(bound.handlers)
      Resource.checkHooks(source, h, hooks)
      if (!isRecord(h)) return yield* Effect.die(new TypeError("ResourceBindingRequired"))
      resources[tag] = h
    }
    const bindings: Bindings = { ...handlers, activities, emits }
    for (const m of reg.program.mounts) {
      if (m.site.kind === "Activity" && !activities[m.tag]) fail("MissingActivityBinding", m.tag)
      if (
        m.site.kind === "Provider" &&
        m.site.source.expiration &&
        bindings.timers?.[m.site.source.expiration.tag] === undefined
      )
        fail("MissingTimerBinding", m.site.source.expiration.tag)
      if (m.site.kind === "Timer" && bindings.timers?.[m.tag] === undefined)
        fail("MissingTimerBinding", m.tag)
      if (m.declaration.retry && !bindings.retries?.[m.declaration.retry.name])
        fail("MissingRetryBinding", m.declaration.retry.name)
    }
    return {
      reg,
      scope,
      context,
      handlers: bindings,
      resources,
      fibers: new Map(),
      retries: new Map(),
    }
  })
}
export function args(
  program: Program,
  m: Member,
  meta: StepMeta,
  provenance: Engine.Provenance,
): Arguments {
  const mount = program.mounts[m.mount]!
  return {
    subject: m,
    meta,
    provenance,
    address: {
      statePath: program.nodes[mount.owner]!.path,
      occurrence: mount.name,
      ...(m.key !== undefined && { key: m.key }),
    },
  }
}
export interface Host {
  readonly providers: () => LedgerTable
  readonly bindings: (provider: Provider) => Activation
  /** Transfer cleanup to an independent delivery before reporting the outcome. */
  readonly abandon?: (provider: Provider, args: object) => Effect.Effect<void>
  readonly act: Activation
  readonly scope: Scope.Scope
  readonly member: Member
  readonly mount: Mount
  readonly meta: StepMeta
  readonly provenance: Engine.Provenance
  readonly current: () => boolean
  /** Runs once the Resources are ready, just before the handler, because taking
   * them can last long. Returns the work with its current mount, or nothing if
   * the handler must not start. Without it, the work stays where `member` says. */
  readonly enter?: Effect.Effect<Member | undefined, Engine.Fault>
  /** The machine whose registration has closed, if this work uses one. An engine
   * that saves its work then runs it again. */
  readonly closed?: () => Identity | undefined
  /** Checked in the caller's context before admission, including for discard. */
  readonly ready?: Effect.Effect<void, Engine.Fault>
  /** Durable hosts encode once, before a message takes a number. */
  readonly encode?: (
    schema: Schema.Constraint,
    event: unknown,
  ) => Effect.Effect<unknown, Schema.SchemaError>
  /** A storage limit that waiting cannot fix. */
  readonly permanent?: (error: Engine.Fault) => boolean
  readonly submit: (
    s: import("./Decision.js").Stimulus,
  ) => Effect.Effect<import("./Decision.js").Decision, Engine.Fault>
}
import { Scope as ScopeKey } from "effect/Scope"
