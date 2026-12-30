import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import {
  advance,
  edit,
  editAndPause,
  evidence,
  fields,
  open,
  regions,
  resume,
  routes,
  startDesk,
  startDraft,
  type Boot,
  type Route,
} from "./runtime.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
type Evidence = ReturnType<typeof evidence>
const draftTitle = "Back to the draft"
const deskTitle = "Legal and security review"

function button(h: UI, action: string, label: string, pressed?: boolean, detail?: string) {
  return h.button
    .key(action)
    .attrs({
      type: "button",
      "data-command": action,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .on("click", action)
    .children(h.strong(label), detail && h.span(detail))
}

function path(h: UI, label: string, tags: readonly string[]) {
  return h.div
    .class("th-path")
    .children(h.span(label), h.div(tags.flatMap((tag, i) => [i > 0 && " → ", h.b(tag)])))
}

function trace(h: UI, base: Evidence, current: Evidence) {
  return h.div
    .class("th-trace")
    .children(
      base.saved && path(h, "Paused", base.exits),
      current !== base && current.exits.length > 0 && path(h, "Exited", current.exits),
      current.entries.length > 0 && path(h, "Entered", current.entries),
      current.emit && path(h, "Emit", [current.emit.address, "phase: " + current.emit.phase]),
    )
}

function datum(h: UI, name: string, value: string | number | undefined) {
  return h.div.children(h.span(name), h.b(value === undefined ? "Absent" : String(value)))
}

function heading(h: UI, title: string, owner: string, base: Evidence) {
  return h.div
    .class("th-bar")
    .children(
      h.div(h.h3(title), h.span(owner + " bookmark: " + (base.saved ? "saved" : "none yet"))),
      button(h, "Reset", "Reset"),
    )
}

class DraftCursor extends Schema.Class<DraftCursor, { readonly brand: unique symbol }>("DraftCursor")({}) {
  base = startDraft()
  run = this.base
  selected?: Route
  act(command: string) {
    switch (command) {
      case "EditPause":
        this.base = this.run = editAndPause()
        delete this.selected
        break
      case "Pause":
        this.base = this.run = edit(this.run, command)
        delete this.selected
        break
      case "BeginEditing":
      case "RenameDraft":
      case "SwitchBranch":
      case "FocusBody":
        this.run = edit(this.run, command)
        break
      default: {
        const route = routes.find((r) => r === command)!
        this.run = open(this.base, route)
        this.selected = route
      }
    }
  }
}

const Draft = Html.component({
  name: "DraftSession",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: DraftCursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new DraftCursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    if (command === "Reset") return { cursor: new DraftCursor(), revision: revision + 1 }
    cursor.act(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { base, run, selected } }) {
    const before = evidence(base.trace)
    const now = base === run ? before : evidence(run.trace)
    const data = fields(run.snapshot)
    const targets = { Ordinary: "Workspace", Shallow: "LastSection", Deep: "LastCursor" }
    const ref = data.timer?.ref
    return h.section
      .class("th-lab")
      .attrs({ "data-explorable": "draft-session", "aria-label": draftTitle })
      .children(
        heading(h, draftTitle, "Workspace", before),
        h.div.class("th-body").children(
          h.div
            .class("th-bar")
            .children(
              h.strong(before.saved ? "Compare returns from this pause" : "Open from Standby"),
              button(h, "EditPause", "Edit & pause"),
            ),
          h.div.class("th-options").children(
            routes.map((route) => {
              if (!before.saved) return button(h, route, route, selected === route, targets[route])
              const preview = open(base, route)
              const result = fields(preview.snapshot)
              const summary = [
                evidence(preview.trace).active.at(-1),
                result.branch,
                result.title,
                result.paragraph,
              ]
                .filter(Boolean)
                .join(" · ")
              return button(h, route, route, selected === route, summary)
            }),
          ),
          h.div
            .attr("role", "status")
            .children(
              path(h, "Active", now.active),
              h.div
                .class("th-fields")
                .children(
                  datum(h, "Branch", data.branch),
                  datum(h, "Draft title", data.title),
                  datum(h, "Paragraph", data.paragraph),
                  datum(h, "Editing entries", data.editingEntries),
                  datum(h, "Deep fallbacks", data.fallbackRuns),
                  datum(
                    h,
                    "Autosave",
                    data.timer
                      ? (before.stopped && before.stopped !== ref ? "Fresh" : "Armed") +
                          " · #" +
                          data.timer.revision
                      : "Off",
                  ),
                ),
              trace(h, before, now),
            ),
          (ref || before.stopped) &&
            h.details.children(
              h.summary("Autosave references"),
              before.stopped && datum(h, "Retired", before.stopped),
              ref && datum(h, "Current", ref),
            ),
          selected &&
            h.div
              .class("th-actions")
              .children(
                data.branch === "main" && button(h, "SwitchBranch", "Switch branch"),
                now.active.includes("Overview") && button(h, "BeginEditing", "Begin editing"),
                data.title === "Untitled" && button(h, "RenameDraft", "Rename draft"),
                now.active.includes("Outline") && button(h, "FocusBody", "Focus body"),
                button(h, "Pause", "Pause"),
              ),
        ),
      )
  },
})

class DeskCursor extends Schema.Class<DeskCursor, { readonly brand: unique symbol }>("DeskCursor")({}) {
  boot: Boot = "Default"
  base = startDesk(this.boot)
  run = this.base
  selected?: Route
  act(command: string) {
    switch (command) {
      case "Default":
      case "Single":
      case "Both":
        this.boot = command
        this.base = this.run = startDesk(command)
        delete this.selected
        break
      case "Pause":
        this.base = this.run = advance(this.run, command)
        delete this.selected
        break
      case "AdvanceLegal":
      case "AdvanceSecurity":
        this.run = advance(this.run, command)
        break
      default: {
        const route = routes.find((r) => r === command)!
        this.run = resume(this.base, route)
        this.selected = route
      }
    }
  }
}

const Desk = Html.component({
  name: "ReleaseDesk",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: DeskCursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new DeskCursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    if (command === "Reset") return { cursor: new DeskCursor(), revision: revision + 1 }
    cursor.act(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { base, run, boot, selected } }) {
    const before = evidence(base.trace)
    const now = base === run ? before : evidence(run.trace)
    const tracks = regions(run.snapshot)
    const reviewing = now.active.includes("Reviewing")
    const targets = { Ordinary: "Reviewing", Shallow: "ShallowDesk", Deep: "DeepDesk" }
    return h.section
      .class("th-lab")
      .attrs({ "data-explorable": "release-desk", "aria-label": deskTitle })
      .children(
        heading(h, deskTitle, "Reviewing", before),
        h.div.class("th-body").children(
          h.strong("Start a new run"),
          h.div
            .class("th-options")
            .children(
              button(h, "Default", "Tuple order", boot === "Default", "Intake"),
              button(h, "Single", "Single initial", boot === "Single", "LegalReview"),
              button(h, "Both", "Orthogonal initial", boot === "Both", "[LegalReview, SecurityAudit]"),
            ),
          (!reviewing || selected) &&
            h.div
              .class("th-routes")
              .children(
                h.strong(before.saved ? "Compare returns from this pause" : "Open from Intake"),
                h.div
                  .class("th-options")
                  .children(
                    routes.map((route) => button(h, route, route, selected === route, targets[route])),
                  ),
              ),
          h.div
            .attr("role", "status")
            .children(
              path(h, "Active", now.active.slice(0, 2)),
              reviewing &&
                h.div
                  .class("th-tracks")
                  .children(
                    tracks.map((track) =>
                      h.div.children(
                        h.strong(track.name),
                        h.b(track.leaf),
                        datum(h, track.field, track.value),
                        track.detail && datum(h, track.name === "Legal" ? "note" : "ticket", track.detail),
                      ),
                    ),
                  ),
              trace(h, before, now),
            ),
          reviewing &&
            h.div.class("th-actions").children(
              tracks.map(
                (track) =>
                  track.leaf?.endsWith("Queue") &&
                  button(h, "Advance" + track.name, "Advance " + track.name),
              ),
              button(h, "Pause", "Pause"),
            ),
        ),
      )
  },
})

export const draftSession: Explorable = {
  _tag: "Explorable",
  title: draftTitle,
  outcome:
    "Open a draft before the first pause, then compare what each return restores from the same snapshot.",
  render: (h, key) => Draft(h, { key, props: {} }),
}
export const releaseDesk: Explorable = {
  _tag: "Explorable",
  title: deskTitle,
  outcome:
    "Change the initial targets, advance each region, then pause and compare their fields and leaves on return.",
  render: (h, key) => Desk(h, { key, props: {} }),
}
