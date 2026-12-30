import type { Frame } from "@radiantops/motive"
import { Identity, Snapshot } from "@radiantops/motive/driver"
import { Protocol } from "@radiantops/motive-browser/internal"
import { Effect, Result } from "effect"
import { Run, type Chart } from "./lab.js"
import { enact } from "./recursion.js"

export function freeze(frame: Frame) {
  Snapshot.validate(frame.program, frame)
  return { id: frame.instanceId, wire: Effect.runSync(Protocol.encodeWireSnapshot(frame)) }
}

function recover(chart: Chart, saved: ReturnType<typeof freeze>) {
  const decoded = Effect.runSync(Effect.result(Protocol.decodeWireSnapshot(chart, saved.id, saved.wire)))
  if (Result.isFailure(decoded)) throw decoded.failure
  return decoded.success
}

export function birth(chart: Chart, input?: unknown) {
  return new Run(chart, input, { instanceId: "live" })
}

export function ready(parent: Frame, child: Run) {
  const emission = child.trace[0]!.step!.plan.find((item) => item._tag === "Emit")!
  return {
    mount: parent.children[0]!.mount,
    key: parent.children[0]!.key!,
    ref: parent.children[0]!.ref,
    attempt: parent.children[0]!.attempt,
    _tag: "ChildEmit" as const,
    n: 1,
    address: emission.address,
    event: emission.event,
  }
}

export function retain(chart: Chart, input?: unknown) {
  const parent = birth(chart, input)
  const child = enact(parent.snapshot, chart)
  const packet = ready(parent.snapshot, child)
  parent.step(packet)
  return { parent: freeze(parent.snapshot), child: freeze(child.snapshot), packet }
}

// The wire decoder validates each frame separately. Check their relationship too.
export function resume(chart: Chart, saved: Pick<ReturnType<typeof retain>, "parent" | "child">) {
  const parent = recover(chart, saved.parent)
  const child = recover(chart, saved.child)
  if (
    child.instanceId !== Identity.child(parent.children[0]!) ||
    child.ancestry[0]!.instanceId !== parent.instanceId
  )
    throw new Error("Mismatched child checkpoint")
  return { parent, child }
}
