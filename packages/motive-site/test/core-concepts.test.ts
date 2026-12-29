import { Query } from "@radiantops/motive"
import { Exit, Option } from "effect"
import { expect, it } from "vitest"
import {
  active,
  advancePair,
  checkQuery,
  controls,
  hierarchy,
  sendTicket,
  startTicket,
} from "../src/demos/coreConcepts/ticket.js"
import { Assigned, Paused, TicketChart } from "../src/demos/coreConcepts/coreTicket.js"
import { race } from "../src/demos/coreConcepts/history.js"
import { decisions, review, vote } from "../src/demos/coreConcepts/review.js"
import { draft, submit } from "../src/demos/coreConcepts/submission.js"
import { advanceWork, startWork } from "../src/demos/coreConcepts/work.js"
import { crash } from "../src/demos/coreConcepts/send.js"
import { createSiteCatalog } from "../src/data/catalog.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"
import { generateLlmsTxt } from "../src/llms/generate.js"

it("shares one Pause rule across both active children while the flat chart duplicates it", () => {
  const start = hierarchy()
  const nodes = start.flat.snapshot.program.nodes
  expect(nodes.slice(1)).toHaveLength(5)
  expect(nodes.flatMap((n) => Object.values(n.dispatch).flat())).toHaveLength(6)
  for (const pair of [start, advancePair(start, "Assign")]) {
    const child = active(pair.nested.snapshot).at(-1)!
    const paused = advancePair(pair, "Pause")
    expect(active(paused.flat.snapshot)).toEqual(["FlatTicket", "PausedFrom" + child])
    expect(active(paused.nested.snapshot)).toEqual(["Ticket", "Paused"])
    const winner = paused.nested.trace.at(-1)!.step!.trace![0]!.winners[0]!
    expect(paused.nested.snapshot.program.nodes[winner.source]!.tag).toBe("Working")
    const resumed = advancePair(paused, "Resume")
    expect(active(resumed.nested.snapshot)).toEqual(["Ticket", "Working", child])
    expect(active(resumed.flat.snapshot).at(-1)).toBe(child)
    expect(
      controls(resumed.nested.snapshot)
        .filter((a) => a.enabled)
        .map((a) => a.id),
    ).toContain("Pause")
  }
})

it("distinguishes a rejected read, an absent anchor and a missing field on the live ticket", () => {
  const strict = Query.gen(function* () {
    return (yield* Paused).reason
  })
  // @ts-expect-error StrictReadMustBeProvablyActive<"Paused", "perspective">
  TicketChart.at(Assigned).select(strict)
  const start = startTicket()
  const assigned = sendTicket(start, "Assign")
  const paused = sendTicket(assigned, "Pause")
  const resumed = sendTicket(paused, "Resume")
  const resolved = sendTicket(resumed, "Resolve")
  for (const { snapshot } of [start, assigned, paused, resumed, resolved]) {
    expect(checkQuery(snapshot, "rejected")).toBeUndefined()
    const present = snapshot === assigned.snapshot || snapshot === resumed.snapshot
    expect(checkQuery(snapshot, "strict")).toEqual(
      present ? Option.some({ id: "42", who: "Sam" }) : Option.none(),
    )
    expect(checkQuery(snapshot, "optional")).toEqual(
      present
        ? Option.some({ id: "42", who: Option.some("Sam") })
        : snapshot === start.snapshot
          ? Option.some({ id: "42", who: Option.none() })
          : Option.none(),
    )
  }
  expect(resolved.snapshot._tag).toBe("Done")
  expect(resolved.snapshot.states.at(-1)).toMatchObject({ value: { assignee: "Sam", summary: "done" } })
  expect(startTicket().snapshot.seq).toBe(1)
})

it("restores only the saved depth of Dispatch on a single Resume", () => {
  expect(race(false).map((l) => [l.reason, l.bookmarks])).toEqual([
    ["waiting", []],
    ["waiting", [["Working", "Dispatch"]]],
    ["waiting", [["Working", "Dispatch", "Assigned"]]],
  ])
  expect(race(true).map((l) => [l.path.join("."), l.assignee])).toEqual([
    ["Ticket.Working.Intake", undefined],
    ["Ticket.Working.Dispatch.Unassigned", undefined],
    ["Ticket.Working.Dispatch.Assigned", "Sam"],
  ])
})

it("joins two terminal regions in either order, preserving a modeled failure", () => {
  const desk = review()
  expect(decisions(desk).settled).toBe(0)
  const legal = vote(desk, "Legal", "Approve")
  expect(decisions(legal)).toMatchObject({ settled: 1, result: undefined })
  for (const done of [
    vote(legal, "Editorial", "Reject"),
    vote(vote(desk, "Editorial", "Reject"), "Legal", "Approve"),
  ]) {
    expect(done.snapshot.configuration).toEqual(["", "Decided"])
    expect(decisions(done)).toMatchObject({
      settled: 2,
      result: { Legal: Exit.succeed("ok"), Editorial: Exit.fail("needs-citation") },
    })
  }
  const rejected = vote(vote(desk, "Legal", "Reject"), "Editorial", "Reject")
  expect(decisions(rejected).result).toEqual({
    Legal: Exit.fail("policy-hold"),
    Editorial: Exit.fail("needs-citation"),
  })
})

it("drains always before Verified, and publishes no partial step on a thrown guard", () => {
  const ok = submit(false)
  expect(ok.run.snapshot.seq).toBe(2)
  expect(ok.microsteps).toEqual([
    { trigger: "Submit", exited: ["Draft"], entered: ["Validating"], queue: ["Verified"] },
    { trigger: "always", exited: ["Validating"], entered: ["Checking"], queue: ["Verified"] },
    { trigger: "Verified", exited: ["Checking"], entered: ["Queued"], queue: [] },
  ])
  const failed = submit(true)
  expect(failed.error).toBe("SimulatorDefect")
  expect(failed.detail).toBe("Verified guard threw on microstep 3")
  expect(failed.run.snapshot).toBe(draft.snapshot)
  expect(failed.run.snapshot.seq).toBe(1)
  expect(failed.run.snapshot.configuration).toEqual(["", "Draft"])
  expect(failed.run.trace).toHaveLength(1)
  expect(failed.microsteps).toEqual([
    ...ok.microsteps.slice(0, 2),
    { trigger: "Verified", exited: [], entered: [], queue: [] },
  ])
})

it("keeps the parent deadline through Pause, with or without Resume before it fires", () => {
  const assigned = advanceWork(startWork(), "Assign")
  const two = advanceWork(assigned, "Advance +2s")
  const paused = advanceWork(two, "Pause")
  const resumed = advanceWork(paused, "Resume")
  for (const owner of ["Assigned", "Ticket"] as const) {
    expect(assigned[owner].view.elapsed).toBe(0)
    expect(two[owner].view).toMatchObject({
      elapsed: 2000,
      remaining: 3000,
      activity: { status: "Running" },
    })
    expect(paused[owner].view).toMatchObject({ activity: undefined, cancelled: { Enrich: true } })
    expect(resumed[owner].view.activity?.ref).not.toBe(two[owner].view.activity?.ref)
    expect(paused[owner].view.controls.filter((a) => a.enabled).map((a) => a.id)).toEqual(["Resume"])
  }
  const stillPaused = advanceWork(paused, "Advance +3s")
  expect(stillPaused.Assigned.view).toMatchObject({
    timer: undefined,
    firedAt: undefined,
    cancelled: { Reminder: true },
    now: 5000,
  })
  expect(stillPaused.Ticket.view).toMatchObject({
    path: ["", "Paused"],
    firedAt: 5000,
    elapsed: 5000,
    now: 5000,
    timer: undefined,
  })
  expect(paused.Ticket.view).toMatchObject({ remaining: 3000, timer: { deadline: 5000 } })
  const five = advanceWork(resumed, "Advance +3s")
  expect(five.Assigned.view).toMatchObject({
    remaining: 2000,
    elapsed: 3000,
    now: 5000,
    firedAt: undefined,
    timer: { deadline: 7000 },
  })
  expect(five.Ticket.view).toMatchObject({ firedAt: 5000, now: 5000, timer: undefined })
  const eight = advanceWork(five, "Advance +3s")
  expect(eight.Assigned.view).toMatchObject({ firedAt: 7000, now: 8000 })
  const fresh = advanceWork(advanceWork(eight, "Pause"), "Resume")
  expect(fresh.Assigned.view).toMatchObject({ firedAt: undefined, remaining: 5000 })
  expect(advanceWork(fresh, "Pause").Assigned.view).toMatchObject({
    firedAt: undefined,
    cancelled: { Reminder: true },
  })
  expect(fresh.Ticket.view).toMatchObject({ firedAt: 5000, now: 8000 })
})

it("reacquires the same grant, repeats only uncommitted preparation and settles a committed key", () => {
  const first = crash(1)
  const second = crash(2)
  const third = crash(3)
  expect(first.recovery).toEqual(["Acquire draft-42"])
  expect(first.preparations).toEqual([])
  expect(first.checkpoint.configuration).toEqual(["", "Staged"])
  expect(first.checkpoint.activities).toHaveLength(0)
  expect(first.grant).toBeUndefined()
  expect(first.grants).toHaveLength(1)
  expect(second.prepared).toBe("revision-1")
  expect(second.recovery).toEqual(["Acquire draft-42", "Prepare"])
  expect(second.calls).toEqual([...second.recovery, ...second.recovery])
  expect(second.grants).toEqual([second.grant, second.grant])
  expect(second.preparations).toHaveLength(2)
  expect(second.preparations[0]).toBe(second.preparations[1])
  expect(second.checkpoint.activities[0]).toMatchObject({
    ref: second.grant!.arming,
    attempt: second.grant!.attempt,
    status: "Running",
  })
  expect(third.preparations).toHaveLength(1)
  expect(third.recovery).toEqual(["Publish revision-1", "Erase draft-42"])
  expect(third.calls).toEqual(["Acquire draft-42", "Prepare", ...third.recovery])
  const stages = [first, second, third]
  expect(stages.map((s) => s.pending)).toEqual([undefined, undefined, "revision-1"])
  expect(stages.map((s) => s.head)).toEqual([undefined, undefined, "revision-1"])
  expect(stages.map((s) => s.staged)).toEqual([0, 1, 0])
  for (const { checkpoint } of stages) {
    expect(JSON.stringify([checkpoint.states, checkpoint.facets])).not.toContain("private draft")
  }
})

it("publishes every outcome and only links to lessons in the catalog", () => {
  const site = createSiteCatalog()
  const lesson = site.getLesson("understand/concepts")!
  const index = buildSearchIndex(site)
  const { summary, full } = generateLlmsTxt(site)
  expect(lesson.slug).toBe("core-concepts")
  expect(lesson.beats).toEqual([])
  expect(lesson.proseSections.at(-1)?.blocks.at(-1)).toMatchObject({
    _tag: "Paragraph",
    text: expect.stringContaining("[Open Ticket in the Playground](/playground?example=ticket)"),
  })
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  const panels = blocks.filter((b) => b._tag === "Explorable")
  expect(panels).toHaveLength(7)
  expect(plainText(panels[1]!.outcome)).toContain("terminal result of Resolved")
  expect(plainText(panels[2]!.outcome)).toContain("starts Working at Intake")
  expect(panels[4]?.outcome).toContain("three microsteps")
  expect(panels[6]?.outcome).toContain("repeat prepare under the same identity")
  for (const { outcome } of panels) {
    expect(index.records.some((r) => r.body.includes(plainText(outcome)))).toBe(true)
    expect(summary).toContain(outcome)
    expect(full).toContain(outcome)
  }
  const prose = blocks.flatMap((b) => (b._tag === "Paragraph" ? [b.text] : [])).join(" ")
  for (const [, url] of prose.matchAll(/\]\((\/docs\/[^)]+)\)/gu))
    expect(site.lessons.map((l) => "/docs/" + l.sectionId + "/" + l.slug)).toContain(url)
})
