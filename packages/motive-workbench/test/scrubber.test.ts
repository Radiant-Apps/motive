// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest"
import {
  Namespace,
  Rules,
  Simulator,
  State,
  Statechart,
  StatechartEngine,
  States,
  Timer,
} from "@radiantops/motive"
import { Command, ReadModel } from "@radiantops/motive-ui"
import { DateTime, Effect, Result, Schema, Struct } from "effect"
import { HtmlHydrate, HtmlServer } from "effect/ui/html"
import { borrows, regular, write } from "../../motive/test/early-cancel.js"
import {
  advanceFork,
  compareFork,
  createForkSession,
  idleScrub,
  lagBadge,
  makeForkBridge,
  resetFork,
  type ScrubDraft,
  scrubFrame,
  sendToFork,
  type Timeline,
  timelineKey,
  TimeTravelScrubber,
} from "../src/Scrubber.js"

const Start = Schema.TaggedStruct("Start", { owner: Schema.NonEmptyString })
const Cancel = Schema.TaggedStruct("Cancel", { reason: Schema.NonEmptyString })
const Tick = Schema.TaggedStruct("Tick", {})
const Rename = Schema.TaggedStruct("Rename", { owner: Schema.NonEmptyString })
const Draft = Namespace.make("Draft", [Rename])
const Deadline = Timer.relative("Deadline")
const rules = Rules.of<typeof Job>()
class Job extends State.Compound<Job>()("Job") {
  static states = States.make(() => [Idle, Running, Cancelled, Expired])
}
class Idle extends State.Atomic<Idle>()("Idle") {
  static rules = rules(this, ({ on }) => [on(Start, Running, ({ event }) => ({ owner: event.owner }))])
}
class Running extends State.Atomic<Running>()("Running", { owner: Schema.NonEmptyString }) {
  static rules = rules(this, ({ on, arm }) => [
    arm(Deadline),
    on(Deadline.Done, Expired),
    on(Tick),
    on(Draft.Rename).update(Running, ({ event }) => ({ owner: event.owner })),
    on(Cancel, Cancelled, ({ event }) => ({ reason: event.reason })),
  ])
}
class Cancelled extends State.Atomic<Cancelled>()("Cancelled", { reason: Schema.NonEmptyString }) {}
class Expired extends State.Done<Expired>()("Expired") {}
const chart = Statechart.make(Job, { accepts: [Start, Cancel, Tick, Draft.Rename] })
const timers = { Deadline: 1000 }
const cancel = { tag: "Cancel", fields: { reason: "try a different route" } }
const running = Effect.gen(function* () {
  const initial = yield* Simulator.make(chart, { timers })
  return Result.getOrThrow(initial.send(Start.make({ owner: "Ada" })))
})

it.effect("forks the exact pinned row while the subject continues committing, and isolates Cancel", () =>
  Effect.gen(function* () {
    yield* chart.register({ timers: { Deadline: () => 1000 } })
    const live = (yield* chart.client)(Statechart.id("job-32"))
    yield* live.start()
    yield* live.send.Start({ owner: "Ada" })
    const base = yield* live.snapshot
    expect(base.seq).toBe(2)
    const original = yield* live.timeline()
    const session = yield* createForkSession({
      chart,
      baseSeq: base.seq,
      snapshot: base,
      timers,
      label: "Cancellation",
    })
    // This assertion specifically fails if the fork starts a fresh chart.
    expect(session.forkSeq).toBe(base.seq)
    expect(session.trace).toEqual([])
    expect(session.activeStates).toEqual(["", "Running"])
    expect(session.derivedFrom).toEqual({ chartName: "Job", instanceId: "job-32", baseSeq: 2 })
    yield* live.send.Tick()
    yield* live.send.Draft.Rename({ owner: "Sam" })
    const head = yield* live.snapshot
    expect(head.seq).toBe(4)
    expect(session.forkSeq).toBe(2)
    const result = yield* sendToFork(session, { ...cancel, live: head })
    expect(result.session.toForkBranchState()).toMatchObject({
      label: "Cancellation",
      branchId: session.branchId,
      baseSeq: 2,
      forkSeq: 3,
      lastEventTag: "Cancel",
      lastOutcome: "Handled",
      activeStates: ["", "Cancelled"],
    })
    expect(result.session.microsteps).toHaveLength(1)
    expect(result.comparison).toMatchObject({
      liveOnly: ["Running"],
      forkOnly: ["Cancelled"],
      entered: ["Cancelled"],
      live: { seq: 4 },
      fork: { seq: 3 },
      lastOutcome: "Handled",
      statusChanged: false,
    })
    expect(result.comparison.facetDiffs.map(({ kind, owner }) => [kind, owner])).toEqual([
      ["Removed", "Running"],
      ["Added", "Cancelled"],
    ])
    expect(session.facets.Running).toMatchObject({ owner: "Ada" })
    expect(session.trace).toHaveLength(0)
    expect(Object.isFrozen(result.session)).toBe(true)
    expect((yield* live.snapshot).configuration).toEqual(["", "Running"])
    expect((yield* live.snapshot).seq).toBe(4)
    const records = (yield* live.timeline()).entries
    expect(records.slice(0, 2)).toEqual(original.entries)
    expect(records.map((row) => row.event)).not.toContainEqual(expect.objectContaining({ _tag: "Cancel" }))
    expect(resetFork(result.session).simulator).toBe(session.simulator)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect(
  "uses qualified addresses, validates payloads and distinguishes refusal from malformed input",
  () =>
    Effect.gen(function* () {
      const { snapshot } = yield* running
      const session = yield* createForkSession({ chart, baseSeq: snapshot.seq, snapshot, timers })
      const rename = yield* sendToFork(session, { tag: "Draft/Rename", fields: { owner: "Lee" } })
      expect(rename.session.facets.Running).toMatchObject({ owner: "Lee" })
      expect(rename.comparison.facetDiffs).toMatchObject([{ kind: "Changed", owner: "Running" }])
      expect(
        (yield* Effect.flip(sendToFork(session, { tag: "Rename", fields: { owner: "Lee" } })))._tag,
      ).toBe("ForkEventUnknownError")
      for (const fields of [
        {},
        { reason: "" },
        { reason: 7 },
        { reason: "ok", extra: 1 },
        { _tag: "Tick", reason: "ok" },
      ])
        expect((yield* Effect.flip(sendToFork(session, { ...cancel, fields })))._tag).toBe(
          "ForkDispatchError",
        )
      expect((yield* Effect.flip(sendToFork(session, { ...cancel, branchId: "old" })))._tag).toBe(
        "ForkNotFoundError",
      )
      const refused = yield* sendToFork(session, { tag: "Start", fields: { owner: "Lee" } })
      expect(refused.comparison.lastOutcome).toBe("Refused")
      expect(refused.session.forkSeq).toBe(2)
      for (const baseSeq of [1, NaN, Infinity, 0, -1, 2.5]) {
        const error = yield* Effect.flip(createForkSession({ chart, snapshot, baseSeq, timers }))
        expect(error._tag).toBe("ForkCreationError")
        expect(error.baseSeq).toBe(Number.isFinite(baseSeq) ? baseSeq : null)
      }
      expect(session.trace).toEqual([])
    }),
)

it.effect("refuses an event for a fork of a machine that ended before it was given its Resources", () =>
  Effect.gen(function* () {
    yield* regular.register(write, borrows)
    const engine = yield* StatechartEngine.StatechartEngine
    const snapshot = yield* engine.interrupt(regular.name, "one")
    const session = yield* createForkSession({ chart: regular, snapshot, baseSeq: snapshot.seq })
    const sent = yield* sendToFork(session, { tag: "Rest", fields: {} })
    expect(sent.session.toForkBranchState()).toMatchObject({
      status: "Interrupted",
      forkSeq: snapshot.seq,
      lastEventTag: "Rest",
      lastOutcome: "Refused",
    })
    expect(sent.comparison).toMatchObject({ statusChanged: false, entered: [] })
    expect((yield* advanceFork(sent.session, 1000)).status).toBe("Interrupted")
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("restarts full virtual durations, resets trace and leaves the base timer alone", () =>
  Effect.gen(function* () {
    const initial = yield* running
    const { snapshot } = Result.getOrThrow(initial.advance(900))
    const fork = yield* createForkSession({
      chart,
      snapshot,
      baseSeq: 2,
      startAt: DateTime.makeUnsafe(5000),
      timers,
    })
    const later = yield* advanceFork(fork, 999)
    expect(later.status).toBe("Running")
    const ended = yield* advanceFork(later, 1)
    expect(ended.status).toBe("Done")
    expect(ended.activeStates).toEqual(["", "Expired"])
    expect(Result.getOrThrow(compareFork(ended, snapshot)).statusChanged).toBe(true)
    expect(snapshot._tag).toBe("Running")
    expect(Result.getOrThrow(initial.advance(1000)).snapshot._tag).toBe("Done")
    const restored = resetFork(ended)
    expect(restored.trace).toEqual([])
    expect(restored.forkSeq).toBe(2)
    expect(DateTime.toEpochMillis(restored.simulator.now)).toBe(5000)
  }),
)

it.effect("requires the complete target even when named charts use the same rules", () =>
  Effect.gen(function* () {
    const other = Statechart.named(chart, "OtherJob")
    yield* chart.register({ timers: { Deadline: () => 1000 } })
    const subject = (yield* chart.client)(Statechart.id("shared"))
    yield* subject.start()
    const [entry] = (yield* subject.timeline()).entries
    if (!entry) return expect.fail("Missing birth")
    const { snapshot } = yield* Simulator.make(other, { timers, name: subject.id })
    const opaque = {
      ...entry,
      seq: 1,
      provenance: { _tag: "ExternalAdmission" as const, admissionId: "opaque" },
    }
    for (const row of [
      { ...opaque, instanceId: subject.id },
      { ...opaque, chartName: other.name },
      { ...opaque, chartName: chart.name, instanceId: subject.id },
    ]) {
      const bridge = yield* makeForkBridge({
        chart: other,
        timers,
        snapshotAt: () => row,
        live: () => snapshot,
      })
      expect((yield* Effect.flip(bridge.open(1))).message).toContain("name the live chart and instance")
      expect(yield* bridge.current).toBeNull()
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("refuses a lost single timer even after it left the live head", () =>
  Effect.gen(function* () {
    yield* chart.register({ timers: { Deadline: () => 1000 } })
    const subject = (yield* chart.client)(Statechart.id("job"))
    yield* subject.start()
    yield* subject.send.Start({ owner: "Ada" })
    yield* subject.send.Cancel(cancel.fields)
    const head = yield* subject.snapshot
    const [, entry] = (yield* subject.timeline()).entries
    if (!entry) return expect.fail("Missing start")
    const row = ReadModel.inspectStepRow({ chartName: chart.name, instanceId: subject.id }, entry)
    const bridge = yield* makeForkBridge({
      chart,
      timers,
      live: () => head,
      snapshotAt: () => ({ ...row, snapshot: { ...row.snapshot, timers: [] } }),
    })
    expect((yield* Effect.flip(bridge.open(2))).message).toContain("timer evidence")
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect("forks the oldest encoded step with its classes, keyed timers and original fields", () =>
  Effect.gen(function* () {
    const Reminders = Timer.relative("Reminder").each("Reminders")
    class Tracking extends State.Atomic<Tracking>()("Tracking", { total: Schema.FiniteFromString }) {
      static rules = Rules.of<typeof Tracking>()(this, ({ arm, on }) => [
        arm(Reminders, ({ state }) => (state.total > 43 ? [] : ["", "a/b"])),
        on(Reminders.MemberDone),
        on(Tick).update(Tracking, ({ state }) => ({ total: state.total + 1 })),
      ])
    }
    const tracking = Statechart.make(Tracking, {
      accepts: [Tick],
      input: Schema.FiniteFromString,
      init: ({ input }) => [new Tracking({ total: input })],
    })
    yield* tracking.register({ timers: { Reminder: () => 1000 } })
    const live = (yield* tracking.client)(Statechart.id("tracking"))
    yield* live.start(41)
    yield* live.send.Tick()
    yield* live.send.Tick()
    const head = yield* live.snapshot
    const [birth] = (yield* live.timeline()).entries
    if (!birth) return expect.fail("Missing birth")
    const first = ReadModel.inspectStepRow({ chartName: tracking.name, instanceId: live.id }, birth)
    expect(first.snapshot.facets).toEqual({ "": { _tag: "Tracking", total: "41" } })
    let retained = first
    const bridge = yield* makeForkBridge({
      chart: tracking,
      timers: { Reminder: 1000 },
      snapshotAt: () => retained,
      live: () => head,
    })
    yield* bridge.open(1)
    const branch = yield* bridge.current
    if (!branch) return expect.fail("Missing fork")
    expect(branch.snapshot.states[0]).toBeInstanceOf(Tracking)
    expect(branch.facets[""]).toMatchObject({ total: 41 })
    expect(branch.snapshot.timers.map((timer) => timer.key)).toEqual(["", "a/b"])
    expect((yield* advanceFork(branch, 1000)).snapshot.timers.map((timer) => timer.status)).toEqual([
      "Settled",
      "Settled",
    ])
    const sent = yield* bridge.send(branch.branchId, { tag: "Tick", fields: {} })
    expect(sent.session.facets[""]).toMatchObject({ total: 42 })
    expect(head.states[0]).toMatchObject({ total: 43 })
    expect((yield* live.snapshot).seq).toBe(3)
    const saved = first.snapshot
    const {
      snapshot: { timers },
      schedule,
    } = Result.getOrThrow(ReadModel.projectSelectedMacrostep(first, ReadModel.projectStatechart(tracking)))
    for (const row of [
      { ...first, instanceId: "other" },
      { ...first, rules: null },
      { ...first, snapshot: { ...saved, seq: 2 } },
      { ...first, snapshot: { ...saved, history: ["old"] } },
      { ...first, snapshot: { ...saved, facets: { "": { _tag: "Tracking", total: "bad" } } } },
      { ...first, snapshot: { ...saved, timers: [] } },
      { ...first, snapshot: { ...saved, timers: timers.slice(1) } },
      { ...first, snapshot: { ...saved, timers: timers.map((t) => ({ ...t, deadline: 200 })) } },
      { ...first, schedule: new ReadModel.ScheduleFact(Struct.assign(schedule, { armed: [] })) },
      { ...first, plan: [] },
      {
        ...first,
        schedule: new ReadModel.ScheduleFact(
          Struct.assign(schedule, { canceledTimerKeys: [timers[0]!.ref] }),
        ),
      },
      { ...first, snapshot: { ...saved, timers: [...timers, timers[0]] } },
      { ...first, snapshot: { ...saved, timers: timers.map((timer) => ({ ...timer, ref: "invalid" })) } },
    ]) {
      retained = row
      const failure = yield* Effect.flip(bridge.open(1))
      expect(failure._tag).toBe("ForkCreationError")
      expect(failure.message).toBe(failure.reason)
      expect(yield* bridge.current).toBe(sent.session)
    }
    expect((yield* Effect.flip(bridge.open(1))).reason).toContain("InvalidOccurrenceRef")
    yield* live.send.Tick()
    const empty = yield* live.snapshot
    expect(empty.timers).toEqual([])
    const later = yield* makeForkBridge({ ...bridge.source, live: () => empty })
    retained = { ...first, snapshot: { ...saved, timers: [] } }
    expect((yield* Effect.flip(later.open(1))).reason).toContain("timer evidence")
    retained = ReadModel.inspectStepRow(
      { chartName: tracking.name, instanceId: live.id },
      (yield* live.timeline()).entries[3]!,
    )
    yield* later.open(4)
    expect((yield* later.current)?.snapshot.timers).toEqual([])
  }).pipe(Effect.provide(StatechartEngine.layerMemoryWith({ trace: true }))),
)

it.effect(
  "refuses stale branch identities on close and send, including a replaced branch at the same sequence",
  () =>
    Effect.gen(function* () {
      const { snapshot } = yield* running
      const bridge = yield* makeForkBridge({
        chart,
        timers,
        live: () => snapshot,
        snapshotAt: (seq) => (seq === 2 ? snapshot : undefined),
      })
      expect((yield* Effect.flip(bridge.open(1)))._tag).toBe("ForkCreationError")
      yield* bridge.open(2)
      const first = yield* bridge.current
      if (!first) return expect.fail("first branch missing")
      yield* bridge.open(2)
      const second = yield* bridge.current
      if (!second) return expect.fail("replacement missing")
      expect((yield* Effect.flip(bridge.send(first.branchId, cancel)))._tag).toBe("ForkNotFoundError")
      expect((yield* Effect.flip(bridge.close(first.branchId)))._tag).toBe("ForkNotFoundError")
      expect((yield* bridge.current)?.forkSeq).toBe(2)
      expect((yield* bridge.send(second.branchId, cancel)).session.forkSeq).toBe(3)
      yield* bridge.close(second.branchId)
      expect(yield* bridge.current).toBeNull()
    }),
)

const timeline: Timeline = {
  retainedStartSeq: 10,
  liveHeadSeq: 110,
  selectedSeq: 60,
  pinned: true,
  availability: "Ready",
}
const press = { pointerId: 7, x: 303, left: 100, width: 400 }
const down = scrubFrame(timeline, idleScrub, { _tag: "Press", ...press }).draft
const move = (draft: ScrubDraft, x: number, pointerId = 7) =>
  scrubFrame(timeline, draft, { _tag: "Move", pointerId, x })
it("holds a 6 px slop, preserves the exact grab offset and clamps against retention", () => {
  expect(move(down, 308.99).draft).toBe(down)
  expect(scrubFrame(timeline, down, { _tag: "Release", pointerId: 7, x: 308.99 }).command).toEqual(
    new Command.ReleaseMacrostep({ seq: 60 }),
  )
  const seek = scrubFrame(timeline, idleScrub, { _tag: "Press", ...press, x: 200 })
  expect(scrubFrame(timeline, seek.draft, { _tag: "Release", pointerId: 7, x: 200 }).command).toEqual(
    new Command.ReleaseMacrostep({ seq: 35 }),
  )
  expect(move(down, 315, 3).draft).toBe(down)
  const drag = move(down, 309)
  expect(drag.draft.fraction).toBeCloseTo(206 / 400)
  expect(drag.command).toEqual(new Command.PreviewMacrostep({ seq: 62 }))
  expect(move(drag.draft, 310).command).toBeUndefined()
  expect(move(drag.draft, 310).draft.fraction).toBeCloseTo(207 / 400)
  expect(move(drag.draft, 0).draft.seq).toBe(10)
  expect(move(drag.draft, 800).draft.seq).toBe(110)
  const cancelled = scrubFrame(timeline, drag.draft, { _tag: "Cancel", pointerId: 7 })
  expect(cancelled.command).toEqual(new Command.SelectMacrostep({ seq: 60 }))
  expect(scrubFrame(timeline, cancelled.draft, { _tag: "Cancel", pointerId: 7 }).command).toBeUndefined()
})
it("releases a confirmed preview even when the next props are a return to live", () => {
  const preview = move(down, 309).draft
  const pinned = { ...timeline, selectedSeq: 62 }
  const released = scrubFrame(pinned, preview, { _tag: "Release", pointerId: 7, x: 309 })
  expect(released.command).toEqual(new Command.ReleaseMacrostep({ seq: 62 }))
  expect(released.draft).toBe(idleScrub)
  const live = { ...timeline, pinned: false, selectedSeq: timeline.liveHeadSeq }
  expect(scrubFrame(live, released.draft, { _tag: "Confirm" }).draft).toBe(idleScrub)
})
it("keeps the draft through stale props, releasing the live edge exactly once", () => {
  const end = scrubFrame(timeline, move(down, 400).draft, { _tag: "Release", pointerId: 7, x: 510 })
  expect(end.command).toEqual(new Command.ReleaseMacrostep({ seq: 110 }))
  expect(scrubFrame(timeline, end.draft, { _tag: "Cancel", pointerId: 7 }).draft).toBe(end.draft)
  expect(scrubFrame(timeline, end.draft, { _tag: "Confirm" }).draft).toBe(end.draft)
  expect(
    scrubFrame({ ...timeline, pinned: false, selectedSeq: 111, liveHeadSeq: 111 }, end.draft, {
      _tag: "Confirm",
    }).draft,
  ).toBe(idleScrub)
  expect(lagBadge({ ...timeline, liveHeadSeq: 61 })).toBe("1 step back")
  expect(lagBadge({ ...timeline, liveHeadSeq: 111 })).toBe("51 steps back")
  expect(
    ["j", "ArrowDown", "k", "ArrowUp", "Home", "End", "Enter"].map((key) => timelineKey(key, 60)?._tag),
  ).toEqual([
    "SelectNextMacrostep",
    "SelectNextMacrostep",
    "SelectPreviousMacrostep",
    "SelectPreviousMacrostep",
    "SelectRetainedStart",
    "ReturnToLive",
    "SelectMacrostep",
  ])
})
it("keeps scrub computation under a 4 ms p95 over 1,000 simulated 120 Hz frames", () => {
  const samples: number[] = []
  let draft = down
  let previews = 0
  for (let frame = 0; frame < 1000; frame++) {
    const t = frame / 120
    const x = 303 + 195 * Math.sin(t * 2 * Math.PI)
    const before = performance.now()
    const result = move(draft, x)
    draft = result.draft
    samples.push(performance.now() - before)
    if (result.command) previews++
  }
  samples.sort((a, b) => a - b)
  const p95 = samples[949] ?? Infinity
  console.info(`Scrubber p95 ${p95.toFixed(6)} ms (1,000 frames at 120 Hz)`)
  expect(previews).toBeGreaterThan(700)
  expect(p95).toBeLessThanOrEqual(4)
})

const frame = Effect.promise(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
it.effect(
  "adopts the real track, captures the pointer, coalesces a move burst and ignores late capture loss",
  () =>
    Effect.gen(function* () {
      const history: Command.WorkbenchCommand[] = []
      const props = {
        ...timeline,
        onForkAtStep: () => expect.fail("Cannot fork an unconfirmed release"),
        onCommand: (c: Command.WorkbenchCommand) => history.push(c),
      }
      const page = yield* HtmlServer.renderToHtml(TimeTravelScrubber, props)
      expect(page.failures).toEqual([])
      const host = document.createElement("main")
      document.body.append(host)
      yield* Effect.addFinalizer(() => Effect.sync(() => host.remove()))
      host.innerHTML = page.html
      const mounted = yield* HtmlHydrate.hydrateEffect(TimeTravelScrubber, props, host, page.state)
      yield* mounted.adopted
      const track = host.querySelector<HTMLElement>('[role="slider"]')
      if (!track) return expect.fail("no slider")
      track.getBoundingClientRect = () => new DOMRect(100, 0, 400, 28)
      const captured: number[] = []
      track.setPointerCapture = (id) => {
        captured.push(id)
      }
      const pointer = (name: string, x: number) =>
        track.dispatchEvent(
          new PointerEvent(name, {
            clientX: x,
            clientY: 15,
            pointerId: 7,
            button: 0,
            bubbles: true,
            cancelable: true,
            pointerType: "mouse",
          }),
        )
      pointer("pointerdown", 303)
      yield* frame
      expect(captured).toEqual([7])
      for (let x = 310; x <= 400; x++) pointer("pointermove", x)
      yield* frame
      yield* frame
      expect(history).toEqual([new Command.PreviewMacrostep({ seq: 84 })])
      pointer("pointerup", 503)
      pointer("lostpointercapture", 503)
      yield* frame
      expect(history).toEqual([
        new Command.PreviewMacrostep({ seq: 84 }),
        new Command.ReleaseMacrostep({ seq: 110 }),
      ])
      expect(track.getAttribute("aria-valuenow")).toBe("110")
      expect(host.querySelector(".mw-badge")?.textContent).toBe("PREVIEW")
      expect(host.querySelector<HTMLButtonElement>(".mw-fork-here")?.disabled).toBe(true)
    }),
)
