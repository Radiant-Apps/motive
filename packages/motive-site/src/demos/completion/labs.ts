import type { Frame } from "@radiantops/motive"
import { Cause, Effect, Exit, Option } from "effect"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { PublishJob } from "./publish-job.js"
import { openScenarios } from "./scenarios.js"
import { openTerminal } from "./terminal.js"
import { styles } from "./styles.js"

type Terminal = Effect.Success<ReturnType<Effect.Success<typeof openTerminal>>>
type Scenario = Effect.Success<ReturnType<Effect.Success<typeof openScenarios>>>

function field(h: UI, label: string, value: string | number) {
  return h.div.children(h.dt(label), h.dd(String(value)))
}

function stamp(h: UI, frame: Frame) {
  return h.div
    .class("cl-stamp")
    .children(
      h.strong(frame.chartName),
      h.code.attr("data-status", frame._tag).children(frame._tag),
      h.code("seq " + frame.seq),
    )
}

function terminal(s: Terminal): Draw {
  const { frame, ended, pending, parent, probe, confirmation } = s
  const marker = Option.getOrUndefined(frame.at(PublishJob))?.marker
  const staged = pending.length > 0
  const write = frame.activities.find((m) => frame.program.mounts[m.mount]!.tag === "Write")
  const intents = s.plan.map((i) => {
    if (i._tag === "Stop" || i._tag === "Start")
      return i._tag + " " + frame.program.mounts[i.member.mount]!.name
    if (i._tag === "Settle") return i.operation._tag
    if (i._tag === "Emit") return "Emit " + i.address
    return i._tag
  })
  return (h) =>
    h.div.children(
      h.div.class("cl-tools").children(
        h.div.class("cl-actions").children(
          ["Finish", "Fail", "Crash", "Interrupt", "Cancel", "unborn"].map((id) =>
            button(h, id, id === "unborn" ? "Interrupt before start" : id, {
              disabled: !!ended || (staged && id !== "Interrupt"),
            }),
          ),
        ),
      ),
      h.div
        .class("cl-snapshot")
        .attr("role", "status")
        .children(
          stamp(h, frame),
          h.div
            .class("cl-pair")
            .children(
              h.div.children(
                h.strong("Outcome"),
                h.dl.children(
                  frame.cause
                    ? field(h, "snapshot.cause", frame.cause.reasons.map(String).join(", "))
                    : field(h, "snapshot.value", JSON.stringify(frame.value) ?? "undefined"),
                  field(h, "Decision plan", intents.join(" · ") || "No intents"),
                ),
              ),
              h.div.children(
                h.strong("Retained state"),
                h.dl.children(
                  field(h, "snapshot.configuration", JSON.stringify(frame.configuration)),
                  field(h, "PublishJob.marker", JSON.stringify(marker) ?? "No root data"),
                  field(h, "snapshot.work", Object.keys(frame.work).length),
                ),
              ),
            ),
        ),
      h.div
        .class("cl-tools")
        .children(
          h.div
            .class("cl-row")
            .children(
              h.strong("Publication"),
              h.code.attr("role", "status").children("pendingPublications · " + pending.length),
            ),
          h.div
            .class("cl-row")
            .children(
              h.span(
                confirmation
                  ? confirmation.outcome + " (" + confirmation.reason + "). The owner has already left."
                  : staged
                    ? ended
                      ? "The provider still owes publication."
                      : "Write is " + write?.status + ". Interrupt the job."
                    : ended
                      ? "Reset to stage an output before interrupting."
                      : "Stage an output, then interrupt the job.",
              ),
              staged || confirmation
                ? button(h, "confirm", "Confirm publication", { disabled: !ended || !!confirmation })
                : button(h, "stage", "Stage output", { disabled: !!ended }),
            ),
        ),
      h.div
        .class("cl-tools")
        .children(
          h.strong("After the job ends"),
          h.div
            .class("cl-actions")
            .children(
              button(h, "send", "Send Finish after end", { disabled: !ended }),
              button(h, "repeat", "Repeat Interrupt", { disabled: !ended || ended._tag === "Cancelled" }),
              button(h, "parent", "Parent .send to settled child", { disabled: !ended }),
            ),
          h.div
            .attr("role", "status")
            .children(
              ended?._tag === "Cancelled" && h.div("The child client has no interrupt command."),
              probe &&
                h.dl
                  .class("cl-pair")
                  .children(
                    field(
                      h,
                      "Simulator",
                      probe.decision.outcome +
                        " · committed: " +
                        probe.decision.committed +
                        " · seq " +
                        frame.seq +
                        " → " +
                        probe.decision.snapshot.seq,
                    ),
                    field(h, "Memory client", probe.reply + " · seq " + probe.before + " → " + probe.after),
                  ),
              parent &&
                h.div
                  .class("cl-verdict")
                  .children(
                    h.code(parent.violation),
                    h.span(
                      "The legal slot is " +
                        parent.slot +
                        ". Queue rolled back the update to sends (" +
                        parent.sends +
                        ") and stayed at seq " +
                        parent.seq +
                        ".",
                    ),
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

function scenario(s: Scenario): Draw {
  const { frame } = s
  return (h) => {
    const controls = h.div.class("cl-actions")
    const verdict = h.div.class("cl-verdict")
    const pair = h.dl.class("cl-pair")
    function content() {
      if (s.mode === "join") {
        const leaf = (region: string) =>
          frame.configuration.find((p) => p.startsWith("Checks." + region + "."))?.slice(7)
        const legal = leaf("Legal")
        const editorial = leaf("Editorial")
        return [
          controls.children(
            button(h, "approve", "Approve legal", { disabled: legal !== "Legal.Reading" }),
            button(h, "reject", "Reject editorial", { disabled: editorial !== "Editorial.Editing" }),
          ),
          pair.children(
            branch(
              h,
              "Legal",
              s.results ? result(s.results.Legal) : legal!,
              !!s.results || legal === "Legal.Approved",
            ),
            branch(
              h,
              "Editorial",
              s.results ? result(s.results.Editorial) : editorial!,
              !!s.results || editorial === "Editorial.Rejected",
            ),
          ),
          verdict.children(
            h.code("State.done(Checks)"),
            s.results ? "Report received both exits. Review stays running." : "Waiting for both regions.",
          ),
        ]
      }
      if (s.mode === "batch") {
        const token = Object.values(frame.work)[0]?.token
        const presets = controls.children(
          button(h, "checks", "Activities", { pressed: !s.jobs && !!s.keys.length }),
          button(h, "empty", "Empty batch", { pressed: !s.jobs && !s.keys.length }),
          button(h, "children", "Child jobs", { pressed: s.jobs }),
        )
        const cohort = token
          ? h.details.children(h.summary("Cohort token"), h.code(token))
          : h.span("Cohort token retired")
        if (s.jobs)
          return [
            presets,
            controls.children(
              button(h, "complete", "Finish legal", { disabled: s.legal !== "Running" }),
              button(h, "cancel", "Leave owner early (CancelAll)", { disabled: !token }),
            ),
            pair.children(
              branch(h, "legal", s.legal, s.legal !== "Running"),
              branch(h, "editorial", s.editorial, s.editorial !== "Running"),
            ),
            verdict.children(
              h.code("Jobs.Done"),
              token
                ? "Waiting for unfinished children."
                : "Suppressed when Queue entered " + frame.configuration.at(-1) + ".",
              cohort,
            ),
            s.rejected && h.dl.children(field(h, "Captured editorial client · send.Finish()", s.rejected)),
          ]
        const members = frame.activities
        const running = (key: string) => members.some((m) => m.key === key && m.status === "Running")
        return [
          presets,
          s.keys.length > 0 &&
            controls.children(
              button(h, "legal", "Pass legal", { disabled: !running("legal") }),
              button(h, "editorial", "Fail editorial", { disabled: !running("editorial") }),
            ),
          s.keys.length > 0 &&
            pair.children(
              s.keys.map((key) => {
                const member = members.find((m) => m.key === key)!
                return branch(h, key, member.exit ? result(member.exit) : member.status, !!member.exit)
              }),
            ),
          verdict.children(
            h.code("Checks.Done"),
            s.report
              ? h.code(
                  "{ " +
                    Object.entries(s.report)
                      .map(([k, v]) => k + ": " + result(v))
                      .join(", ") +
                    " }",
                )
              : "Waiting for the remaining keys.",
            cohort,
          ),
        ]
      }
      const member = frame.activities[0]
      const waiting = member?.status === "Retrying"
      const journal = member?.retryJournal
      return [
        controls.children(
          button(h, "try", "Try delivery", { disabled: member?.status !== "Running" }),
          button(h, "wake", "Start retry", { disabled: !waiting }),
          button(h, "die", "Throw defect", { disabled: member?.status !== "Running" }),
        ),
        pair.children(
          branch(
            h,
            "Deliver",
            member ? member.status + " · attempt " + member.attempt : "Unmounted",
            !member,
          ),
          field(h, "Runtime.CurrentAttempt", s.attempts.join(" → ") || "No calls yet"),
          field(h, "Driver steps", s.packets.join(" → ") || "No replies yet"),
          field(
            h,
            "retryJournal",
            journal
              ? JSON.stringify(journal.firstFailure) + " · deadline " + journal.deadline + " ms"
              : "None",
          ),
        ),
        verdict.children(
          h.code(frame._tag === "Escalated" ? "Deliver.Defect" : "Deliver.Error"),
          frame.cause
            ? frame.cause.reasons.map(String).join(", ")
            : waiting
              ? "Still waiting. Start the retry at its deadline."
              : "No error delivered.",
        ),
      ]
    }
    return h.div.class("cl-tools").children(
      h.div
        .class("cl-actions cl-modes")
        .attrs({ role: "group", "aria-label": "Settlement scenario" })
        .children(
          button(h, "join", "Parallel join", { pressed: s.mode === "join" }),
          button(h, "batch", "Fixed batch", { pressed: s.mode === "batch" }),
          button(h, "retry", "Retry budget", { pressed: s.mode === "retry" }),
        ),
      h.div.class("cl-scenario").attr("role", "status").children(stamp(h, frame), content()),
    )
  }
}

export const terminalLab = commandPanel(
  "terminal-job",
  "End a publishing job",
  "Compare the result with retained data, then send another command or confirm a pending publication.",
  Effect.map(openTerminal, (dispatch) => (action) => Effect.map(dispatch(action), terminal)),
  { prefix: "cl", styles, loading: "Starting PublishJob…" },
)
export const settlementLab = commandPanel(
  "settlement",
  "When does the owner hear back?",
  "Settle the regions or batch members in either order. Compare retry exhaustion with a defect.",
  Effect.map(openScenarios, (dispatch) => (action) => Effect.map(dispatch(action), scenario)),
  { prefix: "cl", loading: "Starting Review…" },
)
