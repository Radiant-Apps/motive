import { Option } from "effect"
import { expect, it } from "vitest"
import { Worker } from "../src/demos/entry/job.js"
import {
  inspectJob,
  inspectTicket,
  sendJob,
  sendTicket,
  startJob,
  startTicket,
  ticketControls,
} from "../src/demos/entry/model.js"
import { Working } from "../src/demos/entry/ticket.js"
import { entry } from "../src/lessons/wave2b/entry.js"
import { entrySource } from "./entrySnippet.js"

it("publishes the running TicketChart verbatim and embeds both labs without exercises", () => {
  const { lesson } = entry
  expect(lesson).toMatchObject({ id: "actions/entry", pageLayout: "reference", beats: [], exercises: [] })
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "ticket-chart",
    "entry-set",
    "entry-order",
    "entry-actions",
    "entry-timing",
  ])
  const blocks = lesson.proseSections.flatMap((s) => s.blocks)
  expect(blocks.filter((b) => b._tag === "Explorable")).toHaveLength(2)
  const chart = entrySource("ticket")
  const opening = lesson.proseSections[0]!.blocks
  expect(opening).toMatchObject([
    { _tag: "Paragraph" },
    { _tag: "Code", filename: "entry-minimal.ts", expand: true },
    { _tag: "Paragraph" },
    { _tag: "Explorable" },
    { _tag: "Code", filename: "entry-ticket.ts", code: chart.trimEnd(), expand: false },
  ])
  const minimal = opening[1]!
  if (minimal._tag !== "Code") throw new Error("Missing Working")
  expect(chart).toContain(minimal.code)
  const timing = lesson.proseSections[4]!.blocks
  const snippet = timing[timing.findIndex((b) => b._tag === "Explorable") - 1]
  expect(snippet).toMatchObject({ filename: "entry-timing.ts", expand: true })
  if (snippet?._tag !== "Code") throw new Error("Missing Job")
  const job = entrySource("job")
  const compact = (text: string) => text.replace(/\/\/.*|\s/gu, "").replace(/,(?=[})])/gu, "")
  expect(compact(job)).toContain(compact(snippet.code))
  const table = blocks.find((b) => b._tag === "Table")!
  expect(table.headers).toEqual(["Method", "Effect inside `entry()`"])
  expect(table.rows).toHaveLength(7)
})

it("retains the parent across sibling, targetless and explicit re-entry rules", () => {
  const birth = startTicket()
  const working = Option.getOrThrow(birth.snapshot.at(Working))
  expect(working.round).toBe(1)
  expect(inspectTicket(birth)).toMatchObject({
    lastMove: "Birth: entered Ticket, Working, Unassigned (Working.entry() ran)",
    working: 1,
    assigned: 0,
    entries: ["Ticket", "Working", "Unassigned"],
  })
  expect(ticketControls(birth).map((c) => c.event._tag)).toEqual([
    "Claim",
    "AddNote",
    "Reassign",
    "Pause",
    "Resume",
    "Escalate",
  ])
  expect(sendTicket(birth, "Reassign")).toBe(birth)
  const claimed = sendTicket(birth, "Claim")
  expect(inspectTicket(claimed)).toMatchObject({
    assigned: 1,
    lastMove: "Claim: exited Unassigned, entered Assigned (Working stayed active)",
    assignee: "Ada",
    round: 1,
    exits: ["Unassigned"],
    entries: ["Assigned"],
  })
  const noted = sendTicket(claimed, "AddNote")
  expect(inspectTicket(noted)).toMatchObject({
    assigned: 1,
    lastMove: "AddNote: targetless (no exit, no entry())",
    notes: ["Checked logs"],
    exits: [],
    entries: [],
  })
  const reassigned = sendTicket(noted, "Reassign")
  expect(inspectTicket(reassigned)).toMatchObject({
    working: 1,
    assigned: 2,
    lastMove: "Reassign: .reenter() exited and entered Assigned (Working stayed active)",
    assignee: "Sam",
    exits: ["Assigned"],
    entries: ["Assigned"],
  })
  expect(Option.getOrThrow(reassigned.snapshot.at(Working))).toBe(working)
})

it("takes either route out of Paused with fresh parent data and cumulative ticket counts", () => {
  const claimed = sendTicket(startTicket(), "Claim")
  const paused = sendTicket(claimed, "Pause")
  expect(
    ticketControls(paused)
      .filter((c) => c.enabled)
      .map((c) => c.event._tag),
  ).toEqual(["Resume", "Escalate"])
  expect(inspectTicket(paused).exits).toEqual(["Assigned", "Working"])
  const escalated = sendTicket(paused, "Escalate")
  expect(Option.getOrThrow(escalated.snapshot.at(Working))).not.toBe(
    Option.getOrThrow(claimed.snapshot.at(Working)),
  )
  expect(inspectTicket(escalated)).toMatchObject({
    lastMove: "Escalate: entered Working and Assigned outermost first",
    working: 2,
    assigned: 2,
    round: 1,
    assignee: "Kai",
    entries: ["Working", "Assigned"],
  })
  expect(inspectTicket(sendTicket(paused, "Resume"))).toMatchObject({
    working: 2,
    assigned: 1,
    entries: ["Working", "Unassigned"],
  })
})

it("distinguishes an absent, departing and retained peer while recapturing every mount", () => {
  const birth = startJob()
  const both = sendJob(birth, "ReenterRun")
  const prep = sendJob(both, "PrepOnly")
  const peer = (run: typeof birth) => Option.getOrThrow(run.snapshot.at(Worker))
  expect(peer(both)).not.toBe(peer(birth))
  expect(peer(prep)).toBe(peer(both))
  expect(peer(both).mark).toBe("fresh")
  expect(inspectJob(sendJob(prep, "Birth"))).toEqual(inspectJob(birth))
  for (const [run, label, sawWorker, entries] of [
    [birth, "Birth", "none", ["Job", "Run", "Setup", "Prep", "Worker"]],
    [both, "Reenter Run (both regions)", "departing", ["Run", "Setup", "Prep", "Worker"]],
    [prep, "Reenter Prep only", "fresh", ["Prep"]],
  ] as const) {
    expect(inspectJob(run)).toMatchObject({
      mode: { label, verdict: expect.stringContaining(JSON.stringify(sawWorker)) },
      entries,
      sawWorker,
      version: 2,
      child: { version: 1 },
      activity: { version: 2 },
      timer: { ms: 2000 },
    })
    expect(run.snapshot.timers[0]!.deadline).toBe(2000)
  }
  for (const kind of ["children", "activities", "timers"] as const)
    expect(new Set([birth, both, prep].map((run) => run.snapshot[kind][0]!.ref)).size).toBe(3)
})
