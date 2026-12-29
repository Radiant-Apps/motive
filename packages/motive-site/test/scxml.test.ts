import { issues } from "@radiantops/motive"
import { expect, it } from "vitest"
import { DeskChart, inspectDesk, sendDesk, startDesk } from "../src/demos/scxml/conflictChart.js"
import { scxml } from "../src/lessons/wave2f/scxml-conformance.js"

it("reads selection, domains, and document order from each Desk branch", () => {
  expect(issues(DeskChart)).toEqual([])
  const boot = startDesk()
  const initial = ["Desk", "Pair", "Left", "Draft", "Right", "Cold"]
  expect(inspectDesk(boot)).toMatchObject({
    seq: 1,
    active: initial,
    winners: [],
    entries: initial,
    exits: [],
    notes: 0,
    emits: [],
  })
  expect(inspectDesk(sendDesk(boot, "Advance"))).toMatchObject({
    winners: [
      { source: "Draft", domain: "Left" },
      { source: "Cold", domain: "Right" },
    ],
    exits: ["Cold", "Draft"],
    entries: ["Ready", "Warm"],
    notes: 0,
    emits: [],
  })
  const exits = ["Cold", "Right", "Draft", "Left", "Pair"]
  expect(inspectDesk(sendDesk(boot, "Leave"))).toMatchObject({
    winners: [{ source: "Left", domain: "Desk" }],
    exits,
    entries: ["Sent"],
    active: ["Desk", "Sent"],
    notes: 0,
    emits: [],
  })
  const warm = sendDesk(boot, "Escalate")
  expect(inspectDesk(warm)).toMatchObject({
    winners: [{ source: "Cold", domain: "Right" }],
    exits: ["Cold"],
    entries: ["Warm"],
    notes: 0,
    emits: [],
  })
  expect(inspectDesk(sendDesk(warm, "Escalate"))).toMatchObject({
    seq: 3,
    winners: [{ source: "Pair", domain: "Desk" }],
    exits: ["Warm", "Right", "Draft", "Left", "Pair"],
    entries: ["Archived"],
    active: ["Desk", "Archived"],
    notes: 0,
    emits: [],
  })
  const pin = sendDesk(boot, "Pin")
  expect(inspectDesk(pin)).toMatchObject({
    winners: [
      { source: "Draft", domain: "Desk" },
      { source: "Cold", domain: "targetless (-2)" },
    ],
    exits,
    entries: ["Sent"],
    active: ["Desk", "Sent"],
    notes: 1,
    emits: ["Emit Pinned from Pair.Right.Cold (transition)"],
  })
  expect(inspectDesk(sendDesk(warm, "Pin"))).toMatchObject({
    winners: [{ source: "Draft", domain: "Desk" }],
    notes: 0,
    emits: [],
  })
  expect(inspectDesk(sendDesk(pin, "Reset"))).toEqual(inspectDesk(boot))
})

it("only offers Desk events that commit in every reachable configuration", () => {
  function explore(run: ReturnType<typeof startDesk>) {
    for (const { id, enabled } of inspectDesk(run).controls) {
      const next = sendDesk(run, id)
      expect(next.snapshot.seq).toBe(run.snapshot.seq + Number(enabled))
      if (enabled) explore(next)
    }
  }
  explore(startDesk())
})

it("distinguishes the trace from compiled domains and keeps witnesses in the crosswalk", () => {
  const section = (id: string) => scxml.lesson.proseSections.find((item) => item.id === id)!.blocks
  const [intro] = section("conflict-lab")
  const [table] = section("crosswalk")
  const [list] = section("divergences")
  if (intro?._tag !== "Paragraph" || table?._tag !== "Table" || list?._tag !== "List")
    throw new Error("Missing SCXML reference blocks")

  expect(section("overview")).toHaveLength(1)
  expect(intro.text).toContain("transition domain resolved from the compiled dispatch table")
  expect(table.headers[2]).toBe("Verified witness (packages/motive/)")
  for (const row of table.rows) {
    expect(row[2]).toMatch(/`src\/.*`test\//u)
    expect(row[2]).not.toContain("packages/")
  }
  expect(list.items).toHaveLength(6)
  const details = list.items.map((item) => item.detail).join("\n")
  expect(details).not.toContain(".test.ts")
  expect(details).toContain("queues execution or communication errors as ordinary internal events")
})
