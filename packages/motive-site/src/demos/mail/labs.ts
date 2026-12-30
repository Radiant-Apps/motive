import { Delivery, Identity } from "@radiantops/motive/driver"
import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { EnvelopeRun, FamilyRun } from "./runtime.js"
import { styles } from "./styles.js"

type UI = SiteView<string>

function lab<S extends { dispatch: (command: string) => S }>(
  id: string,
  title: string,
  outcome: string,
  start: () => S,
  draw: (h: UI, run: S) => View.Content<string>,
): Explorable {
  class Session extends Schema.Class<Session, { readonly brand: unique symbol }>(id + "/Session")({}) {
    run = start()
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ session: Session, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ session: new Session(), revision: 0 }),
    update: ({ model: { session, revision } }, command) => {
      session.run = session.run.dispatch(command)
      return { session, revision: revision + 1 }
    },
    head: () => (id === "child-envelope" ? [HtmlHead.style(styles)] : []),
    view(h, { session }) {
      return h.div
        .class("mail-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(
          h.div.class("mail-top").children(h.h3(title), button(h, "reset", "Reset")),
          draw(h, session.run),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}
function button(h: UI, id: string, label: string, disabled = false, pressed?: boolean) {
  return h.button
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", id)
    .children(label)
}
function identity(h: UI, id: string, member?: { ref: string; attempt: number }) {
  const revision = member && Schema.decodeSync(Delivery.Ref)(member.ref)[5]
  return h.div
    .class("mail-identity")
    .children(
      h.span("Renderer ID"),
      h.code(id.slice(0, 11) + "…" + id.slice(-4)),
      h.details.children(
        h.summary(member ? "Rev " + revision + " · Attempt " + member.attempt : "Full ID"),
        h.code(id),
        member && h.code(member.ref),
      ),
    )
}
function arrow(h: UI) {
  return h.span.class("mail-flow").attr("aria-hidden", "true").children()
}
function state(h: UI, name: string, phase: string, seq: number, status: string) {
  return h.div
    .class("mail-state")
    .children(h.strong(name), h.code("seq " + seq), h.b(phase), h.span(status))
}
export const envelopeLab = lab(
  "child-envelope",
  "From ExportJob to RenderJob",
  "Send ExportDocument, then replace the renderer before delivery. The envelope still names the first child. Delivering it leaves the replacement in Waiting at sequence 1.",
  () => new EnvelopeRun(),
  (h, run) => {
    const { parent, child, slot, forward, retired, envelope, result } = run
    const local = !forward && result
    return h.div.children(
      h.div
        .class("mail-modes")
        .attrs({ role: "group", "aria-label": "ExportDocument rule" })
        .children(
          button(h, "local", "Parent only (no .send)", false, !forward),
          button(h, "send", "With .send() + Replace", false, forward),
        ),
      h.div.class("mail-strip").children(
        h.div
          .class("mail-card")
          .children(
            state(
              h,
              "ExportJob",
              parent.state,
              parent.frame.seq,
              "Renderer · " + (slot?.status ?? "Retired"),
            ),
            slot && identity(h, Identity.child(slot), slot),
          ),
        arrow(h),
        h.div
          .class("mail-envelope")
          .attr("data-match", envelope ? String(envelope.matches) : run.dropped ? "dropped" : "empty")
          .children(
            envelope
              ? [
                  h.strong("Held envelope"),
                  h.code(envelope.address + ' { documentId: "' + envelope.documentId + '" }'),
                  identity(h, envelope.id, envelope),
                  h.b(envelope.matches ? "Matches live child" : "Stale recipient (fenced)"),
                ]
              : run.dropped
                ? [h.strong("Fenced · Render dropped"), h.span("The replacement is still waiting.")]
                : h.strong(local ? "No .send() rule. Stayed on ExportJob." : "No pending mail"),
          ),
        arrow(h),
        h.div
          .class("mail-card")
          .children(
            state(h, "RenderJob", child.state, child.frame.seq, child.frame._tag),
            identity(h, child.frame.instanceId, slot),
            retired &&
              h.details
                .class("mail-retired")
                .children(h.summary("Retired · " + retired.frame._tag), h.code(retired.frame.instanceId)),
          ),
      ),
      h.div
        .class("mail-actions")
        .children(
          button(h, "export", "ExportDocument", !!envelope || child.state !== "Waiting"),
          button(h, "replace", "Replace renderer", !forward || !slot),
          button(h, "deliver", "Deliver envelope", !envelope),
          button(h, "finish", "Finish & deliver Renderer.Done", child.state !== "Rendering"),
        ),
      h.div
        .class("mail-result")
        .attrs({ role: "status", "data-fenced": String(run.dropped) })
        .children(
          result
            ? h.strong(run.dropped ? result + ". RenderJob stayed in Waiting." : result)
            : "Try ExportDocument with “guide-42”.",
          result && h.span("Parent seq " + parent.frame.seq + " · Child seq " + child.frame.seq),
        ),
    )
  },
)
export const familyLab = lab(
  "child-family",
  "Sending to a family member",
  'A settled "pdf", a missing "docx" and a send that removes "epub" in the same step all leave the parent sequence and queue unchanged.',
  () => new FamilyRun(),
  (h, run) => {
    const { parent, pdf, epub, queue, verdict } = run
    return h.div.children(
      h.div.class("mail-family").children(
        h.div.class("mail-cohort").children(
          h.div.class("mail-row").children(h.strong("BatchExport"), h.code("seq " + parent.frame.seq)),
          h.code('queue: ["' + queue.join('", "') + '"]'),
          queue.map((key) => {
            const member = parent.frame.children.find((m) => m.key === key)!
            const child = key === "pdf" ? pdf : epub
            return h.div
              .class("mail-member")
              .children(
                h.div.class("mail-row").children(h.strong(key), h.span(child.state), h.span(member.status)),
                h.details.children(
                  h.summary.children(
                    h.code(
                      "ref (" + Schema.decodeSync(Delivery.Ref)(member.ref).slice(5, 8).join(", ") + ")",
                    ),
                  ),
                  h.code(member.ref),
                ),
              )
          }),
        ),
        h.div
          .class("mail-probes")
          .children(
            button(
              h,
              pdf.state === "Rendering" ? "settle" : "pdf",
              pdf.state === "Rendering" ? 'Finish & settle "pdf"' : 'Send Render to "pdf"',
              pdf.state === "Rendered",
            ),
            button(h, "settled", 'Send to settled "pdf"', pdf.state !== "Rendered"),
            button(h, "missing", 'Send to missing key "docx"'),
            button(h, "drop", 'Send & drop "epub" in same .each step'),
          ),
      ),
      h.div
        .class("mail-result")
        .attr("role", "status")
        .children(
          verdict
            ? h.div.children(
                h.strong.attr("data-committed", String(verdict.committed)).children(verdict.result),
                h.code(verdict.detail),
              )
            : h.span("Choose a destination to run a parent step."),
          verdict &&
            h.span(
              "Parent seq " +
                verdict.before +
                " → " +
                verdict.after +
                (verdict.committed ? "" : " · unchanged"),
            ),
        ),
    )
  },
)
