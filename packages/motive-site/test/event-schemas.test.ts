import { readFileSync } from "node:fs"
import { Namespace, Statechart, StatechartEngine } from "@radiantops/motive"
import { DateTime, Effect, Option, PrimaryKey, Schema } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { Approve, Finance, Legal } from "../src/demos/eventSchemas/approvals.js"
import { FinanceCleared, GateChart, LegalCleared } from "../src/demos/eventSchemas/gate.js"
import { AuthorizePayout } from "../src/demos/eventSchemas/invoice.js"
import { openGate, openInvoice, presets, routes } from "../src/demos/eventSchemas/runtime.js"
import { eventSchemas } from "../src/lessons/wave2b/eventSchemas.js"

function invoice() {
  const session = openInvoice()
  onTestFinished(session.close)
  return session
}
const [submit, payout, missing, unknown, bad, spoof] = presets
const json = JSON.stringify

it("publishes the live invoice and namespace declarations as independent modules", () => {
  const { lesson } = eventSchemas
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.proseSections.map(({ id }) => id)).toEqual([
    "events",
    "defining-events",
    "decoded-values",
    "public-vs-private",
    "reserved-prefixes-and-namespaces",
  ])
  const blocks = lesson.proseSections.flatMap(({ blocks }) => blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const code = blocks.filter((b) => b._tag === "Code")
  expect(code).toHaveLength(5)
  for (const block of code) {
    expect(block.code).not.toMatch(/\bdeclare\b|from "\./u)
  }
  for (const [name, file] of [
    ["invoice-chart.ts", "invoice"],
    ["approvals-namespace.ts", "approvals"],
  ]) {
    const source = readFileSync(
      new URL("../src/demos/eventSchemas/" + file + ".ts", import.meta.url),
      "utf8",
    )
    // The lab opts into the optional type-only brand.
    const unbranded = source.replace(", { readonly brand: unique symbol }>", ">")
    expect(code.find((b) => b.filename === name)?.code).toBe(unbranded.trimEnd())
  }
})

it.each([json(missing.raw), "{", "null", "42", "[]", "{}", '{"_tag":3}'])(
  "rejects %s at the envelope",
  (text) => {
    const result = invoice().send(text)
    expect(result.outcome).toBe("MalformedEvent")
    expect(result.stages).toEqual(["Fail", "Skipped", "Skipped", "Skipped"])
    expect(result.after).toEqual(result.before)
    expect(result.decoded).toBeUndefined()
  },
)

it.each([spoof.raw, unknown.raw, { _tag: "done.Invoice" }, { _tag: "RecordAudit", reason: 42 }])(
  "blocks $_tag before schema decoding",
  (raw) => {
    const result = invoice().send(json(raw))
    expect(result.error).toMatchObject({ _tag: "EventTagMustBelongToChartAlphabet", address: raw._tag })
    expect(result.stages).toEqual(["Pass", "Fail", "Skipped", "Skipped"])
    expect(result.decoded).toBeUndefined()
    expect(result.after).toEqual(result.before)
  },
)

it.each([
  ["amountCents", bad.raw],
  ["memo", { ...payout.raw, memo: "  " }],
  ["releaseAt", { ...payout.raw, releaseAt: "private-date" }],
  ["submittedBy", { ...submit.raw, submittedBy: " " }],
] as const)("decodes %s before rule selection and omits the rejected value", (field, raw) => {
  const result = invoice().send(json(raw))
  expect(result.before.state).toBe("Draft")
  expect(result.stages).toEqual(["Pass", "Pass", "Fail", "Skipped"])
  expect(result.error).toMatchObject({ _tag: "MalformedEvent", address: raw._tag, field })
  expect(json(result.error)).not.toMatch(/private-date|next-tuesday|-50|req-42/u)
  expect(result.after).toEqual(result.before)
})

it("checks messageId against the decoded PrimaryKey", () => {
  const result = invoice().send(json(payout.raw), { messageId: "wrong" })
  expect(result.error).toMatchObject({
    _tag: "MalformedEvent",
    address: "AuthorizePayout",
    field: PrimaryKey.symbol,
  })
  expect(result.after.seq).toBe(1)
})

it("refuses early, commits the same command with its private raise, and replays only its receipt", () => {
  const run = invoice()
  expect(run.read()).toMatchObject({
    state: "Draft",
    seq: 1,
    auditCount: 0,
    accepts: ["AuthorizePayout", "SubmitForReview"],
  })
  const first = run.send(json(payout.raw))
  expect(first.stages).toEqual(["Pass", "Pass", "Pass", "Refused"])
  expect(first.after).toEqual(first.before)
  expect(first.decoded).toBeInstanceOf(AuthorizePayout)
  if (!(first.decoded instanceof AuthorizePayout)) throw new Error("Missing payout")
  expect(first.decoded.isLarge()).toBe(true)
  expect(first.decoded.memo).toBe("Q4 cloud hosting")
  expect(DateTime.isUtc(first.decoded.releaseAt)).toBe(true)
  const review = run.send(json(submit.raw))
  expect(review.after).toMatchObject({
    state: "InReview",
    seq: 2,
    auditCount: 0,
    review: { submittedBy: "maya@acme.co" },
  })
  expect(run.send(json(spoof.raw)).after).toEqual(review.after)
  const result = run.send(json(payout.raw))
  expect(result.stages).toEqual(["Pass", "Pass", "Pass", "Handled"])
  expect(result.after).toMatchObject({
    state: "Scheduled",
    seq: 3,
    auditCount: 1,
    scheduled: {
      memo: first.decoded.memo,
      flaggedLarge: true,
      amountCents: 125000,
      releaseAt: first.decoded.releaseAt,
    },
  })
  const replay = run.send(json(payout.raw))
  expect(replay.replay).toBe(true)
  expect(replay.after).toEqual(result.after)
})

it("applies only the declared string checks", () => {
  const result = invoice().send(json({ ...payout.raw, requestId: "   " }))
  expect(result.outcome).toBe("Refused")
  expect(result.decoded).toMatchObject({ requestId: "   ", memo: "Q4 cloud hosting" })
})

it("stops at the key or receipt check after successful decoding", () => {
  const run = invoice()
  run.send(json(submit.raw))
  run.send(json(payout.raw))
  for (const [expected, change] of [
    ["Conflict", { amountCents: 100 }],
    // Same decoded memo, different wire payload.
    ["Conflict", { memo: payout.raw.memo.trim() }],
    ["KeyTooLong", { requestId: "x".repeat(1100) }],
  ] as const) {
    const result = run.send(json({ ...payout.raw, ...change }))
    expect(result.outcome).toBe(expected)
    expect(result.stages).toEqual(["Pass", "Pass", "Pass", "Fail"])
    expect(result.decoded).toMatchObject(change)
    expect(result.after).toEqual(result.before)
  }
})

it("commits edited values independently of the presets", () => {
  const run = invoice()
  run.send(json(submit.raw))
  const result = run.send(json({ ...payout.raw, memo: "  taxi  ", amountCents: 3200 }))
  expect(result.after.scheduled).toMatchObject({ memo: "taxi", flaggedLarge: false, amountCents: 3200 })
  expect(result.after.auditCount).toBe(1)
})

it("preserves the class across both namespace codecs and authenticates prepared pairs", () => {
  const value = Approve.make({ reviewer: "ada" })
  for (const [ns, tag] of [
    [Finance, "Finance/Approve"],
    [Legal, "Compliance/Legal/Approve"],
  ] as const) {
    const encoded = Schema.encodeSync(ns)(value)
    expect(encoded).toEqual({ _tag: tag, reviewer: "ada" })
    const decoded = Schema.decodeUnknownSync(ns)(encoded)
    expect(decoded).toBeInstanceOf(Approve)
    const prepared = Namespace.prepare(ns.Approve, value)
    expect(prepared.value).toBe(value)
    expect(Namespace.isPrepared(prepared)).toBe(true)
    expect(Namespace.isPrepared({ ...prepared })).toBe(false)
  }
  expect(() => Reflect.apply(Namespace.prepare, Namespace, [Finance.Reject, value])).toThrow(
    "EventAddressMismatch",
  )
})

it.each(["wire", "simulator"] as const)("dispatches only the addressed region in %s", (mode) => {
  const run = openGate()
  onTestFinished(run.close)
  const [finance, legal, bare] = routes
  const start = run.read(mode)
  expect(start.accepts).toEqual([
    "Compliance/Legal/Approve",
    "Compliance/Legal/Reject",
    "Finance/Approve",
    "Finance/Reject",
  ])
  const rejected = run.send(mode, bare)
  expect(rejected.outcome).toBe(
    mode === "wire" ? "EventTagMustBelongToChartAlphabet" : "AmbiguousEventAddress",
  )
  expect(rejected.state).toEqual(start)
  expect(rejected.inside).toBeUndefined()
  const first = run.send(mode, legal)
  expect(first.prepared).toBe(mode === "wire" ? undefined : legal.tag)
  expect(first.inside).toMatchObject({ tag: "Approve", instance: true, badge: "SAM" })
  expect(first.state.finance).toBeUndefined()
  expect(first.state.legal).toBe(first.inside)
  const repeat = run.send(mode, legal)
  expect(repeat.inside).toBeUndefined()
  expect(repeat.outcome).toBe(mode === "wire" ? "Refused" : "Unhandled")
  const second = run.send(mode, finance)
  expect(second.inside).toMatchObject({ tag: "Approve", instance: true, badge: "ADA" })
  expect(second.state).toMatchObject({ finance: { badge: "ADA" }, legal: { badge: "SAM" }, seq: 3 })
  expect(run.read(mode === "wire" ? "simulator" : "wire").seq).toBe(1)
})

it("uses already trimmed constructor props for the equivalent typed calls", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* GateChart.register()
      const client = (yield* GateChart.client)(Statechart.id("invoice-42"))
      yield* client.start()
      expect((yield* Effect.flip(client.send.Finance.Approve({ reviewer: "  ada  " })))._tag).toBe(
        "MalformedEvent",
      )
      yield* client.send.Finance.Approve({ reviewer: "ada" })
      yield* client.send.Compliance.Legal.Approve({ reviewer: "sam" })
      const snapshot = yield* client.snapshot
      expect(Option.getOrThrow(snapshot.at(FinanceCleared)).badge).toBe("ADA")
      expect(Option.getOrThrow(snapshot.at(LegalCleared)).badge).toBe("SAM")
    }).pipe(Effect.provide(StatechartEngine.layerMemory), Effect.scoped),
  )
})
