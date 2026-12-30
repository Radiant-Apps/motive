import { Query, Selection } from "@radiantops/motive"
import { Effect, Option } from "effect"
import { expect, it } from "vitest"
import { openTicket } from "../src/demos/perspectives/model.js"
import { Assigned, TicketChart, assignment } from "../src/lessons/wave2e/charts/ticket.js"

it("keeps proof, current presence and the field’s own Option independent", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* openTicket
        const start = yield* run("start")
        expect(start.frame.configuration).toEqual(["", "Unassigned"])
        expect(start.note).toEqual(Option.none())
        expect(start.nodes.filter((n) => n.proof === "strict").map((n) => n.name)).toEqual([
          "Ticket",
          "Assigned",
        ])
        expect(start.direct).toBeUndefined()
        let calls = 0
        const probe = assignment.select(
          Query.gen(function* () {
            calls++
            return (yield* Assigned).note
          }),
        )
        expect(Selection.option(probe, start.frame)).toEqual(Option.none())
        expect(calls).toBe(0)
        expect(() =>
          Query.evaluateSnapshot(
            Query.gen(function* () {
              return yield* Assigned
            }),
            Query.snapshotArgs(TicketChart, start.frame),
          ),
        ).toThrow("SnapshotStrictReadRequiresActiveState")
        expect((yield* run("root")).optional).toEqual(Option.some(Option.none()))
        expect((yield* run("impossible")).failure).toBe("ImpossiblePerspective")
        expect((yield* run("sibling")).nodes.find((n) => n.name === "Resolved")?.proof).toBe("rejected")
        const take = yield* run("assign")
        expect(take.frame.seq).toBe(2)
        expect(take.direct).toBe("Mina")
        expect(take.note).toEqual(Option.some(Option.none()))
        expect(Option.flatten(take.note)).toEqual(Option.flatten(start.note))
        expect(Selection.option(probe, take.frame)).toEqual(take.note)
        expect(calls).toBe(1)
        const duty = yield* run("guarded")
        expect(duty.onDuty).toEqual(Option.some("Mina"))
        expect(duty.nodes.find((n) => n.name === "Resolved")?.proof).toBe("excluded")
        expect((yield* run("note")).note).toEqual(Option.some(Option.some("Call after lunch")))
        expect((yield* run("closed")).closed).toEqual(Option.none())
        const end = yield* run("resolve")
        expect(end.frame._tag).toBe("Done")
        expect(end.frame.seq).toBe(4)
        expect(end.note).toEqual(Option.none())
        expect(Option.getOrThrow(end.closed).value).toBe("Mina")
      }),
    ),
  )
})

it("waits through assignment, hides stale notes and distinguishes terminal reads from new sends", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* openTicket
        expect((yield* run("resolve")).sent).toBe("Refused")
        expect((yield* run("await")).pending).toBe(true)
        expect((yield* run("initial")).rendered.branch).toBe("initial")
        expect((yield* run("live")).rendered.branch).toBe("absent")
        const take = yield* run("assign")
        expect(take.waited).toContain('owner(proof) = "Mina"')
        expect((yield* run("await")).waited).toBe(take.waited)
        expect(take.rendered.branch).toBe("present(None)")
        expect((yield* run("note")).rendered.branch).toBe("present(Some)")
        expect((yield* run("retry")).rendered.waiting).toBe(true)
        const end = yield* run("resolve")
        expect(end.sent).toBe("Handled")
        expect(end.closing).toEqual(Option.some("Mina"))
        expect(end.rendered.text).toBe("Call after lunch (reconnecting)")
        expect((yield* run("lost")).rendered).toMatchObject({
          branch: "failure",
          text: "Ticket unavailable",
          hidden: true,
        })
        expect((yield* run("refused")).rendered).toMatchObject({
          branch: "failure",
          text: "Ticket unavailable",
          hidden: true,
        })
        expect((yield* run("live")).rendered.branch).toBe("absent")
        expect((yield* run("await")).waited).toBe(
          'EndedBeforePresence { chartName: "Ticket", instanceId: "42" }',
        )
        expect((yield* run("resolve")).sent).toBe('InstanceEnded { status: "done" }')
        const other = yield* openTicket
        expect((yield* other("await")).pending).toBe(true)
      }),
    ),
  )
})
