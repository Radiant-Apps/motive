import { ModelCheck, Violation } from "@radiantops/motive"
import { Cause, Effect, Result, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../contracts.js"
import { experiment, requirements } from "../lessons/charts/openSlot.js"
import { styles } from "./openSlotStyles.js"

const PanelState = Schema.Struct({
  mode: Schema.Literals(["open", "child", "parent"]),
  fixed: Schema.Boolean,
  both: Schema.Boolean,
  replay: Schema.Boolean,
  revision: Schema.Int,
})

type PanelState = typeof PanelState.Type

export function inspectSlot({ mode, fixed, both, replay }: Omit<PanelState, "revision">) {
  const { machine, search } = experiment(mode, fixed, both)
  const result = Effect.runSync(Effect.result(search))
  if (Result.isFailure(result)) {
    const error = result.failure
    if (!(error instanceof Violation && error._tag === "ResourceRequirementsNotClosed")) throw error
    return {
      status: error._tag,
      summary: error.detail + " · Boot failed before exploration (0 states)",
      detail: requirements
        .map(
          ({ source, direction, slot, reason }) =>
            source.tag + "." + direction + " · slot " + slot + " · " + reason,
        )
        .join("\n"),
    }
  }
  const report = result.success
  const failure = report.violations[0]
  // On the repaired version, run the original failure against the new rules.
  const witness =
    failure ??
    (fixed && both ? Effect.runSync(experiment(mode, false, true).search).violations[0] : undefined)
  const snapshot =
    witness && (replay || fixed)
      ? Effect.runSync(ModelCheck.replay(machine, witness.trace)).snapshot
      : undefined
  const error = snapshot?.cause?.reasons.find(Cause.isFailReason)
  return {
    status: report.status,
    summary:
      report.states + " states · " + report.transitions + " transitions · exhaustive: " + report.exhaustive,
    detail: failure && ModelCheck.formatCounterexample(failure),
    reachability: "unreachable: " + JSON.stringify(report.reachability.unreachable),
    replay:
      snapshot &&
      "Replay → " +
        snapshot._tag +
        " " +
        snapshot.configuration.filter(Boolean).join(", ") +
        (error ? " " + JSON.stringify(error.error) : "") +
        (failure?.kind === "Deadlock" ? " · Can happen next: Nothing" : ""),
  }
}

const Panel = Html.component({
  name: "OpenSlotWitness",
  props: Schema.Struct({}),
  model: PanelState,
  message: Schema.Literals(["open", "child", "parent", "bug", "fix", "success", "both", "run", "replay"]),
  restore: false,
}).make({
  init: () => ({ mode: "open", fixed: false, both: true, replay: false, revision: 0 }),
  update: ({ model }, command) => {
    const next = { ...model, replay: command === "replay", revision: model.revision + 1 }
    switch (command) {
      case "open":
      case "child":
      case "parent":
        return { ...next, mode: command, fixed: false, both: true }
      case "bug":
      case "fix":
        return { ...next, fixed: command === "fix" }
      case "success":
      case "both":
        return { ...next, both: command === "both" }
      default:
        return next
    }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, model) {
    const { mode, fixed, both } = model
    const child = mode === "child"
    const open = mode === "open"
    const report = inspectSlot(model)
    const choice = (
      id: "open" | "child" | "parent" | "bug" | "fix" | "success" | "both",
      label: string,
      selected: boolean,
    ) =>
      h.button
        .attrs({ type: "button", "data-command": id, "aria-pressed": selected ? "true" : "false" })
        .on("click", id)
        .children(label)
    return h.div
      .class("ms-slot")
      .attrs({
        "data-explorable": "open-slot-witness",
        role: "group",
        "aria-label": "Check both sides of the Resource slot",
      })
      .children(
        h.div
          .class("slot-modes")
          .attrs({ role: "group", "aria-label": "State machine" })
          .children(
            choice("open", "Direct open", open),
            choice("child", "Closed child", child),
            choice("parent", "Bound parent", mode === "parent"),
          ),
        h.div.class("slot-body").children(
          h.code
            .class("slot-binding")
            .children(
              open
                ? "invoke(Read, input).using(Pool)"
                : child
                  ? "provide(LocalPool, { capacity: 1 })"
                  : "spawn(CacheReaderChart).bind(CacheReaderChart.Pool, LocalPool)",
            ),
          !open &&
            h.div
              .class("slot-settings")
              .children(
                h.div
                  .attrs({ role: "group", "aria-label": "Failure rule" })
                  .children(
                    h.strong(child ? "Read.Error" : "CacheReaderChart.Error"),
                    choice("bug", child ? "Failed · State.Atomic" : "Degraded · State.Atomic", !fixed),
                    choice("fix", child ? "Failed · State.Error" : "Unavailable · State.Done", fixed),
                  ),
                h.div
                  .attrs({ role: "group", "aria-label": "Outcomes" })
                  .children(
                    h.strong(child ? "Read outcomes" : "Child outcomes"),
                    choice("success", "Success only", !both),
                    choice("both", "Success + failure", both),
                  ),
                h.code
                  .class("slot-binding")
                  .children(
                    (child ? "Read" : "CacheReader") +
                      ": [Exit.succeed(42)" +
                      (both ? (child ? ", Exit.fail(unavailable)" : ', Exit.fail("Busy")') : "") +
                      "]",
                  ),
              ),
          h.div.class("slot-actions").children(
            h.button
              .attrs({ type: "button", "data-command": "run" })
              .on("click", "run")
              .children(fixed && both ? "Run ModelCheck.verify" : "Run ModelCheck.explore"),
            report.status === "Violated" &&
              h.button
                .attrs({ type: "button", "data-command": "replay" })
                .on("click", "replay")
                .children("Replay witness"),
          ),
          h.div
            .class("slot-result")
            .attrs({ role: "status", "aria-atomic": "true", "data-verdict": report.status })
            .children(
              h.strong.key(String(model.revision)).children(report.status),
              h.span(report.summary),
              report.detail && h.pre(report.detail),
              report.reachability && h.code(report.reachability),
              report.replay && h.b(report.replay),
            ),
        ),
        h.div
          .class("slot-foot")
          .children(
            "Neither check runs live Cache acquire/release hooks or contention on LocalPool. Verify live admission on ",
            h.code("StatechartEngine.layerMemory"),
            " or Cluster.",
          ),
      )
  },
})
export const OpenSlotWitnessExplorable: Explorable = {
  _tag: "Explorable",
  title: "Check both sides of an open Resource slot",
  outcome: "Replay a failed read and a failed child, then check the repaired rules.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
