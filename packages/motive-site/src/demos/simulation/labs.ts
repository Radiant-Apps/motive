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
] as const
const probes = [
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
    case "stale":
      return [act({ sim: manualClose }, "fire"), act(act({ sim: manualClose }, "unlock"), "fire")]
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
function candidate({ step }: Simulator.TraceEntry) {
  return step && !step.committed ? " · meta.seq " + step.meta.seq : ""
}

function trace(h: UI, sim: Run, origin: Run, revision?: number) {
  let seq = origin.snapshot.seq
  return h.div.class("st-trace").children(
    h.strong("Trace · " + sim.trace.length + (sim.trace.length === 1 ? " entry" : " entries")),
    sim.trace.length === 0 && h.div("The fork starts with an empty trace."),
    sim.trace.map((entry, i) => {
      const { step, outcome, reason } = entry
      seq = step?.snapshot.seq ?? seq
      const active = revision !== undefined && i === sim.trace.length - 1
      return h.details
        .key(active ? "active-" + revision : String(i))
        .attr("open", active ? "" : undefined)
        .attr("data-outcome", outcome)
        .children(
          h.summary.children("#" + seq + " " + operation(entry) + " · ", h.span(outcome), candidate(entry)),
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

function result(h: UI, { sim, error }: Lane) {
  const last = sim.trace.at(-1)
  const box = h.div.class("st-result")
  if (!last)
    return box.children(
      h.strong("Simulator.fromSnapshot"),
      h.div("Fresh fork · trace cleared · AutoLock re-armed for 10s"),
    )
  if (error)
    return box
      .attr("data-outcome", "Failure")
      .children(
        h.strong("Result.Failure"),
        h.div(error),
        h.div
          .class("st-prior")
          .children(
            h.span("No trace entry added"),
            h.code(state(sim) + " · " + last.outcome + candidate(last)),
          ),
      )
  const detail = [...winningRules(last), ...plan(last)].join(" · ")
  return box
    .attr("data-outcome", last.outcome)
    .children(
      h.strong("Result.Success · " + last.outcome),
      h.div(
        operation(last) + " · " + (last.step?.outcome ?? last.reason ?? "no decision") + candidate(last),
      ),
      detail && h.code(detail),
    )
}

function lane(h: UI, run: Lane, label: string, branch?: "A" | "B") {
  return h.div
    .class("st-lane")
    .attrs({ role: "group", "aria-label": label })
    .children(
      h.h4(label),
      facts(h, run.sim, !branch),
      result(h, run),
      branch &&
        h.div
          .class("st-commands")
          .children(commands.map(([id, text]) => button(h, branch + "-" + id, text))),
    )
}

function moreCommands(h: UI) {
  return h.details.class("st-probes").children(
    h.summary("More commands"),
    probes.map(([id, text]) =>
      h.div.attrs({ role: "group", "aria-label": text }).children(
        h.code(text),
        ["A", "B"].map((branch) =>
          h.button
            .attrs({
              type: "button",
              "data-command": branch + "-" + id,
              "aria-label": "Branch " + branch + " · " + text,
            })
            .on("click", branch + "-" + id)
            .children(branch),
        ),
      ),
    ),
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

function render(origin: Run, pair: Pair, revisions: readonly number[]): Draw {
  const interactive = origin === opened
  const labels: readonly [string, string] = interactive
    ? ["Branch A", "Branch B"]
    : ["mid.crash()", "Simulator.fromSnapshot"]
  return (h) =>
    h.div.children(
      h.div
        .class("st-presets")
        .children(
          interactive
            ? [
                button(h, "compare", "Manual vs. AutoLock"),
                button(h, "refusals", "Refusals & Failure"),
                button(h, "stale", "Stale timer ref"),
              ]
            : [
                button(h, "four", "Advance both +4s"),
                button(h, "close", "Send Close to both"),
                button(h, "six", "Advance both +6s"),
              ],
        ),
      h.div
        .class("st-saved")
        .children(
          h.details.children(
            h.summary.children(
              h.strong(interactive ? "Saved · opened" : "Saved · mid"),
              h.code(state(origin) + " · " + clock(DateTime.toEpochMillis(origin.now))),
            ),
            facts(h, origin),
            trace(h, origin, origin),
          ),
          interactive ? button(h, "saved", "Reset both") : button(h, "mid", "Reset to +6s"),
        ),
      h.div
        .class("st-pair")
        .children(
          lane(h, pair[0], labels[0], interactive ? "A" : undefined),
          lane(h, pair[1], labels[1], interactive ? "B" : undefined),
        ),
      interactive && moreCommands(h),
      h.div
        .class("st-traces")
        .children(
          pair.map(({ sim }, i) => h.div.children(h.h4(labels[i]!), trace(h, sim, origin, revisions[i]))),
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
      let revisions = [0, 0]
      return (action: string) =>
        Effect.sync(() => {
          const next = update(pair, action)
          // Reopen the target even on a repeated preset. Leave the other branch’s disclosures alone.
          revisions = revisions.map((n, i) => (next[i] === pair[i] ? n : n + 1))
          pair = next
          return render(origin, pair, revisions)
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
