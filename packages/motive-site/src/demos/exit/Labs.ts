import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { checkRule, controls, initialNote, inspect, send, start, variants } from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const traceTitle = "Trace a Gallery departure"
const checkTitle = "Check exit() rules and diagnostics"

function button(h: UI, id: string, label: string, enabled = true, pressed?: boolean) {
  return h.button
    .key(id)
    .attrs({ type: "button", "data-command": id })
    .attr("aria-pressed", pressed === undefined ? undefined : pressed ? "true" : "false")
    .disabled(!enabled)
    .on("click", id)
    .children(label)
}

function field(h: UI, label: string, value: string | number, accent = false) {
  return h.div
    .key(label)
    .children(h.dt(label), h.dd.class(accent ? "ex-accent" : "").children(String(value)))
}

function route(tags: string[]) {
  return tags.join(" → ") || "None"
}

function quoted(value?: string) {
  return value === undefined ? "Absent" : JSON.stringify(value)
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("GalleryCursor")({}) {
  run = start()
}
const presets = ["Blue vase", "Bronze lamp"]
const initial = () => ({ cursor: new Cursor(), revision: 0, note: presets[0]! })
const Trace = Html.component({
  name: "GalleryDeparture",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int, note: Schema.String }),
  message: Schema.String,
  restore: false,
}).make({
  init: initial,
  update: ({ model }, message) => {
    if (message === "Reset") return initial()
    if (message.startsWith("note:")) return { ...model, note: message.slice(5) }
    model.cursor.run = send(model.cursor.run, message, model.note)
    return { ...model, revision: model.revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor, note }) {
    const data = inspect(cursor.run)
    const { museum } = data
    return h.div
      .class("ex-lab")
      .attrs({ role: "group", "aria-label": traceTitle, "data-explorable": "exit-trace" })
      .children(
        h.div.class("ex-top").children(h.h3(traceTitle), button(h, "Reset", "Reset")),
        h.div.class("ex-input").children(
          h.label(
            "Next note",
            h.input
              .attrs({ type: "text", autocomplete: "off" })
              .value(note)
              .on("input", (e) => "note:" + e.value),
          ),
          presets.map((text) => button(h, "note:" + text, text, true, note === text)),
        ),
        h.div
          .class("ex-events")
          .children(
            controls(cursor.run, note).map(({ event, enabled }) =>
              button(h, event._tag, event._tag, enabled),
            ),
          ),
        h.div
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.div.class("ex-route").children(h.strong(data.event), h.code(route(data.active))),
            h.dl
              .class("ex-steps")
              .children(
                field(h, "Exited in order", route(data.exits), data.exits.length > 0),
                field(h, "Retained ancestors", route(data.retained)),
                field(h, "Entered in order", route(data.entries)),
              ),
            h.dl
              .class("ex-notes")
              .children(
                field(h, "Gallery.note", quoted(data.note)),
                field(h, "Museum.lastNote", quoted(museum.lastNote), museum.lastNote !== ""),
              ),
            h.dl
              .class("ex-counts")
              .children(
                field(h, "Gallery exits", museum.galleryExits),
                field(h, "Wing exits", museum.wingExits),
              ),
          ),
      )
  },
})

const Check = Html.component({
  name: "ExitDiagnostics",
  props: Schema.Struct({}),
  model: Schema.String,
  message: Schema.String,
  restore: false,
}).make({
  init: () => "bare",
  update: (_, id) => id,
  view(h, choice) {
    const [, , signature] = variants.find(([id]) => id === choice)!
    const check = checkRule(choice)
    return h.div
      .class("ex-lab")
      .attrs({ role: "group", "aria-label": checkTitle, "data-explorable": "exit-check" })
      .children(
        h.div.class("ex-top").children(h.h3(checkTitle)),
        h.div
          .class("ex-before")
          .children("Before StepOutside: ", h.code("Gallery.note = " + quoted(initialNote))),
        h.div
          .class("ex-choices")
          .children(variants.map(([id, label]) => button(h, id, label, true, id === choice))),
        h.div
          .class("ex-check")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.code(signature),
            h.strong.attr("data-result", check.result).children(check.result),
            "saw" in check
              ? h.dl
                  .class("ex-steps")
                  .children(
                    field(h, "Courtyard read", quoted(check.saw)),
                    field(h, "Gallery.note", quoted(check.note)),
                    field(h, "Museum.lastNote", quoted(check.lastNote)),
                  )
              : h.div(
                  choice === "bare"
                    ? "Chain at least one action onto exit()."
                    : "StepOutside leaves Gallery. The transition cannot update it.",
                ),
          ),
      )
  },
})

export const traceLab: Explorable = {
  _tag: "Explorable",
  title: traceTitle,
  outcome: "StepOutside exits Gallery before Wing. Museum keeps the note.",
  render: (h, key) => Trace(h, { key, props: {} }),
}
export const checkLab: Explorable = {
  _tag: "Explorable",
  title: checkTitle,
  outcome: "An exit action can patch Gallery before it leaves. A transition that leaves Gallery cannot.",
  render: (h, key) => Check(h, { key, props: {} }),
}
