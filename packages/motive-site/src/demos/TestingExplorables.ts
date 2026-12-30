import type { Simulator } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../components/Html.js"
import type { Explorable } from "../contracts.js"
import { Found, Lookup, type SearchChart, fork, start } from "../lessons/wave2f/charts/deadline.js"
import { styles } from "./testing/styles.js"

type Run = Simulator.Simulator<typeof SearchChart>
type UI = SiteView<string>
type Lab = "timeout-race-lab" | "fork-vs-crash-lab"
const duration = 1000
const advance = (run: Run, ms: number) => Result.getOrThrow(run.advance(ms))
const resolve = (run: Run) => Result.getOrThrow(run.resolve(Lookup, "Ada"))
const clock = (run: Run) => DateTime.toEpochMillis(run.now)
const deadline = (run: Run) => run.snapshot.timers[0]?.deadline
const state = (run: Run) => run.snapshot.configuration.at(-1)
const position = (run: Run) => state(run) + "\u00A0#" + run.snapshot.seq

function initial(lab: Lab) {
  const boot = Effect.runSync(start)
  if (lab === "timeout-race-lab") return { saved: boot, left: boot, right: boot }
  const saved = advance(boot, 600)
  return { saved, left: Result.getOrThrow(saved.crash()), right: Effect.runSync(fork(saved)) }
}

type Pair = ReturnType<typeof initial>
function step(pair: Pair, command: string): Pair {
  const { saved, left, right } = pair
  switch (command) {
    case "left:resolve":
      return { ...pair, left: resolve(left) }
    case "left:advance":
      return { ...pair, left: advance(left, duration) }
    case "right:resolve":
      return { ...pair, right: resolve(right) }
    case "right:advance":
      return { ...pair, right: advance(right, duration) }
    case "preset:both":
      return { saved, left: advance(resolve(saved), duration), right: resolve(advance(saved, duration)) }
    case "resolve:both":
      return { saved, left: resolve(left), right: resolve(right) }
    case "advance:400":
      return { saved, left: advance(left, 400), right: advance(right, 400) }
    default:
      return pair
  }
}

function outcome(entry: Simulator.TraceEntry) {
  return entry.outcome + (entry.reason ? " (" + entry.reason + ")" : "")
}

function raceVerdict({ left, right }: Pair, command: string) {
  const describe = (branch: string, run: Run) => {
    const last = run.trace.at(-1)!
    const action = last.op === "advance" ? "Advance +1000\u00A0ms" : "Resolve Lookup"
    const result =
      last.outcome === "Step" ? "entered " + position(run) : "kept " + position(run) + " active"
    return branch + ": " + action + " recorded " + outcome(last) + " and " + result + "."
  }
  if (command.startsWith("left:")) return describe("Branch A", left)
  if (command.startsWith("right:")) return describe("Branch B", right)
  if (command === "preset:both") return describe("Branch A", left) + " " + describe("Branch B", right)
  return "Both branches start from the same " + position(left) + " snapshot."
}

function recoveryVerdict({ left, right }: Pair) {
  const now = clock(left)
  const describe = (run: Run) => {
    const due = deadline(run)
    if (due !== undefined) return position(run) + " with " + (due - now) + "\u00A0ms left"
    const last = run.trace.at(-1)!
    const begin = run.trace.at(-2)
    const prefix = begin?.op === "Begin" ? "Begin\u00A0#" + begin.step?.snapshot.seq + " → " : ""
    return prefix + position(run) + " (" + last.op + "\u00A0· " + outcome(last) + ")"
  }
  return (
    "At " +
    now +
    "\u00A0ms, sim.crash() shows " +
    describe(left) +
    " and Simulator.fromSnapshot shows " +
    describe(right) +
    "."
  )
}

function button(h: UI, command: string, label: string) {
  return h.button.attrs({ type: "button", "data-command": command }).on("click", command).children(label)
}

function trace(h: UI, run: Run, saved: Run) {
  // A fork can start without a make row. Non-committing rows retain the last sequence.
  let seq = saved.snapshot.seq
  const count = run.trace.length
  const label = count === 1 ? " entry" : " entries"
  return h.div.class("ts-trace").children(
    h.div.class("ts-count").children("Trace\u00A0· " + count + label + (count ? "" : " (cleared)")),
    count > 0 &&
      h.ol.children(
        run.trace.map((row) => {
          seq = row.step?.snapshot.seq ?? seq
          const time = row.from === row.to ? String(row.to) : row.from + " → " + row.to
          return h.li
            .attr("data-outcome", row.outcome)
            .children(
              h.span("#" + seq),
              h.span(row.op + "\u00A0· ", h.strong(outcome(row))),
              h.span(time + "\u00A0ms"),
            )
        }),
      ),
  )
}

function lane(h: UI, pair: Pair, side: "left" | "right", race: boolean) {
  const run = pair[side]
  const first = side === "left"
  const expired = state(run) === "Expired"
  const found = Option.getOrUndefined(run.snapshot.at(Found))
  const due = deadline(run)
  const remaining = due === undefined ? 0 : due - clock(run)
  const win = expired || (!found && !first) ? "Deadline wins" : "Lookup wins"
  const title = race
    ? (first ? "Branch A: " : "Branch B: ") + win
    : first
      ? "sim.crash()"
      : "Simulator.fromSnapshot(..., { startAt: mid.now })"
  const lookup = button(h, side + ":resolve", 'Resolve Lookup ("Ada")')
  const tick = button(h, side + ":advance", "Advance +1000\u00A0ms")
  const payload = found && ' { name: "' + found.name + '" }'
  const ended = expired ? "Fired" : "Canceled"
  const timer = race
    ? "Deadline " + (due !== undefined ? "at " + due + "\u00A0ms" : expired ? "fired" : "canceled")
    : (first ? "Committed deadline: " : "Restarted deadline: ") +
      (due !== undefined ? due + "\u00A0ms (" + remaining + "\u00A0ms left)" : ended)
  return h.div
    .class("ts-lane")
    .attrs({ role: "group", "aria-label": title, "data-lane": side })
    .children(
      h.strong.class("ts-title").children(title),
      race && h.div.class("ts-actions").children(first ? [lookup, tick] : [tick, lookup]),
      h.div
        .class("ts-readout")
        .attr("data-tone", found ? "ok" : expired ? "warn" : "active")
        .children(
          h.div
            .class("ts-now")
            .children(
              h.strong(state(run), payload, "\u00A0#" + run.snapshot.seq),
              h.span(clock(run) + "\u00A0ms"),
            ),
          h.div.class("ts-timer").children(timer),
          !race &&
            h.div
              .class("ts-track")
              .attr("aria-hidden", "true")
              .children(h.span.style({ "--remaining": (remaining / duration) * 100 + "%" })),
        ),
      trace(h, run, pair.saved),
    )
}

function lab(id: Lab, title: string, outcome: string): Explorable {
  const race = id === "timeout-race-lab"
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>("Cursor/" + id)({}) {
    current = initial(id)
  }
  const Panel = Html.component({
    name: "Testing-" + id,
    props: Schema.Struct({}),
    model: Schema.Struct({ cursor: Cursor, command: Schema.String, revision: Schema.Int }),
    message: Schema.String,
    restore: false,
  }).make({
    init: () => ({ cursor: new Cursor(), command: "", revision: 0 }),
    update: ({ model: { cursor, revision } }, command) => {
      cursor.current = command === "reset" ? initial(id) : step(cursor.current, command)
      return { cursor, command, revision: revision + 1 }
    },
    head: () => (race ? [HtmlHead.style(styles)] : []),
    view(h, { cursor, command }) {
      const pair = cursor.current
      const { saved } = pair
      const due = deadline(saved)!
      const baseline = race
        ? `${position(saved)}\u00A0· clock ${clock(saved)}\u00A0ms\u00A0· Deadline ${due}\u00A0ms`
        : `${position(saved)} at ${clock(saved)}\u00A0ms (${due - clock(saved)}\u00A0ms left on ${due}\u00A0ms Deadline)`
      return h.div
        .class("ts-lab")
        .attrs({ role: "group", "aria-label": title, "data-explorable": id })
        .children(
          h.div
            .class("ts-bar")
            .children(
              h.div
                .class("ts-saved")
                .children(h.strong(race ? "Saved baseline" : "Shared starting point"), h.span(baseline)),
              h.div
                .class("ts-actions")
                .children(
                  race
                    ? button(h, "preset:both", "Run both + negative controls")
                    : [
                        button(h, "advance:400", "Advance both +400\u00A0ms"),
                        button(h, "resolve:both", "Resolve Lookup on both"),
                      ],
                  button(h, "reset", race ? "Reset" : "Reset to 600\u00A0ms"),
                ),
            ),
          h.div.class("ts-pair").children(lane(h, pair, "left", race), lane(h, pair, "right", race)),
          h.div
            .class("ts-verdict")
            .attrs({ role: "status", "aria-atomic": "true" })
            .children(race ? raceVerdict(pair, command) : recoveryVerdict(pair)),
        )
    },
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

export const timeoutRaceLab = lab(
  "timeout-race-lab",
  "Side-by-Side Timeout Race Lab",
  "After Lookup wins, advance records Noop. After Deadline wins, resolve records Stale (NotArmed). Both winners stay at\u00A0#2.",
)
export const forkVsCrashLab = lab(
  "fork-vs-crash-lab",
  "sim.crash() vs. Simulator.fromSnapshot Deadline Lab",
  "At 600\u00A0ms, sim.crash() keeps the 1000\u00A0ms deadline. Simulator.fromSnapshot clears the trace and restarts Deadline at 1600\u00A0ms.",
)
