/** The Workbench owns the cursor, outstanding reads and all five view regions. */
import { Activity, Guard, Query, Rules, State, Statechart, States, Timer } from "@radiantops/motive"
import { Cause, Effect, Option, Schema } from "effect"
import * as Command from "./Command.js"
import * as Layout from "./Layout.js"
import * as Fact from "./WorkbenchFact.js"

export { RowResolutionError } from "./WorkbenchFact.js"

const acceptedEvents = Schema.Union([Command.WorkbenchCommand, Fact.WorkbenchFact])

export class CatchUpFailed extends Schema.TaggedError<CatchUpFailed, { readonly brand: unique symbol }>()(
  "CatchUpFailed",
  { reason: Schema.String },
) {}

const seq = Fact.Seq.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
const lastFailure = Schema.Union([Fact.RowResolutionFailed, Fact.GeometryFailed])

export const PLAYBACK_CADENCE_MILLIS = 750
export const PlaybackCadence = Timer.relative("PlaybackCadence")
export const CatchUp = Activity.make("CatchUp", { success: Schema.Struct({}), error: CatchUpFailed })

// The three readers share the same contract. Their completions belong to
// different lifetimes, even when all three look up the same sequence number.
const windowSpec = {
  input: Fact.ResolveWindowInput,
  success: Fact.ResolveWindowSuccess,
  error: Fact.RowResolutionError,
}
export const ResolveWindow = Activity.make("ResolveWindow", windowSpec)
export const ResolveScrubWindow = Activity.make("ResolveScrubWindow", windowSpec)
export const ResolvePlaybackWindow = Activity.make("ResolvePlaybackWindow", windowSpec)

const rules = Rules.of<typeof Workbench>()
const windowInput = Query.gen(function* () {
  return { pendingSeq: (yield* Workbench).pendingSeq }
})
const pendingPruned = Query.gen(function* () {
  return (yield* Workbench).pendingSeq < (yield* Query.event(Fact.CoherentHeadResolved)).retainedStartSeq
})
const pinPruned = Query.gen(function* () {
  return (yield* Workbench).selectedSeq < (yield* Query.event(Fact.CoherentHeadResolved)).retainedStartSeq
})

export class Workbench extends State.Parallel<Workbench>()("Workbench", {
  coherentHeadSeq: seq,
  retainedStartSeq: seq,
  selectedSeq: seq,
  pendingSeq: seq,
  pendingTarget: Schema.Literals(["pin", "live"]).pipe(
    Schema.withConstructorDefault(Effect.succeed("pin")),
  ),
  pendingOrigin: Schema.Literals(["FromHead", "FromPinned"]).pipe(
    Schema.withConstructorDefault(Effect.succeed("FromHead")),
  ),
  inspectorWidthPercent: Fact.WidthPercent.pipe(Schema.withConstructorDefault(Effect.succeed(30))),
  generation: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
  anatomyId: Schema.NullOr(Layout.SemanticId).pipe(Schema.withConstructorDefault(Effect.succeed(null))),
  geometry: Schema.NullOr(Layout.LayoutResult).pipe(Schema.withConstructorDefault(Effect.succeed(null))),
  requestedWindow: Schema.NullOr(Fact.ResolveWindowSuccess).pipe(
    Schema.withConstructorDefault(Effect.succeed(null)),
  ),
  lastFailure: Schema.NullOr(lastFailure).pipe(Schema.withConstructorDefault(Effect.succeed(null))),
  // Distinguish two failed attempts at the same step across repeated reads of one failure.
  rowFailureSeq: seq,
}) {
  static states = States.make(() => [Selection, Availability, DiagramView, DiagramPaint, Inspector])
  static rules = rules(this, ({ on }) => [
    on(Command.OpenAnatomy).update(Workbench, ({ event }) => ({ anatomyId: event.id })),
    on(Command.CloseAnatomy).update(Workbench, () => ({ anatomyId: null })),
    on(Command.ResizeInspector).update(Workbench, ({ event }) => ({
      inspectorWidthPercent: event.widthPercent,
    })),
    on(Command.RequestWindow)
      .when(Guard.active(Ready))
      .update(Workbench, ({ event }) => ({
        requestedWindow: { fromSeq: event.fromSeq, toSeq: event.toSeq },
      })),
    on(Fact.GeometryComputed).update(Workbench, ({ event, target }) => ({
      geometry: event.geometry,
      generation: event.generation,
      lastFailure: target.lastFailure?._tag === "GeometryFailed" ? null : target.lastFailure,
    })),
    on(Fact.GeometryFailed).update(Workbench, ({ event, target }) => ({
      lastFailure: target.lastFailure?._tag === "RowResolutionFailed" ? target.lastFailure : event,
    })),
  ])
}

export class Selection extends State.Compound<Selection>()("Selection") {
  static states = States.make(() => [
    Unresolved,
    FollowingHead,
    PinnedHistory,
    ScrubbingHistory,
    PlayingHistory,
  ])
  // Targeting a descendant from Selection exits the old branch, including
  // its timer or reader. The other four regions keep their own lifetimes.
  static rules = rules(this, ({ on }) => [
    // Cancel the pruned lookup. Return only to a pin that still exists.
    on(Fact.CoherentHeadResolved, Resolved)
      .when(Guard.and(lookingUp, pendingPruned, originFromPinned, Guard.not(pinPruned)))
      .update(Workbench, lostRequest),
    on(Fact.CoherentHeadResolved, FollowingHead)
      .when(Guard.and(lookingUp, pendingPruned))
      .update(Workbench, lostRequest),
    // A retained request can still finish, but can no longer fall back to its old pin.
    on(Fact.CoherentHeadResolved)
      .when(Guard.and(lookingUp, originFromPinned, pinPruned))
      .update(Workbench, lostPin),
    on(Fact.CoherentHeadResolved, FollowingHead)
      .when(
        Guard.and(
          Guard.or(Guard.active(Resolved), Guard.active(Scrubbed), Guard.active(PlaybackWaiting)),
          pinPruned,
        ),
      )
      .update(Workbench, lostPin),
    on(Fact.CoherentHeadResolved).update(Workbench, (update) =>
      Query.map(selectionOrigin, (origin) => head(update, origin === "FromHead")),
    ),
    on(Command.SelectMacrostep, Resolving)
      .when(readyAndInRange)
      .update(Workbench, ({ event }) => request(event.seq)),
    on(Command.PreviewMacrostep, ScrubResolving)
      .when(readyAndPreviewInRange)
      .update(Workbench, ({ event }) => request(event.seq)),
    on(Command.ReleaseMacrostep, Resolving)
      .when(readyAndReleaseAtHead)
      .update(Workbench, ({ event }) => request(event.seq, "live")),
    on(Command.ReleaseMacrostep, Resolving)
      .when(readyAndReleaseRetained)
      .update(Workbench, ({ event }) => request(event.seq)),
    on(Command.SelectRetainedStart, Resolving)
      .when(ready)
      .update(Workbench, ({ target }) => request(target.retainedStartSeq)),
    on(Command.ReturnToLive, Resolving)
      .when(Guard.and(ready, Guard.or(Guard.inactive(FollowingHead), needsRefresh)))
      .update(Workbench, ({ target }) => request(target.coherentHeadSeq, "live")),
    on(Command.ReplayTimeline, PlaybackResolving)
      .when(ready)
      .update(Workbench, ({ target }) => playback(target, target.retainedStartSeq)),
    on([ResolveWindow.Error, ResolveScrubWindow.Error, ResolvePlaybackWindow.Error], ({ match }) =>
      match
        .when(originFromHead, (then) => then(FollowingHead).update(Workbench, failed))
        .orElse((then) => then(Resolved).update(Workbench, failed)),
    ),
    // A deposed owner cannot publish a late lookup over the last visible row.
    on(Fact.OwnerDeposed, FollowingHead).when(Guard.and(lookingUp, originFromHead)),
    on(Fact.OwnerDeposed, Resolved).when(Guard.and(lookingUp, originFromPinned)),
  ])
}

export class Unresolved extends State.Atomic<Unresolved>()("Unresolved") {
  static rules = rules(this, ({ on }) => [
    on(Fact.CoherentHeadResolved, FollowingHead).update(Workbench, head),
  ])
}

export class FollowingHead extends State.Atomic<FollowingHead>()("FollowingHead") {
  static rules = rules(this, ({ on }) => [
    on(Command.SelectPreviousMacrostep, Resolving)
      .when(readyAndPreviousFromHead)
      .update(Workbench, ({ target }) => request(target.coherentHeadSeq - 1)),
  ])
}

export class PinnedHistory extends State.Compound<PinnedHistory>()("PinnedHistory") {
  static states = States.make(() => [Resolving, Resolved])
}

export class Resolving extends State.Atomic<Resolving>()("Resolving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ResolveWindow, windowInput),
    on(ResolveWindow.Done, ({ match }) =>
      match
        .when(targetIsLive, (then) => then(FollowingHead).update(Workbench, resolved))
        .orElse((then) => then(Resolved).update(Workbench, pin)),
    ),
    // A second keypress moves the pending cursor. Keep the old pin on
    // screen and interrupt the first reader before its answer can land.
    on(Command.SelectPreviousMacrostep, Resolving)
      .reenter()
      .when(readyAndPreviousFromPending)
      .update(Workbench, ({ target }) => request(target.pendingSeq - 1)),
    on(Command.SelectNextMacrostep, Resolving)
      .reenter()
      .when(readyAndNextFromPending)
      .update(Workbench, ({ target }) => request(target.pendingSeq + 1)),
  ])
}

export class Resolved extends State.Atomic<Resolved>()("Resolved") {
  static rules = rules(this, ({ on }) => [
    on(Command.SelectPreviousMacrostep, Resolving)
      .when(readyAndPreviousFromSelected)
      .update(Workbench, ({ target }) => request(target.selectedSeq - 1)),
    on(Command.SelectNextMacrostep, Resolving)
      .when(readyAndNextFromSelected)
      .update(Workbench, ({ target }) => request(target.selectedSeq + 1)),
    on(Command.PlayTimeline, PlaybackWaiting).when(readyAndNextFromSelected),
  ])
}

export class ScrubbingHistory extends State.Compound<ScrubbingHistory>()("ScrubbingHistory") {
  static states = States.make(() => [ScrubResolving, Scrubbed])
}

export class ScrubResolving extends State.Atomic<ScrubResolving>()("ScrubResolving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ResolveScrubWindow, windowInput),
    on(ResolveScrubWindow.Done, Scrubbed).update(Workbench, pin),
  ])
}

export class Scrubbed extends State.Atomic<Scrubbed>()("Scrubbed") {
  static rules = rules(this, ({ on }) => [
    on(Command.PlayTimeline, PlaybackWaiting).when(readyAndNextFromSelected),
  ])
}

export class PlayingHistory extends State.Compound<PlayingHistory>()("PlayingHistory") {
  static states = States.make(() => [PlaybackWaiting, PlaybackResolving])
}

export class PlaybackWaiting extends State.Atomic<PlaybackWaiting>()("PlaybackWaiting") {
  static rules = rules(this, ({ arm, on }) => [
    arm(PlaybackCadence),
    // The beat may have been spent offline. Only a fresh catch-up starts a
    // new cadence, and only if the user hasn't paused in the meantime.
    on(CatchUp.Done, PlaybackWaiting).reenter(),
    on(PlaybackCadence.Done, ({ match }) =>
      match
        .when(readyAndNextFromSelected, (then) =>
          then(PlaybackResolving).update(Workbench, ({ target }) =>
            playback(target, target.selectedSeq + 1),
          ),
        )
        .when(ready, (then) => then(FollowingHead).update(Workbench, resolved))
        .orElse(),
    ),
    on([Command.PauseTimeline, Fact.OwnerDeposed], Resolved),
  ])
}

export class PlaybackResolving extends State.Atomic<PlaybackResolving>()("PlaybackResolving") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(ResolvePlaybackWindow, windowInput),
    on(ResolvePlaybackWindow.Done, ({ match }) =>
      match
        .when(targetIsLive, (then) => then(FollowingHead).update(Workbench, resolved))
        .orElse((then) => then(PlaybackWaiting).update(Workbench, pin)),
    ),
    on(Command.PauseTimeline, ({ match }) =>
      match.when(originFromHead, (then) => then(FollowingHead)).orElse((then) => then(Resolved)),
    ),
  ])
}

export class Availability extends State.Compound<Availability>()("Availability") {
  static states = States.make(() => [CatchingUp, Ready, Reconnecting, OwnerDeposed])
  static rules = rules(this, ({ on }) => [
    on(Fact.OwnerDeposed, OwnerDeposed).when(Guard.inactive(OwnerDeposed)),
  ])
}

export class CatchingUp extends State.Atomic<CatchingUp>()("CatchingUp") {
  static rules = rules(this, ({ invoke, on }) => [
    invoke(CatchUp),
    on(CatchUp.Done, Ready),
    on(CatchUp.Error, Reconnecting),
    on(Fact.OwnerDisconnected, Reconnecting),
  ])
}

export class Ready extends State.Atomic<Ready>()("Ready") {
  static rules = rules(this, ({ on }) => [on(Fact.OwnerDisconnected, Reconnecting)])
}

export class Reconnecting extends State.Atomic<Reconnecting>()("Reconnecting") {
  static rules = rules(this, ({ on }) => [on(Fact.ReconnectCompleted, CatchingUp)])
}

export class OwnerDeposed extends State.Atomic<OwnerDeposed>()("OwnerDeposed") {}

export class DiagramView extends State.Compound<DiagramView>()("DiagramView") {
  static states = States.make(() => [Unfocused, Focused])
}

export class Unfocused extends State.Atomic<Unfocused>()("Unfocused") {
  static rules = rules(this, ({ on }) => [
    on(Command.Focus, Focused, ({ event }) => ({ focusedId: event.id })),
    on(Command.ClearFocus),
  ])
}

export class Focused extends State.Atomic<Focused>()("Focused", { focusedId: Layout.SemanticId }) {
  static rules = rules(this, ({ on }) => [
    on(Command.Focus, Focused, ({ event }) => ({ focusedId: event.id })).reenter(),
    on(Command.ClearFocus, Unfocused),
  ])
}

export class DiagramPaint extends State.Compound<DiagramPaint>()("DiagramPaint") {
  static states = States.make(() => [ModelPaint, ObservedPaint])
}

export class ModelPaint extends State.Atomic<ModelPaint>()("ModelPaint") {
  static rules = rules(this, ({ on }) => [
    on(Command.ShowModelPaint),
    on(Command.ShowObservedPaint, ObservedPaint),
  ])
}

export class ObservedPaint extends State.Atomic<ObservedPaint>()("ObservedPaint") {
  static rules = rules(this, ({ on }) => [
    on(Command.ShowObservedPaint),
    on(Command.ShowModelPaint, ModelPaint),
  ])
}

export class Inspector extends State.Compound<Inspector>()("Inspector") {
  static states = States.make(() => [StateMode, JSONMode, DiffMode])
  static rules = rules(this, ({ on }) => [
    on(Command.SelectMode, StateMode).when(modeIsState),
    on(Command.SelectMode, JSONMode).when(modeIsJSON),
    on(Command.SelectMode, DiffMode).when(modeIsDiff),
    on(Command.SelectMacrostep, DiffMode).when(readyAndInRange),
    on(Command.PreviewMacrostep, DiffMode).when(readyAndPreviewInRange),
    on(Command.ReleaseMacrostep, DiffMode).when(readyAndReleaseRetained),
  ])
}

export class StateMode extends State.Atomic<StateMode>()("StateMode") {}
export class JSONMode extends State.Atomic<JSONMode>()("JSONMode") {}
export class DiffMode extends State.Atomic<DiffMode>()("DiffMode") {}

interface HeadUpdate {
  readonly event: Fact.CoherentHeadResolved
  readonly target: Workbench
  readonly meta: { readonly seq: number }
}
function head({ event, target }: HeadUpdate, following = false) {
  // The list recenters when its selection moves or retention changes.
  // A pinned selection keeps its scroll position across live appends.
  const page = target.requestedWindow
  return {
    coherentHeadSeq: event.seq,
    retainedStartSeq: event.retainedStartSeq,
    requestedWindow:
      page &&
      (!following || event.seq === target.coherentHeadSeq) &&
      event.retainedStartSeq === target.retainedStartSeq &&
      page.toSeq >= event.retainedStartSeq &&
      page.fromSeq <= event.seq
        ? page
        : null,
    lastFailure: target.lastFailure?._tag === "RowResolutionFailed" ? null : target.lastFailure,
  }
}
function truncation(seq: number) {
  return new Fact.RowResolutionFailed({
    cause: Cause.fail(new Fact.RowResolutionError({ seq, reason: "truncation" })),
  })
}
function lostRequest(update: HeadUpdate) {
  return {
    ...head(update),
    requestedWindow: null,
    lastFailure: truncation(update.target.pendingSeq),
    rowFailureSeq: update.meta.seq,
  }
}
function lostPin(update: HeadUpdate) {
  return {
    ...head(update),
    requestedWindow: null,
    lastFailure: truncation(update.target.selectedSeq),
    rowFailureSeq: update.meta.seq,
    pendingOrigin: "FromHead" as const,
  }
}

const lookingUp = Guard.or(
  Guard.active(Resolving),
  Guard.active(ScrubResolving),
  Guard.active(PlaybackResolving),
)

// Retargeting a reader changes where it is going, never where to return on
// failure. Only a completed selection supplies a new origin.
const selectionOrigin = Query.gen(function* () {
  return Option.isSome(yield* Query.option(FollowingHead))
    ? "FromHead"
    : Option.isSome(yield* Query.option(Resolved)) ||
        Option.isSome(yield* Query.option(Scrubbed)) ||
        Option.isSome(yield* Query.option(PlaybackWaiting))
      ? "FromPinned"
      : (yield* Workbench).pendingOrigin
})
const request = Query.fn(function* (pendingSeq: number, pendingTarget: Workbench["pendingTarget"] = "pin") {
  return { pendingSeq, pendingTarget, pendingOrigin: yield* selectionOrigin }
})
function playback(state: Workbench, next: number) {
  return request(next, next === state.coherentHeadSeq ? "live" : "pin")
}
function resolved({ target }: { readonly target: Workbench }) {
  return {
    requestedWindow: null,
    lastFailure: target.lastFailure?._tag === "RowResolutionFailed" ? null : target.lastFailure,
  }
}
function pin({ target }: { readonly target: Workbench }) {
  return { ...resolved({ target }), selectedSeq: target.pendingSeq }
}
function failed({
  event,
  meta,
}: {
  readonly event: { readonly cause: Cause.Cause<Fact.RowResolutionError> }
  readonly meta: { readonly seq: number }
}) {
  return { lastFailure: new Fact.RowResolutionFailed({ cause: event.cause }), rowFailureSeq: meta.seq }
}

function retained(state: Workbench, position: number) {
  return state.retainedStartSeq <= position && position <= state.coherentHeadSeq
}

const needsRefresh = Query.gen(function* () {
  const { lastFailure, requestedWindow } = yield* Workbench
  return lastFailure?._tag === "RowResolutionFailed" || requestedWindow !== null
})
const ready = Guard.and(
  Guard.active(Ready),
  Guard.inactive(Unresolved),
  Query.gen(function* () {
    const state = yield* Workbench
    return state.retainedStartSeq <= state.coherentHeadSeq
  }),
)

export const selectMacrostepInRange = Query.gen(function* () {
  return retained(yield* Workbench, (yield* Query.event(Command.SelectMacrostep)).seq)
})
export const readyAndInRange = Guard.and(ready, selectMacrostepInRange)
export const previewMacrostepInRange = Query.gen(function* () {
  return retained(yield* Workbench, (yield* Query.event(Command.PreviewMacrostep)).seq)
})
export const readyAndPreviewInRange = Guard.and(ready, previewMacrostepInRange)
export const releaseMacrostepAtHead = Query.gen(function* () {
  return (yield* Query.event(Command.ReleaseMacrostep)).seq === (yield* Workbench).coherentHeadSeq
})
export const readyAndReleaseAtHead = Guard.and(ready, releaseMacrostepAtHead)
export const releaseMacrostepRetained = Query.gen(function* () {
  const state = yield* Workbench
  const { seq } = yield* Query.event(Command.ReleaseMacrostep)
  return state.retainedStartSeq <= seq && seq < state.coherentHeadSeq
})
export const readyAndReleaseRetained = Guard.and(ready, releaseMacrostepRetained)

function canMove(from: "coherentHeadSeq" | "pendingSeq" | "selectedSeq", delta: -1 | 1) {
  return Guard.and(
    ready,
    Query.gen(function* () {
      const state = yield* Workbench
      return retained(state, state[from] + delta)
    }),
  )
}
export const readyAndPreviousFromHead = canMove("coherentHeadSeq", -1)
export const readyAndPreviousFromPending = canMove("pendingSeq", -1)
export const readyAndNextFromPending = canMove("pendingSeq", 1)
export const readyAndPreviousFromSelected = canMove("selectedSeq", -1)
export const readyAndNextFromSelected = canMove("selectedSeq", 1)
export const targetIsLive = Query.gen(function* () {
  return (yield* Workbench).pendingTarget === "live"
})
export const originFromHead = Query.gen(function* () {
  return (yield* Workbench).pendingOrigin === "FromHead"
})
export const originFromPinned = Query.gen(function* () {
  return (yield* Workbench).pendingOrigin === "FromPinned"
})
export const modeIsState = Query.map(Query.event(Command.SelectMode), (event) => event.mode === "State")
export const modeIsJSON = Query.map(Query.event(Command.SelectMode), (event) => event.mode === "JSON")
export const modeIsDiff = Query.map(Query.event(Command.SelectMode), (event) => event.mode === "Diff")

export const chart = Statechart.make(Workbench, { accepts: acceptedEvents })
