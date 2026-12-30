import { Exit, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { EpochRun, type Mode } from "./engine.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const modes = [
  ["single", "Single .batch"],
  ["guarded", "Guarded .batch epochs"],
  ["live", "Live .each window"],
  ["loop", "Unguarded .reenter()"],
] as const
const title = "Indexing queue and membership epochs"

function button(h: UI, command: string, label: string, disabled = false, pressed?: boolean) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
    })
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function roster(h: UI, run: EpochRun) {
  const members = run.snapshot.activities
  const { token, queue, width, state, guarded } = run.reading
  const live = run.mode === "live"
  const stranded = state === "Drained" && queue.length > 0
  const captured = queue.filter((k) => members.some((m) => m.key === k))
  return h.div.class("ep-stage").children(
    h.div
      .class("ep-line")
      .children(h.strong("JobQueue"), h.span(queue.length + " remaining · width " + width)),
    h.div.class("ep-queue").children(
      captured.length > 0 &&
        h.div
          .class("ep-window")
          .attrs({ role: "group", "aria-label": "Active keys" })
          .children(captured.map((k) => h.span(k))),
      queue
        .filter((k) => !captured.includes(k))
        .map((k) => h.span.attr("data-stranded", stranded ? "true" : undefined).children(k)),
      !queue.length && h.strong("Empty"),
    ),
    stranded &&
      h.div
        .class("ep-alert")
        .children("Drained with ", h.strong(queue.join(" · ")), " stranded in JobQueue.queue."),
    h.div
      .class("ep-line")
      .children(
        h.strong(live ? "Jobs · Live window" : "Jobs · Captured cohort"),
        token && h.span.attr("title", token).children("token [" + token.split(",").slice(-3).join(",")),
      ),
    state === "Drained"
      ? h.div.class("ep-note").children(live ? "No active window" : "No mounted cohort")
      : h.div.class("ep-cards").children(
          members.map((m) => {
            const settled = m.status === "Settled"
            return h.div
              .key(m.ref)
              .class("ep-member")
              .attrs({ "data-state": m.status, role: "group", "aria-label": "Job " + m.key })
              .children(
                h.div
                  .class("ep-head")
                  .children(
                    h.strong(m.key!),
                    h.span(m.status),
                    button(h, "Index:" + m.key, "Index " + m.key, settled),
                  ),
                h.div
                  .class("ep-meta")
                  .children(
                    h.span
                      .attr("title", m.ref)
                      .children("ref [" + [m.revision, m.microstep, m.ordinal].join(",") + "]"),
                    h.span("delivery.epoch " + m.delivery!.epoch),
                    h.span(
                      "Exit " + (m.exit ? (Exit.isSuccess(m.exit) ? "Success" : "Failure") : "Pending"),
                    ),
                  ),
                run.stale.some((old) => old.ref === m.ref) &&
                  button(h, "Stale:" + m.key, "Deliver stale " + m.key),
              )
          }),
        ),
    run.mode === "guarded" && h.div.class("ep-query").children("queue.length > 0 → " + (queue.length > 0)),
    live && guarded && h.div.class("ep-query").children("queue.length === 0 → " + (queue.length === 0)),
    token &&
      !live &&
      width !== run.epochs.at(-1)?.width &&
      h.div
        .class("ep-note")
        .children(
          run.mode === "single"
            ? "The new width cannot change this batch."
            : "The new width takes effect on the next reentry.",
        ),
    live &&
      token &&
      run.last.includes("Resize") &&
      h.div.class("ep-note").children("The window resized to " + width + " in this commit."),
  )
}

function history(h: UI, run: EpochRun) {
  const { queue, state, token } = run.reading
  return h.div.class("ep-history").children(
    run.mode === "live"
      ? [
          h.strong("Sliding window · No epoch seals"),
          h.details.children(
            h.summary("Signal history"),
            run.windowLog.map((line) => h.div(line)),
          ),
        ]
      : [
          h.div
            .class("ep-line")
            .children(
              h.strong("Epoch sizes"),
              h.span(run.epochs.map((epoch) => epoch.keys.length).join(" → ")),
            ),
          h.div.class("ep-ribbon").children(
            run.epochs.map((epoch, i) =>
              h.div.attr("data-open", epoch.token === token ? "true" : undefined).children(
                h.strong("Epoch " + (i + 1)),
                " [" + epoch.keys.join(", ") + "]",
                epoch.token === token ? " · Active" : " · Sealed",
                epoch.recoveries.map((note) => h.div(note)),
              ),
            ),
            state === "Drained" && h.div("Drained · " + queue.length + " left"),
          ),
        ],
  )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/MembershipEpochs")(
  {},
) {
  run = new EpochRun()
}
const Panel = Html.component({
  name: "MembershipEpochs",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    const mode: Mode | undefined = modes.find(([key]) => key === command)?.[0]
    if (mode && mode !== cursor.run.mode) cursor.run = new EpochRun(mode)
    else if (command === "Reset") cursor.run = new EpochRun(cursor.run.mode)
    else if (!mode) cursor.run.act(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { run } }) {
    const { state, width, guarded } = run.reading
    const stopped = !run.running.length
    return h.div
      .class("ep-lab")
      .attrs({
        role: "group",
        "aria-label": title,
        "data-mode": run.mode,
        "data-explorable": "membershipEpochs",
      })
      .children(
        h.div
          .class("ep-modes")
          .attrs({ role: "group", "aria-label": "Queue policy" })
          .children(modes.map(([key, label]) => button(h, key, label, false, key === run.mode))),
        h.div
          .class("ep-controls")
          .children(
            button(h, "Enqueue", "Enqueue " + run.nextKey),
            button(h, "Resize", "Resize → " + (width === 2 ? 1 : 2), stopped),
            button(h, "Crash", "Crash & Recover", stopped),
            run.mode === "live" &&
              button(h, "Guard", "Guard Settled · " + (guarded ? "On" : "Off"), stopped, guarded),
            button(h, "Reset", "Reset"),
          ),
        h.div
          .class("ep-status")
          .attrs({ role: "status", "aria-atomic": "true" })
          .children(
            h.div
              .class("ep-line")
              .children(
                h.strong(state),
                h.span("Snapshot #" + run.snapshot.seq),
                h.span("ownerEpoch " + run.ownerEpoch),
              ),
            h.div
              .class(run.last.includes("Rolled back") ? "ep-alert" : "ep-trace")
              .children(run.last.join(" → ")),
          ),
        roster(h, run),
        history(h, run),
      )
  },
})

export const epochLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "Finish A and B. A single batch leaves C waiting. Guarded reentry opens a fresh batch with C. A live window can cancel work when it shrinks.",
  render: (h, key) => Panel(h, { key, props: {} }),
}
