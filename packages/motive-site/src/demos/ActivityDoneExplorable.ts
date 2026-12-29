import { Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import { tokenizeTypeScript } from "../components/CodeFrame.js"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import {
  coordinates,
  modes,
  startActivityDone,
  stepActivityDone,
  viewActivityDone,
} from "./activityDone/model.js"
import { styles } from "./activityDone/styles.js"

const title = "Compare on(ReviewOrder.Done): targetless vs. transition vs. .reenter()"
const labels = { targetless: "Targetless", transition: "Transition out", reenter: "Re-enter" }
const snippets = {
  targetless: `on(ReviewOrder.Done)
  .update(Review, ({ event }) => ({
    lastCode: Option.some(event.value.approvalCode),
  }))`,
  transition: `on(ReviewOrder.Done, Accepted, ({ event }) => ({
  approvalCode: event.value.approvalCode,
}))`,
  reenter: `on(ReviewOrder.Done, Checking)
  .reenter()
  .update(Review, ({ event }) => ({
    lastCode: Option.some(event.value.approvalCode),
  }))`,
}

function decision(h: SiteView<string>, view: ReturnType<typeof viewActivityDone>) {
  const { last, lastAction, seq, previousSeq, checking, live } = view
  const status = (tone: string, summary: string, detail: string) =>
    h.div
      .class("ad-decision")
      .attrs({ role: "status", "data-tone": tone })
      .children(h.strong(summary), h.span(detail))
  if (last.outcome === "Stale")
    return status(
      "warn",
      "Stale · " + last.reason,
      "Seq " + seq + " unchanged · " + (live ? "live occurrence untouched" : "no Activity mounted"),
    )
  if (lastAction === "boot") return status("active", "ReviewOrder invoked", "Waiting for ReviewOrder.Done")
  const change = " · seq " + previousSeq + " → " + seq
  if (lastAction === "recheck")
    return status("ok", "Recheck" + change, "Re-entered Checking via Recheck → armed fresh ref")
  return status(
    "ok",
    "ReviewOrder.Done" + change,
    !checking
      ? "Exited Checking → entered Accepted"
      : live
        ? "Re-entered Checking → armed fresh ref"
        : "Cleared without re-entry",
  )
}

// Each mount owns three independent simulator histories. Hydration builds
// the same initial frame without putting executable charts in the document.
class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("ActivityDoneCursor")({}) {
  current = startActivityDone()
}
const Panel = Html.component({
  name: "ActivityDoneModes",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    cursor.current = stepActivityDone(cursor.current, command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor }) {
    const { mode } = cursor.current
    const view = viewActivityDone(cursor.current)
    const { live, retiredRef, approvalCode } = view
    const button = (id: string, label: string, enabled = true, pressed?: boolean) =>
      h.button
        .attrs({
          type: "button",
          "data-command": id,
          "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
        })
        .disabled(!enabled)
        .on("click", id)
        .children(label)
    const saved =
      mode === "transition"
        ? approvalCode === undefined
          ? "Absent"
          : JSON.stringify(approvalCode)
        : approvalCode === undefined
          ? "Option.none()"
          : "Option.some(" + JSON.stringify(approvalCode) + ")"
    const ref = (value: string) => h.span.class("ad-ref").attr("title", value).children(coordinates(value))
    return h.div
      .class("ad-panel")
      .attrs({ role: "group", "aria-label": title, "data-explorable": "activity-done-modes" })
      .children(
        h.div.class("ad-bar").children(
          h.div
            .class("ad-options")
            .attrs({ role: "group", "aria-label": "Done rule" })
            .children(modes.map((id) => button(id, labels[id], true, mode === id))),
        ),
        h.div
          .class("ad-actions")
          .children(
            button(
              "resolve",
              live ? 'Resolve current ("' + view.nextCode + '")' : "Resolve current",
              !!live,
            ),
            button("recheck", "Send Recheck", view.checking),
            button("replay", "Replay old ref", !!retiredRef),
            button("reset", "Reset"),
          ),
        h.div.class("ad-pair").children(
          h.div.class("ad-snapshot").children(
            h.div
              .class("ad-heading")
              .children(
                h.span.class("ad-label").children("Active path"),
                h.span.class("ad-seq").children("Snapshot #" + view.seq),
              ),
            h.div
              .class("ad-strip")
              .key(mode + "-" + view.seq)
              .children(
                h.strong
                  .class("ad-path")
                  .attr("data-tone", view.checking ? "active" : "ok")
                  .children(view.path),
                h.span
                  .class("ad-mount")
                  .attr("data-tone", live ? "active" : view.checking ? "ok" : "muted")
                  .children(
                    "ReviewOrder · " +
                      (live ? live.status : view.checking ? "Cleared · 0 mounted" : "Exited"),
                  ),
              ),
            h.dl.children(
              h.div(h.dt("Checking entries"), h.dd(String(view.entries))),
              h.div(h.dt(mode === "transition" ? "Accepted.approvalCode" : "Review.lastCode"), h.dd(saved)),
              h.div(h.dt("Live ref"), h.dd(live ? ref(live.ref) : "None")),
              h.div(h.dt("Retired ref"), h.dd(retiredRef ? ref(retiredRef) : "None")),
            ),
          ),
          h.div.class("ad-rule").children(
            h.span.class("ad-label").children("Active rule"),
            h.pre.attrs({ tabindex: "0", "aria-label": "Checking rules" }).children(
              h.code.class("ms-source").children(
                tokenizeTypeScript(snippets[mode]).map((line) =>
                  h.span
                    .class("ad-line")
                    .children(line.map(({ text, kind }) => h.span.attr("data-token", kind).children(text))),
                ),
                h.span.class("ad-shared").children("on(Recheck, Checking).reenter()"),
              ),
            ),
            decision(h, view),
          ),
        ),
      )
  },
})

export const activityDoneExplorable: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Targetless on(ReviewOrder.Done).update(...) stores the approval code on Review and clears the mounted Activity without re-entering (entries stays 1, mounted activities drops to 0, replaying the old ref returns Stale (NotArmed)). Transitioning out to Accepted exits Checking and stores approvalCode on Accepted (Stale (NotArmed) on replay). Adding .reenter() exits and re-enters Checking (entries increments to 2) and arms a fresh ReviewOrder with a new ref; replaying the retired ref returns Stale (Superseded) without changing seq, lastCode, or the live occurrence.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
