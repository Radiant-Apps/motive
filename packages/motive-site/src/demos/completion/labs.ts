import type { Frame } from "@radiantops/motive"
import { Cause, Effect, Exit, Option } from "effect"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { PublishJob } from "./publish-job.js"
import { openBatch, openJoin, openRetry } from "./scenarios.js"
import { openPublication, openTerminal } from "./terminal.js"
import { styles } from "./styles.js"

type StateOf<T> = Effect.Success<T> extends (action: string) => infer R ? Effect.Success<R> : never
type Terminal = StateOf<typeof openTerminal>

function field(h: UI, label: string, value: string | number) {
  return h.div.children(h.dt(label), h.dd(String(value)))
}

function stamp(h: UI, frame: Frame) {
  return h.div
    .class("cl-stamp")
    .children(
      h.strong(frame.chartName),
      h.code.attr("data-status", frame._tag).children(frame._tag),
      h.code.class("cl-seq").children("seq " + frame.seq),
    )
}

function terminal({ frame, ended, plan, trigger }: Terminal): Draw {
  const marker = Option.getOrUndefined(frame.at(PublishJob))?.marker
  const intents = plan.map((i) => {
    if (i._tag === "Stop" || i._tag === "Start")
      return i._tag + " " + frame.program.mounts[i.member.mount]!.name
    if (i._tag === "Settle") return i.operation._tag
    if (i._tag === "Emit") return "Emit " + i.address
    return i._tag
  })
  return (h) =>
    h.div.class("cl-tools").children(
      h.div.class("cl-actions").children(
        ["Finish", "Fail", "Crash", "Interrupt", "Cancel", "unborn"].map((id) =>
          button(h, id, id === "unborn" ? "Interrupt before start" : id, {
            disabled: !!ended,
            pressed: trigger === id,
          }),
        ),
      ),
      h.div
        .class("cl-snapshot")
        .attr("role", "status")
        .children(
          stamp(h, frame),
          h.dl
            .class("cl-pair cl-outcome")
            .children(
              frame.cause
                ? field(h, "snapshot.cause", frame.cause.reasons.map(String).join(", "))
                : h.div.children(
                    h.dt("snapshot.value"),
                    frame._tag === "Done"
                      ? h.dd(JSON.stringify(frame.value))
                      : h.dd.class("cl-muted").children(ended ? "none" : "none until Done"),
                  ),
              field(h, "PublishJob.marker", JSON.stringify(marker) ?? "No root data"),
            ),
          h.dl
            .class("cl-meta")
            .children(
              field(
                h,
                "snapshot.configuration",
                "[" + frame.configuration.map((p) => JSON.stringify(p)).join(", ") + "]",
              ),
              field(h, "snapshot.work", Object.keys(frame.work).length),
              !!ended &&
                h.div
                  .class("cl-plan")
                  .children(
                    h.dt("Decision plan"),
                    h.dd.children(intents.length ? intents.map((i) => h.span(i)) : "No intents"),
                  ),
            ),
        ),
    )
}

function result(exit: Exit.Exit<unknown, unknown>) {
  return Exit.isSuccess(exit)
    ? "Exit.Success"
    : "Exit.Failure(" + JSON.stringify(Cause.squash(exit.cause)) + ")"
}

function branch(h: UI, label: string, value: string, settled: boolean) {
  return h.div.attr("data-settled", String(settled)).children(h.dt(label), h.dd(value))
}

function join({ frame, results }: StateOf<typeof openJoin>): Draw {
  const leaf = (region: string) =>
    frame.configuration.find((p) => p.startsWith("Checks." + region + "."))?.slice(7)
  const legal = leaf("Legal")
  const editorial = leaf("Editorial")
  return (h) =>
    h.div.class("cl-tools").children(
      h.div
        .class("cl-actions")
        .children(
          button(h, "approve", "Approve legal", { disabled: legal !== "Legal.Reading" }),
          button(h, "reject", "Reject editorial", { disabled: editorial !== "Editorial.Editing" }),
        ),
      h.div
        .class("cl-readout")
        .attr("role", "status")
        .children(
          stamp(h, frame),
          h.dl
            .class("cl-pair")
            .children(
              branch(
                h,
                "Legal",
                results ? result(results.Legal) : legal!,
                !!results || legal === "Legal.Approved",
              ),
              branch(
                h,
                "Editorial",
                results ? result(results.Editorial) : editorial!,
                !!results || editorial === "Editorial.Rejected",
              ),
            ),
          h.div
            .class("cl-verdict")
            .children(
              h.code(results ? "State.done(Checks) → Report.results" : "State.done(Checks)"),
              results ? "Report received both exits. Review stays running." : "Waiting for both regions.",
            ),
        ),
    )
}

function batch(s: StateOf<typeof openBatch>): Draw {
  const { frame } = s
  const token = Object.values(frame.work)[0]?.token
  const members = frame.activities
  const running = (key: string) => members.some((m) => m.key === key && m.status === "Running")
  return (h) =>
    h.div.class("cl-tools").children(
      h.div.class("cl-row").children(
        h.div
          .class("cl-modes")
          .attrs({ role: "group", "aria-label": "Batch" })
          .children(
            button(h, "checks", "Activities", { pressed: !s.jobs && !!s.keys.length }),
            button(h, "empty", "Empty batch", { pressed: !s.jobs && !s.keys.length }),
            button(h, "children", "Child jobs", { pressed: s.jobs }),
          ),
        button(h, "restart", "Reset"),
      ),
      s.jobs
        ? h.div
            .class("cl-actions")
            .children(
              button(h, "complete", "Finish legal", { disabled: s.legal !== "Running" }),
              button(h, "cancel", "CancelAll", { disabled: !token }),
              button(h, "parent", "Send to settled legal", { disabled: !token || s.legal !== "Done" }),
            )
        : s.keys.length > 0 &&
            h.div
              .class("cl-actions")
              .children(
                button(h, "legal", "Pass legal", { disabled: !running("legal") }),
                button(h, "editorial", "Fail editorial", { disabled: !running("editorial") }),
              ),
      h.div
        .class("cl-readout")
        .attr("role", "status")
        .children(
          stamp(h, frame),
          s.jobs
            ? h.dl
                .class("cl-pair")
                .children(
                  branch(h, "legal", s.legal, s.legal !== "Running"),
                  branch(h, "editorial", s.editorial, s.editorial !== "Running"),
                )
            : s.keys.length > 0 &&
                h.dl.class("cl-pair").children(
                  s.keys.map((key) => {
                    const member = members.find((m) => m.key === key)!
                    return branch(h, key, member.exit ? result(member.exit) : member.status, !!member.exit)
                  }),
                ),
          h.div.class("cl-verdict").children(
            h.code(s.jobs ? "Jobs.Done" : "Checks.Done"),
            s.jobs
              ? token
                ? "Waiting for unfinished children."
                : "Suppressed when Queue entered " + frame.configuration.at(-1) + "."
              : s.report
                ? h.code(
                    s.keys.length
                      ? "{ " +
                          Object.entries(s.report)
                            .map(([k, v]) => k + ": " + result(v))
                            .join(", ") +
                          " }"
                      : "{}",
                  )
                : "Waiting for the remaining keys.",
            token
              ? h.details.children(h.summary("Cohort token"), h.code(token))
              : h.span("Cohort token retired"),
          ),
          s.jobs &&
            s.parent &&
            h.div
              .class("cl-verdict")
              .children(
                h.code(s.parent.violation),
                h.span(
                  "The legal slot is " +
                    s.parent.slot +
                    ". Queue rolled back the update to sends (" +
                    s.parent.sends +
                    ") and stayed at seq " +
                    s.parent.seq +
                    ".",
                ),
              ),
          s.jobs && s.rejected && h.dl.children(field(h, "editorial.send.Finish()", s.rejected)),
        ),
    )
}

function retry({ frame, attempts, packets }: StateOf<typeof openRetry>): Draw {
  const member = frame.activities[0]
  const waiting = member?.status === "Retrying"
  const journal = member?.retryJournal
  return (h) =>
    h.div.class("cl-tools").children(
      h.div
        .class("cl-actions")
        .children(
          button(h, "try", "Try delivery", { disabled: member?.status !== "Running" }),
          button(h, "wake", "Start retry", { disabled: !waiting }),
          button(h, "die", "Throw defect", { disabled: member?.status !== "Running" }),
        ),
      h.div
        .class("cl-readout")
        .attr("role", "status")
        .children(
          stamp(h, frame),
          h.dl
            .class("cl-telemetry")
            .children(
              h.div.children(
                h.dt("Deliver"),
                h.dd.children(
                  member ? [h.span(member.status), h.span("attempt " + member.attempt)] : "Unmounted",
                ),
              ),
              field(h, "Handler attempts recorded", attempts.join(" → ") || "No calls yet"),
              h.div.children(
                h.dt("Driver steps"),
                h.dd.children(packets.length ? packets.map((packet) => h.span(packet)) : "No replies yet"),
              ),
              h.div.children(
                h.dt("retryJournal"),
                h.dd.children(
                  journal
                    ? [
                        h.span(JSON.stringify(journal.firstFailure)),
                        h.span((waiting ? "deadline " : "fired at ") + journal.deadline + " ms"),
                      ]
                    : "None",
                ),
              ),
            ),
          h.div
            .class("cl-verdict")
            .children(
              h.code(frame._tag === "Escalated" ? "Deliver.Defect" : "Deliver.Error"),
              frame.cause
                ? frame.cause.reasons.map(String).join(", ")
                : waiting
                  ? "Still waiting. Start the retry at its deadline."
                  : "No error delivered.",
            ),
        ),
    )
}

function postEnd({ frame, ended, probe, trigger }: Terminal): Draw {
  return (h) =>
    h.div.class("cl-tools").children(
      h.div
        .class("cl-actions")
        .children(
          button(h, "Finish", "Finish", { disabled: !!ended, pressed: frame._tag === "Done" }),
          button(h, "Interrupt", "Interrupt", { disabled: !!ended, pressed: frame._tag === "Interrupted" }),
          button(h, "send", "Send Finish after end", { disabled: !ended, pressed: trigger === "send" }),
          button(h, "repeat", "Repeat Interrupt", { disabled: !ended, pressed: trigger === "repeat" }),
        ),
      h.div
        .class("cl-readout")
        .attr("role", "status")
        .children(
          stamp(h, frame),
          probe &&
            h.dl
              .class("cl-pair cl-replies")
              .children(
                h.div.children(
                  h.dt("Simulator"),
                  h.dd.children(
                    h.span(probe.decision.outcome),
                    h.span("committed: " + probe.decision.committed),
                    h.span
                      .class("cl-seq")
                      .children("seq " + frame.seq + " → " + probe.decision.snapshot.seq),
                  ),
                ),
                h.div.children(
                  h.dt("Memory client"),
                  h.dd.children(
                    h.span(probe.reply),
                    h.span.class("cl-seq").children("seq " + probe.before + " → " + probe.after),
                  ),
                ),
              ),
        ),
    )
}

function publication({ frame, pending, confirmation }: StateOf<typeof openPublication>): Draw {
  const staged = pending.length > 0
  const ended = frame._tag !== "Running"
  const write = frame.activities.find((m) => frame.program.mounts[m.mount]!.tag === "Write")
  return (h) =>
    h.div.class("cl-tools").children(
      h.div
        .class("cl-actions")
        .children(
          button(h, "stage", "Stage output", { disabled: staged || ended }),
          button(h, "Interrupt", "Interrupt", { disabled: !staged || ended }),
          button(h, "confirm", "Confirm publication", { disabled: !ended || !staged }),
        ),
      h.div
        .class("cl-readout")
        .attr("role", "status")
        .children(
          stamp(h, frame),
          h.div
            .class("cl-verdict")
            .children(
              h.div
                .class("cl-row")
                .children(
                  h.strong("Publication"),
                  h.code.class("cl-count").children("pendingPublications · " + pending.length),
                ),
              confirmation
                ? confirmation.outcome + " (" + confirmation.reason + "). The owner has already left."
                : ended
                  ? "The provider still owes publication."
                  : "Write is " + write?.status + ".",
            ),
        ),
    )
}

export const terminalLab = commandPanel(
  "terminal-job",
  "End a publishing job",
  "Compare the result with retained data.",
  Effect.map(openTerminal, (dispatch) => (action) => Effect.map(dispatch(action), terminal)),
  { prefix: "cl", styles, loading: "Starting PublishJob…" },
)
export const parallelJoinLab = commandPanel(
  "parallel-join",
  "Parallel review",
  "Approve legal and reject editorial in either order.",
  Effect.map(openJoin, (dispatch) => (action) => Effect.map(dispatch(action), join)),
  { prefix: "cl", loading: "Starting Review…" },
)
export const batchLab = commandPanel(
  "fixed-batch",
  "Fixed batch",
  "Settle the batch members in either order.",
  Effect.map(openBatch, (dispatch) => (action) => Effect.map(dispatch(action), batch)),
  { prefix: "cl", loading: "Starting Audit…", resettable: false },
)
export const retryLab = commandPanel(
  "retry-budget",
  "Retry budget",
  "Compare retry exhaustion with a defect.",
  Effect.map(openRetry, (dispatch) => (action) => Effect.map(dispatch(action), retry)),
  { prefix: "cl", loading: "Starting Mail…" },
)
export const postEndLab = commandPanel(
  "post-end",
  "After the job ends",
  "The Simulator and the memory client run the same ending independently.",
  Effect.map(openTerminal, (dispatch) => (action) => Effect.map(dispatch(action), postEnd)),
  { prefix: "cl", loading: "Starting PublishJob…" },
)
export const publicationCleanupLab = commandPanel(
  "publication-cleanup",
  "Confirm publication",
  "Stage an output, then interrupt the job.",
  Effect.map(openPublication, (dispatch) => (action) => Effect.map(dispatch(action), publication)),
  { prefix: "cl", loading: "Starting PublishJob…" },
)
