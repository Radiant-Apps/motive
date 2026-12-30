import type { StatechartEngine } from "@radiantops/motive"
import {
  activation,
  type Activation,
  type Decision,
  type Host,
  Kernel,
  type Registration,
  Snapshot,
  type StepMeta,
  type Stimulus,
} from "@radiantops/motive/driver"
import { Clock, Effect, Exit, Scope } from "effect"

function createVirtualClock(getNow: () => number): Clock.Clock {
  const nanos = () => BigInt(getNow()) * 1_000_000n
  return {
    currentTimeMillisUnsafe: getNow,
    currentTimeMillis: Effect.sync(getNow),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: () => Effect.die("Drive committed deadlines with Retry"),
  }
}

export class VirtualClock {
  now = 0
  private readonly clock = createVirtualClock(() => this.now)

  run<A, E>(effect: Effect.Effect<A, E>) {
    return Effect.runSync(Effect.provideService(effect, Clock.Clock, this.clock))
  }
}

// One live, resource-free host per instance. The parent and its children
// share the same clock, but never the same Activation or schedule cache.
export class Runner {
  ownerEpoch = 1
  act: Activation
  frame: Snapshot.Frame
  lastDecision: Decision
  private meta: StepMeta

  constructor(
    readonly clock: VirtualClock,
    registration: Effect.Effect<Registration, StatechartEngine.InvalidRegistrable>,
    instanceId: string,
    input: unknown,
    ancestors: readonly Snapshot.Identity[] = [],
  ) {
    const reg = clock.run(registration)
    const birth = Kernel.boot(reg.program, input, { ...this.options(), instanceId, ancestors })
    this.frame = birth.snapshot
    this.lastDecision = birth
    this.meta = birth.meta
    this.act = clock.run(
      activation(reg, { chartName: this.frame.chartName, instanceId }, Scope.makeUnsafe()),
    )
  }

  private options() {
    return { beginOnArm: true, trace: true, now: this.clock.now, ownerEpoch: this.ownerEpoch }
  }

  get state() {
    return this.frame.configuration.at(-1)!
  }

  step(stimulus: Stimulus) {
    const decision = Kernel.step(this.frame.program, this.frame, stimulus, this.options())
    this.lastDecision = decision
    if (decision.committed) {
      this.frame = decision.snapshot
      this.meta = decision.meta
    }
    return decision
  }

  host(member: Snapshot.Member): Host {
    const { act, frame, meta } = this
    const owner = { chartName: frame.chartName, instanceId: frame.instanceId }
    return {
      act,
      member,
      meta,
      scope: act.scope,
      mount: frame.program.mounts[member.mount]!,
      provenance: { _tag: "CommittedIntent", owner, seq: meta.seq, actionIndex: member.mount },
      providers: () => this.frame.facets.providers,
      bindings: () => act,
      current: () =>
        act === this.act &&
        member.status === "Running" &&
        Snapshot.member(this.frame, member.mount, member.key) === member,
      submit: (packet) => Effect.sync(() => this.step(packet)),
    }
  }

  restart() {
    const { program, instanceId, seq, active, data, facets, chartName } = this.frame
    // The waiting Payment has plain JSON work, including its RetryJournal.
    // Keep the decoded state classes and restore the work without running entry.
    const saved = JSON.stringify(facets.work)
    const reg = this.act.reg
    this.dispose()
    this.ownerEpoch++
    this.frame = new Snapshot.Frame(program, instanceId, seq, active, data, {
      ...facets,
      work: JSON.parse(saved) as Snapshot.Work,
    })
    Snapshot.validate(program, this.frame)
    this.act = this.clock.run(activation(reg, { chartName, instanceId }, Scope.makeUnsafe()))
  }

  dispose() {
    this.act.retries.clear()
    Effect.runSync(Scope.close(this.act.scope, Exit.void))
  }
}
