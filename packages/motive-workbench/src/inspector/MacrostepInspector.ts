import { Command, Layout, ReadModel } from "@radiantops/motive-ui"
import { Predicate, Schema } from "effect"
import { Html } from "effect/ui/html"
import type { WorkbenchLintDiagnostic, WorkbenchProps } from "../Contracts.js"
import { focusAfterRender, surface } from "../workbench/Html.js"
import { Anatomy } from "./Anatomy.js"
import { jsonText, MacrostepDetails, SnapshotInspector } from "./Details.js"

interface LintProps {
  readonly diagnostics: readonly WorkbenchLintDiagnostic[]
}
export const LintPanel = surface(
  "MotiveLint",
  Schema.declare<LintProps>((v): v is LintProps => Predicate.isObject(v) && Array.isArray(v.diagnostics)),
  (h) =>
    h.section
      .class("mw-section")
      .attr("aria-label", "Lint diagnostics")
      .children(
        h.h3.children("Chart diagnostics"),
        h.props.diagnostics.length === 0
          ? h.p.class("mw-meta").children("No issues reported.")
          : h.ol.class("mw-list").children(
              h.props.diagnostics.map((issue) =>
                h.li.class("mw-group").children(
                  h.div.class("mw-line").children(
                    h.span
                      .class("mw-token")
                      .attr("data-status", issue.severity)
                      .children(issue.severity === "error" ? "× Error" : "! Warning"),
                    h.strong.children(issue.ruleId),
                  ),
                  h.p.children(issue.message),
                  h.code.children(
                    [issue.filePath, issue.line, issue.column].filter((v) => v !== undefined).join(":"),
                  ),
                ),
              ),
            ),
      ),
)
export type MacrostepInspectorProps = Pick<
  WorkbenchProps,
  | "model"
  | "inspection"
  | "inspectorMode"
  | "anatomyId"
  | "onCommand"
  | "onBrushChange"
  | "lintDiagnostics"
  | "outbox"
  | "unavailable"
> & { readonly embedded?: boolean; readonly pinned?: boolean }
const Mode = Schema.Literals(["State", "Diff", "JSON", "Lint"])
const tabs = Mode.literals
const Message = Schema.TaggedUnion({ Tab: { mode: Mode }, Dismiss: {}, Sync: {} })

export const MacrostepInspector = Html.component({
  name: "MotiveMacrostepInspector",
  props: Schema.declare<MacrostepInspectorProps>(
    (v): v is MacrostepInspectorProps =>
      Predicate.isObject(v) &&
      v.model instanceof ReadModel.StatechartReadModel &&
      typeof v.onCommand === "function",
  ),
  // Lint is a local disclosure above the chart's three inspection modes.
  model: Schema.Boolean,
  message: Message,
  restore: false,
}).make({
  init: () => false,
  onPropsChange: (p, before) =>
    p.inspectorMode !== before.inspectorMode ||
    p.pinned !== before.pinned ||
    (p.pinned !== false && p.inspection?.selected.identity.seq !== before.inspection?.selected.identity.seq)
      ? { _tag: "Sync" }
      : undefined,
  update: ($, message) => {
    const { onCommand, anatomyId } = $.props
    switch (message._tag) {
      case "Sync":
        return false
      case "Dismiss":
        onCommand(anatomyId !== null ? new Command.CloseAnatomy() : new Command.ReturnToLive())
        return $.model
      case "Tab":
        if (message.mode === "Lint") return true
        onCommand(new Command.SelectMode({ mode: message.mode }))
        return false
    }
  },
  view(h, lint) {
    const {
      model,
      inspection,
      inspectorMode,
      anatomyId,
      onCommand,
      onBrushChange,
      outbox,
      lintDiagnostics,
    } = h.props
    const mode = lint ? "Lint" : inspectorMode
    const panel = h.id("panel")
    const content = () => {
      if (lint)
        return lintDiagnostics
          ? LintPanel(h, { props: { diagnostics: lintDiagnostics } })
          : h.p.class("mw-notice").children("No lint results supplied.")
      if (!inspection)
        return h.p
          .class("mw-notice")
          .children(
            h.props.unavailable
              ? `Cannot show this ${h.props.unavailable.toLowerCase()}.`
              : "Waiting for a coherent step.",
          )
      const props = {
        inspection,
        onOpenAnatomy: (id: string) =>
          onCommand(new Command.OpenAnatomy({ id: new Layout.SemanticId({ value: id }) })),
        onBrushChange: (path: string | null) =>
          onBrushChange?.(path === null ? {} : { hoveredStateId: "state:" + path }),
        ...(outbox && { outbox }),
      }
      switch (inspectorMode) {
        case "State":
          return SnapshotInspector(h, { props })
        case "Diff":
          return MacrostepDetails(h, { props })
        case "JSON":
          return h.pre
            .class("mw-json mw-full")
            .children(h.code.children(jsonText(inspection.views.json.value)))
      }
    }
    let container = h.section.class("mw-inspector").attr("aria-label", "Macrostep inspector")
    const bar = h.div.class("mw-bar mw-tabs").attrs({ role: "tablist", "aria-label": "Inspector views" })
    if (!h.props.embedded)
      container = container.on(
        "keydown",
        (event) => (event.key === "Escape" ? { _tag: "Dismiss" } : undefined),
        { preventDefault: true },
      )
    return container.children(
      h.div
        .class("mw-inspector-base")
        .attr("inert", anatomyId !== null ? "" : undefined)
        .children(
          bar
            .on(
              "keydown",
              (event) => {
                if (event.key === "Escape" && !h.props.embedded) return { _tag: "Dismiss" }
                const index = tabs.indexOf(mode)
                const next =
                  event.key === "Home"
                    ? tabs[0]
                    : event.key === "End"
                      ? tabs.at(-1)
                      : event.key === "ArrowRight"
                        ? tabs[(index + 1) % tabs.length]
                        : event.key === "ArrowLeft"
                          ? tabs[(index + tabs.length - 1) % tabs.length]
                          : undefined
                if (!next) return
                focusAfterRender(h.id("tab", next))
                return { _tag: "Tab", mode: next }
              },
              { preventDefault: true },
            )
            .children(
              tabs.map((tab) =>
                h.button
                  .id(h.id("tab", tab))
                  .attrs({
                    role: "tab",
                    "aria-selected": tab === mode ? "true" : "false",
                    "aria-controls": panel,
                    tabindex: tab === mode ? "0" : "-1",
                  })
                  .on("click", { _tag: "Tab", mode: tab })
                  .children(
                    tab,
                    tab === "Lint" && lintDiagnostics?.length ? ` (${lintDiagnostics.length})` : "",
                  ),
              ),
            ),
          h.div
            .id(panel)
            .class("mw-panel")
            .attrs({ role: "tabpanel", "aria-labelledby": h.id("tab", mode), tabindex: "0" })
            .children(content()),
        ),
      anatomyId !== null &&
        Anatomy(h, {
          props: { model, id: anatomyId, onClose: () => onCommand(new Command.CloseAnatomy()) },
        }),
    )
  },
})
