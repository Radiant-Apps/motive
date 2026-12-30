import { Effect } from "effect"
import { expect, it } from "vitest"
import { fold, openDelivery } from "../src/demos/atomicPublication/runtime.js"

it("discards both the exit patch and staged emit on either transition failure", () => {
  for (const [action, failure] of [
    ["Rush", "UpdateTargetMustRemainActive"],
    ["Empty", "SchemaError"],
  ] as const) {
    expect(fold(action)).toMatchObject({
      failure,
      seq: 1,
      order: { orderId: "pending", audit: [] },
      stock: { held: false },
      paths: ["Checks", "Checks.Reviewing", "Checks.Stock"],
      committedRows: 0,
      plan: [],
      timers: [],
      phases: undefined,
    })
  }
  expect(fold("Confirm")).toMatchObject({
    seq: 2,
    paths: ["Confirmed"],
    order: { orderId: "A17", audit: ["exit", "transition", "entry"] },
    committedRows: 1,
    phases: { exit: ["Stock", "Reviewing", "Checks"], transition: ["Reviewing"], entry: ["Confirmed"] },
    plan: [
      { kind: "Emit", name: "ReviewExited" },
      { kind: "Emit", name: "OrderConfirmed" },
      { kind: "Start", name: "DispatchDeadline" },
    ],
    timers: [{ name: "DispatchDeadline", minutes: 15 }],
  })
  expect(fold("Reset")).toMatchObject({ seq: 1, committedRows: 0, plan: [], failure: undefined })
})

it("reclaims the original emit after HTTP 500 without rerunning ConfirmOrder", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const send = yield* openDelivery
        const failed = yield* send("Confirm")
        expect(failed).toMatchObject({
          seq: 2,
          paths: ["Confirmed"],
          order: { orderId: "A17" },
          outcome: "Handled",
          attempts: [{ redelivery: "fresh", exit: "Failure", status: 500, stamp: { seq: 2 } }],
        })
        const [first] = failed.attempts
        expect(first!.idempotencyKey).toHaveLength(64)
        yield* send("Healthy")
        const delivered = yield* send("Retry")
        expect(delivered).toMatchObject({
          seq: 2,
          order: failed.order,
          outcome: "Handled",
          attempts: [
            first,
            {
              redelivery: "reclaimed",
              exit: "Success",
              status: 200,
              stamp: first!.stamp,
              idempotencyKey: first!.idempotencyKey,
            },
          ],
        })
        expect((yield* send("Retry")).attempts).toEqual(delivered.attempts)
      }),
    ),
  )
})

it("keeps one delivery identity across all four failed attempts", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const send = yield* openDelivery
        const failed = yield* send("Confirm")
        const first = failed.attempts[0]!
        for (let count = 2; count <= 4; count++) {
          const next = yield* send("Retry")
          expect(next.seq).toBe(2)
          expect(next.attempts).toHaveLength(count)
          expect(next.attempts.at(-1)).toEqual({ ...first, redelivery: "reclaimed" })
        }
        expect((yield* send("Retry")).attempts).toHaveLength(4)
      }),
    ),
  )
})
