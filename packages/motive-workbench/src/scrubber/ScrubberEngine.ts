import { Command, type DiagramModel } from "@radiantops/motive-ui"
import { Schema } from "effect"

export const DRAG_SLOP = 6

export interface Timeline {
  readonly retainedStartSeq: number
  readonly liveHeadSeq: number
  readonly selectedSeq: number
  readonly pinned: boolean
  readonly availability: DiagramModel.WorkbenchAvailability
}

const Gesture = Schema.Struct({
  pointerId: Schema.Finite,
  downX: Schema.Finite,
  left: Schema.Finite,
  width: Schema.Finite,
  offset: Schema.Finite,
  grabbed: Schema.Boolean,
  dragging: Schema.Boolean,
  fromSeq: Schema.Finite,
  fromLive: Schema.Boolean,
})

export const ScrubDraft = Schema.Struct({
  gesture: Schema.NullOr(Gesture),
  seq: Schema.NullOr(Schema.Finite),
  fraction: Schema.NullOr(Schema.Finite),
  awaitingLive: Schema.Boolean,
})
export type ScrubDraft = typeof ScrubDraft.Type

export const idleScrub: ScrubDraft = Object.freeze({
  gesture: null,
  seq: null,
  fraction: null,
  awaitingLive: false,
})

export const Pointer = Schema.TaggedUnion({
  Press: { pointerId: Schema.Finite, x: Schema.Finite, left: Schema.Finite, width: Schema.Finite },
  Move: { pointerId: Schema.Finite, x: Schema.Finite },
  Release: { pointerId: Schema.Finite, x: Schema.Finite },
  Cancel: { pointerId: Schema.Finite },
  Confirm: {},
})
export type Pointer = typeof Pointer.Type

const unit = (value: number) => Math.max(0, Math.min(1, value))

export function timelineFraction(timeline: Timeline, seq: number) {
  const span = timeline.liveHeadSeq - timeline.retainedStartSeq
  return span <= 0 ? 1 : unit((seq - timeline.retainedStartSeq) / span)
}

export function lagBadge({ liveHeadSeq, selectedSeq, pinned, availability }: Timeline) {
  const lag = Math.max(0, liveHeadSeq - selectedSeq)
  if (pinned) return `${lag} ${lag === 1 ? "step" : "steps"} back`
  // Following the head is only live while its owner is connected.
  return availability === "Ready" ? "LIVE" : "NOT LIVE"
}

export interface ScrubFrame {
  readonly draft: ScrubDraft
  readonly command?:
    | Command.PreviewMacrostep
    | Command.ReleaseMacrostep
    | Command.SelectMacrostep
    | Command.ReturnToLive
}

/** The HTML host coalesces moves into one per pointer per animation frame.
 * Keep sub-step displacement separate from the quantized sequence so slow
 * drags track the hand even when the row under the thumb hasn't changed. */
export function scrubFrame(t: Timeline, draft: ScrubDraft, input: Pointer): ScrubFrame {
  const { gesture } = draft
  const start = t.retainedStartSeq
  const end = t.liveHeadSeq
  if (input._tag === "Confirm") {
    if (gesture || draft.seq === null) return { draft }
    return {
      draft:
        (draft.awaitingLive
          ? !t.pinned || (t.selectedSeq === draft.seq && t.liveHeadSeq > draft.seq)
          : t.pinned && t.selectedSeq === draft.seq) ||
        draft.seq < start ||
        draft.seq > end
          ? idleScrub
          : draft,
    }
  }
  if (input._tag === "Press") {
    if (gesture || input.width <= 0 || !Number.isFinite(input.left + input.width + input.x) || end < start)
      return { draft }
    const fraction = draft.fraction ?? timelineFraction(t, draft.seq ?? t.selectedSeq)
    const delta = input.x - input.left - fraction * input.width
    return {
      draft: {
        ...draft,
        gesture: {
          pointerId: input.pointerId,
          downX: input.x,
          left: input.left,
          width: input.width,
          offset: Math.abs(delta) <= 12 ? delta : 0,
          grabbed: Math.abs(delta) <= 12,
          fromSeq: t.selectedSeq,
          fromLive: !t.pinned,
          dragging: false,
        },
      },
    }
  }
  if (!gesture || input.pointerId !== gesture.pointerId) return { draft }
  if (input._tag === "Cancel") {
    if (!gesture.dragging) return { draft: { ...draft, gesture: null } }
    return {
      draft: idleScrub,
      command: gesture.fromLive
        ? new Command.ReturnToLive()
        : new Command.SelectMacrostep({ seq: Math.max(start, Math.min(end, gesture.fromSeq)) }),
    }
  }
  if (!Number.isFinite(input.x)) return { draft }
  const withinSlop = !gesture.dragging && Math.abs(input.x - gesture.downX) < DRAG_SLOP
  if (input._tag === "Move" && withinSlop) return { draft }
  const fraction = unit((input.x - gesture.left - gesture.offset) / gesture.width)
  // A thumb tap with sub-threshold jitter is a commit of the visible
  // selection. A tap elsewhere on the track seeks to the tapped position.
  const seq =
    gesture.grabbed && withinSlop
      ? gesture.fromLive
        ? end
        : Math.max(start, Math.min(end, draft.seq ?? gesture.fromSeq))
      : start + Math.round(fraction * Math.max(0, end - start))
  if (input._tag === "Release") {
    // A completed preview can already be showing the released position.
    // There may be no further props change until the next navigation.
    const confirmed = t.selectedSeq === seq && t.pinned === (seq !== end)
    return {
      draft: confirmed ? idleScrub : { gesture: null, seq, fraction: null, awaitingLive: seq === end },
      command: new Command.ReleaseMacrostep({ seq }),
    }
  }
  return {
    draft: { gesture: { ...gesture, dragging: true }, seq, fraction, awaitingLive: false },
    ...(draft.seq === seq ? {} : { command: new Command.PreviewMacrostep({ seq }) }),
  }
}

export function timelineKey(key: string, seq: number): Command.MacrostepListCommand | undefined {
  switch (key) {
    case "ArrowDown":
    case "ArrowRight":
    case "j":
      return new Command.SelectNextMacrostep()
    case "ArrowUp":
    case "ArrowLeft":
    case "k":
      return new Command.SelectPreviousMacrostep()
    case "Home":
      return new Command.SelectRetainedStart()
    case "End":
      return new Command.ReturnToLive()
    case "Enter":
    case " ":
      return new Command.SelectMacrostep({ seq })
  }
}
