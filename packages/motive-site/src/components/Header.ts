import type { ResolvedPolarity } from "@radiantops/motive-workbench/Contracts"
import type { View } from "effect/ui"
import type { SiteView } from "./Html.js"
import { SiteRoute } from "../contracts.js"
import { MotiveMark } from "./MotiveMark.js"

export const repositoryUrl = "https://github.com/Radiant-Apps/motive"

export interface HeaderProps<Msg> {
  readonly route: SiteRoute
  readonly polarity: ResolvedPolarity
  readonly onSearch: () => Msg | undefined
  readonly onToggleTheme: () => Msg | undefined
}

function themeGlyph<Msg>(h: SiteView<Msg>, dark: boolean) {
  return h.svg
    .attrs({
      viewBox: "0 0 20 20",
      width: "18",
      height: "18",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      dark
        ? [
            h.circle.attrs({ cx: "10", cy: "10", r: "3.5" }),
            h.path.attr(
              "d",
              "M10 1v2m0 14v2M1 10h2m14 0h2M3.65 3.65l1.4 1.4m9.9 9.9 1.4 1.4m0-12.7-1.4 1.4m-9.9 9.9-1.4 1.4",
            ),
          ]
        : h.path.attr("d", "M17.8 11.6A8 8 0 0 1 8.4 2.2a7.75 7.75 0 1 0 9.4 9.4Z"),
    )
}

// Native links preserve modified clicks and work before BrowserRouter mounts.
export function Header<Msg>(h: SiteView<Msg>, props: HeaderProps<Msg>): View.Content<Msg> {
  const menu = h.id("navigation")
  const dark = props.polarity === "dark"
  const inDocs = props.route._tag === "DocsSection" || props.route._tag === "DocsLesson"
  const link = (route: SiteRoute, title: string) =>
    h.a
      .attrs({
        href: SiteRoute.print(route),
        "aria-current":
          props.route._tag === route._tag || (route._tag === "DocsIndex" && inDocs) ? "page" : undefined,
      })
      .on("click", () => {
        document.getElementById(menu)?.hidePopover?.()
        return undefined
      })
      .children(title)
  return h.header.class("ms-header").children(
    h.div.class("ms-header-inner").children(
      h.a
        .class("ms-brand")
        .attrs({
          href: SiteRoute.Home.href(),
          "aria-label": "Motive",
          "aria-current": props.route._tag === "Home" ? "page" : undefined,
        })
        .children(
          MotiveMark(h),
          h.span.class("ms-wordmark").children(h.span("Motive"), h.small("by RadiantOps")),
        ),
      h.nav
        .class("ms-nav")
        .attrs({ id: menu, popover: "auto", "aria-label": "Primary" })
        .children(
          link(SiteRoute.DocsIndex(), "Docs"),
          link(SiteRoute.Playground(), "Playground"),
          link(SiteRoute.Workbench(), "Workbench"),
        ),
      h.div.class("ms-utilities").children(
        h.button
          .class("ms-search-trigger")
          .attrs({
            type: "button",
            "aria-label": "Search",
            "aria-haspopup": "dialog",
            "aria-keyshortcuts": "Meta+K Control+K",
            title: "Search (⌘K or Ctrl+K)",
          })
          .on("click", props.onSearch)
          .children(
            h.svg
              .attrs({
                width: "16",
                height: "16",
                viewBox: "0 0 16 16",
                stroke: "currentColor",
                fill: "none",
                "stroke-width": "1.4",
                "stroke-linecap": "round",
                "aria-hidden": "true",
              })
              .children(
                h.circle.attrs({ cx: "6.75", cy: "6.75", r: "4.75" }),
                h.path.attr("d", "m10.5 10.5 3.5 3.5"),
              ),
            h.span("Search"),
            h.kbd.attr("aria-hidden", "true").children("⌘K"),
          ),
        h.a
          .class("ms-github")
          .attrs({
            href: repositoryUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            "aria-label": "Motive on GitHub",
            title: "Motive on GitHub",
          })
          .children(
            h.svg
              .attrs({
                viewBox: "0 0 16 16",
                width: "18",
                height: "18",
                fill: "currentColor",
                "aria-hidden": "true",
              })
              .children(
                h.path.attr(
                  "d",
                  "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z",
                ),
              ),
          ),
        h.button
          .class("ms-theme-toggle")
          .attrs({
            type: "button",
            "data-theme-toggle": "",
            "aria-label": "Dark theme",
            "aria-pressed": dark ? "true" : "false",
            title: dark ? "Switch to light theme" : "Switch to dark theme",
          })
          .on("click", props.onToggleTheme)
          .children(themeGlyph(h, dark)),
        h.button
          .class("ms-menu")
          .attrs({ type: "button", popovertarget: menu, "aria-label": "Navigation" })
          .children(
            h.svg
              .attrs({ width: "20", height: "20", viewBox: "0 0 20 20", "aria-hidden": "true" })
              .children(
                h.path.attrs({
                  d: "M2 5h16M2 10h16M2 15h16",
                  stroke: "currentColor",
                  "stroke-width": "1.5",
                }),
              ),
          ),
      ),
    ),
  )
}
