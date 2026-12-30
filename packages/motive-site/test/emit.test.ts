import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { approve, receive, replay, simulate, validId } from "../src/demos/emit/runtime.js"
import { emit } from "../src/lessons/wave2b/emit.js"

it("preserves the published anchors, standalone Playground programs and shared listener", () => {
  const { lesson, examples } = emit
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "beat-1",
    "beat-2",
    "delivery",
    "emit-raise-invoke",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  expect(JSON.stringify(lesson)).not.toContain("\u2014")
  expect(examples.map((e) => e.id)).toEqual(["emit-01", "emit-02"])
  for (const example of examples) {
    expect(example.beatId).toBeUndefined()
    expect(example.sourceCode).toBe(
      readFileSync(
        join(import.meta.dirname, "../src/lessons/wave2b/charts", example.id.replace("-", "") + ".ts"),
        "utf8",
      ).trimEnd(),
    )
  }
  const runtime = readFileSync(join(import.meta.dirname, "../src/demos/emit/runtime.ts"), "utf8")
  const modules = blocks.filter((b) => b._tag === "Code")
  expect(modules.map((b) => b.filename)).toEqual(["emit-receipt.ts", "emit-or-raise.ts"])
  expect(modules[1]!.code).toContain(
    runtime.slice(runtime.indexOf("function listeningOrder"), runtime.indexOf("type Mode")).trim(),
  )
})

it("commits Approved with or without a receipt and copies the edited order ID", () => {
  expect(simulate("plain", "my-order")).toMatchObject({ committed: true, state: "Approved", emits: [] })
  expect(simulate("outward", "my-order")).toMatchObject({
    committed: true,
    state: "Approved",
    emits: [
      { _tag: "Emit", event: { _tag: "ReceiptRequested", orderId: "my-order" }, phase: "transition" },
    ],
  })
  for (const id of ["", "child-42", "é".repeat(128)]) expect(validId(id)).toBe(false)
  expect(validId("order-43")).toBe(true)
})

it("captures the actual memory delivery only when a handler is bound", () => {
  expect(approve("order-42", false)).toEqual({ state: "Approved", delivery: undefined })
  const bound = approve("order-42", true)
  expect(bound.state).toBe("Approved")
  expect(bound.delivery).toMatchObject({
    event: { _tag: "ReceiptRequested", orderId: "order-42" },
    idempotencyKey: expect.stringMatching(/^[0-9a-f]{64}$/u),
    redelivery: "fresh",
    stamp: { seq: 2, actionIndex: 0 },
    origin: { phase: "transition" },
    provenance: expect.any(Object),
  })
})

it.each(["reclaimed", "redriven"] as const)(
  "simulates %s with the same envelope and accepts a new key",
  (flag) => {
    const first = approve("order-42", true).delivery!
    const again = replay(first, flag)
    expect(again).toEqual({ ...first, redelivery: flag })
    expect(first.redelivery).toBe("fresh")
    expect(again.stamp).toBe(first.stamp)
    expect(again.event).toBe(first.event)
    const second = approve("order-43", true).delivery!
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey)
    expect(second.redelivery).toBe("fresh")
    const calls = [first, again, second]
    expect(receive(calls, true).map((r) => r.issued)).toEqual([true, false, true])
    expect(receive(calls, false).map((r) => r.issued)).toEqual([true, true, true])
  },
)

it("drains the raised event in the original decision and sends the emitted event outward", () => {
  const emitted = simulate("emit", "order-42")
  expect(emitted).toMatchObject({
    committed: true,
    entries: ["Approved"],
    state: "Approved",
    microsteps: 1,
    emits: [{ _tag: "Emit", event: { _tag: "ReceiptRequested", orderId: "order-42" } }],
  })
  expect(simulate("raise", "order-42")).toMatchObject({
    committed: true,
    entries: ["Approved", "ReceiptLogged"],
    state: "ReceiptLogged",
    microsteps: 2,
    emits: [],
  })
})
