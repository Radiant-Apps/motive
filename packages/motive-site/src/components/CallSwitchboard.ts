import type { CallLine, LessonBeatSnapshot, LessonLogEntry } from "../contracts.js"
import type { SiteView } from "./Html.js"
import { callReading, Microphone } from "./TactileCall.js"

function leaf({ seq, configuration }: CallLine) {
  if (seq === null) return "Unborn"
  if (configuration.includes("Connected.Live")) return "Live"
  if (configuration.includes("Connected.Muted")) return "Muted"
  return "Idle"
}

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
      desk.lines.map((line) => {
        const { id, seq } = line
        const level = leaf(line)
        return h.button
          .key(id)
          .class("ms-call")
          .attrs({
            type: "button",
            "data-level": level,
            "data-line-id": id,
            "aria-pressed": id === desk.focus ? "true" : "false",
            title: "Focus diagram on " + id,
          })
          .on("click", dispatch(id))
          .children(
            h.span.class("ms-line-id").children(id),
            h.strong(Microphone(h, level), callReading(level)),
            seq !== null && h.span.class("ms-line-seq").children("#" + seq),
          )
      }),
      desk.lines.map(({ id, seq, configuration, outcome }) =>
        h.div
          .key(id + "-commands")
          .class("ms-call-line")
          .attrs({ role: "group", "aria-label": id, "data-focused": String(id === desk.focus) })
          .children(
            h.div
              .class("ms-line-controls")
              .children(
                actions
                  .filter((item) => item.id.startsWith(id + "."))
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
          ),
      ),
    ),
  )
}

export function CallLog<Msg>(h: SiteView<Msg>, logs: readonly LessonLogEntry[]) {
  const start = Math.max(0, logs.length - 3)
  return h.div.class("ms-program-output").children(
    h.strong("Effect.log"),
    h.div
      .class("ms-call-log")
      .attrs({ role: "log", "aria-label": "Effect log" })
      .children(
        logs
          .slice(start)
          .map(({ timestamp, level, fiberId, message }, index) =>
            h.div
              .key(fiberId + "-" + (start + index))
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
