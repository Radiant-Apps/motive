import { ReadModel } from "@radiantops/motive-ui"
import { anatomyFor } from "@radiantops/motive-workbench/Diagram"
import type { LessonBeat, LessonBeatSnapshot } from "../contracts.js"
import type { SiteView } from "./Html.js"

export type Level = "Call" | "Idle" | "Live" | "Muted"

const actions = {
  Call: [],
  Idle: ["Connect"],
  Live: ["Mute", "HangUp"],
  Muted: ["HangUp", "Unmute"],
} as const

export function callAction(beat: LessonBeat, snapshot: LessonBeatSnapshot, level: Level) {
  if (!beat.chart || level === "Call") return
  // The simulator also lets readers try refused events. The monitor only
  // offers a command owned by the active leaf or one of its ancestors.
  const { edges } = anatomyFor(ReadModel.projectStatechart(beat.chart))
  return actions[level].find(
    (id) =>
      snapshot.actions.some((a) => a.enabled && a.id === id) &&
      edges.some(
        ({ fact, label }) =>
          fact && label === id && snapshot.activePaths.includes(fact.identity.sourcePath),
      ),
  )
}

// A fixed sample keeps the meter in sync with the simulation, including SSR.
const sample = [5, 8, 13, 7, 18, 25, 16, 9, 14, 20, 10, 6, 12, 24, 30, 21, 12, 16, 8, 5, 7]
const readings = { Call: "Ready", Idle: "Standby", Live: "-12 dB", Muted: "Mic off" }

export function TactileCall<Msg>(
  h: SiteView<Msg>,
  level: Level | "Unborn",
  action: string | undefined,
  dispatch: (id: string) => Msg,
) {
  const readout = level === "Unborn" ? level : level + " · " + readings[level]
  return h.div
    .class("ms-call")
    .attr("data-level", level)
    .children(
      h.svg
        .attrs({
          viewBox: "0 0 168 48",
          "aria-hidden": "true",
          fill: "none",
          stroke: "currentColor",
          "stroke-linecap": "round",
          "stroke-width": "2",
        })
        .children(
          h.rect.attrs({ x: "12", y: "10", width: "12", height: "20", rx: "6" }),
          h.path.attrs({ d: "M7 23a11 11 0 0 0 22 0M18 34v5m-5 0h10" }),
          level === "Muted" && [
            h.path.attrs({ d: "M5 10l26 26", stroke: "var(--ms-well)", "stroke-width": "6" }),
            h.path.attrs({ d: "M5 10l26 26", class: "ms-call-slash", "stroke-width": "3" }),
          ],
          h.path.attrs({
            d: "M37.5 5v38M44 8h120M44 40h120",
            stroke: "var(--ms-hairline)",
            "stroke-width": "1",
          }),
          h.path.attrs({
            d: "M44 5v3m30-3v3m30-3v3m30-3v3m30-3v3",
            stroke: "var(--ms-border)",
            "stroke-width": "1",
          }),
          sample.map((height, i) => {
            const size = level === "Live" ? height : 2
            return h.rect.attrs({
              class: "ms-call-bar",
              x: String(42 + i * 6),
              y: String(40 - size),
              width: "4",
              height: String(size),
              rx: "1",
              stroke: "none",
              fill: "currentColor",
            })
          }),
        ),
      h.strong.attr("role", "status").children(readout),
      h.button
        .class("ms-call-action")
        .attrs({
          type: "button",
          "data-call-action": action,
          "aria-label": (action ?? "No action available") + " · " + readout,
        })
        .disabled(!action)
        .on("click", () => (action ? dispatch(action) : undefined))
        .children(action ?? "No action"),
    )
}
