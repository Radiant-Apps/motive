import { Identity } from "@radiantops/motive/driver"
import { Exit, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../../components/CodeFrame.js"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { editions, Handoff } from "./model.js"
import { inspect, shapes } from "./shapes.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const rules = {
  stay: "on(Renderer.Done)",
  publish: "on(Renderer.Done, Published, ({ event }) => event.value)",
  reenter: `on(Renderer.Done, Preparing).reenter()
  .update(Publication, ({ event }) => ({ lastResult: event.value }))`,
}
function code(h: UI, source: string) {
  return h.code
    .class("hd-code", "ms-source")
    .children(
      tokenizeTypeScript(source).map((line) =>
        h.span.children(line.map(({ text, kind }) => h.span.attr("data-token", kind).children(text))),
      ),
    )
}
function button(h: UI, action: string, text: string, disabled = false, pressed?: boolean) {
  return h.button
    .key(action)
    .attrs({
      type: "button",
      "data-command": action,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", action)
    .children(text)
}
function id(h: UI, value: string) {
  return h.code.attr("title", value).children(value.slice(0, 12) + "…" + value.slice(-4))
}
function stage(h: UI, s: Handoff) {
  const { parent, child, mode, pending, delivered, slot } = s
  const last = pending ?? delivered
  const source = last?.child ?? child
  const held = !!pending
  const committed = !!delivered && !held
  const value = pending && Exit.isSuccess(pending.packet.exit) ? pending.packet.exit.value : s.saved
  const location = held
    ? "RenderJob.value → ChildOutcome.exit"
    : !committed
      ? "RenderJob.value"
      : mode === "stay"
        ? "parent.frame.children[0].exit"
        : mode === "publish"
          ? "Published"
          : "Publication.lastResult"
  const milestone = (label: string, detail: string, active: boolean) =>
    h.div.attr("data-lit", String(active)).children(h.strong(label), h.code(detail))
  const state = (name: string, active: string) =>
    h.span.attrs({ "data-state-path": name, "data-active": String(name === active) }).children(name)
  const arrow = h.span.class("hd-arrow").attr("aria-hidden", "true").children("→")
  return h.div.class("hd-stage").children(
    h.div
      .class("hd-rail")
      .attr("role", "status")
      .children(
        milestone("Child commit", "RenderJob #" + source.frame.seq, !!last),
        milestone(
          held ? "Pending delivery" : committed ? "Delivered" : "Delivery",
          last ? "ChildOutcome" : "Idle",
          !!last,
        ),
        milestone("Parent commit", "Publication #" + parent.frame.seq, committed),
      ),
    s.replay &&
      h.div
        .class("hd-replay")
        .attr("role", "status")
        .children(
          h.strong(s.replay),
          id(h, delivered!.child.frame.instanceId),
          "Publication #" + parent.frame.seq + " unchanged",
        ),
    h.div.class("hd-pair").children(
      h.div.children(
        h.div
          .class("hd-label")
          .children(h.strong("Publication"), h.code(parent.frame._tag + " · #" + parent.frame.seq)),
        h.div
          .class("hd-route")
          .children(
            state("Preparing", parent.state),
            mode === "publish" && [arrow, state("Published", parent.state)],
            mode === "reenter" && h.span.attr("aria-label", "Re-enter").children("↻"),
          ),
        h.div.class("hd-sub").children("Renderer: ", h.strong(slot?.status ?? "Retired")),
        h.div
          .class("hd-sub")
          .children(
            h.code("childOption(Renderer)"),
            " ",
            slot ? h.span.children("Some(", id(h, Identity.child(slot)), ")") : "None",
          ),
      ),
      h.div.attr("data-detached", String(!slot)).children(
        h.div
          .class("hd-label")
          .children(h.strong("RenderJob"), h.code(child.frame._tag + " · #" + child.frame.seq)),
        h.div
          .class("hd-route")
          .children(state("Rendering", child.state), arrow, state("Rendered", child.state)),
        h.div.class("hd-label").children(
          h.strong("Render result"),
          h.code
            .class("hd-edge")
            .attr("data-fired", String(child.frame._tag === "Done"))
            .children(child.frame._tag === "Done" ? "State.Done" : "invoke(RenderEdition)"),
        ),
        h.div
          .class("hd-presets")
          .attrs({ role: "group", "aria-label": "Render result" })
          .children(
            (["guide", "notes"] as const).map((key) =>
              button(
                h,
                key,
                editions[key].artifact + " · " + editions[key].pages + " pages",
                !s.canRender,
                key === s.edition,
              ),
            ),
          ),
        h.div
          .class("hd-sub")
          .children(
            !slot ? "Unmounted · " : child !== source ? "Fresh · " : "Mounted · ",
            id(h, child.frame.instanceId),
          ),
        child !== source &&
          h.div
            .class("hd-sub")
            .children("Retired · ", id(h, source.frame.instanceId), " · Done #" + source.frame.seq),
      ),
    ),
    h.div
      .class("hd-output")
      .children(
        h.div.children(
          h.strong("Decoded output"),
          h.code(location),
          (held || slot?.status === "Settled") && h.code("Exit.succeed(value)"),
          !slot && h.code("parent.frame.children = []"),
        ),
        value ? code(h, JSON.stringify(value, null, 2)) : h.span("Pending"),
        held &&
          s.saved &&
          h.div
            .class("hd-previous")
            .children("Publication.lastResult · ", s.saved.artifact, " · " + s.saved.pages + " pages"),
      ),
    h.div
      .class("hd-ledger")
      .attr("role", "list")
      .attr("aria-label", "Recent commits")
      .children(
        s.ledger.map((row) =>
          h.div
            .attr("role", "listitem")
            .children(
              h.code(row.name + " #" + row.seq),
              h.span(row.cause),
              h.code.children(arrow, " " + row.state),
            ),
        ),
      ),
  )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("ChildDoneCursor")({}) {
  run = new Handoff()
}
const title = "What happens when Renderer finishes?"
const Panel = Html.component({
  name: "ChildDoneHandoff",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update({ model: { cursor, revision } }, action) {
    cursor.run = cursor.run.act(action)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { run: s } }) {
    return h.div
      .class("hd-lab")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "child-done-handoff" })
      .children(
        h.div.class("hd-controls").children(
          h.div
            .class("hd-options")
            .attrs({ role: "group", "aria-label": "Parent rule" })
            .children(
              button(h, "stay", "Stay in Preparing", false, s.mode === "stay"),
              button(h, "publish", "Move to Published", false, s.mode === "publish"),
              button(h, "reenter", "Re-enter Preparing", false, s.mode === "reenter"),
            ),
          code(h, rules[s.mode]),
          h.div
            .class("hd-actions")
            .children(
              button(h, "render", "Finish rendering", !s.canRender),
              button(h, "deliver", "Deliver Renderer.Done", !s.pending),
              button(h, "replay", "Replay old delivery", !s.delivered),
              button(h, "reset", "Reset"),
            ),
        ),
        stage(h, s),
      )
  },
})

const shapeTitle = "Does this child have .Done?"
const shape = Schema.Literals(["direct", "nested", "parallel", "open", "contract"])
const ShapePanel = Html.component({
  name: "ChildDoneNever",
  props: Schema.Struct({}),
  model: shape,
  message: Schema.String,
}).make({
  init: () => "direct" as const,
  update: ({ model }, action) => (Schema.is(shape)(action) ? action : model),
  view(h, name) {
    const { output, present, code: snippet } = inspect(name)
    return h.div
      .class("hd-lab", "hd-shapes")
      .attrs({ role: "group", "aria-label": shapeTitle, "data-explorable": "child-done-never" })
      .children(
        h.h3(shapeTitle),
        h.div
          .class("hd-options")
          .children(
            Object.entries(shapes).map(([key, shape]) => button(h, key, shape.label, false, key === name)),
          ),
        h.div
          .class("hd-check")
          .attrs({ role: "status", "data-present": String(present) })
          .children(
            h.div.children(h.code("output"), h.strong(output)),
            h.div.children(h.code('"Done" in site'), h.strong(String(present))),
            h.div.children(h.code("Site.Done"), h.strong(present ? "Handler required" : "Omitted")),
          ),
        code(h, snippet),
      )
  },
})

export const handoff: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Finish rendering, then deliver Renderer.Done. Compare the settled slot with the fields copied onto Published or Publication.lastResult, and replay the old delivery.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
export const neverOutput: Explorable = {
  _tag: "Explorable",
  title: shapeTitle,
  outcome:
    "Inspect the output schema and the Done property on each child site. A single child with Schema.Never output has no Done handler.",
  render: (h, key) => ShapePanel(h, { key, props: {} }),
}
