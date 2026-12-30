import { Cause, Predicate, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { compare, gate, incoming } from "./runtime.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
function button(h: UI, command: string, label: string, pressed: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed ? "true" : "false",
    })
    .on("click", command)
    .children(label)
}

function value(error: unknown): string {
  if (Predicate.isTagged(error, "MissingAsset") && "file" in error)
    return "MissingAsset(" + JSON.stringify(error.file) + ")"
  if (Predicate.isTagged(error, "AssetAuditFailed") && "files" in error)
    return "AssetAuditFailed(" + JSON.stringify(error.files).replaceAll(",", ", ") + ")"
  if (Predicate.isTagged(error, "ChildInterruptedWithoutCancellation")) return error._tag
  return JSON.stringify(error)
}

// Keep a filename together when the translated list needs a second line.
function payload(h: UI, text: string) {
  const list = text.indexOf("[")
  if (list < 0) return breakLongIdentifier(h, text)
  return [text.slice(0, list + 1), h.wbr, text.slice(list + 1)]
}

function token(h: UI, reason: Cause.Reason<unknown>) {
  const text = Cause.isFailReason(reason)
    ? "Fail(" + value(reason.error) + ")"
    : Cause.isDieReason(reason)
      ? "Die(" + value(reason.defect) + ")"
      : "Interrupt"
  return h.code.class("ce-token").attr("data-reason", reason._tag).children(payload(h, text))
}
function reasons(h: UI, cause: Cause.Cause<unknown>) {
  return h.div.class("ce-reasons").children(cause.reasons.map((r) => token(h, r)))
}

function fields(h: UI, lane: ReturnType<typeof gate>) {
  const { cause, error, ops } = lane
  return ops
    ? [
        h.code("event.defect"),
        h.strong(breakLongIdentifier(h, value(ops.defect))),
        h.code("event.incident.origin"),
        h.strong(ops.incident.origin),
        h.code("event.incident.cause.reasons"),
        reasons(h, ops.incident.cause),
      ]
    : cause
      ? [
          h.code("event.error"),
          h.strong(payload(h, value(error))),
          h.code("event.cause.reasons"),
          reasons(h, cause),
        ]
      : undefined
}

const paths = {
  copy: ["Collapse", "event.error → State.Error"],
  translate: ["Translate", "event.cause → State.Error"],
  forward: ["Forward", "on(RenderEdition.Error).escalate()"],
} as const
const Delivery = Schema.Literals(["held", "transition", "stay"])
const comparator = "What reaches Publication?"
const Comparator = Html.component({
  name: "child-cause",
  props: Schema.Struct({}),
  model: Delivery,
  message: Schema.String,
}).make({
  init: () => "transition" as const,
  update: ({ model }, command) => (Schema.is(Delivery)(command) ? command : model),
  head: () => [HtmlHead.style(styles)],
  view(h, delivery) {
    const lanes = compare(delivery)
    return h.div
      .class("ce-lab")
      .attrs({ "data-explorable": "child-cause", role: "group", "aria-label": comparator })
      .children(
        h.div.class("ce-heading").children(h.h3(comparator)),
        h.div.class("ce-input").children(h.strong("RenderEdition"), reasons(h, incoming)),
        h.div
          .class("ce-options")
          .attrs({ role: "group", "aria-label": "Publication before and after delivery" })
          .children(
            h.strong("Publication"),
            button(h, "held", "Before delivery", delivery === "held"),
            button(h, "transition", "Enter NeedsRevision", delivery === "transition"),
            button(h, "stay", "Stay in Preparing", delivery === "stay"),
          ),
        h.div
          .class("ce-results")
          .attrs({ role: "status", "data-delivery": delivery })
          .children(
            lanes.map((lane) => {
              const { path, child, state, slot } = lane
              const [name, rule] = paths[path]
              return h.div
                .class("ce-lane")
                .key(path)
                .attr("data-path", path)
                .children(
                  h.div.class("ce-rule").children(h.strong(name), h.code(breakLongIdentifier(h, rule))),
                  h.div
                    .class("ce-pair")
                    .children(
                      h.div
                        .class("ce-child")
                        .children(
                          h.div.class("ce-row").children(h.strong("RenderJob"), h.b(child._tag)),
                          h.span(child._tag === "Error" ? lane.childState : "Original cause"),
                          child.cause && reasons(h, child.cause),
                          child.cause &&
                            path === "copy" &&
                            h.div
                              .class("ce-loss")
                              .children(
                                h.s(token(h, incoming.reasons[1]!)),
                                h.span("Dropped at State.Error"),
                              ),
                        ),
                      h.div
                        .class("ce-parent")
                        .children(
                          h.div.class("ce-row").children(h.strong("Publication"), h.b(state)),
                          h.span("Renderer · " + slot),
                          fields(h, lane),
                        ),
                    ),
                )
            }),
          ),
      )
  },
})
export const comparatorLab: Explorable = {
  _tag: "Explorable",
  title: comparator,
  outcome:
    "Compare the two missing files. State.Error keeps the first failure or a summary of both files. Escalation forwards each reason in order.",
  render: (h, key) => Comparator(h, { key, props: {} }),
}

const routing = "Which channel fires?"
const Ending = Schema.Literals(["fail", "mixed", "interrupt", "cancel"])
const Gate = Html.component({
  name: "child-gate",
  props: Schema.Struct({}),
  message: Schema.String,
  model: Ending,
}).make({
  init: () => "fail" as const,
  update: ({ model }, command) => (Schema.is(Ending)(command) ? command : model),
  view(h, ending) {
    const lane = gate(ending)
    const { child, state, ops, cause } = lane
    const verdict = ops ? "Renderer.Defect" : cause ? "Renderer.Error" : "No outcome (Cancelled)"
    return h.div
      .class("ce-lab")
      .attrs({ "data-explorable": "child-gate", role: "group", "aria-label": routing })
      .children(
        h.div.class("ce-heading").children(h.h3(routing)),
        h.div
          .class("ce-endings")
          .children(
            button(h, "fail", "Two modeled Fail reasons", ending === "fail"),
            button(h, "mixed", "Mixed Fail + Die", ending === "mixed"),
            button(h, "interrupt", "Unexpected self-interruption", ending === "interrupt"),
            button(h, "cancel", "Parent cancels", ending === "cancel"),
          ),
        h.div
          .class("ce-results")
          .attrs({
            role: "status",
            "data-ending": ending,
            "data-channel": ops ? "defect" : cause ? "error" : "none",
          })
          .children(
            h.div
              .class("ce-rule")
              .children(
                h.strong(verdict),
                h.span.class("ce-retry").children(cause ? "Retry · Eligible" : "Retry · Bypassed"),
              ),
            h.div
              .class("ce-pair")
              .children(
                h.div
                  .class("ce-child")
                  .children(
                    h.div.class("ce-row").children(h.strong("RenderJob"), h.b(child._tag)),
                    child.cause && reasons(h, child.cause),
                    child._tag === "Interrupted" && h.span("Interrupt without parent cancellation"),
                    child._tag === "Cancelled" && h.span("Publication exited Preparing."),
                  ),
                h.div
                  .class("ce-parent")
                  .children(
                    h.div.class("ce-row").children(h.strong("Publication"), h.b(state)),
                    fields(h, lane),
                    child._tag === "Cancelled" &&
                      h.span("Neither Renderer.Error nor Renderer.Defect fired."),
                  ),
              ),
          ),
      )
  },
})
export const gateLab: Explorable = {
  _tag: "Explorable",
  title: routing,
  outcome:
    "A Die beside a Fail bypasses retry and reaches Renderer.Defect. A parent cancellation sends no outcome.",
  render: (h, key) => Gate(h, { key, props: {} }),
}
