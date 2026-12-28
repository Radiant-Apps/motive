import { Command } from "@radiantops/motive-ui"
import { Effect, Predicate, Schema } from "effect"
import { Command as UiCommand, Component } from "effect/ui"
import { Html } from "effect/ui/html"
import type { MacrostepSummaryRow, WorkbenchProps } from "../Contracts.js"
import { timelineKey } from "../scrubber/ScrubberEngine.js"
import { lostCapture } from "./Html.js"

export const ROW_HEIGHT = 32
export const MAX_MOUNTED_ROWS = 100
const overscan = 12
const visible = 8

export type MacrostepListProps = Pick<
  WorkbenchProps,
  | "rows"
  | "retainedStartSeq"
  | "liveHeadSeq"
  | "totalRetainedCount"
  | "selectedSeq"
  | "pinned"
  | "onCommand"
  | "onBrushChange"
> & {
  readonly disabled?: boolean
}

function at(rows: readonly MacrostepSummaryRow[], seq: number) {
  const first = rows[0]
  if (!first) return
  const indexed = rows[seq - first.seq]
  if (indexed?.seq === seq) return indexed
  // A page can retain a distant selected row alongside the contiguous window.
  let left = 0
  let right = rows.length
  while (left < right) {
    const mid = Math.floor((left + right) / 2)
    const row = rows[mid]
    if (!row) return
    if (row.seq === seq) return row
    if (row.seq < seq) left = mid + 1
    else right = mid
  }
  return
}

function clockLabel(at: number) {
  const time = new Date(at)
  return Number.isFinite(time.getTime()) ? time.toISOString().slice(11, 23) : "—"
}

export const stepId = (seq: number) => `motive-step-${seq}`

export interface VirtualOption {
  readonly seq: number
  readonly index: number
  readonly row: MacrostepSummaryRow | undefined
}

/** The scroll coordinate is always relative to retained start, even if only
 * one page has arrived. Reserve a slot for a selection outside the viewport. */
export function virtualWindow(p: MacrostepListProps, scrollTop: number | null) {
  const { selectedSeq, retainedStartSeq: start, totalRetainedCount: count, liveHeadSeq: head } = p
  const total = Math.max(0, Math.min(count, head - start + 1))
  const end = start + total - 1
  const target = Math.max(0, Math.min(total - visible, selectedSeq - start - Math.floor(visible / 2)))
  const top = Math.max(
    0,
    Math.min(Math.max(0, total - visible) * ROW_HEIGHT, scrollTop ?? target * ROW_HEIGHT),
  )
  const first = Math.floor(top / ROW_HEIGHT)
  const from = start + Math.max(0, first - overscan)
  const to = Math.min(end, start + first + visible + overscan, from + MAX_MOUNTED_ROWS - 2)
  const options: VirtualOption[] = []
  const add = (seq: number) => options.push({ seq, index: seq - start + 1, row: at(p.rows, seq) })
  const selected = selectedSeq >= start && selectedSeq <= end
  if (selected && selectedSeq < from) add(selectedSeq)
  for (let seq = from; seq <= to; seq++) add(seq)
  if (selected && selectedSeq > to) add(selectedSeq)
  return { top, from, to, options, total, activeId: selected ? stepId(selectedSeq) : undefined }
}

const Press = Schema.Struct({ seq: Schema.Int, pointerId: Schema.Int, x: Schema.Finite, y: Schema.Finite })
const Model = Schema.Struct({
  scrollTop: Schema.NullOr(Schema.Finite),
  from: Schema.Int,
  to: Schema.Int,
  press: Schema.NullOr(Press),
  ignoreClick: Schema.Boolean,
  mounting: Schema.Boolean,
})
type Model = typeof Model.Type
const Message = Schema.TaggedUnion({
  Scroll: { top: Schema.Finite },
  Down: Press.fields,
  Up: { pointerId: Schema.Int, x: Schema.Finite, y: Schema.Finite, seq: Schema.optionalKey(Schema.Int) },
  Cancel: { pointerId: Schema.Int },
  Click: { seq: Schema.Int },
  Navigate: { command: Command.MacrostepListCommand },
  Sync: { hadRows: Schema.Boolean, prevStart: Schema.Int },
  Mounted: {},
})

// The HTML host patches parent attributes before its children. Drop the
// previous reference first and publish the new one only after that patch.
// Switching cancels an obsolete acknowledgement during rapid navigation.
class AfterMount extends UiCommand.Service<AfterMount>()("@radiantops/motive-workbench/AfterMount", {
  mode: "switch",
  args: {},
  success: Message.cases.Mounted,
}) {}
const announce = AfterMount.toLayer(() => Effect.succeed(Message.cases.Mounted.make({})))

function select(p: MacrostepListProps, seq: number) {
  if (!p.disabled && seq >= p.retainedStartSeq && seq <= p.liveHeadSeq)
    p.onCommand(new Command.SelectMacrostep({ seq }))
}

const listComponent = Html.component({
  name: "MotiveMacrostepList",
  props: Schema.declare<MacrostepListProps>(
    (v): v is MacrostepListProps =>
      Predicate.isObject(v) && Array.isArray(v.rows) && typeof v.onCommand === "function",
  ),
  model: Model,
  message: Message,
  restore: false,
}).make({
  init: ({ props }): Model => {
    const scrollTop = props.pinned ? virtualWindow(props, null).top : null
    const page = virtualWindow(props, scrollTop)
    return {
      scrollTop,
      from: page.from,
      to: page.to,
      press: null,
      ignoreClick: false,
      mounting: false,
    }
  },
  onPropsChange: (p, before) =>
    p.selectedSeq !== before.selectedSeq ||
    p.pinned !== before.pinned ||
    p.retainedStartSeq !== before.retainedStartSeq ||
    p.totalRetainedCount > 0 !== before.totalRetainedCount > 0
      ? { _tag: "Sync", hadRows: before.totalRetainedCount > 0, prevStart: before.retainedStartSeq }
      : undefined,
  update: ($, message) => {
    const { props: p, model } = $
    switch (message._tag) {
      case "Sync": {
        const nextTop = p.pinned ? virtualWindow(p, null).top : null
        const nextPage = virtualWindow(p, nextTop)
        const alreadyMounted =
          message.hadRows &&
          p.totalRetainedCount > 0 &&
          message.prevStart === p.retainedStartSeq &&
          p.selectedSeq >= model.from &&
          p.selectedSeq <= model.to
        if (alreadyMounted && !model.mounting) {
          if (model.scrollTop === nextTop && model.from === nextPage.from && model.to === nextPage.to)
            return model
          return { ...model, scrollTop: nextTop, from: nextPage.from, to: nextPage.to }
        }
        return $.set({
          ...model,
          mounting: true,
          scrollTop: nextTop,
          from: nextPage.from,
          to: nextPage.to,
        }).run(UiCommand.skipOnRestore(AfterMount.make({})))
      }
      case "Mounted":
        return { ...model, mounting: false }
      case "Scroll": {
        const page = virtualWindow(p, message.top)
        if (
          !p.disabled &&
          page.options.some((option) => !option.row && option.seq >= page.from && option.seq <= page.to)
        )
          p.onCommand(new Command.RequestWindow({ fromSeq: page.from, toSeq: page.to }))
        return { ...model, scrollTop: page.top, from: page.from, to: page.to }
      }
      case "Down":
        if (model.press || p.disabled) return model
        return {
          ...model,
          press: { seq: message.seq, pointerId: message.pointerId, x: message.x, y: message.y },
          ignoreClick: false,
        }
      case "Cancel":
        return model.press?.pointerId === message.pointerId
          ? { ...model, press: null, ignoreClick: true }
          : model
      case "Up": {
        const hit = model.press
        if (!hit || hit.pointerId !== message.pointerId) return model
        if (Math.hypot(hit.x - message.x, hit.y - message.y) < 6) select(p, hit.seq)
        return { ...model, press: null, ignoreClick: true }
      }
      case "Click":
        if (!model.ignoreClick) select(p, model.press?.seq ?? message.seq)
        return { ...model, press: null, ignoreClick: false }
      case "Navigate":
        if (!p.disabled) p.onCommand(message.command)
        return model
    }
  },
  view(h, model) {
    const p = h.props
    const page = virtualWindow(p, model.scrollTop)
    const list = h.div
      .class("mw-diary")
      .attrs({
        role: "listbox",
        tabindex: "0",
        "aria-label": "Committed macrosteps",
        "aria-activedescendant": !model.mounting && page.activeId ? h.id(page.activeId) : undefined,
        "aria-disabled": p.disabled ? "true" : "false",
      })
      .style({
        "--mw-row-height": `${ROW_HEIGHT}px`,
        "--mw-visible": String(Math.max(1, Math.min(page.total, visible))),
      })
      .on("scroll", ({ top }) => (Math.abs(top - page.top) < 0.5 ? undefined : { _tag: "Scroll", top }))
      .on(
        "keydown",
        (e) => {
          if (e.alt || e.meta || e.ctrl || e.composing) return
          const command = timelineKey(e.key, p.selectedSeq)
          return command ? { _tag: "Navigate", command } : undefined
        },
        { preventDefault: true },
      )
      .on("pointerup", ({ pointerId, x, y }) => ({ _tag: "Up", pointerId, x, y }))
      .on("pointercancel", ({ pointerId }) => ({ _tag: "Cancel", pointerId }))
    const boundList = page.total > visible || page.top > 0 ? list.prop("scrollTop", page.top) : list
    return boundList.children(
      h.div
        .class("mw-runway")
        .attr("role", "presentation")
        .style({ height: `${page.total * ROW_HEIGHT}px` })
        .children(
          page.options.map(({ seq, index, row }) => {
            const selected = p.selectedSeq === seq
            return h.div
              .key(stepId(seq))
              .id(h.id(stepId(seq)))
              .class("mw-row")
              .attrs({
                role: "option",
                "aria-posinset": String(index),
                "aria-setsize": String(page.total),
                "aria-selected": selected ? "true" : "false",
                "data-seq": String(seq),
                "data-live": String(seq === p.liveHeadSeq),
                title: row && `${row.causeKind} · ${row.summaryText} · ${row.activeStateCount} active`,
              })
              .style({ top: `${(index - 1) * ROW_HEIGHT}px` })
              .on(
                "pointerdown",
                ({ pointerId, x, y, button }) =>
                  button === 0 ? { _tag: "Down", pointerId, seq, x, y } : undefined,
                { capturePointer: true },
              )
              .on("pointerup", ({ pointerId, x, y }) => ({ _tag: "Up", pointerId, x, y, seq }))
              .prop("onlostpointercapture", lostCapture)
              .on("click", { _tag: "Click", seq })
              .on("pointerenter", () => {
                p.onBrushChange?.({ hoveredStepSeq: seq })
                return undefined
              })
              .on("pointerleave", () => {
                p.onBrushChange?.({})
                return undefined
              })
              .children(
                h.span.class("mw-seq").children(`#${seq}`),
                h.span.class("mw-trigger").children(row?.triggerLabel ?? "Loading…"),
                h.span.class("mw-cause mw-meta").children(row?.causeKind),
                h.span.class("mw-outcome").children(row?.summaryText),
                h.time.class("mw-meta").children(row && clockLabel(row.occurredAtMs)),
              )
          }),
        ),
    )
  },
})
export const MacrostepList = Component.provide(listComponent, announce)
