import { Option, Result, Schema } from "effect"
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
    const outcome = run.trace.at(-1)!.outcome
    return h.div
      .class("df-lab")
      .attrs({
        role: "group",
        "aria-label": "State-scoped lifetimes",
        "data-explorable": "deployment-facets",
      })
      .children(
        h.div.class("df-buttons").children(
          commands.map((command) =>
            h.button
              .key(command)
              .attrs({ type: "button", "data-command": command })
              .disabled(!enabled[command])
              .on("click", command)
              .children(command),
          ),
          h.button
            .attrs({ type: "button", "data-command": "Reset" })
            .on("click", "Reset")
            .children("Reset"),
        ),
        h.div
          .class("df-trace")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.strong("#" + run.snapshot.seq),
            h.code(trigger),
            "→",
            h.code(outcome),
            h.span.class("ms-sr-only").children(
              rows
                .filter((row) => row.badge && row.badge !== "Survived")
                .map((row) => row.name + " " + row.badge)
                .join(", "),
            ),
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
  "Promote",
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
        cursor.preset = action
        cursor.run = startup.start(action)
        cursor.fault = undefined
        cursor.failure = undefined
        break
      case "Promote":
      case "10..50%":
      case "80..20%": {
        const result = startup.update(cursor.run, action)
        if (Result.isSuccess(result)) cursor.run = result.success
        else {
          const issue = startup.validationIssues(result.failure)[0]
          cursor.issue = issue ? JSON.stringify(issue.path) + " " + issue.message : result.failure.message
        }
        break
      }
      default:
        cursor.fault = action
        cursor.failure = startup.probe(cursor.preset, action)
    }
    return { cursor, revision: revision + 1 }
  },
  view(h, { cursor: { preset, run, fault, failure, issue } }) {
    const input = startup.presets[preset]
    const shapes = startup.shapes(run, preset)
    const button = (command: typeof StartupMessage.Type, disabled = false, selected?: boolean) =>
      h.button
        .key(command)
        .attrs({
          type: "button",
          "data-command": command,
          "aria-pressed": selected === undefined ? undefined : selected ? "true" : "false",
        })
        .disabled(disabled)
        .on("click", command)
        .children(command)
    const columns = (label: string, data: object, extra?: string) =>
      h.div.children(
        h.dt(h.code(label)),
        h.dd(h.code(JSON.stringify(data, null, 2)), extra && h.code(extra)),
      )
    const disabled = !!failure || Option.isNone(shapes)
    const tuple = failure?.tuple ?? startup.init({ input, instanceId: preset }).map((seed) => seed._tag)
    return h.div
      .class("df-lab")
      .attrs({
        role: "group",
        "aria-label": "Parallel startup and schema checks",
        "data-explorable": "parallel-seeds",
      })
      .children(
        h.div
          .class("df-buttons")
          .children(
            button("api-v42", false, !failure && preset === "api-v42"),
            button("billing-v19", false, !failure && preset === "billing-v19"),
            button("Promote", disabled),
          ),
        h.div
          .class("df-buttons", "df-faults")
          .children(startup.faults.map((name) => button(name, false, fault === name))),
        h.div.class("df-tuple").children(
          fault === "Omit input schema"
            ? h.strong("Statechart.make(Deployment, { init })")
            : h.code("init →"),
          tuple.map((name, index) =>
            h.code
              .attr("data-fault", String(index >= 4 || (fault === "Duplicate Canary" && name === "Canary")))
              .children("new " + name + "(…)"),
          ),
          failure?.missing && h.strong("Missing Telemetry"),
        ),
        h.div
          .class("df-feedback")
          .attrs({ role: "status", "aria-atomic": "true", "data-rejected": String(!!failure) })
          .children(
            failure
              ? [
                  failure.missing && h.strong(failure.missing.law + " · " + failure.missing.path),
                  h.code(failure.error.message),
                  ...startup
                    .validationIssues(failure.error)
                    .map((item) => h.code(JSON.stringify(item.path) + " " + item.message)),
                ]
              : h.strong(
                  preset +
                    " · Snapshot #" +
                    run.snapshot.seq +
                    " · " +
                    run.snapshot.states.map((s) => ("_tag" in s ? String(s._tag) : "")).join(" / "),
                ),
          ),
        h.div.class("df-compare").children(
          h.div.children(
            h.strong("Boot input · " + preset),
            h.div.class("df-values").children(fields(h, Object.entries(input))),
          ),
          h.div.attr("data-snapshot", "").children(
            h.strong(failure ? "No snapshot" : "Snapshot #" + run.snapshot.seq),
            !failure &&
              run.snapshot.states.map((state) =>
                h.div.class("df-values").children(
                  h.code("_tag" in state ? String(state._tag) : ""),
                  fields(
                    h,
                    Object.entries(state).filter(([key]) => key !== "_tag"),
                  ),
                ),
              ),
          ),
        ),
        h.div
          .class("df-buttons", "df-window")
          .children(h.strong("BumpCanary"), button("10..50%", disabled), button("80..20%", disabled)),
        h.div
          .class("df-feedback")
          .attrs({ role: "status", "aria-atomic": "true", "data-rejected": String(!!issue) })
          .children(
            !failure &&
              (issue
                ? [h.code(issue), h.strong("Rejected · seq unchanged at #" + run.snapshot.seq)]
                : h.code(
                    Option.isNone(shapes)
                      ? "snapshot.at(Canary) → Option.none()"
                      : "Canary · #" + run.snapshot.seq,
                  )),
          ),
        !failure &&
          Option.isSome(shapes) &&
          h.dl
            .class("df-shapes")
            .children(
              columns("State.PropsOf<typeof Canary>", shapes.value.props, "Constructor input"),
              columns(
                "State.DataOf<typeof Canary>",
                shapes.value.facet,
                "canary.span === " + shapes.value.facet.span,
              ),
              columns("Encoded JSON", shapes.value.encoded),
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
