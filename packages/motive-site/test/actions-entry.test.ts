import { readFileSync } from "node:fs"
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
  const chart = readFileSync(new URL("../src/demos/entry/ticket.ts", import.meta.url), "utf8")
  expect(blocks.find((b) => b._tag === "Code")?.code).toBe(chart.trimEnd())
})

it("retains the parent across sibling, targetless, re-entry and compound reset rules", () => {
  const birth = startTicket()
  const working = Option.getOrThrow(birth.snapshot.at(Working))
  expect(working.round).toBe(1)
  expect(inspectTicket(birth)).toMatchObject({
    initial: 1,
    working: 1,
    assigned: 0,
    entries: ["Ticket", "Working", "Unassigned"],
  })
  expect(sendTicket(birth, "Reassign")).toBe(birth)
  const claimed = sendTicket(birth, "Claim")
  expect(inspectTicket(claimed)).toMatchObject({
    assigned: 1,
    assignee: "Ada",
    round: 1,
    exits: ["Unassigned"],
    entries: ["Assigned"],
  })
  const noted = sendTicket(claimed, "AddNote")
  expect(inspectTicket(noted)).toMatchObject({
    assigned: 1,
    notes: ["Checked logs"],
    exits: [],
    entries: [],
  })
  const reassigned = sendTicket(noted, "Reassign")
  expect(inspectTicket(reassigned)).toMatchObject({
    working: 1,
    assigned: 2,
    assignee: "Sam",
    exits: ["Assigned"],
    entries: ["Assigned"],
  })
  const reset = sendTicket(reassigned, "Reset")
  expect(Option.getOrThrow(reset.snapshot.at(Working))).toBe(working)
  expect(inspectTicket(reset)).toMatchObject({
    assigned: 2,
    notes: ["Checked logs"],
    exits: ["Assigned"],
    entries: ["Unassigned"],
  })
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
    initial: 1,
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
  const both = sendJob(birth, "Both")
  const prep = sendJob(both, "PrepOnly")
  const peer = (run: typeof birth) => Option.getOrThrow(run.snapshot.at(Worker))
  expect(peer(both)).not.toBe(peer(birth))
  expect(peer(prep)).toBe(peer(both))
  expect(peer(both).mark).toBe("fresh")
  for (const [run, sawWorker, entries] of [
    [birth, "none", ["Job", "Run", "Setup", "Prep", "Worker"]],
    [both, "departing", ["Run", "Setup", "Prep", "Worker"]],
    [prep, "fresh", ["Prep"]],
  ] as const) {
    expect(inspectJob(run)).toEqual({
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
