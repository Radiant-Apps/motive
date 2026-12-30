import { DateTime, Duration, Hash, Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { holdChart } from "../../lessons/wave2b/timerSources.js"
import {
  describeHold,
  describeRace,
  startAt,
  startHold,
  startRace,
  stepHold,
  stepRace,
  timers,
} from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Content = View.Content<string>
const minute = 60000
const clock = (time: number) => new Date(time).toISOString().slice(11, 19) + "Z"
const short = (time: number) => clock(time).slice(0, 5) + "Z"

const lines = holdChart.split("\n")
const line = (needle: string) => lines.findIndex((l) => l.includes(needle)) + 1
const locations = {
  reserve: line("on(Reserve,"),
  again: lines.findLastIndex((l) => l.includes("on(Reserve,")) + 1,
  arm: line("arm(HoldExpiry)"),
  confirm: line("on(Confirm,"),
  release: line("on(Release,"),
  expire: line("on(HoldExpiry.Done,"),
}
const highlights =
  Object.values(locations)
    .map(
      (n) => '#state-lifetime:has(.ht-source [data-rule="' + n + '"]) .ms-code-line[data-line="' + n + '"]',
    )
    .join(",") + "{border-inline-start-color:var(--ms-accent);background:var(--ms-accent-subtle)}"

function button(h: UI, id: string, label: string, enabled = true, pressed?: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(!enabled)
    .on("click", id)
    .children(pressed === undefined ? label : h.span(label))
}

function lab<S>(
  id: string,
  title: string,
  outcome: string,
  start: () => S,
  step: (s: S, id: string) => S,
  draw: (h: UI, state: S) => Content,
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "/Cursor")({}) {
    current = start()
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      cursor.current = step(cursor.current, command)
      return { cursor, revision: revision + 1 }
    },
    head: () =>
      id === "hold-lifetime"
        ? [HtmlHead.style(styles + "@layer site-components {" + highlights + "}")]
        : [],
    view(h, { cursor }) {
      return h.div
        .class("ht-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(
          h.div.class("ht-header").children(h.h3(title), button(h, "reset", "Reset")),
          draw(h, cursor.current),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function field(h: UI, name: string, value: Content | string) {
  return h.div(h.dt(name), h.dd(value))
}

function ref(h: UI, timer: { ref: string; revision: number } | undefined) {
  if (!timer) return "None"
  const suffix = (Hash.string(timer.ref) >>> 0).toString(16).padStart(8, "0").slice(-6)
  return h.code.attr("title", timer.ref).children("gen " + timer.revision + " · " + suffix)
}

function diagram(h: UI, active: string, remaining: number | undefined) {
  const node = (name: string) =>
    h.span
      .class("ht-node")
      .attr("aria-current", active === name ? "step" : undefined)
      .children(
        name === "Held" && remaining !== undefined ? "Held · " + remaining + "m left" : name,
        name === "Held" && h.code("arm(HoldExpiry)"),
      )
  const arrow = (text: string) => h.span.class("ht-route").attr("aria-hidden", "true").children(text)
  return h.div
    .class("ht-map")
    .attrs({ role: "group", "aria-label": "Active state " + active, "data-active": active })
    .children(
      node("Available"),
      arrow("⇄"),
      node("Held"),
      h.div
        .class("ht-ends")
        .children(h.div(arrow("→"), node("Confirmed")), h.div(arrow("⇄"), node("Expired"))),
    )
}

function holdHint({ last, active, order, live }: ReturnType<typeof describeHold>) {
  if (last.outcome === "Stale")
    return live
      ? "The old wake can’t expire the new hold. " + order + " still has the seat."
      : "The old wake arrived after the hold ended. The seat is still " + active + "."
  if (last.outcome === "Noop")
    return live
      ? "The clock moved forward. The original deadline still applies."
      : "The clock moved forward with no timer armed."
  switch (active) {
    case "Available":
      return "Click Reserve seat to enter Held and arm HoldExpiry."
    case "Held":
      return "Confirm or release the seat before the deadline, or advance until it expires."
    case "Expired":
      return "Reserve the seat again to start a fresh hold."
    default:
      return "The seat is confirmed. Try firing the retired ref."
  }
}

function holdOutcome({ last, active }: ReturnType<typeof describeHold>) {
  if (last.outcome === "Stale") return "The ref check stopped this wake before any rule ran."
  if (last.outcome === "Noop") return "No deadline was due. No rule ran."
  if (last.op === "make") return "The chart started in Available."
  if (active === "Held") return "Entering Held armed HoldExpiry."
  if (active === "Expired") return "HoldExpiry fired."
  return "Leaving Held cancelled HoldExpiry."
}

export const holdLab = lab(
  "hold-lifetime",
  "Seat hold and late wakes",
  "Reserve a seat, then confirm or release it. Fire the retired ref before and after another reservation.",
  startHold,
  stepHold,
  (h, run) => {
    const hold = describeHold(run)
    const { active, order, last, previous, live, rules } = hold
    const available = active === "Available"
    const held = active === "Held"
    const now = DateTime.toEpochMillis(run.now)
    const deadline = live?.deadline
    const remaining = deadline === undefined ? undefined : (deadline - now) / minute
    return h.div.children(
      diagram(h, active, remaining),
      h.div
        .class("ht-actions")
        .children(
          h.div
            .class("ht-buttons")
            .children(
              button(h, "reserve", "Reserve seat", available || active === "Expired"),
              button(h, "confirm", "Confirm", held),
              button(h, "release", "Release", held),
              button(h, "fire", "Fire retired ref", !!previous),
            ),
          h.div
            .class("ht-buttons", "ht-advance")
            .children(["5", "10", "15"].map((n) => button(h, n, "Advance +" + n + " min"))),
        ),
      h.div
        .class("ht-evidence")
        .attr("role", "status")
        .children(
          h.div
            .class("ht-status")
            .children(
              h.strong(active + (order ? " (" + order + ")" : "")),
              h.code(clock(now)),
              h.span(
                deadline === undefined
                  ? "No deadline"
                  : "Deadline " + clock(deadline) + " (" + remaining + "m left)",
              ),
              h.span("seq " + run.snapshot.seq),
            ),
          h.div.class("ht-hint").children(holdHint(hold)),
          h.div.class("ht-trace").children(
            h.div.children(
              h.strong
                .class("ht-outcome")
                .attr("data-outcome", last.outcome)
                .children(last.outcome + (last.reason ? " · " + last.reason : "")),
              h.div(holdOutcome(hold)),
            ),
            h.dl
              .class("ht-fields")
              .children(field(h, "Live ref", ref(h, live)), field(h, "Retired ref", ref(h, previous))),
          ),
          rules.length > 0 &&
            h.div.class("ht-source").children(
              h.span("holdChart.ts"),
              rules.map((key) => {
                const n = locations[key]
                return h.code.attr("data-rule", String(n)).children(
                  h.span(String(n)),
                  key === "expire"
                    ? lines
                        .slice(n - 1, n + 2)
                        .map((l) => l.trim())
                        .join(" ")
                        .replace(", }", " }")
                    : lines[n - 1]!.trim(),
                )
              }),
            ),
        ),
      h.div
        .class("ht-presets")
        .attrs({ role: "group", "aria-label": "Replay a scenario" })
        .children(
          h.strong("Try a scenario"),
          button(h, "expiry", "Expire after 15m"),
          button(h, "early", "Confirm early → NotArmed"),
          button(h, "replace", "Release + re-reserve → Superseded"),
        ),
    )
  },
)

const start = DateTime.toEpochMillis(startAt)
function ruler(h: UI, { now, rows }: ReturnType<typeof describeRace>) {
  const position = (time: number) => ({ "--pos": ((time - start) / (25 * minute)) * 100 + "%" })
  return h.div
    .class("ht-ruler")
    .attr("aria-hidden", "true")
    .children(
      h.div.class("ht-track").children(
        h.div.class("ht-pins").children(
          rows.map(({ clock: kind, deadline, tag }) =>
            h.div
              .key(tag)
              .class("ht-pin")
              .style(position(deadline))
              .attr("data-kind", kind)
              .children(h.span(tag + " · " + short(deadline))),
          ),
          h.div
            .class("ht-pin")
            .attrs({ "data-kind": "now", "data-start": String(now === start) })
            .style(position(now))
            .children(h.span("Now", h.span(short(now)))),
        ),
        h.div
          .class("ht-axis")
          .children([0, 5, 10, 15, 20, 25].map((n) => h.span(short(start + n * minute)))),
      ),
    )
}

const cutoff = DateTime.formatIso(timers.WindowCutoff).replace(".000Z", "Z")

export const cutoffLab = lab(
  "cutoff-race",
  "Crash recovery and a snapshot fork",
  "Compare the same reservation after a crash and a fork. Advance to the first deadline to see which timer survives.",
  startRace,
  stepRace,
  (h, state) => {
    const { checkpoint, branch, run } = state
    const race = describeRace(state)
    const { now, rows, active, expired } = race
    const ready = active === "Held"
    const message = expired
      ? 'Expired · reason "' +
        expired.reason +
        '". ' +
        (expired.reason === "window-cutoff"
          ? "WindowCutoff fired and cancelled HoldExpiry."
          : "HoldExpiry fired and cancelled WindowCutoff.")
      : branch === "fork"
        ? "The fork starts a full hold at " + short(now) + ". The box office still closes at the same time."
        : branch === "crash"
          ? "Recovery kept both committed deadlines."
          : checkpoint
            ? "Compare a crash and a fork from this same checkpoint."
            : ready
              ? "Advance five minutes to compare recovery with a fork."
              : "Reserve the seat to arm both timers."
    return h.div.children(
      h.div
        .class("ht-bindings")
        .children(
          h.code("HoldExpiry: Duration.minutes(" + Duration.toMinutes(timers.HoldExpiry) + ")"),
          h.code("WindowCutoff: ", h.span("DateTime.makeUnsafe(", h.span('"' + cutoff + '")'))),
        ),
      ruler(h, race),
      h.div
        .class("ht-actions")
        .children(
          h.div
            .class("ht-buttons")
            .children(
              button(h, "reserve", "Reserve at " + short(start), active === "Available"),
              button(h, "5", "Advance +5 min", ready && !checkpoint),
              button(h, "next", "Advance to next deadline", ready),
            ),
          h.div
            .class("ht-buttons")
            .children(
              button(h, "crash", "Simulate crash & recover", !!checkpoint, branch === "crash"),
              button(h, "fork", "Fork with fromSnapshot", !!checkpoint, branch === "fork"),
            ),
        ),
      h.div
        .class("ht-evidence")
        .attr("role", "status")
        .children(
          h.div
            .class("ht-status")
            .children(
              h.strong(active),
              h.code(clock(now)),
              h.span("Timers: " + rows.length),
              h.span("seq " + run.snapshot.seq),
            ),
          h.div.class("ht-message").children(message),
          rows.length > 0 &&
            h.table
              .class("ht-table")
              .attr("aria-label", "Mounted timers")
              .children(
                h.thead(
                  h.tr(
                    ["Timer", "Clock", "Deadline (UTC)", "Remaining"].map((text) =>
                      h.th.attr("scope", "col").children(text),
                    ),
                  ),
                ),
                h.tbody(
                  rows.map((row) =>
                    h.tr(
                      h.th.attr("scope", "row").children(row.tag),
                      h.td(row.clock),
                      h.td(clock(row.deadline)),
                      h.td(row.remaining + " min"),
                    ),
                  ),
                ),
              ),
        ),
    )
  },
)
