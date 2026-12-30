import { Cause, Deferred, Effect, Queue, Schema, Stream } from "effect"
import { Command, Component } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { Explorable } from "../../contracts.js"
import { breakIdentifier } from "../../components/Html.js"
import { button, type UI } from "../scopedInstrument.js"
import { inspect, presets } from "./bench.js"
import { modes, runWall, type Reading } from "./wall.js"
import { styles } from "./styles.js"

function published(h: UI, current: string, frames: readonly string[], live = false) {
  return h.div.class("dp-head").children(
    h.div.children(h.span("Published head"), h.strong(current)),
    h.div.children(
      h.span(live ? "Subscriber frames (changes)" : "Subscriber frames"),
      h.div.class("dp-frames").children(
        frames.flatMap((value, i) => [i > 0 && h.span("→"), h.b(value)]),
        !live && h.span.class("dp-zero").children("0 transient frames"),
      ),
    ),
  )
}
function bar(h: UI, title: string, enabled = true) {
  return h.div
    .class("dp-bar")
    .children(h.h3(title), button(h, "send", "Send Drain", enabled), button(h, "reset", "Reset"))
}
function choices(h: UI, options: readonly string[], current: string) {
  return h.div
    .class("dp-choices")
    .attrs({ role: "group", "aria-label": "Scenario" })
    .children(options.map((option) => button(h, option, option, true, current === option)))
}

class Replay extends Schema.Class<Replay, { readonly brand: unique symbol }>("DrainReplay")({
  preset: Schema.Literals(presets),
  always: Schema.Boolean,
  sent: Schema.Boolean,
}) {
  run = inspect(this.preset, this.always, this.sent)
  get last() {
    return this.sent ? this.run.rounds.length + (this.run.ignored ? 2 : 1) : 0
  }
}
const title = "The Drain Bench"
const Bench = Html.component({
  name: "DrainBench",
  props: Schema.Struct({}),
  message: Schema.String,
  restore: false,
  model: Schema.Struct({ replay: Replay, at: Schema.Int }),
}).make({
  init: () => ({ replay: new Replay({ preset: presets[0], always: true, sent: false }), at: 0 }),
  update({ model }, action) {
    const { replay, at } = model
    if (action === "prev" || action === "next" || action.startsWith("at-")) {
      return {
        replay,
        at: Math.max(
          0,
          Math.min(
            replay.last,
            action === "prev" ? at - 1 : action === "next" ? at + 1 : Number(action.slice(3)),
          ),
        ),
      }
    }
    const preset = presets.find((p) => p === action)
    const next = new Replay({
      preset: preset ?? replay.preset,
      always: action === "toggle" ? !replay.always : preset ? true : replay.always,
      sent: action === "send" || (action === "toggle" && replay.sent),
    })
    return { replay: next, at: next.last }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { replay, at }) {
    const { preset, always, run, last } = replay
    const row = run.rounds[at - 1]
    const end = at === last && replay.sent
    const final = end && run.final
    const skipped = !end && !row && at > 0
    const abort = end && run.abort
    const queue = row?.queue ?? []
    const active = row?.active ?? (skipped || final ? run.rounds.at(-1)!.active : activeName(run.initial))
    const lane = row?.trigger === "always" ? "always" : row?.popped || skipped ? "FIFO queue" : ""
    const stops = [
      ["Before", activeName(run.initial)],
      ...run.rounds.map((r) => ["Round " + r.index, r.trigger]),
      ...(run.ignored ? [["Skipped", run.ignored]] : []),
      ...(run.abort
        ? [["Abort at " + (run.abort.limit + 1), "always"]]
        : run.final
          ? [["Commit", activeName(run.final)]]
          : []),
    ]
    return h.section
      .class("dp-lab")
      .attrs({ "data-explorable": "drain-bench", "aria-label": title })
      .children(
        bar(h, title),
        h.div.class("dp-settings").children(
          choices(h, presets, preset),
          preset === presets[0] &&
            h.div.class("dp-rule").children(
              h.code("FirstHop: ", h.wbr, "always(SecondHop)"),
              h.button
                .attrs({
                  type: "button",
                  role: "switch",
                  "aria-label": "always(SecondHop)",
                  "aria-checked": always ? "true" : "false",
                  "data-command": "toggle",
                })
                .on("click", "toggle")
                .children(always ? "On" : "Off"),
            ),
        ),
        h.div.class("dp-body").children(
          published(h, final || run.initial, final ? [run.initial, final] : [run.initial]),
          h.div.class("dp-fold").children(
            h.div
              .class("dp-bar")
              .children(
                h.strong("Inside the fold"),
                replay.sent && button(h, "prev", "Prev", at > 0),
                replay.sent && button(h, "next", "Next", at < last),
              ),
            replay.sent &&
              h.div
                .class("dp-stops")
                .attrs({ role: "group", "aria-label": "Scrub rounds" })
                .children(
                  stops.map(([label, trigger], i) =>
                    h.button
                      .key("at-" + i)
                      .attrs({
                        type: "button",
                        "data-command": "at-" + i,
                        "aria-pressed": i === at ? "true" : "false",
                      })
                      .on("click", "at-" + i)
                      .children(
                        h.span(label),
                        h.b(breakIdentifier(h, trigger!, true)),
                        run.rounds[i - 1] &&
                          h.small(
                            breakIdentifier(
                              h,
                              "[" +
                                run.rounds[i - 1]!.queue.map((q) =>
                                  q.replace("State.done(FirstHop)", "FirstHop.Done"),
                                ).join(", ") +
                                "]",
                              true,
                            ),
                          ),
                      ),
                  ),
                ),
            h.div.attrs({ role: "status", "aria-atomic": "true" }).children(
              h.span
                .class("ms-sr-only")
                .children("Published head " + (final || run.initial) + ". " + stops[at]![0] + ". "),
              abort
                ? h.div
                    .class("dp-abort")
                    .children(
                      h.strong(breakIdentifier(h, abort.law, true)),
                      h.code(
                        abort.chart +
                          " · limit: " +
                          abort.limit +
                          " · trigger: " +
                          JSON.stringify(abort.trigger) +
                          (abort.trigger === "" ? " (eventless)" : "") +
                          " · committed: false",
                      ),
                      h.span("Motive throws away the scratchpad."),
                    )
                : h.div.class("dp-details").children(
                    h.div.children(
                      h.span("Scratchpad active state"),
                      h.b(breakIdentifier(h, active, true)),
                      row && h.small("transient"),
                    ),
                    h.div.children(
                      h.span("Drain priority"),
                      h.div
                        .class("dp-priority")
                        .children(
                          ["always", ".each reconcile", "FIFO queue"].map((l) =>
                            h.b
                              .attr("data-active", String(l === lane))
                              .children(
                                h.span.attr("aria-hidden", "true").children(l === lane ? "▶" : "○"),
                                l,
                              ),
                          ),
                        ),
                    ),
                    h.div.children(
                      h.span("Internal FIFO queue"),
                      h.div.class("dp-queue").children(
                        "[",
                        queue.map((q) => h.b(breakIdentifier(h, q, true))),
                        "]",
                      ),
                      h.small(
                        skipped
                          ? run.ignored + " skipped"
                          : row?.popped
                            ? row.popped + " popped"
                            : queue.length
                              ? lane === "always"
                                ? "Waiting"
                                : "Queued"
                              : final
                                ? "Commit at rest"
                                : "Empty",
                      ),
                    ),
                  ),
            ),
          ),
        ),
      )
  },
})
function activeName(frame: string) {
  return frame.split(" ")[0]!
}
export const bench: Explorable = {
  _tag: "Explorable",
  title,
  outcome: "Every observer jumps directly from Ready #1 to Settled #2.",
  render: (h, key) => Bench(h, { key, props: {} }),
}
export const jump: Explorable = {
  _tag: "Explorable",
  title: "Eventless cycle",
  outcome: "Abort at 257",
  render: (h, key) =>
    h.button
      .key(key)
      .class("dp-jump")
      .attr("type", "button")
      .on("click", () => {
        const control = document.querySelector<HTMLButtonElement>(
          '[data-explorable="drain-bench"] [data-command="Eventless cycle"]',
        )
        control?.click()
        control?.focus({ preventScroll: true })
        control?.closest("section")?.scrollIntoView({ block: "start" })
        return undefined
      })
      .children("Load Eventless cycle in Drain Bench ↑"),
}

class Session extends Schema.Class<Session, { readonly brand: unique symbol }>("CommitWallSession")({
  mode: Schema.Literals(modes),
}) {
  readonly retry = Deferred.makeUnsafe<void>()
  reading?: Reading
  error?: string
}
class Run extends Command.Service<Run>()("motive-site/CommitWall", {
  args: { session: Session, send: Schema.Boolean },
  success: Schema.String,
  mode: "switch",
  stream: true,
}) {}
const live = Run.toLayer(({ session, send }) =>
  !send
    ? Stream.empty
    : Stream.callback<string>((queue) =>
        runWall(
          session.mode,
          (reading) => {
            session.reading = reading
            Queue.offerUnsafe(queue, "update")
          },
          Deferred.await(session.retry),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              if (!Cause.hasInterruptsOnly(cause)) {
                session.error = Cause.pretty(cause)
                Queue.offerUnsafe(queue, "update")
              }
            }),
          ),
          Effect.andThen(Queue.end(queue)),
        ),
      ),
)
const wallTitle = "The Commit Wall"
const Wall = Component.provide(
  Html.component({
    name: "CommitWall",
    props: Schema.Struct({}),
    message: Schema.String,
    restore: false,
    model: Schema.Struct({ session: Session, busy: Schema.Boolean, revision: Schema.Int }),
  }).make({
    init: () => ({ session: new Session({ mode: modes[0] }), busy: false, revision: 0 }),
    update($, action) {
      if (action === "update") return { ...$.model, busy: false, revision: $.model.revision + 1 }
      if (action === "retry") {
        Deferred.doneUnsafe($.model.session.retry, Effect.void)
        return { ...$.model, busy: true }
      }
      const session = new Session({ mode: modes.find((m) => m === action) ?? $.model.session.mode })
      const send = action === "send"
      return $.set({ session, busy: send, revision: 0 }).run(Run.make({ session, send }))
    },
    view(h, { session: { mode, reading, error }, busy }) {
      const attempts = reading?.attempts ?? []
      const failed = attempts.at(-1)?.status === 503
      const fault = reading?.fault
      const retry = attempts[1]
      return h.section
        .class("dp-lab")
        .attrs({ "data-explorable": "commit-wall", "aria-label": wallTitle })
        .children(
          bar(h, wallTitle, !busy && !failed),
          choices(h, modes, mode),
          error
            ? h.div.attr("role", "alert").children(error)
            : h.div.attrs({ role: "status", "aria-atomic": "true" }).children(
                published(h, reading?.published ?? "Ready #1", reading?.frames ?? ["Ready #1"], true),
                h.div.class("dp-wall").children(
                  h.div
                    .attr("data-failed", String(!!fault))
                    .children(
                      h.strong("Fold (rollbackable)"),
                      h.b(
                        fault
                          ? ["× ", ...breakIdentifier(h, fault, true)]
                          : reading
                            ? "Commit at rest"
                            : "Ready",
                      ),
                      h.span("Caller outcome"),
                      h.code(
                        reading ? breakIdentifier(h, reading.caller, true) : busy ? "Drain" : "Waiting",
                      ),
                    ),
                  h.div.class("dp-divider").children(h.span("Commit wall")),
                  h.div.attrs({ "data-failed": String(failed), "data-inactive": String(!!fault) }).children(
                    h.strong("Enactment"),
                    h.b(fault ? "No plan enacted" : "PipelineSettled"),
                    h.span("Emit handler attempts"),
                    !attempts.length && h.code(fault ? "0 · PipelineSettled not emitted" : "0"),
                    attempts.map((a, i) =>
                      h.code
                        .attr("data-failed", String(a.status === 503))
                        .children(
                          a.status === 503 ? "× " : "✓ ",
                          "Attempt " +
                            (i + 1) +
                            " · " +
                            a.redelivery +
                            " · " +
                            (a.status === 503 ? "HTTP 503" : "delivered"),
                        ),
                    ),
                  ),
                ),
                reading &&
                  h.div
                    .class("dp-recovery")
                    .children(
                      h.strong(fault ? "Recovery path" : failed ? "Delivery pending" : "Outcome"),
                      fault
                        ? "Fix the cycle and resend"
                        : failed
                          ? "Settled #2 stands"
                          : retry
                            ? "Delivered on attempt 2 with " +
                              (retry.key === attempts[0]!.key ? "the same" : "a different") +
                              " idempotencyKey"
                            : "No recovery needed",
                      failed && button(h, "retry", "Retry delivery", !busy),
                    ),
              ),
        )
    },
  }),
  live,
)
export const wall: Explorable = {
  _tag: "Explorable",
  title: wallTitle,
  outcome: "Retry the failed emit while the published head stays at Settled #2.",
  render: (h, key) => Wall(h, { key, props: {} }),
}
