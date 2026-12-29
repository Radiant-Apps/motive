// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { Effect, Exit, Schema, Scope } from "effect"
import { Html, HtmlHydrate, HtmlServer } from "effect/ui/html"
import { expect, it } from "vitest"
import { nestedRoutingExplorables } from "../src/demos/NestedRoutingExplorables.js"
import { hydrateTicket, initialServer, serverPass } from "../src/demos/nestedRouting/hydration.js"
import { createRoutingSession, notesUrl } from "../src/demos/nestedRouting/model.js"
import { routing } from "../src/lessons/wave2f/nested-routing.js"

it("shows the same route table and ticket surface the instruments run", () => {
  const example = routing.lesson.proseSections
    .flatMap((section) => section.blocks)
    .find((block) => block._tag === "Code")
  const actual = readFileSync(
    import.meta.dirname + "/../src/demos/nestedRouting/routesAndSurface.ts",
    "utf8",
  )
  expect(example).toMatchObject({ code: actual.trimEnd() })
})

it("replaces a filter, pops through earlier URLs and refuses invalid destinations and an empty Back", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { dispatch } = yield* createRoutingSession
        const filtered = yield* dispatch("filter")
        expect(filtered.tab.history).toEqual(["/tickets", "/tickets/42", "/tickets/42/notes?filter=all"])
        expect((yield* dispatch("/not-a-route")).tab).toEqual(filtered.tab)
        yield* dispatch(notesUrl("99"))
        expect((yield* dispatch("back")).tab.route).toMatchObject({
          _tag: "TicketNotes",
          ticketId: "42",
          filter: "all",
        })
        expect((yield* dispatch("back")).tab.route).toMatchObject({ _tag: "TicketDetail", ticketId: "42" })
        const inbox = yield* dispatch("back")
        expect(inbox.tab.history).toEqual(["/tickets"])
        expect((yield* dispatch("back")).tab).toEqual(inbox.tab)
      }),
    ),
  )
})

const Lab = Html.component({
  name: "RoutingTest",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view: (h) => h.main(nestedRoutingExplorables.lifetimes.render(h, "lab")),
})

it("mounts a borrowed Notes view and releases the private draft on Back and ticket changes", async () => {
  const scope = Scope.makeUnsafe()
  const host = document.createElement("div")
  document.body.append(host)
  try {
    const rendered = await Effect.runPromise(HtmlServer.renderToHtml(Lab, {}))
    host.innerHTML = rendered.html
    const root = await Effect.runPromise(
      HtmlHydrate.hydrateEffect(Lab, Effect.succeed({}), host, rendered.state).pipe(Scope.provide(scope)),
    )
    await Effect.runPromise(root.adopted)
    const control = (key: string) => host.querySelector<HTMLButtonElement>('[data-command="' + key + '"]')
    const lanes = () => host.querySelectorAll(".nr-lanes .nr-lane")
    const draft = () => lanes()[1]?.textContent
    const click = async (key: string, expected: string) => {
      await expect.poll(() => control(key)?.disabled).toBe(false)
      control(key)!.click()
      await expect.poll(() => host.textContent).toContain(expected)
    }
    await expect.poll(() => control("type")?.disabled).toBe(false)
    const summary = host.querySelector('[role="status"]')
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1)
    expect(control(notesUrl("42"))?.getAttribute("aria-current")).toBe("page")
    await click("type", "1 edit")
    await click("assign", 'Handled #2 · banner #2 { "id": "42", "who": "Sam" }')
    await click("back", "DetailView(42)")
    expect(draft()).toContain("Dirty")
    expect(draft()).toContain("Unmounted")
    expect(summary).toBe(host.querySelector('[role="status"]'))
    expect(summary?.textContent).toContain("resident draft Dirty")
    await click("back", "dropped on Inbox")
    await click(notesUrl("99"), "NotesView(99)")
    await expect.poll(draft).toContain("Clean")
    await click(notesUrl("42"), "NotesView(42)")
    await expect.poll(draft).toContain("1 edit")
    await click("pause", "Handled #3 · banner #3 None")
    await click("resume", 'Handled #4 · banner #4 { "id": "42", "who": "Sam" }')
    await click("assign", '"who": "Ada"')
    await click("assign", '"who": "Sam"')
    await click("route", "Clean")
    await click("type", "1 edit")
    await click("filter", "Filter: all")
    expect(draft()).toContain("Dirty")
    const active = notesUrl("42", "all")
    expect(control(active)?.getAttribute("aria-current")).toBe("page")
    await click(active, "Filter: all")
    await click("back", "NotesView(99)")
    await expect.poll(draft).toContain("Clean")
    await click("type", "1 edit")
    await click("back", "Interrupted #3")
    expect(draft()).toContain("Released")
    await click(notesUrl("42"), "NotesView(42)")
    await expect.poll(draft).toContain("Clean")
    await click("shared", "1 edit")
    await click("clear", "Clean")
    await click("type", "1 edit")
    await click("Reset", "No commands yet")
    await expect.poll(() => control("type")?.disabled).toBe(false)
    expect(draft()).toContain("Clean")
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    host.remove()
  }
})

it("renders the positioned preview with no draft birth", async () => {
  const preview = Effect.runSync(initialServer)
  const server = await Effect.runPromise(serverPass)
  expect(server).toMatchObject({
    ...preview,
    births: 0,
    position: { chart: "Ticket", instance: "42", seq: 2 },
  })
  expect(server.html).toContain("<span data-ticket-banner>Sam</span>")
})
it.each([
  ["match", 2, "Sam"],
  ["advance", 3, "Ada"],
  ["fail", undefined, "Unavailable"],
] as const)(
  "adopts the server node and resumes at the serialized floor on %s",
  async (scenario, live, text) => {
    const result = await Effect.runPromise(hydrateTicket(scenario))
    expect(result.server.births).toBe(0)
    expect(result.browser).toEqual({ adopted: true, births: 1, after: 2, before: "Sam", live, text })
  },
)
it("stops before adopting Notes into a Detail route", async () => {
  const result = await Effect.runPromise(hydrateTicket("mismatch"))
  expect(result.server.route._tag).toBe("Notes")
  expect(result.route._tag).toBe("Detail")
  expect(result.browser).toBeUndefined()
})
