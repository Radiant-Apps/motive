import type { View } from "effect/ui"
import type { SiteView } from "./Html.js"

/** One row of tabs over one panel. The arrow keys, Home and End move along it. */
export function tabList<Msg, const Id extends Msg & string>(
  h: SiteView<Msg>,
  {
    label,
    tabs,
    selected,
  }: {
    readonly label: string
    readonly tabs: ReadonlyArray<readonly [id: Id, content: ReadonlyArray<View.Content<Msg> | string>]>
    readonly selected: Id
  },
) {
  const ids = tabs.map(([id]) => id)
  return h.div
    .class("ms-tabs")
    .attrs({ role: "tablist", "aria-label": label })
    .children(
      tabs.map(([id, content], index) =>
        h.button
          .key(id)
          .attrs({
            id: h.id("tab", id),
            type: "button",
            role: "tab",
            "data-tab": id,
            "aria-controls": h.id("panel"),
            "aria-selected": id === selected ? "true" : "false",
            tabindex: id === selected ? "0" : "-1",
          })
          .on("click", id)
          .on(
            "keydown",
            ({ key, meta, ctrl, alt, composing }) => {
              if (meta || ctrl || alt || composing) return undefined
              const next =
                key === "Home"
                  ? ids[0]
                  : key === "End"
                    ? ids.at(-1)
                    : key === "ArrowLeft"
                      ? ids.at(index - 1)
                      : key === "ArrowRight"
                        ? ids[(index + 1) % ids.length]
                        : undefined
              if (next && typeof document !== "undefined") {
                const tab = document.getElementById(h.id("tab", next))
                tab?.focus({ preventScroll: true })
                const strip = tab?.parentElement
                if (strip && strip.scrollWidth > strip.clientWidth)
                  tab?.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" })
              }
              return next
            },
            { preventDefault: true },
          )
          .children(...content),
      ),
    )
}
