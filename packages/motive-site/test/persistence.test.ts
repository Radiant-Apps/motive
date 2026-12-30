import { createHash } from "node:crypto"
import { Option } from "effect"
import { expect, it } from "vitest"
import { Approved, Pending } from "../src/lessons/charts/approval.js"
import {
  advance,
  initial,
  matches,
  operate,
  policies,
  replay,
  retainedSteps,
  startRace,
} from "../src/demos/persistence/model.js"

it("rolls back the decision and lets either a new retry or the persisted Apply arrive first", () => {
  const before = operate(initial(), "before")
  expect(before).toMatchObject({
    proposedSeq: 2,
    recoveredSeq: 1,
    epoch: 1,
    duty: undefined,
    receipt: undefined,
    plannedOutbox: [],
  })
  expect(Option.isSome(before.snapshot.at(Pending))).toBe(true)
  expect(before.snapshot.at(Approved)).toEqual(Option.none())
  expect(operate(before, "exact")).toMatchObject({
    outcome: "Handled (#2)",
    epoch: 2,
    ready: false,
    recoveredSeq: 2,
    duty: "ReceiptRequested",
  })
  const sam = operate(before, "edited")
  expect(sam).toMatchObject({ recoveredSeq: 2, epoch: 2, ready: false })
  expect(Option.getOrThrow(sam.approved).approver).toBe("Sam Patel")
  expect(operate(sam, "boot")).toMatchObject({ epoch: 2, ready: true, snapshot: sam.snapshot })
  expect(operate(sam, "exact").outcome).toBe("Conflict")
  const ada = operate(before, "boot")
  expect(ada).toMatchObject({ recoveredSeq: 2, epoch: 2, ready: true })
  expect(Option.getOrThrow(ada.approved).approver).toBe("Ada Chen")
  expect(operate(ada, "edited").outcome).toBe("Conflict")
})
it("answers with the original position, a conflict or a tombstone independently of delivery", () => {
  const after = operate(initial(), "after")
  const key = "appr-order-42-v1"
  const digest = createHash("sha256")
    .update(JSON.stringify({ _tag: "Approve", approvalId: key, approver: "Ada Chen" }))
    .digest("hex")
  expect(after).toMatchObject({
    proposedSeq: 2,
    recoveredSeq: 2,
    duty: "ReceiptRequested",
    receipt: { key, digest, seq: 2 },
    plannedOutbox: ["ReceiptRequested"],
  })
  expect(Option.getOrThrow(after.approved).approver).toBe("Ada Chen")
  for (const action of ["exact", "edited", "expire"])
    expect(operate(after, action)).toMatchObject({ recoveredSeq: 2, epoch: 2, ready: false })
  const replayed = operate(after, "exact")
  expect(replayed.outcome).toBe("Receipt replayed")
  expect(replayed.snapshot).toBe(after.snapshot)
  const conflict = operate(replayed, "edited")
  expect(conflict).toMatchObject({ outcome: "Conflict", receipt: after.receipt, duty: after.duty })
  const expired = operate(conflict, "expire")
  expect(expired).toMatchObject({ outcome: "ReceiptExpired", receipt: { key, digest: null, seq: null } })
  expect(operate(expired, "exact").outcome).toBe("ReceiptExpired")
  expect(operate(expired, "deliver")).toBe(expired)
  const ready = operate(expired, "boot")
  expect(ready).toMatchObject({ ready: true, duty: after.duty, outcome: "Successor ready" })
  expect(operate(ready, "deliver")).toMatchObject({
    delivered: true,
    duty: undefined,
    outcome: "Duty settled",
  })
  expect(operate(operate(operate(after, "boot"), "deliver"), "exact")).toMatchObject({
    duty: undefined,
    outcome: replayed.outcome,
  })
})
it("recovers the same head and duty with two, one or no history rows", () => {
  const order = operate(initial(), "after")
  expect(policies.map((p) => retainedSteps(operate(order, p)))).toEqual([[1, 2], [2], []])
  for (const p of policies)
    expect(operate(operate(operate(initial(), p), "after"), "boot")).toMatchObject({
      policy: p,
      recoveredSeq: 2,
      duty: "ReceiptRequested",
      receipt: { seq: 2 },
    })
})
it("separates stale grants from duplicate inserts under one grant", () => {
  const paused = advance(startRace(), "claim")
  const taken = advance(paused, "takeover")
  const late = advance(taken, "resume")
  expect(matches(replay(taken).installed, { epoch: 2, startId: "s-02" })).toBe(false)
  expect(replay(late)).toMatchObject({
    attempts: 2,
    installed: { epoch: 2, startId: "s-01" },
    verdict: "StaleProviderEpoch",
    writes: 1,
    count: 1,
    writer: "Runner B",
  })
  expect(replay(advance(late, "fence"))).toMatchObject({
    installed: undefined,
    verdict: "Unchecked",
    writes: 2,
    count: 1,
  })
  const lost = advance(advance(paused, "lose"), "takeover")
  expect(advance(lost, "lose")).toBe(lost)
  expect(advance(lost, "resume")).toBe(lost)
  expect(replay(advance(lost, "repeat"))).toMatchObject({
    installed: { epoch: 2, startId: "s-01" },
    verdict: "Match",
    writes: 2,
    count: 1,
  })
})
