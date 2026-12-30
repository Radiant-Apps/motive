import { DateTime, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { Bench, probe, probes, type Reading } from "./model.js"
import { styles } from "./styles.js"

type UI = SiteView<string>
const ms = (n: number) => n + " ms"
const output = ({ call }: Reading) =>
  typeof call.output === "number" ? "+" + ms(call.output) : DateTime.formatIso(call.output)
const eventTag = Schema.Struct({ _tag: Schema.String })

function trace(bench: Bench) {
  return bench.run.trace.map(({ op, step, event, reason, outcome, to }) => {
    if (reason) return outcome + " · " + reason + " · seq unchanged"
    const action =
      op === "make"
        ? "Start"
        : Schema.is(eventTag)(event)
          ? event._tag
          : step
            ? bench.site.tag + ".Done"
            : "Advance"
    return action + " · " + ms(to) + (step ? " · seq " + step.snapshot.seq : "")
  })
}

function ruler(h: UI, bench: Bench, row: Reading) {
  const previous = bench.comparison?.before
  const end = Math.max(4000, bench.now, row.deadline, previous?.deadline ?? 0)
  const pos = (time: number) => ({ "--at": (time / end) * 100 + "%" })
  return h.div
    .class("ti-ruler")
    .attr("aria-hidden", "true")
    .children(
      h.div
        .class("ti-axis")
        .children(
          h.span.class("ti-elapsed").style(pos(bench.now)).children(),
          h.span.class("ti-now").style(pos(bench.now)).children(),
          previous && h.span.class("ti-old").style(pos(previous.deadline)).children(),
          h.span.class("ti-pin").style(pos(row.deadline)).children(),
        ),
      h.div
        .class("ti-ticks")
        .children([0, 0.25, 0.5, 0.75, 1].map((t) => h.span(String(Math.round(t * end))))),
      h.div
        .class("ti-key")
        .children(
          h.span("Now " + ms(bench.now)),
          h.span((bench.spent ? "Deadline " : "Due ") + ms(row.deadline)),
          previous && h.span("Retired ", h.s(ms(previous.deadline))),
        ),
    )
}

function ledger(h: UI, { before, after }: NonNullable<Bench["comparison"]>) {
  const line = (label: string, read: (r: Reading) => string) =>
    h.div
      .attr("data-changed", String(read(before) !== read(after)))
      .children(
        h.dt(label),
        h.dd(h.span.class("ms-sr-only").children("Before "), read(before)),
        h.dd(h.span.class("ms-sr-only").children("After "), read(after)),
      )
  return h.div.class("ti-ledger").children(
    h.div.children(h.strong("Restart"), h.strong("Before"), h.strong("After")),
    h.dl(
      line("Current state", (r) => ms(r.current)),
      line("Captured input", (r) => ms(r.captured)),
      line("Binding output", output),
      line("Deadline", (r) => ms(r.deadline)),
      line("Timer ref", (r) => "gen " + r.generation),
      line("Step", (r) => "seq " + r.seq),
    ),
  )
}

class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("TimerInputCursor")({}) {
  bench = new Bench()
}

const title = "Capture and restart a timer"
const Capture = Html.component({
  name: "TimerInputCapture",
  props: Schema.Struct({}),
  model: Schema.Struct({ cursor: Cursor, revision: Schema.Int }),
  message: Schema.String,
  restore: false,
}).make({
  init: () => ({ cursor: new Cursor(), revision: 0 }),
  update: ({ model: { cursor, revision } }, command) => {
    if (command === "relative" || command === "absolute") {
      if (cursor.bench.mode !== command) cursor.bench = new Bench(command)
    } else if (command === "reset") cursor.bench = new Bench(cursor.bench.mode)
    else cursor.bench.dispatch(command)
    return { cursor, revision: revision + 1 }
  },
  head: () => [HtmlHead.style(styles)],
  view(h, { cursor: { bench } }) {
    const { mode, site, spent, comparison, now, run } = bench
    const row = bench.read() ?? spent!
    const absolute = mode === "absolute"
    const drift = row.current !== row.captured
    const remaining = row.deadline - now
    const history = trace(bench)
    const button = (command: string, label: string, disabled = !!spent, selected?: boolean) =>
      h.button
        .key(command)
        .attrs({
          type: "button",
          "data-command": command,
          "aria-pressed": selected === undefined ? undefined : selected ? "true" : "false",
        })
        .disabled(disabled)
        .on("click", command)
        .children(label)
    const metric = (name: string, value: string, detail: string, changed = false) =>
      h.div
        .attr("data-drift", String(changed))
        .children(
          h.dt(name),
          h.dd(
            name === "Binding output" && absolute
              ? [h.span(value.slice(0, 10)), h.span(value.slice(10))]
              : value,
          ),
          h.small(detail),
        )
    return h.div
      .class("ti-lab")
      .attrs({ "data-explorable": "timer-inputs", role: "group", "aria-label": title })
      .children(
        h.div
          .class("ti-head")
          .children(
            h.div
              .class("ti-modes")
              .children(
                button("relative", "Timer.relative", false, !absolute),
                button("absolute", "Timer.absolute", false, absolute),
              ),
            h.div
              .class("ti-clock")
              .children(
                h.strong(run.snapshot.configuration.at(-1)!),
                h.code(ms(now) + " · seq " + run.snapshot.seq),
              ),
            button("reset", "Reset", false),
          ),
        h.div.class("ti-evidence").children(
          spent && h.strong.class("ti-outcome").children(site.tag + ".Done → Expired · Last armed values"),
          h.dl
            .class("ti-strip")
            .attr("data-clock", mode)
            .children(
              metric(
                "Current state",
                ms(row.current),
                drift ? "Differs from armed input" : absolute ? "Waiting.cutoffAt" : "Waiting.milliseconds",
                drift,
              ),
              metric("Captured timer input", ms(row.captured), "Captured at seq " + row.call.seq),
              metric("Binding output", output(row), row.calls + (row.calls === 1 ? " call" : " calls")),
              metric(
                "Committed deadline",
                ms(row.deadline),
                spent ? "Spent" : remaining <= 0 ? "Due now" : ms(remaining) + " left",
              ),
            ),
          ruler(h, bench, row),
          h.div
            .class("ti-equation")
            .children(
              h.code(site.tag + " · gen " + row.generation),
              h.span("Armed at " + ms(row.call.receivedAt)),
              h.code(
                absolute
                  ? "UTC cutoff · " + ms(row.deadline)
                  : row.call.receivedAt + " + " + row.captured + " = " + ms(row.deadline),
              ),
            ),
        ),
        h.div.class("ti-controls").children(
          h.div.class("ti-presets").children(
            h.strong(absolute ? "UTC from epoch" : "Change delay"),
            (absolute
              ? now > 400
                ? [400, 1200, 2400, 3600]
                : [1200, 2400, 3600]
              : [600, 1200, 2400, 3600]
            ).map((n) => button("preset:" + n, (absolute ? "+" : "") + ms(n), !!spent, row.current === n)),
          ),
          h.div.class("ti-editor").children(
            h.label(
              absolute ? "Cutoff (ms)" : "Delay (ms)",
              h.input
                .attrs({
                  type: "number",
                  min: "1",
                  max: "86400000",
                  step: "1",
                  "aria-invalid": bench.valid ? "false" : "true",
                })
                .disabled(!!spent)
                .value(bench.draft)
                .on("input", ({ value }) => "draft:" + value),
            ),
            button(
              "change",
              absolute ? "Apply ChangeCutoff" : "Apply ChangeDelay",
              !!spent || !bench.valid,
            ),
            button("both", "Change + restart", !!spent || !bench.valid),
          ),
          !bench.valid &&
            !spent &&
            h.span.attr("role", "alert").children("Enter a whole number from 1 to 86400000 ms."),
          h.div
            .class("ti-actions")
            .children(
              button("advance", "Advance +400 ms"),
              button("deadline", remaining <= 0 && !spent ? "Advance 0 ms" : "Advance to deadline"),
              button("restart", "Restart timer"),
              button(
                "fire",
                comparison ? "Fire retired gen " + comparison.before.generation : "Fire retired ref",
                !!spent || !comparison,
              ),
            ),
        ),
        h.div
          .class("ti-trace")
          .children(
            h.div
              .attr("role", "status")
              .children(
                h.strong(history.at(-1)!),
                !spent &&
                  h.span(
                    drift ? "State differs from armed input" : site.tag + " · " + ms(row.deadline) + " due",
                  ),
              ),
            history.length > 1 &&
              h.details.children(h.summary("Step trace"), h.ol(history.map((item) => h.li(item)))),
          ),
        comparison && ledger(h, comparison),
      )
  },
})

export const captureLab: Explorable = {
  _tag: "Explorable",
  title,
  outcome:
    "ChangeDelay updates Waiting while the armed input stays fixed. RestartDeadline captures the new input and retires the previous ref.",
  render: (h, key) => Capture(h, { key, props: {} }),
}

const cases = ["bare", "partial", "invalid", "utc", "duration", "negative"] as const
const diagnosticTitle = "Try a timer input or binding"
const Contract = Html.component({
  name: "TimerInputContract",
  props: Schema.Struct({}),
  model: Schema.Literals(cases),
  message: Schema.Literals(cases),
  restore: false,
}).make({
  init: () => "bare",
  update: (_, id) => id,
  view(h, id) {
    const { source, result } = probe(id)
    return h.div
      .class("ti-lab")
      .attrs({ "data-explorable": "timer-contract", role: "group", "aria-label": diagnosticTitle })
      .children(
        h.div.class("ti-cases").children(
          cases.map((k) =>
            h.button
              .attrs({ type: "button", "data-command": k, "aria-pressed": id === k ? "true" : "false" })
              .on("click", k)
              .children(probes[k]),
          ),
        ),
        h.div.class("ti-probe").attr("role", "status").children(h.code(source), h.code(result)),
      )
  },
})
export const contractLab: Explorable = {
  _tag: "Explorable",
  title: diagnosticTitle,
  outcome:
    "Inspect the defaulted input, a rejected restart, or the diagnostic from a mismatched timer binding.",
  render: (h, key) => Contract(h, { key, props: {} }),
}
