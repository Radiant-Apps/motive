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
  restart,
  startRace,
} from "../src/demos/persistence/model.js"

it("rolls the entire proposal back and admits a fresh command on the surviving order", () => {
  const before = operate(initial(), "before")
  expect(before).toMatchObject({
    proposedSeq: 2,
    recoveredSeq: 1,
    duty: undefined,
    receipt: undefined,
    plannedOutbox: [],
  })
  expect(Option.isSome(before.snapshot.at(Pending))).toBe(true)
  expect(before.snapshot.at(Approved)).toEqual(Option.none())
  expect(operate(before, "exact")).toMatchObject({
    outcome: "Handled (#2)",
    recoveredSeq: 2,
    duty: "ReceiptRequested",
  })
  expect(Option.getOrThrow(operate(before, "edited").approved).approver).toBe("Sam Patel")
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
  const replayed = operate(after, "exact")
  expect(replayed.outcome).toBe("CommandReceipt (#2, replay)")
  expect(replayed.snapshot).toBe(after.snapshot)
  const conflict = operate(replayed, "edited")
  expect(conflict).toMatchObject({ outcome: "Conflict", receipt: after.receipt, duty: after.duty })
  const expired = operate(conflict, "expire")
  expect(expired).toMatchObject({ outcome: "ReceiptExpired", receipt: { key, digest: null, seq: null } })
  expect(operate(expired, "exact").outcome).toBe("ReceiptExpired")
  expect(operate(expired, "deliver")).toBe(expired)
  const ready = operate(expired, "boot")
  expect(ready).toMatchObject({ ready: true, duty: after.duty })
  expect(operate(ready, "deliver")).toMatchObject({ delivered: true, duty: undefined })
  expect(operate(operate(operate(after, "boot"), "deliver"), "exact")).toMatchObject({
    duty: undefined,
    outcome: replayed.outcome,
  })
})
it("recovers the same head and duty with two, one or no history rows", () => {
  expect(policies.map((p) => restart(p).rows)).toEqual([[1, 2], [2], []])
  for (const p of policies)
    expect(restart(p, true).result).toMatchObject({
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
  expect(advance(lost, "resume")).toBe(lost)
  expect(replay(advance(lost, "repeat"))).toMatchObject({
    installed: { epoch: 2, startId: "s-01" },
    verdict: "Match",
    writes: 2,
    count: 1,
  })
})
