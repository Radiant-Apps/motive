import { Identity, ResourceProtocol } from "@radiantops/motive/driver"
import { Effect, Option } from "effect"
import { HtmlServer } from "effect/ui/html"
import { expect, it } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { inspectScenario } from "../src/demos/determinism/identity.js"
import { runReceipts } from "../src/demos/determinism/receipts.js"
import { identity } from "../src/lessons/wave2f/determinism-canonical-ir-and-identity.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { SiteApp } from "../src/pages/SiteApp.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"

it("compares the exact wire input at birth, including array order", () => {
  const original = runReceipts("start")
  const reordered = runReceipts("reorder")
  const swap = runReceipts("swap")
  expect(original.birth.outcome).toBe("Started")
  expect(original.birth.payload.comparison).toBe("ORIGINAL")
  expect(original.birth.payload.baseline).toBeUndefined()
  expect(original.birth.payload.digest).toMatch(/^[a-f0-9]{64}$/u)
  expect(reordered.birth.outcome).toBe("AlreadyStarted")
  expect(reordered.birth.payload.raw).not.toEqual(original.birth.payload.raw)
  expect(reordered.birth.payload.canonical).toEqual(original.birth.payload.canonical)
  expect(reordered.birth.payload.digest).toEqual(original.birth.payload.digest)
  expect(reordered.birth.payload.comparison).toBe("MATCH")
  expect(swap.birth.outcome).toBe("InputMismatch")
  expect(swap.birth.payload).toMatchObject({ comparison: "DIFF", baseline: original.birth.payload.digest })
  for (const run of [original, reordered, swap]) expect(run.seq).toBe(1)
})

it("recovers the original position by address, even after the other placement has moved", () => {
  const sent = runReceipts("start", ["legal"])
  expect(sent).toMatchObject({
    seq: 2,
    leaves: ["Legal.Approved", "Editorial.Waiting"],
    last: { outcome: "Handled", replay: false, position: 2, payload: { comparison: "ORIGINAL" } },
    ledger: [
      { status: "Live", receipt: { contentDigest: sent.last!.payload.digest, expiresAt: 60_000 } },
      { status: "Empty" },
    ],
  })
  const replay = runReceipts("start", [...sent.committed, "replay"])
  expect(replay.last!.payload.raw).not.toBe(sent.last!.payload.raw)
  expect(replay.last!.payload.digest).toBe(sent.last!.payload.digest)
  expect(replay).toMatchObject({
    seq: 2,
    last: {
      outcome: "Handled",
      replay: true,
      position: 2,
      payload: { comparison: "MATCH", baseline: sent.last!.payload.digest },
    },
    ledger: sent.ledger,
  })
  const conflict = runReceipts("start", [...replay.committed, "edit"])
  expect(conflict).toMatchObject({
    seq: 2,
    last: { outcome: "Conflict", payload: { comparison: "DIFF", baseline: sent.last!.payload.digest } },
    ledger: sent.ledger,
    leaves: sent.leaves,
  })
  const other = runReceipts("start", [...conflict.committed, "editorial"])
  expect(other).toMatchObject({
    seq: 3,
    leaves: ["Legal.Approved", "Editorial.Approved"],
    last: { outcome: "Handled", replay: false, position: 3, payload: { comparison: "ORIGINAL" } },
    ledger: [
      { receipt: { address: "Legal/Approve", key: "signoff-7" } },
      { receipt: { address: "Editorial/Approve", key: "signoff-7" } },
    ],
  })
  expect(other.last!.payload.baseline).toBeUndefined()
  expect(runReceipts("start", [...other.committed, "editorial"]).last!.payload).toMatchObject({
    comparison: "MATCH",
    baseline: other.last!.payload.digest,
  })
  expect(runReceipts("start", [...other.committed, "legal"])).toMatchObject({
    seq: 3,
    last: { outcome: "Handled", replay: true, position: 2 },
  })
  for (const action of ["legal", "edit"] as const) {
    const expired = runReceipts("start", [...other.committed, "advance", action])
    expect(expired).toMatchObject({
      seq: 3,
      now: 61_000,
      last: { outcome: "ReceiptExpired", payload: { comparison: "TOMBSTONED", baseline: null } },
      leaves: other.leaves,
    })
    expect(expired.ledger.map((slot) => slot.status)).toEqual(["Tombstoned", "Tombstoned"])
  }
  expect(runReceipts("start").ledger.map((slot) => slot.status)).toEqual(["Empty", "Empty"])
})

it("expires only the occupied slot and keeps the second placement's own deadline", () => {
  const late = runReceipts("start", ["legal", "advance", "editorial"])
  expect(late.ledger).toMatchObject([
    { status: "Tombstoned" },
    { status: "Live", receipt: { expiresAt: 121_000 } },
  ])
})

it("compares real canonical manifests separately from ordered trace identities", () => {
  const baseline = inspectScenario("baseline")
  expect(baseline.rows.every((r) => r.same)).toBe(true)
  const { canonical, values } = baseline.original
  expect(ResourceProtocol.canonical(JSON.parse(canonical))).toBe(canonical)
  expect(values["Manifest SHA-256"]).toBe(Identity.digest(canonical))
  expect(values["Trace ruleDigest"]).toMatch(/^[a-f0-9]{16}$/u)
  const reordered = inspectScenario("rules")
  expect(reordered.selected.canonical).toBe(canonical)
  expect(reordered.original.approved).toBe("Legal.Approved")
  expect(reordered.selected.approved).toBe("Legal.Waiting")
  expect(reordered.rows.filter((r) => !r.same).map((r) => r.name)).toEqual(["Trace ruleDigest"])
  for (const id of ["rename", "stable"] as const) {
    const result = inspectScenario(id)
    expect(result.verdict).toBe("CheckpointIncompatible (ManifestMismatch)")
    expect(result.selected.canonical).not.toBe(canonical)
    const changed = result.rows.filter((row) => !row.same).map((row) => row.name)
    expect(changed).toContain("State path")
    for (const name of ["State ID", "Mount ID · Check", "Occurrence ref · Check"])
      expect(changed.includes(name)).toBe(id === "rename")
  }
  const named = inspectScenario("chart")
  expect(named.verdict).toBe("New state machine namespace")
  expect(named.selected.values["State machine name"]).toBe("PartnerDesk")
  expect(named.selected.values["Child ID · Worker"]).not.toBe(values["Child ID · Worker"])
  expect(named.selected.values["State ID"]).not.toBe(values["State ID"])
})

it("distinguishes changed mounts and references before expanding the full values", () => {
  for (const [id, owner, next] of [
    ["rename", "Desk/Legal.Waiting", "Desk/Legal.Pending"],
    ["stable", "desk-intake", "desk-intake"],
    ["chart", "Desk/Legal.Waiting", "PartnerDesk/Legal.Waiting"],
  ] as const) {
    const { original, selected } = inspectScenario(id)
    for (const name of ["Mount ID · Check", "Occurrence ref · Check"] as const) {
      const before = original.previews[original.values[name]]
      const after = selected.previews[selected.values[name]]
      expect(before).toContain(owner)
      expect(after).toContain(next)
      expect(after === before).toBe(owner === next)
    }
  }
})

it("rearms both attempts through the kernel and keeps the invocation key", () => {
  const { original, selected, rows } = inspectScenario("retry")
  expect(selected.canonical).toBe(original.canonical)
  expect(selected.values.Attempt).toBe("2")
  expect(selected.values["Activity idempotencyKey"]).toBe(
    Identity.digest(original.values["Occurrence ref · Check"]),
  )
  expect(rows.filter((row) => !row.same).map((row) => row.name)).toEqual([
    "Attempt",
    "Child ID · Worker",
    "With includeAttempt",
    "Resource grantId",
  ])
})

it("renders both instruments, lazy-loads the same lesson and indexes their outcomes", async () => {
  const path = "/docs/" + identity.lesson.id
  const initialRoute = Option.getOrThrow(SiteRoute.parse(path))
  const catalog = createSiteCatalog()
  const page = await Effect.runPromise(HtmlServer.renderToHtml(SiteApp, { catalog, initialRoute }))
  expect(page.failures).toEqual([])
  expect(page.html).toContain('data-explorable="canonical-receipts"')
  expect(page.html).toContain('data-explorable="identity-manifest"')
  expect(page.html).toContain(">ORIGINAL<")
  expect(page.html).toContain(runReceipts("start").birth.payload.digest.slice(0, 16))
  expect(page.html).toContain(inspectScenario("baseline").selected.values["Trace ruleDigest"])
  const browser = createBrowserCatalog()
  await browser.loader(initialRoute)?.()
  expect(browser.catalog.getLesson(identity.lesson.id)).toBe(identity.lesson)
  const { records } = buildSearchIndex(catalog)
  const { summary, full } = generateLlmsTxt(catalog)
  for (const id of ["keyed-commands-and-receipts", "cross-runner-checkpoint-replay"]) {
    const href = path + "#" + id
    const block = identity.lesson.proseSections
      .find((s) => s.id === id)!
      .blocks.find((b) => b._tag === "Explorable")!
    const record = records.find((item) => item.href === href)!
    expect(record.body).toContain(plainText(block.outcome))
    for (const text of [summary, full]) {
      expect(text).toContain("[" + block.title + "](" + href + ")")
      expect(text).toContain(block.outcome)
    }
  }
})
