import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { breakIdentifier, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import {
  advise,
  checkpoint,
  checkpointPhases,
  duties,
  initial,
  policies,
  route,
  Routing,
  storage,
  storagePhases,
} from "./routing.js"

const title = "Rolling Release & Message Compatibility Lab"
const Choices = Schema.Struct({
  ...Routing.fields,
  advisor: Schema.Boolean,
  checkpoint: Schema.NullOr(Schema.Literals(checkpointPhases)),
  storage: Schema.Literals(storagePhases),
})
type Choices = typeof Choices.Type
type UI = SiteView<Choices>
function button(h: UI, label: string, id: string, selected: boolean, next: Choices) {
  return h.button
    .key(id)
    .attrs({ type: "button", "data-command": id, "aria-pressed": selected ? "true" : "false" })
    .on("click", next)
    .children(breakIdentifier(h, label, true))
}
function routing(h: UI, s: Choices) {
  const result = route(s)
  const { outcome } = result
  const control = outcome === "Control"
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
        h.h4("Wire payload · " + s.duty),
        h.pre(JSON.stringify(result.wire, null, 2)),
        h.h4("Migration.readsMessages"),
        h.div
          .class("rel-summary")
          .children(
            h.span.children("V1 → V2 ", h.strong(String(result.forward))),
            h.span.children("V2 → V1 ", h.strong(String(result.backward))),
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
                  " The decoder rejected the payload. A child escalates ChildContractMismatch and a root parks.",
                  h.details.children(h.summary("Decoder error"), h.pre(String(result.error))),
                ]
              : [
                  result.error.message,
                  h.h4("Sender stays running · no parking"),
                  h.div
                    .class("rel-delays")
                    .children(result.delays.map((ms) => h.span(ms.toLocaleString("en-US") + " ms"))),
                  h.span("Backoff capped at one minute."),
                ],
      ),
  )
}
function advisor(h: UI, s: Choices) {
  const error = s.checkpoint ? checkpoint(s.checkpoint) : storage(s.storage)
  const { committed, retry, action } = advise(error)
  return h.div.class("rel-routing").children(
    h.div.class("rel-controls").children(
      h.fieldset.children(
        h.legend("CheckpointIncompatible"),
        h.div.children(
          checkpointPhases.map((phase) =>
            button(h, phase, "checkpoint-" + phase, phase === s.checkpoint, { ...s, checkpoint: phase }),
          ),
        ),
      ),
      h.fieldset.children(
        h.legend("StorageError"),
        h.div.children(
          storagePhases.map((phase) =>
            button(h, phase, "storage-" + phase, !s.checkpoint && phase === s.storage, {
              ...s,
              checkpoint: null,
              storage: phase,
            }),
          ),
        ),
      ),
    ),
    h.div
      .class("rel-route")
      .attr("role", "status")
      .children(
        h.h4(error._tag + " · " + error.phase),
        h.pre(error.message),
        h.dl
          .class("rel-facts")
          .children(
            h.dt("Committed?"),
            h.dd(committed),
            h.dt("Safe for unkeyed retry?"),
            h.dd(retry),
            h.dt("Exact next step"),
            h.dd(action),
          ),
      ),
  )
}

const Rolling = Html.component({
  name: "RollingRelease",
  props: Schema.Struct({}),
  model: Choices,
  message: Choices,
  restore: false,
}).make({
  init: () => ({ ...initial, advisor: false, checkpoint: "Reply", storage: "AfterCommit" }),
  update: (_, next) => next,
  view: (h, s) =>
    h.section
      .class("rel-lab")
      .attrs({ "data-explorable": "rolling-release", "aria-label": title })
      .children(
        h.div.class("rel-head").children(h.h3(title)),
        h.div
          .class("rel-views")
          .attrs({ role: "group", "aria-label": "Release checks" })
          .children(
            button(h, "Message routing", "routing", !s.advisor, { ...s, advisor: false }),
            button(h, "Error phase advisor", "advisor", s.advisor, { ...s, advisor: true }),
          ),
        s.advisor ? advisor(h, s) : routing(h, s),
      ),
})
export const rollingRelease: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "Try both directions, change the sender list, and inspect error phases.",
  render: (h, key) => Rolling(h, { key, props: {} }),
}
