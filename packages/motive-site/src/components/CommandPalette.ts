import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import { Effect, Layer, Predicate, Queue, Schema, Stream } from "effect"
import { Command, Component, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { afterPaint } from "./afterPaint.js"
import { scrollRegion, type SiteView } from "./Html.js"
import { assetFile } from "../client/assetFile.js"
import { SiteRoute, type SiteCatalog } from "../contracts.js"
import { buildExcerpt, type ExcerptSegment } from "../search/excerpt.js"
import { navigationIndex, SearchIndex } from "../search/index.js"
import { querySearchIndex } from "../search/query.js"
import { destinations, type PaletteResult } from "../search/destinations.js"
export type { PaletteResult } from "../search/destinations.js"
export { searchSite, workbenchLabels } from "../search/index.js"

const groups = ["Docs", "Playground", "Workbench", "Actions"] as const
const Open = Schema.TaggedStruct("Open", {})
class SearchShortcut extends Command.Service<SearchShortcut>()("@radiantops/motive-site/SearchShortcut", {
  args: {},
  success: Open,
  stream: true,
}) {}

// The shortcut belongs to this palette's lifetime, including when closed.
// Cancel the browser's search synchronously, before delivering the message.
const keyboard = SearchShortcut.toLayer(() =>
  Stream.callback<typeof Open.Type>((queue) => {
    if (typeof document === "undefined") return Effect.void
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        event.ctrlKey === event.metaKey ||
        event.key.toLowerCase() !== "k"
      )
        return
      event.preventDefault()
      if (!event.repeat) Queue.offerUnsafe(queue, { _tag: "Open" })
    }
    return Effect.acquireRelease(
      Effect.sync(() => document.addEventListener("keydown", keydown)),
      () => Effect.sync(() => document.removeEventListener("keydown", keydown)),
    )
  }),
)

interface PaletteProps {
  readonly catalog: SiteCatalog
  readonly open: boolean
  readonly polarity?: ResolvedPolarity
  readonly assetBase?: string
}
export interface CommandPaletteProps<Msg> extends PaletteProps {
  readonly onOpen: () => Msg | undefined
  readonly onClose: () => Msg | undefined
  readonly onNavigate: (route: SiteRoute, hash?: string) => Msg | undefined
  readonly onToggleTheme?: () => Msg | undefined
}

const Loaded = Schema.TaggedStruct("Loaded", {
  generation: Schema.Int,
  index: Schema.NullOr(SearchIndex),
})
class LoadIndex extends Command.Service<LoadIndex>()("@radiantops/motive-site/LoadSearchIndex", {
  args: { url: Schema.String, generation: Schema.Int },
  success: Loaded,
}) {}

const isIndex = Schema.is(SearchIndex)
const assets = LoadIndex.toLayer(({ url, generation }) =>
  Effect.tryPromise(async (signal) => {
    if (typeof window === "undefined") return null
    // Let the opened dialog paint navigation results before decoding the full index.
    await afterPaint(signal)
    if (signal.aborted) return null
    const response = await fetch(url, { signal })
    if (!response.ok) return null
    const candidate: unknown = await response.json()
    return isIndex(candidate) ? candidate : null
  }).pipe(
    Effect.orElseSucceed(() => null),
    Effect.map((index) => Loaded.make({ generation, index })),
  ),
)
function requestIndex({ assetBase }: PaletteProps, generation: number) {
  return LoadIndex.make({ url: assetFile("search-index.json", assetBase), generation })
}

const Choose = Schema.TaggedStruct("Choose", { route: SiteRoute, hash: Schema.String })
const Action = Schema.Union([
  Open,
  Loaded,
  Choose,
  Schema.TaggedStruct("Query", { value: Schema.String }),
  Schema.TaggedStruct("Move", { key: Schema.Literals(["ArrowUp", "ArrowDown", "Home", "End"]) }),
  Schema.TaggedStruct("Toggle", {}),
  Schema.TaggedStruct("Close", {}),
  Schema.TaggedStruct("Reset", { invalidate: Schema.Boolean }),
])
const Model = Schema.Struct({
  query: Schema.String,
  active: Schema.Int,
  generation: Schema.Int,
  index: Schema.NullOr(SearchIndex),
})
const initial = { query: "", active: 0, generation: 0, index: null }

type PaletteEntry =
  | PaletteResult
  | {
      readonly group: "Actions"
      readonly title: string
      readonly detail: string
    }

function entries(props: PaletteProps & { readonly allowToggle: boolean }, model: typeof Model.Type) {
  if (!props.open) return []
  const query = model.query.trim()
  const results: PaletteEntry[] = destinations(model.index ?? navigationIndex(props.catalog), query)
  const commands = ["theme", "dark", "light", "appearance", "toggle"]
  if (
    props.allowToggle &&
    query
      .toLowerCase()
      .split(/\s+/u)
      .every((term) => commands.some((name) => name.startsWith(term)))
  ) {
    results.unshift({
      group: "Actions",
      title: props.polarity === "dark" ? "Switch to light theme" : "Switch to dark theme",
      detail: "Appearance",
    })
  }
  return query ? results : groups.flatMap((group) => results.filter((entry) => entry.group === group))
}

function choose(entry: PaletteEntry): typeof Action.Type {
  if (entry.group === "Actions") return { _tag: "Toggle" }
  const at = entry.href.indexOf("#")
  return { _tag: "Choose", route: entry.route, hash: at < 0 ? "" : entry.href.slice(at) }
}

const Palette = Component.provide(
  Html.component({
    name: "MotiveCommandPalette",
    props: Schema.declare<PaletteProps & { readonly allowToggle: boolean }>(
      (value): value is PaletteProps & { readonly allowToggle: boolean } =>
        Predicate.hasProperty(value, "catalog") &&
        Predicate.hasProperty(value, "open") &&
        typeof value.open === "boolean" &&
        Predicate.hasProperty(value, "allowToggle"),
    ),
    model: Model,
    message: Action,
    events: Schema.Union([Schema.Literals(["Open", "Close", "Toggle"]), Choose]),
    restore: false,
  }).make({
    init: ($) => {
      const start = $.set(initial).run(SearchShortcut.make({}))
      return $.props.open ? start.run(requestIndex($.props, initial.generation)) : start
    },
    onPropsChange: (next, previous) => {
      const invalidate = next.catalog !== previous.catalog || next.assetBase !== previous.assetBase
      return invalidate || next.open !== previous.open ? { _tag: "Reset", invalidate } : undefined
    },
    update: ($, action) => {
      const generation = $.model.generation + 1
      switch (action._tag) {
        case "Reset": {
          const index = action.invalidate ? null : $.model.index
          const reset = $.set({ ...initial, generation, index })
          return $.props.open && !index ? reset.run(requestIndex($.props, generation)) : reset
        }
        case "Loaded": {
          // A request belongs to an open palette, not a particular query.
          // Keep a keyboard selection if the same destination still exists.
          if (!$.props.open || action.generation !== $.model.generation || !action.index) return $.model
          const loaded = { ...$.model, index: action.index, active: 0 }
          if ($.model.active === 0) return loaded
          const previous = entries($.props, $.model)[$.model.active]
          if (!previous) return loaded
          const active = entries($.props, loaded).findIndex((entry) =>
            previous.group === "Actions"
              ? entry.group === "Actions"
              : entry.group !== "Actions" && entry.href === previous.href,
          )
          return { ...loaded, active: Math.max(0, active) }
        }
        case "Open":
          return $.props.open ? $.model : $.emit("Open")
        case "Close":
          return $.emit("Close")
        case "Toggle":
          return $.emit("Close", "Toggle")
        case "Choose":
          return $.emit("Close", action)
        case "Query":
          return { ...$.model, query: action.value, active: 0 }
        case "Move": {
          const count = entries($.props, $.model).length
          if (count === 0) return $.model
          const active =
            action.key === "Home"
              ? 0
              : action.key === "End"
                ? count - 1
                : ($.model.active + count + (action.key === "ArrowDown" ? 1 : -1)) % count
          return { ...$.model, active }
        }
      }
    },
    view(h, model) {
      const results = entries(h.props, model)
      const matches = new Map(
        h.props.open && model.query.trim()
          ? querySearchIndex(model.index ?? navigationIndex(h.props.catalog), model.query).map(
              (hit) => [hit.href, hit.matchedIdentifier] as const,
            )
          : [],
      )
      const list = h.id("results")
      const input = h.id("query")
      const selected = results[model.active]
      const id = (index: number) => h.id("result", index)
      const browsing = model.query.trim() === ""
      const highlight = (parts: readonly ExcerptSegment[]) =>
        parts.map((part) => (part.match ? h.mark(part.text) : part.text))
      const option = (entry: PaletteEntry, index: number) => {
        const action = entry.group === "Actions"
        const match = action ? undefined : matches.get(entry.href)
        const title =
          browsing || action
            ? entry.title
            : highlight(buildExcerpt(entry.title, model.query, entry.title.length))
        return h.div
          .key(action ? "toggle-theme" : entry.href)
          .class("ms-palette-option")
          .attrs({
            id: id(index),
            role: "option",
            "aria-selected": index === model.active ? "true" : "false",
            "data-href": action ? undefined : entry.href,
            "data-has-copy": !browsing && !action ? "true" : undefined,
          })
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .on("click", choose(entry))
          .children(
            browsing || action
              ? h.span(title)
              : h.span.class("ms-palette-copy").children(
                  h.strong(
                    match &&
                      !entry.title.startsWith(match.name) && [
                        h.code
                          .class("ms-palette-symbol")
                          .attr("data-symbol-kind", match.kind)
                          .style({
                            fontFamily: "var(--ms-mono)",
                            color: "var(--ms-ink)",
                            overflowWrap: "anywhere",
                          })
                          .children(h.mark(match.name)),
                        " ",
                        h.small
                          .class("ms-palette-tag")
                          .children(
                            entry.href.startsWith("/docs/reference")
                              ? "Reference"
                              : match.kind === "diagnostic"
                                ? "Diagnostic"
                                : "API",
                          ),
                        " · ",
                      ],
                    title,
                  ),
                  entry.excerpt.length > 0 &&
                    h.small.class("ms-palette-excerpt").children(highlight(entry.excerpt)),
                ),
            h.span.class("ms-palette-detail").children(entry.detail),
          )
      }
      return h.dialog
        .class("ms-palette")
        .modal(h.props.open)
        .attrs({ "aria-label": "Search Motive", closedby: "any" })
        .on("cancel", { _tag: "Close" })
        .on("click", { _tag: "Close" })
        .children(
          // The HTML host uses the innermost click listener. Only a click
          // directly on the modal backdrop should dismiss the sheet.
          h.div
            .class("ms-palette-inner")
            .on("click", () => {
              if (typeof document !== "undefined")
                document.getElementById(input)?.focus({ preventScroll: true })
              return undefined
            })
            .children(
              h.div.class("ms-palette-search").children(
                h.svg
                  .attrs({
                    width: "18",
                    height: "18",
                    viewBox: "0 0 18 18",
                    stroke: "currentColor",
                    "stroke-width": "1.6",
                    fill: "none",
                    "stroke-linecap": "round",
                    "aria-hidden": "true",
                  })
                  .children(
                    h.circle.attrs({ cx: "7.5", cy: "7.5", r: "5.5" }),
                    h.path.attr("d", "m12 12 4 4"),
                  ),
                h.input
                  .attrs({
                    id: input,
                    role: "combobox",
                    type: "text",
                    autocomplete: "off",
                    autofocus: h.props.open ? "" : undefined,
                    spellcheck: "false",
                    "aria-controls": list,
                    "aria-expanded": h.props.open ? "true" : "false",
                    "aria-autocomplete": "list",
                    "aria-activedescendant": selected ? id(model.active) : undefined,
                    "aria-label": "Search Motive",
                    placeholder: "Search Motive…",
                  })
                  .value(model.query)
                  .on("input", ({ value }) => ({ _tag: "Query", value }))
                  .on(
                    "keydown",
                    ({ key, composing, meta, ctrl, alt, shift }) => {
                      if (composing || meta || ctrl || alt || shift) return undefined
                      switch (key) {
                        case "ArrowDown":
                        case "ArrowUp":
                        case "Home":
                        case "End":
                          return { _tag: "Move", key }
                        case "Enter":
                          return selected ? choose(selected) : undefined
                        case "Escape":
                          return { _tag: "Close" }
                        default:
                          return undefined
                      }
                    },
                    { preventDefault: true },
                  ),
                h.button
                  .attrs({ type: "button", "aria-label": "Close search" })
                  .on("click", { _tag: "Close" })
                  .children("Esc"),
              ),
              scrollRegion(h, model.active + ":" + model.query)
                .attrs({
                  class: "ms-palette-results",
                  id: list,
                  role: "listbox",
                  "aria-label": "Destinations",
                })
                .children(
                  browsing
                    ? groups.map((group) => {
                        const subset = results.filter((entry) => entry.group === group)
                        if (!subset.length) return undefined
                        return h.div
                          .key(group)
                          .attrs({ role: "group", "aria-label": group })
                          .children(
                            h.div.class("ms-palette-group").attr("aria-hidden", "true").children(group),
                            subset.map((entry) => option(entry, results.indexOf(entry))),
                          )
                      })
                    : results.map(option),
                ),
              h.div
                .class("ms-palette-footer")
                .children(
                  h.span
                    .attr("role", "status")
                    .children(
                      results.length === 0
                        ? "No results for this query."
                        : results.length === 1
                          ? "1 result"
                          : `${results.length} results`,
                    ),
                  results.length > 0 &&
                    h.span.attr("aria-hidden", "true").children(h.kbd("↑ ↓"), "Move", h.kbd("↵"), "Open"),
                ),
            ),
        )
    },
  }),
  Layer.merge(keyboard, assets),
)

/** Keep mounted alongside Header, so the document shortcut has one owner. */
export function CommandPalette<Msg>(h: SiteView<Msg>, props: CommandPaletteProps<Msg>): View.Content<Msg> {
  return Palette(h, {
    props: {
      catalog: props.catalog,
      open: props.open,
      assetBase: props.assetBase ?? "/assets",
      polarity: props.polarity ?? "light",
      allowToggle: props.onToggleTheme !== undefined,
    },
    onEmit: (event) => {
      switch (event) {
        case "Open":
          return props.onOpen()
        case "Close":
          return props.onClose()
        case "Toggle":
          return props.onToggleTheme?.()
        default:
          return props.onNavigate(event.route, event.hash)
      }
    },
  })
}
