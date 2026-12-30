import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../../contracts.js"
import { Bench, command } from "./model.js"
import { styles } from "./styles.js"

const delayLabel = "Delay (restarts)"
const title = "Restart and cancel the Lease timer"
const ms = (time: number) => time + " ms"
const Panel = Html.component({
  name: "LeaseClock",
  props: Schema.Struct({}),
  model: Schema.Struct({ bench: Bench, revision: Schema.Int }),
  message: command,
  restore: false,
}).make({
  init: () => ({ bench: new Bench(), revision: 0 }),
  update: ({ model }, action) => ({ bench: model.bench.step(action), revision: model.revision + 1 }),
  head: () => [HtmlHead.style(styles)],
  view(h, { bench }) {
    const { path, entries, active, live, armedAt, clock, seq, last } = bench.read()
    const due = live?.deadline
    const retired = bench.retired
    // Keep both the original and replacement deadlines on the same scale.
    const marks = retired.map(({ timer }) => timer.deadline!)
    const left = Math.floor(Math.min(clock, ...marks) / 2400) * 2400
    const interval = Math.max(3, Math.ceil((Math.max(clock, due ?? clock, ...marks) - left) / 800)) * 200
    const position = (at: number) => ((at - left) / (interval * 4)) * 100 + "%"
    const button = (action: typeof command.Type, label: string, pressed?: boolean) => {
      const key = typeof action === "string" ? action : "fire"
      return h.button
        .key(key)
        .attrs({
          type: "button",
          "data-command": key,
          "data-primary": key === (active ? "advance" : "reset") ? "" : undefined,
          "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
        })
        .disabled(!active && key !== "reset" && key !== "fire")
        .on("click", action)
        .children(label)
    }
    const trace = last.outcome + (last.reason ? " · " + last.reason : "")
    const handled = last.op === "send" && last.step ? " · " + last.step.outcome : ""
    return h.div
      .class("lease")
      .attrs({ "data-explorable": "lease", role: "group", "aria-label": title })
      .children(
        h.div
          .class("lease-head")
          .children(
            h.div
              .class("lease-life")
              .children(
                h.strong(path),
                h.span("Holding entries: " + entries),
                active && (active.heartbeat || active.beats > 0) && h.span("Beats: " + active.beats),
              ),
            button("reset", "Reset"),
          ),
        h.div.class("lease-clock").children(
          h.div
            .class("lease-times")
            .children(
              h.div(h.span("Now"), h.strong(ms(clock))),
              h.div(
                h.span(due !== undefined ? "Due" : "Lease"),
                h.strong(due !== undefined ? ms(due) : "Disarmed"),
              ),
            ),
          h.div
            .class("lease-rail")
            .attr("aria-hidden", "true")
            .style({
              "--now": position(clock),
              "--due": position(due ?? clock),
            })
            .children(
              h.div.class("lease-track").children(
                due !== undefined && h.span.class("lease-remaining"),
                marks.map((at, i) =>
                  h.span
                    .key(String(retired[i]!.timer.revision))
                    .class("lease-ghost")
                    .style({ left: position(at) }),
                ),
                due !== undefined && h.span.class("lease-flag"),
                h.span.class("lease-needle"),
              ),
              h.div
                .class("lease-scale")
                .children([0, 1, 2, 3, 4].map((i) => h.span(String(left + i * interval)))),
            ),
          h.div
            .class("lease-live")
            .children(
              live && due !== undefined
                ? [
                    h.strong("Lease · gen " + live.revision),
                    h.span("Armed at " + ms(armedAt!)),
                    h.span(ms(due - clock) + " left"),
                  ]
                : h.strong(active ? "Disarmed (in Holding)" : "Lease expired"),
            ),
        ),
        h.div
          .class("lease-controls")
          .children(
            h.div
              .class("lease-actions")
              .children(
                button("advance", "Advance +600 ms"),
                button("deadline", due !== undefined ? "Advance to deadline" : "Advance +1600 ms"),
                button("restart", "Restart Lease"),
                button("cancel", "Cancel Lease"),
              ),
            h.div
              .class("lease-options")
              .children(
                h.div
                  .attrs({ role: "group", "aria-label": "on(Lease.Done)" })
                  .children(
                    h.code("on(Lease.Done)"),
                    button("expire", "Expire", !!active && !active.heartbeat),
                    button("heartbeat", "Heartbeat", active?.heartbeat ?? false),
                  ),
                h.div
                  .attrs({ role: "group", "aria-label": delayLabel })
                  .children(
                    h.span(delayLabel),
                    button("long", "1600 ms", active?.durationMs === 1600),
                    button("short", "800 ms", active?.durationMs === 800),
                  ),
              ),
          ),
        h.div
          .class("lease-trace")
          .attr("role", "status")
          .children(
            h.div(
              h.span("Last trace"),
              h.strong(trace + handled + (bench.alreadyUnarmed ? " (no-op)" : "")),
              h.span(last.step?.committed ? "Committed" : "No commit"),
            ),
            h.code("seq " + seq, h.span("+" + bench.delta)),
            h.span
              .class("ms-sr-only")
              .children(
                path +
                  ", " +
                  ms(clock) +
                  (live ? ", gen " + live.revision + " due " + ms(due!) : ", disarmed"),
              ),
          ),
        h.div.class("lease-history").children(
          h.strong("Retired refs"),
          retired.length === 0 && h.span("Restart or cancel Lease to try firing its old ref."),
          retired.map(({ timer, reason, verdict }) =>
            h.div
              .key(timer.ref)
              .class("lease-row")
              .children(
                h.div(
                  h.strong("gen " + timer.revision),
                  h.span("due " + ms(timer.deadline!)),
                  h.span(reason),
                ),
                button({ ref: timer.ref }, "Fire gen " + timer.revision),
                verdict && h.code.key(verdict).children(verdict),
              ),
          ),
        ),
      )
  },
})

export const leaseClock: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Restart at 600 ms to move the deadline from 1600 ms to 2200 ms. Fire the retired ref before and after cancellation to compare Superseded with NotArmed. Cancel twice, rearm, or run heartbeats without re-entering Holding.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
