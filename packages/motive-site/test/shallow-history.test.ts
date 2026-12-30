import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { assemble } from "../src/demos/shallowHistory/assembly.js"
import { presets, replay } from "../src/demos/shallowHistory/runtime.js"
import { shallowHistory } from "../src/lessons/wave2a/shallow-history.js"
import { identities } from "../src/lessons/identities/all.js"

it("keeps both editor programs and the published section targets", () => {
  const { lesson, examples } = shallowHistory
  expect(lesson.id).toBe("completion-and-history/shallow-history")
  expect(lesson.proseSections.map((s) => s.id)).toEqual([
    "beat-1",
    "beat-2",
    "one-child-deep",
    "no-previous-visit",
    "assembly",
  ])
  expect(lesson.beats).toEqual([])
  expect(lesson.exercises).toEqual([])
  const sources = lesson.proseSections.flatMap((s) => s.blocks).filter((block) => block._tag === "Code")
  for (const [i, name] of ["editorOrdinary", "editorShallow"].entries()) {
    const id = "shallow-history-0" + (i + 1)
    const sourceCode = readFileSync(
      new URL("../src/lessons/wave2a/charts/" + name + ".ts", import.meta.url),
      "utf8",
    ).trimEnd()
    expect(examples[i]).toMatchObject({
      id,
      mode: "browser",
      filename: "shallow-history.ts",
      lessonAnchor: "beat-" + (i + 1),
      sourceCode,
    })
    expect(sources[i]?.code).toBe(sourceCode)
    expect(identities[id]).toBeTruthy()
  }
})

const personal = { name: "Workspace", fields: [["workspaceLabel", "Personal"]] }
const newsroom = { name: "Workspace", fields: [["workspaceLabel", "Newsroom"]] }
const browsing = { name: "Browsing", fields: [] }
const editing = { name: "Editing", fields: [["draftTitle", "Night ferry"]] }
const title = { name: "Title", fields: [] }

it("replays birth, the three edited levels, exit and both resume paths", () => {
  const first = replay(presets.Body, 0)
  expect(first.ordinary).toEqual(first.shallow)
  expect(first.shallow).toMatchObject({ seq: 1, active: [{ name: "Paused" }] })
  const before = replay(presets.Body, 6)
  expect(before.ordinary).toEqual(before.shallow)
  expect(before.shallow.active).toEqual([
    newsroom,
    editing,
    { name: "Body", fields: [["bodyText", "Last crossing at nine."]] },
  ])
  expect(before.saved).toBeUndefined()
  const paused = replay(presets.Body, 7)
  expect(paused.paused).toBe(true)
  expect(paused.saved).toEqual([newsroom, editing])
  expect(paused.exited).toEqual({ ordinary: before.ordinary.active, shallow: before.shallow.active })
  const after = replay(presets.Body, 8)
  expect(after.restored).toEqual(paused.saved)
  expect(after.ordinary.active).toEqual([personal, browsing])
  expect(after.shallow.active).toEqual([newsroom, editing, title])
  expect(after.shallow.enabled).toContain("EditBody")
  expect(after.ordinary.enabled).not.toContain("EditBody")
  const next = replay([...presets.Body, "EditBody"], 9)
  expect(next.ordinary.active).toEqual(after.ordinary.active)
  expect(next.shallow.active[2]).toEqual({ name: "Body", fields: [["bodyText", ""]] })
})

it("takes the fallback only with an empty record and overwrites Browsing on the next exit", () => {
  const cold = replay(presets.Cold, 1)
  expect(cold.saved).toBeUndefined()
  expect(cold.restored).toBeUndefined()
  expect(cold.ordinary.active).toEqual([personal, browsing])
  expect(cold.shallow.active).toEqual(cold.ordinary.active)
  const visit = replay(presets.Browsing, 4)
  expect(visit.restored).toEqual([newsroom, browsing])
  expect(visit.shallow.active).toEqual(visit.restored)
  expect(visit.ordinary.active).toEqual([personal, browsing])
  const next = replay([...presets.Browsing, "BeginEditing", "Pause", "Resume"], 7)
  expect(next.restored).toEqual([newsroom, { name: "Editing", fields: [["draftTitle", "Untitled"]] }])
  expect(next.shallow.active[2]).toEqual(title)
})

it("isolates the two assembly checks and verifies both repairs", () => {
  for (const [position, law, detail] of [
    ["Title", "ShallowHistoryRequiresDefault", "Workspace.Editing.Title"],
    ["Browsing", "HistoryFallbackNeedsProducer", "Workspace.Browsing"],
  ] as const) {
    expect(assemble(position, false)).toMatchObject({
      _tag: law,
      context: [{ _tag: law, path: "Workspace.Recent", detail }],
    })
    expect(assemble(position, true)).toBeUndefined()
  }
  expect(assemble("Body", false)).toBeUndefined()
  expect(assemble("Editing", false)).toBeUndefined()
})
