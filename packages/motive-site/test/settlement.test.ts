import { readFileSync } from "node:fs"
import { Resource, issues } from "@radiantops/motive"
import { expect, it } from "vitest"
import { Deliveries, Redemption } from "../src/demos/settlement/runtime.js"
import { RetainedVoucher, Voucher } from "../src/demos/settlement/voucher.js"
import { Effect } from "effect"
import { settlement } from "../src/lessons/wave2d/settlement.js"

it("publishes both labs and their actual TypeScript modules without legacy exercises", () => {
  const { lesson } = settlement
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.exercises).toEqual([])
  expect(lesson.beats).toEqual([])
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "beat-1",
    "voucher-boundary",
    "beat-2",
    "consume-before-done",
    "beat-3",
    "failure-and-cancellation",
    "replay-and-settlement-order",
    "diagnostics-and-contracts",
    "related-pages",
  ])
  expect(settlement.examples.map(({ id, lessonAnchor }) => [id, lessonAnchor])).toEqual([
    ["resource-settlement-and-retention-01", "beat-1"],
    ["resource-settlement-and-retention-02", "beat-2"],
    ["resource-settlement-and-retention-03", "beat-3"],
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const modules = blocks.filter((b) => b._tag === "Code")
  expect(modules.map((m) => m.filename)).toEqual(["voucher.ts", "checkout.ts", "wallet.ts", "cell.ts"])
  for (const { filename, code } of modules) {
    expect(code).toBe(
      readFileSync(new URL("../src/demos/settlement/" + filename, import.meta.url), "utf8").trimEnd(),
    )
  }
})

it.each(["retain", "consumeOnSuccess"] as const)("holds Done until publication under %s", (policy) => {
  const s = new Redemption(policy)
  const n = policy === "retain" ? 0 : 1
  expect(issues(s.run.chart)).toEqual([])
  expect(s.state).toBe("Redeeming")
  expect(s.activity).toBe("Running")
  s.dispatch("redeem")
  expect(s.state).toBe("Redeeming")
  expect(s.activity).toBe("Publishing")
  expect(s.receipt).toBe("Publishing")
  expect(s.intents.size).toBe(n)
  expect(s.store.calls).toEqual({ releases: 1, grants: ["Succeeded"], callbacks: n, mutations: n })
  expect(s.store.credits.has("voucher-1")).toBe(!n)
  const original = s.consume
  s.dispatch("replay")
  s.dispatch("replay")
  s.dispatch("confirm")
  expect(s.state).toBe("Redeemed")
  expect(s.run.snapshot.value).toEqual({ credit: 25, receiptKey: "receipt-1" })
  expect(s.receipt).toBe("Published")
  expect(s.consume).toBe(original)
  expect(s.intents.size).toBe(n)
  expect(s.store.calls).toEqual({ releases: 1, grants: ["Succeeded"], callbacks: 3 * n, mutations: n })
})

it.each(["cancel", "reject"])("keeps the voucher on %s before success", (command) => {
  const s = new Redemption("consumeOnSuccess")
  s.dispatch(command)
  expect(s.state).toBe(command === "cancel" ? "Cancelled" : "Failed")
  expect(s.receipt).toBe("None")
  expect(s.store.credits.get("voucher-1")).toBe(25)
  expect(s.intents.size).toBe(0)
  expect(s.store.calls).toEqual({ releases: 1, grants: [s.state], callbacks: 0, mutations: 0 })
})

it("finishes both duties after cancellation without delivering Done or releasing twice", () => {
  const s = new Redemption()
  s.dispatch("redeem")
  expect(s.consume).toMatchObject({
    _tag: "Consume",
    key: "voucher-1",
    path: ["voucher"],
    grant: { attempt: 1 },
    order: 2,
    commit: { seq: 2 },
  })
  s.dispatch("cancel")
  expect(s.state).toBe("Cancelled")
  expect(s.receipt).toBe("Publishing")
  s.dispatch("replay")
  s.dispatch("confirm")
  expect(s.receipt).toBe("Published")
  expect(s.state).toBe("Cancelled")
  expect(s.run.trace.at(-1)?.outcome).toBe("Stale")
  expect(s.store.calls).toEqual({ releases: 1, grants: ["Succeeded"], callbacks: 2, mutations: 1 })
})

it("distinguishes an unseen stale consume from a duplicate after reissue", () => {
  const s = new Deliveries()
  s.dispatch("2")
  expect([...s.delivered]).toEqual([2])
  s.dispatch("7")
  const cell = s.cell
  expect(cell).toEqual({ _tag: "Published", order: 7, value: { credit: 40 } })
  s.dispatch("5")
  expect(s.naive).toBeUndefined()
  expect(s.cell).toBe(cell)
  s.dispatch("5")
  s.dispatch("3")
  expect(s.naive).toBe(10)
  expect(s.cell).toBe(cell)
  expect([...s.delivered]).toEqual([2, 7, 5, 3])
})

it("keeps the tombstone through replay and delayed publication", () => {
  const s = new Deliveries()
  s.dispatch("2")
  s.dispatch("5")
  const tombstone = s.cell
  expect(tombstone).toEqual({ _tag: "Deleted", order: 5 })
  s.dispatch("5")
  s.dispatch("3")
  expect(s.cell).toBe(tombstone)
  expect(s.naive).toBe(10)
  expect([...s.delivered]).toEqual([2, 5, 3])
})

it("checks the documented diagnostics at the public API", () => {
  const input = {
    acquire: () => Effect.succeed({ credit: 25 }),
    release: () => Effect.void,
    releaseGrant: () => Effect.void,
  }
  expect(() => RetainedVoucher.toLayer(input)).not.toThrow()
  expect(() => Voucher.toLayer(input as never)).toThrow("MissingResourceHooks (Voucher.settle)")
  expect(() => RetainedVoucher.toLayer({} as never)).toThrow("ResourceHandlersRequired")
  expect(() => Voucher.toLayer("missing" as never)).toThrow("ResourceBindingRequired")
  for (const order of [0, NaN, 1.5, Number.MAX_SAFE_INTEGER + 1])
    expect(() => Resource.orderedSettlement(undefined, { _tag: "Consume", order }, () => 0)).toThrow(
      "InvalidSettlementOrder",
    )
})
