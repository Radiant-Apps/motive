import type { View } from "effect/ui"
import type { SiteView } from "../components/Html.js"
import { SiteRoute } from "../contracts.js"

export function NotFoundPage<Msg>(h: SiteView<Msg>, path: string): View.Content<Msg> {
  return h.main.class("ms-not-found").children(
    h.span.class("ms-eyebrow").children("404"),
    h.h1("Page not found"),
    h.p.class("ms-deck").children("No page exists at ", h.code(path), "."),
    h.nav
      .class("ms-actions")
      .attr("aria-label", "Go to")
      .children(
        h.a.class("ms-button", "ms-primary").attr("href", SiteRoute.Home.href()).children("Home"),
        h.a.class("ms-button").attr("href", SiteRoute.Workbench.href()).children("Open Workbench →"),
        h.a
          .class("ms-button")
          .attr(
            "href",
            SiteRoute.DocsLesson.href({ params: { section: "start", slug: "getting-started" } }),
          )
          .children("Getting Started →"),
      ),
  )
}
