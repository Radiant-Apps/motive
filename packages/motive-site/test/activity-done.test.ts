import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Activity, Rules, State, Statechart, issues } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Schema } from "effect"
import { expect, it } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  chartFor,
  coordinates,
  modes,
  startActivityDone,
  stepActivityDone as step,
  viewActivityDone as view,
} from "../src/demos/activityDone/model.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex, plainText } from "../src/search/index.js"

it("assembles three clean ReviewOrder charts and keeps the instrument browser-safe", () => {
  for (const mode of modes) expect(issues(chartFor(mode))).toEqual([])
  for (const file of ["activityDone/model.ts", "ActivityDoneExplorable.ts", "activityDone/styles.ts"]) {
    const path = join(import.meta.dirname, "../src/demos", file)
    const source = readFileSync(path, "utf8")
    expect(source).not.toContain("node:")
    expect(analyzeChartStyleSource(path, source)).toEqual([])
  }
})

it.each(modes)("handles Done in %s and fences the retired occurrence", (mode) => {
  const initial = step(startActivityDone(), mode)
  const first = view(initial)
  expect(first).toMatchObject({ seq: 1, entries: 1, path: "Review → Checking", approvalCode: undefined })
  expect(first.live).toMatchObject({ status: "Running", attempt: 1, input: { orderId: "order-42" } })
  expect(coordinates(first.live!.ref)).toBe("seq 1 · ord 0")
  expect(step(initial, "replay")).toBe(initial)
  const handled = step(initial, "resolve")
  const after = view(handled)
  expect(after).toMatchObject({
    lastAction: "resolve",
    seq: 2,
    entries: mode === "reenter" ? 2 : 1,
    path: mode === "transition" ? "Review → Accepted" : "Review → Checking",
    approvalCode: "ok-1",
    retiredRef: first.live!.ref,
    last: { op: "resolve", outcome: "Step", step: { outcome: "Handled" } },
  })
  const { snapshot } = handled.cursors[mode].run
  expect(snapshot.activities).toHaveLength(mode === "reenter" ? 1 : 0)
  expect(after.last.step!.plan.some((intent) => intent._tag === "Emit")).toBe(false)
  expect(snapshot.states.at(mode === "transition" ? -1 : 0)).toMatchObject(
    mode === "transition"
      ? { _tag: "Accepted", approvalCode: "ok-1" }
      : { _tag: "Review", lastCode: { _tag: "Some", value: "ok-1" } },
  )
  expect(after.live && coordinates(after.live.ref)).toBe(mode === "reenter" ? "seq 2 · ord 0" : undefined)
  expect(step(handled, "resolve") === handled).toBe(mode !== "reenter")
  expect(step(handled, "recheck") === handled).toBe(mode === "transition")
  const replay = step(handled, "replay")
  expect(view(replay).last).toMatchObject({
    op: "resolve",
    outcome: "Stale",
    reason: mode === "reenter" ? "Superseded" : "NotArmed",
  })
  expect(replay.cursors[mode].run.snapshot).toBe(snapshot)
  expect(view(replay).nextCode).toBe("ok-2")
})

it.each(modes)("supersedes a running ref mid-flight in %s and accepts only the replacement", (mode) => {
  const initial = step(startActivityDone(), mode)
  const next = step(initial, "recheck")
  const current = view(next)
  expect(current.lastAction).toBe("recheck")
  expect(current.last.step!.plan.map((i) => i._tag)).toEqual(["Stop", "Start"])
  expect(current.retiredRef).toBe(view(initial).live!.ref)
  expect(current.live!.ref).not.toBe(current.retiredRef)
  const replay = step(next, "replay")
  expect(view(replay)).toMatchObject({
    lastAction: "replay",
    seq: 2,
    entries: 2,
    approvalCode: undefined,
    last: { outcome: "Stale", reason: "Superseded" },
  })
  expect(view(replay).live).toBe(current.live)
  expect(view(step(replay, "resolve"))).toMatchObject({
    seq: 3,
    approvalCode: "ok-1",
    retiredRef: current.live!.ref,
  })
})

it("re-arms after consume and preserves each mode's independent history across switches and reset", () => {
  const clear = step(startActivityDone(), "resolve")
  const armed = step(clear, "recheck")
  expect(view(armed)).toMatchObject({
    seq: 3,
    entries: 2,
    approvalCode: "ok-1",
    retiredRef: view(clear).retiredRef,
  })
  expect(view(step(armed, "replay")).last.reason).toBe("Superseded")
  const done = step(armed, "resolve")
  expect(view(done)).toMatchObject({ seq: 4, entries: 2, approvalCode: "ok-2" })
  const other = step(done, "reenter")
  expect(view(other).seq).toBe(1)
  const twice = step(step(other, "resolve"), "resolve")
  expect(view(twice)).toMatchObject({ seq: 3, entries: 3, approvalCode: "ok-2" })
  const reset = step(twice, "reset")
  expect(view(reset)).toMatchObject({ seq: 1, entries: 1, nextCode: "ok-1", retiredRef: undefined })
  expect(step(reset, "targetless").cursors.targetless).toBe(done.cursors.targetless)
  expect(step(reset, "unknown")).toBe(reset)
})

it("allows a never-ending observer but requires total coverage even for void success", () => {
  const Watch = Activity.make("Watch", { success: Schema.Never })
  class Watching extends State.Atomic<Watching>()("Watching") {
    static rules = Rules.of<typeof Watching>()(this, ({ invoke }) => [invoke(Watch)])
  }
  expect(issues(Statechart.make(Watching))).toEqual([])
  const Work = Activity.make("Work", { success: Schema.Void })
  class Missing extends State.Atomic<Missing>()("Missing") {
    static rules = Rules.of<typeof Missing>()(this, ({ invoke }) => [invoke(Work)])
  }
  class Guarded extends State.Atomic<Guarded>()("Guarded") {
    static rules = Rules.of<typeof Guarded>()(this, ({ invoke, on }) => [
      invoke(Work),
      on(Work.Done).when(() => true),
    ])
  }
  const missing = expect.objectContaining({ _tag: "WorkOutcomeNeedsHandler" })
  // @ts-expect-error WorkOutcomeNeedsHandler: void success still reaches Done.
  expect(() => Statechart.make(Missing)).toThrow(missing)
  // @ts-expect-error WorkOutcomeNeedsHandler: a runtime predicate cannot prove coverage.
  expect(() => Statechart.make(Guarded)).toThrow(missing)
})

it("indexes the comparison under its section and publishes the outcome in both LLM guides", () => {
  const catalog = createSiteCatalog()
  const id = "side-effects/activity-done"
  const lesson = catalog.getLesson(id)!
  const block = lesson.proseSections.flatMap((s) => s.blocks).find((b) => b._tag === "Explorable")!
  const record = buildSearchIndex(catalog).records.find(
    (r) => r.href === "/docs/" + id + "#typed-done-contract",
  )
  expect(record?.body).toContain(plainText(block.outcome))
  const { summary, full } = generateLlmsTxt(catalog)
  for (const text of [summary, full]) expect(text).toContain(block.outcome)
})
