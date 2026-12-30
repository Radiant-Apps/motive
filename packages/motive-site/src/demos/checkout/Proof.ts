import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { tokenizeTypeScript } from "../../components/CodeFrame.js"
import { breakLongIdentifier, renderInline } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { button, type UI } from "../scopedInstrument.js"
import { cases } from "./cases.js"

const title = "Break the Checkout Contract"

function source(h: UI, code: string, broken: boolean) {
  const lines = tokenizeTypeScript(code)
  const assembly = code.includes("Statechart.make")
  return h.pre.class("co-source").children(
    h.code.class("ms-source").children(
      lines.flatMap((line, i) => {
        const text = line.map((t) => t.text).join("")
        const read = broken && !assembly && i > 0 && i < lines.length - 1
        return [
          i > 0 && "\n",
          h.span.attr("data-read", read ? "illegal" : undefined).children(
            line.map((token) => {
              const content = h.span
                .attr("data-token", token.kind)
                .children(token.text.startsWith(".") && h.wbr, breakLongIdentifier(h, token.text))
              return broken && text.includes("Statechart.make") && token.text === "Order"
                ? h.u(content)
                : content
            }),
          ),
        ]
      }),
    ),
  )
}

const Proof = Html.component({
  name: "CheckoutProof",
  props: Schema.Struct({}),
  model: Schema.Struct({ selected: Schema.Int, variant: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ selected: 0, variant: 0 }),
  update: ({ model }, message) =>
    message.startsWith("case-")
      ? { selected: Number(message.slice(5)), variant: 0 }
      : { ...model, variant: Number(message.slice(5)) },
  view(h, { selected, variant }) {
    const item = cases[selected]!
    const fix = item.fixes[variant - 1]
    const inline = (text: string) => renderInline(h, text, "identifiers")
    const diagnostic = item.error.split("required in type '")[1]!.slice(0, -2)
    return h.div
      .class("co", "co-proof")
      .attrs({ "aria-label": title, role: "group", "data-explorable": "checkout-proof" })
      .children(
        h.div.class("co-bar").children(h.h3(title)),
        h.div
          .class("co-options")
          .attrs({ role: "group", "aria-label": "Checkout contract" })
          .children(cases.map((c, i) => button(h, "case-" + i, c.label, true, selected === i))),
        h.div.class("co-panel").children(
          h.h4(inline(item.title)),
          h.p(inline(item.intro)),
          h.div
            .class("co-options")
            .attrs({ role: "group", "aria-label": "Source" })
            .children(
              button(h, "show-0", "Broken", true, !fix),
              item.fixes.map((f, i) => button(h, "show-" + (i + 1), f.label, true, variant === i + 1)),
            ),
        ),
        source(h, fix?.code ?? item.broken, !fix),
        h.div
          .class("co-panel")
          .children(
            h.div
              .attr("role", "status")
              .children(
                fix
                  ? h.strong.class("co-ok").children("TypeScript · No errors")
                  : h.div
                      .class("co-error")
                      .children(h.strong("TS2345"), h.code(breakLongIdentifier(h, diagnostic))),
              ),
            fix
              ? h.p(inline(fix.text))
              : [
                  h.p(inline(item.explanation)),
                  h.details
                    .key(String(selected))
                    .children(h.summary("Compiler output"), h.code(item.error)),
                  selected === 0 && h.p("Choose the minimal fix that matches what the UI actually wants:"),
                ],
          ),
      )
  },
})

export const proof: Explorable = {
  _tag: "Explorable",
  title,
  outcome: cases.map((c) => c.title).join(". "),
  render: (h, key) => Proof(h, { key, props: {} }),
}
