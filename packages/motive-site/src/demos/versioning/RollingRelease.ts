import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { breakIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { duties, initial, policies, route, Routing } from "./routing.js"

const title = "Message routing during a rolling release"
type UI = SiteView<Routing>
function button(h: UI, label: string, id: string, selected: boolean, next: Routing) {
  return h.button
    .key(id)
    .attrs({ type: "button", "data-command": id, "aria-pressed": selected ? "true" : "false" })
    .on("click", next)
    .children(breakIdentifier(h, label, true))
}
function progression(delays: readonly number[]) {
  const start = delays.slice(0, 3).map((ms) => ms + " ms")
  const end = delays.slice(-2).map((ms) => ms / 1000 + " s")
  return [...start, "…", ...end].join(" → ")
}
function routing(h: UI, s: Routing) {
  const result = route(s)
  const { outcome } = result
  const control = outcome === "Control"
  const [sender, recipient] = s.rollback ? ["V2", "V1"] : ["V1", "V2"]
  return h.div.class("rel-routing").children(
    h.div.class("rel-controls").children(
      h.fieldset.children(
        h.legend("Direction"),
        h.div.children(
          button(h, "Rolling upgrade (V1 → V2)", "forward", !s.rollback, { ...s, rollback: false }),
          button(h, "Rollback (V2 → V1)", "rollback", s.rollback, { ...s, rollback: true }),
        ),
      ),
      h.fieldset.children(
        h.legend("Duty kind"),
        h.div.children(duties.map((duty) => button(h, duty, duty, duty === s.duty, { ...s, duty }))),
      ),
      !control &&
        h.fieldset.children(
          h.legend("Wire payload"),
          h.div.children(
            button(h, "Compatible", "compatible", s.compatible, { ...s, compatible: true }),
            button(h, s.rollback ? "V2 only" : "V1 only", "exclusive", !s.compatible, {
              ...s,
              compatible: false,
            }),
          ),
        ),
      h.fieldset.children(
        h.legend("Recipient readsMessagesFrom"),
        h.div.children(
          policies.map((policy, i) =>
            button(
              h,
              ["Sender listed", "Sender unlisted", "Unversioned"][i]!,
              policy,
              policy === s.policy,
              { ...s, policy },
            ),
          ),
        ),
      ),
    ),
    h.div
      .class("rel-route")
      .attr("role", "status")
      .children(
        h.h4("Wire payload excerpt · " + s.duty),
        h.pre(
          "{\n  " +
            Object.entries(result.wire)
              .map(([key, value]) => JSON.stringify(key) + ": " + JSON.stringify(value))
              .join(",\n  ") +
            "\n}",
        ),
        h.h4("Migration.readsMessages"),
        h.div
          .class("rel-summary")
          .children(
            h.span
              .attr("aria-current", s.rollback ? "false" : "true")
              .children("V1 → V2 ", h.strong(String(result.forward))),
            h.span
              .attr("aria-current", s.rollback ? "true" : "false")
              .children("V2 → V1 ", h.strong(String(result.backward))),
          ),
        h.div
          .class("rel-outcome")
          .attr("data-good", control || outcome === "Delivered" ? "true" : "false")
          .children(
            h.strong(control ? "Control duty" : outcome === "Contract" ? "Contract failure" : outcome),
          ),
        control
          ? "No sender stamp. Control and cleanup duties never wait for an application decoder."
          : outcome === "Delivered"
            ? "The recipient decoded the payload on the first try, before checking the sender list."
            : outcome === "Contract"
              ? [
                  h.strong("SchemaError"),
                  " The decoder rejected the payload. For a running recipient, a child escalates ChildContractMismatch and a root parks.",
                  h.details.children(h.summary("Decoder error"), h.pre(String(result.error))),
                ]
              : [
                  h.div.children(
                    `The ${recipient} recipient could not decode the incoming ${sender} ${s.duty} payload (`,
                    h.code(`phase: "${result.error.phase}"`),
                    ").\u00A0",
                    h.code("Migration.readsMessages"),
                    " returned false.",
                  ),
                  h.h4("Delivery retries without parking"),
                  s.duty === "ChildOutcome" &&
                    "The child has already ended. Its outcome stays pending and the parent keeps running. ",
                  `Delivery resumes when a ${sender}-capable recipient returns.`,
                  h.div
                    .class("rel-delays")
                    .children(
                      "Calculated backoff: ",
                      progression(result.delays),
                      " (cap)",
                      h.code("min(60_000, 100 * 2 ** attempt) ms"),
                    ),
                ],
      ),
  )
}

const Rolling = Html.component({
  name: "RollingRelease",
  props: Schema.Struct({}),
  model: Routing,
  message: Routing,
  restore: false,
}).make({
  init: () => initial,
  update: (_, next) => next,
  view: (h, s) =>
    h.section
      .class("rel-lab")
      .attrs({ "data-explorable": "rolling-release", "aria-label": title })
      .children(h.div.class("rel-head").children(h.h3(title)), routing(h, s)),
})
export const rollingRelease: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "Change the sender list and payload to see which messages cross releases and which retry.",
  render: (h, key) => Rolling(h, { key, props: {} }),
}
