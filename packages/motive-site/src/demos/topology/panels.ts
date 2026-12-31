import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { breakIdentifier, type SiteView } from "../../components/Html.js"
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

function button(
  h: UI,
  action: string,
  label: string,
  { pressed, detail, disabled = false }: { pressed?: boolean; detail?: string; disabled?: boolean } = {},
) {
  return h.button
    .key(action)
    .disabled(disabled)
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
    .children(
      h.span(label),
      h.div(tags.flatMap((tag, i) => [i > 0 && " ", h.b(tag, i < tags.length - 1 && " →")])),
    )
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
      h.div(h.h3(title), h.span(owner + (base.saved ? " bookmark saved" : " bookmark empty"))),
      button(h, "Reset", "Reset"),
    )
}

function draftTree(h: UI, run: ReturnType<typeof startDraft>, now: Evidence) {
  // In Standby the workspace has exited. Show the actual last live frame,
  // keeping its fields separate from the current counters and timer.
  const paused = now.saved && now.active.includes("Standby")
  const snapshot = paused ? run.trace.at(-2)!.step!.snapshot : run.snapshot
  const data = fields(snapshot)
  const path = paused ? now.exits : now.active
  const status = paused ? "saved" : "active"
  function node(tag: string, field?: string, value?: string) {
    return h.div
      .class("th-node")
      .attrs({ "data-state": tag, "data-status": path.includes(tag) ? status : "inactive" })
      .children(h.b(tag), field && datum(h, field, value))
  }
  return h.div
    .class("th-tree")
    .children(
      h.strong(paused ? "Before pause" : "Workspace states"),
      node("Workspace", "branch", data.branch),
      h.div
        .class("th-children")
        .children(
          node("Overview"),
          node("Editing", "draftTitle", data.title),
          h.div.class("th-children").children(node("Outline"), node("Body", "paragraph", data.paragraph)),
        ),
    )
}

class DraftCursor extends Schema.Class<DraftCursor, { readonly brand: unique symbol }>("DraftCursor")({}) {
  base = editAndPause()
  run = this.base
  preset: "EditPause" | "FirstVisit" | undefined = "EditPause"
  selected?: Route
  act(command: string) {
    switch (command) {
      case "FirstVisit":
      case "EditPause":
        this.preset = command
        this.base = this.run = command === "EditPause" ? editAndPause() : startDraft()
        delete this.selected
        break
      case "Pause":
        this.preset = undefined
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
  view(h, { cursor: { base, run, preset, selected } }) {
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
        h.div
          .class("th-body")
          .children(
            h.div
              .class("th-scenarios")
              .children(
                button(h, "EditPause", "Edit & pause", { pressed: preset === "EditPause" }),
                button(h, "FirstVisit", "No bookmark yet", { pressed: preset === "FirstVisit" }),
              ),
            h.div
              .class("th-options")
              .children(
                routes.map((route) =>
                  button(h, route, route, { pressed: selected === route, detail: targets[route] }),
                ),
              ),
            h.div
              .attr("role", "status")
              .children(
                path(h, "Active", now.active),
                draftTree(h, run, now),
                h.div
                  .class("th-fields")
                  .children(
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
              h.details
                .class("th-refs")
                .children(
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
  run = resume(this.base, "Ordinary")
  selected: Route | undefined = "Ordinary"
  act(command: string) {
    switch (command) {
      case "Default":
      case "Single":
      case "Both":
        this.boot = command
        this.base = startDesk(command)
        this.selected = command === "Default" ? "Ordinary" : undefined
        this.run = this.selected ? resume(this.base, this.selected) : this.base
        break
      case "Pause":
        this.base = this.run = advance(this.run, command)
        this.selected = undefined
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
    const reviewing = now.active.includes("Reviewing")
    const tracks = regions(reviewing ? run.snapshot : run.trace.at(-2)!.step!.snapshot)
    const canReturn = before.saved || boot === "Default"
    const targets = { Ordinary: "Reviewing", Shallow: "ShallowDesk", Deep: "DeepDesk" }
    return h.section
      .class("th-lab")
      .attrs({ "data-explorable": "release-desk", "aria-label": deskTitle })
      .children(
        heading(h, deskTitle, "Reviewing", before),
        h.div.class("th-body").children(
          h.div
            .class("th-modes")
            .attrs({ role: "group", "aria-label": "Start a new run" })
            .children(
              button(h, "Default", "Tuple order", { pressed: boot === "Default" }),
              button(h, "Single", "Single initial", { pressed: boot === "Single" }),
              button(h, "Both", "Orthogonal initial", { pressed: boot === "Both" }),
            ),
          h.div.class("th-return").children(
            h.strong(
              before.saved
                ? "Return from pause"
                : canReturn
                  ? "Open from Intake"
                  : "Pause to compare returns",
            ),
            h.div.class("th-options").children(
              routes.map((route) =>
                button(h, route, route, {
                  pressed: selected === route,
                  detail: targets[route],
                  disabled: !canReturn,
                }),
              ),
            ),
          ),
          h.div.attr("role", "status").children(
            path(h, "Active", now.active.slice(0, 2)),
            h.div
              .class("th-parallel")
              .attr("data-status", reviewing ? "active" : "saved")
              .children(
                h.strong(reviewing ? "Reviewing" : "Reviewing before pause"),
                h.div
                  .class("th-tracks")
                  .children(
                    tracks.map((track) =>
                      h.div.children(
                        h.strong(track.name),
                        h.b(breakIdentifier(h, track.leaf ?? "Absent", true)),
                        datum(h, track.field, track.value),
                        datum(h, track.name === "Legal" ? "note" : "ticket", track.detail),
                      ),
                    ),
                  ),
              ),
          ),
          h.div.class("th-actions th-advance").children(
            tracks.map((track) =>
              button(h, "Advance" + track.name, "Advance " + track.name, {
                disabled: !reviewing || !track.leaf?.endsWith("Queue"),
              }),
            ),
            button(h, "Pause", "Pause", { disabled: !reviewing }),
          ),
          trace(h, before, now),
        ),
      )
  },
})

export const draftSession: Explorable = {
  _tag: "Explorable",
  title: draftTitle,
  outcome: "Compare what each return restores from the same pause or try a first visit without a bookmark.",
  render: (h, key) => Draft(h, { key, props: {} }),
}
export const releaseDesk: Explorable = {
  _tag: "Explorable",
  title: deskTitle,
  outcome: "See which fields and leaves return in each region after a pause.",
  render: (h, key) => Desk(h, { key, props: {} }),
}
