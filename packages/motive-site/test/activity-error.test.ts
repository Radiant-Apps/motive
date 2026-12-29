import { issues } from "@radiantops/motive"
import { Cause, Option } from "effect"
import { expect, it } from "vitest"
import {
  Cooldown,
  Halted,
  NeedsNewCard,
  PaymentChart,
  startPayment,
  triggerPayment,
} from "../src/demos/activityError/payment.js"
import { activityError } from "../src/lessons/wave2b/activityError.js"

it("opens on a running Charge before the three standalone listings", () => {
  const { lesson, examples } = activityError
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(examples).toEqual([])
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  expect(blocks[1]?._tag).toBe("Explorable")
  expect(blocks.filter((b) => b._tag === "Code").map((b) => b.filename)).toEqual([
    "payment-charge.ts",
    "resource-only-error.ts",
    "charge-retry.ts",
  ])
  expect(issues(PaymentChart)).toEqual([])
  const state = startPayment()
  expect(state.sim.snapshot).toMatchObject({ seq: 1, configuration: ["", "Charging"] })
  expect(state.sim.snapshot.activities).toMatchObject([{ attempt: 1, status: "Running" }])
  expect(triggerPayment(state, "retry")).toBe(state)
})

it.each(["rate-limited", "multi-fail"] as const)(
  "holds %s for one retry without delivering Charge.Error",
  (trigger) => {
    const state = triggerPayment(startPayment(true), trigger)
    expect(state.evaluations).toBe(1)
    expect(state.sim.snapshot.configuration).toEqual(["", "Charging"])
    expect(state.sim.snapshot.activities[0]).toMatchObject({ attempt: 1, status: "Retrying" })
    expect(state.sim.snapshot.activities[0]?.retryJournal?.evaluations).toHaveLength(1)
    expect(state.decision.trace).toEqual([])
    expect(state.cause).toBeUndefined()
    expect(triggerPayment(state, "card-declined")).toBe(state)
  },
)

it.each([false, true])(
  "routes modeled errors and preserves their causes with retry enabled = %s",
  (retry) => {
    const start = startPayment(retry)
    for (const trigger of ["rate-limited", "multi-fail"] as const) {
      const first = triggerPayment(start, trigger)
      const state = retry ? triggerPayment(first, "retry") : first
      expect(state.evaluations).toBe(Number(retry))
      expect(state.attempt).toBe(retry ? 2 : 1)
      expect(state.decision.trace?.[0]?.winners[0]?.branch).toBe(0)
      expect(Option.getOrThrow(state.sim.snapshot.at(Cooldown))).toMatchObject({
        retryAfterMs: 1500,
        reasonCount: trigger === "multi-fail" ? 2 : 1,
      })
      const reasons = state.cause!.reasons.filter(Cause.isFailReason)
      const rate = { _tag: "RateLimited", retryAfterMs: 1500 }
      const card = { _tag: "CardDeclined", code: "insufficient_funds" }
      expect(reasons.map((reason) => reason.error)).toEqual(
        trigger === "multi-fail" ? [rate, card] : [rate],
      )
      expect(triggerPayment(state, "retry")).toBe(state)
    }
    const declined = triggerPayment(start, "card-declined")
    expect(declined.evaluations).toBe(Number(retry))
    expect(declined.attempt).toBe(1)
    expect(Option.getOrThrow(declined.sim.snapshot.at(NeedsNewCard)).code).toBe("insufficient_funds")
    const refused = triggerPayment(start, "resource-unavailable")
    expect(refused.evaluations).toBe(Number(retry))
    expect(refused.attempt).toBe(1)
    expect(refused.sim.snapshot._tag).toBe("Escalated")
    expect(refused.sim.snapshot.cause).toBe(refused.cause)
    expect(refused.cause!.reasons.find(Cause.isFailReason)?.error).toMatchObject({
      _tag: "ResourceUnavailable",
      resource: "PaymentSession",
      reason: "Busy",
      key: "sess-42",
      path: ["session"],
    })
  },
)

it.each([false, true])("routes Die and mixed causes to Charge.Defect with retry enabled = %s", (retry) => {
  for (const trigger of ["die", "mixed"] as const) {
    const state = triggerPayment(startPayment(retry), trigger)
    expect(state.evaluations).toBe(0)
    expect(state.decision.trace?.[0]?.trigger).toMatch(/:Defect:$/u)
    expect(state.cause?.reasons.map((row) => row._tag)).toEqual(
      trigger === "die" ? ["Die"] : ["Fail", "Die"],
    )
    expect(Option.getOrThrow(state.sim.snapshot.at(Halted)).incidentId).toMatch(/^incident-/u)
    expect(triggerPayment(state, "Reset")).toMatchObject({
      retryEnabled: retry,
      attempt: 1,
      evaluations: 0,
    })
  }
})

it.each([false, true])("starts a fresh charge on each settled choice with retry enabled = %s", (retry) => {
  const escalated = triggerPayment(startPayment(retry), "resource-unavailable")
  const halted = triggerPayment(escalated, "mixed")
  expect(Option.isSome(halted.sim.snapshot.at(Halted))).toBe(true)
  expect(halted.evaluations).toBe(0)
  const first = triggerPayment(halted, "multi-fail")
  const settled = retry ? triggerPayment(first, "retry") : first
  expect(Option.getOrThrow(settled.sim.snapshot.at(Cooldown)).reasonCount).toBe(2)
  expect(settled.attempt).toBe(retry ? 2 : 1)
  const declined = triggerPayment(settled, "card-declined")
  expect(declined).toMatchObject({
    retryEnabled: retry,
    trigger: "card-declined",
    attempt: 1,
    evaluations: Number(retry),
  })
  expect(Option.isSome(declined.sim.snapshot.at(NeedsNewCard))).toBe(true)
  expect(declined.cause?.reasons).toHaveLength(1)
})
