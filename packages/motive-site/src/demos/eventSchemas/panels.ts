import { DateTime, Effect, Result, Schema } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { AuthorizePayout } from "./invoice.js"
import {
  openGate,
  openInvoice,
  parse,
  presets,
  routes,
  type Admission,
  type Mode,
  type Routing,
} from "./runtime.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Content = View.Content<string>
function button(h: UI, id: string, label: string, pressed?: boolean) {
  return h.button
    .key(id)
    .attrs({
      type: "button",
      "data-command": id,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .on("click", id)
    .children(label)
}

function panel<T extends { close(): void; act(action: string): void; draw(h: UI): Content }>(
  id: string,
  title: string,
  outcome: string,
  open: () => T,
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "Cursor")({}) {
    session = open()
  }
  class Lifetime extends Command.Service<Lifetime>()("motive-site/" + id, {
    args: { cursor: Cursor },
    success: Schema.Never,
  }) {}
  const Panel = Component.provide(
    Html.component({
      name: id,
      props: Schema.Struct({}),
      model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
      message: Schema.String,
      restore: false,
    }).make({
      init: () => ({ cursor: new Cursor(), revision: 0 }),
      update($, action) {
        const { cursor, revision } = $.model
        if (action === "reset") {
          cursor.session.close()
          cursor.session = open()
        } else cursor.session.act(action)
        const next = { cursor, revision: revision + 1 }
        return revision === 0 ? $.set(next).run(Lifetime.make({ cursor })) : next
      },
      head: () => (id === "event-admission" ? [HtmlHead.style(styles)] : []),
      view: (h, { cursor }) =>
        h.section
          .class("ev-lab")
          .attrs({ "aria-label": title, "data-explorable": id })
          .children(
            h.div.class("ev-head").children(h.h3(title), button(h, "reset", "Reset")),
            cursor.session.draw(h),
          ),
    }),
    Lifetime.toLayer(({ cursor }) =>
      Effect.never.pipe(Effect.ensuring(Effect.sync(() => cursor.session.close()))),
    ),
  )
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function pair(h: UI, name: string, value: string) {
  return h.div.children(h.dt(name), h.dd(value))
}

function transforms(h: UI, { decoded, raw }: Admission) {
  if (!decoded || !raw || typeof raw !== "object") return
  const fields = (key: string, value: string) =>
    h.div
      .class("ev-pair")
      .children(h.span(key), h.code(JSON.stringify(Reflect.get(raw, key))), h.code(value))
  return h.div
    .class("ev-values")
    .children(
      h.div.class("ev-pair").children(h.strong("Field"), h.strong("Wire JSON"), h.strong("Decoded Type")),
      decoded instanceof AuthorizePayout
        ? [
            fields("memo", JSON.stringify(decoded.memo)),
            fields("amountCents", String(decoded.amountCents)),
            fields("releaseAt", String(decoded.releaseAt)),
            h.code("event instanceof AuthorizePayout: " + (decoded instanceof AuthorizePayout)),
            h.code("event.isLarge(): " + decoded.isLarge()),
          ]
        : fields("submittedBy", JSON.stringify(decoded.submittedBy)),
    )
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2)
export const admissionLab = panel(
  "event-admission",
  "Admission Inspector",
  "Send raw JSON to InvoiceChart. A valid payout in Draft is Refused. Submit for review, then authorize the payout to schedule it and raise RecordAudit in one commit.",
  () => {
    const invoice = openInvoice()
    let text = pretty(presets[0].raw)
    let selected: string | undefined = presets[0].id
    let last: Admission | undefined
    return {
      close: invoice.close,
      act(action) {
        if (action === "send") {
          last = invoice.send(text)
          return
        }
        const preset = presets.find(({ id }) => id === action)
        selected = preset?.id
        text = preset ? pretty(preset.raw) : action.slice("edit:".length)
        last = undefined
      },
      draw(h) {
        const { state, seq, auditCount, review, scheduled, accepts } = last?.after ?? invoice.read()
        const valid = Result.isSuccess(parse(text))
        const error = last?.error
        const stage = (
          n: number,
          title: string,
          ...details: (Content | false | undefined | Content[])[]
        ) => {
          const status = last?.stages[n - 1] ?? "Ready"
          return h.div
            .class("ev-stage")
            .attrs({ "data-stage": String(n), "data-result": status })
            .children(
              h.div.class("ev-line").children(h.strong(n + ". " + title), h.span(status)),
              ...details,
              error && status === "Fail" && h.code.class("ev-error").children(error._tag),
            )
        }
        return h.div.children(
          h.div.class("ev-compose").children(
            h.div
              .class("ev-presets")
              .attrs({ role: "group", "aria-label": "JSON presets" })
              .children(presets.map(({ id, label }) => button(h, id, label, selected === id))),
            h.div.class("ev-editor").children(
              h.label.children(
                h.span("Wire JSON"),
                h.textarea
                  .attrs({ rows: "7", spellcheck: "false", "aria-invalid": valid ? "false" : "true" })
                  .value(text)
                  .on("input", ({ value }) => "edit:" + value),
              ),
              h.div.class("ev-line").children(
                h.span
                  .class(valid ? "ev-valid" : "ev-error")
                  .attr("role", "status")
                  .children(valid ? "Valid JSON" : "Invalid JSON"),
                button(h, "send", "Send raw JSON"),
              ),
            ),
          ),
          h.div
            .class("ev-summary")
            .attr("role", "status")
            .children(
              h.strong(state),
              h.code("seq " + (last ? last.before.seq + " → " : "") + seq),
              h.code("Invoice.auditCount " + auditCount),
              last && h.strong(last.outcome),
            ),
          h.div
            .class("ev-stages")
            .children(
              stage(1, "Wire envelope", h.span("JSON object with a string _tag")),
              stage(
                2,
                "Public alphabet",
                h.code("accepts: " + accepts.join(", ")),
                error?._tag === "EventTagMustBelongToChartAlphabet" &&
                  error.address === "RecordAudit" &&
                  h.span("RecordAudit is a private listener, not in accepts."),
              ),
              stage(
                3,
                "Schema decode & transforms",
                last?.decoded && transforms(h, last),
                error?._tag === "MalformedEvent" &&
                  error.address !== undefined && [
                    h.code("address: " + error.address + (error.field ? " · field: " + error.field : "")),
                    h.span("The error omits the rejected value."),
                  ],
              ),
              stage(
                4,
                "Rule selection & commit",
                last?.replay && h.span("The engine returned the original receipt."),
                h.dl
                  .class("ev-fields")
                  .children(
                    pair(
                      h,
                      "Active state",
                      last && last.before.state !== state ? last.before.state + " → " + state : state,
                    ),
                    review && pair(h, "submittedBy", review.submittedBy),
                    scheduled && [
                      pair(h, "memo", scheduled.memo),
                      pair(h, "amountCents", String(scheduled.amountCents)),
                      pair(h, "releaseAt", DateTime.formatIso(scheduled.releaseAt)),
                      pair(h, "flaggedLarge", String(scheduled.flaggedLarge)),
                    ],
                    pair(
                      h,
                      "Invoice.auditCount",
                      last ? last.before.auditCount + " → " + auditCount : String(auditCount),
                    ),
                  ),
              ),
            ),
        )
      },
    }
  },
)

function invocation(last: Routing) {
  const { mode, raw, prepared } = last
  const reviewer = JSON.stringify(raw.reviewer.trim())
  const make = "Approve.make({ reviewer: " + reviewer + " })"
  if (mode === "simulator")
    return prepared
      ? "sim.send(Namespace.prepare(\n  " +
          (prepared.startsWith("Finance/") ? "Finance" : "Legal") +
          ".Approve,\n  " +
          make +
          ",\n))"
      : "sim.send(" + make + ")"
  return (
    JSON.stringify(raw) +
    (raw._tag === "Approve"
      ? ""
      : "\nclient.send." + raw._tag.replaceAll("/", ".") + "({ reviewer: " + reviewer + " })")
  )
}

export const routingLab = panel(
  "event-routing",
  "Namespace Routing & Class Identity",
  "Finance and Compliance/Legal share Approve. A bare Approve fails alphabet lookup on the wire and is ambiguous in Simulator.",
  () => {
    const gate = openGate()
    let mode: Mode = "wire"
    let last: Routing | undefined
    return {
      close: gate.close,
      act(action) {
        if (action === "wire" || action === "simulator") {
          if (mode !== action) last = undefined
          mode = action
          return
        }
        const route = routes.find(({ id }) => id === action)
        if (route) last = gate.send(mode, route)
      },
      draw(h) {
        const { finance, legal, accepts } = last?.state ?? gate.read(mode)
        const inside = last?.inside
        return h.div.children(
          h.div
            .class("ev-mode")
            .attrs({ role: "group", "aria-label": "Send with" })
            .children(
              button(h, "wire", "Engine wire JSON", mode === "wire"),
              button(h, "simulator", "Simulator", mode === "simulator"),
            ),
          h.div.class("ev-actions").children(routes.map(({ id, label }) => button(h, id, label))),
          h.dl.class("ev-fields ev-accepts").children(pair(h, "Declared accepts", accepts.join(", "))),
          h.div
            .class("ev-route")
            .attr("role", "status")
            .children(
              h.div
                .class("ev-summary")
                .children(
                  h.strong(mode === "wire" ? "Last wire _tag" : "Prepared address"),
                  h.code((mode === "wire" ? last?.raw._tag : last?.prepared) ?? "None"),
                  last && h.strong(last.outcome),
                ),
              last && h.code.class("ev-call").children(invocation(last)),
              h.div
                .class("ev-trace")
                .children(
                  h.strong("Inside the rule"),
                  inside
                    ? h.dl
                        .class("ev-fields")
                        .children(
                          pair(h, "event._tag", inside.tag),
                          pair(h, "event instanceof Approve", String(inside.instance)),
                          pair(h, "event.badge()", inside.badge),
                        )
                    : h.span("No rule ran."),
                ),
              h.dl
                .class("ev-regions")
                .children(
                  pair(h, "FinanceRegion", finance ? "Cleared by " + finance.badge : "Pending"),
                  pair(h, "LegalRegion", legal ? "Cleared by " + legal.badge : "Pending"),
                ),
            ),
        )
      },
    }
  },
)
