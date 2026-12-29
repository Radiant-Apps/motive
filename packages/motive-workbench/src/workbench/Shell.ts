import { Command, Layout, ReadModel } from "@radiantops/motive-ui"
import { Predicate, Schema } from "effect"
import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import type { DiagramProps } from "../Contracts.js"
import { EventControls, EventOutbox, ShortcutOverlay, shortcutFor } from "../Controls.js"
import { StatechartDiagram } from "../Diagram.js"
import { MacrostepInspector } from "../Inspector.js"
import { ruleLabel } from "../inspector/Details.js"
import { lagBadge, TimeTravelScrubber } from "../Scrubber.js"
import type { WorkbenchInput } from "./Controller.js"
import { focusAfterRender, surface } from "./Html.js"
import { paneWidth, Splitter } from "./Splitter.js"
import { StatusBar } from "./StatusBar.js"
import { workbenchStyles } from "./styles.js"
import { MacrostepList } from "./VirtualList.js"

export function diagramProps(p: WorkbenchInput): DiagramProps {
  const {
    model,
    layout,
    signals,
    temporalIndex,
    paintMode,
    polarity,
    motion,
    focusedId,
    brush,
    onBrushChange,
  } = p
  return {
    model,
    layout,
    paintMode,
    focusedId,
    viewportMode: "viewport",
    presentation: "live",
    ...(signals !== undefined && { signals }),
    ...(temporalIndex !== undefined && { temporalIndex }),
    ...(polarity && { polarity }),
    ...(motion && { motion }),
    ...(brush && { brush }),
    ...(onBrushChange && { onBrushChange }),
    onFocus: (value) =>
      p.onCommand(
        value === null
          ? p.anatomyId === null
            ? new Command.ClearFocus()
            : new Command.CloseAnatomy()
          : new Command.Focus({ id: new Layout.SemanticId({ value }) }),
      ),
    onOpenAnatomy: (value) =>
      p.onCommand(new Command.OpenAnatomy({ id: new Layout.SemanticId({ value }) })),
  }
}

// A renderer may return a plain text label, an HTML builder or an effect/ui
// child. Do not inject a string as markup or retain a foreign DOM node.
function isView(value: unknown): value is View.Content<never> {
  return (
    Predicate.isObject(value) &&
    ((value._tag === "Child" && "component" in value) ||
      (value._tag === "Text" && typeof value.text === "string") ||
      (value._tag === "Element" && typeof value.tag === "string" && Array.isArray(value.children)) ||
      (typeof value.tag === "string" && Predicate.isObject(value.elementAttrs)))
  )
}

const props = Schema.declare<WorkbenchInput>(
  (v): v is WorkbenchInput =>
    Predicate.isObject(v) &&
    v.model instanceof ReadModel.StatechartReadModel &&
    typeof v.onCommand === "function" &&
    Array.isArray(v.rows) &&
    typeof v.selectedSeq === "number",
)

export const ConfigurationPreview = surface("MotiveConfigurationPreview", props, (h) => {
  const { model, inspection, selectedSeq, focusedId } = h.props
  const diagram = diagramProps(h.props)
  const states = inspection?.selected.configuration ?? []
  const transitions = inspection?.selected.microsteps.flatMap((step) => step.transitions) ?? []
  const unknown = inspection?.selected.matchesChart === false && "Rules unavailable for this step"
  const selected = inspection && h.props.rows.find((row) => row.seq === selectedSeq)
  const summary = selected ? [selected.triggerLabel, selected.summaryText].filter(Boolean).join(" · ") : ""
  const item = (id: string, label: string) =>
    h.button
      .class("mw-config-item")
      .attrs({
        type: "button",
        "aria-label": `Inspect ${label}`,
        "data-focused": String(focusedId === id),
        "data-semantic-id": id,
      })
      .on("focus", () => {
        diagram.onFocus?.(id)
        return "handled"
      })
      .on("pointerenter", () => {
        diagram.onBrushChange?.(
          id.startsWith("state:") ? { hoveredStateId: id } : { hoveredTransitionId: id },
        )
        return "handled"
      })
      .on("pointerleave", () => {
        diagram.onBrushChange?.({})
        return "handled"
      })
      .on("click", () => {
        diagram.onOpenAnatomy?.(id)
        return "handled"
      })
      .children(label)
  return h.section
    .class("mw-preview")
    .attr("aria-label", "Active configuration")
    .children(
      h.div
        .class("mw-caption")
        .children(
          h.strong.children(model.chartName),
          h.span
            .class("mw-meta")
            .children(
              inspection
                ? `Step #${selectedSeq}`
                : h.props.unavailable
                  ? `Cannot show this ${h.props.unavailable.toLowerCase()}`
                  : "Waiting for a step",
            ),
        ),
      h.div.class("mw-configuration").children(
        states.map((path) => item("state:" + path, path || model.root.identity.id)),
        inspection && states.length === 0 && h.span.class("mw-meta").children("No active states"),
      ),
      inspection &&
        h.div.class("mw-line").children(
          h.span
            .class("mw-meta")
            .children(
              transitions.length === 0 ? unknown || summary || "No transition recorded" : "Executed",
            ),
          transitions.map(({ traceId, branch }) =>
            item("transition:" + traceId, ruleLabel(traceId, branch)),
          ),
        ),
    )
})

const Model = Schema.Struct({
  controls: Schema.Boolean,
  shortcuts: Schema.Boolean,
  pane: Schema.Literals(["steps", "inspector"]),
})
type Model = typeof Model.Type
const PreviewEvent = Schema.TaggedStruct("Preview", { seq: Schema.NullOr(Schema.Int) })
const DisclosureAction = Schema.Literals([
  "controls",
  "shortcuts",
  "close-shortcuts",
  "close-controls",
  "steps",
  "inspector",
])
type DisclosureAction = typeof DisclosureAction.Type
const Action = Schema.Union([DisclosureAction, PreviewEvent])
type Action = typeof Action.Type

function keyboard(
  p: WorkbenchInput,
  model: Model,
  ids: { readonly send: string; readonly keys: string; readonly event: string },
) {
  return function (event: KeyboardEvent) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing)
      return
    const target = event.target
    if (!(target instanceof HTMLElement) || target.closest(".motive-wb") !== event.currentTarget) return
    const editable = target.isContentEditable || target.matches("input,textarea,select")
    const action = shortcutFor(
      event.key,
      { ...model, anatomyId: p.anatomyId, pinned: p.pinned, selectedSeq: p.selectedSeq },
      editable,
    )
    if (!action) return
    if (typeof action === "string") {
      if (action === "controls" && model.controls) focusAfterRender(ids.event)
      else {
        const id = action === "controls" || action === "close-controls" ? ids.send : ids.keys
        target.ownerDocument.getElementById(id)?.click()
      }
    } else {
      if (
        event.key !== "Escape" &&
        (p.availability !== "Ready" ||
          target.closest(
            '[role="listbox"],[role="slider"],[role="tablist"],[role="separator"],.mw-canvas,.mw-outbox',
          ))
      )
        return
      p.onCommand(action)
    }
    event.preventDefault()
  }
}

export const Workbench = Html.component({
  name: "MotiveWorkbench",
  props,
  model: Model,
  message: Action,
  events: PreviewEvent,
  restore: false,
}).make({
  init: (): Model => ({ controls: false, shortcuts: false, pane: "steps" }),
  update: ($, action) => {
    if (typeof action !== "string") return $.emit(action)
    switch (action) {
      case "steps":
      case "inspector":
        return { ...$.model, pane: action }
      case "controls":
        return { ...$.model, controls: !$.model.controls }
      case "shortcuts":
        return { ...$.model, shortcuts: !$.model.shortcuts }
      case "close-controls":
        return { ...$.model, controls: false }
      case "close-shortcuts":
        return { ...$.model, shortcuts: false }
    }
  },
  view(h, model) {
    const p = h.props
    const pane = p.anatomyId !== null ? "inspector" : model.pane
    const width = paneWidth(p.inspectorWidthPercent)
    const disabled = p.availability !== "Ready" || p.totalRetainedCount === 0
    const ids = {
      send: h.id("send"),
      keys: h.id("keys"),
      event: h.id("event"),
      close: h.id("close"),
      inspector: h.id("inspector"),
    }
    const disclose = (action: DisclosureAction) => {
      const focus =
        action === "shortcuts" && !model.shortcuts
          ? ids.close
          : action === "controls" && !model.controls
            ? ids.event
            : (action === "shortcuts" || action === "close-shortcuts") && !model.controls
              ? ids.keys
              : action === "shortcuts" || action === "close-shortcuts"
                ? ids.event
                : ids.send
      focusAfterRender(focus)
      return action
    }
    const rendered = p.renderDiagram?.(diagramProps(p))
    const diagram =
      typeof rendered === "string" || isView(rendered)
        ? rendered
        : p.renderDiagram
          ? ConfigurationPreview(h, { props: p })
          : StatechartDiagram(h, { key: "diagram", props: diagramProps(p) })
    const acceptedEvents = p.acceptedEvents ?? []
    const panel = p.activeFork
      ? {
          fork: p.activeFork,
          liveHeadSeq: p.liveHeadSeq,
          availability: p.availability,
          acceptedEvents: p.forkEvents ?? acceptedEvents,
          ...(p.live && { live: p.live }),
          ...(p.comparison && { comparison: p.comparison }),
          ...(p.schemas && { schemas: p.schemas }),
          ...(p.onForkSend && { onForkSend: p.onForkSend }),
          ...(p.onCloseFork && { onCloseFork: p.onCloseFork }),
        }
      : undefined
    return h.section
      .class("motive-wb", p.className)
      .attrs({
        "aria-label": `${p.model.chartName} workbench`,
        tabindex: "0",
        "data-motive-polarity": p.polarity,
        "data-motive-motion": p.motion,
        "data-live": String(lagBadge(p) === "LIVE"),
      })
      .prop("onkeydown", keyboard(p, model, ids))
      .children(
        h.el("style").children(workbenchStyles),
        StatusBar(h, {
          props: {
            ...p,
            controlsOpen: model.controls,
            shortcutsOpen: model.shortcuts,
            sendId: ids.send,
            keysId: ids.keys,
          },
          onEmit: disclose,
        }),
        h.div
          .class("mw-split")
          .attr("data-pane", pane)
          .style({ "--mw-inspector-width": `${width}%` })
          .children(
            h.div
              .class("mw-main")
              .attr("data-fork", panel ? "" : undefined)
              .children(
                h.div.class("mw-canvas").children(diagram),
                TimeTravelScrubber(h, {
                  props: {
                    retainedStartSeq: p.retainedStartSeq,
                    liveHeadSeq: p.liveHeadSeq,
                    selectedSeq: p.selectedSeq,
                    pinned: p.pinned,
                    availability: p.availability,
                    disabled,
                    playing: p.playing ?? false,
                    onCommand: p.onCommand,
                    ...(p.onForkAtStep && { onForkAtStep: p.onForkAtStep }),
                    ...(p.forkError && { forkError: p.forkError }),
                    ...(panel && { forkPanel: panel }),
                  },
                  onEmit: (event) => event,
                }),
                h.div
                  .class("mw-pane-switch")
                  .attrs({ role: "group", "aria-label": "Workbench pane" })
                  .children(
                    h.button
                      .attrs({ type: "button", "aria-pressed": pane === "steps" ? "true" : "false" })
                      .on("click", () => {
                        if (p.anatomyId !== null) p.onCommand(new Command.CloseAnatomy())
                        return "steps"
                      })
                      .children("Macrosteps"),
                    h.button
                      .attrs({
                        type: "button",
                        "aria-pressed": pane === "inspector" ? "true" : "false",
                        "aria-controls": ids.inspector,
                      })
                      .on("click", "inspector")
                      .children("Inspector"),
                  ),
                h.div
                  .class("mw-caption")
                  .children(
                    h.strong.children("Macrosteps"),
                    p.unavailable !== "History" &&
                      h.span.class("mw-meta").children(`${p.totalRetainedCount} retained`),
                  ),
                MacrostepList(h, { props: { ...p, disabled } }),
                p.outbox &&
                  p.outbox.length > 0 &&
                  EventOutbox(h, { key: "history-outbox", props: { items: p.outbox, docked: true } }),
              ),
            Splitter(h, {
              props: { onCommand: p.onCommand, widthPercent: width, controls: ids.inspector },
            }),
            h.aside
              .class("mw-side")
              .id(ids.inspector)
              .children(MacrostepInspector(h, { props: { ...p, embedded: true } })),
          ),
        h.section
          .class("mw-overlay mw-controls")
          .attrs({
            hidden: model.controls ? undefined : "",
            role: "dialog",
            "aria-label": "Send a live event",
            inert: model.shortcuts ? "" : undefined,
          })
          .children(
            h.div.class("mw-bar").children(
              h.strong.children("Send event"),
              h.button
                .class("mw-close")
                .attrs({ type: "button", "aria-label": "Close controls" })
                .on("click", () => disclose("close-controls"))
                .children("×"),
            ),
            p.onSend
              ? EventControls(h, {
                  props: {
                    acceptedEvents,
                    liveHeadSeq: p.liveHeadSeq,
                    ...(p.schemas && { schemas: p.schemas }),
                    onSend: p.onSend,
                    focusId: ids.event,
                    disabled: p.availability !== "Ready",
                  },
                })
              : h.p
                  .id(ids.event)
                  .attr("tabindex", "-1")
                  .class("mw-notice")
                  .children("This workbench is read-only."),
            p.outbox && EventOutbox(h, { key: "send-outbox", props: { items: p.outbox } }),
          ),
        model.shortcuts &&
          ShortcutOverlay(h, { props: { closeId: ids.close }, onEmit: () => disclose("close-shortcuts") }),
      )
  },
})
