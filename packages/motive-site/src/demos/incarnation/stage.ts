import type { OccurrenceMember } from "@radiantops/motive"
import { Effect, Option, Schema } from "effect"
import { Mount, type View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { WatchRun, exitName, handlerKey } from "./run.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const title = "Compare watcher incarnations"

function button(h: UI, command: string, label: string, enabled = true, primary = false) {
  return h.button
    .attrs({
      type: "button",
      "data-command": command,
      "data-primary": primary ? "" : undefined,
    })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

function refPreview(ref: string) {
  return ref.replace(/^.*"/u, "…")
}

function card(h: UI, run: WatchRun, current: boolean) {
  const { before, member, includeAttempt } = run
  const row = current ? member : before
  const heading = current ? "Current" : run.retired ? "Retired" : "Before"
  function field(label: string, value: string | View.Content<string>, changed: boolean) {
    return h.div
      .attr("data-changed", current && changed ? "" : undefined)
      .children(h.dt(label), h.dd(value))
  }
  function readings(m: OccurrenceMember) {
    const digest = handlerKey(m, includeAttempt)
    const status = m.status + " · " + (m.exit ? exitName(m.exit) : "Pending")
    function coordinate(label: string, key: "revision" | "microstep" | "ordinal") {
      return h.span
        .attr("data-diff", current && m[key] !== before[key] ? "" : undefined)
        .children(label + " " + m[key])
    }
    return h.dl.children(
      field("Admitted input", String(m.input), m.input !== before.input),
      field(
        "Coordinates",
        h.div
          .class("ki-coords")
          .children(
            coordinate("rev", "revision"),
            coordinate("step", "microstep"),
            coordinate("ord", "ordinal"),
          ),
        m.revision !== before.revision || m.microstep !== before.microstep || m.ordinal !== before.ordinal,
      ),
      field(
        "ref",
        h.details.children(
          h.summary
            .attrs({ title: m.ref, "aria-label": heading + " ref · show full value" })
            .children(refPreview(m.ref)),
          h.code(m.ref.split(/(?<=[,:/])/u).flatMap((part, i) => (i ? [h.wbr, part] : [part]))),
        ),
        m.ref !== before.ref,
      ),
      field("attempt", String(m.attempt), m.attempt !== before.attempt),
      field(
        "idempotencyKey",
        h.span.attr("title", digest).children(digest.slice(0, 10) + "…"),
        digest !== handlerKey(before, includeAttempt),
      ),
      field("Status · Exit", status, m.status !== before.status || m.exit !== before.exit),
    )
  }
  return h.div
    .key(current ? "current" : "previous")
    .class("ki-card")
    .attrs({ "data-side": current ? "current" : "previous", role: "group", "aria-label": heading })
    .children(
      h.div.class("ki-heading").children(h.strong(heading), row && h.code(row.key!)),
      row ? readings(row) : h.div.class("ki-absent").children("Slot absent"),
    )
}

function stage(h: UI, run: WatchRun) {
  const { member, state, history, includeAttempt } = run
  const latest = history[0]!
  const running = member?.status === "Running"
  const waiting = member?.status === "Retrying"
  const firstPath = state.path === "guide-v1.md"
  const edit = state.open && firstPath && !run.drift
  const restart = run.drift && !run.retired
  const changeSlot = !member || (run.drift && run.retired)
  const query = Object.entries(run.query).map(([key, row]) => {
    const exit = Option.isSome(row.exit) ? "Some(" + exitName(row.exit.value) + ")" : "None"
    return key + ": {\n  ref: '" + refPreview(row.ref) + "',\n  exit: " + exit + "\n}"
  })
  return [
    h.div
      .class("ki-bar")
      .children(
        h.div
          .class("ki-path")
          .children(
            h.span(state.open ? "Desired path" : "Path"),
            h.code(state.path),
            run.drift && h.strong("Drifted"),
          ),
        button(h, "Reset", "Reset"),
        h.div
          .class("ki-mapping")
          .children(
            button(h, "Edit", firstPath ? "Edit path to v2" : "Edit path to v1", true, edit),
            button(h, "SetOpen", state.open ? "Remove guide" : "Reopen guide", true, changeSlot),
          ),
      ),
    h.div
      .class("ki-actions")
      .children(
        button(h, "Finish", "Finish", running),
        waiting
          ? button(h, "Retry", "Advance " + (member.deadline! - run.runner.clock.now) / 1000 + " s")
          : button(h, "Fail", member?.attempt === 2 ? "Fail again" : "Fail & retry", running),
        button(h, "Restart", "Restart", !!member, restart),
        button(h, "Cancel", member?.exit ? "Cancel settled" : "Cancel", !!member),
      ),
    run.canDeliver &&
      h.div
        .class("ki-probes")
        .children(
          button(h, "Late", "Deliver late result"),
          button(h, "CancelOld", "Cancel by old ref", run.retired),
        ),
    h.div
      .key("verdict")
      .class("ki-delta")
      .attrs({ role: "status", "aria-atomic": "true", "data-fenced": latest.committed ? undefined : "" })
      .children(
        h.strong(latest.committed ? latest.delta : latest.verdict),
        h.span(latest.committed ? latest.verdict : latest.action + " · seq " + latest.seq),
      ),
    h.div.class("ki-grid").children(run.canDeliver && card(h, run, false), card(h, run, true)),
    member &&
      h.div.class("ki-mode").children(
        h.button
          .attrs({
            type: "button",
            role: "switch",
            "aria-label": "includeAttempt",
            "aria-checked": includeAttempt ? "true" : "false",
            "data-command": "includeAttempt",
          })
          .on("click", "includeAttempt")
          .children("includeAttempt " + (includeAttempt ? "on" : "off")),
      ),
    h.div
      .class("ki-log")
      .children(
        h.div.children(
          h.strong("Query.each(Watchers)"),
          h.code(query.length ? "{ " + query.join(", ") + " }" : "{}"),
        ),
        h.div
          .attr("aria-label", "Recent steps")
          .children(
            history.map(({ seq, action, delta }) =>
              h.div.class("ki-step").children(h.span("seq " + seq), h.strong(action), h.span(delta)),
            ),
          ),
      ),
  ]
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("WatchCursor")({}) {
  current = new WatchRun()
}
const Lifetime = Mount.make(
  "WatchLifetime",
  { args: { cursor: Cursor } },
  (_node: HTMLElement, { cursor }) =>
    Effect.callback<never>(() => Effect.sync(() => cursor.current.runner.dispose())),
)
const Panel = Html.component({
  name: "IncarnationComparison",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, event) => {
    if (event === "Reset") {
      cursor.current.runner.dispose()
      cursor.current = new WatchRun()
    } else cursor.current.dispatch(event)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    return h.div
      .class("ki-stage")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "incarnation" })
      .onMount(Lifetime({ cursor }))
      .children(...stage(h, cursor.current))
  },
})

export const comparison: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Compare captured input, ref, attempt and Exit before and after a change. Deliver an old result and cancel by its retired ref.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
