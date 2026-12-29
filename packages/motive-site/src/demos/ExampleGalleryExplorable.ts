import { eventName } from "@radiantops/motive/driver"
import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { examples, filters, matching, type Example } from "./exampleGallery/catalog.js"
import { actions, readings, start, step } from "./exampleGallery/preview.js"
import { TicketSurface } from "./exampleGallery/serverTicket.js"
import { styles } from "./exampleGallery/styles.js"

type UI = SiteView<string>
type Preview = ReturnType<typeof start>

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("GalleryCursor")({}) {
  preview = start("ticket")
}

function control(h: UI, id: string, pressed?: boolean) {
  return h.button
    .attr("type", "button")
    .attr("data-command", id)
    .attr("aria-pressed", pressed === undefined ? undefined : pressed ? "true" : "false")
    .on("click", id)
}

function controls(h: UI, preview: Preview) {
  const {
    run: { snapshot },
    refund,
    report,
  } = preview
  return h.div.class("eg-preview").children(
    h.div
      .class("eg-caption")
      .children(
        h.strong(report ? "ModelCheck.explore" : "Simulator.make"),
        !report && h.span("#" + snapshot.seq + " · " + snapshot._tag),
      ),
    h.div
      .class("eg-output")
      .attr("role", "status")
      .children(
        report
          ? [
              h.strong.attr("data-result", report.status).children(report.verdict),
              report.trace && h.div(report.trace),
              h.small(report.states + " states explored · " + report.transitions + " transitions"),
            ]
          : [
              h.div.class("eg-path").children(
                snapshot.active.map((index, i) => {
                  const node = snapshot.program.nodes[index]!
                  const previous = snapshot.active[i - 1]
                  return h.span.children(
                    i > 0 &&
                      h.span.attr("aria-hidden", "true").children(previous === node.parent ? " → " : " + "),
                    h.strong(node.tag),
                  )
                }),
              ),
              ...Object.entries(readings(preview)).map(([name, value]) =>
                h.div.class("eg-value").children(h.span(name), h.span(value)),
              ),
            ],
      ),
    h.div
      .class("eg-actions")
      .children(
        report
          ? control(h, "Refund", refund).children("Include Refunding rule")
          : actions(preview).map(({ label, enabled }) =>
              control(h, label).key(label).disabled(!enabled).children(label),
            ),
        !report && control(h, "Reset").children("Reset"),
      ),
  )
}

function footprint(h: UI, { run, report }: Preview) {
  const frame = report?.snapshot ?? run.snapshot
  const { nodes, chart, mounts } = frame.program
  const row = (key: string, items: readonly string[]) =>
    h.div.class("eg-fact").children(h.dt(key), h.dd(items.join(", ")))
  const history = nodes.filter((n) => n.fallback)
  return h.div.class("eg-footprint").children(
    h.div
      .class("eg-caption")
      .children(
        h.strong(chart.name),
        h.span(
          nodes.length -
            history.length +
            " states" +
            (history.length ? " · " + history.length + " bookmark" : ""),
        ),
      ),
    h.div
      .class("eg-tree")
      .children(
        nodes
          .filter((n) => n.children.length)
          .map((node) =>
            h.div
              .class("eg-branch")
              .children(
                h.strong(node.tag),
                h.span.attr("aria-hidden", "true").children(node.kind === "Parallel" ? "||" : "→"),
                h.div.children(
                  node.children.map((index) =>
                    h.span
                      .attr("data-active", String(frame.active.includes(index)))
                      .children(nodes[index]!.tag),
                  ),
                ),
              ),
          ),
      ),
    h.dl.children(
      chart.accepts.length > 0 && row("Accepts", chart.accepts.map(eventName)),
      chart === TicketSurface.chart && row("Views", Object.keys(TicketSurface.views)),
      history.length > 0 &&
        row(
          "History",
          history.map((n) => n.tag),
        ),
      mounts.length > 0 &&
        row(
          "Work",
          mounts.map((m) => m.tag + " (" + m.site.kind + ")"),
        ),
    ),
  )
}

function detail(h: UI, item: Example, preview: Preview) {
  const { starter } = item
  return h.div
    .class("eg-detail")
    .key(item.id)
    .attr("data-example", item.id)
    .children(
      h.div
        .class("eg-title")
        .children(
          h.h3(item.title),
          h.span.class("eg-tier").attr("data-tier", item.tier).children(item.runtime),
        ),
      h.div.class("eg-proof").children(item.proof),
      h.div.class("eg-execution").children(item.execution),
      controls(h, preview),
      h.div.class("eg-links").children(
        Object.entries(item.links).map(([label, href]) =>
          h.a.attr("href", href).children(label, h.span.attr("aria-hidden", "true").children(" ↗")),
        ),
        starter && h.a.attr("href", "#starters").children("Clone & run commands ↓"),
      ),
      footprint(h, preview),
      starter &&
        h.dl
          .class("eg-starter")
          .children(
            h.div
              .class("eg-fact")
              .children(
                h.dt("Pinned"),
                h.dd(
                  "Motive " +
                    starter.packages["@radiantops/motive"] +
                    " · Effect " +
                    starter.packages.effect,
                ),
              ),
            starter.targets &&
              h.div
                .class("eg-fact")
                .children(
                  h.dt("Targets"),
                  h.dd.class("eg-targets").children(starter.targets.map((target) => h.code(target))),
                ),
            ...Object.entries(starter.files).map(([role, file]) =>
              h.div.class("eg-fact").children(h.dt(role), h.dd(file)),
            ),
          ),
    )
}

const Gallery = Html.component({
  name: "ExampleGallery",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, filter: Schema.String, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), filter: "all", revision: 0 }),
  update: ({ model: { cursor, filter, revision } }, message) => {
    if (Object.hasOwn(filters, message)) {
      filter = message
      const items = matching(filter)
      if (!items.some((item) => item.id === cursor.preview.id)) cursor.preview = start(items[0]!.id)
    } else if (matching(filter).some((item) => item.id === message)) {
      if (cursor.preview.id !== message) cursor.preview = start(message)
    } else cursor.preview = step(cursor.preview, message)
    return { cursor, filter, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { preview }, filter }) {
    const items = matching(filter)
    const item = items.find((e) => e.id === preview.id)!
    return h.div
      .class("eg")
      .attrs({
        role: "group",
        "aria-label": "Example & Starter Finder",
        "data-explorable": "example-gallery-finder",
      })
      .children(
        h.div.class("eg-bar").children(
          h.div
            .class("eg-filters")
            .attrs({ role: "group", "aria-label": "Filter by runtime" })
            .children(
              Object.entries(filters).map(([id, label]) =>
                control(h, id, filter === id).children(label + " (" + matching(id).length + ")"),
              ),
            ),
          h.div
            .class("eg-browse")
            .children(
              h.label
                .attr("for", "eg-picker")
                .children(
                  "Previews ",
                  h.span.attr("role", "status").children(items.length + " of " + examples.length),
                ),
              h.a.attr("href", "#footprint").children("Directory (15) ↓"),
            ),
        ),
        h.div.class("eg-grid").children(
          h.div
            .class("eg-list")
            .attrs({ role: "group", "aria-label": "Examples and starters" })
            .children(
              items.map((e) =>
                control(h, e.id, e === item)
                  .key(e.id)
                  .children(
                    h.strong(e.title),
                    h.small.class("eg-tier").attr("data-tier", e.tier).children(e.runtime),
                  ),
              ),
            ),
          h.select
            .class("eg-picker")
            .attr("id", "eg-picker")
            .value(item.id)
            .on("change", ({ value }) => value)
            .children(items.map((e) => h.option.attr("value", e.id).children(e.title))),
          detail(h, item, preview),
        ),
      )
  },
})

export const finder: Explorable = {
  _tag: "Explorable",
  title: "Example & Starter Finder",
  outcome:
    "Filter nine interactive previews, including both standalone starters. Try a chart in memory with Simulator.make or ModelCheck.explore, then open the Playground, Workbench or starter source. The curated directory lists 15 examples.",
  render: (h, key) => Gallery(h, { key, props: {} }),
}
