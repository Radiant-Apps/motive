import type { View } from "effect/ui"
import { BoundaryBeat } from "../components/BoundaryBeat.js"
import { StartButtons } from "../components/CodeFrame.js"
import { HostBeat } from "../components/HostBeat.js"
import type { SiteView } from "../components/Html.js"
import { MarbleMachine } from "../components/MarbleMachine.js"
import { ModelCheckBeat } from "../components/ModelCheckBeat.js"
import { RuntimeBeat } from "../components/RuntimeBeat.js"
import { SpeedBeat } from "../components/SpeedBeat.js"
import { TypestateBeat } from "../components/TypestateBeat.js"
import { SiteRoute, type SectionId } from "../contracts.js"

const docs = (section: SectionId, slug: string) => SiteRoute.DocsLesson.href({ params: { section, slug } })
const paths = [
  [
    "12-step call tutorial",
    "Learn the whole model by building a voice call.",
    docs("start", "getting-started"),
  ],
  ["5-step checkout course", "Already know state machines? Start here.", docs("start", "crash-course")],
  ["Playground", "Edit and run a machine in your browser.", SiteRoute.Playground.href()],
  ["Live Workbench", "Inspect a running machine, step by step.", SiteRoute.Workbench.href()],
] as const

function StartBuilding<Msg>(h: SiteView<Msg>): View.Content<Msg> {
  return h.section
    .class("ms-beat", "ms-start")
    .attr("aria-labelledby", "start-building")
    .children(
      h.header
        .class("ms-beat-head")
        .children(
          h.h2.attr("id", "start-building").children("Start building."),
          h.p("Run your first machine in memory. Move it when it matters."),
          StartButtons(h, "start"),
        ),
      h.nav
        .attr("aria-label", "Start building")
        .children(
          h.ul(
            paths.map(([title, detail, href]) =>
              h.li
                .key(href)
                .children(
                  h.a
                    .attr("href", href)
                    .children(
                      h.strong(title),
                      h.span(detail),
                      h.span.class("ms-arrow").attr("aria-hidden", "true").children("→"),
                    ),
                ),
            ),
          ),
        ),
    )
}

/** Four floors of machine, then the same plate with nothing moving but what you change. */
export function HomePage<Msg>(h: SiteView<Msg>): View.Content<Msg> {
  return h.main
    .class("ms-landing")
    .children(
      MarbleMachine(h),
      h.div
        .class("ms-home")
        .children(
          TypestateBeat(h, { props: {} }),
          ModelCheckBeat(h, { props: {} }),
          BoundaryBeat(h, { props: {} }),
          RuntimeBeat(h, { props: {} }),
          h.lazy(SpeedBeat<Msg>),
          HostBeat(h, { props: {} }),
          StartBuilding(h),
        ),
    )
}
