import { SiteRoute } from "../contracts.js"
import type { SiteView } from "./Html.js"
import { repositoryUrl } from "./Header.js"
import { MotiveMark } from "./MotiveMark.js"

export function Footer<Msg>(h: SiteView<Msg>) {
  return h.footer.class("ms-footer").children(
    h.div
      .class("ms-signature")
      .children(
        h.a.class("ms-brand").attr("href", SiteRoute.Home.href()).children(MotiveMark(h), "Motive"),
        h.span("Built by RadiantOps"),
        h.small("MIT · v0.1.1"),
      ),
    h.nav.attr("aria-label", "Footer").children(
      h.a.attr("href", SiteRoute.DocsIndex.href()).children("Docs"),
      h.a.attr("href", SiteRoute.Playground.href()).children("Playground"),
      h.a.attr("href", SiteRoute.Workbench.href()).children("Workbench"),
      h.a.attrs({ href: repositoryUrl, target: "_blank", rel: "noopener noreferrer" }).children("GitHub"),
      ["/llms.txt", "/llms-full.txt"].map((href) =>
        h.a.attrs({ href, target: "_blank", rel: "noopener" }).children(href.slice(1)),
      ),
    ),
  )
}
