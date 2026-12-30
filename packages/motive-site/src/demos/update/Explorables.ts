import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import {
  abort,
  assembly,
  atFourMinutes,
  startIncident,
  type TimerMode,
  type Snapshot,
  type Step,
} from "./model.js"
import { ancestor, exiting, overwrite, read, reassign, recordOwner, timerRules, write } from "./programs.js"
import { styles } from "./styles.js"

type UI = SiteView<string>

function lab<T>(
  id: string,
  title: string,
  outcome: string,
  start: () => T,
  send: (state: T, command: string) => void,
  view: (h: UI, state: T) => (View.Content<string> | false)[],
): Explorable {
  class Cursor extends Schema.Class<Cursor, { readonly brand: unique symbol }>(id + "Cursor")({}) {
    state = start()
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
      if (command === "reset") cursor.state = start()
      else send(cursor.state, command)
      return { cursor, revision: revision + 1 }
    },
    head: () => (id === "update-handler" ? [HtmlHead.style(styles)] : []),
    view: (h, { cursor }) =>
      h.div
        .class("up-lab")
        .attrs({ "data-explorable": id, role: "group", "aria-label": title })
        .children(view(h, cursor.state)),
  })
  return { _tag: "Explorable", title, outcome, render: (h, key) => Panel(h, { key, props: {} }) }
}

function button(h: UI, command: string, label: string, selected?: boolean, disabled = false) {
  return h.button
    .key(command)
    .attrs({
      type: "button",
      "data-command": command,
      id: command === "bare" ? "beat-1" : command === "patch" ? "beat-2" : undefined,
    })
    .attr("aria-pressed", selected === undefined ? undefined : selected ? "true" : "false")
    .disabled(disabled)
    .on("click", command)
    .children(label)
}

function input(h: UI, name: string, label: string, text: string) {
  return h.label.key(name).children(
    label,
    h.input
      .attrs({ name, type: name === "delta" ? "number" : "text", autocomplete: "off", spellcheck: "false" })
      .value(text)
      .on("input", ({ value }) => name + ":" + value),
  )
}

type Fact = [string, string | number, ("lost" | "changed" | "reset" | undefined)?]
function facts(h: UI, rows: Fact[]) {
  return h.dl.children(
    rows.map(([name, value, status]) =>
      h.div
        .key(name)
        .class(status ? "up-" + status : "")
        .children(
          h.dt(name),
          h.dd(String(value)),
          status === "lost" && h.small("Lost prior"),
          status === "reset" && h.small("Reset"),
        ),
    ),
  )
}

const quote = (value: string) => JSON.stringify(value)
const time = (minutes: number) => String(minutes).padStart(2, "0") + ":00"

export const comparison = lab(
  "update-handler",
  "Handling Reassign",
  "A bare handler commits Handled and leaves Incident.owner unchanged.",
  () => ({
    start: startIncident(),
    patch: typeof window !== "undefined" && window.location.hash === "#beat-2",
  }),
  (s, command) => {
    s.patch = command === "patch"
  },
  (h, s) => {
    const step = s.start.send({ _tag: "Reassign", owner: "maya", order: s.patch ? "patch" : "bare" })
    return [
      h.div
        .class("up-bar")
        .children(
          button(h, "bare", "Bare handler", !s.patch),
          button(h, "patch", "Explicit patch", s.patch),
        ),
      h.div.attrs({ role: "status" }).children(
        h.code.class("up-code").children(s.patch ? reassign : "on(Reassign)"),
        facts(h, [
          ["Reassign.owner", '"maya"'],
          ["Outcome", step.outcome!],
          [
            "Incident.owner",
            quote(step.before.data.owner) + " → " + quote(step.branch.current.data.owner),
            s.patch ? "changed" : undefined,
          ],
        ]),
      ),
    ]
  },
)

export const timerLab = lab(
  "update-timer",
  "Check-in at four minutes",
  "Urgent sets severity to 1. Restarting reads the new severity. Re-entering also restores the default runbook.",
  () => ({ mode: "patch" as TimerMode, step: atFourMinutes("patch") }),
  (s, command) => {
    if (command === "patch-only" || command === "restart" || command === "reenter") {
      s.mode = command === "patch-only" ? "patch" : command
      s.step = atFourMinutes(s.mode)
    }
  },
  (h, { mode, step }) => {
    const after = step.branch.current
    const timer = after.timer!
    const before = step.before
    const retained = timer.ref === before.timer!.ref
    const reset = before.runbook !== after.runbook
    return [
      h.div
        .class("up-bar")
        .children(
          button(h, "patch-only", ".update()", mode === "patch"),
          button(h, "restart", ".restart()", mode === "restart"),
          button(h, "reenter", ".reenter()", mode === "reenter"),
        ),
      h.div.attrs({ role: "status" }).children(
        h.code.class("up-code").children(timerRules[mode]),
        h.div.class("up-timer").children(
          h.strong(retained ? "Original timer" : "New timer"),
          facts(h, [
            ["Timer input", JSON.stringify(timer.input), retained ? undefined : "changed"],
            [
              "Check-in due",
              time(timer.due) + " · " + timer.remaining + "m left",
              timer.due !== before.timer!.due ? "changed" : undefined,
            ],
            ["Mitigating entries", after.entries, after.entries !== before.entries ? "changed" : undefined],
            [
              "Runbook",
              reset ? before.runbook + " → " + after.runbook : after.runbook!,
              reset ? "reset" : undefined,
            ],
          ]),
          h.small(
            retained
              ? "Severity is now 1. The timer still uses the severity it read at entry."
              : mode === "restart"
                ? "The timer reads severity 1 at 04:00. Mitigating keeps its current runbook."
                : "Mitigating enters again without a runbook producer, so DB-12 resets to the default DB-07.",
          ),
        ),
      ),
    ]
  },
)

function describe({ owner, previousOwner, revision }: Snapshot["data"]) {
  return `owner: ${quote(owner)}, previousOwner: ${quote(previousOwner)}, revision: ${revision}`
}

function card(h: UI, order: "A" | "B", start: Snapshot, step?: Step) {
  const snapshot = step?.branch.current ?? start
  const { owner, previousOwner, revision } = snapshot.data
  const first = step?.intermediate
  const a = order === "A"
  const actions = a ? [recordOwner, overwrite] : [overwrite, recordOwner]
  return h.div
    .class("up-card")
    .attr("data-order", order)
    .children(
      h.h4(order + (a ? " · Snapshot, then overwrite" : " · Overwrite, then snapshot")),
      step &&
        h.small
          .class("up-before")
          .children(`Before · seq ${step.before.seq}\n${describe(step.before.data)}`),
      actions.map((action, i) =>
        h.div
          .class("up-action")
          .children(
            h.span(String(i + 1)),
            h.code(action),
            i === 0 && h.small(first ? describe(first) : "Before the second patch"),
          ),
      ),
      h.div.class("up-result").children(
        h.strong(step ? "Committed" : "Starting snapshot"),
        facts(h, [
          ["owner", quote(owner)],
          [
            "previousOwner",
            quote(previousOwner),
            !a && step && step.before.data.owner !== previousOwner ? "lost" : undefined,
          ],
          ["revision", revision],
          ["seq", snapshot.seq],
        ]),
      ),
    )
}

function orders() {
  return {
    start: startIncident(),
    owner: "maya",
    a: undefined as Step | undefined,
    b: undefined as Step | undefined,
  }
}
export const orderLab = lab(
  "update-order",
  "Sequential Visibility",
  'Send Reassign with maya, then priya. Order A keeps previousOwner: "maya" at revision: 2 while Order B overwrites previousOwner with "priya".',
  orders,
  (s, command) => {
    if (command.startsWith("owner:")) s.owner = command.slice(6)
    if (command === "send" && s.owner) {
      s.a = (s.a?.branch ?? s.start).send({ _tag: "Reassign", owner: s.owner, order: "A" })
      s.b = (s.b?.branch ?? s.start).send({ _tag: "Reassign", owner: s.owner, order: "B" })
    }
  },
  (h, s) => {
    const start = s.start.current
    const trail = s.a && [
      ...(s.a.before.data.revision > 1 ? ["…"] : []),
      ...(s.a.before.data.revision ? [`Reassign(${quote(s.a.before.data.owner)})`] : []),
      `Reassign(${quote(s.a.branch.current.data.owner)})`,
    ]
    return [
      h.div
        .class("up-bar")
        .attr("id", "beat-3")
        .children(
          input(h, "owner", "Reassign.owner", s.owner),
          h.div
            .class("up-chips")
            .children(
              ["maya", "priya", "devon"].map((name) => button(h, "owner:" + name, name, name === s.owner)),
            ),
          button(h, "send", "Send Reassign", undefined, !s.owner),
          button(h, "reset", "Reset"),
        ),
      h.div
        .class("up-start")
        .children(trail ? h.code(trail.join(" → ")) : "Send Reassign to compare both orders."),
      h.div
        .class("up-pair")
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(card(h, "A", start, s.a), card(h, "B", start, s.b)),
    ]
  },
)

const scenarios = [
  ["ancestor", "Ancestor patch"],
  ["exit", "Exiting state"],
  ["guard", "Guard.active"],
  ["parallel", "Parallel exit"],
] as const
function boundaries() {
  const start = startIncident()
  return {
    start,
    scenario: "ancestor",
    direct: false,
    lead: "sam",
    reason: "db failover",
    note: "Failover complete",
    escalation: start.send({ _tag: "Escalate", lead: "sam", reason: "db failover" }),
    logged: start.send({ _tag: "LogNote", text: "Failover complete" }),
    failure: "",
    parallel: undefined as ReturnType<typeof abort> | undefined,
  }
}
type Boundaries = ReturnType<typeof boundaries>
function validDelta(value: string) {
  return value !== "" && Number.isSafeInteger(Number(value))
}
function change(s: Boundaries, command: string) {
  for (const name of ["lead", "reason", "note"] as const)
    if (command.startsWith(name + ":")) s[name] = command.slice(name.length + 1)
  if (scenarios.some(([id]) => id === command)) s.scenario = command
  if (command === "exit") s.failure = assembly("exit")
  if (command === "write" || command === "read") {
    s.direct = command === "write"
    if (s.direct) s.failure = assembly("write")
    else s.logged = s.start.send({ _tag: "LogNote", text: s.note })
  }
  if (command === "guard" && s.direct) s.failure = assembly("write")
  if (command === "escalate" && s.lead)
    s.escalation = s.start.send({ _tag: "Escalate", lead: s.lead, reason: s.reason })
  if (command === "log") s.logged = s.start.send({ _tag: "LogNote", text: s.note })
  if (command === "abort") s.parallel = abort()
}

function validation() {
  const delta = -2
  return { delta: String(delta), step: startIncident().send({ _tag: "BumpSeverity", delta }) }
}
type Validation = ReturnType<typeof validation>
function changeSeverity(s: Validation, command: string) {
  if (command.startsWith("delta:")) s.delta = command.slice(6)
  if (command === "bump" && validDelta(s.delta)) {
    s.step = s.step.branch.send({ _tag: "BumpSeverity", delta: Number(s.delta) })
  }
}

function parallelSnapshot(h: UI, label: string, snapshot: ReturnType<typeof abort>["before"]) {
  return h.div.class("up-snapshot").children(
    h.strong(label),
    facts(h, [
      ["seq", snapshot.seq],
      ["active", snapshot.active.join(", ")],
      ["Comms.count", snapshot.count ?? "Absent"],
    ]),
  )
}

function probes(h: UI, s: Boundaries) {
  const parallel = s.scenario === "parallel"
  const guard = s.scenario === "guard"
  const rejected = s.scenario === "exit" || (guard && s.direct)
  const source = s.start.current
  const result = (guard ? s.logged : s.escalation).branch.current
  const rule = parallel
    ? [
        h.span.class("up-comment").children("// Engineering"),
        "\non(Abort, Resolved)\n",
        h.span.class("up-comment").children("// Comms"),
        `\non(Abort).update(Comms, ({ target }) => ({
  count: target.count + 1,
}))`,
      ]
    : guard
      ? s.direct
        ? write
        : read
      : rejected
        ? exiting
        : ancestor
  const node = (name: string, status: string) =>
    h.div.attr("data-state", status).children(h.code(name), h.small(status))
  return [
    h.h3("Patch legality probes"),
    h.div.class("up-bar").children(scenarios.map(([id, title]) => button(h, id, title, s.scenario === id))),
    guard &&
      h.div
        .class("up-chips")
        .children(
          button(h, "read", "Read Mitigating, patch Incident", !s.direct),
          button(h, "write", "Patch Mitigating directly", s.direct),
        ),
    h.div
      .class("up-pair up-probe")
      .children(
        h.div
          .class("up-tree")
          .children(
            node("Incident", guard ? "Active · acting" : "Active · domain"),
            h.div
              .class("up-children")
              .children(
                parallel
                  ? [
                      node("Active", "Exit set"),
                      h.div
                        .class("up-children")
                        .children(node("Engineering", "Exit set"), node("Comms", "Exit set")),
                    ]
                  : node("Mitigating", guard ? "Active · read" : "Active · exit set"),
                !guard && node(parallel ? "Resolved" : "Escalated", "Destination"),
              ),
          ),
        h.code.class("up-code").children(rule),
      ),
    !rejected &&
      h.div
        .class(parallel ? "up-bar up-abort" : "up-bar")
        .children(
          parallel
            ? [h.strong("Assembly passed"), button(h, "abort", "Send Abort")]
            : guard
              ? [input(h, "note", "LogNote.text", s.note), button(h, "log", "Send LogNote")]
              : [
                  input(h, "lead", "Escalate.lead", s.lead),
                  input(h, "reason", "Escalate.reason", s.reason),
                  button(h, "escalate", "Run Escalate", undefined, !s.lead),
                ],
        ),
    h.div
      .class("up-verdict")
      .attrs({ role: "status", "aria-atomic": "true" })
      .children(
        rejected
          ? [
              h.strong("Rejected by TypeScript and assembly"),
              h.code.class("up-error").children(s.failure),
              guard && h.span("Guard.active(Mitigating) proves strict reads only."),
            ]
          : parallel
            ? s.parallel && [
                h.strong.class("up-error").children(s.parallel.error),
                h.strong(
                  "Rolled back · seq stays " +
                    s.parallel.after.seq +
                    ", Comms.count stays " +
                    s.parallel.after.count,
                ),
                parallelSnapshot(h, "Before", s.parallel.before),
                parallelSnapshot(h, "After", s.parallel.after),
              ]
            : [
                h.strong(result.active.join(" → ")),
                !guard && h.strong.class("up-group").children("Read by producer"),
                facts(
                  h,
                  guard
                    ? [
                        ["yield* Mitigating · runbook", source.runbook!],
                        ["Incident.lastNote", result.data.lastNote],
                      ]
                    : [
                        ["state.runbook", source.runbook!],
                        ["target.owner", source.data.owner],
                        ["target.revision", source.data.revision],
                      ],
                ),
                !guard && h.strong.class("up-group").children("Committed on Incident"),
                !guard &&
                  facts(h, [
                    ["Incident.owner", result.data.owner],
                    ["previousOwner", result.data.previousOwner],
                    ["revision", result.data.revision],
                    ["lastNote", result.data.lastNote],
                  ]),
              ],
      ),
  ]
}

function rollback(h: UI, { step, delta }: Validation) {
  const before = step.before
  const after = step.branch.current
  function fields(value: Snapshot): Fact[] {
    return [
      ["seq", value.seq],
      ["owner", quote(value.data.owner)],
      ["severity", value.data.severity],
      ["revision", value.data.revision],
      ["CheckInTimer", time(value.timer!.due)],
      ["Timer input", JSON.stringify(value.timer!.input)],
    ]
  }
  const prior = fields(before)
  const committed = fields(after).map<Fact>(([key, value], i) => [
    key,
    value,
    value !== prior[i]![1] ? "changed" : undefined,
  ])
  return [
    h.div
      .class("up-bar")
      .children(
        input(h, "delta", "BumpSeverity.delta", delta),
        h.div
          .class("up-chips")
          .children(
            [-2, -1, 1, 3].map((n) => button(h, "delta:" + n, (n > 0 ? "+" : "") + n, delta === String(n))),
          ),
        button(h, "bump", "Send BumpSeverity", undefined, !validDelta(delta)),
        button(h, "reset", "Reset"),
      ),
    h.div.attrs({ role: "status", "aria-atomic": "true" }).children(
      h.div.class("up-pipeline").children(
        facts(h, [
          ["Event validation", step.intermediate ? "Passed" : "Failed"],
          ["Action 1 · .update revision", "revision: " + step.intermediate?.revision],
        ]),
        h.div.children(
          h.strong("Action 2 · .update severity"),
          h.code(
            "{ ",
            Object.entries(step.candidate!).flatMap(([key, value], i) => {
              const field = quote(key) + ": " + JSON.stringify(value)
              return [
                i ? ", " : "",
                step.error && key === "severity" ? h.strong.class("up-invalid").children(field) : field,
              ]
            }),
            " }",
          ),
        ),
        step.error
          ? h.div
              .class("up-error")
              .children(
                h.strong("Schema check failed → Macrostep aborted"),
                h.code(step.error),
                h.span("Action 1 rolled back · revision stays " + after.data.revision),
              )
          : h.strong.class("up-ok").children("Committed"),
      ),
      h.div
        .class("up-pair up-diff")
        .children(
          h.div.class("up-card").children(h.h4("Committed before"), facts(h, prior)),
          h.div.class("up-card").children(h.h4("Committed after"), facts(h, committed)),
        ),
      h.div
        .class("up-start")
        .children(
          after.timer!.ref === before.timer!.ref ? "CheckInTimer untouched" : "CheckInTimer restarted",
        ),
    ),
  ]
}

export const probeLab = lab(
  "update-probes",
  "Patch legality probes",
  "Compare an ancestor patch, an exiting state, a guarded read and a parallel exit.",
  boundaries,
  change,
  probes,
)

export const rollbackLab = lab(
  "update-rollback",
  "Schema validation and rollback",
  "From severity 2, send BumpSeverity with delta −2. Validation fails and the committed revision stays 0.",
  validation,
  changeSeverity,
  rollback,
)
