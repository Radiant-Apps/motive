import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { CodeFrame } from "../components/CodeFrame.js"
import { renderInline, scrollRegion, type SiteView } from "../components/Html.js"
import { diffLines } from "../lessons/authoring.js"
import type { Explorable } from "../contracts.js"
import { diagnostics, filterDiagnostics, stages, type DiagnosticEntry } from "./diagnosticsAtlas/catalog.js"
import { styles } from "./diagnosticsAtlas/styles.js"

const Stage = Schema.Literals(["all", "typescript", "assembly", "runtime", "lint"])
const Model = Schema.Struct({ query: Schema.String, stage: Stage, selectedId: Schema.String })
const Message = Schema.Union([
  Schema.TaggedStruct("Query", { value: Schema.String }),
  Schema.TaggedStruct("Stage", { stage: Stage }),
  Schema.TaggedStruct("Select", { id: Schema.String }),
  Schema.TaggedStruct("Related", { id: Schema.String }),
  Schema.TaggedStruct("Reset", {}),
])
type UI = SiteView<typeof Message.Type>
const initial = { query: "", stage: "all", selectedId: diagnostics[0]!.id } as const

function filtered(query: string, stage: typeof Stage.Type, selectedId: string) {
  const matches = filterDiagnostics(diagnostics, query, stage)
  const exact = matches.find(({ id }) => id.toLowerCase() === query.trim().toLowerCase())
  const selected = exact ?? matches.find(({ id }) => id === selectedId) ?? matches[0]
  return { query, stage, selectedId: selected?.id ?? "" }
}

const title = "Diagnostic atlas"
const searchLabel = "Search Motive diagnostics"
const searchPlaceholder = "Search name, TS2345, query, receipt..."

function identifier(h: UI, id: string) {
  return h.code.children(id.split(/(?=[A-Z])/u).flatMap((part, index) => [index > 0 && h.wbr, part]))
}

function detail(h: UI, item: DiagnosticEntry) {
  const current = h.id("current")
  const { removed, added } = diffLines(item.broken, item.fixed)
  const sample = (kind: "broken" | "fixed", label: string) =>
    h.div.attr("data-example", kind).children(
      CodeFrame(h, {
        key: item.id + kind,
        filename: label,
        code: item[kind],
        showLabels: false,
        highlightLines: (kind === "broken" ? removed : added).map((line) => ({
          startLine: line,
          endLine: line,
          label,
        })),
      }),
    )
  return h.div
    .class("da-detail")
    .key(item.id)
    .attrs({ role: "region", "aria-labelledby": current, "data-diagnostic": item.id })
    .children(
      h.div
        .class("da-meta")
        .children(
          h.span.class("da-stage").children(stages[item.stage]),
          h.code(item.surface),
          h.span(item.subsystem),
        ),
      h.h2.attrs({ id: current, tabindex: "-1" }).children(identifier(h, item.id)),
      h.pre
        .class("da-signature")
        .attrs({ tabindex: "0", "aria-label": "Diagnostic signature" })
        .children(
          h.code.children(
            item.signature.split(/(?<=[<.])/u).flatMap((part, index) => [index > 0 && h.wbr, part]),
          ),
        ),
      h.div
        .class("da-guarantee")
        .children(h.strong("What changed"), h.span(renderInline(h, item.guarantee))),
      h.p(renderInline(h, item.explanation)),
      h.div
        .class("da-samples")
        .children(sample("broken", "Triggers the diagnostic"), sample("fixed", "Smallest clean fix")),
      h.a.attr("href", item.docHref).children("Read ", renderInline(h, item.docTitle), "\u00a0→"),
      item.related &&
        h.div.class("da-related").children(
          "Related",
          item.related.map((id) =>
            h.button
              .key(id)
              .attr("type", "button")
              .on("click", () => {
                reveal(current, true)
                return { _tag: "Related", id }
              })
              .children(identifier(h, id)),
          ),
        ),
    )
}

function reveal(id: string, focus = false) {
  window.requestAnimationFrame(() => {
    const heading = document.getElementById(id)
    if (focus) heading?.focus({ preventScroll: true })
    heading?.scrollIntoView?.({ block: "nearest" })
  })
}

interface Key {
  readonly key: string
  readonly composing: boolean
  readonly alt: boolean
  readonly meta: boolean
  readonly ctrl: boolean
  readonly shift: boolean
}

const Atlas = Html.component({
  name: "DiagnosticsAtlas",
  props: Schema.Struct({}),
  model: Model,
  message: Message,
  restore: false,
}).make({
  init: () => initial,
  update: ({ model }, message) => {
    switch (message._tag) {
      case "Query":
        return filtered(message.value, model.stage, model.selectedId)
      case "Stage":
        return filtered(model.query, message.stage, model.selectedId)
      case "Select":
        return { ...model, selectedId: message.id }
      case "Related":
        return { ...initial, selectedId: message.id }
      case "Reset":
        return initial
    }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { query, stage, selectedId }) {
    const results = filterDiagnostics(diagnostics, query, "all")
    const filters = Stage.literals.map((value) => ({
      stage: value,
      label: stages[value],
      matches: value === "all" ? results : results.filter((item) => item.stage === value),
    }))
    const matches = filters.find((filter) => filter.stage === stage)!.matches
    const index = matches.findIndex((item) => item.id === selectedId)
    const selected = matches[index]
    const list = h.id("list")
    const current = h.id("current")
    const search = h.id("search")
    const option = (id: string) => h.id("option-" + id)
    const reset = (label: string) =>
      h.button
        .attr("type", "button")
        .on("click", () => {
          document.getElementById(search)?.focus()
          return { _tag: "Reset" }
        })
        .children(label)
    const move = ({ key, composing, alt, meta, ctrl, shift }: Key): typeof Message.Type | undefined => {
      if (composing || alt || meta || ctrl || shift || !selected) return
      if (key !== "ArrowUp" && key !== "ArrowDown") return
      const next = Math.min(matches.length - 1, Math.max(0, index + (key === "ArrowDown" ? 1 : -1)))
      return { _tag: "Select", id: matches[next]!.id }
    }
    return h.div
      .class("da")
      .attrs({ "data-explorable": "diagnostics-atlas", role: "group", "aria-label": title })
      .children(
        h.div.class("da-controls").children(
          h.div.class("da-search").children(
            h.svg
              .attrs({
                width: "18",
                height: "18",
                viewBox: "0 0 18 18",
                fill: "none",
                stroke: "currentColor",
                "stroke-width": "1.6",
                "stroke-linecap": "round",
                "aria-hidden": "true",
              })
              .children(h.circle.attrs({ cx: "7.5", cy: "7.5", r: "5.5" }), h.path.attr("d", "m12 12 4 4")),
            h.input
              .attrs({
                id: search,
                type: "search",
                placeholder: searchPlaceholder,
                autocomplete: "off",
                spellcheck: "false",
                "aria-label": searchLabel,
                "aria-controls": selected ? list : undefined,
              })
              .value(query)
              .on("input", ({ value }) => ({ _tag: "Query", value }))
              .on("keydown", move, { preventDefault: true }),
            query &&
              h.button
                .attrs({ "aria-label": "Clear search", type: "button" })
                .on("click", () => {
                  document.getElementById(search)?.focus()
                  return { _tag: "Query", value: "" }
                })
                .children("×"),
          ),
          h.div
            .class("da-filters")
            .attrs({ role: "group", "aria-label": "Filter by guarantee stage" })
            .children(
              filters.map(({ stage: value, label, matches: { length: count } }) =>
                h.button
                  .key(value)
                  .attrs({
                    type: "button",
                    "aria-pressed": value === stage ? "true" : "false",
                    "data-stage": value,
                  })
                  .disabled(value !== "all" && value !== stage && count === 0)
                  .on("click", { _tag: "Stage", stage: value })
                  .children(label, " ", h.span("(" + count + ")")),
              ),
            ),
          h.div
            .class("da-status")
            .children(
              h.span
                .attrs({ role: "status", "aria-live": "polite" })
                .children("Showing " + matches.length + " of " + diagnostics.length + " diagnostics"),
              (query || stage !== "all") && reset("Reset"),
            ),
        ),
        selected
          ? h.div.class("da-grid").children(
              h.div
                .attrs({
                  id: list,
                  role: "listbox",
                  tabindex: "0",
                  "aria-label": "Matching diagnostics",
                  "aria-activedescendant": option(selectedId),
                })
                .on("keydown", move, { preventDefault: true })
                .children(
                  scrollRegion(h, selectedId + ":" + stage + ":" + query)
                    .attrs({ class: "da-list" })
                    .children(
                      matches.map((entry) =>
                        h.div
                          .key(entry.id)
                          .attrs({
                            id: option(entry.id),
                            role: "option",
                            "aria-selected": entry.id === selectedId ? "true" : "false",
                          })
                          .on("click", () => {
                            document.getElementById(list)?.focus({ preventScroll: true })
                            reveal(current)
                            return { _tag: "Select", id: entry.id }
                          })
                          .children(
                            identifier(h, entry.id),
                            h.span
                              .class("da-cause")
                              .children(
                                stage === "all" && h.span.class("da-stage").children(stages[entry.stage]),
                                entry.summary.replaceAll("`", ""),
                              ),
                          ),
                      ),
                    ),
                ),
              detail(h, selected),
            )
          : h.div
              .class("da-empty")
              .children(h.strong("No matching diagnostics"), reset("Clear search and filters")),
      )
  },
})

export const diagnosticsAtlas: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Interactive atlas of 34 Motive 0.1.3 diagnostics across TypeScript types, Statechart.make assembly checks, runtime engine and storage faults, and opt-in motive-lint advisories, each with failing code, smallest fix, rollback guarantee, and owning documentation link. " +
    diagnostics.map(({ id }) => id).join(", "),
  render: (h, key) => Atlas(h, { key, props: {} }),
}
