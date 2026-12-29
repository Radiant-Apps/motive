import type { Snapshot } from "@radiantops/motive"
import { Identity } from "@radiantops/motive/driver"
import type { View } from "effect/ui"
import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakLongIdentifier, renderInline, type SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import {
  actions,
  Choices,
  histories,
  initial,
  now,
  prepareBench,
  presets,
  statuses,
} from "./decisionBench.js"
import { styles } from "./styles.js"
export { treeUpgrade } from "./TreePanel.js"

type UI = SiteView<Choices>
type Result = ReturnType<typeof prepareBench>
const title = "Migration Preparation Bench"
const time = (ms: number) => new Date(ms).toISOString().slice(11, 19)
const ref = (member: Snapshot.Member) => "Ref " + Identity.digest(member.ref).slice(0, 8)
const seq = (frame: Snapshot.Frame) => "seq #" + frame.seq
const attempt = (member: Snapshot.Member) => "attempt " + member.attempt
function states(h: UI, frame: Snapshot.Frame) {
  const { program, active } = frame
  function branch(index: number): View.Content<Choices> {
    const node = program.nodes[index]!
    const fields = Object.entries(frame.data[index]!).filter(([name]) => name !== "_tag")
    const children = node.children.filter((i) => active.includes(i))
    return h.div.class("mig-branch").children(
      h.div.class("mig-state").children(
        h.strong(node.tag),
        fields.map(([name, value]) =>
          h.span
            .attr("data-tone", name === "round" && value === 0 ? "warn" : undefined)
            .children(name + ": " + JSON.stringify(value)),
        ),
      ),
      children.length > 0 && h.div.class("mig-children").children(children.map(branch)),
    )
  }
  return h.div.class("mig-states", "mig-code").children(branch(active[0]!))
}
function choices(h: UI, model: Choices, key: keyof Choices, label: string, values: readonly string[]) {
  return h.div
    .class("mig-segments", "mig-" + key)
    .attrs({ role: "group", "aria-label": label })
    .children(
      values.map((value) =>
        h.button
          .attrs({ type: "button", "aria-pressed": model[key] === value ? "true" : "false" })
          .on("click", { ...(key === "preset" ? initial : model), [key]: value })
          .children(value),
      ),
    )
}
function obligation(h: UI, name: string, detail: string, hash?: string) {
  return h.div.class("mig-line", "mig-code").children(h.strong(name), h.span(detail), hash && h.span(hash))
}
function obligations(h: UI, model: Choices, { source }: Result) {
  const frame = source.snapshot
  const timer = frame.timers[0]
  const activity = frame.activities[0]
  const bookmark = Object.values(frame.history)[0]
  if (model.preset === presets[2])
    return h.span.class("mig-code").children("Migration guard: rejects when round < 1")
  if (bookmark) {
    const remembered = Object.keys(bookmark).map((i) => frame.program.nodes[Number(i)]!.tag)
    return [
      h.h4("History Bookmark"),
      obligation(h, "LastWorking", remembered.slice(1).join(".")),
      choices(h, model, "history", "LastWorking", histories),
    ]
  }
  return [
    h.h4("Live Obligations"),
    timer && obligation(h, "ReviewSla", time(timer.deadline!) + "Z", ref(timer)),
    h.span.class("mig-label").children("Disposition"),
    choices(h, model, "timer", "ReviewSla disposition", actions),
    activity && obligation(h, "EnrichCard", attempt(activity), ref(activity)),
    h.span.class("mig-label").children("V1 state"),
    choices(h, model, "status", "EnrichCard V1 state", statuses),
    activity?.retryJournal &&
      h.div.class("mig-code").children("FetchTimeout · " + time(activity.retryJournal.deadline) + "Z"),
    h.span.class("mig-label").children("Disposition"),
    choices(h, model, "activity", "EnrichCard disposition", actions),
  ]
}

const explanations: Record<string, string> = {
  MigrationSourceTimerMustBeDispositioned:
    "For every token present on the source, pass exactly one disposition into `to.restore({ ..., dispositions })`.",
  MigrationSourceActivityMustBeDispositioned:
    "For every token present on the source, pass exactly one disposition into `to.restore({ ..., dispositions })`.",
  MigrationRunningActivityCannotReplace:
    "A running fiber cannot be replaced in place; retain it, or cancel it when no bound Output authority requires the live attempt.",
  MigrationHistoryMustMatchDestination:
    "`Ready.Deferred` moved under `Ready.Review.Deferred` when `Ready` became Parallel; clear the bookmark instead.",
  MigrationHistoryMustMatchSource:
    "`Migration.History.clear(source.history)` checks the exact reference issued for that preparation.",
}
function formatDetail(detail: string) {
  // Obligation failures carry a JSON address. History failures can carry a plain path.
  try {
    return JSON.stringify(JSON.parse(detail), null, 2)
  } catch {
    return detail
  }
}
function result(h: UI, { source, prepared, rejection, violation }: Result) {
  const before = source.snapshot
  if (!prepared) {
    const tag = violation ? violation._tag : rejection._tag
    const detail = violation ? formatDetail(violation.detail) : JSON.stringify(rejection, null, 2)
    return [
      h.strong
        .attr("data-tone", violation ? "error" : "warn")
        .children(violation ? "Preparation refused" : "Typed failure"),
      h.code.class("mig-tag").children(breakLongIdentifier(h, tag)),
      detail && h.pre.attr("tabindex", "0").children(detail),
      violation &&
        h.div.children(renderInline(h, explanations[violation._tag] ?? violation._tag, "camelCase")),
      h.div.class("mig-unchanged").children("V1 snapshot untouched (remains at " + seq(before) + ")"),
    ]
  }
  const { snapshot, plan, microsteps } = prepared
  const timer = snapshot.timers[0]
  const activity = snapshot.activities[0]
  const sameTimer = timer?.ref === before.timers[0]?.ref
  const sameActivity = activity?.ref === before.activities[0]?.ref
  const intents = plan.map((intent) => {
    if (intent._tag !== "Start" && intent._tag !== "Stop") return intent._tag
    const owner = intent._tag === "Start" ? snapshot : before
    return intent._tag + "(" + owner.program.mounts[intent.member.mount]!.name + ")"
  })
  return [
    h.div
      .class("mig-result")
      .attr("data-tone", "ok")
      .children(
        h.strong("Prepared V2"),
        h.span(seq(before) + " → #" + snapshot.seq + " · " + microsteps + " microsteps"),
      ),
    states(h, snapshot),
    ...(before.timers.length
      ? [
          h.div.class("mig-code").children("entry() not replayed"),
          obligation(h, "ReviewSla", timer ? time(timer.deadline!) + "Z" : "None", timer && ref(timer)),
          h.span
            .attr("data-tone", timer ? (sameTimer ? "ok" : "active") : "neutral")
            .children(
              timer
                ? sameTimer
                  ? "Original deadline, same Ref"
                  : "New 60m deadline, fresh Ref"
                : "Suppressed during restore",
            ),
          obligation(
            h,
            "EnrichCard",
            activity ? attempt(activity) : "Cancelled",
            activity && ref(activity),
          ),
          activity &&
            h.span
              .attr("data-tone", sameActivity ? "ok" : "active")
              .children(
                sameActivity ? "Retained (same Ref)" : "Replaced (fresh Ref, empty retry journal)",
                activity.retryJournal && " · " + time(activity.retryJournal.deadline) + "Z",
              ),
        ]
      : [obligation(h, "LastWorking", Object.keys(snapshot.history).length ? "Retained" : "None")]),
    obligation(h, "Plan intents", intents.join(" · ") || "None"),
  ]
}

const Bench = Html.component({
  name: "MigrationBench",
  props: Schema.Struct({}),
  model: Choices,
  message: Choices,
  restore: false,
}).make({
  init: () => initial,
  update: (_, next) => next,
  head: () => [HtmlHead.style(styles)],
  view(h, model) {
    const run = prepareBench(model)
    return h.div
      .class("mig")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "migration-bench" })
      .children(
        h.div
          .class("mig-head")
          .children(
            h.h3(title),
            h.span.class("mig-code").children("Migration clock: " + time(now) + " UTC"),
            h.button.attr("type", "button").on("click", initial).children("Reset"),
          ),
        choices(h, model, "preset", "V1 Source Snapshot", presets),
        h.div
          .class("mig-pair")
          .children(
            h.div
              .class("mig-pane")
              .children(
                h.div
                  .class("mig-line")
                  .children(
                    h.h4("V1 Source Snapshot"),
                    h.span.class("mig-code").children(seq(run.source.snapshot)),
                  ),
                states(h, run.source.snapshot),
                obligations(h, model, run),
              ),
            h.div
              .class("mig-pane", "mig-output")
              .attrs({ role: "status", "aria-atomic": "true" })
              .children(h.h4("Migration.prepare"), result(h, run)),
          ),
      )
  },
})
export const bench: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Real in-browser `Migration.prepare` on V1 Decision snapshots showing live `retain`, `cancel`, `replace`, and omitted dispositions for timers, activities, and history bookmarks, plus typed `MigrationRejected` leaving V1 intact and `entry()` staying at 0.",
  render: (h, key) => Bench(h, { key, props: {} }),
}
