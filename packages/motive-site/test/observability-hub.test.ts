// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Provenance } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Exit, Option, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  correlation,
  initialEvidenceChain,
  runEvidenceChain,
} from "../src/demos/observability/evidenceChain.js"
import { outline } from "../src/lessons/outline.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { DocsPage } from "../src/pages/DocsPage.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"

it("joins the live child, timer and both attempts to the same Authorize plan", async () => {
  const chain = await Effect.runPromise(runEvidenceChain({ dropFirstAck: true }))
  expect(chain).toEqual(initialEvidenceChain())
  const { parent, child, timer, attempts, redacted } = chain
  const owner = { chartName: "Order", instanceId: "ord-42" }
  const at = (actionIndex: number) => ({ _tag: "CommittedIntent", owner, seq: 2, actionIndex })
  expect(parent).toEqual({
    seq: 2,
    from: "Draft",
    to: "Fulfilling",
    provenance: { _tag: "ExternalAdmission", admissionId: '["Order","ord-42",2]' },
  })
  expect(child).toMatchObject({ seq: 1, id: expect.stringMatching(/^child-/u), provenance: at(1) })
  expect(timer).toEqual({ seq: 3, state: "Escalated", status: "Done", provenance: at(2) })
  expect(attempts.map(({ redelivery, lost, duplicate }) => [redelivery, lost, duplicate])).toEqual([
    ["fresh", true, false],
    ["reclaimed", false, true],
  ])
  for (const attempt of attempts) {
    expect(attempt).toMatchObject({
      stamp: { seq: 2, actionIndex: 0 },
      provenance: at(0),
      origin: { ancestry: [owner], microstep: 1, phase: "transition", statePath: "Draft" },
      event: { _tag: "WebhookRequested", orderId: "ord-42" },
    })
    expect(attempt.idempotencyKey).toBe(attempts[0]!.idempotencyKey)
    expect(attempt.stamp).toEqual(attempts[0]!.stamp)
    expect(correlation(attempt, true)).toEqual(Option.none())
  }
  for (const { provenance } of [parent, child, timer, ...attempts]) {
    expect(Provenance.correlationOf(provenance)).toEqual(
      Option.some({
        requestId: "req-84f",
        tenant: "acme",
        route: "/orders/authorize",
      }),
    )
    expect(JSON.stringify(provenance)).not.toContain("req-84f")
    expect(Provenance.correlationOf(JSON.parse(JSON.stringify(provenance)))).toEqual(Option.none())
  }
  expect(chain).toMatchObject({ accepted: 1, acceptedOnAttempt: 1, duplicatesIgnored: 1 })
  expect(redacted).toEqual([{ kind: "Die", index: 0 }])
  expect(JSON.stringify(chain)).not.toContain("secret-webhook-bearer-token")
})

it("needs only one attempt when the first acknowledgement arrives", async () => {
  const result = await Effect.runPromise(runEvidenceChain({ dropFirstAck: false }))
  expect(result).toMatchObject({
    attempts: [{ redelivery: "fresh", lost: false, duplicate: false }],
    accepted: 1,
    acceptedOnAttempt: 1,
    duplicatesIgnored: 0,
  })
})

const catalog = createSiteCatalog()
const id = "observability/overview"
const lesson = catalog.getLesson(id)!
const blocks = lesson.proseSections.flatMap((section) => section.blocks)
const Page = Html.component({
  name: "ObservabilityTest",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view(h) {
    return DocsPage(h, {
      catalog,
      lesson,
      polarity: "dark",
      section: catalog.curriculum.find((s) => s.id === lesson.sectionId)!,
      sidebar: h.nav(),
      mobileSidebar: h.nav(),
    })
  },
})

it("indexes the evidence chain and ships a standalone, browser-safe program", () => {
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  const block = blocks.find((b) => b._tag === "Explorable")!
  const record = buildSearchIndex(catalog).records.find((r) => r.href === "/docs/" + id + "#evidence-chain")
  expect(record?.body).toContain(plainText(block.outcome))
  const { summary, full } = generateLlmsTxt(catalog)
  for (const text of [summary, full]) expect(text).toContain(block.outcome)
  const file = join(import.meta.dirname, "../src/demos/observability/evidenceChain.ts")
  const snippet = blocks.find((b) => b._tag === "Code")!
  expect(snippet.filename).toBe("observability-trace-chain.ts")
  for (const source of [readFileSync(file, "utf8"), snippet.code]) {
    expect(analyzeChartStyleSource(file, source)).toEqual([])
    expect(source).not.toContain("node:")
  }
})

it("adopts the preview, runs both scenarios and drops only correlation after serialization", async () => {
  const page = await Effect.runPromise(HtmlServer.renderToHtml(Page, {}))
  expect(page.failures).toEqual([])
  const host = document.createElement("div")
  host.innerHTML = page.html
  document.body.append(host)
  const scope = Scope.makeUnsafe()
  onTestFinished(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  })
  expect(host.querySelector(".ms-lesson-stage, .ms-exercises, .ms-lesson-beats, .ms-eyebrow")).toBeNull()
  const routes = outline.map((l) => "/docs/" + l.id)
  const links = Array.from(host.querySelectorAll("#where-to-go-next a"), (a) => a.getAttribute("href"))
  for (const link of links) expect(routes).toContain(link)
  expect(links).toEqual(
    [
      "observability/inspect-an-instance",
      "run-and-observe/client-reads-and-timeline",
      "observability/committed-inspection-and-provenance",
      "observability/provenance-causation-and-tracing",
      "observability/explorer",
      "operations/overview",
      "operations/incidents-and-parking",
      "versioning-and-migrations/overview",
      "versioning-and-migrations/migrations",
    ].map((path) => "/docs/" + path),
  )
  const tracing = catalog.getLesson("observability/provenance-causation-and-tracing")!
  expect(tracing).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(
    tracing.proseSections.flatMap((s) => s.blocks).filter((b) => b._tag === "Explorable"),
  ).toHaveLength(2)
  const panel = host.querySelector<HTMLElement>('[data-explorable="evidence-chain"]')!
  const text = () => panel.textContent
  const keys = () => Array.from(panel.querySelectorAll(".ob-key"), (el) => el.getAttribute("title"))
  const key = initialEvidenceChain().attempts[0]!.idempotencyKey
  expect(text()).toContain("Simulator preview")
  expect(text()).toContain("SlaTimer.Done")
  expect(panel.querySelector(".ob-limit strong")?.textContent).toBe("Cannot prove")
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(Page, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  expect(host.querySelector("[data-explorable]")).toBe(panel)
  const click = async (label: string, expected: string) => {
    const control = Array.from(panel.querySelectorAll("button")).find((b) =>
      b.textContent!.includes(label),
    )!
    control.click()
    await expect.poll(text).toContain(expected)
  }
  await click("Delivery", "req-84f")
  await click("Outbox", "WebhookRequested")
  await click("Run live", "Live engine result")
  expect(text()).toContain("Re-run")
  expect(text()).toContain("Retried · delivered")
  expect(text()).toContain("pending → delivering (Attempt 1 ack lost) → reclaimed → delivered")
  expect(keys()).toEqual([key])
  await click("Delivery", "req-84f")
  expect(text()).toContain("duplicate suppressed")
  expect(keys()).toEqual([key, key])
  expect(text()).toContain("Statechart/Order/Due")
  expect(text()).toContain('Cause.die("secret-webhook-bearer-token") → [{"kind":"Die","index":0}]')
  await click("Simulate restart", "Dropped → Option.none()")
  expect(text()).toContain("Survived JSON")
  expect(panel.querySelector(".ob-controls button:last-child")?.getAttribute("aria-pressed")).toBe("true")
  expect(text()).not.toContain("req-84f")
  expect(text()).toContain("CommittedIntent")
  expect(keys()).toEqual([key, key])
  await click("Simulate restart", "req-84f")
  await click("Receiver", "2 attempts")
  expect(keys()).toEqual([key])
  await click("Drop 1st", "1 attempt")
  expect(text()).not.toContain("reclaimed")
  await click("Outbox", "pending → delivering → delivered")
  expect(text()).toContain("Delivered first try")
  expect(keys()).toEqual([key])
})
