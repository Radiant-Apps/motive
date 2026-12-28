import type { Frame, Simulator } from "@radiantops/motive"
import {
  Identity,
  Kernel,
  Snapshot,
  compile,
  type Decision,
  type Stimulus,
} from "@radiantops/motive/driver"
import { Protocol } from "@radiantops/motive-browser/internal"
import { Effect, Result } from "effect"
import { readout } from "../runtime.js"
import { control, lab, Run, type Chart } from "./lab.js"
import { enact, generation } from "./recursion.js"
import * as first from "./charts/restart01.js"
import * as restore from "./charts/restart02.js"
import * as compare from "./charts/restart03.js"

function coordinates(frame: Frame) {
  const member = frame.children[0]!
  return [
    readout("Key", member.key!),
    readout("Generation", generation(member)),
    readout("Reference", member.ref),
    readout("Attempt", member.attempt),
    readout("Child ID", Identity.child(member)),
    readout("childThrough", member.childThrough!),
  ]
}
const restart01 = lab(first.chart, () => {
  const run = new Run(first.chart)
  let child: Frame | undefined
  return () => ({
    run,
    controls: [
      control("start", "Enact alpha", !child, () => {
        child = enact(run.snapshot, first.chart).snapshot
      }),
    ],
    rows: [
      readout("Births", child ? 1 : 0),
      readout("Enacted ID", child?.instanceId ?? "Pending"),
      ...coordinates(run.snapshot),
    ],
  })
})

// Only the wire image crosses the runner boundary. Decoding resolves states,
// mount IDs and member rows against the newly supplied program.
function freeze(frame: Frame) {
  Snapshot.validate(frame.program, frame)
  return Object.freeze({ id: frame.instanceId, wire: Effect.runSync(Protocol.encodeWireSnapshot(frame)) })
}
function recover(chart: Chart, saved: ReturnType<typeof freeze>, damage = false) {
  const wire = damage ? { ...saved.wire, seq: 0 } : saved.wire
  const decoded = Effect.runSync(Effect.result(Protocol.decodeWireSnapshot(chart, saved.id, wire)))
  if (Result.isFailure(decoded)) throw decoded.failure
  Snapshot.validate(compile(chart), decoded.success)
  return decoded.success
}
export function retain(chart: Chart) {
  const parent = new Run(chart)
  const m = parent.snapshot.children[0]!
  const child = enact(parent.snapshot, chart)
  const ready = child.trace[0]!.step!.plan.find((item) => item._tag === "Emit")!
  parent.step({ ...m, _tag: "ChildEmit", n: 1, address: ready.address, event: ready.event }, "Ready")
  return Object.freeze({ parent: freeze(parent.snapshot), child: freeze(child.snapshot) })
}
export function resume(chart: Chart, saved: ReturnType<typeof retain>) {
  const parent = recover(chart, saved.parent)
  const child = recover(chart, saved.child)
  if (
    child.instanceId !== Identity.child(parent.children[0]!) ||
    child.ancestry[0]!.instanceId !== parent.instanceId
  )
    throw new Error("Mismatched child checkpoint")
  return { parent, child }
}
function record(op: string, step: Decision): Simulator.TraceEntry {
  return {
    op,
    step,
    from: step.meta.receivedAt,
    to: step.meta.receivedAt,
    outcome: step.committed ? "Step" : step.outcome === "Stale" ? "Stale" : "Noop",
  }
}
const restart02 = lab(restore.chart, () => {
  const saved = retain(restore.chart)
  let frames: ReturnType<typeof resume> | undefined
  let replay: Decision | undefined
  let rejection = "Untested"
  return () => ({
    ...(frames && {
      run: {
        snapshot: frames.parent,
        trace: [record("Ready replay", replay!)],
      },
    }),
    controls: [
      control("damage", "Decode a zero sequence", true, () => {
        try {
          recover(restore.chart, saved.parent, true)
        } catch (error) {
          if (error instanceof Error && "_tag" in error) rejection = String(error._tag)
          else throw error
        }
      }),
      control("recover", "Restore both frames", !frames, () => {
        frames = resume(restore.chart, saved)
        const { parent } = frames
        replay = Kernel.step(parent.program, parent, {
          ...parent.children[0]!,
          _tag: "ChildEmit",
          address: "Ready",
          event: restore.Ready.make({}),
          n: 1,
        })
      }),
    ],
    rows: [
      readout("Checkpoint", "Parent #" + saved.parent.wire.seq + " · child #" + saved.child.wire.seq),
      readout("Negative control", rejection),
      readout("Recovered", frames ? "Both frames" : "No runner"),
      readout("Ready replay", replay?.outcome ?? "Pending"),
      readout(
        "Extra births",
        replay ? replay.plan.filter((item) => item._tag === "Start").length : "Pending",
      ),
      readout("Retained ID", saved.child.id),
      ...(frames ? coordinates(frames.parent) : []),
    ],
  })
})
const restart03 = lab(compare.chart, () => {
  const saved = retain(compare.chart)
  const before = resume(compare.chart, saved).parent
  const original = before.children[0]!
  let frame = before
  const trace: Simulator.TraceEntry[] = [{ op: "Original", from: 0, to: 0, outcome: "Noop" }]
  let choice = "Original"
  let late = "Pending"
  function step(packet: Stimulus, now = 0) {
    const decision = Kernel.step(frame.program, frame, packet, { now, trace: true })
    trace.push(record(packet._tag, decision))
    frame = decision.snapshot
    return decision.outcome
  }
  function run(mode: string) {
    frame = resume(compare.chart, saved).parent
    trace.length = 0
    choice = mode
    if (mode === "Retry") {
      step({
        ...original,
        _tag: "ChildRetry",
        through: original.childThrough!,
        journal: {
          policy: "Again",
          version: "r1",
          firstFailure: "retry",
          evaluations: [{ at: 1, error: "retry" }],
          deadline: 3,
        },
      })
      step({ ...original, _tag: "Retry" }, 3)
    } else if (mode === "Replace") {
      step({ _tag: "Event", event: compare.Remove.make({}) })
      step({ _tag: "Event", event: compare.Add.make({}) })
    }
    Snapshot.validate(frame.program, frame)
    late = step({ ...original, _tag: "ChildEmit", address: "Ready", event: compare.Ready.make({}), n: 1 })
  }
  return () => {
    const m = frame.children[0]!
    return {
      run: { snapshot: frame, trace },
      controls: ["Recover", "Retry", "Replace"].map((label, i) =>
        control(
          label.toLowerCase(),
          ["Restore runner", "ChildRetry → Retry", "Remove and re-add"][i]!,
          choice !== label,
          () => run(label),
        ),
      ),
      rows: [
        readout("Operation", choice),
        readout("Parent reference", m.ref === original.ref ? "Same" : "Fresh"),
        readout("Generation change", generation(m) === generation(original) ? "Same" : "Fresh"),
        readout("Child identity", Identity.child(m) === saved.child.id ? "Same" : "Fresh"),
        readout("Old delivery", late),
        ...coordinates(frame),
      ],
    }
  }
})
export const restart = { restart01, restart02, restart03 }
