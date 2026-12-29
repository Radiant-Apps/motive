import { join } from "node:path"
import { issues } from "@radiantops/motive"
import { Option } from "effect"
import { expect, it } from "vitest"
import { bundleBrowser } from "../scripts/build-site.ts"
import { SiteRoute } from "../src/contracts.js"
import { createBrowserCatalog } from "../src/data/browserCatalog.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex } from "../src/search/index.js"
import {
  BatchWorkspaceChart,
  EachWorkspaceChart,
  outcome,
  readRoster,
  startRosterLab,
  stepRosterLab,
} from "../src/demos/dynamicFamilies/roster.js"
import {
  OutboxChart,
  readOutbox,
  startKeyedPatterns,
  stepKeyedPatterns,
} from "../src/demos/dynamicFamilies/outbox.js"

const roster = (...commands: string[]) => readRoster(commands.reduce(stepRosterLab, startRosterLab()))
const outbox = (...commands: string[]) => commands.reduce(stepKeyedPatterns, startKeyedPatterns())
const signals = (...commands: string[]) => {
  const { state, snapshot } = roster(...commands)
  return state!.events.filter((event) => event.seq === snapshot.seq).map((event) => event.signal)
}

it("keeps the batch frozen until reentry and waits for both outcomes", () => {
  expect(issues(BatchWorkspaceChart)).toEqual([])
  expect(issues(EachWorkspaceChart)).toEqual([])
  const fixed = roster("batch", "ToggleKey:gamma", "ToggleKey:alpha")
  expect(fixed.state?.desired).toEqual({ beta: "v1", gamma: "v1" })
  expect(Object.keys(Option.getOrThrow(fixed.strict))).toEqual(["alpha", "beta"])
  const recaptured = roster("batch", "BumpInput:beta", "ToggleKey:gamma", "ToggleKey:alpha", "Reenter")
  expect(recaptured.snapshot.activities).toMatchObject([
    { key: "beta", input: "v2", status: "Running" },
    { key: "gamma", input: "v1", status: "Running" },
  ])
  expect(recaptured.snapshot.activities[0]?.ref).not.toBe(fixed.snapshot.activities[1]?.ref)
  expect(signals("batch", "Fail:beta")).toEqual(["MemberError(beta)"])
  expect(signals("batch", "Fail:beta", "Done:alpha")).toEqual(["MemberDone(alpha)", "Workers.Done"])
  expect(signals("batch", "Pause", "ResumeEmpty")).toEqual(["Workers.Done"])
  expect(signals("ToggleKey:gamma")).toEqual(["MemberAdded(gamma)"])
  expect(roster("ToggleKey:gamma", "batch", "each").mounted).toBe(3)
})

it("distinguishes batch captures from ignored edits and keeps the empty join visible", () => {
  const { commits } = roster("batch", "ToggleKey:gamma", "BumpInput:beta", "Reenter")
  expect(commits.map(({ note }) => note)).toEqual([
    "Batch cohort captured on entry (2 mounted)",
    "No lifecycle changes (batch frozen)",
    "No lifecycle changes (batch frozen)",
    "Batch cohort captured on reentry (3 mounted)",
  ])
  const empty = roster("batch", "Pause", "ResumeEmpty", "Reenter").commits
  expect(empty[1]?.note).toBeUndefined()
  expect(empty[2]?.note).toBe("Batch cohort captured on entry (0 mounted)")
  expect(empty[3]?.note).toBe("Batch cohort captured on reentry (0 mounted)")
  expect(empty[3]?.signals).toEqual(["Workers.Done"])
})

it("includes quiet commits between lifecycle events in the roster history", () => {
  expect(roster("BumpInput:alpha", "Restart:alpha", "ToggleKey:gamma").commits).toEqual([
    { seq: 1, signals: ["MemberAdded(alpha)", "MemberAdded(beta)"] },
    { seq: 2, signals: [] },
    { seq: 3, signals: [] },
    { seq: 4, signals: ["MemberAdded(gamma)"] },
  ])
})

it("retains input and exit across mapping edits, changes ref on restart, and recaptures on re-add", () => {
  const alpha = (...actions: string[]) =>
    roster(...actions).snapshot.activities.find((m) => m.key === "alpha")!
  const edited = ["Fail:alpha", "BumpInput:alpha"]
  const old = alpha(...edited)
  expect(roster(...edited).state?.desired.alpha).toBe("v2")
  expect(old.ref).toBe(alpha().ref)
  expect(old.input).toBe("v1")
  expect(outcome(old.exit!)).toBe("Failure")
  const fresh = alpha(...edited, "Restart:alpha")
  expect(fresh.ref).not.toBe(old.ref)
  expect(fresh).toMatchObject({ input: "v1", attempt: 1, status: "Running" })
  const replacement = alpha(...edited, "Restart:alpha", "ToggleKey:alpha", "ToggleKey:alpha")
  expect(replacement.ref).not.toBe(fresh.ref)
  expect(replacement.input).toBe("v2")
})

it("distinguishes inactive, active-empty and settled selections without inferring either signal", () => {
  const paused = roster("Pause")
  expect(Option.isNone(paused.strict)).toBe(true)
  expect(Option.isNone(paused.optional)).toBe(true)
  expect(paused.mounted).toBe(0)
  const empty = roster("Pause", "ResumeEmpty")
  expect(Option.getOrThrow(empty.strict)).toEqual({})
  expect(Option.getOrThrow(empty.optional)).toEqual({})
  expect(empty.state?.events).toEqual([])
  const cancel = ["ToggleKey:beta", "Cancel:alpha"]
  const stopped = roster(...cancel)
  expect(stopped.mounted).toBe(1)
  expect(stopped.running).toBe(0)
  const row = Option.getOrThrow(stopped.optional).alpha!
  expect(row).toEqual(Option.getOrThrow(stopped.strict).alpha)
  expect(outcome(Option.getOrThrow(row.exit))).toBe("Interrupted")
  expect(signals(...cancel)).toEqual(["Settled"])
  expect(signals(...cancel, "ToggleKey:alpha")).toEqual(["MemberRemoved(alpha)", "Empty"])
  expect(signals("Done:alpha", "ToggleKey:beta")).toEqual(["MemberRemoved(beta)", "Settled"])
  expect(signals("Fail:alpha", "Done:beta")).toEqual(["MemberDone(beta)", "Settled"])
  expect(signals("ToggleKey:beta", "ToggleKey:alpha")).toEqual(["MemberRemoved(alpha)", "Settled", "Empty"])
})

it("mounts one head per thread and leaves failed work fenced from other threads", () => {
  expect(issues(OutboxChart)).toEqual([])
  const queued = outbox("Enqueue:billing", "Enqueue:deploy")
  const before = queued.snapshot.activities
  expect(before.map((m) => m.key)).toEqual(["b-1", "d-1"])
  expect(readOutbox(queued).changes).toEqual([])
  const failed = stepKeyedPatterns(queued, "Fail:billing")
  expect(outcome(failed.snapshot.activities[0]!.exit!)).toBe("Failure")
  expect(readOutbox(failed).state.queues.billing[0]?.blocked).toBe(true)
  const next = stepKeyedPatterns(failed, "Deliver:deploy")
  expect(next.snapshot.seq).toBe(failed.snapshot.seq + 1)
  expect(readOutbox(next).changes.map(({ _tag, key }) => [_tag, key])).toEqual([
    ["Removed", "d-1"],
    ["Added", "d-2"],
  ])
  expect(next.snapshot.activities[0]?.ref).toBe(before[0]?.ref)
  const retry = stepKeyedPatterns(next, "Retry:billing")
  const head = retry.snapshot.activities[0]!
  expect(head.ref).not.toBe(before[0]?.ref)
  expect(head).toMatchObject({ status: "Running", input: before[0]!.input, attempt: 1 })
  expect(readOutbox(retry).state.queues.billing[0]?.blocked).toBe(false)
  const advanced = stepKeyedPatterns(retry, "Deliver:billing")
  expect(advanced.snapshot.activities.map((m) => m.key)).toEqual(["b-2", "d-2"])
  expect(readOutbox(advanced).state.queues.billing.map((m) => m.id)).toEqual(["b-2", "b-3"])
})

it("swaps a single absolute deadline in one step, then cascades through tied expirations", () => {
  const sent = outbox("Advance", "Deliver:billing", "Deliver:deploy")
  expect(readOutbox(sent).state.receipts.map((r) => r.expiresAtMs)).toEqual([12000, 20000, 20000])
  expect(sent.snapshot.timers).toMatchObject([{ key: "r-0@12000", deadline: 12000 }])
  const urgent = stepKeyedPatterns(sent, "AddUrgent")
  expect(urgent.snapshot.seq).toBe(sent.snapshot.seq + 1)
  expect(readOutbox(urgent).changes.map(({ _tag, key }) => [_tag, key])).toEqual([
    ["Removed", "r-0@12000"],
    ["Added", "urgent-1@9000"],
  ])
  const later = stepKeyedPatterns(urgent, "Advance")
  expect(readOutbox(later).now).toBe(10000)
  expect(later.snapshot.timers).toMatchObject([{ key: "r-0@12000", deadline: 12000 }])
  expect(later.snapshot.timers[0]?.ref).not.toBe(sent.snapshot.timers[0]?.ref)
  const due = stepKeyedPatterns(later, "Next")
  expect(due.snapshot.timers).toMatchObject([{ key: "r-b-1@20000" }])
  const last = stepKeyedPatterns(due, "Next")
  expect(readOutbox(last).state.retired).toEqual(["urgent-1", "r-0", "r-b-1", "r-d-1"])
  expect(last.snapshot.timers).toEqual([])
  expect(readOutbox(last).now).toBe(20000)
})

it("loads the hub without example identities and indexes each instrument at its own section", async () => {
  const { catalog, loader } = createBrowserCatalog()
  const id = "multiplicity/dynamic-families"
  const route = Option.getOrThrow(SiteRoute.parse("/docs/" + id))
  await loader(route)!()
  const lesson = catalog.getLesson(id)!
  expect(lesson).toMatchObject({ pageLayout: "hub", beats: [], exercises: [] })
  expect(lesson.proseSections).toHaveLength(7)
  expect(catalog.sourceIdentities).toEqual({})
  const page = { ...catalog, lessons: [lesson], playgroundExamples: [] }
  const { summary, full } = generateLlmsTxt(page)
  const { records } = buildSearchIndex(page)
  const sections = lesson.proseSections.flatMap((section) =>
    section.blocks.flatMap((block) => {
      if (block._tag !== "Explorable") return []
      const href = "/docs/" + id + "#" + section.id
      const record = records.find((entry) => entry.href === href)
      for (const text of [block.title, block.outcome]) {
        expect(record?.body).toContain(text)
        expect(summary).toContain(text)
        expect(full).toContain(text)
      }
      return [section.id]
    }),
  )
  expect(sections).toEqual(["how-reconciliation-runs", "choosing-keys-in-real-systems"])
})

it("keeps both instruments in a dedicated lazy chunk outside the other composition lessons", async () => {
  const files = await bundleBrowser({ site: join(import.meta.dirname, "../dist/client/entry.js") })
  const containing = (text: string) =>
    [...files].filter(([, code]) => code.includes(text)).map(([name]) => name)
  const chunks = containing("rosterLab")
  expect(chunks).toEqual([expect.stringMatching(/^chunks\/dynamicFamilies-/u)])
  for (const marker of [
    "keyedPatterns",
    "Invoice #401",
    "Not captured until BatchSyncing reenters",
    ".df-patterns",
  ])
    expect(containing(marker)).toEqual(chunks)
  const name = chunks[0]!.split("/")[1]!
  const loading = containing(name)
  expect(loading).toHaveLength(1)
  expect(files.get(loading[0]!)!.split(name)[0]).toMatch(/import\([^)]*$/u)
  expect(files.get(chunks[0]!)!).not.toContain("WatchDocument")
})
