import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import type { SiteView } from "../../components/Html.js"
import type { Explorable } from "../../contracts.js"
import { abort, assembly, startIncident, type Snapshot, type Step } from "./model.js"
import { ancestor, exiting, overwrite, read, recordOwner, write } from "./programs.js"
import { styles } from "./styles.js"

type UI = SiteView<string>

function lab<T>(
  id: string,
  title: string,
  outcome: string,
  start: () => T,
  send: (state: T, command: string) => void,
  view: (h: UI, state: T) => View.Content<string>[],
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
    .attrs({ type: "button", "data-command": command })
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

function facts(h: UI, rows: [string, string | number][], warning = "") {
  return h.dl.children(
    rows.map(([name, value]) =>
      h.div
        .key(name)
        .class(name === warning ? "up-warn" : "")
        .children(h.dt(name), h.dd(String(value))),
    ),
  )
}

const quote = (value: string) => JSON.stringify(value)
const time = (minutes: number) => String(minutes).padStart(2, "0") + ":00"

export const comparison = lab(
  "update-handler",
  "Handling Reassign",
  "A bare handler commits Handled and leaves Incident.owner unchanged.",
  () => ({ start: startIncident(), patch: false }),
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
        h.code.class("up-code").children("on(Reassign)" + (s.patch ? overwrite : "")),
        facts(h, [
          ["Reassign.owner", '"maya"'],
          ["Outcome", step.outcome!],
          ["Incident.owner", quote(step.branch.current.data.owner)],
        ]),
      ),
    ]
  },
)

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
      actions.map((action, i) =>
        h.div
          .class("up-action")
          .children(
            h.span(String(i + 1)),
            h.code(action),
            i === 0 &&
              h.small(
                first
                  ? `owner: ${quote(first.owner)}, previousOwner: ${quote(first.previousOwner)}, revision: ${first.revision}`
                  : "Before the second patch",
              ),
          ),
      ),
      h.div.class("up-result").children(
        h.strong(step ? "Committed" : "Starting snapshot"),
        facts(
          h,
          [
            ["owner", quote(owner)],
            ["previousOwner", quote(previousOwner)],
            ["revision", revision],
            ["seq", snapshot.seq],
          ],
          !a && step && owner === previousOwner ? "previousOwner" : "",
        ),
      ),
    )
}

function orders() {
  const start = startIncident()
  const elapsed = start.advance()
  return {
    start,
    elapsed,
    owner: "maya",
    a: undefined as Step | undefined,
    b: undefined as Step | undefined,
    mode: "timer-patch",
    timer: elapsed.send({ _tag: "Reassign", owner: "maya", order: "patch" }).branch.current,
  }
}
export const orderLab = lab(
  "update-order",
  "Update Order & Timer Preservation Lab",
  'Send Reassign with maya, then priya. Order A keeps previousOwner: "maya" at revision: 2 while Order B overwrites previousOwner with "priya".',
  orders,
  (s, command) => {
    if (command.startsWith("owner:")) s.owner = command.slice(6)
    if (command === "send" && s.owner) {
      s.a = (s.a?.branch ?? s.start).send({ _tag: "Reassign", owner: s.owner, order: "A" })
      s.b = (s.b?.branch ?? s.start).send({ _tag: "Reassign", owner: s.owner, order: "B" })
    }
    if (command.startsWith("timer-")) s.mode = command
    if (command.startsWith("timer-") || (command === "send" && s.owner && s.mode === "timer-patch")) {
      s.timer = s.elapsed.send(
        s.mode === "timer-patch"
          ? { _tag: "Reassign", owner: s.owner, order: "patch" }
          : s.mode === "timer-restart"
            ? { _tag: "BumpSeverity", delta: -1 }
            : { _tag: "Reenter" },
      ).branch.current
    }
  },
  (h, s) => {
    const start = s.start.current
    const timer = s.timer.timer!
    return [
      h.div
        .class("up-bar")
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
        .children(
          "Starting snapshot",
          h.code(
            `owner: ${quote(start.data.owner)}, previousOwner: ${quote(start.data.previousOwner)}, revision: ${start.data.revision}, seq: ${start.seq}, CheckInTimer due: +${start.timer!.due}m`,
          ),
        ),
      h.div
        .class("up-pair")
        .attrs({ role: "status", "aria-atomic": "true" })
        .children(card(h, "A", start, s.a), card(h, "B", start, s.b)),
      h.div.class("up-timer").children(
        h.h4("Timer lifetime at t = 4m"),
        h.div
          .class("up-chips")
          .children(
            button(h, "timer-patch", ".update(Incident, ...)", s.mode === "timer-patch", !s.owner),
            button(
              h,
              "timer-restart",
              ".update(Incident, ...).restart(CheckInTimer)",
              s.mode === "timer-restart",
            ),
            button(h, "timer-reenter", ".reenter()", s.mode === "timer-reenter"),
          ),
        h.div.attrs({ role: "status" }).children(
          facts(h, [
            ["Incident.owner", quote(s.timer.data.owner)],
            ["Timer input", JSON.stringify(timer.input)],
            ["CheckInTimer due", time(timer.due) + " · " + timer.remaining + "m left"],
            ["Mitigating entries", s.timer.entries],
          ]),
          h.small(timer.ref === s.elapsed.current.timer!.ref ? "Original timer" : "New timer"),
        ),
      ),
    ]
  },
)

const scenarios = [
  ["ancestor", "Ancestor patch"],
  ["exit", "Exiting state"],
  ["guard", "Guard.active(Child)"],
  ["parallel", "Parallel sibling exit"],
] as const
const tabs = [
  ["probes", "Patch Legality Probes"],
  ["schema", "Schema Validation & Rollback"],
] as const
function boundaries() {
  const start = startIncident()
  return {
    start,
    tab: "probes",
    scenario: "ancestor",
    direct: false,
    lead: "sam",
    reason: "db failover",
    note: "Failover complete",
    escalation: start.send({ _tag: "Escalate", lead: "sam", reason: "db failover" }),
    logged: start.send({ _tag: "LogNote", text: "Failover complete" }),
    failure: "",
    parallel: undefined as ReturnType<typeof abort> | undefined,
    delta: "-2",
    before: start.current,
    step: undefined as Step | undefined,
  }
}
type Boundaries = ReturnType<typeof boundaries>
function validDelta(value: string) {
  return value !== "" && Number.isSafeInteger(Number(value))
}
function change(s: Boundaries, command: string) {
  for (const name of ["lead", "reason", "note", "delta"] as const)
    if (command.startsWith(name + ":")) s[name] = command.slice(name.length + 1)
  if (tabs.some(([id]) => id === command)) s.tab = command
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
  if (command === "clear") {
    s.before = s.start.current
    s.step = undefined
    s.delta = "-2"
  }
  if (command === "bump" && validDelta(s.delta)) {
    const branch = s.step?.branch ?? s.start
    s.before = branch.current
    s.step = branch.send({ _tag: "BumpSeverity", delta: Number(s.delta) })
  }
}

function probes(h: UI, s: Boundaries) {
  const parallel = s.scenario === "parallel"
  const guard = s.scenario === "guard"
  const rejected = s.scenario === "exit" || (guard && s.direct)
  const source = s.start.current
  const result = (guard ? s.logged : s.escalation).branch.current
  const rule = parallel
    ? `// Engineering
on(Abort, Resolved)
// Comms
on(Abort).update(Comms, ({ target }) => ({
  count: target.count + 1,
}))`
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
        .class("up-bar")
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
                facts(h, [
                  ["Before", JSON.stringify(s.parallel.before)],
                  ["After", JSON.stringify(s.parallel.after)],
                ]),
              ]
            : [
                h.strong(result.active.join(" → ")),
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

function rollback(h: UI, s: Boundaries) {
  const { step, before } = s
  const after = step?.branch.current ?? before
  function snapshot(title: string, value: Snapshot) {
    return h.div.class("up-card").children(
      h.h4(title),
      facts(h, [
        ["seq", value.seq],
        ["owner", quote(value.data.owner)],
        ["severity", value.data.severity],
        ["revision", value.data.revision],
        ["CheckInTimer", time(value.timer!.due)],
        ["Timer input", JSON.stringify(value.timer!.input)],
      ]),
    )
  }
  return [
    h.div
      .class("up-bar")
      .children(
        input(h, "delta", "BumpSeverity.delta", s.delta),
        h.div
          .class("up-chips")
          .children(
            [-2, -1, 1, 3].map((n) =>
              button(h, "delta:" + n, (n > 0 ? "+" : "") + n, s.delta === String(n)),
            ),
          ),
        button(h, "bump", "Send BumpSeverity", undefined, !validDelta(s.delta)),
        button(h, "clear", "Reset"),
      ),
    h.div.attrs({ role: "status", "aria-atomic": "true" }).children(
      step &&
        h.div.class("up-pipeline").children(
          facts(h, [
            ["Event decode", step.intermediate ? "Passed" : "Failed"],
            ["Action 1 · .update revision", "revision: " + step.intermediate?.revision],
          ]),
          h.div.children(
            h.strong("Action 2 · .update severity"),
            h.code(JSON.stringify(step.candidate, null, 1).replace(/\n */gu, " ")),
          ),
          step.error
            ? h.div
                .class("up-error")
                .children(
                  h.strong("Schema check failed → Macrostep aborted"),
                  h.code(step.error),
                  h.span("Action 1 rolled back · revision: " + step.intermediate?.revision),
                )
            : h.strong.class("up-ok").children("Committed"),
        ),
      h.div
        .class("up-pair up-diff")
        .children(snapshot("Committed before", before), snapshot("Committed after", after)),
      step &&
        h.div
          .class("up-start")
          .children(
            after.timer!.ref === before.timer!.ref ? "CheckInTimer untouched" : "CheckInTimer restarted",
          ),
    ),
  ]
}

export const boundaryLab = lab(
  "update-boundaries",
  "Patch Owner Boundaries & Schema Rollback Lab",
  "From severity: 2 and revision: 0, send BumpSeverity({ delta: -2 }). The event decodes, Action 2 fails validation, and the committed snapshot still has revision: 0 at seq: 1.",
  boundaries,
  change,
  (h, s) => [
    h.div.attrs({ role: "tablist", "aria-label": "Patch boundaries" }).children(
      tabs.map(([id, title]) =>
        h.button
          .key(id)
          .attrs({
            type: "button",
            role: "tab",
            id: h.id("tab", id),
            "data-command": id,
            "aria-selected": s.tab === id ? "true" : "false",
            "aria-controls": h.id("panel"),
            tabindex: s.tab === id ? "0" : "-1",
          })
          .on("click", id)
          .on(
            "keydown",
            ({ key, meta, ctrl, alt, composing }) => {
              if (meta || ctrl || alt || composing) return undefined
              const next =
                key === "Home"
                  ? "probes"
                  : key === "End"
                    ? "schema"
                    : ["ArrowLeft", "ArrowRight"].includes(key)
                      ? id === "schema"
                        ? "probes"
                        : "schema"
                      : undefined
              if (next) document.getElementById(h.id("tab", next))?.focus({ preventScroll: true })
              return next
            },
            { preventDefault: true },
          )
          .children(title),
      ),
    ),
    h.div
      .attrs({ role: "tabpanel", id: h.id("panel"), "aria-labelledby": h.id("tab", s.tab) })
      .children(s.tab === "probes" ? probes(h, s) : rollback(h, s)),
  ],
)
