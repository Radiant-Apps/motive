import { DateTime, Effect } from "effect"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { currentRight, operate, origin, start, timeline, type Clock, type Interval } from "./clock.js"
import { styles } from "./styles.js"

function draw(clock: Clock): Draw {
  const { sim, failure } = clock
  const service = clock.preset === "ServiceWindow"
  const base = service ? origin : 0
  const now = DateTime.toEpochMillis(sim.now)
  const elapsed = now - base
  const compare = service ? clock.comparison : undefined
  const right = service && currentRight(clock.sim)
  const live = timeline(sim)
  const runs = compare ? [sim, compare.fork, compare.recovered] : [sim]
  const pending = runs.some((run) => run.snapshot.timers.length > 0)
  const horizon = Math.max(
    now,
    ...live.bars.map((bar) => bar.member.deadline!),
    ...(compare?.fork.snapshot.timers.map((t) => t.deadline!) ?? []),
  )
  const span = service ? Math.max(1, Math.ceil((horizon - base) / 10000)) * 10000 : 400
  const offset = (ms: number) => (service ? "+" + ms / 1000 + "s" : "+" + ms + "ms")
  const scale = (duration: number) => (100 * duration) / span + "%"
  const position = (at: number) => scale(at - base)
  const count = service ? 10 : 4
  const ticks = Array.from({ length: count + 1 }, (_, i) => (span * i) / count)

  function ruler(h: UI) {
    return h.div
      .class("vt-axis")
      .attr("aria-hidden", "true")
      .children(ticks.map((tick) => h.span.style({ left: scale(tick) }).children(offset(tick))))
  }

  function lane(h: UI, bar: Interval, ghost = false) {
    const { member, name, end } = bar
    const due = member.deadline!
    const early = !ghost && end && end.time < due
    const remaining = service ? ((due - now) / 1000).toFixed(1) + "s" : due - now + "ms"
    const status = ghost
      ? "Superseded"
      : end
        ? (service && !early ? "Expired" : "Fired") + " #" + end.seq
        : remaining + " left"
    const until = !ghost && end ? end.time : due
    return h.div
      .class("vt-lane")
      .attrs({ "data-timer": name, "data-phase": ghost ? "old" : end ? "past" : "live" })
      .children(
        h.div
          .class("vt-label")
          .children(
            h.strong(name),
            h.span
              .attr("title", member.ref)
              .children(
                "mount #" +
                  member.mount +
                  " · ref …" +
                  [member.revision, member.microstep, member.ordinal].join(","),
              ),
          ),
        h.div
          .class("vt-track")
          .attr("aria-hidden", "true")
          .children(
            ticks.map((tick) =>
              h.span
                .class("vt-tick")
                .style({ left: scale(tick) })
                .children(),
            ),
            (!early || until > bar.start) &&
              h.span
                .class("vt-bar")
                .style({ left: position(bar.start), width: scale(until - bar.start) })
                .children(),
            early && [
              h.span
                .class("vt-remainder")
                .style({ left: position(until), width: scale(due - until) })
                .children(),
              h.span
                .class("vt-fired")
                .style({ left: position(until) })
                .children(),
            ],
          ),
        h.div
          .class("vt-due")
          .children(
            h.strong(status),
            h.span((end && !ghost ? "at " : "due ") + offset(until - base)),
            early && h.span("was due " + offset(due - base)),
          ),
      )
  }

  function branch(
    h: UI,
    title: string,
    run: NonNullable<typeof compare>["fork"],
    seed?: NonNullable<typeof compare>["seed"],
  ) {
    const last = run.trace.at(-1)
    return h.div.class("vt-branch").children(
      h.div
        .class("vt-line")
        .children(
          h.strong(title),
          h.span(last ? last.op + " · " + last.outcome + " · #" + run.snapshot.seq : "trace: []"),
        ),
      ruler(h),
      timeline(run, seed)
        .bars.filter((bar) => !bar.end?.superseded)
        .map((bar) => lane(h, bar)),
    )
  }

  return (h) =>
    h.div.class("vt-panel").children(
      h.div
        .class("vt-line", "vt-presets")
        .children(
          h.div
            .class("vt-group")
            .children(
              button(h, "window", "ServiceWindow", { pressed: service }),
              button(h, "heartbeat", "Heartbeat", { pressed: !service }),
            ),
          button(h, "reset", "Reset"),
        ),
      h.div
        .class("vt-line", "vt-clock")
        .attr("role", "status")
        .children(
          h.div.children(h.strong(offset(elapsed)), h.span(DateTime.formatIso(sim.now))),
          h.div.children(
            h.strong("seq #" + sim.snapshot.seq),
            h.span(
              service
                ? sim.snapshot.configuration
                    .filter((path) => path.includes("."))
                    .map((path) => path.split(".").at(-1))
                    .join(" / ")
                : sim.snapshot.program.nodes[0]!.tag,
            ),
          ),
        ),
      h.div.class("vt-actions").children(
        service
          ? [
              button(h, "one", "+1s"),
              button(h, "four", "+4s", { active: !compare && elapsed === 0 && sim.snapshot.seq === 1 }),
              button(h, "until", "To 09:00:05", { disabled: elapsed >= 5000 }),
              elapsed > 2000 && button(h, "reverse", "Reverse to 09:00:02"),
            ]
          : [
              h.div
                .class("vt-group")
                .children(
                  button(h, "regular", "100 ms", { pressed: clock.duration === 100 }),
                  button(h, "immediate", "0 ms", { pressed: clock.duration === 0 }),
                ),
              button(h, "pulse", clock.duration === 100 ? "Advance to +310ms" : "Advance 0 ms", {
                active: true,
                disabled: elapsed === 310,
              }),
            ],
      ),
      failure &&
        h.div
          .class("vt-failure")
          .attr("role", "alert")
          .children(
            h.strong(failure + (failure === "CascadeLimitExceeded" ? " (limit: 256)" : "")),
            h.span("trace unchanged · seq unchanged"),
          ),
      h.div
        .class("vt-chart")
        .style({ "--now": position(now) })
        .children(
          ruler(h),
          live.bars.filter((bar) => !bar.end?.superseded).map((bar) => lane(h, bar)),
          service &&
            h.div
              .class("vt-actions")
              .children(
                button(h, "restart", "Restart Right", { disabled: !right }),
                button(h, "fire", "Fire Right now", { disabled: !right }),
              ),
          service &&
            clock.old &&
            h.div.class("vt-retired").children(
              lane(
                h,
                live.bars.find((bar) => bar.member.ref === clock.old)!,
                true,
              ),
              button(h, "old", "Fire old ref"),
            ),
          service &&
            h.div.class("vt-actions", "vt-compare").children(
              h.button
                .attrs({
                  type: "button",
                  "data-command": "compare",
                  "data-active": !compare && pending && elapsed === 4000 ? "true" : undefined,
                  "aria-expanded": compare ? "true" : "false",
                })
                .disabled(!compare && sim.snapshot.timers.length === 0)
                .on("click", "compare")
                .children("Compare crash() vs. fromSnapshot"),
              compare && button(h, "all", "Advance all +1s", { active: pending }),
            ),
          compare && [
            branch(h, "sim.crash()", compare.recovered),
            branch(h, "Simulator.fromSnapshot", compare.fork, compare.seed),
          ],
        ),
      h.div
        .class("vt-trace")
        .attr("role", "log")
        .attr("aria-label", "Simulator trace")
        .children(
          sim.trace.map((row, i) =>
            h.div
              .key(String(i))
              .children(
                h.span(row.op),
                h.strong(row.outcome + (row.reason ? " · " + row.reason : "")),
                h.span.children(offset(row.from - base), " ", h.b("→"), " ", offset(row.to - base)),
                row.step && h.span((live.fired.get(row) ?? "") + " #" + row.step.snapshot.seq),
              ),
          ),
        ),
    )
}

export const clockLab = commandPanel(
  "virtual-clock",
  "Virtual clock",
  "Advance four seconds, then compare a crash with a fork. Switch to Heartbeat to see three firings in a single advance.",
  Effect.sync(() => {
    let clock: Clock = start()
    return (action) =>
      Effect.sync(() => {
        clock = operate(clock, action)
        return draw(clock)
      })
  }),
  { prefix: "vt", styles, loading: "Starting ServiceWindow…", resettable: false },
)
