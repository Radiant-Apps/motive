import { Cause, Predicate, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { compare, gate, incoming } from "./runtime.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
function button(h: UI, command: string, label: string, pressed?: boolean, disabled = false) {
  const control = h.button.attrs({
    type: "button",
    "data-command": command,
    "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    "aria-disabled": disabled ? "true" : undefined,
  })
  return (disabled ? control : control.on("click", command)).children(label)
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
  nested: ["Forward the replacement", "on(State.error(AssetPass)).escalate()"],
} as const
const initial = { phase: "ready", targetless: false, nested: false } as const
const comparator = "What crosses the child boundary?"
const Comparator = Html.component({
  name: "child-cause",
  props: Schema.Struct({}),
  model: Schema.Struct({
    phase: Schema.Literals(["ready", "held", "delivered"]),
    targetless: Schema.Boolean,
    nested: Schema.Boolean,
  }),
  message: Schema.String,
}).make({
  init: () => initial,
  update: ({ model }, command) => {
    switch (command) {
      case "fail":
        return { ...model, phase: "held" as const }
      case "deliver":
        return { ...model, phase: "delivered" as const }
      case "direct":
      case "nested":
        return { ...model, nested: command === "nested" }
      case "transition":
      case "stay":
        return { ...model, targetless: command === "stay" }
      default:
        return initial
    }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { phase, targetless, nested }) {
    const lanes = compare(phase, targetless, nested)
    return h.div
      .class("ce-lab")
      .attrs({ "data-explorable": "child-cause", role: "group", "aria-label": comparator })
      .children(
        h.div.class("ce-heading").children(h.h3(comparator), button(h, "reset", "Reset")),
        h.div.class("ce-input").children(h.strong("RenderEdition"), reasons(h, incoming)),
        h.div
          .class("ce-actions")
          .children(
            button(h, "fail", "Fail RenderEdition", undefined, phase !== "ready"),
            button(h, "deliver", "Deliver to Publication", undefined, phase !== "held"),
          ),
        h.div
          .class("ce-options")
          .children(
            h.div
              .attrs({ role: "group", "aria-label": "Source failure" })
              .children(
                h.strong("Source failure"),
                button(h, "direct", "Direct RenderEdition.Error", !nested),
                button(h, "nested", "Nested State.error(AssetPass)", nested),
              ),
            h.div
              .attrs({ role: "group", "aria-label": "Parent handler" })
              .children(
                h.strong("Parent handler"),
                button(h, "transition", "Transition to NeedsRevision", !targetless),
                button(h, "stay", "Targetless on(Renderer.Error)", targetless),
              ),
          ),
        h.div
          .class("ce-results")
          .attrs({ role: "status", "data-phase": phase })
          .children(
            lanes.map((lane) => {
              const { path, child, parent, state, slot } = lane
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
                          h.div
                            .class("ce-row")
                            .children(h.strong("RenderJob"), h.b("#" + child.seq + " " + child._tag)),
                          child._tag === "Error" && h.span(lane.childState),
                          child.cause && reasons(h, child.cause),
                          child.cause &&
                            path === "copy" &&
                            h.div
                              .class("ce-loss")
                              .children(
                                h.s(token(h, incoming.reasons[1]!)),
                                h.span("Dropped at State.Error"),
                              ),
                          path === "nested" &&
                            child.cause &&
                            h.span("AssetPass replaced both reasons before escalation."),
                        ),
                      h.div
                        .class("ce-parent")
                        .children(
                          h.div
                            .class("ce-row")
                            .children(h.strong("Publication"), h.b("#" + parent.seq + " " + state)),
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
const Ending = Schema.Literals(["ready", "fail", "mixed", "interrupt", "cancel"])
const Gate = Html.component({
  name: "child-gate",
  props: Schema.Struct({}),
  message: Schema.String,
  model: Ending,
}).make({
  init: () => "ready" as const,
  update: (_, command) => (Schema.is(Ending)(command) ? command : ("ready" as const)),
  view(h, ending) {
    const lane = gate(ending === "ready" ? undefined : ending)
    const { child, parent, state, ops, cause } = lane
    const verdict = ops
      ? "Renderer.Defect"
      : cause
        ? "Renderer.Error"
        : child._tag === "Cancelled"
          ? "No outcome (Cancelled)"
          : "Awaiting outcome"
    return h.div
      .class("ce-lab")
      .attrs({ "data-explorable": "child-gate", role: "group", "aria-label": routing })
      .children(
        h.div.class("ce-heading").children(h.h3(routing), button(h, "reset", "Reset")),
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
          .attrs({ role: "status", "data-ending": ending })
          .children(
            h.div
              .class("ce-rule")
              .children(
                h.strong(verdict),
                ending !== "ready" && h.span("Retry · " + (cause ? "Eligible" : "Bypassed")),
              ),
            h.div
              .class("ce-pair")
              .children(
                h.div
                  .class("ce-child")
                  .children(
                    h.div
                      .class("ce-row")
                      .children(h.strong("RenderJob"), h.b("#" + child.seq + " " + child._tag)),
                    child.cause && reasons(h, child.cause),
                    child._tag === "Interrupted" && h.span("Interrupt without parent cancellation"),
                    child._tag === "Cancelled" && h.span("Publication exited Preparing."),
                  ),
                h.div
                  .class("ce-parent")
                  .children(
                    h.div
                      .class("ce-row")
                      .children(h.strong("Publication"), h.b("#" + parent.seq + " " + state)),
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
