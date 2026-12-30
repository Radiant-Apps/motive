import { ReadModel } from "@radiantops/motive-ui"
import { Effect, Option, References, Result } from "effect"
import { expect, it } from "vitest"
import { FulfillmentChart, openDataset } from "../src/demos/committedInspection/dataset.js"
import { openInspector } from "../src/demos/committedInspection/coldReadInspector.js"
import { builds, openGuard } from "../src/demos/committedInspection/coherenceGuard.js"
import { committedInspection } from "../src/lessons/wave2e/committed-inspection.js"

const run = <A, E>(body: Effect.Effect<A, E, import("effect").Scope.Scope>) =>
  Effect.runPromise(body.pipe(Effect.provideService(References.MinimumLogLevel, "None"), Effect.scoped))

it("publishes two labs, a visible first read and four full listings at the original anchors", () => {
  const { lesson } = committedInspection
  expect(lesson.pageLayout).toBe("reference")
  expect(lesson.proseSections.map(({ id }) => id)).toEqual(["cold-read", "projections", "geometry"])
  expect(
    lesson.proseSections.map(({ blocks }) =>
      blocks.filter((b) => b._tag === "Explorable").map((b) => b.title),
    ),
  ).toEqual([[], ["Cold-Read Inspector"], ["Build & Coherence Guard"]])
  expect(
    lesson.proseSections.flatMap(({ blocks }) =>
      blocks.filter((block) => block._tag === "Code").map((block) => block.expand),
    ),
  ).toEqual([true, false, false, false, false])
  expect(
    lesson.proseSections.flatMap(({ blocks }) =>
      blocks
        .filter((block) => block._tag === "Table")
        .map((table) => [table.headers.length, table.rows.length]),
    ),
  ).toEqual([
    [4, 3],
    [3, 6],
    [2, 6],
  ])
  expect(
    lesson.proseSections.flatMap((s) => s.blocks.filter((b) => b._tag === "Code").map((b) => b.filename)),
  ).toEqual([
    "inspect-order.ts",
    "sql-cold-inspect.ts",
    "browser-cold-inspect.ts",
    "inspect-rpc-boundary.ts",
    "read-model-coherence.ts",
  ])
})

it("reconstructs the persisted family and both traced admissions after the writer scope closes", () =>
  run(
    Effect.gen(function* () {
      const { portable, stats } = yield* openDataset
      const target = { chartName: "Fulfillment", instanceId: "42" }
      const head = yield* portable.headCheckpoint(target)
      const members = yield* portable.members(target)
      const steps = yield* portable.steps(target)
      expect(members.map((m) => m.memberKey)).toEqual(["sku-1", "sku-2"])
      expect(steps.map((s) => s.event._tag)).toEqual(["Start", "DispatchWebhook"])
      const model = ReadModel.projectStatechart(FulfillmentChart)
      expect(
        steps.every(
          (s) => s.trace.length && s.rules === model.rules && s.provenance._tag === "ExternalAdmission",
        ),
      ).toBe(true)
      const rows = Result.getOrThrow(ReadModel.inspectSteps({ head: head!, members, steps, model }))
      expect(rows.map((row) => row.snapshot.activities)).toMatchObject([
        [{ key: "sku-1" }, { key: "sku-2" }],
        [{ key: "sku-1" }, { key: "sku-2" }],
      ])
      const reconstruct = (suffix: typeof steps) =>
        ReadModel.inspectSteps({ head: head!, members, steps: suffix, model })
      expect(Result.getOrThrow(reconstruct(steps.slice(1)))).toHaveLength(1)
      expect(Result.getOrThrow(reconstruct([]))).toEqual([])
      expect(reconstruct(steps.slice(0, 1))).toMatchObject({ failure: { reason: "InvalidWindow" } })
      expect(reconstruct([{ ...steps[1]!, seq: 0 }])).toMatchObject({
        failure: { reason: "InvalidWindow" },
      })
      const other = { ...target, instanceId: "99" }
      const parked = yield* portable.headCheckpoint(other)
      expect(parked).toMatchObject({ seq: 2, status: "parked" })
      expect(yield* portable.parkJournal(other)).toEqual([
        {
          seq: 2,
          incidentId: Option.getOrThrow(parked!.incidentId),
          occurredAt: parked!.updatedAt,
          cause: [{ kind: "Die", index: 0 }],
        },
      ])
      expect((yield* portable.outboxPending(other)).map((row) => row.destination)).toEqual([
        "Pick",
        "Label",
        "WebhookNotice",
      ])
      expect(stats.queries).toBe(6)
    }),
  ))

it.each(["browser", "rpc"])("reads all projections and advances exclusive cursors through %s", (surface) =>
  run(
    Effect.gen(function* () {
      const dispatch = yield* openInspector
      const first = yield* dispatch(surface)
      expect(first.page.rows[0]).toMatchObject({ title: "#1 · Pick [0]", status: "pending" })
      expect(first.page.next).toEqual([1, 0])
      expect((yield* dispatch("compare")).page.comparison).toContain("skips Label [1]")
      const second = yield* dispatch("next")
      expect(second.page.rows[0]).toMatchObject({ title: "#1 · Label [1]", status: "delivering" })
      expect(second.page.call).toContain("after: [1, 0]")
      expect(second.page.value).toMatchObject([{ attempts: 1, claimEpoch: 1 }])
      const third = yield* dispatch("next")
      expect(third.after).toEqual([1, 1])
      expect(third.page.value).toMatchObject([
        {
          destination: "WebhookNotice",
          seq: 2,
          actionIndex: 0,
          status: "exhausted",
          failures: 3,
          attempts: 3,
          redriven: false,
          lastError: [{ kind: "Fail", index: 0 }],
        },
      ])
      expect((yield* dispatch("next")).page.rows).toEqual([])
      expect((yield* dispatch("limit2")).page.rows).toHaveLength(2)
      expect((yield* dispatch("headCheckpoint")).page.shape).toBe(
        surface === "browser" ? "Option.some(InspectHead #2)" : "Head #2",
      )
      expect((yield* dispatch("404")).page.shape).toBe(
        surface === "browser" ? "Option.none()" : "undefined",
      )
      expect((yield* dispatch("members")).page.rows).toEqual([])
      expect((yield* dispatch("42")).page.rows).toHaveLength(2)
      expect((yield* dispatch("steps")).page.rows).toHaveLength(2)
      expect((yield* dispatch("from2")).page.rows[0]?.title).toBe("#2 DispatchWebhook")
      expect((yield* dispatch("instancesByStatus")).page.next?.[1]).toBe("42")
      const fleet = yield* dispatch("parked")
      expect(fleet.page.next?.[1]).toBe("99")
      expect((yield* dispatch("next")).page.rows).toEqual([])
      expect((yield* dispatch("parkJournal")).page.rows).toEqual([])
      const entry = yield* dispatch("99")
      expect(entry.page.rows).toHaveLength(1)
      const end = yield* dispatch("next")
      expect(end.after).toEqual(entry.page.next)
      expect(end.page.rows).toEqual([])
      expect(end.stats.queries).toBeGreaterThan(first.stats.queries)
    }),
  ),
)

it("keeps the last coherent inspection while rows and builds change independently", () =>
  run(
    Effect.gen(function* () {
      const dispatch = yield* openGuard
      const initial = yield* dispatch("Start")
      expect(initial.published.selected.snapshot.facets.Assigned).toMatchObject({ assignee: "Mina" })
      expect(initial.selected).toMatchObject({ chartName: "Ticket", instanceId: "42", seq: 2 })
      expect(initial.published.selected.identity.seq).toBe(2)
      const race = yield* dispatch("advance")
      expect(race.window).toMatchObject({ failure: { reason: "InvalidWindow" } })
      expect(race.selected.chartName).toBe("Ticket")
      expect(race.published).toBe(initial.published)
      const namesake = yield* dispatch("publishing-1")
      expect(race.held).toBe(true)
      expect(race.candidates).toBe(initial.candidates)
      expect(namesake.projected).toBeUndefined()
      expect(namesake.published).toBe(initial.published)
      expect(namesake.selected.seq).toBe(2)
      const refreshed = yield* dispatch("refresh")
      expect(refreshed.selected.seq).toBe(3)
      expect(refreshed.document).toBe(builds["publishing-1"])
      expect(refreshed.window).toMatchObject({ failure: { reason: "UnknownState" } })
      const drift = yield* dispatch("helpdesk-v2")
      expect(drift.selected.rules).not.toBe(drift.document.rules)
      expect(drift.projected).toMatchObject({
        success: { selected: { matchesChart: false, microsteps: [{ transitions: [] }] } },
      })
      expect(drift.candidates).toMatchObject({ failure: { reason: "ChartMismatch" } })
      expect(drift.published.selected).toMatchObject({
        identity: { seq: 3 },
        matchesChart: false,
        snapshot: { facets: { Assigned: { note: { value: "Call after lunch" } } } },
      })
      const held = yield* dispatch("publishing-1")
      expect(held.published).toBe(drift.published)
      expect(held.candidates).toBe(drift.candidates)
      const aligned = yield* dispatch("helpdesk-2")
      expect(aligned.published.selected.identity.seq).toBe(3)
      expect(aligned.published.selected.snapshot.facets.Assigned).toMatchObject({
        note: { value: "Call after lunch" },
      })
      expect((yield* dispatch("advance")).published).toBe(aligned.published)
      const resolved = yield* dispatch("refresh")
      expect(resolved.published.selected.snapshot).toMatchObject({ seq: 4, _tag: "Done", value: "Mina" })
      expect((yield* dispatch("helpdesk-v2")).published.selected).toMatchObject({
        identity: { seq: 4 },
        matchesChart: false,
      })
    }),
  ))
