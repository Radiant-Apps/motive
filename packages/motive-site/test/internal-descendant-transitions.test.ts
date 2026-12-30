import { expect, it } from "vitest"
import { savedEditors, startEditors } from "../src/demos/internalDescendant/editor.js"
import { internalDescendantTransitions } from "../src/lessons/wave2b/internalDescendantTransitions.js"

it("keeps the four section anchors and embeds both labs without legacy beats", () => {
  const { lesson, examples } = internalDescendantTransitions
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  expect(examples).toEqual([])
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "internal-domain",
    "self-targets-and-targetless",
    "when-reenter-runs",
    "sibling-vs-ancestor-domain",
  ])
  expect(lesson.proseSections.flatMap((s) => s.blocks.filter((b) => b._tag === "Explorable"))).toHaveLength(
    2,
  )
})

it("compares two consecutive selects from identical saved drafts, including the refusal", () => {
  const initial = savedEditors("comparison")
  expect(initial).toHaveLength(3)
  for (const frame of initial) {
    expect(frame).toMatchObject({
      event: "SaveDraft",
      after: 2,
      active: ["Editor", "Workspace", "Overview"],
      draft: "Q3 budget",
      count: 1,
      owner: "Workspace",
      domain: undefined,
      exits: [],
      entries: [],
      timer: { lifetime: "Original", revision: 1 },
      activity: { lifetime: "Original", revision: 1 },
    })
  }
  const first = startEditors("comparison")
  for (const frame of first) {
    expect(frame).toMatchObject({
      event: "SelectProfile",
      outcome: "Handled",
      active: ["Editor", "Workspace", "Profile"],
    })
  }
  const second = first.map((f) => f.send("SelectProfile"))
  expect(first.map((f) => [f.owner, f.domain, f.exits, f.entries])).toEqual([
    ["Overview", "Workspace", ["Overview"], ["Profile"]],
    ["Workspace", "Workspace", ["Overview"], ["Profile"]],
    ["Workspace", "Editor", ["Overview", "Workspace"], ["Workspace", "Profile"]],
  ])
  expect(second.map((f) => [f.outcome, f.before, f.after, f.owner, f.domain, f.exits, f.entries])).toEqual([
    ["Refused", 3, 3, undefined, undefined, [], []],
    ["Handled", 3, 4, "Workspace", "Workspace", ["Profile"], ["Profile"]],
    ["Handled", 3, 4, "Workspace", "Editor", ["Profile", "Workspace"], ["Workspace", "Profile"]],
  ])
  for (const [index, frames] of [first, second].entries()) {
    for (const f of frames.slice(0, 2)) {
      expect(f).toMatchObject({
        draft: "Q3 budget",
        count: 1,
        timer: initial[0]!.timer,
        activity: initial[0]!.activity,
      })
    }
    const restarted = frames[2]!
    expect(restarted).toMatchObject({ draft: "", count: index + 2 })
    for (const kind of ["timer", "activity"] as const) {
      expect(restarted[kind]).toMatchObject({ lifetime: "Replaced", revision: index + 3 })
      expect(restarted[kind].ref).not.toBe((index ? first : initial)[2]![kind].ref)
    }
  }
})

it("uses the enabled leaf before the ancestor and replaces both refs when the guard declines", () => {
  const initial = startEditors("priority")[0]!
  expect(initial.locked).toBe(false)
  const unlocked = initial.send("SelectProfile")
  expect(unlocked).toMatchObject({
    owner: "Overview",
    domain: "Workspace",
    timer: initial.timer,
    activity: initial.activity,
    draft: "Q3 budget",
    count: 1,
  })
  const locked = initial.send("ToggleLock")
  expect(locked).toMatchObject({
    locked: true,
    exits: [],
    entries: [],
    domain: undefined,
    owner: "Overview",
  })
  expect(locked.send("ToggleLock").send("SelectProfile").owner).toBe("Overview")
  const fallback = locked.send("SelectProfile")
  expect(fallback).toMatchObject({
    owner: "Workspace",
    domain: "Editor",
    count: 2,
    draft: "",
    locked: undefined,
    priorLock: true,
  })
  const repeat = fallback.send("SelectProfile")
  expect(repeat).toMatchObject({
    owner: "Workspace",
    domain: "Editor",
    count: 3,
    exits: ["Profile", "Workspace"],
  })
  for (const kind of ["timer", "activity"] as const) {
    expect(fallback[kind].ref).not.toBe(initial[kind].ref)
    expect(repeat[kind].ref).not.toBe(fallback[kind].ref)
  }
})
