import { Command } from "@radiantops/motive-ui"
import { Predicate, Schema } from "effect"
import { Html } from "effect/ui/html"
import type { WorkbenchProps } from "../Contracts.js"
import { lagBadge } from "../scrubber/ScrubberEngine.js"

export type StatusBarProps = Pick<
  WorkbenchProps,
  | "selectedSeq"
  | "liveHeadSeq"
  | "retainedStartSeq"
  | "pinned"
  | "availability"
  | "paintMode"
  | "inspection"
  | "unavailable"
  | "historyError"
  | "onCommand"
> & {
  readonly controlsOpen?: boolean
  readonly shortcutsOpen?: boolean
  readonly sendId?: string
  readonly keysId?: string
}
const Disclosure = Schema.Literals(["controls", "shortcuts"])
export const StatusBar = Html.component({
  name: "MotiveStatusBar",
  props: Schema.declare<StatusBarProps>(
    (v): v is StatusBarProps =>
      Predicate.isObject(v) && typeof v.onCommand === "function" && typeof v.pinned === "boolean",
  ),
  model: Schema.Null,
  message: Disclosure,
  events: Disclosure,
  restore: false,
}).make({
  init: () => null,
  update: ($, action) => $.emit(action),
  view(h) {
    const p = h.props
    const badge = lagBadge(p)
    const now = p.inspection?.views.now
    const summary =
      now &&
      (now.snapshot._tag === "Running" ? "" : now.snapshot._tag + " · ") +
        now.snapshot.configuration.length +
        " active" +
        (p.inspection?.selected.matchesChart === false ? " · Rules unavailable for this step" : "")
    const notice = p.historyError ?? (p.unavailable && `Cannot show this ${p.unavailable.toLowerCase()}`)
    const toggle = (mode: "model" | "observed", label: string) =>
      h.button
        .attrs({ type: "button", "aria-pressed": p.paintMode === mode ? "true" : "false" })
        .on("click", () => {
          p.onCommand(mode === "model" ? new Command.ShowModelPaint() : new Command.ShowObservedPaint())
          return undefined
        })
        .children(label)
    return h.header
      .class("mw-status")
      .attr("aria-label", "Workbench status")
      .children(
        h.div.class("mw-status-group").children(
          h.span
            .class("mw-badge")
            .attr("data-live", String(badge === "LIVE"))
            .children(badge),
          p.liveHeadSeq > 0 && h.span.class("mw-seq").children(`#${p.selectedSeq}`),
          (p.pinned || (p.historyError && p.availability === "Ready")) &&
            h.button
              .attrs({ type: "button", "aria-label": "Return to live", title: "Return to live (End)" })
              .disabled(p.availability !== "Ready")
              .on("click", () => {
                p.onCommand(new Command.ReturnToLive())
                return undefined
              })
              .children("Live ↗"),
          !notice && h.span.class("mw-meta").children(summary ?? "Awaiting head"),
          // Keep the announced element while its neighbours come and go. A
          // screen reader misses a change that arrives with a new element.
          h.span
            .key("health")
            .class("mw-health")
            .children(
              !notice &&
                now?.coherentHeadStorageStatus !== "running" &&
                h.span
                  .class("mw-storage")
                  .children(`Storage · ${now?.coherentHeadStorageStatus ?? "unknown"}`),
              h.span
                .key("status")
                .class("mw-availability")
                .attrs({
                  role: "status",
                  "data-status": p.historyError ? "History" : (p.unavailable ?? p.availability),
                })
                .children(
                  notice ?? p.availability,
                  p.unavailable === "Step" && p.availability !== "Ready" && ` · ${p.availability}`,
                ),
            ),
        ),
        h.div.class("mw-status-actions").children(
          h.div
            .class("mw-segment")
            .attrs({ role: "group", "aria-label": "Diagram paint" })
            .children(toggle("model", "Model"), toggle("observed", "Observed")),
          h.button
            .attrs({
              type: "button",
              id: p.sendId,
              "aria-expanded": p.controlsOpen ? "true" : "false",
              "aria-keyshortcuts": "s",
            })
            .on("click", "controls")
            .children("Send ", h.kbd.children("s")),
          h.button
            .attrs({
              type: "button",
              id: p.keysId,
              "aria-expanded": p.shortcutsOpen ? "true" : "false",
              "aria-keyshortcuts": "?",
            })
            .on("click", "shortcuts")
            .children("Keys ", h.kbd.children("?")),
        ),
      )
  },
})
