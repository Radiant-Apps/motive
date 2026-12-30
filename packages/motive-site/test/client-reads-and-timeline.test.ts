// @vitest-environment happy-dom
import { Effect, Exit, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it, onTestFinished } from "vitest"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { openHistory, openReaders } from "../src/demos/clientReads/runtime.js"
import { clientReads } from "../src/lessons/wave2e/clientReads.js"
import { sources } from "../src/lessons/wave2e/sources.js"
import { DocsPage } from "../src/pages/DocsPage.js"

it("distinguishes failed reads, early sends, refusals, silent projections and terminal reads", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const act = yield* openReaders
        expect(yield* act("read")).toMatchObject({
          status: "Unborn",
          snapshot: "InstanceNotStarted",
          timeline: [],
          before: { trusted: "InstanceNotStarted", view: "InstanceNotStarted" },
        })
        expect(yield* act("assign")).toMatchObject({ outcome: "NotStarted", timeline: [] })
        for (const action of ["discard", "note"])
          expect(yield* act(action)).toMatchObject({ outcome: "InstanceNotStarted", timeline: [] })
        expect(yield* act("start")).toMatchObject({ outcome: "Started #1", state: "Unassigned" })
        expect(yield* act("start")).toMatchObject({ outcome: "AlreadyStarted #1" })
        expect(yield* act("resolve")).toMatchObject({ outcome: "Refused", timeline: [1] })
        expect(yield* act("note")).toMatchObject({ outcome: "EventRefused", timeline: [1] })
        expect(yield* act("assign")).toMatchObject({ outcome: "Handled #2", state: "Assigned" })
        const mina = 'Some("Mina")'
        const updated = yield* act("note")
        expect(updated).toMatchObject({
          snapshot: "#3",
          note: "Call after lunch",
          outcome: "Handled #3",
          wire: '{"_tag":"Some","value":"Mina"}',
          rows: [
            { seq: 1, client: "None", view: "None" },
            { seq: 2, client: mina, view: mina },
            { seq: 3, client: mina, view: undefined },
          ],
        })
        expect((yield* act("confirm")).confirmation).toBe("Ticket/42 #3 → #3 · " + mina)
        expect((yield* act("mismatch")).confirmation).toBe("Ticket/43 #1 → PositionMismatch")
        const ended = yield* act("resolve")
        expect(ended).toMatchObject({ status: "Done", closed: true, seq: 4 })
        expect(ended.rows.at(-1)).toEqual({ seq: 4, client: "None", view: "None" })
        expect((yield* act("mismatch")).confirmation).toBe("Ticket/42 #5 → PositionMismatch")
        expect(yield* act("assign")).toMatchObject({ outcome: "InstanceEnded", snapshot: "#4" })
      }),
    ),
  )
})

it("can lose the cursor row in memory but cannot lose its successor", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const act = yield* openHistory
        expect(yield* act("resume")).toMatchObject({ retained: [1, 2], saved: 1, received: [2] })
        expect(yield* act("note")).toMatchObject({ retained: [2, 3], received: [2, 3] })
        expect(yield* act("resume")).toMatchObject({ after: 1, received: [2, 3] })
        yield* act("note")
        expect(yield* act("resume")).toMatchObject({
          after: 1,
          retained: [3, 4],
          gap: { expected: 2, observed: 3 },
        })
        expect(yield* act("future")).toMatchObject({ after: 6, gap: { expected: 7, observed: 3 } })
        expect(yield* act("recover")).toMatchObject({ saved: 4, after: 4, received: [], closed: false })
        expect(yield* act("note")).toMatchObject({ received: [5], retained: [4, 5] })
        expect(yield* act("resolve")).toMatchObject({ received: [5, 6], closed: true })
        expect(yield* act("recover")).toMatchObject({ saved: 6, received: [], closed: true })
      }),
    ),
  )
})

it("clamps the first page, includes page.next and probes once past the head", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const act = yield* openHistory
        yield* act("note")
        const page = Effect.map(act("page"), (s) => s.page)
        expect(yield* page).toMatchObject({
          fromSeq: 1,
          result: { entries: [{ seq: 2, event: { _tag: "Assign" } }], next: 3 },
        })
        expect(yield* page).toMatchObject({
          fromSeq: 3,
          result: { entries: [{ seq: 3, event: { _tag: "AddNote" } }], next: 4 },
        })
        expect(yield* page).toEqual({ fromSeq: 4, result: { entries: [] } })
        expect(yield* page).toMatchObject({ fromSeq: 1, result: { entries: [{ seq: 2 }] } })
      }),
    ),
  )
})

it("loads each bookmarked browser program independently of the old story steps", async () => {
  for (const n of [1, 2, 3]) {
    const example = "client-reads-and-timeline-0" + n
    const browser = createBrowserCatalog()
    await browser.loader(SiteRoute.Playground({ search: { example } }))?.()
    const program = browser.catalog.getPlaygroundExample(example)
    expect(program).toMatchObject({
      mode: "browser",
      filename: example + ".ts",
      lessonId: clientReads.lesson.id,
      sourceCode: sources.ticket,
    })
    expect(program?.beatId).toBeUndefined()
  }
})

const Page = Html.component({
  name: "TicketReadsPage",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Literal("Ignore"),
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view(h) {
    const catalog = createSiteCatalog()
    const { lesson } = clientReads
    return DocsPage(h, {
      catalog,
      lesson,
      section: catalog.curriculum.find((s) => s.id === lesson.sectionId)!,
      polarity: "dark",
      sidebar: h.nav,
      mobileSidebar: h.nav,
    })
  },
})

it("hydrates both labs, keeps all incoming anchors and resets each subscription independently", async () => {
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
  for (const id of ["birth", "coordinates", "beat-1", "beat-2", "beat-3"])
    expect(host.querySelectorAll("#" + id)).toHaveLength(1)
  expect(host.querySelector("article :is(.ms-eyebrow,.ms-exercises,.ms-lesson)")).toBeNull()
  const lab = host.querySelector<HTMLElement>("[data-explorable=ticket-readers]")!
  const history = host.querySelector<HTMLElement>("[data-explorable=ticket-history]")!
  const root = await Effect.runPromise(
    HtmlHydrate.hydrateEffect(Page, {}, host, page.state).pipe(Scope.provide(scope)),
  )
  await Effect.runPromise(root.adopted)
  const click = async (panel: HTMLElement, name: string, result: string) => {
    panel.querySelector<HTMLButtonElement>("[data-command=" + name + "]")!.click()
    await expect.poll(() => panel.textContent).toContain(result)
  }
  await expect.poll(() => lab.textContent).toContain("InstanceNotStarted")
  await click(lab, "start", "Started #1")
  await click(lab, "assign", "Handled #2")
  await click(lab, "note", "Quiet · same owner")
  expect(lab.querySelector(".cr-streams")!.textContent).not.toContain("Call after lunch")
  await click(lab, "confirm", '#3 · Some("Mina")')
  await click(history, "future", "ChangesHistoryGap")
  await click(history, "recover", "Listening after #2")
  await click(lab, "reset", "Unborn")
  await click(history, "note", "Received #3")
  await click(history, "reset", "Running #2")
  expect(history.textContent).not.toContain("Received")
})
