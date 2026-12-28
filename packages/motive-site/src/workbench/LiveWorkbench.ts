import { ReadModel } from "@radiantops/motive-ui"
import { StatechartDiagram } from "@radiantops/motive-workbench/Diagram"
import { Workbench } from "@radiantops/motive-workbench/Workbench"
import { Cause, Predicate, Schema } from "effect"
import { Component, Query } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { assetFile } from "../client/assetFile.js"
import { WorkbenchScenarioId, type WorkbenchSlotProps, type WorkbenchSlotRenderer } from "../contracts.js"
import { getWorkbenchScenario, WORKBENCH_SCENARIOS } from "./models.js"
import { type Presentation, resetInstance, selectedLeaves, session, Waiting } from "./session.js"
import { hostStyles } from "./styles.js"

export interface WorkbenchOptions {
  /** Must differ between builds, or a tab can join the worker of an earlier one. */
  readonly workerUrl?: string
  readonly assetBase?: string
  readonly diagnostics?: boolean
}
export interface LiveWorkbenchProps extends WorkbenchSlotProps, WorkbenchOptions {}

export { workbenchLayout } from "./layout.js"

const props = Schema.declare<LiveWorkbenchProps>(
  (v): v is LiveWorkbenchProps =>
    Predicate.isObject(v) &&
    Schema.is(WorkbenchScenarioId)(v.scenario) &&
    (v.polarity === "light" || v.polarity === "dark") &&
    typeof v.onScenarioChange === "function",
)

// One subscription owns the subject connection and inspector scope. Changing
// the polarity only paints the existing inspector. History never restores it.
class Connection extends Query.StreamService<Connection>()("@radiantops/motive-site/Workbench", {
  args: {
    scenario: WorkbenchScenarioId,
    workerUrl: Schema.String,
    diagnostics: Schema.Boolean,
    revision: Schema.Int,
  },
  success: Schema.Union([
    Schema.Literal(Waiting),
    Schema.declare<Presentation>(
      (v): v is Presentation =>
        Predicate.isObject(v) && typeof v.instanceId === "string" && Predicate.isObject(v.workbench),
    ),
  ]),
  error: Schema.String,
  server: false,
  idleTimeToLive: 0,
}) {}

const HostModel = Schema.Struct({
  revision: Schema.Int,
  previewSeq: Schema.NullOr(Schema.Int),
  previewVersion: Schema.Int,
})
type HostModel = typeof HostModel.Type
const HostMessage = Schema.Union([
  Schema.Literals(["reset", "reconnect"]),
  Schema.TaggedStruct("Preview", { seq: Schema.NullOr(Schema.Int), version: Schema.Int }),
])

const Host = Html.component({
  name: "LiveWorkbenchHost",
  props,
  restore: false,
  model: HostModel,
  message: HostMessage,
  queries: {
    connection: {
      query: Connection,
      restore: false,
      dropPrevious: true,
      args: ({ props, model }) => ({
        scenario: props.scenario,
        workerUrl: props.workerUrl ?? assetFile("workbench-worker.js", props.assetBase),
        diagnostics: props.diagnostics ?? false,
        revision: model.revision,
      }),
    },
  },
}).make({
  init: (): HostModel => ({ revision: 0, previewSeq: null, previewVersion: 0 }),
  update: ($, action): HostModel => {
    if (action === "reset") {
      resetInstance($.props.scenario)
      return { revision: $.model.revision + 1, previewSeq: null, previewVersion: 0 }
    }
    if (action === "reconnect") {
      return { revision: $.model.revision + 1, previewSeq: null, previewVersion: 0 }
    }
    return {
      ...$.model,
      previewSeq: action.seq,
      previewVersion: action.seq === null ? 0 : action.version,
    }
  },
  head: () => [HtmlHead.style(hostStyles)],
  view(h, model) {
    const { scenario, polarity, onScenarioChange } = h.props
    const selected = getWorkbenchScenario(scenario)
    const connection = h.queries.connection
    const opened = connection._tag === "Success" ? connection.value : undefined
    const waiting = opened === Waiting
    const live = waiting ? undefined : opened
    const failed = connection._tag === "Failure"
    const active =
      live && model.previewSeq !== null && model.previewVersion === live.version
        ? (live.preview?.(model.previewSeq) ?? live.workbench)
        : live?.workbench
    // At overview zoom, repeat the selected leaves at reading size.
    const paths = active?.inspection?.selected.configuration ?? []
    return h.section
      .class("site-workbench")
      .attrs({
        "data-motive-theme": polarity,
        "data-scenario": scenario,
        "data-live": live ? "true" : undefined,
        "aria-label": "Live workbench",
      })
      .children(
        h.header
          .class("site-scenario-bar")
          .attr("aria-label", "Instance controls")
          .children(
            h.div
              .class("site-scenario-tabs")
              .attrs({ role: "group", "aria-label": "Workbench scenario" })
              .children(
                Object.values(WORKBENCH_SCENARIOS).map((item) =>
                  h.button
                    .key(item.id)
                    .attrs({
                      type: "button",
                      title: item.summary,
                      "data-scenario-id": item.id,
                      "aria-pressed": item.id === scenario ? "true" : "false",
                    })
                    .on("click", () => {
                      if (item.id !== scenario) onScenarioChange(item.id)
                    })
                    .children(item.title),
                ),
              ),

            h.button
              .class("site-instance-action")
              .attrs({ type: "button", "aria-label": failed ? "Reconnect" : "Reset instance" })
              .disabled(!live && !failed)
              .on("click", failed ? "reconnect" : "reset")
              .children(failed ? "Reconnect" : "Reset", !failed && h.span(" instance")),
          ),
        live && active
          ? Workbench(h, {
              key: live.instanceId,
              props: {
                ...active,
                polarity,
                renderDiagram: (diagram) =>
                  h.div
                    .class("site-diagram")
                    .children(
                      StatechartDiagram(h, { key: "diagram", props: diagram }),
                      h.div.class("site-active-leaves").children(h.span("Active"), selectedLeaves(paths)),
                    ),
              },
              onEmit: (event) => ({ _tag: "Preview", seq: event.seq, version: live.version }),
            })
          : h.div.class("site-document").children(
              h.p
                .attrs({ role: failed ? "alert" : "status" })
                .children(
                  failed
                    ? "Could not start the Workbench: " +
                        String(Cause.squash(connection.cause)) +
                        ". Use a browser with SharedWorker, Web Locks, and IndexedDB in a secure context, or click Reconnect to retry."
                    : waiting
                      ? "Another tab may still be using the saved Workbench. If this site is open in another tab, close it and the Workbench will start here."
                      : "Connecting SharedWorker + IndexedDB…",
                ),
              StatechartDiagram(h, {
                key: "document",
                props: {
                  model: ReadModel.projectStatechart(selected.chart),
                  layout: null,
                  presentation: "document",
                  polarity,
                },
              }),
            ),
        live &&
          h.footer
            .class("site-instance")
            .attr("data-instance", live.instanceId)
            .children(
              h.span.attr("role", "status").children("SharedWorker · IndexedDB · " + live.instanceId),
            ),
      )
  },
})

export const LiveWorkbenchHost = Component.provide(Host, Connection.toLayer(session))

// A slot receives no parent view helper in the frozen contract. A stateless
// view builds the actual keyed child, keeping all messages inside that child.
const Slot = Html.component({
  name: "WorkbenchSlot",
  props,
  model: Schema.Null,
  message: Schema.Never,
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view: (h) => LiveWorkbenchHost(h, { key: h.props.scenario, props: h.props }),
})

export function makeWorkbenchSlotRenderer(options: WorkbenchOptions = {}): WorkbenchSlotRenderer {
  return (props) => Slot.view(null, { ...options, ...props })
}
