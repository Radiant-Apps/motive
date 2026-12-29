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
  transition: [
    "on(Timeout.Done, Expired, ",
    "({ event, meta }) => ({ eventShape: `{ value: ${String(event.value)} }`, firedAt: meta.receivedAt }))",
  ],
  silent: ["on(Timeout.Done)"],
  heartbeat: [
    "on(Timeout.Done)",
    ".update(Waiting, ({ target }) => ({ beats: target.beats + 1 }))",
    ".restart(Timeout)",
  ],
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
    const primary = live ? "Advance" : "Replay"
    const active = cursor.runs[mode].snapshot.configuration.at(-1)
    const state = (name: string) =>
      h.span
        .class("td-state")
        .attr("aria-current", active === name ? "step" : undefined)
        .children(name, mode === "heartbeat" && h.span.class("td-arrow").children(" ↺"))
    const arrow = () => h.span.class("td-arrow").attr("aria-hidden", "true").children("→")
    const row = (label: string, value: string | number, ink?: string) =>
      h.div(h.dt(label), h.dd.attr("data-ink", ink).children(String(value)))
    const button = (command: Mode | "Advance" | "Replay" | "Reset", label: string, pressed?: boolean) =>
      h.button
        .attrs({
          type: "button",
          "data-command": command,
          "data-primary": command === primary ? "true" : undefined,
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
        h.code
          .class("td-rule")
          .attr("data-mode", mode)
          .children(rules[mode].map((part) => h.span(part))),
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
            h.div.class("td-strip").children(
              h.div
                .class("td-states")
                .attrs({ role: "group", "aria-label": "Active path: " + path })
                .children(
                  mode === "transition" && h.span("Session"),
                  mode === "transition" && arrow(),
                  state("Waiting"),
                  mode === "transition" && arrow(),
                  mode === "transition" && state("Expired"),
                ),
              h.div.class("td-refs").children(
                retired &&
                  h.span
                    .key(String(revision))
                    .class("td-retired")
                    .attr("data-result", last.reason ? "Stale" : undefined)
                    .children(
                      "gen " + retired.revision,
                      last.reason ? h.span("↩ Fenced") : h.span("retired"),
                    ),
                live
                  ? h.span
                      .class("td-live")
                      .children(
                        retired && arrow(),
                        h.span
                          .class("td-armed")
                          .children("gen " + live.revision, h.span("armed · " + live.deadline + " ms")),
                      )
                  : h.span("Disarmed"),
              ),
            ),
            h.dl(
              row(
                "Handler event",
                event ?? (mode === "silent" && retired ? "None (no callback)" : "Not fired yet"),
                event ? "ok" : undefined,
              ),
              h.div(
                h.dt("Last trace"),
                h.dd
                  .key(String(revision))
                  .attrs({
                    "data-result": result,
                    "data-ink": last.reason ? "warn" : result === "Fired" ? "ok" : undefined,
                  })
                  .children(
                    result + (last.reason ? " · " + last.reason : ""),
                    h.span.class("td-seq").children(" · seq " + seq),
                    !last.step?.committed && h.span.class("td-delta").children("+0"),
                  ),
              ),
              mode !== "transition" &&
                row("Waiting entries", waitingEntries + (waitingEntries === 1 ? " (no re-entry)" : "")),
              beats !== undefined && row("Beats", beats),
              firedAt != null && firedAt !== clock && row("Fired at", firedAt + " ms"),
            ),
          ),
      )
  },
})

export const timerDoneExplorable: Pick<Explorable, "title" | "render"> = {
  title,
  render: (h, key) => Panel(h, { key, props: {} }),
}
