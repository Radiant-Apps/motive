import type { Simulator } from "@radiantops/motive"
import { DateTime, Effect, Option, Result, Schema } from "effect"
import { button, commandPanel, type Draw, type UI } from "../CommandPanel.js"
import { AutoLock, Close, Open, Seal, Unlock } from "./simulation-door.js"
import { manualClose, opened, timedClose } from "./branch-door.js"
import { fork, mid, recovered } from "./fork-door.js"
import { winningRules } from "./trace-rules.js"
import { styles } from "./styles.js"

type Run = typeof opened
interface Lane {
  readonly sim: Run
  readonly error?: string
}
type Pair = readonly [Lane, Lane]
const savedRef = opened.snapshot.timers[0]!.ref
const commands = [
  ["close", "Send Close"],
  ["advance", "Advance +10s"],
  ["seal", 'Seal("audit")'],
  ["unlock", 'Unlock("B-12")'],
  ["bad", 'Bad Unlock("")'],
  ["rewind", "Rewind 1s"],
  ["fire", "Fire saved AutoLock ref"],
] as const

function call(sim: Run, id: string) {
  switch (id) {
    case "close":
      return sim.send(Close.make({}))
    case "advance":
      return sim.advance("10 seconds")
    case "four":
      return sim.advance("4 seconds")
    case "six":
      return sim.advance("6 seconds")
    case "seal":
      return sim.send(Seal.make({ reason: "audit" }))
    case "unlock":
      return sim.send(Unlock.make({ badge: "B-12" }))
    // Let send validate the payload. Unlock.make would throw before the call.
    case "bad":
      return sim.send({ _tag: "Unlock", badge: "" })
    case "rewind":
      return sim.advanceTo(DateTime.subtract(sim.now, { seconds: 1 }))
    case "fire":
      return sim.fireTimer(AutoLock, { ref: savedRef })
    default:
      throw new Error("Unknown simulation command " + id)
  }
}

export function act({ sim }: Lane, id: string): Lane {
  const result = call(sim, id)
  return Result.isSuccess(result)
    ? { sim: result.success }
    : {
        sim,
        error: Schema.isSchemaError(result.failure)
          ? "SchemaError"
          : [result.failure._tag, result.failure.detail].filter(Boolean).join(" · "),
      }
}

function branches([a, b]: Pair, id: string): Pair {
  switch (id) {
    case "Start":
    case "compare":
      return [{ sim: manualClose }, { sim: timedClose }]
    case "saved":
      return [{ sim: opened }, { sim: opened }]
    case "refusals":
      return [
        act({ sim: manualClose }, "close"),
        act(act(act({ sim: manualClose }, "seal"), "unlock"), "rewind"),
      ]
    default:
      return id.startsWith("A-") ? [act(a, id.slice(2)), b] : [a, act(b, id.slice(2))]
  }
}

function clock(ms: number) {
  return new Date(ms).toISOString().slice(11, 19) + "Z"
}
function state({ snapshot }: Run) {
  return snapshot.configuration.at(-1) + " #" + snapshot.seq
}
const isTagged = Schema.is(Schema.Struct({ _tag: Schema.String }))
function eventName(value: unknown) {
  return isTagged(value) ? value._tag : ""
}
function plan({ step }: Simulator.TraceEntry) {
  return (
    step?.plan.map((intent) => {
      if (intent._tag === "Emit") return "Emit(" + eventName(intent.event) + ")"
      if (intent._tag === "Start" || intent._tag === "Stop")
        return intent._tag + "(" + step.snapshot.program.mounts[intent.member.mount]!.name + ")"
      return intent._tag
    }) ?? []
  )
}
function operation(entry: Simulator.TraceEntry) {
  return entry.event ? entry.op + "(" + eventName(entry.event) + ")" : entry.op
}
function trace(h: UI, sim: Run, origin: Run) {
  let seq = origin.snapshot.seq
  return h.div.class("st-trace").children(
    h.strong("Trace · " + sim.trace.length + (sim.trace.length === 1 ? " entry" : " entries")),
    sim.trace.length === 0 && h.div("The fork starts with an empty trace."),
    sim.trace.map((entry, i) => {
      const { step, outcome, reason } = entry
      seq = step?.snapshot.seq ?? seq
      return h.details
        .key(String(i))
        .children(
          h.summary.children("#" + seq + "  " + operation(entry) + " · " + outcome),
          h.div.children(
            h.div(clock(entry.from) + " → " + clock(entry.to)),
            reason && h.div(reason),
            step
              ? [
                  h.div(step.outcome + " · committed " + String(step.committed)),
                  h.div("meta.seq " + step.meta.seq + " · snapshot.seq " + seq),
                  h.div("microsteps " + step.microsteps),
                  ...winningRules(entry).map((rule) => h.div("Winner " + rule)),
                  ...plan(entry).map((intent) => h.div(intent)),
                  ...step.plan.map(
                    (intent) => intent._tag === "Emit" && h.div(JSON.stringify(intent.event)),
                  ),
                ]
              : h.div("No kernel decision"),
          ),
        )
    }),
  )
}

function facts(h: UI, sim: Run, track = false) {
  const now = DateTime.toEpochMillis(sim.now)
  const open = sim.snapshot.at(Open)
  const deadline = sim.snapshot.timers[0]?.deadline
  const seconds = deadline === undefined ? 0 : (deadline - now) / 1000
  const lastTimer = sim.trace.findLast((row) => plan(row).length > 0)
  const spent = lastTimer && plan(lastTimer).includes("Emit(AutoLocked)") ? "fired" : "canceled"
  return h.div.class("st-facts").children(
    h.div.class("st-line").children(h.strong(state(sim)), h.span(sim.snapshot._tag)),
    Option.isSome(open) && h.code('badge: "' + open.value.badge + '"'),
    sim.snapshot._tag === "Done" && h.code("value: " + JSON.stringify(sim.snapshot.value)),
    h.div.class("st-line").children("Clock", h.code(clock(now))),
    h.div.class("st-line").children("AutoLock", h.code(deadline === undefined ? spent : clock(deadline))),
    track &&
      h.div.class("st-time").children(
        h.div
          .class("st-track")
          .attr("aria-hidden", "true")
          .children(h.span.style({ width: seconds * 10 + "%" }).children()),
        h.code(seconds + "s / 10s left"),
      ),
  )
}

function lane(h: UI, { sim, error }: Lane, label: string, origin: Run) {
  const interactive = origin === opened
  const last = sim.trace.at(-1)
  const detail = last ? [...winningRules(last), ...plan(last), last.reason].filter(Boolean).join(" · ") : ""
  return h.div
    .class("st-lane")
    .attrs({ role: "group", "aria-label": label })
    .children(
      h.h4(label),
      interactive &&
        h.div
          .class("st-commands")
          .children(commands.map(([id, text]) => button(h, label.slice(-1) + "-" + id, text))),
      facts(h, sim, !interactive),
      h.div
        .class("st-result")
        .attr("data-failed", String(!!error))
        .children(
          error && h.strong("Result.Failure · " + error),
          error && h.div("No entry added. Last recorded result"),
          last
            ? [
                h.strong("Result.Success · " + last.outcome),
                h.div(operation(last) + " · " + (last.step?.outcome ?? last.reason ?? "no decision")),
                detail && !last.reason && h.code(detail),
              ]
            : h.strong("Simulator.fromSnapshot"),
        ),
      trace(h, sim, origin),
    )
}

function verdict([{ sim: a, error: left }, { sim: b, error: right }]: Pair) {
  if (left || right)
    return (
      [left && "A: " + left, right && "B: " + right].filter(Boolean).join(" · ") +
      ". A failed call leaves the trace alone. " +
      [a, b]
        .map((sim, i) => (i ? "B" : "A") + " last recorded " + sim.trace.at(-1)!.outcome + ".")
        .join(" ")
    )
  if (state(a) !== state(b)) return "A is " + state(a) + ". B is " + state(b) + "."
  const first = a.trace.findIndex((row, i) => {
    const other = b.trace[i]
    return (
      !other ||
      operation(row) !== operation(other) ||
      row.outcome !== other.outcome ||
      row.to !== other.to ||
      row.reason !== other.reason
    )
  })
  if (first < 0 && a.trace.length === b.trace.length)
    return "Both branches are " + state(a) + " with matching traces."
  const index = first < 0 ? a.trace.length : first
  const describe = (row?: Simulator.TraceEntry) => (row ? operation(row) + " · " + row.outcome : "no entry")
  return (
    "Both branches are " +
    state(a) +
    ". The traces differ at entry " +
    (index + 1) +
    ": " +
    describe(a.trace[index]) +
    " vs. " +
    describe(b.trace[index]) +
    "."
  )
}

function render(origin: Run, pair: Pair): Draw {
  const interactive = origin === opened
  return (h) =>
    h.div.children(
      h.div
        .class("st-saved")
        .children(
          h.div.children(h.h4(interactive ? "Saved · opened" : "Saved · mid"), facts(h, origin)),
          trace(h, origin, origin),
        ),
      h.div
        .class("st-presets")
        .children(
          ...(interactive
            ? [
                button(h, "compare", "Same state, different traces"),
                button(h, "refusals", "Unhandled, AlreadyTerminal & Failure"),
                button(h, "saved", "Reset both to saved #2"),
              ]
            : [
                button(h, "four", "Advance both +4s"),
                button(h, "close", "Send Close to both"),
                button(h, "six", "Advance both +6s"),
                button(h, "mid", "Reset to +6s"),
              ]),
        ),
      h.div
        .class("st-pair")
        .children(
          lane(h, pair[0], interactive ? "Branch A" : "mid.crash()", origin),
          lane(h, pair[1], interactive ? "Branch B" : "Simulator.fromSnapshot", origin),
        ),
      h.div
        .class("st-verdict")
        .attr("role", "status")
        .children(
          interactive
            ? verdict(pair)
            : pair
                .map(
                  ({ sim }, i) =>
                    (i ? "Fork" : "Recovery") +
                    " is " +
                    state(sim) +
                    " at " +
                    clock(DateTime.toEpochMillis(sim.now)) +
                    ".",
                )
                .join(" "),
        ),
    )
}

function panel(
  id: string,
  title: string,
  outcome: string,
  origin: Run,
  update: (pair: Pair, id: string) => Pair,
) {
  return commandPanel(
    id,
    title,
    outcome,
    Effect.sync(() => {
      let pair: Pair = [{ sim: origin }, { sim: origin }]
      return (action: string) =>
        Effect.sync(() => {
          pair = update(pair, action)
          return render(origin, pair)
        })
    }),
    { prefix: "st", styles, resettable: false, loading: "Starting the door simulator…" },
  )
}

export const comparison = panel(
  "branch-comparison-lab",
  "Which rule closed the door?",
  "Compare the winning rules and plans behind Closed #3, then try a refused command and a malformed event.",
  opened,
  branches,
)
export const recovery = panel(
  "fork-vs-crash-lab",
  "When does AutoLock fire?",
  "Advance both clocks four seconds. The recovered door closes while the fork still has six seconds left.",
  mid,
  ([a, b], id) =>
    id === "Start" || id === "mid" ? [{ sim: recovered }, { sim: fork }] : [act(a, id), act(b, id)],
)
