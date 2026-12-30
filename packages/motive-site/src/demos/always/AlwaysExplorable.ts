import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../../contracts.js"
import { button, type UI } from "../scopedInstrument.js"
import { dispatch, inspect, start } from "./model.js"
import { styles } from "./styles.js"

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("AlwaysCheckout")({}) {
  session = start()
}

type Evidence = ReturnType<typeof inspect>
function fold(h: UI, { rows, error }: Evidence) {
  if (error)
    return h.div
      .class("aw-error")
      .children(
        h.strong("Begin rolled back"),
        h.code(error.tag),
        h.code("limit: ", String(error.limit), " · trigger: ", error.trigger),
        h.span("Validating keeps sending the order back to Preparing."),
      )
  return rows.map(({ index, trigger, exited, leaf, transient, guards, queued, delivered }) =>
    h.div
      .key(String(index))
      .class("aw-step")
      .children(
        h.span.class("aw-index").children(String(index)),
        h.div
          .class("aw-event")
          .children(h.code(trigger), transient && h.span.class("aw-transient").children("transient")),
        h.div
          .class("aw-path")
          .children(
            exited ? h.code(exited, " → ") : trigger === "start" ? "Enters " : "Stays in ",
            h.code(leaf),
          ),
        trigger === "VerifyAddress" && h.code(".update(Checkout, …)"),
        h.span
          .class("aw-queue")
          .attr("data-delivered", delivered ? "true" : undefined)
          .children(
            delivered
              ? trigger + " delivered"
              : queued
                ? queued + (trigger === "always" ? " waiting" : " queued")
                : "Queue empty",
          ),
        guards.length > 0 &&
          h.div
            .class("aw-guards")
            .children(
              guards.map(({ name, target, result }) =>
                h.div
                  .key(name)
                  .children(
                    h.code(name, " → ", h.wbr, target),
                    h.strong.attr("data-verdict", result).children(result),
                  ),
              ),
            ),
      ),
  )
}

function stream(h: UI, { commits, error }: Evidence) {
  return commits.map(({ seq, leaf, prepared, addressVerified, stampedIn }) =>
    h.div
      .class("aw-commit")
      .key(String(seq))
      .attr("data-seq", String(seq))
      .children(
        h.div.class("aw-head").children(h.code("#" + seq + " " + leaf), error && h.strong("unchanged")),
        h.dl.children(
          h.dt("prepared"),
          h.dd(String(prepared)),
          h.dt("addressVerified"),
          h.dd(String(addressVerified)),
          h.dt("stampedIn"),
          h.dd('"' + stampedIn + '"'),
        ),
      ),
  )
}

function summary({ commits, transient, error }: Evidence, loop: boolean) {
  const last = commits.at(-1)!
  if (error) return "0 new commits. #" + last.seq + " " + last.leaf + " is unchanged."
  if (last.leaf === "Idle")
    return loop ? "Send Begin to try the cycle." : "Send Begin to see which state handles StampOrder."
  const note = transient.length ? " 0 snapshots for " + transient.join(" or ") + "." : ""
  return last.leaf + " committed at #" + last.seq + "." + note
}

const title = "Checkout"
const Panel = Html.component({
  name: "AlwaysCheckoutLab",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.session = dispatch(cursor.session, command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const { totalCents, addressVerified, loop } = cursor.session.settings
    const evidence = inspect(cursor.session)
    const leaf = evidence.commits.at(-1)!.leaf
    const pair = (
      label: string,
      left: string,
      first: string,
      right: string,
      second: string,
      selected: boolean,
    ) =>
      h.div
        .class("aw-choice")
        .attrs({ role: "group", "aria-label": label })
        .children(
          h.span(label),
          h.div(button(h, left, first, true, selected), button(h, right, second, true, !selected)),
        )
    return h.div
      .class("aw")
      .attrs({ "data-explorable": "always-checkout", role: "group", "aria-label": title })
      .children(
        h.div
          .class("aw-settings")
          .children(
            pair(
              "Order total",
              "standard",
              "$120 (Standard)",
              "high",
              "$850 (High value)",
              totalCents === 12000,
            ),
            pair("Address", "verified", "Verified", "missing", "Missing", addressVerified),
            pair("Cycle wire", "normal", "Normal", "cycle", "Loop back to Preparing", !loop),
          ),
        h.div
          .class("aw-actions")
          .children(
            button(h, "Begin", "Begin", leaf === "Idle"),
            button(h, "VerifyAddress", "VerifyAddress", leaf === "Validating"),
            button(h, "Reset", "Reset"),
            leaf === "Validating" && h.code("VerifyAddress → .update(Checkout, …)"),
            loop && h.code("Validating → always(Preparing)"),
          ),
        h.div
          .class("aw-summary")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(summary(evidence, loop)),
        h.div
          .class("aw-split")
          .children(
            h.div
              .class("aw-fold")
              .children(
                h.h3("Inside the fold"),
                !evidence.error &&
                  h.span
                    .class("aw-count")
                    .children("Microsteps in last commit: ", String(evidence.rows.length)),
                fold(h, evidence),
              ),
            h.div
              .class("aw-stream")
              .children(
                h.h3("What subscribers see"),
                h.span.class("aw-count").children("Published commits: ", String(evidence.commits.length)),
                stream(h, evidence),
              ),
          ),
      )
  },
})

export const checkoutLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "Follow the automatic transitions and the queued StampOrder event inside one checkout commit.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
