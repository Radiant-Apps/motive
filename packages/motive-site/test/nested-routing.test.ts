// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { Effect } from "effect"
import { expect, it } from "vitest"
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

it("keeps a shared note and positioned assignment across Back and isolates ticket 99", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { dispatch } = yield* createRoutingSession
        yield* dispatch("type")
        const assigned = yield* dispatch("assign")
        expect(assigned.receipt).toBe('Handled #2 · banner #2 {"id":"42","who":"Sam"}')
        const retained = {
          ticketStatus: "Running #2",
          ticketPath: "Working.Assigned",
          draftStatus: "Running #2",
          leaf: { _tag: "Dirty", text: "Call customer after deploy", edits: 1 },
        }
        expect(yield* dispatch("back")).toMatchObject({
          ...retained,
          draftSubscribers: 0,
          ticketSubscribers: 1,
        })
        expect(yield* dispatch("back")).toMatchObject({
          ...retained,
          draftSubscribers: 0,
          ticketSubscribers: 0,
        })
        expect(yield* dispatch(notesUrl("99"))).toMatchObject({
          id: "99",
          leaf: { _tag: "Clean" },
          ticketPath: "Working.Unassigned",
          receipt: undefined,
        })
        expect(yield* dispatch(notesUrl("42"))).toMatchObject({
          ...retained,
          draftSubscribers: 1,
          ticketSubscribers: 1,
        })
        expect((yield* dispatch("pause")).receipt).toBe("Handled #3 · banner #3 None")
        expect((yield* dispatch("resume")).receipt).toBe('Handled #4 · banner #4 {"id":"42","who":"Sam"}')
        expect((yield* dispatch("clear")).leaf?._tag).toBe("Clean")
      }),
    ),
  )
})

it("interrupts a route draft and creates a fresh instance on return", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { dispatch } = yield* createRoutingSession
        yield* dispatch("route")
        yield* dispatch("type")
        expect((yield* dispatch("filter")).leaf?._tag).toBe("Dirty")
        expect((yield* dispatch(notesUrl("42"))).leaf?._tag).toBe("Dirty")
        expect((yield* dispatch("back")).leaf?._tag).toBe("Dirty")
        expect(yield* dispatch("back")).toMatchObject({
          draftStatus: "Interrupted #3",
          draftSubscribers: 0,
        })
        expect(yield* dispatch(notesUrl("42"))).toMatchObject({
          draftStatus: "Running #1",
          leaf: { _tag: "Clean" },
        })
        yield* dispatch("type")
        yield* dispatch(notesUrl("99"))
        expect(yield* dispatch("back")).toMatchObject({
          id: "42",
          draftStatus: "Running #1",
          leaf: { _tag: "Clean" },
        })
      }),
    ),
  )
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
