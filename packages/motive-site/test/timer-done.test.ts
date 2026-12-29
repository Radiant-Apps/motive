import { Rules, Simulator, State, Statechart, States, issues } from "@radiantops/motive"
import { analyzeChartStyleSource } from "@radiantops/motive-lint"
import { Effect, Result } from "effect"
import { expect, it } from "vitest"
import { createSiteCatalog } from "../src/data/catalog.js"
import {
  charts,
  describeTimerDone,
  modes,
  startTimerDone,
  stepTimerDone,
  Timeout,
} from "../src/demos/timerDone/model.js"
import { generateLlmsTxt } from "../src/llms/generate.js"
import { buildSearchIndex } from "../src/search/index.js"

it.each(modes)("spends exactly one occurrence in %s and fences a late delivery", (mode) => {
  expect(issues(charts[mode])).toEqual([])
  const initial = startTimerDone()
  expect(stepTimerDone(initial, mode, "Replay")).toBe(initial)
  const boot = describeTimerDone(initial[mode], mode)
  expect(boot).toMatchObject({
    path: "Session → Waiting",
    seq: 1,
    waitingEntries: 1,
    clock: 0,
    live: { revision: 1, deadline: 1000 },
    last: { op: "make" },
  })
  expect(boot.retired).toBeUndefined()
  const advanced = stepTimerDone(initial, mode, "Advance")
  const fired = describeTimerDone(advanced[mode], mode)
  expect(fired).toMatchObject({
    path: mode === "transition" ? "Session → Expired" : "Session → Waiting",
    seq: 2,
    waitingEntries: 1,
    clock: 1000,
    retired: { ref: boot.live!.ref },
    last: { op: "advance", outcome: "Step" },
  })
  expect(fired.event).toBe(mode === "silent" ? undefined : "{ value: undefined }")
  expect(fired.firedAt).toBe(1000)
  expect(advanced[mode].snapshot.timers).toHaveLength(mode === "heartbeat" ? 1 : 0)

  const replay = stepTimerDone(advanced, mode, "Replay")
  expect(replay[mode].snapshot).toBe(advanced[mode].snapshot)
  expect(replay[mode].trace.at(-1)).toMatchObject({
    op: "fireTimer",
    outcome: "Stale",
    reason: mode === "heartbeat" ? "Superseded" : "NotArmed",
  })
})

it("keeps the retired ref across a quiet advance after a silent spend", () => {
  const initial = startTimerDone()
  const fired = stepTimerDone(initial, "silent", "Advance")
  const quiet = stepTimerDone(fired, "silent", "Advance")
  expect(describeTimerDone(quiet.silent, "silent")).toMatchObject({
    clock: 2000,
    firedAt: 1000,
    seq: 2,
    retired: { ref: initial.silent.snapshot.timers[0]!.ref },
    last: { outcome: "Noop" },
  })
  expect(stepTimerDone(quiet, "silent", "Replay").silent.trace.at(-1)).toMatchObject({
    outcome: "Stale",
    reason: "NotArmed",
  })
})

it("rearms after each heartbeat without re-entering Waiting or losing a deadline to replay", () => {
  const first = stepTimerDone(startTimerDone(), "heartbeat", "Advance")
  const fired = describeTimerDone(first.heartbeat, "heartbeat")
  expect(fired).toMatchObject({ beats: 1, live: { revision: 2, deadline: 2000 } })
  expect(fired.live!.ref).not.toBe(fired.retired!.ref)
  const replay = stepTimerDone(first, "heartbeat", "Replay")
  const second = stepTimerDone(replay, "heartbeat", "Advance")
  expect(describeTimerDone(second.heartbeat, "heartbeat")).toMatchObject({
    seq: 3,
    beats: 2,
    waitingEntries: 1,
    firedAt: 2000,
    retired: { ref: fired.live!.ref },
    live: { revision: 3, deadline: 3000 },
  })
  expect(stepTimerDone(second, "heartbeat", "Replay").heartbeat.snapshot).toBe(second.heartbeat.snapshot)
})

it("bounds an immediate heartbeat in one advance", () => {
  const run = Effect.runSync(Simulator.make(charts.heartbeat, { timers: { Timeout: 0 } }))
  expect(Result.getFailure(run.advance(0))).toMatchObject({ value: { _tag: "CascadeLimitExceeded" } })
  expect(run.snapshot.seq).toBe(1)
})

it("requires total coverage even for a predicate that always returns true", () => {
  const rules = Rules.of<typeof Waiting>()
  class Waiting extends State.Atomic<Waiting>()("Waiting") {
    static rules = rules(this, ({ arm, on }) => [arm(Timeout), on(Timeout.Done).when(() => true)])
  }
  // @ts-expect-error WorkOutcomeNeedsHandler
  expect(() => Statechart.make(Waiting)).toThrow("WorkOutcomeNeedsHandler")
})

it("reports both missing coverage and an impossible sibling listener", () => {
  const rules = Rules.of<typeof Session>()
  class Session extends State.Compound<Session>()("Session") {
    static states = States.make(() => [Request, Monitor])
  }
  class Request extends State.Atomic<Request>()("Request") {
    static rules = rules(this, ({ arm }) => [arm(Timeout)])
  }
  class Monitor extends State.Atomic<Monitor>()("Monitor") {
    static rules = rules(this, ({ on }) => [on(Timeout.Done)])
  }
  // @ts-expect-error An exclusive sibling cannot cover Request's timer.
  expect(() => Statechart.make(Session)).toThrow(
    expect.objectContaining({
      context: expect.arrayContaining([
        expect.objectContaining({ _tag: "ListenerCannotBeActive", path: "Monitor" }),
        expect.objectContaining({ _tag: "WorkOutcomeNeedsHandler", path: "Request" }),
      ]),
    }),
  )
})

it("allows a parallel peer to handle Done but rejects a restart from that peer", () => {
  const rules = Rules.of<typeof Session>()
  class Session extends State.Parallel<Session>()("Session") {
    static states = States.make(() => [Request, Monitor])
  }
  class Request extends State.Atomic<Request>()("Request") {
    static rules = rules(this, ({ arm }) => [arm(Timeout)])
  }
  class Monitor extends State.Atomic<Monitor>()("Monitor") {
    static rules = rules(this, ({ on }) => [on(Timeout.Done)])
  }
  expect(issues(Statechart.make(Session))).toEqual([])

  const invalid = Rules.of<typeof Live>()
  class Live extends State.Parallel<Live>()("Live") {
    static states = States.make(() => [Owner, Peer])
  }
  class Owner extends State.Atomic<Owner>()("Owner") {
    static rules = invalid(this, ({ arm }) => [arm(Timeout)])
  }
  class Peer extends State.Atomic<Peer>()("Peer") {
    static rules = invalid(this, ({ on }) => [on(Timeout.Done).restart(Timeout)])
  }
  expect(() => Statechart.make(Live)).toThrow("ActionRequiresAncestorMount")
})

it("publishes the live comparison and diagnostics in the reference, search and llms.txt", () => {
  const catalog = createSiteCatalog()
  const lesson = catalog.getLesson("time/timer-done")!
  expect(lesson).toMatchObject({ pageLayout: "reference", beats: [], exercises: [] })
  const blocks = lesson.proseSections.flatMap((section) => section.blocks)
  const labs = blocks.filter((b) => b._tag === "Explorable")
  expect(labs).toHaveLength(1)
  expect(lesson.proseSections[0]!.blocks.map((block) => block._tag)).toEqual([
    "Paragraph",
    "Explorable",
    "Paragraph",
  ])
  const code = blocks.filter((b) => b._tag === "Code")
  expect(code).toHaveLength(3)
  for (const block of code) expect(analyzeChartStyleSource(block.filename!, block.code)).toEqual([])
  const prose = JSON.stringify(lesson.proseSections, (key, value) => (key === "code" ? undefined : value))
  expect(prose.replace(/`[^`]*`/gu, "")).not.toMatch(/\bstatecharts?\b/iu)
  expect(prose).not.toContain("\u2014")
  const index = buildSearchIndex(catalog).records
  const full = generateLlmsTxt(catalog).full
  const outcome = labs[0]!.outcome
  expect(index.find((r) => r.href === "/docs/time/timer-done#event-contract")?.body).toContain(outcome)
  expect(full).toContain(outcome)
  const record = index.find((r) => r.id === lesson.id)!
  for (const diagnostic of lesson.diagnostics) {
    expect(record.diagnostics).toContain(diagnostic)
    expect(full).toContain(diagnostic)
  }
})
