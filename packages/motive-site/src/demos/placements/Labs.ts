import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import type { Run } from "../../lessons/wave2d/lab.js"
import { Boundary, RulesRun } from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
function button(h: UI, command: string, label: string, disabled = false, pressed?: boolean) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function instance(h: UI, { snapshot }: Run) {
  const path = snapshot.configuration.at(-1)
  return h.div
    .class("plc-instance")
    .children(
      h.code(snapshot.chartName),
      h.strong.key(String(snapshot.seq)).children("#" + snapshot.seq),
      path && h.code.class("plc-path").children(path),
    )
}

function inventory(h: UI, runs: readonly Run[], paths: boolean) {
  const charts = new Set(runs.map((r) => r.snapshot.program.chart))
  return h.div
    .class("plc-inventory")
    .children(
      h.span(
        runs.length +
          (runs.length === 1 ? " instance" : " instances") +
          " · " +
          charts.size +
          (charts.size === 1 ? " registration required" : " registrations required"),
      ),
      paths &&
        Array.from(charts, (chart) =>
          h.div.children(
            h.strong(chart.name + " paths"),
            h.code([...chart.paths.values()].map((path) => path || '""').join(", ")),
          ),
        ),
    )
}

class Pair extends Schema.Class<Pair, { readonly brand: unique symbol }>("PlaybackPair")({}) {
  runs = new Boundary()
}

const Split = Html.component({
  name: "PlaybackBoundary",
  props: Schema.Struct({}),
  model: Schema.Struct({ pair: Pair, paths: Schema.Boolean, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ pair: new Pair(), paths: false, revision: 0 }),
  update: ({ model }, command) => {
    if (command === "restart") return { ...model, pair: new Pair() }
    if (command === "paths") return { ...model, paths: !model.paths }
    if (command === "send") model.pair.runs.send()
    if (command === "deliver") model.pair.runs.deliver()
    return { ...model, revision: model.revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { pair: { runs }, paths }): View.Content<string> {
    const { inline, remote, child, pending } = runs
    const id = child.snapshot.instanceId
    return h.section
      .class("plc-lab")
      .attrs({
        "data-explorable": "playback-boundary",
        "aria-label": "Compare playback instances",
      })
      .children(
        h.div
          .class("plc-actions")
          .children(
            button(h, "send", "Send Toggle to both", !!pending),
            button(h, "deliver", "Deliver child mail", !pending),
            button(h, "paths", "Compiled paths", false, paths),
            button(h, "restart", "Reset"),
          ),
        h.div
          .class("plc-split")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.div
              .class("plc-lane")
              .children(
                h.div
                  .class("plc-run")
                  .children(
                    h.h3("Component placement"),
                    instance(h, inline),
                    h.span("Playback commits with " + inline.snapshot.chartName + "."),
                  ),
                inventory(h, [inline], paths),
              ),
            h.div.class("plc-lane").children(
              h.div.class("plc-run").children(
                h.h3("Spawned child"),
                instance(h, remote),
                h.div
                  .class("plc-wire")
                  .attr("data-pending", pending ? "" : undefined)
                  .children(
                    pending
                      ? [
                          h.span.attr("aria-hidden", "true").class("plc-envelope").children(),
                          h.code(pending.address + " queued ↓"),
                        ]
                      : "Mailbox empty",
                  ),
                instance(h, child),
                h.div
                  .class("plc-id")
                  .children(
                    "Child instance ID ",
                    h.code
                      .attrs({ title: id, "aria-label": id })
                      .children(id.slice(0, 12) + "…" + id.slice(-6)),
                  ),
              ),
              inventory(h, [remote, child], paths),
            ),
          ),
      )
  },
})

class Inspector extends Schema.Class<Inspector, { readonly brand: unique symbol }>("PlaybackRules")({}) {
  rules = new RulesRun("guarded")
}

function stack(h: UI, rules: RulesRun) {
  const { mode, failure, reading } = rules
  const { tier, guarded, trigger } = reading ?? {}
  const reset = trigger === "e:Reset"
  const row = (id: string, label: string, code: string[], verdict: string) =>
    h.div
      .class("plc-row")
      .attrs({
        role: "listitem",
        "data-tier": id,
        "data-result": failure && id !== "leaf" ? "collision" : tier === id ? "winner" : undefined,
      })
      .children(h.strong(label), h.div.children(code.map((text) => h.code(text))), h.span(verdict))
  return h.div
    .class("plc-stack")
    .attr("role", "list")
    .children(
      row(
        "leaf",
        "Player.Playing",
        ["on(Toggle, Player.Paused)"],
        tier === "leaf"
          ? "Handled first"
          : failure
            ? "Separate leaf"
            : reset && tier
              ? "No Reset rule"
              : tier
                ? "Inactive at dispatch"
                : reading?.selection === "Some"
                  ? "Active"
                  : "Inactive",
      ),
      row(
        "host",
        "Host on Player",
        [
          "on(Reset, Player.Paused)",
          ...(mode === "guarded"
            ? ["on(Toggle).when(isLocked)"]
            : mode === "unguarded"
              ? ["on(Toggle, Player.Paused)"]
              : []),
        ],
        failure
          ? "Shadows the start rule"
          : tier === "host"
            ? guarded
              ? "Guard true · intercepted"
              : "Handled Reset"
            : tier === "leaf"
              ? "Skipped"
              : tier === "definition"
                ? mode === "reset"
                  ? "No Toggle rule"
                  : "Guard false · fell through"
                : "Ready",
      ),
      row(
        "definition",
        "Playback on Player",
        ["on(Toggle, Player.Playing)"],
        failure ? "Unreachable" : tier === "definition" ? "Started playback" : tier ? "Skipped" : "Ready",
      ),
    )
}

const Rules = Html.component({
  name: "PlaybackRules",
  props: Schema.Struct({}),
  model: Schema.Struct({ inspector: Inspector, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ inspector: new Inspector(), revision: 0 }),
  update: ({ model: { inspector, revision } }, command) => {
    if (command === "reset" || command === "guarded" || command === "unguarded")
      inspector.rules = new RulesRun(command)
    if (command === "restart") inspector.rules = new RulesRun(inspector.rules.mode)
    if (command === "toggle" || command === "lock" || command === "reset-player")
      inspector.rules.send(command === "reset-player" ? "reset" : command)
    return { inspector, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { inspector: { rules } }): View.Content<string> {
    const { mode, reading, failure, run } = rules
    return h.section
      .class("plc-lab")
      .attrs({
        "data-explorable": "playback-rules",
        "aria-label": "Placement rule lookup",
      })
      .children(
        h.div
          .class("plc-modes")
          .attrs({ role: "group", "aria-label": "Host rule on Player" })
          .children(
            button(h, "reset", "Reset only", false, mode === "reset"),
            button(h, "guarded", "Guarded override", false, mode === "guarded"),
            button(h, "unguarded", "Unguarded Toggle", false, mode === "unguarded"),
          ),
        h.div
          .class("plc-actions")
          .children(
            button(h, "toggle", "Send Toggle", !run),
            button(h, "reset-player", "Send Reset", !run),
            mode === "guarded" && button(h, "lock", reading?.locked ? "Unlock MediaApp" : "Lock MediaApp"),
            button(h, "restart", "Reset run", !run),
          ),
        h.div.attrs({ role: "status", "aria-atomic": "true" }).children(
          h.div
            .class("plc-verdict")
            .attr("data-failed", failure ? "" : undefined)
            .children(
              failure
                ? [h.strong("Assembly failed"), h.code(failure.message)]
                : [h.strong("Assembled"), h.code(run!.paths.map((path) => path || '""').join(", "))],
            ),
          stack(h, rules),
          h.div
            .class("plc-reading")
            .children(
              reading
                ? [
                    h.strong(h.code(reading.path + " · #" + reading.seq)),
                    mode === "guarded" && h.code("MediaApp.locked = " + reading.locked),
                    mode === "guarded" && h.code("MediaApp.blocked = " + reading.blocked),
                    h.code
                      .class("plc-selection")
                      .children("Selection.option(playing, snapshot) → " + reading.selection),
                  ]
                : "No runtime instance · fix shadowing to assemble",
            ),
        ),
      )
  },
})

export const boundaryLab: Explorable = {
  _tag: "Explorable",
  title: "Single macrostep vs. separate mailbox",
  outcome: "MediaApp commits Player.Playing while Transport waits in Track.Paused for its own Toggle.",
  render: (h, key) => Split(h, { key, props: {} }),
}

export const ruleLab: Explorable = {
  _tag: "Explorable",
  title: "Placement rule lookup",
  outcome:
    "A guarded host rule can intercept Toggle or fall through. Player.Playing handles Toggle first. An unguarded host rule that shadows the definition prevents assembly.",
  render: (h, key) => Rules(h, { key, props: {} }),
}
