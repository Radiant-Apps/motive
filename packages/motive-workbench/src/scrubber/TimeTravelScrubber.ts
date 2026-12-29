import { Command, type DiagramModel, type ReadModel } from "@radiantops/motive-ui"
import { Predicate, Schema } from "effect"
import { Html } from "effect/ui/html"
import type { ForkBranchState, ManualSendRequest, WorkbenchProps } from "../Contracts.js"
import { EventControls, type EventSchemas, type SendEvent } from "../Controls.js"
import { lostCapture, surface } from "../workbench/Html.js"
import type { ForkComparison } from "./ForkEngine.js"
import {
  type Timeline,
  Pointer,
  ScrubDraft,
  idleScrub,
  lagBadge,
  scrubFrame,
  timelineFraction,
  timelineKey,
} from "./ScrubberEngine.js"

export interface LiveSummary {
  readonly activeStates: readonly string[]
  readonly status: string
  readonly lastEventTag?: string
  readonly lastOutcome?: string
}
export interface ForkPanelProps {
  readonly fork: ForkBranchState
  readonly liveHeadSeq: number
  readonly availability: DiagramModel.WorkbenchAvailability
  readonly live?: LiveSummary
  readonly comparison?: ForkComparison
  readonly acceptedEvents: readonly ReadModel.AcceptedEventFact[]
  readonly schemas?: EventSchemas
  readonly onForkSend?: (branchId: string, request: ManualSendRequest) => ReturnType<SendEvent>
  readonly onCloseFork?: (branchId: string) => void
}
export const ForkPanel = surface(
  "MotiveForkPanel",
  Schema.declare<ForkPanelProps>(
    (v): v is ForkPanelProps =>
      Predicate.isObject(v) && Predicate.isObject(v.fork) && Array.isArray(v.acceptedEvents),
  ),
  (h) => {
    const { fork, liveHeadSeq, availability, live, acceptedEvents, onCloseFork, onForkSend, schemas } =
      h.props
    const comparison =
      h.props.comparison?.branchId === fork.branchId &&
      h.props.comparison.live.seq === liveHeadSeq &&
      h.props.comparison.fork.seq === fork.forkSeq
        ? h.props.comparison
        : undefined
    const summary = (title: string, source: LiveSummary | undefined, diverged?: readonly string[]) =>
      h.section.children(
        h.h3.children(title),
        source
          ? h.div.children(
              h.p
                .class("mw-line")
                .children(
                  h.strong.children(source.status),
                  source.lastEventTag && h.code.children(source.lastEventTag),
                  source.lastOutcome && h.span.class("mw-token").children(source.lastOutcome),
                ),
              h.ul
                .class("mw-list")
                .children(
                  source.activeStates.map((path) =>
                    h.li.children(
                      h.code.children(path || "Root"),
                      diverged?.includes(path) && h.span.class("mw-meta").children(" · unique"),
                    ),
                  ),
                ),
            )
          : h.p.class("mw-meta").children("Head details unavailable."),
      )
    const title = `FORK @ #${fork.baseSeq} · SIMULATED`
    return h.section
      .class("mw-fork")
      .attr("aria-label", "Simulated fork comparison")
      .children(
        h.div.class("mw-bar").children(
          h.strong.children(fork.label),
          h.span.class("mw-meta").children(`Branch step #${fork.forkSeq}`),
          onCloseFork &&
            h.button
              .class("mw-close")
              .attr("aria-label", "Close fork")
              .on("click", () => {
                onCloseFork(fork.branchId)
                return "handled"
              })
              .children("×"),
        ),
        h.div
          .class("mw-compare")
          .children(
            summary(title, fork, comparison?.forkOnly),
            summary(
              `${availability === "Ready" ? "LIVE" : "LAST KNOWN"} @ #${liveHeadSeq}`,
              live ?? comparison?.live,
              comparison?.liveOnly,
            ),
          ),
        comparison &&
          h.details.class("mw-differences").children(
            h.summary.children(
              `${comparison.facetDiffs.length} facet changes`,
              comparison.statusChanged && " · status differs",
            ),
            comparison.facetDiffs.map((diff) =>
              h.div
                .class("mw-line")
                .children(
                  h.span.class("mw-token").children(diff.kind),
                  h.code.children(diff.owner || "Root"),
                ),
            ),
          ),
        onForkSend &&
          EventControls(h, {
            key: fork.branchId,
            props: {
              liveHeadSeq,
              acceptedEvents,
              forkLabel: "Simulation only · live is unchanged",
              ...(schemas && { schemas }),
              onSend: (request) => onForkSend(fork.branchId, request),
            },
          }),
      )
  },
)

export interface TimeTravelScrubberProps extends Timeline {
  readonly playing?: boolean
  readonly disabled?: boolean
  readonly onCommand: WorkbenchProps["onCommand"]
  readonly onForkAtStep?: (seq: number) => void
  readonly forkError?: string
  readonly forkPanel?: ForkPanelProps
}
const Message = Schema.Union([
  Pointer,
  Schema.TaggedStruct("Navigate", { command: Command.MacrostepListCommand }),
  Schema.TaggedStruct("Fork", { seq: Schema.Finite }),
])
const ScrubEvent = Schema.TaggedStruct("Preview", { seq: Schema.NullOr(Schema.Int) })

export const TimeTravelScrubber = Html.component({
  name: "MotiveTimeTravelScrubber",
  props: Schema.declare<TimeTravelScrubberProps>(
    (v): v is TimeTravelScrubberProps =>
      Predicate.isObject(v) && typeof v.onCommand === "function" && typeof v.liveHeadSeq === "number",
  ),
  model: ScrubDraft,
  message: Message,
  events: ScrubEvent,
  restore: false,
}).make({
  init: () => idleScrub,
  onPropsChange: (p, before) =>
    p.selectedSeq !== before.selectedSeq ||
    p.pinned !== before.pinned ||
    p.liveHeadSeq !== before.liveHeadSeq ||
    p.retainedStartSeq !== before.retainedStartSeq
      ? { _tag: "Confirm" }
      : undefined,
  update: ($, message) => {
    if ($.props.disabled) return idleScrub
    if (message._tag === "Navigate") {
      $.props.onCommand(message.command)
      return message.command._tag === "ReturnToLive"
        ? $.set(idleScrub).emit({ _tag: "Preview", seq: null })
        : idleScrub
    }
    if (message._tag === "Fork") {
      if ($.model.gesture === null && $.model.seq === null && message.seq === $.props.selectedSeq)
        $.props.onForkAtStep?.(message.seq)
      return $.model
    }
    const frame = scrubFrame($.props, $.model, message)
    if (frame.command) {
      const accepted = $.props.onCommand(frame.command)
      if (accepted === false && frame.command._tag !== "PreviewMacrostep")
        return $.set(idleScrub).emit({ _tag: "Preview", seq: null })
      if (frame.command._tag === "PreviewMacrostep")
        return $.set(frame.draft).emit({ _tag: "Preview", seq: frame.command.seq })
      if (frame.command._tag === "ReleaseMacrostep") {
        const atLive = !$.props.pinned && frame.command.seq === $.props.liveHeadSeq
        return $.set(frame.draft).emit({ _tag: "Preview", seq: atLive ? null : frame.command.seq })
      }
      if (message._tag === "Cancel") return $.set(frame.draft).emit({ _tag: "Preview", seq: null })
    }
    return frame.draft
  },
  view(h, draft) {
    const p = h.props
    const start = p.retainedStartSeq
    const end = p.liveHeadSeq
    const seq = Math.max(start, Math.min(end, draft.seq ?? p.selectedSeq))
    const ratio = draft.fraction ?? timelineFraction(p, seq)
    const track = h.id("track")
    const position = draft.seq === null ? p : { ...p, selectedSeq: seq, pinned: seq !== end }
    const badge = draft.seq !== null && seq === end ? "PREVIEW" : lagBadge(position)
    const button = (label: string, text: string, command: Command.MacrostepListCommand, disabled = false) =>
      h.button
        .attrs({ type: "button", "aria-label": label, title: label })
        .disabled(disabled || p.disabled === true)
        .on("click", { _tag: "Navigate", command })
        .children(text)
    const playing = p.playing === true
    const replay = !p.pinned || seq === end
    return h.div.class("mw-transport").children(
      h.div.class("mw-transport-bar").children(
        h.div
          .class("mw-transport-buttons")
          .attr("role", "group")
          .attr("aria-label", "Playback")
          .children(
            button("Oldest step", "|‹", new Command.SelectRetainedStart(), seq === start),
            button("Previous step", "‹", new Command.SelectPreviousMacrostep(), seq === start),
            playing
              ? button("Pause", "Ⅱ", new Command.PauseTimeline())
              : button(
                  replay ? "Replay" : "Play",
                  "▶",
                  replay ? new Command.ReplayTimeline() : new Command.PlayTimeline(),
                  start === end,
                ),
            button("Next step", "›", new Command.SelectNextMacrostep(), seq === end),
            button("Live", "›|", new Command.ReturnToLive(), !p.pinned && !draft.gesture),
          ),
        h.div
          .id(track)
          .class("mw-track")
          .attrs({
            role: "slider",
            tabindex: p.disabled ? "-1" : "0",
            "aria-label": "Timeline",
            "aria-orientation": "horizontal",
            "aria-valuemin": String(start),
            "aria-valuemax": String(end),
            "aria-valuenow": String(seq),
            "aria-valuetext": `Step ${seq}, ${badge}`,
            "aria-disabled": p.disabled ? "true" : "false",
          })
          .style({ "--mw-position": `${ratio * 100}%` })
          .on(
            "pointerdown",
            (e) => {
              if (p.disabled || e.button !== 0 || draft.gesture || typeof document === "undefined") return
              const bounds = document.getElementById(track)?.getBoundingClientRect()
              if (!bounds || bounds.width <= 0) return
              return {
                _tag: "Press",
                pointerId: e.pointerId,
                x: e.x,
                left: bounds.left,
                width: bounds.width,
              }
            },
            { capturePointer: true, preventDefault: true },
          )
          .on("pointermove", ({ pointerId, x }) =>
            draft.gesture ? { _tag: "Move", pointerId, x } : undefined,
          )
          .on("pointerup", ({ pointerId, x }) => ({ _tag: "Release", pointerId, x }))
          .on("pointercancel", ({ pointerId }) => ({ _tag: "Cancel", pointerId }))
          .prop("onlostpointercapture", lostCapture)
          .on(
            "keydown",
            (e) => {
              if (e.alt || e.ctrl || e.meta || e.composing) return
              const command = timelineKey(e.key, seq)
              return command ? { _tag: "Navigate", command } : undefined
            },
            { preventDefault: true },
          )
          .children(h.span.class("mw-track-line"), h.span.class("mw-thumb")),
        end > 0 && h.span.class("mw-seq").children(`#${seq}`),
        h.span
          .class("mw-badge")
          .attr("data-live", String(badge === "LIVE"))
          .children(badge),
        p.onForkAtStep &&
          h.button
            .class("mw-fork-here")
            .attr("type", "button")
            .disabled(p.disabled === true || draft.gesture !== null || draft.seq !== null)
            .on("click", { _tag: "Fork", seq })
            .children("Fork Here"),
      ),
      h.div.class("mw-fork-error mw-error").attr("role", "status").children(p.forkError),
      p.forkPanel && ForkPanel(h, { key: p.forkPanel.fork.branchId, props: p.forkPanel }),
    )
  },
})
