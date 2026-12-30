import { Statechart, StatechartEngine, type Frame } from "@radiantops/motive"
import {
  Delivery,
  Identity,
  Kernel,
  Snapshot,
  type Decision,
  type Stimulus,
} from "@radiantops/motive/driver"
import { Protocol } from "@radiantops/motive-browser/internal"
import { Cause, Effect, Option, Result, Schema, Stream } from "effect"
import { enact } from "../../lessons/wave2d/recursion.js"
import { birth, freeze, ready, resume, retain } from "../../lessons/wave2d/restart.js"
import { Add, chart, Fail, Jobs, policy, Remove } from "./job-runner.js"

export const Branch = Schema.Literals(["recover", "retry", "replace"])
export type Branch = typeof Branch.Type
const initial = { file: "a.csv" }
const replacement = { file: "b.csv" }

export function start() {
  return birth(chart, initial)
}
export function boot(parent: Frame) {
  return enact(parent, chart)
}
export function deliver(parent: ReturnType<typeof start>, child: ReturnType<typeof boot>) {
  return parent.step(ready(parent.snapshot, child))
}

function step(frame: Frame, packet: Stimulus, now = 0) {
  const answer = Kernel.step(frame.program, frame, packet, { now })
  Snapshot.validate(frame.program, answer.snapshot)
  return answer
}

export function compare(branch: Branch) {
  const saved = retain(chart, initial)
  const before = resume(chart, saved)
  let { parent, child } = resume(chart, saved)
  let captured = child
  const original = parent.children[0]!
  const steps: { label: string; decision: Decision }[] = []
  function commit(label: string, packet: Stimulus, now?: number) {
    const decision = step(parent, packet, now)
    steps.push({ label, decision })
    parent = decision.snapshot
  }
  if (branch === "retry") {
    captured = step(child, { _tag: "Event", event: Fail.make({}) }, 1).snapshot
    const failure = captured.cause!.reasons.find(Cause.isFailReason)!.error
    // Supply a deterministic host decision. The separate client probe runs
    // the bound policy on the memory engine's clock.
    commit(
      "ChildRetry",
      {
        ...original,
        _tag: "ChildRetry",
        through: original.childThrough!,
        journal: {
          policy: "Again",
          version: "r1",
          firstFailure: failure,
          evaluations: [{ at: 1, error: failure }],
          deadline: 3,
        },
      },
      1,
    )
    commit("Retry", { ...original, _tag: "Retry" }, parent.children[0]!.deadline)
  } else if (branch === "replace") {
    commit("Remove", { _tag: "Event", event: Remove.make({}) })
    captured = step(child, { _tag: "Cancel" }).snapshot
    commit("Add", { _tag: "Event", event: Add.make(replacement) })
  }
  // Stop before delivering the new child's first emission.
  if (
    steps.some(({ decision }) =>
      decision.plan.some((i) => i._tag === "Start" && i.member.status === "Running"),
    )
  )
    child = boot(parent).snapshot
  const after = resume(chart, { parent: freeze(parent), child: freeze(child) })
  return { branch, before, after, captured, steps, packet: saved.packet }
}
export type Comparison = ReturnType<typeof compare>

export function replay({ after, packet }: Comparison) {
  return step(after.parent, packet)
}

export const Damage = Schema.Literals(["seq", "ordinal", "through", "journal"])
export type Damage = typeof Damage.Type
function edit<T extends { ref: string; childThrough?: number; retryJournal?: unknown }>(
  item: T,
  damage: Damage,
) {
  if (damage === "ordinal") {
    const parts = Schema.decodeSync(Delivery.Ref)(item.ref)
    return { ...item, ref: JSON.stringify([...parts.slice(0, 7), parts[7] + 1, ...parts.slice(8)]) }
  }
  if (damage === "through") return { ...item, childThrough: 9 }
  if (damage === "journal") {
    const { retryJournal: _removed, ...rest } = item
    return rest
  }
  return item
}

export function tamper(frame: Frame, damage: Damage) {
  const { wire, id } = freeze(frame)
  const seq = damage === "seq" ? 0 : wire.seq
  const members = wire.members.map((row) => {
    const item: { ref: string } = JSON.parse(row.memberJson)
    return { ...row, memberJson: JSON.stringify(edit(item, damage)) }
  })
  const decoded = Effect.runSync(
    Effect.result(Protocol.decodeWireSnapshot(chart, id, { ...wire, seq, members })),
  )
  if (Result.isSuccess(decoded)) throw new Error("Damaged checkpoint was accepted")
  // The public error carries redacted evidence. Apply the identical edit to
  // an independent frame to show the driver's validation law alongside it.
  const m = frame.children[0]!
  const roster = frame.work[m.mount]!
  const work = {
    ...frame.work,
    [m.mount]: { ...roster, rows: { [Snapshot.slot(m.key)]: edit(m, damage) } },
  }
  const copy = new Snapshot.Frame(frame.program, id, seq, frame.active, frame.data, {
    ...frame.facets,
    work,
  })
  try {
    Snapshot.validate(frame.program, copy)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return { fault: decoded.failure, law: error.message }
  }
  throw new Error("Damaged frame was accepted")
}

export const HandleResult = Schema.Struct({
  branch: Branch,
  original: Schema.String,
  current: Schema.String,
  outcome: Schema.String,
  status: Schema.String,
  seq: Schema.Int,
  fresh: Schema.String,
})
export function probe(branch: Branch) {
  return Effect.gen(function* () {
    yield* chart.register(policy)
    const root = (yield* chart.client)(Statechart.id("live"))
    yield* root.start(initial)
    const wait = (attempt: number) =>
      root.changes.pipe(
        Stream.filter((f) => f.children[0]?.attempt === attempt && f.children[0].childThrough === 1),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      )
    yield* wait(1)
    const alphaV1 = yield* root.child(Jobs, "alpha")
    if (branch === "retry") {
      yield* alphaV1.send.Fail()
      yield* wait(2)
    } else if (branch === "replace") {
      yield* root.send.Remove()
      yield* alphaV1.awaitTerminal
      yield* root.send.Add(replacement)
      yield* wait(1)
    }
    const current = yield* root.child(Jobs, "alpha")
    const lookup = yield* current.snapshot
    const lookupId = Identity.child((yield* root.snapshot).children[0]!)
    const sent = yield* Effect.result(alphaV1.send.Fail())
    const end = yield* alphaV1.snapshot
    const frames = compare(branch)
    if (
      alphaV1.id !== frames.before.child.instanceId ||
      current.id !== frames.after.child.instanceId ||
      current.id !== lookupId
    )
      throw new Error("Client and checkpoint addresses disagree")
    if (branch === "recover") {
      const continued = step(frames.after.child, { _tag: "Event", event: Fail.make({}) })
      if (
        continued.snapshot._tag !== end._tag ||
        continued.snapshot.seq !== end.seq ||
        continued.plan.length
      )
        throw new Error("Restored child and memory client disagree")
    }
    return {
      branch,
      original: alphaV1.id,
      current: current.id,
      outcome: Result.isFailure(sent) ? sent.failure._tag : sent.success.outcome,
      status: end._tag,
      seq: end.seq,
      fresh: lookup._tag,
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.timeout("5 seconds"))
}
