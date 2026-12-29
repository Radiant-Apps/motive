import { expect, it } from "@effect/vitest"
import { type Frame, Selection, Simulator, Statechart, StatechartEngine } from "@radiantops/motive"
import { Cause, Deferred, Effect, Option, Queue, Result } from "effect"
import { TestClock } from "effect/testing"
import { Command, Layout, ReadModel, WorkbenchChart as W, WorkbenchFact as Fact } from "../src/index.js"

const root = W.chart.select()
const data = (snapshot: Frame) => Option.getOrThrow(Selection.option(root, snapshot)).state
const ready = W.chart.at(W.Ready)
const resolved = W.chart.at(W.Resolved)
const waiting = W.chart.at(W.PlaybackWaiting)
const following = W.chart.at(W.FollowingHead)
const timers = { PlaybackCadence: W.PLAYBACK_CADENCE_MILLIS }
const head = new Fact.CoherentHeadResolved({ seq: 12, retainedStartSeq: 9 })
const retainedWindow = { fromSeq: 9, toSeq: 12 }

// Each invocation owns its reply and an observable interruption barrier.
// A reply to one request can never accidentally satisfy another request.
interface Read {
  readonly site: "manual" | "scrub" | "playback"
  readonly pendingSeq: number
  readonly interrupted: Deferred.Deferred<void>
  readonly reply: Deferred.Deferred<typeof Fact.ResolveWindowSuccess.Type, Fact.RowResolutionError>
}

const open = Effect.gen(function* () {
  const reads = yield* Queue.unbounded<Read>()
  const read = (site: Read["site"]) =>
    W.ResolveWindow.of(({ input }) =>
      Effect.gen(function* () {
        const reply = yield* Deferred.make<typeof Fact.ResolveWindowSuccess.Type, Fact.RowResolutionError>()
        const interrupted = yield* Deferred.make<void>()
        yield* Queue.offer(reads, { site, pendingSeq: input.pendingSeq, reply, interrupted })
        return yield* Deferred.await(reply).pipe(
          Effect.onInterrupt(() => Effect.asVoid(Deferred.succeed(interrupted, undefined))),
        )
      }),
    )
  const catchUps = yield* Queue.unbounded<Deferred.Deferred<void, W.CatchUpFailed>>()
  yield* W.chart.register({
    activities: {
      CatchUp: () =>
        Effect.gen(function* () {
          const gate = yield* Deferred.make<void, W.CatchUpFailed>()
          yield* Queue.offer(catchUps, gate)
          yield* Deferred.await(gate)
          return {}
        }),
      ResolveWindow: read("manual"),
      ResolveScrubWindow: read("scrub"),
      ResolvePlaybackWindow: read("playback"),
    },
    timers: { PlaybackCadence: () => W.PLAYBACK_CADENCE_MILLIS },
  })
  const client = (yield* W.chart.client)(Statechart.id("inspector"))
  yield* client.start()
  const catchUp = Queue.take(catchUps)
  const next = Queue.take(reads)
  const confirm = Effect.gen(function* () {
    yield* Deferred.succeed(yield* catchUp, undefined)
    yield* client.awaitPresent(ready)
  })
  const pin = Effect.fnUntraced(function* (seq: number) {
    yield* client.send.SelectMacrostep({ seq })
    const pending = yield* next
    yield* Deferred.succeed(pending.reply, retainedWindow)
    yield* client.awaitPresent(resolved)
  })
  return { client, next, pin, catchUp, confirm }
})

const online = Effect.gen(function* () {
  const controls = yield* open
  yield* controls.client.send.CoherentHeadResolved({
    seq: head.seq,
    retainedStartSeq: head.retainedStartSeq,
  })
  yield* controls.confirm
  return controls
})

it.effect("counts a second Previous from the pending row and interrupts the first reader", () =>
  Effect.gen(function* () {
    const { client, pin, next } = yield* online
    yield* pin(12)
    expect((yield* client.send.SelectPreviousMacrostep())._tag).toBe("Handled")
    const first = yield* next
    expect(first).toMatchObject({ site: "manual", pendingSeq: 11 })
    expect((yield* client.send.SelectPreviousMacrostep())._tag).toBe("Handled")
    const second = yield* next
    expect(second.pendingSeq, "second Previous ignored the pending row").toBe(10)
    yield* Deferred.await(first.interrupted)
    expect(data(yield* client.snapshot)).toMatchObject({
      pendingSeq: 10,
      selectedSeq: 12,
      pendingOrigin: "FromPinned",
      pendingTarget: "pin",
    })
    yield* Deferred.succeed(second.reply, retainedWindow)
    yield* client.awaitPresent(resolved)
    const settled = yield* client.snapshot
    expect(data(settled).selectedSeq).toBe(10)
    yield* Deferred.succeed(first.reply, retainedWindow)
    yield* TestClock.adjust(0)
    expect((yield* client.snapshot).seq).toBe(settled.seq)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

function truncated(seq: number) {
  return new Fact.RowResolutionFailed({
    cause: Cause.fail(new W.RowResolutionError({ seq, reason: "truncation" })),
  })
}

it.effect("interrupts a pruned request and restores live without substituting another step", () =>
  Effect.gen(function* () {
    const { client, next } = yield* online
    let start = 9
    for (const [site, command] of [
      ["manual", client.send.SelectMacrostep],
      ["scrub", client.send.PreviewMacrostep],
      ["playback", client.send.ReplayTimeline],
    ] as const) {
      yield* command({ seq: start })
      const stale = yield* next
      expect(stale).toMatchObject({ site, pendingSeq: start })
      start++
      yield* client.send.CoherentHeadResolved({ seq: 12, retainedStartSeq: start })
      yield* Deferred.await(stale.interrupted)
      const restored = yield* client.snapshot
      expect(following.isPresent(restored)).toBe(true)
      expect(data(restored).lastFailure).toEqual(truncated(start - 1))
      yield* Deferred.succeed(stale.reply, { fromSeq: start - 1, toSeq: start - 1 })
      yield* TestClock.adjust(0)
      expect((yield* client.snapshot).seq).toBe(restored.seq)
      yield* client.send.CoherentHeadResolved({ seq: 12, retainedStartSeq: start })
      expect(data(yield* client.snapshot).lastFailure).toBeNull()
    }
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("interrupts abandoned playback and scrub reads before a manual selection settles", () =>
  Effect.gen(function* () {
    const { client, next } = yield* online
    yield* client.send.ReplayTimeline()
    const play = yield* next
    expect(play).toMatchObject({ site: "playback", pendingSeq: 9 })
    yield* client.send.PreviewMacrostep({ seq: 11 })
    yield* Deferred.await(play.interrupted)
    const scrub = yield* next
    expect(scrub).toMatchObject({ site: "scrub", pendingSeq: 11 })
    yield* client.send.SelectMacrostep({ seq: 10 })
    yield* Deferred.await(scrub.interrupted)
    const manual = yield* next
    expect(manual).toMatchObject({ site: "manual", pendingSeq: 10 })
    expect(data(yield* client.snapshot).pendingOrigin).toBe("FromHead")
    yield* Deferred.succeed(scrub.reply, retainedWindow)
    yield* Deferred.succeed(play.reply, retainedWindow)
    yield* TestClock.adjust(0)
    expect(W.chart.at(W.Resolving).isPresent(yield* client.snapshot)).toBe(true)
    yield* Deferred.succeed(manual.reply, retainedWindow)
    expect(data(yield* client.awaitPresent(resolved)).selectedSeq).toBe(10)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("returns to the previous pin on truncation and preserves the reader's full cause", () =>
  Effect.gen(function* () {
    const { client, next, pin } = yield* online
    yield* pin(10)
    yield* client.send.ReturnToLive()
    const read = yield* next
    expect(read.pendingSeq).toBe(12)
    const cause = Cause.fromReasons([
      Cause.makeFailReason(new W.RowResolutionError({ seq: 12, reason: "truncation" })),
      Cause.makeFailReason(new W.RowResolutionError({ seq: 11, reason: "resolution" })),
    ])
    yield* Deferred.failCause(read.reply, cause)
    const snapshot = yield* client.awaitPresent(resolved)
    expect(data(snapshot).selectedSeq).toBe(10)
    expect(data(snapshot).lastFailure).toEqual(new Fact.RowResolutionFailed({ cause }))
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("plays one row per 750 ms beat, waits for each answer and follows the head at the end", () =>
  Effect.gen(function* () {
    const { client, next } = yield* online
    expect(W.PLAYBACK_CADENCE_MILLIS).toBe(750)
    yield* client.send.ReplayTimeline()
    for (const seq of [9, 10, 11, 12]) {
      if (seq !== 9) {
        const snapshot = yield* client.awaitPresent(waiting)
        expect(data(snapshot).selectedSeq).toBe(seq - 1)
        yield* TestClock.adjust(749)
        expect(waiting.isPresent(yield* client.snapshot)).toBe(true)
        yield* TestClock.adjust(1)
      }
      const read = yield* next
      expect(read).toMatchObject({ site: "playback", pendingSeq: seq })
      expect(data(yield* client.snapshot).pendingTarget).toBe(seq === 12 ? "live" : "pin")
      yield* TestClock.adjust(1500)
      expect((yield* client.snapshot).timers).toHaveLength(0)
      yield* Deferred.succeed(read.reply, retainedWindow)
    }
    const live = yield* client.awaitPresent(following)
    yield* TestClock.adjust(1500)
    expect((yield* client.snapshot).seq).toBe(live.seq)
    yield* client.send.CoherentHeadResolved({ seq: 13, retainedStartSeq: 10 })
    expect(data(yield* client.snapshot).coherentHeadSeq).toBe(13)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("requires fresh catch-up at an unchanged head and retries a transport failure", () =>
  Effect.gen(function* () {
    const { client, pin, catchUp, confirm } = yield* online
    yield* pin(10)
    yield* client.send.OwnerDisconnected()
    expect((yield* client.send.SelectNextMacrostep())._tag).toBe("Refused")
    yield* client.send.ReconnectCompleted()
    const first = yield* catchUp
    yield* client.send.CoherentHeadResolved({ seq: 12, retainedStartSeq: 9 })
    expect(W.chart.at(W.CatchingUp).isPresent(yield* client.snapshot)).toBe(true)
    expect((yield* client.send.ReturnToLive())._tag).toBe("Refused")
    yield* Deferred.fail(first, new W.CatchUpFailed({ reason: "offline" }))
    yield* client.awaitPresent(W.chart.at(W.Reconnecting))
    expect((yield* client.send.SelectRetainedStart())._tag).toBe("Refused")
    yield* client.send.ReconnectCompleted()
    yield* confirm
    const after = yield* client.snapshot
    expect(resolved.isPresent(after)).toBe(true)
    expect(data(after)).toMatchObject({ selectedSeq: 10, coherentHeadSeq: 12 })
    expect((yield* client.send.SelectNextMacrostep())._tag).toBe("Handled")
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("rearms a spent offline cadence but never restarts playback paused during disconnect", () =>
  Effect.gen(function* () {
    const { client, pin, next, confirm } = yield* online
    yield* pin(9)
    yield* client.send.PlayTimeline()
    yield* client.send.OwnerDisconnected()
    yield* TestClock.adjust(750)
    expect((yield* client.snapshot).timers).toHaveLength(0)
    yield* client.send.ReconnectCompleted()
    yield* confirm
    expect((yield* client.snapshot).timers, "spent offline cadence did not rearm").toHaveLength(1)
    yield* TestClock.adjust(750)
    const read = yield* next
    expect(read.pendingSeq).toBe(10)
    yield* Deferred.succeed(read.reply, retainedWindow)
    yield* client.awaitPresent(waiting)
    yield* client.send.OwnerDisconnected()
    expect((yield* client.send.PauseTimeline())._tag).toBe("Handled")
    yield* client.send.ReconnectCompleted()
    yield* confirm
    yield* TestClock.adjust(1500)
    const paused = yield* client.snapshot
    expect(resolved.isPresent(paused)).toBe(true)
    expect(data(paused).selectedSeq).toBe(10)
    expect(paused.timers).toHaveLength(0)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

it.effect("handles local view commands without ever reading a head, including a redundant blur", () =>
  Effect.gen(function* () {
    const { client } = yield* open
    const initial = yield* client.snapshot
    expect(initial.configuration).toEqual([
      "",
      "Selection",
      "Selection.Unresolved",
      "Availability",
      "Availability.CatchingUp",
      "DiagramView",
      "DiagramView.Unfocused",
      "DiagramPaint",
      "DiagramPaint.ModelPaint",
      "Inspector",
      "Inspector.StateMode",
    ])
    expect(data(initial)).toMatchObject({ inspectorWidthPercent: 30, geometry: null, lastFailure: null })
    expect((yield* client.send.ClearFocus())._tag).toBe("Handled")
    const blurred = yield* client.snapshot
    expect(blurred.configuration).toEqual(initial.configuration)
    expect(data(blurred)).toEqual(data(initial))

    expect((yield* client.send.OwnerDeposed())._tag).toBe("Handled")
    const id = new Layout.SemanticId({ value: "state:Working" })
    const edge = new Layout.SemanticId({ value: "transition:Working#0" })
    expect((yield* client.send.Focus({ id }))._tag).toBe("Handled")
    expect((yield* client.send.Focus({ id: edge }))._tag).toBe("Handled")
    expect((yield* client.send.OpenAnatomy({ id }))._tag).toBe("Handled")
    expect((yield* client.send.SelectMode({ mode: "JSON" }))._tag).toBe("Handled")
    expect((yield* client.send.ResizeInspector({ widthPercent: 53 }))._tag).toBe("Handled")
    expect((yield* client.send.ShowObservedPaint())._tag).toBe("Handled")
    expect((yield* client.send.ShowObservedPaint())._tag).toBe("Handled")
    const updated = yield* client.snapshot
    expect(data(updated)).toMatchObject({ inspectorWidthPercent: 53, anatomyId: id })
    expect(Selection.option(W.chart.at(W.Focused).select(), updated)).toEqual(
      Option.some(new W.Focused({ focusedId: edge })),
    )
    expect(W.chart.at(W.JSONMode).isPresent(updated)).toBe(true)
    expect(W.chart.at(W.ObservedPaint).isPresent(updated)).toBe(true)

    expect((yield* client.send.CloseAnatomy())._tag).toBe("Handled")
    expect((yield* client.send.ClearFocus())._tag).toBe("Handled")
    expect((yield* client.send.ClearFocus())._tag).toBe("Handled")
    expect((yield* client.send.SelectMode({ mode: "Diff" }))._tag).toBe("Handled")
    expect((yield* client.send.SelectMode({ mode: "State" }))._tag).toBe("Handled")
    expect((yield* client.send.ShowModelPaint())._tag).toBe("Handled")
    const final = yield* client.snapshot
    expect(data(final).anatomyId).toBeNull()
    expect(final.configuration).toEqual(
      initial.configuration.map((path) =>
        path === "Availability.CatchingUp" ? "Availability.OwnerDeposed" : path,
      ),
    )
    expect(final.activities).toHaveLength(0)
  }).pipe(Effect.provide(StatechartEngine.layerMemory)),
)

type Simulation = Simulator.Simulator<typeof W.chart>
const start = Simulator.make(W.chart, { timers })
const live = Effect.gen(function* () {
  const connected = Result.getOrThrow((yield* start).send(head))
  return Result.getOrThrow(connected.resolve(W.CatchUp, {}))
})
function activityRef(sim: Simulation) {
  return Option.getOrThrow(Option.fromUndefinedOr(sim.snapshot.activities[0])).ref
}
function pinned(sim: Simulation, seq: number) {
  const pending = Result.getOrThrow(sim.send(new Command.SelectMacrostep({ seq })))
  return Result.getOrThrow(pending.resolve(W.ResolveWindow, retainedWindow))
}

it.effect(
  "requires both Ready and a coherent retained target before the selection or inspector can move",
  () =>
    Effect.gen(function* () {
      const initial = yield* start
      const noHead = Result.getOrThrow(initial.resolve(W.CatchUp, {}))
      const catching = Result.getOrThrow(initial.send(head))
      const disconnected = Result.getOrThrow((yield* live).send(new Fact.OwnerDisconnected()))
      for (const sim of [noHead, catching, disconnected]) {
        const seq = data(sim.snapshot).coherentHeadSeq
        for (const event of [
          new Command.SelectMacrostep({ seq }),
          new Command.PreviewMacrostep({ seq }),
          new Command.ReleaseMacrostep({ seq }),
          new Command.SelectRetainedStart(),
          new Command.ReplayTimeline(),
        ]) {
          const refused = Result.getOrThrow(sim.send(event))
          expect(refused.trace.at(-1)?.outcome).toBe("Unhandled")
          expect(refused.snapshot.seq).toBe(sim.snapshot.seq)
        }
      }
      const current = yield* live
      for (const seq of [8, 13]) {
        for (const event of [
          new Command.SelectMacrostep({ seq }),
          new Command.PreviewMacrostep({ seq }),
          new Command.ReleaseMacrostep({ seq }),
        ]) {
          const refused = Result.getOrThrow(current.send(event))
          expect(refused.trace.at(-1)?.outcome).toBe("Unhandled")
          expect(refused.snapshot.seq).toBe(current.snapshot.seq)
        }
      }
      const oldest = Result.getOrThrow(current.send(new Command.SelectRetainedStart()))
      expect(data(oldest.snapshot).pendingSeq).toBe(9)
      expect(
        Result.getOrThrow(oldest.send(new Command.SelectPreviousMacrostep())).trace.at(-1)?.outcome,
      ).toBe("Unhandled")
      const expired = Result.getOrThrow(
        pinned(current, 9).send(new Fact.CoherentHeadResolved({ seq: 16, retainedStartSeq: 13 })),
      )
      expect(following.isPresent(expired.snapshot)).toBe(true)
      expect(data(expired.snapshot).lastFailure).toEqual(truncated(9))
      // The step being looked up can be pruned too.
      const passed = Result.getOrThrow(
        oldest.send(new Fact.CoherentHeadResolved({ seq: 16, retainedStartSeq: 13 })),
      )
      expect(following.isPresent(passed.snapshot)).toBe(true)
      expect(data(passed.snapshot).lastFailure).toEqual(truncated(9))
      expect(passed.snapshot.activities).toHaveLength(0)
    }),
)

it.effect("distinguishes a pruned target from a pruned origin during a lookup", () =>
  Effect.gen(function* () {
    const current = yield* live
    const advance = new Fact.CoherentHeadResolved({ seq: 13, retainedStartSeq: 10 })
    const select = (from: number, seq: number) =>
      Result.getOrThrow(pinned(current, from).send(new Command.SelectMacrostep({ seq })))
    const restored = Result.getOrThrow(select(11, 9).send(advance))
    expect(resolved.isPresent(restored.snapshot)).toBe(true)
    expect(data(restored.snapshot).selectedSeq).toBe(11)
    expect(data(restored.snapshot).lastFailure).toEqual(truncated(9))
    const pending = Result.getOrThrow(select(9, 11).send(advance))
    expect(W.chart.at(W.Resolving).isPresent(pending.snapshot)).toBe(true)
    expect(data(pending.snapshot).pendingOrigin).toBe("FromHead")
    const failed = Result.getOrThrow(pending.reject(W.ResolveWindow, truncated(11).cause))
    expect(following.isPresent(failed.snapshot)).toBe(true)
    expect(data(failed.snapshot).lastFailure).toEqual(truncated(11))
  }),
)

it.effect(
  "starts Previous at the live head, rejects the superseded reply and returns live on failure",
  () =>
    Effect.gen(function* () {
      const first = Result.getOrThrow((yield* live).send(new Command.SelectPreviousMacrostep()))
      const second = Result.getOrThrow(first.send(new Command.SelectPreviousMacrostep()))
      expect(data(first.snapshot).pendingSeq).toBe(11)
      expect(data(second.snapshot)).toMatchObject({ pendingSeq: 10, pendingOrigin: "FromHead" })
      const stale = Result.getOrThrow(
        second.resolve(W.ResolveWindow, retainedWindow, { ref: activityRef(first) }),
      )
      expect(stale.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "Superseded" })
      expect(stale.snapshot.seq).toBe(second.snapshot.seq)
      const cause = Cause.fail(new Fact.RowResolutionError({ seq: 10, reason: "resolution" }))
      const failed = Result.getOrThrow(stale.reject(W.ResolveWindow, cause))
      expect(following.isPresent(failed.snapshot)).toBe(true)
      expect(data(failed.snapshot).lastFailure).toEqual(new Fact.RowResolutionFailed({ cause }))
      const reversed = Result.getOrThrow(second.send(new Command.SelectNextMacrostep()))
      expect(data(reversed.snapshot)).toMatchObject({ pendingSeq: 11, pendingOrigin: "FromHead" })
    }),
)

it.effect(
  "every successful reader clears the prior row failure and scroll request without a new head",
  () =>
    Effect.gen(function* () {
      const initial = yield* live
      const pending = Result.getOrThrow(initial.send(new Command.SelectRetainedStart()))
      const failed = Result.getOrThrow(pending.reject(W.ResolveWindow, truncated(9).cause))
      expect(following.isPresent(failed.snapshot)).toBe(true)
      expect(data(failed.snapshot).lastFailure).toEqual(truncated(9))
      const scrolled = Result.getOrThrow(failed.send(new Command.RequestWindow({ fromSeq: 10, toSeq: 11 })))
      const start = (command: Command.WorkbenchCommand) => Result.getOrThrow(scrolled.send(command))
      const manual = start(new Command.SelectMacrostep({ seq: 10 }))
      const preview = start(new Command.PreviewMacrostep({ seq: 11 }))
      const replay = start(new Command.ReplayTimeline())
      const toLive = start(new Command.ReturnToLive())
      for (const done of [
        Result.getOrThrow(manual.resolve(W.ResolveWindow, retainedWindow)),
        Result.getOrThrow(preview.resolve(W.ResolveScrubWindow, retainedWindow)),
        Result.getOrThrow(replay.resolve(W.ResolvePlaybackWindow, retainedWindow)),
        Result.getOrThrow(toLive.resolve(W.ResolveWindow, retainedWindow)),
      ]) {
        expect(data(done.snapshot)).toMatchObject({
          lastFailure: null,
          requestedWindow: null,
          coherentHeadSeq: 12,
        })
      }
      const singleton = Result.getOrThrow(
        initial.send(new Fact.CoherentHeadResolved({ seq: 12, retainedStartSeq: 12 })),
      )
      const play = Result.getOrThrow(singleton.send(new Command.ReplayTimeline()))
      const error = Result.getOrThrow(play.reject(W.ResolvePlaybackWindow, truncated(12).cause))
      const retry = Result.getOrThrow(error.send(new Command.ReplayTimeline()))
      const done = Result.getOrThrow(retry.resolve(W.ResolvePlaybackWindow, { fromSeq: 12, toSeq: 12 }))
      expect(following.isPresent(done.snapshot)).toBe(true)
      expect(data(done.snapshot).lastFailure).toBeNull()
      const geometry = Result.getOrThrow(manual.send(new Fact.GeometryFailed()))
      expect(data(geometry.snapshot).lastFailure).toEqual(truncated(9))
      const layoutFailure = Result.getOrThrow(initial.send(new Fact.GeometryFailed()))
      expect(data(pinned(layoutFailure, 10).snapshot).lastFailure).toEqual(new Fact.GeometryFailed())
    }),
)

it.effect("pins Next at the head, keeps it pinned on append and returns live only after resolution", () =>
  Effect.gen(function* () {
    const current = pinned(yield* live, 11)
    const next = Result.getOrThrow(current.send(new Command.SelectNextMacrostep()))
    expect(data(next.snapshot)).toMatchObject({ selectedSeq: 11, pendingSeq: 12, pendingTarget: "pin" })
    const top = Result.getOrThrow(next.resolve(W.ResolveWindow, retainedWindow))
    expect(resolved.isPresent(top.snapshot)).toBe(true)
    expect(Result.getOrThrow(top.send(new Command.SelectNextMacrostep())).trace.at(-1)?.outcome).toBe(
      "Unhandled",
    )
    const appended = Result.getOrThrow(
      top.send(new Fact.CoherentHeadResolved({ seq: 13, retainedStartSeq: 10 })),
    )
    expect(data(appended.snapshot)).toMatchObject({
      coherentHeadSeq: 13,
      retainedStartSeq: 10,
      selectedSeq: 12,
    })
    const back = Result.getOrThrow(appended.send(new Command.ReturnToLive()))
    expect(data(back.snapshot)).toMatchObject({ selectedSeq: 12, pendingSeq: 13, pendingTarget: "live" })
    expect(W.chart.at(W.Resolving).isPresent(back.snapshot)).toBe(true)
    const returned = Result.getOrThrow(back.resolve(W.ResolveWindow, { fromSeq: 10, toSeq: 13 }))
    expect(following.isPresent(returned.snapshot)).toBe(true)
  }),
)

it.effect("opens Step for retained scrubs, supersedes previews and releases at the head into live", () =>
  Effect.gen(function* () {
    const json = Result.getOrThrow((yield* live).send(new Command.SelectMode({ mode: "JSON" })))
    const preview = Result.getOrThrow(json.send(new Command.PreviewMacrostep({ seq: 10 })))
    expect(W.chart.at(W.DiffMode).isPresent(preview.snapshot)).toBe(true)
    const newer = Result.getOrThrow(preview.send(new Command.PreviewMacrostep({ seq: 11 })))
    const stale = Result.getOrThrow(
      newer.resolve(W.ResolveScrubWindow, retainedWindow, { ref: activityRef(preview) }),
    )
    expect(stale.trace.at(-1)?.reason).toBe("Superseded")
    const scrubbed = Result.getOrThrow(newer.resolve(W.ResolveScrubWindow, retainedWindow))
    expect(W.chart.at(W.Scrubbed).isPresent(scrubbed.snapshot)).toBe(true)
    expect(data(scrubbed.snapshot).selectedSeq).toBe(11)
    const released = Result.getOrThrow(scrubbed.send(new Command.ReleaseMacrostep({ seq: 10 })))
    expect(data(released.snapshot)).toMatchObject({
      selectedSeq: 11,
      pendingSeq: 10,
      pendingOrigin: "FromPinned",
    })
    const pin = Result.getOrThrow(released.resolve(W.ResolveWindow, retainedWindow))
    expect(data(pin.snapshot).selectedSeq).toBe(10)
    const next = Result.getOrThrow(pin.send(new Command.PreviewMacrostep({ seq: 9 })))
    const atHead = Result.getOrThrow(next.send(new Command.ReleaseMacrostep({ seq: 12 })))
    expect(data(atHead.snapshot).pendingTarget).toBe("live")
    const abandoned = Result.getOrThrow(atHead.resolve(W.ResolveScrubWindow, retainedWindow))
    expect(abandoned.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "NotArmed" })
    const returned = Result.getOrThrow(abandoned.resolve(W.ResolveWindow, retainedWindow))
    expect(following.isPresent(returned.snapshot)).toBe(true)
  }),
)

it.effect("restores the original pin when a preview or a restarted replay fails", () =>
  Effect.gen(function* () {
    const current = pinned(yield* live, 11)
    const preview = Result.getOrThrow(current.send(new Command.PreviewMacrostep({ seq: 9 })))
    const replay = Result.getOrThrow(current.send(new Command.ReplayTimeline()))
    const restarted = Result.getOrThrow(replay.send(new Command.ReplayTimeline()))
    expect(activityRef(restarted)).not.toBe(activityRef(replay))
    const cause = Cause.fail(new W.RowResolutionError({ seq: 9, reason: "truncation" }))
    for (const failed of [
      Result.getOrThrow(preview.reject(W.ResolveScrubWindow, cause)),
      Result.getOrThrow(restarted.reject(W.ResolvePlaybackWindow, cause)),
    ]) {
      expect(resolved.isPresent(failed.snapshot)).toBe(true)
      expect(data(failed.snapshot).selectedSeq).toBe(11)
      expect(data(failed.snapshot).lastFailure).toEqual(new Fact.RowResolutionFailed({ cause }))
    }
    const paused = Result.getOrThrow(replay.send(new Command.PauseTimeline()))
    expect(resolved.isPresent(paused.snapshot)).toBe(true)
    expect(
      Result.getOrThrow(paused.resolve(W.ResolvePlaybackWindow, retainedWindow)).trace.at(-1)?.reason,
    ).toBe("NotArmed")
    const single = Result.getOrThrow(
      current.send(new Fact.CoherentHeadResolved({ seq: 12, retainedStartSeq: 12 })),
    )
    const singleton = Result.getOrThrow(single.send(new Command.ReplayTimeline()))
    expect(data(singleton.snapshot)).toMatchObject({ pendingSeq: 12, pendingTarget: "live" })
    expect(
      following.isPresent(
        Result.getOrThrow(singleton.resolve(W.ResolvePlaybackWindow, retainedWindow)).snapshot,
      ),
    ).toBe(true)
  }),
)

it.effect("rejects stale catch-up confirmations even after another reconnect at the same head", () =>
  Effect.gen(function* () {
    const first = Result.getOrThrow((yield* start).send(head))
    const lost = Result.getOrThrow(first.send(new Fact.OwnerDisconnected()))
    const next = Result.getOrThrow(lost.send(new Fact.ReconnectCompleted()))
    const late = Result.getOrThrow(next.resolve(W.CatchUp, {}, { ref: activityRef(first) }))
    expect(late.trace.at(-1)).toMatchObject({ outcome: "Stale", reason: "Superseded" })
    expect(ready.isPresent(late.snapshot)).toBe(false)
    expect(ready.isPresent(Result.getOrThrow(late.resolve(W.CatchUp, {})).snapshot)).toBe(true)
  }),
)

it.effect("deposition cancels outstanding work and refuses every navigation command for good", () =>
  Effect.gen(function* () {
    const pin = pinned(yield* live, 10)
    const lookup = Result.getOrThrow(pin.send(new Command.SelectPreviousMacrostep()))
    const playing = Result.getOrThrow(pin.send(new Command.PlayTimeline()))
    const offline = Result.getOrThrow(pin.send(new Fact.OwnerDisconnected()))
    for (const sim of [
      pin,
      lookup,
      playing,
      offline,
      Result.getOrThrow(offline.send(new Fact.ReconnectCompleted())),
    ]) {
      const deposed = Result.getOrThrow(sim.send(new Fact.OwnerDeposed()))
      expect(W.chart.at(W.OwnerDeposed).isPresent(deposed.snapshot)).toBe(true)
      expect(deposed.snapshot.activities).toHaveLength(0)
      expect(deposed.snapshot.timers).toHaveLength(0)
      expect(data(deposed.snapshot).selectedSeq).toBe(10)
      expect(resolved.isPresent(deposed.snapshot)).toBe(true)
      for (const event of [
        new Fact.ReconnectCompleted(),
        new Fact.OwnerDisconnected(),
        new Fact.OwnerDeposed(),
        new Command.SelectPreviousMacrostep(),
        new Command.SelectNextMacrostep(),
        new Command.SelectMacrostep({ seq: 9 }),
        new Command.SelectRetainedStart(),
        new Command.ReturnToLive(),
        new Command.PreviewMacrostep({ seq: 11 }),
        new Command.ReleaseMacrostep({ seq: 12 }),
        new Command.PlayTimeline(),
        new Command.PauseTimeline(),
        new Command.ReplayTimeline(),
        new Command.RequestWindow(retainedWindow),
      ]) {
        const refused = Result.getOrThrow(deposed.send(event))
        expect(refused.trace.at(-1)?.outcome, "deposed owner accepted navigation").toBe("Unhandled")
        expect(refused.snapshot.seq).toBe(deposed.snapshot.seq)
      }
      const focused = Result.getOrThrow(
        deposed.send(new Command.Focus({ id: new Layout.SemanticId({ value: "state:" }) })),
      )
      expect(W.chart.at(W.Focused).isPresent(focused.snapshot)).toBe(true)
      expect(data(focused.snapshot).selectedSeq).toBe(10)
    }
  }),
)

it.effect("keeps a scroll request only while the list stays at the same position", () =>
  Effect.gen(function* () {
    const initial = yield* live
    const page = { fromSeq: 9, toSeq: 10 }
    const append = new Fact.CoherentHeadResolved({ seq: 13, retainedStartSeq: 9 })
    for (const sim of [initial, pinned(initial, 12)]) {
      const scrolled = Result.getOrThrow(sim.send(new Command.RequestWindow(page)))
      const refresh = (event: Fact.CoherentHeadResolved) =>
        data(Result.getOrThrow(scrolled.send(event)).snapshot).requestedWindow
      expect(refresh(head)).toEqual(page)
      expect(refresh(append)).toEqual(following.isPresent(sim.snapshot) ? null : page)
      for (const retainedStartSeq of [10, 11]) {
        expect(refresh(new Fact.CoherentHeadResolved({ seq: 12, retainedStartSeq }))).toBeNull()
      }
      const outside = Result.getOrThrow(sim.send(new Command.RequestWindow({ fromSeq: 13, toSeq: 14 })))
      expect(data(Result.getOrThrow(outside.send(head)).snapshot).requestedWindow).toBeNull()
    }
  }),
)

it.effect("keeps requested windows and geometry independent of the selected row", () =>
  Effect.gen(function* () {
    const geometry = new Layout.LayoutResult({
      generation: new Layout.LayoutGeneration({ value: 3 }),
      anatomySignature: "workbench",
      decision: new Layout.LayoutDecision({ direction: "down", tier: "downTieBreak" }),
      contentSize: new Layout.Size({ width: 100, height: 80 }),
      nodes: [],
      ports: [],
      labels: [],
      transitions: [],
    })
    const request = new Command.RequestWindow(retainedWindow)
    expect(Result.getOrThrow((yield* start).send(request)).trace.at(-1)?.outcome).toBe("Unhandled")
    const requested = Result.getOrThrow((yield* live).send(request))
    const failed = Result.getOrThrow(requested.send(new Fact.GeometryFailed()))
    expect(data(failed.snapshot).lastFailure).toEqual(new Fact.GeometryFailed())
    const computed = Result.getOrThrow(failed.send(new Fact.GeometryComputed({ geometry, generation: 3 })))
    expect(data(computed.snapshot)).toMatchObject({
      geometry,
      generation: 3,
      lastFailure: null,
      requestedWindow: retainedWindow,
    })
    expect(following.isPresent(computed.snapshot)).toBe(true)
    const document = ReadModel.exportStatechart(W.chart)
    expect(
      ReadModel.projectStatechart(W.chart.name, document).root.children.map((s) => s.identity.id),
    ).toEqual(["Selection", "Availability", "DiagramView", "DiagramPaint", "Inspector"])
  }),
)
