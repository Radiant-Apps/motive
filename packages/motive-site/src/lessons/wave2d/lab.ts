import { type Resource, type Frame, Simulator, type Statechart } from "@radiantops/motive"
import {
  compile,
  Delivery,
  Kernel,
  Publication,
  ResourceProtocol,
  type Decision,
  type Stimulus,
} from "@radiantops/motive/driver"
import { Effect, Exit, Predicate, Schema } from "effect"
import type { LessonBeatAction, LessonBeatReadout, LessonBeatSnapshot } from "../../contracts.js"
import { action, evidence, experiment, readout, restoredFrame, type Execution } from "../runtime.js"

export type Chart = Statechart.AnyStatechart
export function control(
  id: string,
  label: string,
  enabled: boolean,
  apply: () => void,
  kind: LessonBeatAction["kind"] = "send",
) {
  return { button: action(id, label, kind, enabled), apply }
}
export interface Panel {
  readonly run?: Execution
  readonly controls: readonly ReturnType<typeof control>[]
  readonly rows: readonly LessonBeatReadout[]
}
export function lab(chart: Chart, setup: () => () => Panel, relatedCharts?: readonly Chart[]) {
  const createRuntime = experiment(
    setup,
    (panel): LessonBeatSnapshot => {
      const { run, controls, rows } = panel()
      const actions = controls.map((c) => c.button)
      // An open leaf can be compiled and inspected, but has no initial commit.
      // Focus its root declaration at sequence zero until a provider closes it.
      if (!run)
        return {
          seq: 0,
          activePaths: [compile(chart).nodes[0]!.path],
          actions,
          readouts: rows,
          trace: [
            {
              seq: 0,
              trigger: "Compile",
              outcome: "Noop",
              activePaths: [compile(chart).nodes[0]!.path],
              summary: "No root instance",
            },
          ],
        }
      const f = run.snapshot
      const snapshot = evidence(run, actions, [
        readout("State", f.program.nodes[f.active.at(-1) ?? 0]!.tag, "active"),
        ...rows,
      ])
      const last = snapshot.trace.at(-1)
      if (last && f.program.chart !== chart) restoredFrame(f.program.chart, last)
      return snapshot
    },
    (panel, id) => {
      panel()
        .controls.find((c) => c.button.id === id)!
        .apply()
      return panel
    },
  )
  return { chart, createRuntime, ...(relatedCharts && { relatedCharts }) }
}

export function law(tryIt: () => unknown) {
  try {
    tryIt()
  } catch (error) {
    if (Predicate.hasProperty(error, "_tag") && typeof error._tag === "string") return error._tag
    throw error
  }
  return "Accepted"
}
type StringKey = Resource.Base<
  string,
  { key: typeof Schema.String; resource: typeof Schema.Unknown },
  undefined,
  undefined
>
export function request(frame: Frame): Resource.Acquisition<StringKey> {
  const claim = frame.activities[0]!.claims![0]!
  const p = frame.facets.providers[claim.provider]!
  return {
    ...ResourceProtocol.acquisition(p, claim),
    provenance: { _tag: "ExternalAdmission", admissionId: claim.owner },
    key: Schema.decodeUnknownSync(Schema.String)(claim.key),
    profile: undefined,
  }
}
export function operation(step: Decision, index: number): Resource.Settlement<StringKey> {
  const item = step.plan[index]!
  if (item._tag !== "Settle") throw new Error("Expected settlement")
  const { evidence: _evidence, ...op } = item.operation
  return {
    ...op,
    provenance: {
      _tag: "CommittedIntent",
      owner: { chartName: step.snapshot.chartName, instanceId: step.snapshot.instanceId },
      seq: step.snapshot.seq,
      actionIndex: index,
    },
    key: Schema.decodeUnknownSync(Schema.String)(item.operation.key),
    profile: undefined,
    commit: ResourceProtocol.commit(step.snapshot, step.snapshot.seq, index),
  }
}

// Keep the provider's reply separate from the chart's confirmation. Simulator.resolve
// normally handles both in one call, which hides the recovery window.
export class Run implements Execution {
  snapshot: Frame
  readonly trace: Simulator.TraceEntry[] = []
  constructor(
    readonly chart: Chart,
    input?: unknown,
    options: Kernel.Options = {},
  ) {
    const birth = Kernel.boot(compile(chart), input, { trace: true, beginOnArm: true, now: 0, ...options })
    this.snapshot = birth.snapshot
    this.record("make", birth)
  }
  private record(op: string, step: Decision) {
    this.trace.push({
      op,
      step,
      from: 0,
      to: 0,
      outcome: step.committed ? "Step" : step.outcome === "Stale" ? "Stale" : "Noop",
    })
  }
  get member() {
    return this.snapshot.activities[0]!
  }
  restore() {
    this.snapshot = Effect.runSync(Simulator.fromSnapshot(this.chart, this.snapshot)).snapshot
  }
  step(packet: Stimulus, label: string = packet._tag, options: Kernel.Options = {}) {
    const step = Kernel.step(this.snapshot.program, this.snapshot, packet, {
      trace: true,
      beginOnArm: true,
      now: 0,
      ...options,
    })
    this.snapshot = step.snapshot
    this.record(label, step)
    return step
  }
  finish(exit: Exit.Exit<unknown, unknown>) {
    const m = this.member
    const finish = Delivery.finish(m.delivery!)
    const outputs = Publication.manifest(this.snapshot.program.mounts[m.mount]!, m, exit, {})
    return outputs.length
      ? this.step({ ...m, _tag: "Publish", outputs, finish, exit })
      : this.step({ ...m, _tag: "Outcome", exit, finish }, Exit.isSuccess(exit) ? "Done" : "Error")
  }
  confirm(row: ResourceProtocol.Output, member = this.member) {
    const confirmation = { provider: row.provider, path: row.path, keyId: row.keyId! }
    return this.step({ ...member, _tag: "Published", confirmation }, "Published · " + row.path.join("."))
  }
}
