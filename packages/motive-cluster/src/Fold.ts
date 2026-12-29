import { Effect, Schema, type Scope } from "effect"
import { Migration } from "@radiantops/motive"
import {
  Deadline,
  Engine,
  Identity,
  isRegistration,
  Kernel,
  ResourceProtocol as Protocol,
  Snapshot,
  type Activation,
  type Decision,
  type Registration,
} from "@radiantops/motive/driver"
import * as Original from "@radiantops/motive/internal"
import type { Target } from "@radiantops/motive-storage"
import { aliasesOf, useKey } from "./Codec.js"
import { call, defined, handler, reject, type Registry, type Codecs, type Reader } from "./Runtime.js"

type Bindings = Snapshot.Facets["delegations"]
export function routes(reg: Registration, owner: Target): Bindings {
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
  registry: Reader,
  reg: Codecs,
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
        const { reg: owner, source, m, who } = registry.provider(binding.provider)
        if (
          !isRegistration(owner) ||
          source !== use.source ||
          who.chartName !== target.chartName ||
          who.instanceId !== target.instanceId ||
          (p
            ? p.id !== binding.provider || p.mount !== m.index || !Protocol.matchesProvider(p, m)
            : Protocol.providerId(target, m) !== binding.provider)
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
          provider: { ...who, id: binding.provider },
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
export function validate(registry: Reader, reg: Codecs, frame: Snapshot.Frame) {
  return evaluate(registry, reg, frame.ancestry[0]!, (policy) =>
    Migration.validate(reg.program, frame, aliasesOf(frame), policy),
  )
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
      ? call(f as (x: unknown) => unknown, { ...args, provenance }, act.context)
      : Effect.succeed(f)
  return Effect.map(resolve, (when) => Deadline.resolve(args.meta.receivedAt, when as Deadline.When, clock))
}
export function stamp(domain: Domain, d: Decision, provenance: Engine.Provenance) {
  const { registry, act, uses } = domain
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
            yield* timer(act, m.tag, args, m.site.clock, provenance).pipe(
              Original.inTimer(who, m.tag, args),
            ),
          )
        }
      }
      if (item._tag === "Expiry") {
        const { provider, retention } = item
        const t = defined(provider.resource.expiration, "MissingExpiration")
        const a = yield* registry.get(provider, uses)
        const args = Deadline.expiration(a.reg.program, provider, retention, d.meta)
        deadlines.set(
          retention.generation,
          yield* timer(a, t.tag, args, t.clock, provenance).pipe(Original.inTimer(who, t.tag, args)),
        )
      }
    }
    return Deadline.stamp(d, deadlines)
  })
}
export interface Domain {
  readonly registry: Registry
  readonly act: Activation
  /** Holds the activations of other machines while this one is loaded. */
  readonly uses: Scope.Scope
  readonly owner: Target
  readonly epoch: number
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
  }).pipe(Effect.flatMap((d) => stamp(domain, d, provenance)))
}
