import { Cause, Option, Predicate, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { choices, roundTrip, schemas, trace } from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>

function buttons(h: UI, items: Record<string, string>, selected: string) {
  return h.div.class("cd-choices").children(
    Object.entries(items).map(([id, label]) =>
      h.button
        .key(id)
        .attrs({ type: "button", "aria-pressed": id === selected ? "true" : "false", "data-command": id })
        .on("click", id)
        .children(label),
    ),
  )
}
function field(h: UI, name: string, value: string) {
  return h.div.children(h.dt(name), h.dd(h.code(breakLongIdentifier(h, value))))
}

const composerTitle = "Compose a Cause and trace the channel decision"
const Choice = Schema.Literals(["fail", "die", "mixed", "reverse", "interrupt", "cancel"])
// Keep the incident ID tied to a delivery across unrelated view updates.
class ReviewRun extends Schema.Class<ReviewRun, { readonly brand: unique symbol }>("ReviewRun")({
  choice: Choice,
}) {
  readonly result = trace(this.choice)
}
const Composer = Html.component({
  name: "ReviewCause",
  props: Schema.Struct({}),
  model: ReviewRun,
  message: Schema.String,
  restore: false,
}).make({
  init: () => new ReviewRun({ choice: "fail" }),
  update: ({ model }, action) => (Schema.is(Choice)(action) ? new ReviewRun({ choice: action }) : model),
  head: () => [HtmlHead.style(styles)],
  view(h, { choice, result }) {
    const { input, state, channel, payload, incident } = result
    return h.div
      .class("cd-lab")
      .attrs({
        role: "group",
        "aria-label": composerTitle,
        "data-explorable": "cause-composer",
      })
      .children(
        h.h3(composerTitle),
        buttons(h, choices, choice),
        h.div
          .attrs({ role: "status", "aria-atomic": "true", "data-state": state })
          .children(
            h.div
              .class("cd-reasons")
              .children(
                h.strong(input ? "Cause.reasons" : "Command"),
                input
                  ? input.reasons.map(({ kind, value }, i) =>
                      h.code
                        .attr("data-kind", kind)
                        .children("[" + i + "] " + kind, value && " · " + value),
                    )
                  : h.code("Cancel"),
              ),
            h.div
              .class("cd-columns")
              .children(
                h.div.children(
                  h.strong("Effect"),
                  input
                    ? h.dl(
                        field(h, "Cause.hasFails", String(input.fails)),
                        field(h, "Cause.hasDies", String(input.dies)),
                        field(
                          h,
                          "Cause.findErrorOption",
                          Option.isSome(input.first) ? "Some(" + input.first.value + ")" : "None",
                        ),
                        field(h, "Cause.squash", input.squash),
                      )
                    : h.div("Checking exited before ReviewOrder returned a Cause."),
                ),
                h.div.children(
                  h.strong("Motive"),
                  h.dl(
                    field(h, "Channel", channel),
                    field(h, "Review state", state),
                    payload && field(h, incident ? "event.defect" : "event.error", payload),
                  ),
                ),
              ),
            incident &&
              h.div
                .class("cd-incident")
                .children(
                  h.strong("Incident.Record"),
                  h.dl(
                    field(h, "incidentId", incident.incidentId),
                    field(h, "origin", incident.origin),
                    field(
                      h,
                      "Evidence",
                      incident.reasons.map(({ kind, index }) => "[" + index + "] " + kind).join(" · "),
                    ),
                  ),
                ),
          ),
      )
  },
})

function tag(value: unknown) {
  return Predicate.hasProperty(value, "_tag") ? String(value._tag) : undefined
}

function reasons(h: UI, title: string, cause: Cause.Cause<unknown>) {
  return h.div.children(
    h.strong(title),
    cause.reasons.map((reason) => {
      const value = Cause.isFailReason(reason)
        ? reason.error
        : Cause.isDieReason(reason)
          ? reason.defect
          : undefined
      const label = tag(value)
      return h.div
        .class("cd-object")
        .children(
          h.code(reason._tag + " · " + (value instanceof Error ? value.name : "Struct")),
          Cause.isFailReason(reason) &&
            h.code.attr("data-tag", label ? "present" : "absent").children("_tag: " + (label ?? "absent")),
          Predicate.hasProperty(value, "message") && h.code("message: " + JSON.stringify(value.message)),
        )
    }),
  )
}

const codecTitle = "What survives a JSON round-trip?"
const Codec = Html.component({
  name: "ReviewCauseCodec",
  props: Schema.Struct({}),
  message: Schema.String,
  model: Schema.Literals(["NeedsReview", "Halted"]),
  restore: false,
}).make({
  init: () => "Halted" as const,
  update: (_, action) => (action === "NeedsReview" ? "NeedsReview" : "Halted"),
  view(h, state) {
    const { original, wire, decoded } = roundTrip(state)
    const decodedTag = tag(Option.getOrThrow(Cause.findErrorOption(decoded)))
    return h.div
      .class("cd-lab")
      .attrs({
        role: "group",
        "aria-label": codecTitle,
        "data-explorable": "cause-codec",
      })
      .children(
        h.h3(codecTitle),
        buttons(h, { NeedsReview: "NeedsReview", Halted: "Halted" }, state),
        h.div
          .attrs({ role: "status", "aria-atomic": "true", "data-schema": state })
          .children(
            h.div
              .class("cd-schema")
              .children(
                h.code(breakLongIdentifier(h, schemas[state])),
                h.strong("Decoded Fail ", h.code("_tag: " + (decodedTag ?? "absent"))),
              ),
            h.div
              .class("cd-columns", "cd-codec")
              .children(
                reasons(h, "Original", original),
                h.div.children(h.strong("Wire JSON"), h.pre(h.code(wire))),
                reasons(h, "Decoded", decoded),
              ),
          ),
      )
  },
})

export const composerLab: Explorable = {
  _tag: "Explorable",
  title: composerTitle,
  outcome: "Both mixed Causes reach ReviewOrder.Defect even though Cause.squash returns ReviewUnavailable.",
  render: (h, key) => Composer(h, { key, props: {} }),
}
export const codecLab: Explorable = {
  _tag: "Explorable",
  title: codecTitle,
  outcome:
    "ReviewUnavailable keeps its _tag with a typed Fail schema. Schema.Defect() decodes it as an Error.",
  render: (h, key) => Codec(h, { key, props: {} }),
}
