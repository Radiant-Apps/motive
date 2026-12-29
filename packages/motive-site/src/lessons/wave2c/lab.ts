import {
  Simulator,
  type Statechart,
  type Frame,
  type OccurrenceMember,
  type StatechartEngine,
} from "@radiantops/motive"
import {
  activation,
  ActivityHost,
  type Host,
  type Registration,
  compile,
  Identity,
  Kernel,
  type Stimulus,
  type Decision,
} from "@radiantops/motive/driver"
import { type Cause, Effect, Exit, Result, Scope, Predicate } from "effect"
import type { LessonBeatAction, LessonBeatReadout, LessonBeatSnapshot } from "../../contracts.js"
import { action, evidence, experiment, readout } from "../runtime.js"

function auditEffect(value: unknown): value is Effect.Effect<void, never, object> {
  return Effect.isEffect(value)
}
export type Chart = Statechart.AnyStatechart

// A lesson owns its simulator and delivery queue. A driver stimulus can carry
// an older coordinate, unlike resolveChild which selects today's member.
export class Run {
  sim: Simulator.Simulator
  readonly trace: Simulator.TraceEntry[] = []
  constructor(
    readonly chart: Chart,
    parent?: Run,
    key?: string,
  ) {
    if (parent) {
      const member = parent.frame.children.find((item) => item.key === key)!
      const birth = Kernel.boot(compile(chart), member.input, {
        instanceId: Identity.child(member),
        ancestors: parent.frame.ancestry,
        beginOnArm: true,
        trace: true,
        now: 0,
      })
      this.sim = Effect.runSync(Simulator.fromSnapshot(chart, birth.snapshot))
      this.record("make", birth)
    } else this.sim = Effect.runSync(Simulator.make(chart))
    this.trace.push(...this.sim.trace)
  }
  get frame() {
    return this.sim.snapshot
  }
  get state() {
    return this.frame.program.nodes[this.frame.active.at(-1)!]!.tag
  }
  get plan() {
    return this.trace.at(-1)?.step?.plan ?? []
  }
  accept(next: ReturnType<Simulator.Simulator["send"]>, label?: string) {
    const previous = this.sim.trace.length
    this.sim = Result.getOrThrow(next)
    for (const item of this.sim.trace.slice(previous))
      this.trace.push(label ? { ...item, op: label } : item)
  }
  step(packet: Stimulus, label: string = packet._tag) {
    const decision = Kernel.step(this.frame.program, this.frame, packet, {
      trace: true,
      beginOnArm: true,
      now: 0,
    })
    if (decision.committed) this.sim = Effect.runSync(Simulator.fromSnapshot(this.chart, decision.snapshot))
    this.record(label, decision)
    return decision.outcome
  }
  // Execute one synchronous, resource-free binding. Rebuilding the activation
  // on the next click also exercises recovery from the saved retry journal.
  execute(
    member: OccurrenceMember,
    binding: Effect.Effect<Registration, StatechartEngine.InvalidRegistrable>,
    childFailure?: Cause.Cause<unknown>,
  ) {
    const owner = { chartName: this.frame.chartName, instanceId: this.frame.instanceId }
    const meta = this.trace.at(-1)!.step!.meta
    const decisions: Array<{ label: string; step: Decision }> = []
    let head: Frame = this.frame
    Effect.runSync(
      Effect.acquireUseRelease(
        Scope.make(),
        (scope) =>
          Effect.gen(function* () {
            const act = yield* activation(yield* binding, owner, scope)
            const mount = head.program.mounts[member.mount]!
            const host: Host = {
              act,
              member,
              scope,
              meta,
              mount,
              provenance: { _tag: "CommittedIntent", owner, seq: meta.seq, actionIndex: member.mount },
              providers: () => head.facets.providers,
              bindings: () => act,
              current: () =>
                (childFailure ? head.children : head.activities).some(
                  (item) =>
                    item.ref === member.ref && item.attempt === member.attempt && item.status === "Running",
                ),
              submit: (packet) =>
                Effect.gen(function* () {
                  const step = Kernel.step(head.program, head, packet, {
                    trace: true,
                    beginOnArm: true,
                    now: 0,
                  })
                  head = step.snapshot
                  const label =
                    packet._tag === "Outcome"
                      ? Exit.isSuccess(packet.exit)
                        ? "Done"
                        : "Error"
                      : packet._tag
                  decisions.push({ label: mount.name + "." + label, step })
                  for (const intent of step.plan) {
                    if (intent._tag !== "Emit") continue
                    const listener = act.handlers.emits?.[intent.address]
                    if (!Predicate.isFunction(listener)) throw new Error("Missing listener")
                    const effect: unknown = listener({ event: intent.event })
                    if (!auditEffect(effect)) throw new Error("Expected an Effect handler")
                    yield* Effect.provideContext(effect, act.context)
                  }
                  return step
                }),
            }
            if (childFailure) {
              const retry = yield* ActivityHost.retryChild(
                host,
                Exit.failCause(childFailure),
                member.childThrough!,
              )
              if (!retry) throw new Error("RetryRender declined the first failure")
            } else yield* ActivityHost.run(host)
          }),
        (scope, exit) => Scope.close(scope, exit),
      ),
    )
    this.sim = Effect.runSync(Simulator.fromSnapshot(this.chart, head))
    for (const { label, step } of decisions) this.record(label, step)
  }
  private record(label: string, step: Decision) {
    this.trace.push({
      op: step.committed ? label : label + " · " + step.outcome,
      step,
      from: 0,
      to: 0,
      outcome: step.committed ? "Step" : step.outcome === "Stale" ? "Stale" : "Noop",
    })
  }
  childPaths(child: Run | undefined) {
    // A settled child keeps its terminal configuration until its owner exits.
    return child && this.frame.children.some((member) => Identity.child(member) === child.frame.instanceId)
      ? child.frame.configuration
      : []
  }
  deliver(child: Run, label: string) {
    const member = this.frame.children.find((item) => Identity.child(item) === child.frame.instanceId)
    const { frame } = child
    if (!member || frame._tag === "Running") throw new Error("No pending child result")
    return this.step(
      {
        ...member,
        _tag: "ChildOutcome",
        through: member.childThrough!,
        exit: frame.cause ? Exit.failCause(frame.cause) : Exit.succeed(frame.value),
      },
      label,
    )
  }
}
export function childRows(parent: Run, child: Run) {
  const member = parent.frame.children[0]
  return [
    readout("Parent sequence", parent.frame.seq),
    readout("Child sequence", child.frame.seq),
    readout("Child instance", child.frame.instanceId),
    readout(member ? "Child state" : "Last child state", child.state),
    readout("Child status", child.frame._tag),
    readout("Parent slot", member?.status ?? "Retired", member?.status === "Settled" ? "ok" : "neutral"),
  ]
}

export function control(
  id: string,
  label: string,
  enabled: boolean,
  apply: () => void,
  kind: LessonBeatAction["kind"] = "send",
) {
  return { button: action(id, label, kind, enabled), apply }
}
interface Panel extends Pick<LessonBeatSnapshot, "relatedActivePaths"> {
  readonly controls: readonly ReturnType<typeof control>[]
  readonly rows: readonly LessonBeatReadout[]
}
export function lab(chart: Chart, setup: (parent: Run) => () => Panel) {
  return experiment(
    () => {
      const run = new Run(chart)
      return { run, panel: setup(run) }
    },
    ({ run, panel }) => {
      const { controls, rows, relatedActivePaths } = panel()
      const snapshot = evidence(
        { snapshot: run.frame, trace: run.trace },
        controls.map((c) => c.button),
        [readout("State", run.state, "active"), ...rows],
      )
      return relatedActivePaths ? { ...snapshot, relatedActivePaths } : snapshot
    },
    (session, id) => {
      session
        .panel()
        .controls.find((c) => c.button.id === id)!
        .apply()
      return session
    },
  )
}
