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

const readings = { Call: "Ready", Idle: "Standby", Live: "Mic active", Muted: "Mic off" }

export function callReading(level: Level | "Unborn") {
  return level === "Unborn" ? level : level + " · " + readings[level]
}

export function Microphone<Msg>(h: SiteView<Msg>, level: Level | "Unborn") {
  return h.svg
    .attrs({
      viewBox: "0 0 36 48",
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
    )
}

export function TactileCall<Msg>(
  h: SiteView<Msg>,
  level: Level | "Unborn",
  action: string | undefined,
  dispatch: (id: string) => Msg,
) {
  const readout = callReading(level)
  return h.div
    .class("ms-call")
    .attr("data-level", level)
    .children(
      Microphone(h, level),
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
