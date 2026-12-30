import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { button } from "../scopedInstrument.js"
import { aliases, checkAlias, presets, race, valid, type Race, type Reading } from "./model.js"
import { styles } from "./styles.js"

const raceTitle = "Race Reminder and Expiration on one timeline"
const aliasTitle = "Check alias naming and mount rules"
const numbers = new Intl.NumberFormat("en-US")
const ms = (n: number | undefined) => (n === undefined ? "None" : numbers.format(n) + " ms")

function clock(h: SiteView<string>, run: Race, clock: Reading["reminder"]) {
  const { name, ref, status, deadline, revision } = clock
  const field = name === "Reminder" ? "reminderMs" : "expirationMs"
  return h.div
    .class("nt-clock")
    .attrs({ "data-clock": name, "data-status": status })
    .children(
      h.div.class("nt-row").children(h.strong(name), h.span.class("nt-badge").children(status)),
      h.label.children(
        field,
        h.input
          .attrs({
            type: "number",
            name: field,
            inputmode: "numeric",
            min: "1",
            max: "99999",
            step: "1",
            "aria-invalid": valid(run[field]) ? "false" : "true",
            "aria-describedby": "nt-help",
          })
          .value(run[field])
          .on("input", ({ value }) => field + ":" + value),
      ),
      h.dl.children(
        h.div.children(h.dt("Deadline"), h.dd(ms(deadline))),
        h.div.children(
          h.dt("Ref"),
          h.dd.attrs({ "data-ref": ref, title: ref }).children(ref ? name + "@" + revision : "None"),
        ),
      ),
    )
}

function timeline(h: SiteView<string>, { now, reminder, expiration }: Reading) {
  const end = Math.max(now, reminder.deadline ?? 0, expiration.deadline ?? 0)
  const percent = (value: number) => (end ? (100 * value) / end : 0) + "%"
  return h.div.class("nt-time").children(
    h.div.class("nt-row").children(h.span("0 ms"), h.strong("Now " + ms(now)), h.span(ms(end))),
    h.div
      .class("nt-ruler")
      .style({ "--now": percent(now) })
      .attr("aria-hidden", "true")
      .children(
        [reminder, expiration].map(({ name, status, deadline, start }) =>
          h.div
            .class("nt-track")
            .attrs({ "data-lane": name, "data-status": status })
            .children(
              deadline !== undefined &&
                h.span.style({ "--start": percent(start), "--due": percent(deadline) }),
            ),
        ),
      ),
  )
}

function outcome(s: Reading, before?: Reading) {
  if (s.session === "Idle") return "Enter a whole number from 1 to 99,999 in each field."
  if (before && before.reminder.ref !== s.reminder.ref)
    return (
      "Reminder@" +
      before.reminder.revision +
      " → Reminder@" +
      s.reminder.revision +
      " · " +
      ms(before.reminder.deadline) +
      " → " +
      ms(s.reminder.deadline) +
      ". Expiration stayed armed."
    )
  if (s.firings.length)
    return (
      s.firings.map(({ event, at }) => event + " at " + ms(at)).join(" → ") +
      (s.reminder.status === "Canceled" ? ". Leaving Waiting canceled Reminder." : "")
    )
  return "Next due at " + ms(s.next) + "."
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("TimerRaceCursor")({}) {
  run = race()
  before?: Reading
}

const RacePanel = Html.component({
  name: "NamedTimerRace",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    const { run } = cursor
    const preset = presets.find((p) => p.id === command)
    delete cursor.before
    if (preset) cursor.run = race(preset.reminderMs, preset.expirationMs)
    else if (command === "reset") cursor.run = race()
    else if (command.startsWith("reminderMs:"))
      cursor.run = race(command.slice("reminderMs:".length), run.expirationMs)
    else if (command.startsWith("expirationMs:"))
      cursor.run = race(run.reminderMs, command.slice("expirationMs:".length))
    else {
      cursor.before = run.read()
      run.send(command)
    }
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { run, before } }) {
    const s = run.read()
    const { session, reminded, calls, now, next, reminder, expiration } = s
    const message = outcome(s, before)
    return h.div
      .class("nt-lab")
      .attrs({ "data-explorable": "timer-race", role: "group", "aria-label": raceTitle })
      .children(
        h.h3(raceTitle),
        h.div
          .class("nt-presets")
          .children(
            presets.map((p) =>
              button(
                h,
                p.id,
                p.label,
                true,
                run.reminderMs === p.reminderMs && run.expirationMs === p.expirationMs,
              ),
            ),
          ),
        h.div
          .class("nt-help")
          .attr("id", "nt-help")
          .children("Edit either delay in milliseconds to start a new session."),
        h.div.class("nt-pair").children(clock(h, run, reminder), clock(h, run, expiration)),
        timeline(h, s),
        h.dl
          .class("nt-data")
          .children(
            h.div.children(h.dt("Session"), h.dd(session)),
            h.div.children(
              h.dt(session === "Expired" ? "Last Waiting.reminded" : "Waiting.reminded"),
              h.dd(reminded === undefined ? "Absent" : String(reminded)),
            ),
            h.div.children(
              h.dt("Deadline binding calls"),
              h.dd
                .attr("data-calls", String(calls.length))
                .children(
                  String(calls.length),
                  calls.length > 0 &&
                    h.small(
                      " · Reminder " +
                        calls.filter((name) => name === "Reminder").length +
                        " · Expiration " +
                        calls.filter((name) => name === "Expiration").length,
                    ),
                ),
            ),
          ),
        h.div
          .class("nt-actions")
          .children(
            button(h, "next", "Advance to next due", next !== undefined),
            button(h, "step", "Advance 400 ms", next !== undefined),
            button(h, "restart", "Restart Reminder", reminder.status === "Armed"),
            button(h, "reset", "Reset"),
          ),
        h.div
          .class("nt-message")
          .attr("role", "status")
          .children(
            message,
            h.span
              .class("ms-sr-only")
              .children(
                " " +
                  ms(now) +
                  ". Session " +
                  session +
                  ". Reminder " +
                  reminder.status +
                  ". Expiration " +
                  expiration.status +
                  ". Deadline binding calls " +
                  calls.length +
                  ".",
              ),
          ),
      )
  },
})

const AliasPanel = Html.component({
  name: "TimerAliasChecks",
  props: Schema.Struct({}),
  model: Schema.Struct({ name: Schema.String, twice: Schema.Boolean }),
  message: Schema.String,
}).make({
  init: () => ({ name: "Reminder", twice: false }),
  update: ({ model }, command) => {
    if (command === "twice") return { ...model, twice: !model.twice }
    const preset = aliases.find((item) => item.id === command)
    return { ...model, name: preset?.name ?? command.slice("name:".length) }
  },
  view(h, { name, twice }) {
    const { stage, accepted, detail } = checkAlias(name, twice)
    return h.div
      .class("nt-lab")
      .attrs({ "data-explorable": "timer-aliases", role: "group", "aria-label": aliasTitle })
      .children(
        h.h3(aliasTitle),
        h.div.class("nt-alias").children(
          h.label.class("nt-expression").children(
            'Deadline.as("',
            h.input
              .attrs({
                type: "text",
                name: "alias",
                spellcheck: "false",
                autocomplete: "off",
                "aria-label": "Timer alias",
                "aria-invalid": stage === "Declaration" ? "true" : "false",
                "aria-describedby": "nt-detail",
              })
              .value(name)
              .on("input", ({ value }) => "name:" + value),
            '")',
          ),
          h.div
            .class("nt-checks")
            .children(aliases.map((a) => button(h, a.id, a.name || '""', true, a.name === name))),
          h.label
            .class("nt-toggle")
            .children(
              h.input
                .attrs({ type: "checkbox", "data-command": "twice" })
                .checked(twice)
                .on("change", "twice"),
              "Mount twice on Waiting",
            ),
        ),
        h.div
          .class("nt-verdict")
          .attrs({ role: "status", "data-accepted": String(accepted) })
          .children(
            h.strong(stage + (accepted ? " · Accepted" : " · Rejected")),
            h.code("Deadline.as(" + JSON.stringify(name) + ")"),
            h.span.attr("id", "nt-detail").children(detail),
          ),
      )
  },
})

export const raceLab: Explorable = {
  _tag: "Explorable",
  title: raceTitle,
  outcome: "Restarting Reminder replaces its ref. Expiration keeps its original deadline.",
  render: (h, key) => RacePanel(h, { key, props: {} }),
}

export const aliasLab: Explorable = {
  _tag: "Explorable",
  title: aliasTitle,
  outcome: "Each alias can be mounted only once on Waiting.",
  render: (h, key) => AliasPanel(h, { key, props: {} }),
}
