import type { LessonBeatSnapshot, LessonLogEntry } from "../contracts.js"
import { scrollRegion, type SiteView } from "./Html.js"
import { TactileCall } from "./TactileCall.js"

export function CallSwitchboard<Msg>(
  h: SiteView<Msg>,
  desk: NonNullable<LessonBeatSnapshot["switchboard"]>,
  actions: LessonBeatSnapshot["actions"],
  finale: boolean,
  dispatch: (id: string) => Msg,
  reset: Msg,
) {
  return h.div.class("ms-switchboard").children(
    h.div
      .class("ms-engine-bar")
      .children(
        h.strong("StatechartEngine.layerMemory"),
        h.span(desk.chart + " registered"),
        finale &&
          h.button
            .attrs({ type: "button", "data-action": "run" })
            .on("click", dispatch("run"))
            .children("Run program"),
        h.button
          .class("ms-reset")
          .attr("type", "button")
          .on("click", reset)
          .children("Close scope & reset"),
      ),
    h.div.class("ms-call-lines").children(
      desk.lines.map(({ id, seq, configuration, outcome }) => {
        const selected = id === desk.focus
        const level =
          seq === null
            ? "Unborn"
            : configuration.includes("Connected.Live")
              ? "Live"
              : configuration.includes("Connected.Muted")
                ? "Muted"
                : "Idle"
        return h.div
          .key(id)
          .class("ms-call-line")
          .attrs({ role: "group", "aria-label": id, "data-line-id": id, "data-focused": String(selected) })
          .children(
            h.div.class("ms-line-head").children(
              h.button
                .attrs({
                  type: "button",
                  "aria-pressed": selected ? "true" : "false",
                  title: "Focus diagram on " + id,
                })
                .on("click", dispatch(id))
                .children(id),
              h.span("seq ", seq === null ? "none" : "#" + seq),
            ),
            TactileCall(h, level, "start()", () => dispatch(id + ".start")),
            h.div
              .class("ms-line-controls")
              .children(
                actions
                  .filter((item) => item.id.startsWith(id + ".") && item.id !== id + ".start")
                  .map((item) =>
                    h.button
                      .key(item.id)
                      .attrs({ type: "button", "data-action": item.label })
                      .disabled(!item.enabled)
                      .on("click", dispatch(item.id))
                      .children(item.label),
                  ),
              ),
            h.div
              .class("ms-line-status")
              .attrs({ role: "status", "aria-atomic": "true", "data-outcome": outcome })
              .children(
                h.strong(outcome),
                seq !== null && h.code(JSON.stringify(configuration).replaceAll(",", ", ")),
              ),
          )
      }),
    ),
  )
}

export function CallLog<Msg>(h: SiteView<Msg>, logs: readonly LessonLogEntry[]) {
  return h.div.class("ms-program-output").children(
    h.strong("Effect.log"),
    scrollRegion(h, String(logs.at(-1)?.fiberId))
      .attr("class", "ms-call-log")
      .attrs({ role: "log", "aria-label": "Effect log", tabindex: "0" })
      .children(
        logs.map(({ timestamp, level, fiberId, message }, index) =>
          h.div
            .key(fiberId + "-" + index)
            .attr("data-reveal", index === logs.length - 1 ? "" : undefined)
            .children(
              h.time.attr("datetime", timestamp).children(timestamp.slice(11, 23) + " UTC"),
              h.span(level + " · Fiber #" + fiberId),
              h.code(
                message.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" "),
              ),
            ),
        ),
      ),
  )
}
