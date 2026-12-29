import { Identity } from "@radiantops/motive/driver"
import { expect, it, onTestFinished } from "vitest"
import { PaymentRun } from "../src/demos/retryPolicies/paymentChart.js"
import { ChildBudgetRun } from "../src/demos/retryPolicies/childBudgetChart.js"

function usingRun<T extends { dispose(): void }>(run: T): T {
  onTestFinished(() => run.dispose())
  return run
}

it("preserves the committed deadline, then replays the saved failure under a new schedule", () => {
  const run = usingRun(new PaymentRun())
  const first = run.member!
  run.dispatch("RateLimited")
  const journal = run.member!.retryJournal!
  expect(journal).toEqual({
    policy: "ChargeBackoff",
    version: "1",
    firstFailure: { _tag: "RateLimited", retryAfterMs: 1000 },
    deadline: 1000,
    evaluations: [{ at: 0, error: { _tag: "RateLimited", retryAfterMs: 1000 } }],
  })
  const prior = run.runner.act
  expect(prior.retries.size).toBe(1)
  run.dispatch("Advance")
  run.dispatch("Crash")
  run.dispatch("Deploy")
  expect(run.runner.act).not.toBe(prior)
  expect(prior.retries.size).toBe(0)
  expect(run.runner.act.retries.size).toBe(0)
  expect(run.member!.retryJournal).toEqual(journal)
  expect(run.member!.retryJournal).not.toBe(journal)
  expect(run.member).toMatchObject({ status: "Retrying", deadline: 1000 })
  run.dispatch("Advance")
  expect(run.member).toMatchObject({ ref: first.ref, attempt: 2, delivery: { epoch: 2 } })
  expect(run.replayed).toBe(0)
  run.dispatch("RateLimited")
  expect(run.replayed).toBe(1)
  expect(run.member!.retryJournal!.evaluations.map((row) => row.at)).toEqual([0, 1000])
  expect(run.member!.deadline).toBe(9000)
  run.dispatch("Jump")
  run.dispatch("Succeed")
  expect(run.clock.now).toBe(9000)
  expect(run.runner.frame.states.at(-1)).toMatchObject({ _tag: "Paid", receipt: "rcpt_942" })
})

it("changes the next delay without rescheduling an existing wait", () => {
  const run = usingRun(new PaymentRun())
  run.dispatch("Deploy")
  run.dispatch("RateLimited")
  expect(run.member!.deadline).toBe(4000)
  run.dispatch("Deploy")
  expect(run.runner.act.retries.size).toBe(1)
  run.dispatch("Baseline")
  expect(run.member!.deadline).toBe(4000)
  run.dispatch("Jump")
  run.dispatch("RateLimited")
  expect(run.member!.deadline).toBe(6000)
  expect(run.replayed).toBe(1)
  run.dispatch("CancelOrder")
  run.dispatch("Deploy")
  expect(run.deploy).toBe(false)
})

it.each([false, true])(
  "counts three attempts, then starts a new occurrence (includeAttempt %s)",
  (mode) => {
    const run = usingRun(new PaymentRun(mode))
    const original = run.member!.ref
    for (const deadline of [1000, 3000]) {
      run.dispatch("RateLimited")
      expect(run.member!.deadline).toBe(deadline)
      run.dispatch("Jump")
    }
    run.dispatch("RateLimited")
    expect(run.member).toBeUndefined()
    expect(run.lastFailure?._tag).toBe("RateLimited")
    expect(run.attempts.map((a) => a.attempt)).toEqual([1, 2, 3])
    expect(new Set(run.attempts.map((a) => a.key)).size).toBe(mode ? 3 : 1)
    for (const a of run.attempts) {
      expect(a.ref).toBe(original)
      expect(a.key).toBe(Identity.digest(mode ? JSON.stringify([original, a.attempt]) : original))
    }
    run.dispatch("RetryOrder")
    expect(run.member!.ref).not.toBe(original)
    expect(run.member!.attempt).toBe(1)
    expect(run.member!.retryJournal).toBeUndefined()
    expect(run.currentKey).not.toBe(run.attempts[0]!.key)
    run.dispatch("CardDeclined")
    expect(run.lastFailure?._tag).toBe("CardDeclined")
    expect(run.attempts.at(-1)!.delay).toBeUndefined()
  },
)

it("delivers the last modeled error, and bypasses the retry binding on a Die", () => {
  const run = usingRun(new PaymentRun())
  run.dispatch("RateLimited")
  run.dispatch("Jump")
  run.dispatch("CardDeclined")
  expect(run.lastFailure?._tag).toBe("CardDeclined")
  run.dispatch("RetryOrder")
  run.dispatch("RateLimited")
  run.dispatch("Crash")
  run.dispatch("Jump")
  run.dispatch("Die")
  expect(run.replayed).toBe(0)
  expect(run.runner.state).toBe("Halted")
  expect(run.member).toBeUndefined()
})

it("retires a pending retry and actually rejects the stale packet without a new commit", () => {
  const run = usingRun(new PaymentRun())
  run.dispatch("RateLimited")
  run.dispatch("Advance")
  const waiting = run.member!
  const history = structuredClone(run.attempts)
  run.dispatch("CancelOrder")
  expect(run.attempts).toEqual(history)
  expect(run.attempts[0]).toMatchObject({ attempt: 1, outcome: "RateLimited", delay: 1000 })
  expect(run.markers.at(-1)).toMatchObject({ at: 500, deadline: 1000, outcome: "Stale" })
  expect(run.runner.state).toBe("Cancelled")
  expect(run.runner.step({ ...waiting, _tag: "Retry" }).committed).toBe(false)
  expect(run.runner.frame.seq).toBe(3)
  expect(run.runner.act.retries.size).toBe(0)
  expect(run.member).toBeUndefined()
})

it.each([false, true])("spends independent parent and inner budgets (inner retry %s)", (inner) => {
  const run = usingRun(new ChildBudgetRun(inner))
  const ref = run.slot!.ref
  for (const attempt of [1, 2]) {
    expect(run.slot).toMatchObject({ ref, attempt })
    expect(run.child.frame.instanceId).toBe(Identity.child(run.slot!))
    expect(run.activity!.attempt).toBe(1)
    run.dispatch("Fail")
    expect(run.activity?.deadline).toBe(inner ? run.clock.now + 500 : undefined)
    if (inner) {
      run.dispatch("Advance")
      run.dispatch("Fail")
    }
    expect(run.child.frame._tag).toBe("Error")
    expect(run.slot?.deadline).toBe(attempt === 1 ? run.clock.now + 1000 : undefined)
    expect(run.slot?.retryJournal?.evaluations.length).toBe(attempt === 1 ? 1 : undefined)
    if (attempt === 1) run.dispatch("Advance")
  }
  expect(run.parent.state).toBe("ManualReview")
  expect(run.total).toBe(inner ? 4 : 2)
  expect(run.clock.now).toBe(inner ? 2000 : 1000)
  expect(new Set(run.children.map((c) => c.runner.frame.instanceId)).size).toBe(2)
  expect(new Set(run.children.map((c) => c.calls[0]!.key)).size).toBe(2)
  for (const child of run.children) {
    expect(child.calls.map((c) => c.attempt)).toEqual(inner ? [1, 2] : [1])
    expect(new Set(child.calls.map((c) => c.key)).size).toBe(1)
  }
})

it.each([false, true])(
  "sends success or an escalated defect straight to Order (inner retry %s)",
  (inner) => {
    const run = usingRun(new ChildBudgetRun(inner))
    run.dispatch("Die")
    expect(run.child.frame._tag).toBe("Escalated")
    expect(run.parent.state).toBe("Halted")
    expect(run.total).toBe(1)
    expect(run.slot).toBeUndefined()
    const paid = usingRun(new ChildBudgetRun(inner))
    paid.dispatch("Succeed")
    expect(paid.child.frame._tag).toBe("Done")
    expect(paid.parent.state).toBe("Fulfilled")
  },
)

it("keeps both labs and the schedule implementation in the retry lesson's lazy chunk", async () => {
  const { join } = await import("node:path")
  const { bundleBrowser } = await import("../scripts/build-site.ts")
  const files = await bundleBrowser({ site: join(import.meta.dirname, "../dist/client/entry.js") })
  const chunks = (needle: string) =>
    [...files].filter(([, text]) => text.includes(needle)).map(([file]) => file)
  const lesson = chunks("PaymentRetryLab")
  expect(lesson).toEqual([expect.stringMatching(/^chunks\/retryPolicies-/u)])
  for (const needle of [
    "ChildBudgetLab",
    "4s exp (deploy)",
    "ChargeBackoff",
    "RetryFulfillment",
    ".rp-checkpoint",
  ]) {
    expect(chunks(needle)).toEqual(lesson)
  }
  const name = lesson[0]!
  const imports = chunks(name)
  expect(imports).toEqual(["site.js"])
  const entry = files.get(imports[0]!)!
  expect(entry.slice(0, entry.indexOf(name))).toMatch(/import\(.\.\/$/u)
})
