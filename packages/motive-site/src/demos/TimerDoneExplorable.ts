import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../contracts.js"
import {
  describeTimerDone,
  interval,
  modes,
  startTimerDone,
  stepTimerDone,
  type Mode,
} from "./timerDone/model.js"
import { styles } from "./timerDone/styles.js"

const title = "Compare Timer.Done dispositions and stale-ref fencing"
const labels = { transition: "Transition", silent: "Silent spend", heartbeat: "Heartbeat" }
const rules = {
  transition: ["on(Timeout.Done, Expired, capture)"],
  silent: ["on(Timeout.Done)"],
  heartbeat: ["on(Timeout.Done)", ".update(Waiting, recordBeat)", ".restart(Timeout)"],
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("TimerDoneCursor")({}) {
  runs = startTimerDone()
}

const Panel = Html.component({
  name: "TimerDoneExplorable",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, mode: Schema.Literals(modes), revision: Schema.Int }),
  message: Schema.Literals([...modes, "Advance", "Replay", "Reset"]),
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), mode: "transition", revision: 0 }),
  update: ({ model }, command) => {
    if (command === "transition" || command === "silent" || command === "heartbeat")
      return { ...model, mode: command }
    model.cursor.runs = stepTimerDone(model.cursor.runs, model.mode, command)
    return { ...model, revision: model.revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor, mode, revision }) {
    const { path, waitingEntries, beats, firedAt, event, clock, seq, live, retired, last } =
      describeTimerDone(cursor.runs[mode], mode)
    const result = last.op === "make" ? "Boot" : last.outcome === "Step" ? "Fired" : last.outcome
    const generation = (timer: { readonly revision: number }) => "Timeout · gen " + timer.revision
    const row = (label: string, value: string | number, ink?: string) =>
      h.div(h.dt(label), h.dd.attr("data-ink", ink).children(String(value)))
    const button = (command: Mode | "Advance" | "Replay" | "Reset", label: string, pressed?: boolean) =>
      h.button
        .attrs({
          type: "button",
          "data-command": command,
          "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
        })
        .disabled(command === "Replay" && !retired)
        .on("click", command)
        .children(label)
    return h.div
      .class("td-panel")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "timer-done" })
      .children(
        h.div.class("td-head").children(
          h.div
            .class("td-modes")
            .attrs({ role: "group", "aria-label": "Timer.Done rule" })
            .children(modes.map((id) => button(id, labels[id], mode === id))),
          h.div
            .class("td-clock")
            .children(h.span.class("ms-sr-only").children("Virtual clock "), clock + " ms · seq " + seq),
        ),
        h.code.class("td-rule").children(rules[mode].map((part) => h.span(part))),
        h.div
          .class("td-actions")
          .children(
            button("Advance", "Advance +" + interval + " ms"),
            button("Replay", "Replay retired ref" + (retired ? " · gen " + retired.revision : "")),
            button("Reset", "Reset"),
          ),
        h.div
          .class("td-evidence")
          .attr("role", "status")
          .children(
            h.dl(
              row("Active path", path, "accent"),
              row("Waiting entries", waitingEntries),
              beats === undefined
                ? row("Fired at", firedAt == null ? "Pending" : firedAt + " ms")
                : row("Beats", beats),
              row(
                "Handler event",
                event ??
                  (mode === "silent" && retired ? "Bare on(Timeout.Done) (no callback)" : "Not fired yet"),
                event ? "ok" : undefined,
              ),
            ),
            h.dl(
              row("Armed timer", live ? generation(live) : "None (disarmed)", live ? "accent" : undefined),
              row("Deadline", live ? live.deadline + " ms" : "None"),
              row("Retired ref", retired ? generation(retired) : "None"),
              h.div(
                h.dt("Last trace entry"),
                h.dd
                  .key(String(revision))
                  .attrs({
                    "data-result": result,
                    "data-ink": last.reason ? "warn" : result === "Fired" ? "ok" : undefined,
                  })
                  .children(
                    result + (last.reason ? " · " + last.reason : "") + " · seq " + seq,
                    !last.step?.committed && h.span.class("td-delta").children("+0"),
                  ),
              ),
            ),
          ),
      )
  },
})

export const timerDoneExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
