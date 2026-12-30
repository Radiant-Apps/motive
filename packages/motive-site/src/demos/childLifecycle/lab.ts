import { Effect } from "effect"
import { button, commandPanel, type UI, type Draw } from "../CommandPanel.js"
import { openLab, type Lab, type Worker } from "./runtime.js"
import { styles } from "./styles.js"

function identity(h: UI, worker: Worker) {
  const { id, coordinate } = worker
  return h.details
    .class("xl-id")
    .children(h.summary(id.slice(0, 13) + "…" + id.slice(-5)), h.code(id), h.code(coordinate))
}

function revision(h: UI, label: string, revision: number) {
  return h.div.class("xl-revision").children(h.span(label), h.strong(String(revision)))
}

function parentCard(h: UI, { parent, draft, active }: Lab) {
  const terminal = parent._tag !== "Running"
  const slot = parent.children[0]
  const state = terminal ? parent._tag : parent.configuration.at(-1)
  return h.div.class("xl-card", "xl-parent").children(
    h.div.class("xl-line").children(h.strong("Document"), h.span("seq #" + parent.seq)),
    h.div.class("xl-state").children(state),
    active
      ? [
          revision(h, draft.documentId + " · revision", draft.revision),
          h.div
            .class("xl-actions")
            .children(
              button(h, "edit", "Edit parent → rev " + (draft.revision + 1)),
              button(h, "cancel", "Cancel export"),
            ),
        ]
      : terminal
        ? h.div.class("xl-empty").children("Reset the lab to start a new export.")
        : [
            h.div.class("xl-line").children(
              h.span("documentId"),
              h.div
                .class("xl-actions")
                .attrs({ role: "group", "aria-label": "Document ID" })
                .children(
                  ...["guide", "notes"].map((id) =>
                    button(h, id, id, { pressed: draft.documentId === id }),
                  ),
                ),
            ),
            h.div
              .class("xl-line")
              .children(
                h.span("revision"),
                h.div
                  .class("xl-step")
                  .children(
                    button(h, "previous", "−", { disabled: draft.revision === 1 }).attr(
                      "aria-label",
                      "Decrease revision",
                    ),
                    h.strong(String(draft.revision)),
                    button(h, "next", "+").attr("aria-label", "Increase revision"),
                  ),
              ),
            h.div.class("xl-actions").children(button(h, "begin", `Start export (rev ${draft.revision})`)),
            h.div
              .class("xl-actions")
              .children(button(h, "empty", "Try empty ID"), button(h, "zero", "Try revision 0")),
          ],
    h.div
      .class("xl-slot")
      .children(
        slot
          ? h.details.children(h.summary("ExportWorker · " + slot.status), h.code(slot.ref))
          : h.span("ExportWorker · Unmounted"),
        !terminal && button(h, "interrupt", "Interrupt root"),
      ),
  )
}

function childCard(h: UI, { active, uploading, activity, verdict, parent }: Lab) {
  if (!active || !uploading || !activity)
    return h.div
      .class("xl-card", "xl-vacant")
      .children(
        h.strong("ExportWorker"),
        h.div.class("xl-state").children("Unmounted"),
        parent._tag === "Running" &&
          h.div
            .class("xl-reason")
            .children(
              verdict.outcome === "MalformedEvent"
                ? h.code('BeginExport.documentId ≠ ""')
                : verdict.outcome === "ChildArmingDefect"
                  ? h.code("ExportInput.revision > 0")
                  : "Start an export to capture a fresh input.",
            ),
      )
  return h.div
    .class("xl-card", "xl-child")
    .children(
      h.div
        .class("xl-line")
        .children(h.strong("ExportWorker #" + active.number), h.span("seq #" + active.child.seq)),
      h.div
        .class("xl-line")
        .children(
          h.span.class("xl-state").children(uploading._tag),
          h.span.class("xl-live").children(active.child._tag),
        ),
      h.div
        .class("xl-birth")
        .children(
          h.div("Captured at parent #" + active.member.revision),
          revision(h, active.input.documentId + " · revision", active.input.revision),
        ),
      h.div
        .class("xl-propagation")
        .children(
          h.div.children(h.span("Uploading"), h.strong(uploading.documentId + " · r" + uploading.revision)),
          h.div.children(
            h.span("UploadDocument"),
            h.strong(activity.documentId + " · r" + activity.revision),
          ),
        ),
      h.div.class("xl-slot").children(identity(h, active), button(h, "finish", "Finish upload")),
    )
}

function row(h: UI, worker: Worker) {
  const { number, child, input } = worker
  const index = number - 1
  return h.div
    .key(worker.id)
    .class("xl-row")
    .attrs({
      "data-worker": String(number),
      "data-status": child._tag,
      role: "group",
      "aria-label": "Worker #" + number,
    })
    .children(
      h.div
        .class("xl-line")
        .children(
          h.strong("#" + number + " · " + child._tag),
          h.span(input.documentId + " · r" + input.revision),
        ),
      h.code(worker.coordinate),
      identity(h, worker),
      child._tag === "Cancelled" &&
        h.div
          .class("xl-actions")
          .children(
            button(h, "late:" + index, `Deliver late result (r${input.revision}.pdf)`).attr(
              "aria-label",
              `Deliver late result (r${input.revision}.pdf) from worker #${number}`,
            ),
            button(h, "handle:" + index, "Send to old handle").attr(
              "aria-label",
              `Send to old handle for worker #${number}`,
            ),
          ),
      child._tag === "Done" && h.code(String(child.value)),
    )
}

function draw(h: UI, lab: Lab) {
  const { verdict, history } = lab
  return h.div.children(
    h.div.class("xl-grid").children(parentCard(h, lab), childCard(h, lab)),
    h.div.class("xl-history").children(
      h.strong("Incarnation history"),
      history.map((worker) => row(h, worker)),
    ),
    h.div
      .class("xl-verdict")
      .attrs({ role: "status", "aria-atomic": "true", "data-outcome": verdict.outcome })
      .children(
        h.code(verdict.action),
        h.div
          .class("xl-line")
          .children(
            h.strong(verdict.outcome),
            h.code(
              `seq #${verdict.before} → #${verdict.after}` +
                (verdict.before === verdict.after ? " (unchanged)" : ""),
            ),
          ),
        h.div(verdict.explanation),
      ),
  )
}

export const exportLifecycleLab = commandPanel(
  "export-lifecycle-lab",
  "Export a PDF",
  "Edit the parent mid-upload, then cancel and replace the worker. Deliver the retired worker’s result or send a command to its old handle.",
  Effect.map(
    openLab,
    (dispatch) => (action: string) =>
      Effect.map(
        dispatch(action),
        (lab): Draw =>
          (h) =>
            draw(h, lab),
      ),
  ),
  { prefix: "xl", styles, loading: "Starting the export…" },
)
