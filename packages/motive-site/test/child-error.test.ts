import { Cause, Exit } from "effect"
import { expect, it } from "vitest"
import { compare, gate, incoming } from "../src/demos/childError/runtime.js"

it("separates child commits from delivery and preserves the exact boundary reasons", () => {
  const ready = compare("ready", false, false)
  const held = compare("held", false, false)
  expect(ready.map(({ child }) => child.seq)).toEqual([1, 1, 1])
  expect(held.map(({ child }) => [child.seq, child._tag])).toEqual([
    [2, "Error"],
    [2, "Error"],
    [2, "Escalated"],
  ])
  expect(held.map(({ child }) => child.cause?.reasons)).toEqual([
    incoming.reasons.slice(0, 1),
    [Cause.makeFailReason({ _tag: "AssetAuditFailed", files: ["cover.svg", "map.png"] })],
    incoming.reasons,
  ])
  for (const item of held) {
    expect(item.parent.seq).toBe(1)
    expect(item.slot).toBe("Running")
    expect(item.cause).toBeUndefined()
  }
  for (const targetless of [false, true]) {
    for (const item of compare("delivered", targetless, false)) {
      expect(item.parent.seq).toBe(2)
      expect(item.state).toBe(targetless ? "Preparing" : "NeedsRevision")
      expect(item.slot).toBe(targetless ? "Settled" : "Retired")
      expect(item.cause).toEqual(item.child.cause)
      expect(item.error).toEqual(item.child.cause!.reasons.find(Cause.isFailReason)!.error)
      expect(item.parent.children[0]?.exit).toEqual(targetless ? Exit.failCause(item.cause!) : undefined)
    }
    const [nested] = compare("delivered", targetless, true)
    expect(nested!.child._tag).toBe("Escalated")
    expect(nested!.cause).toEqual(Cause.fail("missing-artwork"))
  }
})

it("routes the whole Cause, including a Die after a modeled failure", () => {
  const fail = gate("fail")
  expect(fail.cause).toEqual(incoming)
  expect(fail.state).toBe("NeedsRevision")
  const mixed = gate("mixed")
  expect(mixed.child._tag).toBe("Escalated")
  expect(mixed.state).toBe("EscalatedToOps")
  expect(mixed.ops?.defect).toEqual(fail.error)
  expect(mixed.ops?.incident.origin).toBe("Child")
  expect(mixed.ops?.incident.cause.reasons).toEqual([
    incoming.reasons[0],
    Cause.makeDieReason("Corrupt font table"),
  ])
  expect(mixed.cause).toBeUndefined()
})

it("distinguishes an unexpected interruption from a parent stop", () => {
  const interrupted = gate("interrupt")
  expect(interrupted.child._tag).toBe("Interrupted")
  expect(interrupted.ops?.defect).toMatchObject({ _tag: "ChildInterruptedWithoutCancellation" })
  const cancelled = gate("cancel")
  expect(cancelled.child._tag).toBe("Cancelled")
  expect(cancelled.state).toBe("Aborted")
  expect(cancelled.parent.seq).toBe(2)
  expect(cancelled.ops).toBeUndefined()
  expect(cancelled.cause).toBeUndefined()
})
