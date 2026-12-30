import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { ResetDomain, Switchboard, type Side } from "./models.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const sides = ["Left", "Right"] as const

function button(h: UI, command: string, label: string, enabled = true, description?: string) {
  return h.button
    .attrs({ type: "button", "data-command": command, "aria-label": description })
    .disabled(!enabled)
    .on("click", command)
    .children(label)
}

function path(h: UI, value: string) {
  return h.code.children(value.split(".").flatMap((part, i) => (i ? [".", h.wbr, part] : [part])))
}

function generation(h: UI, timer: NonNullable<ReturnType<Switchboard["read"]>["timer"]>) {
  return h.code
    .attr("title", timer.ref)
    .children([timer.revision, timer.microstep, timer.ordinal].join("."))
}

function field(h: UI, label: string, value: View.Content<string>) {
  return h.div.class("rp-field").children(h.span(label), value)
}

function lab<S extends Switchboard | ResetDomain>(
  id: string,
  title: string,
  outcome: string,
  start: () => S,
  draw: (h: UI, run: S) => View.Content<string>[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "/Cursor")({}) {
    run = start()
  }
  const Panel = Html.component({
    name: id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      if (command === "reset") cursor.run = start()
      else cursor.run.dispatch(command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "placement-switchboard" ? [HtmlHead.style(styles)] : []),
    view(h, { cursor: { run } }) {
      return h.section
        .class("rp-lab")
        .attrs({ "data-explorable": id, "aria-label": title })
        .children(
          h.div
            .class("rp-bar")
            .children(h.strong(title), h.code("#" + run.sim.snapshot.seq), button(h, "reset", "Reset")),
          ...draw(h, run),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function receipt(h: UI, run: Switchboard) {
  const status = run.tone === "rejected" ? "Rejected" : run.tone === "stale" ? "Stale no-op" : "No commit"
  const scope =
    run.changed.length === 2
      ? "Both sides changed"
      : run.changed.length
        ? run.changed[0] + " only"
        : run.expression === undefined
          ? "Both counters at zero"
          : status + " · still #" + run.sim.snapshot.seq
  return h.div
    .class("rp-receipt")
    .attrs({ role: "status", "aria-atomic": "true", "data-tone": run.tone })
    .children(
      h.div.class("rp-pair").children(h.strong(run.outcome), h.span(scope)),
      path(h, run.expression ?? "Effect.runSync(simulation)"),
      run.detail && path(h, run.detail),
    )
}

export const switchboardLab = lab(
  "placement-switchboard",
  "Event addresses",
  "Left/Ping increments the left counter. Global/Ping increments both counters in one step.",
  () => new Switchboard(),
  (h, run) => [
    h.div.class("rp-actions rp-events").children(
      run.addresses.map((address) => button(h, address.split("/")[0]!.toLowerCase(), "Send " + address)),
      button(h, "bare-ping", "Probe bare Ping"),
    ),
    h.div.class("rp-columns").children(
      sides.map((side) => {
        const { path: active, count } = run.read(side)
        const changed = run.changed.includes(side)
        return h.div
          .class("rp-lane")
          .attrs({ "data-side": side, "data-changed": changed ? "" : undefined })
          .children(
            h.strong.children(path(h, active)),
            h.div.class("rp-pair").children(h.code("count: " + count), changed && h.b("Changed")),
          )
      }),
    ),
    receipt(h, run),
  ],
)

function reminder(h: UI, run: Switchboard, side: Side) {
  const { path: active, timer, original, timerPath } = run.read(side)
  return h.div
    .class("rp-lane")
    .attrs({
      "data-side": side,
      "data-changed": run.changed.includes(side) ? "" : undefined,
      "data-armed": timer ? "" : undefined,
    })
    .children(
      h.strong.children(path(h, active)),
      h.div
        .class("rp-mount")
        .children(
          path(h, timerPath),
          timer
            ? h.strong("Armed · due " + (timer.deadline! / 1000).toFixed(1) + " s")
            : h.span("Inactive"),
          field(h, "Ref", timer ? generation(h, timer) : h.code("none")),
          field(h, "Original", generation(h, original)),
        ),
      button(h, "fire-" + side.toLowerCase(), "Fire " + side, true, "Fire " + timerPath),
    )
}

function fullRef(h: UI, ref: string) {
  return h.code.children(ref.split(/(?<=[,.:/]|%2F)/u).flatMap((part, i) => (i ? [h.wbr, part] : [part])))
}

export const timerLab = lab(
  "placement-timers",
  "Timer occurrences",
  "Left/Ping replaced the original Left reminder. Replaying its old ref leaves both timers armed.",
  () => {
    const run = new Switchboard()
    run.dispatch("left")
    return run
  },
  (h, run) => [
    h.div.class("rp-columns").children(sides.map((side) => reminder(h, run, side))),
    h.div
      .class("rp-actions")
      .children(
        button(h, "bare-timer", "Probe bare Reminder"),
        button(h, "replay", "Replay original Left ref"),
      ),
    receipt(h, run),
    h.details.class("rp-refs").children(
      h.summary("Full timer refs"),
      sides.map((side) => {
        const { timer, original } = run.read(side)
        return h.div.children(
          h.strong(side),
          timer ? fullRef(h, timer.ref) : h.span("Inactive"),
          timer?.ref !== original.ref && [h.span("Original"), fullRef(h, original.ref)],
        )
      }),
    ),
  ],
)

export const resetDomainLab = lab(
  "placement-domain",
  "Desk › Reviewing",
  "Left/Reopen exits Reviewing.Right.Approved. Left/Reset and Left/ResetFromRoot preserve it.",
  () => new ResetDomain(),
  (h, run) => {
    const { address, rule, source, domain, exits, entries, crossed } = run.transition
    const right = run.read("Right")
    return [
      h.div.class("rp-columns").children(
        sides.map((side) => {
          const { path: active, timer } = run.read(side)
          const entered = entries.includes(active)
          return h.div
            .class("rp-lane")
            .attrs({
              "data-side": side,
              "data-changed": entered ? "" : undefined,
              "data-sibling": side === "Right" && crossed ? "" : undefined,
            })
            .children(
              h.strong.children(path(h, active)),
              h.b(
                side === "Right" && crossed
                  ? "Sibling reset"
                  : !entered
                    ? "Preserved"
                    : exits.includes(active)
                      ? "Re-entered"
                      : "Entered",
              ),
              timer && field(h, "Reminder ref", generation(h, timer)),
            )
        }),
      ),
      h.div
        .class("rp-actions rp-rules")
        .children(
          button(h, "reset-leaf", "Left/Reset"),
          button(h, "reopen", "Left/Reopen"),
          button(h, "reset-root", "Left/ResetFromRoot"),
          button(h, "approve", "Approve Right", !!right.timer),
        ),
      h.div
        .class("rp-receipt")
        .attrs({ role: "status", "aria-atomic": "true", "data-crossed": crossed ? "" : undefined })
        .children(
          h.div.class("rp-pair").children(h.code(address), h.strong("Transition domain · " + domain)),
          field(h, "Selected rule on", path(h, source)),
          h.code(rule),
          crossed && h.b("Reviewing is parallel. The nearest enclosing compound is Desk."),
          h.div.class("rp-trace").children(
            (
              [
                ["Exited", exits],
                ["Entered", entries],
              ] as const
            ).map(([heading, paths]) =>
              h.div.children(
                h.strong(heading),
                paths.map((value) =>
                  h.div
                    .attr("data-sibling", crossed && value.includes(".Right") ? "" : undefined)
                    .children(path(h, value)),
                ),
              ),
            ),
          ),
        ),
    ]
  },
)
