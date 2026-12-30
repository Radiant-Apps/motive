import { Result, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import * as lifetime from "./dataAndFacets/lifetime.js"
import * as startup from "./dataAndFacets/startup.js"
import { styles } from "./dataAndFacets/styles.js"

function fields<Msg>(h: SiteView<Msg>, entries: readonly [string, unknown][]) {
  return entries.map(([key, value]) => h.code.key(key).children(key, ": ", h.b(JSON.stringify(value))))
}

class RolloutCursor extends Schema.Class<RolloutCursor, { readonly brand: unique symbol }>("RolloutCursor")(
  {},
) {
  run = lifetime.start()
  previous?: lifetime.Run["snapshot"]
  trigger: lifetime.Command | "init" = "init"
}
const commands = Object.keys(lifetime.commands) as lifetime.Command[]
const RolloutPanel = Html.component({
  name: "DeploymentFacets",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: RolloutCursor, revision: Schema.Int }),
  message: Schema.Literals([...commands, "Reset"]),
  restore: false,
}).make({
  init: () => ({ cursor: new RolloutCursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    if (command === "Reset") return { cursor: new RolloutCursor(), revision: revision + 1 }
    cursor.previous = cursor.run.snapshot
    cursor.run = lifetime.send(cursor.run, command)
    cursor.trigger = command
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { run, previous, trigger } }) {
    const enabled = lifetime.available(run)
    const rows = lifetime.inspect(run, previous)
    return h.div
      .class("df-lab")
      .attrs({
        role: "group",
        "aria-label": "State-scoped lifetimes",
        "data-explorable": "deployment-facets",
      })
      .children(
        h.div
          .class("df-buttons")
          .children(
            commands.map((command) =>
              h.button
                .key(command)
                .attrs({ type: "button", "data-command": command })
                .disabled(!enabled[command])
                .on("click", command)
                .children(command),
            ),
          ),
        h.div.class("df-trace").children(
          h.div.attrs({ role: "status", "aria-atomic": "true" }).children(
            h.strong("#" + run.snapshot.seq),
            h.code(trigger),
            h.span.class("ms-sr-only").children(
              rows
                .filter((row) => row.badge && row.badge !== "Survived")
                .map((row) => row.name + " " + row.badge)
                .join(", "),
            ),
          ),
          h.button
            .attrs({ type: "button", "data-command": "Reset" })
            .on("click", "Reset")
            .children("Reset"),
        ),
        h.dl
          .class("df-tree")
          .attrs({ "aria-label": "Live facet inspector" })
          .children(
            rows.map(({ name, depth, badge, fields: entries }) =>
              h.div
                .key(name)
                .attrs({ "data-state": name, "data-depth": String(depth), "data-change": badge })
                .children(
                  h.dt(h.code(name)),
                  h.dd
                    .class("df-values")
                    .children(
                      !entries
                        ? h.code("Option.none()")
                        : entries.length
                          ? fields(h, entries)
                          : h.code("{}"),
                    ),
                  h.dd.class("df-change").children(badge),
                ),
            ),
          ),
      )
  },
})

class StartupCursor extends Schema.Class<StartupCursor, { readonly brand: unique symbol }>("StartupCursor")(
  {},
) {
  preset: startup.Preset = "api-v42"
  run = startup.start(this.preset)
  fault: startup.Fault | undefined
  failure: ReturnType<typeof startup.probe> | undefined
  issue: string | undefined
}

const StartupMessage = Schema.Literals([
  "api-v42",
  "billing-v19",
  ...startup.faults,
  "Reset",
  "10..50%",
  "80..20%",
])
const StartupPanel = Html.component({
  name: "ParallelStartup",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: StartupCursor, revision: Schema.Int }),
  message: StartupMessage,
  restore: false,
}).make({
  init: () => ({ cursor: new StartupCursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, action) => {
    cursor.issue = undefined
    switch (action) {
      case "api-v42":
      case "billing-v19":
      case "Reset":
        if (action !== "Reset") cursor.preset = action
        cursor.run = startup.start(cursor.preset)
        cursor.fault = undefined
        cursor.failure = undefined
        break
      case "10..50%":
      case "80..20%": {
        const result = startup.update(cursor.run, action)
        if (Result.isSuccess(result)) cursor.run = result.success
        else {
          const issue = startup.validationIssues(result.failure)[0]
          const detail = issue ? JSON.stringify(issue.path) + " " + issue.message : result.failure.message
          cursor.issue = "BumpCanary(" + action + ") · " + detail
        }
        break
      }
      default:
        cursor.fault = cursor.fault === action ? undefined : action
        cursor.failure = cursor.fault && startup.probe(cursor.preset, cursor.fault)
    }
    return { cursor, revision: revision + 1 }
  },
  view(h, { cursor: { preset, run, fault, failure, issue } }) {
    const input = startup.presets[preset]
    const shapes = startup.shapes(run, preset)
    const button = (command: typeof StartupMessage.Type, selected?: boolean) =>
      h.button
        .key(command)
        .attrs({
          type: "button",
          "data-command": command,
          "aria-pressed": selected === undefined ? undefined : selected ? "true" : "false",
        })
        .on("click", command)
        .children(command)
    const columns = (label: string, data: object, caption: string) =>
      h.div.children(h.dt(h.code(label)), h.dd(h.code(JSON.stringify(data, null, 2)), h.code(caption)))
    const tuple = failure?.tuple ?? startup.init({ input, instanceId: preset }).map((seed) => seed._tag)
    return h.div
      .class("df-lab")
      .attrs({
        role: "group",
        "aria-label": "Parallel startup and schema checks",
        "data-explorable": "parallel-seeds",
      })
      .children(
        h.div.class("df-set").children(
          h.div
            .class("df-buttons")
            .attrs({ role: "group", "aria-label": "Boot preset" })
            .children(
              h.strong("Boot preset"),
              button("api-v42", preset === "api-v42"),
              button("billing-v19", preset === "billing-v19"),
            ),
          h.div
            .class("df-buttons", "df-faults")
            .attrs({ role: "group", "aria-label": "Break init" })
            .children(
              h.strong("Break init"),
              startup.faults.map((name) => button(name, fault === name)),
              button("Reset"),
            ),
        ),
        h.div.class("df-tuple").children(
          fault === "Omit input schema"
            ? h.code("Statechart.make(Deployment, { init })")
            : fault === "Omit init"
              ? h.code("Statechart.make(Deployment, { input: ParallelInput })")
              : h.code("init →"),
          tuple.map((name, index) =>
            h.code
              .attr("data-fault", String(index >= 4 || (fault === "Duplicate Canary" && name === "Canary")))
              .children("new " + name + "(…)"),
          ),
        ),
        h.div
          .class("df-feedback")
          .attrs({ role: "status", "aria-atomic": "true", "data-rejected": String(!!failure) })
          .children(
            failure
              ? [
                  h.strong(failure.stage + " · " + failure.error._tag),
                  ...startup
                    .validationIssues(failure.error)
                    .map((item) => h.code(JSON.stringify(item.path) + " " + item.message)),
                ]
              : undefined,
          ),
        h.div.class("df-compare").children(
          h.div.children(
            h.strong("Boot input · " + preset),
            h.div.class("df-values").children(fields(h, Object.entries(input))),
          ),
          h.div.attr("data-snapshot", "").children(
            h.div
              .attr("role", "status")
              .children(
                h.strong(failure ? "No snapshot" : "Snapshot #" + run.snapshot.seq),
                failure &&
                  h.span
                    .class("df-aborted")
                    .children(
                      failure.stage === "Assembly"
                        ? "Assembly failed before boot."
                        : "Boot aborted before Snapshot #1.",
                    ),
              ),
            !failure &&
              h.dl.class("df-tree").children(
                run.snapshot.states.map((state, index) => {
                  const path = run.snapshot.configuration[index]!
                  const entries = Object.entries(state).filter(([key]) => key !== "_tag")
                  return h.div
                    .key(path)
                    .attr("data-depth", String(path ? path.split(".").length : 0))
                    .children(
                      h.dt(h.code(path.split(".").at(-1) || startup.parallelChart.name)),
                      h.dd.class("df-values").children(entries.length ? fields(h, entries) : h.code("{}")),
                    )
                }),
              ),
          ),
        ),
        !failure &&
          h.div
            .class("df-buttons", "df-window")
            .children(h.strong("BumpCanary"), button("10..50%"), button("80..20%")),
        h.div
          .class("df-feedback")
          .attrs({ role: "status", "aria-atomic": "true", "data-rejected": String(!!issue) })
          .children(issue && [h.code(issue), h.strong("Rejected · seq unchanged at #" + run.snapshot.seq)]),
        !failure &&
          h.dl
            .class("df-shapes")
            .children(
              columns("State.PropsOf<typeof Canary>", shapes.props, "Boot constructor input · #1"),
              columns("State.DataOf<typeof Canary>", shapes.facet, "canary.span === " + shapes.facet.span),
              columns("Encoded JSON", shapes.encoded, "maxErrorBps encoded as a string"),
            ),
      )
  },
})

export const lifetimeLab: Explorable = {
  _tag: "Explorable",
  title: "State-scoped lifetimes",
  outcome: "Promote drops Canary while Telemetry survives. RetryRollout starts Canary and Telemetry fresh.",
  render: (h, key) => RolloutPanel(h, { key, props: {} }),
}
export const startupLab: Explorable = {
  _tag: "Explorable",
  title: "Startup seeding, parallel paths, and Schema checks",
  outcome:
    "Seed all four required states. An inverted canary window fails at maxPercent without advancing seq.",
  render: (h, key) => StartupPanel(h, { key, props: {} }),
}
